import asyncio
import io
import logging
import os
import re
import time
from contextlib import asynccontextmanager
from typing import Optional

import numpy as np
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from faster_whisper import WhisperModel
from faster_whisper.vad import VadOptions, get_speech_timestamps

load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("whisper-service")

MODEL_SIZE = os.getenv("WHISPER_MODEL_SIZE", "base")
DEVICE = os.getenv("WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
CPU_THREADS = int(os.getenv("WHISPER_CPU_THREADS", "2"))

DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
LATIN_RE = re.compile(r"[A-Za-z]")
ARABIC_SCRIPT_RE = re.compile(r"[\u0600-\u06FF]")

whisper_model: Optional[WhisperModel] = None
model_load_error: Optional[str] = None
model_ready_event: Optional[asyncio.Event] = None
inference_lock = asyncio.Lock()


LANGUAGE_ALIASES = {
    "": "hi-en",
    "hi-en": "hi-en",
    "en-hi": "hi-en",
    "hi+en": "hi-en",
    "hinglish": "hi-en",
    "multilingual": "hi-en",
    "auto": "auto",
    "detect": "auto",
    "hindi": "hi",
    "english": "en",
}


def detect_script_languages(text: str, primary_lang: Optional[str]) -> list[str]:
    """Infer present languages from Unicode scripts alongside Whisper's detected language."""
    langs: list[str] = []
    if DEVANAGARI_RE.search(text):
        langs.append("hi")
    if LATIN_RE.search(text):
        langs.append("en")
    if not langs and primary_lang:
        langs.append(primary_lang)
    elif primary_lang and primary_lang not in langs and primary_lang not in ("hi", "en", "hi-en"):
        langs.insert(0, primary_lang)
    return langs


def normalize_requested_mode(language: Optional[str]) -> str:
    lang = (language or "hi-en").strip().lower().replace("_", "-")
    if lang in LANGUAGE_ALIASES:
        return LANGUAGE_ALIASES[lang]
    if "-" in lang:
        base = lang.split("-", 1)[0]
        if 2 <= len(base) <= 3:
            return LANGUAGE_ALIASES.get(base, base)
    return lang


def choose_hinglish_language(all_probs: list[tuple[str, float]]) -> tuple[str, float]:
    """
    Select strictly between 'hi' and 'en' for Hinglish mode without double-counting Urdu+Hindi
    and without forcing Devanagari when English has strong presence.
    """
    prob_map = {code: float(prob) for code, prob in (all_probs or [])}
    hi_score = max(prob_map.get("hi", 0.0), prob_map.get("ur", 0.0))
    en_score = prob_map.get("en", 0.0)

    if en_score >= 0.28 and en_score >= hi_score * 0.72:
        return "en", en_score
    if hi_score > en_score:
        return "hi", hi_score
    return "en", en_score


def split_vad_speech_chunks(
    audio_np: np.ndarray,
    sample_rate: int = 16000,
    min_silence_ms: int = 260,
    min_chunk_samples: int = 8800,
    merge_gap_samples: int = 5600,
) -> list[tuple[int, int]]:
    """
    Return merged (start_sample, end_sample) speech chunks so mixed Hindi/English clauses
    separated by brief pauses can each be language-detected independently.
    """
    if len(audio_np) < 3200:
        return []

    raw_chunks = get_speech_timestamps(
        audio_np,
        VadOptions(min_silence_duration_ms=min_silence_ms, speech_pad_ms=160),
        sampling_rate=sample_rate,
    )
    if not raw_chunks:
        return []

    merged: list[list[int]] = []
    for chunk in raw_chunks:
        start = int(chunk["start"])
        end = int(chunk["end"])
        if not merged:
            merged.append([start, end])
            continue

        prev_start, prev_end = merged[-1]
        prev_len = prev_end - prev_start
        cur_len = end - start
        gap = start - prev_end

        # Merge if gap is very short or either chunk is too brief for reliable language detection
        if gap <= merge_gap_samples or prev_len < min_chunk_samples or cur_len < min_chunk_samples:
            merged[-1][1] = end
        else:
            merged.append([start, end])

    return [(s, e) for s, e in merged]


def resolve_whisper_params(
    language: Optional[str], initial_prompt: Optional[str]
) -> tuple[Optional[str], Optional[str]]:
    """Map UI language modes to faster-whisper language and prompt parameters."""
    mode = normalize_requested_mode(language)
    prompt = initial_prompt.strip() if initial_prompt and initial_prompt.strip() else None
    if mode in ("hi-en", "auto"):
        return None, prompt
    return mode, prompt


def _transcribe_single_slice(
    audio_slice,
    whisper_lang: Optional[str],
    prompt: Optional[str],
    beam_size: int,
    mode: str,
    use_vad: bool,
    hotwords: Optional[str] = None,
    time_offset_sec: float = 0.0,
) -> tuple[list[dict], list[str], str, float]:
    segments_iter, info = whisper_model.transcribe(
        audio_slice,
        language=whisper_lang,
        task="transcribe",
        beam_size=beam_size,
        best_of=1,
        temperature=0.0,
        repetition_penalty=1.1,
        no_repeat_ngram_size=3,
        compression_ratio_threshold=2.2,
        log_prob_threshold=-1.5,
        no_speech_threshold=0.75,
        condition_on_previous_text=False,
        initial_prompt=prompt,
        hotwords=hotwords,
        vad_filter=use_vad,
        vad_parameters={"min_silence_duration_ms": 300, "speech_pad_ms": 200}
        if use_vad
        else None,
        hallucination_silence_threshold=1.5,
    )

    collected_segments = []
    text_parts = []
    for seg in segments_iter:
        cleaned = seg.text.strip()
        if not cleaned:
            continue
        if seg.no_speech_prob > 0.85:
            continue
        if seg.avg_logprob < -1.85 and seg.no_speech_prob > 0.55:
            continue
        if mode == "hi-en" and ARABIC_SCRIPT_RE.search(cleaned):
            continue

        collected_segments.append(
            {
                "id": seg.id,
                "start": round(seg.start + time_offset_sec, 2),
                "end": round(seg.end + time_offset_sec, 2),
                "text": cleaned,
                "no_speech_prob": round(seg.no_speech_prob, 3),
                "avg_logprob": round(seg.avg_logprob, 3),
            }
        )
        text_parts.append(cleaned)

    return collected_segments, text_parts, info.language, float(info.language_probability or 0.0)


def run_transcription(
    audio_input,
    language: Optional[str],
    initial_prompt: Optional[str],
    vad_filter: bool,
    beam_size: int,
    duration_override: Optional[float] = None,
) -> dict:
    """Execute synchronous faster-whisper transcription with per-chunk Hinglish language handling."""
    if whisper_model is None:
        raise RuntimeError("Whisper model is not loaded")

    started = time.perf_counter()
    mode = normalize_requested_mode(language)
    whisper_lang, prompt = resolve_whisper_params(language, initial_prompt)

    all_segments: list[dict] = []
    all_text_parts: list[str] = []
    chunk_langs: list[str] = []
    prob_samples: list[float] = []

    # For fast live partials (beam_size == 1), run a single pass without per-chunk splitting
    # to keep CPU latency low; for final passes (beam_size >= 2), detect hi/en per VAD chunk.
    if (
        mode == "hi-en"
        and beam_size >= 2
        and isinstance(audio_input, np.ndarray)
        and len(audio_input) >= 4000
    ):
        speech_ranges = split_vad_speech_chunks(audio_input, sample_rate=16000)
        if not speech_ranges:
            duration = duration_override if duration_override is not None else len(audio_input) / 16000.0
            return {
                "text": "",
                "language": "hi-en",
                "language_probability": 0.0,
                "detected_languages": [],
                "duration_sec": round(float(duration), 2),
                "segments": [],
            }

        for start_idx, end_idx in speech_ranges:
            chunk_audio = audio_input[start_idx:end_idx]
            try:
                _, _, all_probs = whisper_model.detect_language(chunk_audio, vad_filter=False)
                chosen_lang, chosen_prob = choose_hinglish_language(all_probs)
            except Exception:
                chosen_lang, chosen_prob = "en", 0.5

            # When a chunk is decoded as Hindi, hint English vocabulary so mixed English terms stay Latin
            chunk_hotwords = "English" if chosen_lang == "hi" else None
            segs, parts, seg_lang, seg_prob = _transcribe_single_slice(
                chunk_audio,
                chosen_lang,
                prompt,
                beam_size,
                mode,
                use_vad=False,
                hotwords=chunk_hotwords,
                time_offset_sec=start_idx / 16000.0,
            )
            if parts:
                all_segments.extend(segs)
                all_text_parts.extend(parts)
                chunk_langs.append(chosen_lang or seg_lang)
                prob_samples.append(chosen_prob or seg_prob)
    else:
        segs, parts, seg_lang, seg_prob = _transcribe_single_slice(
            audio_input,
            whisper_lang,
            prompt,
            beam_size,
            mode,
            use_vad=True,
        )
        all_segments.extend(segs)
        all_text_parts.extend(parts)
        if seg_lang:
            chunk_langs.append(seg_lang)
            prob_samples.append(seg_prob)

    full_text = " ".join(all_text_parts).strip()
    primary_lang = (
        "hi-en"
        if len(set(chunk_langs)) > 1
        else (chunk_langs[0] if chunk_langs else (whisper_lang or "en"))
    )
    avg_prob = sum(prob_samples) / len(prob_samples) if prob_samples else 0.0

    detected_langs = list(dict.fromkeys(detect_script_languages(full_text, primary_lang)))
    for cl in chunk_langs:
        if cl and cl not in detected_langs:
            detected_langs.append(cl)

    duration = (
        duration_override
        if duration_override is not None
        else (len(audio_input) / 16000.0 if isinstance(audio_input, np.ndarray) else 0.0)
    )
    elapsed_ms = round((time.perf_counter() - started) * 1000)

    logger.info(
        "transcribe mode=%s lang=%s chunks=%d prob=%.2f dur=%.2fs time=%dms text=%r",
        mode,
        primary_lang,
        len(chunk_langs),
        avg_prob,
        float(duration),
        elapsed_ms,
        full_text[:80],
    )

    return {
        "text": full_text,
        "language": primary_lang,
        "language_probability": round(avg_prob, 3),
        "detected_languages": detected_langs,
        "duration_sec": round(float(duration), 2),
        "segments": all_segments,
    }


async def load_model_in_background():
    global whisper_model, model_load_error
    try:
        logger.info(
            "Loading faster-whisper model=%s device=%s compute_type=%s threads=%d",
            MODEL_SIZE,
            DEVICE,
            COMPUTE_TYPE,
            CPU_THREADS,
        )
        loaded_model = await asyncio.to_thread(
            WhisperModel,
            MODEL_SIZE,
            device=DEVICE,
            compute_type=COMPUTE_TYPE,
            cpu_threads=CPU_THREADS,
        )
        whisper_model = loaded_model
        # Warm up CTranslate2 and Silero VAD so the first live utterance has low latency
        await asyncio.to_thread(
            run_transcription,
            np.zeros(8000, dtype=np.float32),
            "hi-en",
            None,
            True,
            1,
            0.5,
        )
        logger.info("Whisper model loaded and ready")
    except Exception as exc:
        model_load_error = str(exc)
        logger.exception("Failed to load Whisper model: %s", exc)
    finally:
        if model_ready_event is not None:
            model_ready_event.set()


async def ensure_model_ready():
    if whisper_model is not None:
        return
    if model_load_error:
        raise HTTPException(
            status_code=503,
            detail=f"Whisper model failed to load: {model_load_error}",
        )
    if model_ready_event is not None and not model_ready_event.is_set():
        try:
            await asyncio.wait_for(model_ready_event.wait(), timeout=45.0)
        except asyncio.TimeoutError as exc:
            raise HTTPException(status_code=503, detail="Whisper model is still loading") from exc
    if model_load_error:
        raise HTTPException(
            status_code=503,
            detail=f"Whisper model failed to load: {model_load_error}",
        )
    if whisper_model is None:
        raise HTTPException(status_code=503, detail="Whisper model is still loading")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global whisper_model, model_load_error, model_ready_event
    model_load_error = None
    model_ready_event = asyncio.Event()
    loader_task = asyncio.create_task(load_model_in_background())
    try:
        yield
    finally:
        if not loader_task.done():
            loader_task.cancel()
        whisper_model = None
        model_ready_event = None


app = FastAPI(
    title="Open-Source Whisper Speech-to-Text Service",
    version="1.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health():
    return {
        "status": "ok" if whisper_model is not None else ("error" if model_load_error else "loading"),
        "model_loaded": whisper_model is not None,
        "model_size": MODEL_SIZE,
        "device": DEVICE,
        "compute_type": COMPUTE_TYPE,
        "error": model_load_error,
    }


@app.post("/transcribe/pcm")
async def transcribe_pcm(
    request: Request,
    language: Optional[str] = Query(default="hi-en"),
    initial_prompt: Optional[str] = Query(default=None),
    sample_rate: int = Query(default=16000, ge=8000, le=48000),
    vad_filter: bool = Query(default=True),
    beam_size: int = Query(default=2, ge=1, le=5),
):
    """Transcribe raw 16-bit signed little-endian mono PCM audio bytes."""
    await ensure_model_ready()

    raw_bytes = await request.body()
    if len(raw_bytes) < 3200:
        return {
            "text": "",
            "language": None,
            "language_probability": 0.0,
            "detected_languages": [],
            "duration_sec": 0.0,
            "segments": [],
        }

    if len(raw_bytes) % 2 != 0:
        raw_bytes = raw_bytes[:-1]

    audio_np = np.frombuffer(raw_bytes, dtype=np.int16).astype(np.float32) / 32768.0
    duration_sec = len(audio_np) / float(sample_rate)

    async with inference_lock:
        result = await asyncio.to_thread(
            run_transcription,
            audio_np,
            language,
            initial_prompt,
            vad_filter,
            beam_size,
            duration_sec,
        )
    return result


SUPPORTED_UPLOAD_EXTENSIONS = {
    ".wav",
    ".mp3",
    ".m4a",
    ".ogg",
    ".oga",
    ".opus",
    ".webm",
    ".aac",
    ".flac",
    ".mp4",
}


def validate_uploaded_audio_metadata(
    filename: Optional[str], content_type: Optional[str]
) -> Optional[str]:
    """Return a user-friendly error message if uploaded file metadata is clearly not supported audio."""
    mime = (content_type or "").split(";", 1)[0].strip().lower()
    if mime in ("audio/midi", "audio/mid", "audio/x-midi"):
        return "MIDI files are not supported. Please upload a WAV, MP3, M4A, OGG, WebM, AAC, or FLAC audio file."

    is_audio_mime = (
        mime.startswith("audio/")
        or mime in ("video/webm", "video/mp4", "application/ogg")
    )
    if mime and mime != "application/octet-stream" and not is_audio_mime:
        return (
            f"Unsupported file type ({mime}). "
            "Please upload a WAV, MP3, M4A, OGG, WebM, AAC, or FLAC audio file."
        )

    ext = os.path.splitext((filename or "").strip())[1].lower()
    if ext and ext not in SUPPORTED_UPLOAD_EXTENSIONS:
        return (
            f"Unsupported audio format ({ext}). "
            "Supported formats: WAV, MP3, M4A, OGG, WebM, AAC, and FLAC."
        )
    return None


@app.post("/transcribe")
async def transcribe_file(
    file: UploadFile = File(...),
    language: Optional[str] = Form(default="hi-en"),
    initial_prompt: Optional[str] = Form(default=None),
    vad_filter: bool = Form(default=True),
    beam_size: int = Form(default=3, ge=1, le=5),
):
    """Transcribe an uploaded audio file (WAV, WebM, MP3, OGG, etc.)."""
    metadata_error = validate_uploaded_audio_metadata(file.filename, file.content_type)
    if metadata_error:
        raise HTTPException(status_code=400, detail=metadata_error)

    await ensure_model_ready()

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded audio file is empty")

    audio_stream = io.BytesIO(content)
    async with inference_lock:
        try:
            result = await asyncio.to_thread(
                run_transcription,
                audio_stream,
                language,
                initial_prompt,
                vad_filter,
                beam_size,
            )
        except Exception as exc:
            logger.exception("Failed to transcribe uploaded audio")
            raise HTTPException(status_code=422, detail=f"Audio decode/transcribe error: {exc}") from exc

    return result


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app:app",
        host=os.getenv("HOST", "0.0.0.0"),
        port=int(os.getenv("PORT", "8000")),
        reload=False,
    )
