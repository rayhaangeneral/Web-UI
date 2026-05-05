export const SETTINGS_STORAGE_KEY = 'ai-studio-settings';

export const DEFAULT_SETTINGS = {
  textProvider: 'gemini',
  imageProvider: 'gemini',
  audioProvider: 'gemini',
  transcriptionProvider: 'groq',

  geminiApiKey: '',
  geminiApiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
  geminiTextModel: 'gemini-2.5-flash-preview-09-2025:generateContent',
  geminiImageModel: 'imagen-4.0-generate-001:predict',
  geminiTtsModel: 'gemini-2.5-flash-preview-tts:generateContent',
  geminiVoiceName: 'Aoede',

  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'llama3',

  customTextApiUrl: 'https://api.openai.com/v1/chat/completions',
  customTextApiKey: '',
  customTextModel: 'gpt-3.5-turbo',
  systemPrompt: 'You are a helpful, intelligent AI assistant.',

  customImageApiUrl: 'https://api.openai.com/v1/images/generations',
  customImageApiKey: '',
  customImageModel: 'dall-e-3',

  customAudioApiUrl: 'https://api.openai.com/v1/audio/speech',
  customAudioApiKey: '',
  customAudioModel: 'tts-1',
  customAudioVoice: 'alloy',
  customAudioResponseFormat: 'wav',

  transcriptionApiUrl: 'https://api.groq.com/openai/v1/audio/transcriptions',
  transcriptionApiKey: '',
  transcriptionModel: 'whisper-large-v3',
  transcriptionTemperature: '0',
  transcriptionResponseFormat: 'verbose_json',
};

export const SETTINGS_ENV_MAP = {
  textProvider: 'VITE_TEXT_PROVIDER',
  imageProvider: 'VITE_IMAGE_PROVIDER',
  audioProvider: 'VITE_AUDIO_PROVIDER',
  transcriptionProvider: 'VITE_TRANSCRIPTION_PROVIDER',
  geminiApiKey: 'VITE_GEMINI_API_KEY',
  geminiApiBaseUrl: 'VITE_GEMINI_API_BASE_URL',
  geminiTextModel: 'VITE_GEMINI_TEXT_MODEL',
  geminiImageModel: 'VITE_GEMINI_IMAGE_MODEL',
  geminiTtsModel: 'VITE_GEMINI_TTS_MODEL',
  geminiVoiceName: 'VITE_GEMINI_VOICE_NAME',
  ollamaUrl: 'VITE_OLLAMA_URL',
  ollamaModel: 'VITE_OLLAMA_MODEL',
  customTextApiUrl: 'VITE_CUSTOM_TEXT_API_URL',
  customTextApiKey: 'VITE_CUSTOM_TEXT_API_KEY',
  customTextModel: 'VITE_CUSTOM_TEXT_MODEL',
  systemPrompt: 'VITE_SYSTEM_PROMPT',
  customImageApiUrl: 'VITE_CUSTOM_IMAGE_API_URL',
  customImageApiKey: 'VITE_CUSTOM_IMAGE_API_KEY',
  customImageModel: 'VITE_CUSTOM_IMAGE_MODEL',
  customAudioApiUrl: 'VITE_CUSTOM_AUDIO_API_URL',
  customAudioApiKey: 'VITE_CUSTOM_AUDIO_API_KEY',
  customAudioModel: 'VITE_CUSTOM_AUDIO_MODEL',
  customAudioVoice: 'VITE_CUSTOM_AUDIO_VOICE',
  customAudioResponseFormat: 'VITE_CUSTOM_AUDIO_RESPONSE_FORMAT',
  transcriptionApiUrl: 'VITE_TRANSCRIPTION_API_URL',
  transcriptionApiKey: 'VITE_TRANSCRIPTION_API_KEY',
  transcriptionModel: 'VITE_TRANSCRIPTION_MODEL',
  transcriptionTemperature: 'VITE_TRANSCRIPTION_TEMPERATURE',
  transcriptionResponseFormat: 'VITE_TRANSCRIPTION_RESPONSE_FORMAT',
};

export const ENV_BACKED_SETTING_KEYS = Object.keys(SETTINGS_ENV_MAP);

export const sanitizeSettings = (rawSettings = {}) => {
  const nextSettings = { ...DEFAULT_SETTINGS };

  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (rawSettings[key] !== undefined && rawSettings[key] !== null) {
      nextSettings[key] = String(rawSettings[key]);
    }
  }

  return nextSettings;
};

export const applyEnvToSettings = (baseSettings, envSource = {}) => {
  const nextSettings = sanitizeSettings(baseSettings);

  for (const [key, envName] of Object.entries(SETTINGS_ENV_MAP)) {
    const value = envSource?.[envName];
    if (value !== undefined && value !== null && value !== '') {
      nextSettings[key] = key === 'systemPrompt'
        ? String(value).replace(/\\n/g, '\n')
        : String(value);
    }
  }

  return nextSettings;
};

export const settingsToEnv = (settings) => {
  const normalizedSettings = sanitizeSettings(settings);
  const envValues = {};

  for (const [key, envName] of Object.entries(SETTINGS_ENV_MAP)) {
    envValues[envName] = normalizedSettings[key] ?? '';
  }

  return envValues;
};
