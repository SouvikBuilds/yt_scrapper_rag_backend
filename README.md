# YT Lecture Reviser: Backend

Search inside a YouTube lecture playlist by topic. Paste a playlist link, the backend downloads and transcribes every video, and then you can ask "where does he explain Prim's algorithm?". You get a short answer plus the exact videos and timestamps to jump to.

| Repo | Link |
| --- | --- |
| Backend (this repo) | https://github.com/SouvikBuilds/yt_scrapper_rag_backend |
| Frontend | https://github.com/SouvikBuilds/yt_scrapper_rag_frontend |

---

## Table of contents

1. [How it works](#how-it-works)
2. [Prerequisites](#prerequisites)
3. [Backend setup](#backend-setup)
4. [Qdrant setup: local or cloud](#qdrant-setup-local-or-cloud)
5. [Frontend setup](#frontend-setup)
6. [Using different models](#using-different-models)
7. [Other settings you can tune](#other-settings-you-can-tune)
8. [API reference](#api-reference)
9. [Project structure](#project-structure)
10. [Troubleshooting](#troubleshooting)

---

## How it works

```
Ingest (POST /api/v1/ingest)
  playlist link
   → YouTube Data API: list videos + titles
   → yt-dlp + ffmpeg: download audio as 32 kbps mono mp3   (data/audio/)
   → split into 10-min parts → Groq Whisper: transcribe    (data/transcripts/)
   → 20-second overlapping chunks
   → local embedding model (Hugging Face, runs on your CPU)
   → Qdrant vector DB (collection "yt_chunks", filtered by playlistId)

Search (POST /api/v1/search)
  question → embed → Qdrant top-20 → keep best 5 (max 2 per video)
   → Groq LLM picks the chunks that really teach the topic + writes a 2-3 line answer
   → answer + YouTube links with timestamps
```

**Tech:** Node.js + Express 5, Groq (Whisper and the LLM), `@huggingface/transformers` (local embeddings), Qdrant, `youtube-dl-exec` (yt-dlp) and ffmpeg.

---

## Prerequisites

| Tool | Why | Install |
| --- | --- | --- |
| **Node.js 22+** (20.19+ works) | runs the backend and the Vite frontend | https://nodejs.org |
| **Python 3.9+** | `yt-dlp` (installed by `youtube-dl-exec`) runs on Python | macOS: `brew install python` · Ubuntu: `sudo apt install python3` · Windows: https://python.org |
| **ffmpeg** | converts and splits audio | macOS: `brew install ffmpeg` · Ubuntu: `sudo apt install ffmpeg` · Windows: `winget install ffmpeg` |
| **Docker** *(only for local Qdrant)* | runs Qdrant on your machine | https://docs.docker.com/get-docker/ |

You also need three things from outside services:

1. **YouTube Data API v3 key.** In [Google Cloud Console](https://console.cloud.google.com/), create a project, open *APIs & Services → Library*, enable **YouTube Data API v3**, then go to *Credentials → Create credentials → API key*.
2. **Groq API key.** Get one at https://console.groq.com/keys (the free tier works, see [rate limits](#groq-rate-limits-free-tier)).
3. **Qdrant**, running locally or in the cloud. See [Qdrant setup](#qdrant-setup-local-or-cloud).

Check your tools:

```bash
node -v && python3 --version && ffmpeg -version | head -1
```

---

## Backend setup

```bash
# 1. Clone
git clone https://github.com/SouvikBuilds/yt_scrapper_rag_backend.git
cd yt_scrapper_rag_backend

# 2. Install dependencies (this also downloads the yt-dlp binary)
npm install

# 3. Create your env file
cp .env.sample .env
```

Now fill in `.env`:

| Variable | Required | Example | What it is |
| --- | --- | --- | --- |
| `PORT` | yes | `8000` | Port the API listens on |
| `ORIGIN` | yes | `http://localhost:5173` | Frontend URL allowed by CORS. Must match exactly: no trailing slash |
| `YT_API_KEY` | yes | `AIza...` | YouTube Data API v3 key |
| `GROQ_API_KEY` | yes | `gsk_...` | Groq API key |
| `QDRANTURL` | yes | `http://localhost:6333` | Qdrant URL (local or cloud) |
| `QDRANT_API_KEY` | cloud only | `eyJhb...` | Qdrant Cloud API key. Leave empty for local |
| `NAMESPACE` | yes | `6f1c2a7e-...` | Any UUID, used to build stable chunk IDs. Generate with `node -e "console.log(crypto.randomUUID())"`. **Never change it after ingesting**, or re-ingesting creates duplicates |
| `WHISPER_MODEL` | no | `whisper-large-v3-turbo` | Override the Whisper model (default `whisper-large-v3`) |
| `WHISPER_SPEED` | no | `1.5` | Speed audio up before transcribing to use less of the rate limit (default `1` = off). Whisper may skip speech at higher speeds, see [rate limits](#groq-rate-limits-free-tier) |
| `YT_COOKIES_FROM_BROWSER` | no | `chrome` | Use this browser's YouTube login for downloads (`chrome`, `firefox`, `safari`...). Only needed for "confirm you're not a bot" errors |
| `YT_COOKIES_FILE` | no | `./cookies.txt` | Same, from an exported cookies file, for servers without a browser. Takes priority over the browser setting. Never commit this file |
| `YT_DOWNLOAD_DELAY_MS` | no | `3000` | Minimum pause between downloads in ms (default `3000`, `0` = off) |

Then start Qdrant ([next section](#qdrant-setup-local-or-cloud)) and run:

```bash
npm run dev     # auto-restarts on code changes (nodemon)
# or
npm start       # plain node
```

You should see `Server is running on port http://localhost:8000`. Check it:

```bash
curl http://localhost:8000/        # → {"message":"OK"}
```

> **First run is slower.** The first time the server starts, it downloads the embedding model (a few hundred MB) from Hugging Face and caches it. It needs internet access once.

The Qdrant collection (`yt_chunks`) is created automatically on the first ingest. You don't need to create it yourself.

---

## Qdrant setup: local or cloud

Pick **one**.

### Option A: Local Qdrant with Docker (recommended for development)

```bash
docker run -d --name qdrant \
  -p 6333:6333 -p 6334:6334 \
  -v "$(pwd)/qdrant_storage:/qdrant/storage" \
  qdrant/qdrant
```

- The `-v` volume keeps your data when the container restarts. Add `qdrant_storage/` to `.gitignore`.
- Dashboard: http://localhost:6333/dashboard
- In `.env`:

  ```env
  QDRANTURL=http://localhost:6333
  QDRANT_API_KEY=
  ```

Useful commands:

```bash
docker stop qdrant      # stop
docker start qdrant     # start again later (data is kept)
docker logs -f qdrant   # logs
```

**Without Docker:** download a release binary from https://github.com/qdrant/qdrant/releases, run `./qdrant`, and use the same URL.

### Option B: Qdrant Cloud (free tier, nothing to install)

1. Sign up at https://cloud.qdrant.io.
2. **Create a cluster.** The free 1 GB cluster is plenty for many playlists.
3. Open the cluster and copy its **endpoint URL**, e.g. `https://abc123-xyz.us-east4-0.gcp.cloud.qdrant.io`.
4. Go to **API Keys**, create a key, and copy it (it's shown only once).
5. In `.env`, **add `:6333`** to the URL:

   ```env
   QDRANTURL=https://abc123-xyz.us-east4-0.gcp.cloud.qdrant.io:6333
   QDRANT_API_KEY=your_qdrant_cloud_api_key
   ```

You can browse your data in the cluster's web dashboard.

> Free clusters are suspended after a period of inactivity. If ingest/search suddenly fails to connect, open the Qdrant Cloud console and resume the cluster.

---

## Frontend setup

Full details are in the [frontend repo](https://github.com/SouvikBuilds/yt_scrapper_rag_frontend). In short:

```bash
git clone https://github.com/SouvikBuilds/yt_scrapper_rag_frontend.git
cd yt_scrapper_rag_frontend
npm install
cp .env.example .env      # VITE_BACKEND_URL=http://localhost:8000/api/v1
npm run dev               # → http://localhost:5173
```

The backend's `ORIGIN` must equal the URL the frontend runs on (`http://localhost:5173` by default), and the frontend's `VITE_BACKEND_URL` must point to the backend's port plus `/api/v1`.

**Using it:** paste a **public or unlisted** playlist link (it must contain `?list=...`) and click **Ingest**. Wait until videos are done (progress is shown live), then type a topic and click **Search**. You can search videos that are already done while the rest are still being ingested.

---

## Using different models

There are three models. Each can be swapped independently.

### 1. Speech-to-text (Whisper on Groq)

**Where:** `src/services/transcriber.js`

```js
const model = process.env.WHISPER_MODEL || "whisper-large-v3";
```

The easiest way is to set it in `.env`, no code change needed:

```env
WHISPER_MODEL=whisper-large-v3-turbo
```

| Model | Notes |
| --- | --- |
| `whisper-large-v3` (default) | More accurate, especially for Hindi/Hinglish |
| `whisper-large-v3-turbo` | Faster and cheaper |

See the current list at https://console.groq.com/docs/speech-to-text.

**Lecture language:** transcription is set to Hindi in the same file:

```js
language: "hi",
```

Change it to the [ISO-639-1 code](https://en.wikipedia.org/wiki/List_of_ISO_639-1_codes) of your lectures (`"en"`, `"bn"`, `"ta"`, ...), or delete the line to let Whisper auto-detect.

> Already-transcribed videos are cached in `data/transcripts/`. After changing the model or language, delete those JSON files to re-transcribe.

**Using something other than Groq** (e.g. OpenAI Whisper): replace the `groqClient.audio.transcriptions.create(...)` call in `transcribeFile()`. Whatever you use must return `segments` with `start`, `end` and `text`. The rest of the pipeline only needs that.

### 2. Answer LLM (Groq)

**Where:** `src/services/answer.js`

```js
model: "openai/gpt-oss-20b",
```

Replace it with any Groq chat model that supports JSON mode (`response_format: { type: "json_object" }`), e.g. `openai/gpt-oss-120b` or `llama-3.3-70b-versatile`. See https://console.groq.com/docs/models.

The prompt is in the same file. It asks for a **2–3 line answer in simple Hinglish**. Edit the prompt text to change the language or length.

**Using another provider** (OpenAI, Claude, Gemini, Ollama, ...): replace `groqClient.chat.completions.create(...)` with that provider's SDK. The function must still return `{ picked, answer }`, where the model replies with JSON like `{"relevant": [1, 3], "answer": "..."}`.

### 3. Embedding model (local, Hugging Face)

**Where:** `src/config/transFormerConfig.js`

```js
const model = await pipeline(
  "feature-extraction",
  "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
);
```

This runs on your CPU, so there's no API key and no cost. The default is multilingual, which is good for Hindi/Hinglish/English mixed lectures. You can use any [Transformers.js feature-extraction model](https://huggingface.co/models?library=transformers.js&pipeline_tag=feature-extraction), e.g. `Xenova/all-MiniLM-L6-v2` (English only, 384 dims) or `Xenova/multilingual-e5-small` (384 dims).

⚠️ **Changing the embedding model needs three steps:**

1. **Match the vector size.** In `src/services/vectorStore.js`, set `embeddingSize` to the new model's output dimension (shown on its model card):

   ```js
   const embeddingSize = 384;
   ```

2. **Start a fresh collection.** Vectors from different models can't be mixed. Either change the name in `src/services/vectorStore.js`:

   ```js
   export const collectionName = "yt_chunks_v2";
   ```

   or delete the old collection:

   ```bash
   curl -X DELETE http://localhost:6333/collections/yt_chunks
   # Qdrant Cloud: add  -H "api-key: YOUR_KEY"  and use your cluster URL
   ```

3. **Re-ingest** your playlists. Transcripts are cached, so this only redoes embedding, which is fast.

You may also need to retune the search threshold (see below), since scores differ between models.

---

## Other settings you can tune

| Setting | File | Default | What it does |
| --- | --- | --- | --- |
| `searchThresHold` | `src/controller/search.controller.js` | `0.3` | Minimum similarity score. Higher means stricter: fewer but more relevant results |
| top-k / result count | `src/controller/search.controller.js` | 20 fetched, 5 kept, max 2 per video | How many chunks are considered and returned |
| `chunkDuration` / `OVERLAP` | `src/services/chunker.js` | 20 s / 5 s | Length of each searchable chunk and overlap between chunks |
| `PART_SECONDS` | `src/services/transcriber.js` | `600` | Length of audio parts sent to Whisper. Must stay below Groq's hourly audio limit |
| `audioQuality` | `src/services/audio.js` | `32K` mono | Download quality. Speech doesn't need more |

---

## API reference

Base URL: `http://localhost:8000/api/v1`. Every response uses this shape:

```json
{ "statusCode": 200, "data": { ... }, "message": "...", "success": true }
```

### `POST /ingest`: start ingesting a playlist

```json
{ "playlistUrl": "https://www.youtube.com/playlist?list=PLxxxx" }
```

Returns **202** at once and runs in the background. `data` holds the job status:

```json
{
  "playlistId": "PLxxxx",
  "status": "running",           // running | done | error
  "stage": "transcribing",       // starting | fetching | downloading | transcribing
  "total": 25, "done": 4, "totalChunks": 610,
  "failed": [{ "videoId": "...", "error": "..." }],
  "current": { "videoId": "...", "title": "..." },
  "waitingUntil": 1797527000000  // set while paused for Groq's rate limit
}
```

Calling it again for a playlist that is still running returns the same job; it doesn't start a second one.

### `GET /ingest/:playlistId`: ingest progress

Same `data` as above. Returns **404** if no job exists. Jobs are kept in memory, so a server restart forgets them; re-ingesting resumes thanks to the caches.

### `POST /search`: search a playlist

```json
{ "query": "prim's algorithm", "playlistId": "PLxxxx" }
```

Found:

```json
{
  "covered": true,
  "answer": "Prim's algorithm ek greedy algorithm hai ...",
  "results": [
    {
      "score": 0.71,
      "link": "https://www.youtube.com/watch?v=VIDEO_ID&t=95s",
      "payload": { "title": "...", "videoId": "...", "start": 95.2, "end": 116.8, "text": "..." }
    }
  ]
}
```

Not found: `{ "covered": false, "message": "Topic is not covered in this playlist" }`

---

## Project structure

```
src/
├── index.js                     # starts the server
├── app.js                       # express app, CORS, routes, error handler
├── config/
│   ├── envConfig.js             # reads .env
│   ├── groq.js                  # Groq client
│   ├── qdrant.js                # Qdrant client (URL + optional API key)
│   └── transFormerConfig.js     # embedding model  ← change embedding model here
├── routes/                      # /ingest, /ingest/:playlistId, /search
├── controller/
│   ├── ingest.controller.js     # background ingest jobs
│   └── search.controller.js     # search + ranking  ← threshold here
├── services/
│   ├── youtube.js               # YouTube Data API (playlist → videos)
│   ├── audio.js                 # yt-dlp download → mp3
│   ├── transcriber.js           # Whisper on Groq  ← Whisper model + language here
│   ├── chunker.js               # transcript → 20 s chunks
│   ├── embedder.js              # text → vector
│   ├── vectorStore.js           # Qdrant collection/upsert/search  ← vector size + collection name
│   └── answer.js                # LLM picks chunks + writes answer  ← LLM model + prompt here
├── middleware/errorHandler.js
└── utils/                       # ApiError, ApiResponse
data/                            # generated, git-ignored
├── audio/                       # downloaded mp3s
└── transcripts/                 # cached transcripts (one JSON per video)
```

---

## Troubleshooting

### Groq rate limits (free tier)

Groq's free tier allows about **1800 seconds (30 min) of audio per hour** for Whisper. This limit counts audio **duration**, not file size: lowering the bitrate (the 32 kbps in `audio.js`) makes files smaller, which keeps them under Groq's 25 MB file limit, but a 60-min lecture still costs 3600 seconds. That means a long playlist takes hours: roughly 2 hours of ingesting per hour of lectures. The backend handles this for you:

- audio is sent in 10-minute parts, so no single request is too big
- when the hourly limit is hit, it **waits** for the time Groq asks (the frontend shows "resuming in ~N min") and continues
- every finished part and video is cached, so after a restart, clicking **Ingest** again continues where it stopped

To go faster:

- upgrade to Groq's Dev tier at https://console.groq.com/settings/billing
- or set `WHISPER_SPEED=1.5` to send audio at 1.5× speed, which uses about 33% fewer seconds (timestamps are corrected automatically). **Trade-off:** in testing on Hindi lectures, Whisper skipped some speech at 1.5×, so some topics may not be found.

### Common errors

| Problem | Fix |
| --- | --- |
| Frontend shows "Can't reach the server" | Backend isn't running, or `VITE_BACKEND_URL` has the wrong port |
| CORS error in the browser console | `ORIGIN` in backend `.env` must exactly match the frontend URL (e.g. `http://localhost:5173`, no trailing slash). Restart the backend after changing it |
| `Invalid playlist link` | The link must contain `?list=...`. A single-video link won't work |
| YouTube API error / `API key not valid` | Check `YT_API_KEY` and that **YouTube Data API v3** is enabled for that project |
| `ECONNREFUSED ...:6333` | Qdrant isn't running (`docker start qdrant`) or `QDRANTURL` is wrong |
| Qdrant Cloud `Unauthorized` / 403 | Set `QDRANT_API_KEY`, and make sure the URL ends with `:6333` |
| `Vector dimension error` | You changed the embedding model but not `embeddingSize`/collection. See [embedding model](#3-embedding-model-local-hugging-face) |
| Downloads fail with 403 / `Skipped <id>` | YouTube occasionally blocks requests; the code retries. Update yt-dlp to the latest version: `npm rebuild youtube-dl-exec` |
| `Sign in to confirm you're not a bot` | YouTube has flagged your IP. Turn off any VPN, wait a few hours and ingest again. If it persists, set `YT_COOKIES_FROM_BROWSER` or `YT_COOKIES_FILE` in `.env` and restart. Heavy use can get the account restricted, so use a spare one |
| `spawn ffmpeg ENOENT` | Install ffmpeg, or set `FFMPEG_PATH=/path/to/ffmpeg` in `.env` |
| `yt-dlp` / `python3: not found` | Install Python 3.9+ |
| Search says "not covered" for a topic you know is there | Wait until those videos are ingested, try other words, or lower `searchThresHold` |
| Wrong or garbled transcripts | Set `language` in `transcriber.js` to your lecture language, delete that video's file in `data/transcripts/`, and re-ingest |
