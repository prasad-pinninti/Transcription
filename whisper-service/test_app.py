import unittest
import numpy as np
from app import (
    choose_hinglish_language,
    detect_script_languages,
    resolve_whisper_params,
    split_vad_speech_chunks,
)


class TestWhisperHelpers(unittest.TestCase):
    def test_detect_script_languages_mixed_hinglish(self):
        langs = detect_script_languages("नमस्ते, today we are testing Whisper.", "hi")
        self.assertEqual(langs, ["hi", "en"])

    def test_detect_script_languages_english_only(self):
        langs = detect_script_languages("Hello world", "en")
        self.assertEqual(langs, ["en"])

    def test_detect_script_languages_hindi_only(self):
        langs = detect_script_languages("नमस्ते दुनिया", "hi")
        self.assertEqual(langs, ["hi"])

    def test_resolve_whisper_params_no_default_hallucination_prompt(self):
        lang, prompt = resolve_whisper_params("hi-en", None)
        self.assertIsNone(lang)
        self.assertIsNone(prompt)

    def test_resolve_whisper_params_explicit_language(self):
        lang, prompt = resolve_whisper_params("hi", None)
        self.assertEqual(lang, "hi")
        self.assertIsNone(prompt)

    def test_choose_hinglish_language_picks_hindi_when_dominant(self):
        lang, score = choose_hinglish_language([("hi", 0.78), ("en", 0.14), ("ur", 0.05)])
        self.assertEqual(lang, "hi")
        self.assertAlmostEqual(score, 0.78)

    def test_choose_hinglish_language_prefers_english_for_balanced_hinglish(self):
        lang, score = choose_hinglish_language([("hi", 0.42), ("en", 0.36), ("ur", 0.15)])
        self.assertEqual(lang, "en")
        self.assertAlmostEqual(score, 0.36)

    def test_split_vad_speech_chunks_handles_silence(self):
        silence = np.zeros(16000, dtype=np.float32)
        self.assertEqual(split_vad_speech_chunks(silence), [])


if __name__ == "__main__":
    unittest.main()
