# My AI App

A multi-provider AI chat interface built with React and Vite. Supports text generation, image generation, text-to-speech, and speech-to-text transcription through various AI providers.

## Features

- **Multi-Provider Support**: Gemini, Ollama, OpenAI-compatible APIs, Groq
- **Text Chat**: Conversational AI with customizable system prompts
- **Image Generation**: Create images using Gemini or DALL-E
- **Text-to-Speech**: Convert text to audio with multiple voice options
- **Speech-to-Text**: Transcribe audio using Whisper models
- **Chat History**: Save and manage conversations via Appwrite
- **Responsive UI**: Built with Tailwind CSS

## Tech Stack

- **Frontend**: React 19, Vite 8, Tailwind CSS 3
- **Icons**: Lucide React
- **Backend**: Appwrite (database), Firebase (auth)
- **AI APIs**: Gemini, Ollama, OpenAI-compatible, Groq

## Quick Start

```bash
# Install dependencies
npm install

# Copy environment file and add your API keys
cp .env.example .env

# Start development server
npm run dev
```

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `VITE_GEMINI_API_KEY` | Google Gemini API key | - |
| `VITE_TEXT_PROVIDER` | Text provider: `gemini`, `ollama`, `custom` | `gemini` |
| `VITE_IMAGE_PROVIDER` | Image provider: `gemini`, `custom` | `gemini` |
| `VITE_AUDIO_PROVIDER` | TTS provider: `gemini`, `custom` | `gemini` |
| `VITE_TRANSCRIPTION_PROVIDER` | STT provider: `groq`, `custom` | `groq` |

See `.env.example` for the full list of configuration options.

## Available Scripts

- `npm run dev` - Start development server
- `npm run build` - Build for production
- `npm run preview` - Preview production build
- `npm run lint` - Run ESLint

## Project Structure

```
src/
├── App.jsx           # Main application component
├── config/
│   └── settings.js   # Default settings and env mapping
├── assets/           # Static assets
└── main.jsx          # Entry point
```
