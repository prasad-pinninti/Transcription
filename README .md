<div align="center">

# 🎙️ Real-Time Multilingual Speech-to-Text

### Speak in English, Hindi or Hinglish and watch the text appear as you talk

A full-stack transcription app powered by a **self-hosted, open-source speech recognition engine**.

![React](https://img.shields.io/badge/React_18-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-000000?style=for-the-badge&logo=express&logoColor=white)
![MySQL](https://img.shields.io/badge/MySQL-4479A1?style=for-the-badge&logo=mysql&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)

[Overview](#-overview) • [Features](#-features) • [Architecture](#️-architecture) • [Quick Start](#-quick-start) • [API](#-api-reference)

</div>

---

## 🎯 Overview

Many people switch between Hindi and English within a single conversation. This project is designed to handle that mixed speech, turning live or uploaded audio into text that can be saved, searched and edited.

## ✨ Features

- 🎤 **Live speech transcription:** text appears while you speak, followed by finalized segments
- 🗣️ **Hindi–English support:** Hinglish mode analyses speech chunks within the same recording
- 📁 **Audio upload:** transcribe audio files from the browser
- 📚 **Transcription history:** title, content, language, duration, word count, source and timestamps
- ✏️ **Full CRUD:** create, view, edit and delete records
- 🔎 **Search and filtering:** text search, language filter and pagination
- 👤 **User accounts:** secure registration and login
- 🔊 **Text-to-speech:** reads text aloud using the browser's Speech Synthesis API
- 🩺 **Health checks:** reports backend, database and transcription service status

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | React 18, Vite, JavaScript, CSS |
| **Backend** | Node.js, Express.js |
| **Real-time** | WebSocket (`ws`) |
| **Speech recognition** | Faster-Whisper |
| **AI service** | Python, FastAPI, Uvicorn, NumPy |
| **Database** | MySQL (`mysql2`) |
| **Text-to-speech** | Web Speech API (`SpeechSynthesis`) |

## 🏗️ Architecture

```mermaid
flowchart LR
    A["🖥️ React + Vite<br/>Browser"]
    B["⚙️ Node.js + Express"]
    C["🧠 FastAPI +<br/>Faster-Whisper"]
    D[("🗄️ MySQL")]

    A -- "Live audio (WebSocket)" --> B
    B -- "PCM audio" --> C
    C -- "Transcript" --> B
    B -- "Partial and final text" --> A
    A <-- "REST API" --> B
    B <--> D
```

1. The browser captures microphone audio and streams it over WebSocket.
2. The Node.js server passes the audio to the Python transcription service.
3. Partial results return while you speak, followed by finalized segments.
4. Transcripts can be saved to MySQL and managed from the history dashboard.

## 📂 Project Structure

```text
real-time-transcription/
├── client/                  # React + Vite frontend
│   ├── public/              # Static assets and audio worklet
│   └── src/
│       ├── components/      # UI views and reusable components
│       ├── hooks/           # Microphone/audio streaming logic
│       ├── services/        # REST API client
│       └── utils/           # Text-to-speech utility
├── server/                  # Express REST API and WebSocket server
│   ├── src/
│   │   ├── config/          # Environment configuration
│   │   ├── db/              # MySQL connection and schema setup
│   │   ├── routes/          # Authentication and transcription routes
│   │   ├── services/        # Python service client
│   │   ├── utils/           # Authentication helpers
│   │   └── ws/              # Live transcription WebSocket handler
│   └── tests/               # Backend tests
└── whisper-service/         # FastAPI + Faster-Whisper service
    ├── app.py
    └── requirements.txt
```

## 🚀 Quick Start

### Prerequisites

- Node.js (LTS recommended) and npm
- Python 3.10 or newer
- MySQL Server
- Internet connection for the first Whisper model download

Run each service in a separate terminal, starting from the project root.

### 1️⃣ Database

Start MySQL with a user allowed to create and use the application database. The backend creates the `realtime_transcription` database and tables at startup if that user has the required privileges. You can also run `server/src/db/schema.sql` manually.

### 2️⃣ Backend

```bash
cd server
```

Copy `.env.example` to `.env` and update the values:

```env
PORT=5000
CORS_ORIGIN=http://localhost:5173

DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_mysql_password
DB_NAME=realtime_transcription
DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true
DB_SSL=false

WHISPER_SERVICE_URL=http://127.0.0.1:8000
AUTH_SECRET=replace_with_a_long_random_secret
AUTH_TOKEN_TTL_SECONDS=604800
```

```bash
npm install
npm run dev
```

Runs at `http://localhost:5000`.

### 3️⃣ Transcription Service

```bash
cd whisper-service
python -m venv .venv
.venv\Scripts\activate          # Windows
# source .venv/bin/activate     # macOS/Linux
pip install -r requirements.txt
```

Copy `.env.example` to `.env`:

```env
WHISPER_MODEL_SIZE=small
WHISPER_DEVICE=cpu
WHISPER_COMPUTE_TYPE=int8
WHISPER_CPU_THREADS=6
PORT=8000
HOST=0.0.0.0
```

```bash
uvicorn app:app --host 0.0.0.0 --port 8000
```

Runs at `http://localhost:8000`. The first startup takes longer while the model downloads and loads.

### 4️⃣ Frontend

```bash
cd client
npm install
npm run dev
```

Open the URL shown (normally `http://localhost:5173`) and allow microphone access.

## 📡 API Reference

<details>
<summary><b>Backend REST API</b></summary>

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Check database and Whisper service |
| POST | `/api/auth/register` | Register a user |
| POST | `/api/auth/login` | Log in and receive a token |
| GET | `/api/auth/me` | Get account details |
| GET | `/api/transcriptions` | List, search, filter and paginate |
| POST | `/api/transcriptions` | Save a transcription |
| PUT | `/api/transcriptions/:id` | Update a transcription |
| DELETE | `/api/transcriptions/:id` | Delete a transcription |
| POST | `/api/transcribe-pcm` | Transcribe uploaded/decoded PCM audio |

</details>

<details>
<summary><b>WebSocket</b></summary>

**Path:** `/ws/transcribe`. Receives live PCM audio frames and sends partial and finalized transcription events.

</details>

<details>
<summary><b>Python Transcription Service</b></summary>

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Check model/service health |
| POST | `/transcribe/pcm` | Transcribe PCM audio |
| POST | `/transcribe` | Transcribe an uploaded audio file |

</details>

## 🧪 Tests and Production Build

```bash
cd server && npm test           # Backend tests
```

```bash
cd client && npm run build      # Output: client/dist/
```
