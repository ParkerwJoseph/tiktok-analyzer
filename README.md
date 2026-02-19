# TikTok Viral Score Studio

A modern Next.js web app that lets creators:

- Upload TikTok analytics screenshots and auto-extract metrics (retention, likes, comments, saves, follows, etc.)
- Upload a TikTok video to transcribe and diagnose weak hooks
- Switch between `OpenAI`, `Gemini`, and `Anthropic` for analysis
- Get a blended virality score with metric-level breakdown and tactical next actions, without manual metric entry

## Tech Stack

- Next.js (App Router) + TypeScript
- Tailwind CSS
- OpenAI SDK
- Google Gemini SDK
- Anthropic SDK

## Run Locally

1. Install dependencies:

```bash
npm install
```

2. Copy env file and add API keys:

```bash
cp .env.example .env.local
```

Required keys:

- `OPENAI_API_KEY` (required for video transcription)
- `GEMINI_API_KEY` (required when using Gemini model switch)
- `ANTHROPIC_API_KEY` (required when using Anthropic model switch)
- `GEMINI_MODEL` is optional. If unset, the app auto-detects a supported Gemini `generateContent` model.

3. Start development server:

```bash
npm run dev
```

4. Open:

[http://localhost:3000](http://localhost:3000)

## API Routes

- `POST /api/analyze`
  - Accepts form-data with `provider` and `screenshots[]` (required)
  - Auto-extracts metrics from screenshots, then returns virality analysis + heuristic signal blend

- `POST /api/transcribe`
  - Accepts form-data with `provider`, `video`, and optional `screenshots[]`
  - Transcribes the video (OpenAI) and runs hook optimization with selected provider (can use screenshot-derived context)

## Notes

- Video uploads for transcription are accepted up to 500MB.
- Uploaded videos are automatically converted to transcription-safe audio before OpenAI transcription (including `.mov`) and split into chunks when needed.
- If ffmpeg is not auto-detected, set `FFMPEG_PATH` in `.env.local` to your ffmpeg binary path.
- If Gemini returns model-not-found errors, clear `GEMINI_MODEL` so the app can auto-select from `ListModels`.
- Virality predictions are probabilistic estimates, not official TikTok algorithm outputs.
