import { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Settings, MessageSquare, Database, Paperclip, Send, 
  Globe, Image as ImageIcon, Mic, X, Menu, Play, Plus, 
  Trash2, Save, Code, Loader2, Link as LinkIcon, Volume2,
  Wand2, BrainCircuit, Sparkles
} from 'lucide-react';
import { Client, Databases, ID } from 'appwrite';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  applyEnvToSettings,
  sanitizeSettings,
} from './config/settings';

const client = new Client()
  .setEndpoint(import.meta.env.VITE_APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1')
  .setProject(import.meta.env.VITE_APPWRITE_PROJECT_ID || '69f9eb8d003847defb20');

const databases = new Databases(client);
const APPWRITE_DATABASE_ID = import.meta.env.VITE_APPWRITE_DATABASE_ID || 'YOUR_DATABASE_ID';
const APPWRITE_COLLECTION_ID = import.meta.env.VITE_APPWRITE_COLLECTION_ID || 'YOUR_COLLECTION_ID';
const CONFIG_SYNC_ENDPOINT = '/__app/settings';

const buildGeminiUrl = (settings, modelPath) => {
  if (!settings.geminiApiKey.trim()) {
    throw new Error('Missing Gemini API key. Add it in Settings or save `VITE_GEMINI_API_KEY` to your `.env` file.');
  }

  const normalizedBaseUrl = settings.geminiApiBaseUrl.trim().replace(/\/+$/, '');
  return `${normalizedBaseUrl}/${modelPath}?key=${encodeURIComponent(settings.geminiApiKey.trim())}`;
};

const getSpeechResponseFormat = (settings) => {
  const endpoint = settings.customAudioApiUrl.trim().toLowerCase();
  const model = settings.customAudioModel.trim().toLowerCase();

  if (endpoint.includes('api.groq.com/openai/v1/audio/speech') || model.startsWith('canopylabs/orpheus')) {
    return 'wav';
  }

  return settings.customAudioResponseFormat;
};

const AUDIO_FORMAT_METADATA = {
  wav: { mimeType: 'audio/wav', extension: 'wav' },
  mp3: { mimeType: 'audio/mpeg', extension: 'mp3' },
  flac: { mimeType: 'audio/flac', extension: 'flac' },
  opus: { mimeType: 'audio/ogg', extension: 'opus' },
  pcm: { mimeType: 'audio/wav', extension: 'wav' },
};

const getAudioFormatMetadata = (format) => AUDIO_FORMAT_METADATA[format] || AUDIO_FORMAT_METADATA.wav;

// --- Utility Functions ---
const fetchWithRetry = async (url, options, retries = 5, returnType = 'json') => {
  let delay = 1000;
  for (let i = 0; i < retries; i++) {
    try {
      const response = await fetch(url, options);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`HTTP error! status: ${response.status} - ${errorText}`);
      }
      if (returnType === 'response') return response;
      if (returnType === 'blob') return await response.blob();
      if (returnType === 'text') return await response.text();
      return await response.json();
    } catch (e) {
      if (i === retries - 1) throw e;
      await new Promise(res => setTimeout(res, delay));
      delay *= 2;
    }
  }
};

const fetchAudioAsset = async (url, options, responseFormat) => {
  const response = await fetchWithRetry(url, options, 5, 'response');
  const sourceBlob = await response.blob();
  const formatMetadata = getAudioFormatMetadata(responseFormat);
  const headerMimeType = response.headers.get('content-type')?.split(';')[0]?.trim();
  const mimeType = headerMimeType || sourceBlob.type || formatMetadata.mimeType;
  const normalizedBlob = sourceBlob.type === mimeType ? sourceBlob : sourceBlob.slice(0, sourceBlob.size, mimeType);

  return {
    url: URL.createObjectURL(normalizedBlob),
    mimeType,
    fileName: `speech-${Date.now()}.${formatMetadata.extension}`,
  };
};

// TTS Audio Utilities
const writeString = (view, offset, string) => {
  for (let i = 0; i < string.length; i++) view.setUint8(offset + i, string.charCodeAt(i));
};

const pcmToWav = (pcmData, sampleRate) => {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcmData.length;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  const pcmArray = new Uint8Array(pcmData);
  for (let i = 0; i < dataSize; i++) view.setUint8(44 + i, pcmArray[i]);

  return new Blob([view], { type: 'audio/wav' });
};

const base64ToArrayBuffer = (base64) => {
  const binaryString = window.atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
  return bytes.buffer;
};

// --- Components ---

// Basic Markdown & Code Renderer
const MarkdownRenderer = ({ content }) => {
  if (!content) return null;
  const blocks = content.split(/(```[\s\S]*?```)/g);
  
  return (
    <div className="space-y-4 text-gray-200 leading-relaxed text-sm md:text-base">
      {blocks.map((block, index) => {
        if (block.startsWith('```') && block.endsWith('```')) {
          const lines = block.slice(3, -3).split('\n');
          const language = lines[0].trim();
          const code = lines.slice(1).join('\n');
          return (
            <div key={index} className="relative rounded-lg overflow-hidden bg-gray-950 border border-gray-800 my-4 shadow-md">
              <div className="flex justify-between items-center px-4 py-2 bg-gray-900 border-b border-gray-800">
                <span className="text-xs font-mono text-gray-400">{language || 'text'}</span>
                <button 
                  onClick={() => navigator.clipboard.writeText(code)}
                  className="text-xs text-gray-400 hover:text-white transition-colors"
                >
                  Copy
                </button>
              </div>
              <pre className="p-4 overflow-x-auto text-sm font-mono text-gray-300">
                <code>{code}</code>
              </pre>
            </div>
          );
        }
        
        // Basic inline formatting (bold, italics, newlines)
        return (
          <div key={index} className="whitespace-pre-wrap">
            {block.split('\n').map((line, i) => {
              // Very basic inline bold parser
              const parsedLine = line.split(/(\*\*.*?\*\*)/g).map((part, j) => {
                if (part.startsWith('**') && part.endsWith('**')) {
                  return <strong key={j} className="font-bold text-white">{part.slice(2, -2)}</strong>;
                }
                return part;
              });
              return <span key={i}>{parsedLine}{i !== line.split('\n').length - 1 && <br />}</span>;
            })}
          </div>
        );
      })}
    </div>
  );
};

export default function App() {
  // Authentication & DB State
  const [, setUser] = useState(null);
  const [, setDb] = useState(null);
  
  // App State
  const [activeTab, setActiveTab] = useState('chat'); // chat, artifacts, settings
  const [sidebarOpen, setSidebarOpen] = useState(false);
  
  // Chat State
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [attachments, setAttachments] = useState([]); // {type: 'image'|'text', data: string, name: string}
  const [webSearchEnabled, setWebSearchEnabled] = useState(false);
  const [isImageMode, setIsImageMode] = useState(false);
  const [isAudioMode, setIsAudioMode] = useState(false);
  const [isTranscriptionMode, setIsTranscriptionMode] = useState(false);
  
  // LLM Tool States
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  
  // Settings State
  const [settings, setSettings] = useState(() => {
    if (typeof window === 'undefined') {
      return sanitizeSettings(DEFAULT_SETTINGS);
    }

    try {
      const storedSettings = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!storedSettings) {
        return applyEnvToSettings(DEFAULT_SETTINGS, import.meta.env);
      }

      const parsedSettings = JSON.parse(storedSettings);
      return applyEnvToSettings({
        ...DEFAULT_SETTINGS,
        ...parsedSettings
      }, import.meta.env);
    } catch (error) {
      console.error('Failed to load saved settings:', error);
      return applyEnvToSettings(DEFAULT_SETTINGS, import.meta.env);
    }
  });
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [isLoadingConfig, setIsLoadingConfig] = useState(false);
  const [configSyncMessage, setConfigSyncMessage] = useState('');
  const [configSyncError, setConfigSyncError] = useState('');

  // Artifacts State (KV Store)
  const [artifacts, setArtifacts] = useState({});
  const [artifactDocumentIds, setArtifactDocumentIds] = useState({});
  const [newArtifactKey, setNewArtifactKey] = useState('');
  const [newArtifactValue, setNewArtifactValue] = useState('');

  const chatEndRef = useRef(null);

  // --- Firebase Initialization ---
  useEffect(() => {
    let unsubscribeAuth;
    const initApp = async () => {
      try {
        const firebaseConfig = JSON.parse(typeof globalThis.__firebase_config !== 'undefined' ? globalThis.__firebase_config : '{}');
        const app = initializeApp(firebaseConfig);
        const auth = getAuth(app);
        setDb(getFirestore(app));

        if (typeof globalThis.__initial_auth_token !== 'undefined' && globalThis.__initial_auth_token) {
          await signInWithCustomToken(auth, globalThis.__initial_auth_token);
        } else {
          await signInAnonymously(auth);
        }

        unsubscribeAuth = onAuthStateChanged(auth, (u) => {
          setUser(u);
        });
      } catch (err) {
        console.error("Firebase init failed:", err);
      }
    };
    initApp();
    return () => unsubscribeAuth && unsubscribeAuth();
  }, []);

  const loadArtifacts = useCallback(async () => {
    try {
      const { documents } = await databases.listDocuments(
        APPWRITE_DATABASE_ID,
        APPWRITE_COLLECTION_ID
      );

      const nextArtifacts = {};
      const nextDocumentIds = {};

      documents.forEach((document) => {
        if (!document.key) return;
        nextArtifacts[document.key] = document.value ?? '';
        nextDocumentIds[document.key] = document.$id;
      });

      setArtifacts(nextArtifacts);
      setArtifactDocumentIds(nextDocumentIds);
    } catch (error) {
      console.error('Appwrite artifact sync error:', error);
    }
  }, []);

  useEffect(() => {
    loadArtifacts();
  }, [loadArtifacts]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch (error) {
      console.error('Failed to persist settings:', error);
    }
  }, [settings]);

  const handleLoadConfigFromEnv = useCallback(async () => {
    setIsLoadingConfig(true);
    setConfigSyncError('');
    setConfigSyncMessage('');

    try {
      const response = await fetch(CONFIG_SYNC_ENDPOINT);
      if (!response.ok) {
        throw new Error('Config sync endpoint is unavailable. Run the app through the local Vite server to read `.env` from the frontend.');
      }

      const data = await response.json();
      const nextSettings = sanitizeSettings(data.settings);
      setSettings(nextSettings);
      setConfigSyncMessage('Loaded config from `.env` into the frontend.');
    } catch (error) {
      setConfigSyncError(error.message);
    } finally {
      setIsLoadingConfig(false);
    }
  }, []);

  const handleSaveConfigToEnv = useCallback(async () => {
    setIsSavingConfig(true);
    setConfigSyncError('');
    setConfigSyncMessage('');

    try {
      const response = await fetch(CONFIG_SYNC_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings })
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to save config to `.env`.');
      }

      const data = await response.json();
      const nextSettings = sanitizeSettings(data.settings);
      setSettings(nextSettings);
      setConfigSyncMessage('Saved config to `.env`. The current tab already uses these values; restart Vite only if you want `import.meta.env` refreshed too.');
    } catch (error) {
      setConfigSyncError(error.message);
    } finally {
      setIsSavingConfig(false);
    }
  }, [settings]);

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  // --- Handlers ---

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (file.type.startsWith('audio/')) {
      setAttachments((prev) => [...prev, { type: 'audio', file, mimeType: file.type, name: file.name, size: file.size }]);
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64Data = event.target.result.split(',')[1];
      if (file.type.startsWith('image/')) {
        setAttachments((prev) => [...prev, { type: 'image', mimeType: file.type, data: base64Data, name: file.name }]);
      } else {
        // Assume text
        const textContent = atob(base64Data);
        setAttachments((prev) => [...prev, { type: 'text', data: textContent, name: file.name }]);
      }
    };
    
    if (file.type.startsWith('image/')) {
      reader.readAsDataURL(file);
    } else {
      reader.readAsDataURL(new Blob([file], { type: 'text/plain' }));
    }
  };

  const removeAttachment = (index) => {
    setAttachments(attachments.filter((_, i) => i !== index));
  };

  const saveArtifactRecord = useCallback(async (key, value) => {
    const documentId = artifactDocumentIds[key];

    if (documentId) {
      await databases.updateDocument(
        APPWRITE_DATABASE_ID,
        APPWRITE_COLLECTION_ID,
        documentId,
        {
          key,
          value
        }
      );

      setArtifacts((prev) => ({
        ...prev,
        [key]: value
      }));

      return documentId;
    }

    const document = await databases.createDocument(
      APPWRITE_DATABASE_ID,
      APPWRITE_COLLECTION_ID,
      ID.unique(),
      {
        key,
        value
      }
    );

    setArtifacts((prev) => ({
      ...prev,
      [key]: value
    }));
    setArtifactDocumentIds((prev) => ({
      ...prev,
      [key]: document.$id
    }));

    return document.$id;
  }, [artifactDocumentIds]);

  const handleSendMessage = async () => {
    if ((!input.trim() && attachments.length === 0) || isTyping) return;

    const userText = input.trim();
    setInput('');
    const currentAttachments = [...attachments];
    setAttachments([]);
    
    const isImageGen = isImageMode || userText.toLowerCase().startsWith('/imagine ');
    const isAudioGen = isAudioMode || userText.toLowerCase().startsWith('/audio ');
    const isTranscription = isTranscriptionMode || userText.toLowerCase().startsWith('/transcribe');
    
    let promptText = userText;
    if (userText.toLowerCase().startsWith('/imagine ')) {
      promptText = userText.replace(/^\/imagine\s+/i, '');
    } else if (userText.toLowerCase().startsWith('/audio ')) {
      promptText = userText.replace(/^\/audio\s+/i, '');
    } else if (userText.toLowerCase().startsWith('/transcribe')) {
      promptText = userText.replace(/^\/transcribe\s+/i, '');
    }

    const newUserMsg = {
      role: 'user',
      content: userText,
      attachments: currentAttachments,
      timestamp: Date.now()
    };
    
    setMessages(prev => [...prev, newUserMsg]);
    setIsTyping(true);

    try {
      // --- Audio Transcription Pipeline ---
      if (isTranscription) {
        const audioAttachment = currentAttachments.find((attachment) => attachment.type === 'audio');
        if (!audioAttachment?.file) {
          throw new Error('Attach an audio file to use transcription mode.');
        }

        const formData = new FormData();
        formData.append('model', settings.transcriptionModel);
        formData.append('file', audioAttachment.file, audioAttachment.name);
        if (settings.transcriptionTemperature !== '') {
          formData.append('temperature', settings.transcriptionTemperature);
        }
        if (settings.transcriptionResponseFormat) {
          formData.append('response_format', settings.transcriptionResponseFormat);
        }
        if (promptText.trim()) {
          formData.append('prompt', promptText.trim());
        }

        const headers = {};
        if (settings.transcriptionApiKey) {
          headers.Authorization = `Bearer ${settings.transcriptionApiKey}`;
        }

        const returnType = ['json', 'verbose_json'].includes(settings.transcriptionResponseFormat) ? 'json' : 'text';
        const result = await fetchWithRetry(settings.transcriptionApiUrl, {
          method: 'POST',
          headers,
          body: formData
        }, 5, returnType);

        const transcriptText = typeof result === 'string'
          ? result
          : result.text || result.segments?.map((segment) => segment.text).join(' ').trim() || 'No transcription returned.';

        setMessages((prev) => [...prev, { role: 'model', content: transcriptText, timestamp: Date.now() }]);
        setIsTyping(false);
        return;
      }

      // --- Audio Generation Pipeline ---
      if (isAudioGen) {
        let audioUrl = '';
        
        if (settings.audioProvider === 'gemini') {
          const payload = {
            contents: [{ parts: [{ text: promptText }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: settings.geminiVoiceName } } }
            }
          };
          const result = await fetchWithRetry(buildGeminiUrl(settings, settings.geminiTtsModel), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });

          const audioPart = result.candidates?.[0]?.content?.parts?.[0]?.inlineData;
          if (audioPart && audioPart.mimeType.startsWith('audio/L16')) {
            const sampleRateMatch = audioPart.mimeType.match(/rate=(\d+)/);
            const sampleRate = sampleRateMatch ? parseInt(sampleRateMatch[1], 10) : 24000;
            const pcmBuffer = base64ToArrayBuffer(audioPart.data);
            const wavBlob = pcmToWav(pcmBuffer, sampleRate);
            audioUrl = URL.createObjectURL(wavBlob);
          } else {
            throw new Error('Failed to generate audio from Gemini.');
          }
        } else if (settings.audioProvider === 'custom') {
          const responseFormat = getSpeechResponseFormat(settings);
          const payload = {
            model: settings.customAudioModel,
            input: promptText,
            voice: settings.customAudioVoice,
            response_format: responseFormat
          };
          const headers = { 'Content-Type': 'application/json' };
          if (settings.customAudioApiKey) headers.Authorization = `Bearer ${settings.customAudioApiKey}`;

          const audioAsset = await fetchAudioAsset(settings.customAudioApiUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload)
          }, responseFormat);
          audioUrl = audioAsset.url;

          setMessages((prev) => [...prev, {
            role: 'model',
            type: 'audio',
            content: audioAsset.url,
            mimeType: audioAsset.mimeType,
            fileName: audioAsset.fileName,
            timestamp: Date.now()
          }]);
          setIsTyping(false);
          return;
        }

        setMessages((prev) => [...prev, { role: 'model', type: 'audio', content: audioUrl, mimeType: 'audio/wav', fileName: `speech-${Date.now()}.wav`, timestamp: Date.now() }]);
        setIsTyping(false);
        return;
      }

      // --- Image Generation Pipeline ---
      if (isImageGen) {
        let imageUrl = '';
        
        if (settings.imageProvider === 'gemini') {
          const payload = { instances: { prompt: promptText }, parameters: { sampleCount: 1 } };
          const result = await fetchWithRetry(buildGeminiUrl(settings, settings.geminiImageModel), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          
          if (result.predictions && result.predictions[0]) {
            imageUrl = `data:image/png;base64,${result.predictions[0].bytesBase64Encoded}`;
          } else {
            throw new Error("Failed to generate image from Gemini.");
          }
        } else if (settings.imageProvider === 'custom') {
          const payload = {
            model: settings.customImageModel,
            prompt: promptText,
            n: 1,
            size: "1024x1024",
            response_format: "b64_json"
          };
          const headers = { 'Content-Type': 'application/json' };
          if (settings.customImageApiKey) headers['Authorization'] = `Bearer ${settings.customImageApiKey}`;
          
          const result = await fetchWithRetry(settings.customImageApiUrl, {
            method: 'POST',
            headers: headers,
            body: JSON.stringify(payload)
          });

          if (result.data && result.data[0]?.b64_json) {
            imageUrl = `data:image/png;base64,${result.data[0].b64_json}`;
          } else if (result.data && result.data[0]?.url) {
            // Fallback if API only supports returning URLs
            imageUrl = result.data[0].url;
          } else {
             throw new Error("Failed to generate image from Custom API.");
          }
        }

        setMessages(prev => [...prev, { role: 'model', type: 'image', content: imageUrl, timestamp: Date.now() }]);
        setIsTyping(false);
        return;
      }

      // --- Text Generation Pipeline ---
      
      // Build Context from Artifacts and Text Attachments
      let contextPrefix = "";
      if (Object.keys(artifacts).length > 0) {
        contextPrefix += "[System Context: User Data]\n" + Object.entries(artifacts).map(([k,v]) => `${k}: ${v}`).join('\n') + "\n\n";
      }
      currentAttachments.filter(a => a.type === 'text').forEach(a => {
        contextPrefix += `[Context Document: ${a.name}]\n${a.data}\n\n`;
      });

      const finalPrompt = contextPrefix ? `${contextPrefix}User: ${promptText}` : promptText;

      if (settings.textProvider === 'ollama') {
        // OLLAMA API CALL
        const ollamaHistory = messages.map(m => ({
          role: m.role === 'model' ? 'assistant' : m.role,
          content: m.content
        }));
        
        const response = await fetch(`${settings.ollamaUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: settings.ollamaModel,
            messages: [
              { role: 'system', content: settings.systemPrompt },
              ...ollamaHistory,
              { role: 'user', content: finalPrompt }
            ],
            stream: false
          })
        });
        
        if (!response.ok) throw new Error("Ollama request failed. Ensure it's running and CORS is configured.");
        const data = await response.json();
        
        setMessages(prev => [...prev, { role: 'model', content: data.message.content, timestamp: Date.now() }]);

      } else if (settings.textProvider === 'custom') {
        // CUSTOM API CALL (OpenAI Compatible)
        const customHistory = messages.map(m => {
          let content = m.content;
          if (m.attachments && m.attachments.some(a => a.type === 'image')) {
            content = [{ type: 'text', text: m.content }];
            m.attachments.filter(a => a.type === 'image').forEach(a => {
              content.push({ type: 'image_url', image_url: { url: `data:${a.mimeType};base64,${a.data}` } });
            });
          }
          return {
            role: m.role === 'model' ? 'assistant' : m.role,
            content: content
          };
        });

        let userContent = finalPrompt;
        if (currentAttachments.some(a => a.type === 'image')) {
          userContent = [{ type: 'text', text: finalPrompt }];
          currentAttachments.filter(a => a.type === 'image').forEach(a => {
            userContent.push({ type: 'image_url', image_url: { url: `data:${a.mimeType};base64,${a.data}` } });
          });
        }

        const payload = {
          model: settings.customTextModel,
          messages: [
            { role: 'system', content: settings.systemPrompt },
            ...customHistory,
            { role: 'user', content: userContent }
          ]
        };

        const headers = { 'Content-Type': 'application/json' };
        if (settings.customTextApiKey) {
          headers['Authorization'] = `Bearer ${settings.customTextApiKey}`;
        }

        const data = await fetchWithRetry(settings.customTextApiUrl, {
          method: 'POST',
          headers: headers,
          body: JSON.stringify(payload)
        });

        const replyText = data.choices?.[0]?.message?.content || "No response generated.";
        setMessages(prev => [...prev, { role: 'model', content: replyText, timestamp: Date.now() }]);

      } else {
        // GEMINI API CALL
        const geminiHistory = messages.map(m => {
          const parts = [{ text: m.content }];
          if (m.attachments) {
            m.attachments.filter(a => a.type === 'image').forEach(a => {
              parts.push({ inlineData: { mimeType: a.mimeType, data: a.data } });
            });
          }
          return { role: m.role, parts };
        });

        const currentParts = [{ text: finalPrompt }];
        currentAttachments.filter(a => a.type === 'image').forEach(a => {
           currentParts.push({ inlineData: { mimeType: a.mimeType, data: a.data } });
        });

        const payload = {
          contents: [ ...geminiHistory, { role: 'user', parts: currentParts } ],
          systemInstruction: { parts: [{ text: settings.systemPrompt }] }
        };

        if (webSearchEnabled) {
          payload.tools = [{ google_search: {} }];
        }

        const result = await fetchWithRetry(buildGeminiUrl(settings, settings.geminiTextModel), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        const replyText = result.candidates?.[0]?.content?.parts?.[0]?.text || "No response generated.";
        let groundingData = null;
        
        if (webSearchEnabled && result.candidates?.[0]?.groundingMetadata?.groundingAttributions) {
           groundingData = result.candidates[0].groundingMetadata.groundingAttributions.map(a => ({
             uri: a.web?.uri, title: a.web?.title
           })).filter(a => a.uri);
        }

        setMessages(prev => [...prev, { 
          role: 'model', 
          content: replyText, 
          sources: groundingData,
          timestamp: Date.now() 
        }]);
      }
    } catch (err) {
      setMessages(prev => [...prev, { role: 'error', content: err.message, timestamp: Date.now() }]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleTTS = async (text) => {
    try {
      if (settings.audioProvider === 'gemini') {
        const payload = {
          contents: [{ parts: [{ text }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: settings.geminiVoiceName } } }
          }
        };
        const result = await fetchWithRetry(buildGeminiUrl(settings, settings.geminiTtsModel), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        const audioPart = result.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (audioPart && audioPart.mimeType.startsWith('audio/L16')) {
          const sampleRateMatch = audioPart.mimeType.match(/rate=(\d+)/);
          const sampleRate = sampleRateMatch ? parseInt(sampleRateMatch[1], 10) : 24000;
          const pcmBuffer = base64ToArrayBuffer(audioPart.data);
          const wavBlob = pcmToWav(pcmBuffer, sampleRate);
          const audioUrl = URL.createObjectURL(wavBlob);
          const audio = new Audio(audioUrl);
          audio.play();
        }
      } else if (settings.audioProvider === 'custom') {
        // Custom OpenAI-Compatible Audio endpoint
        const responseFormat = getSpeechResponseFormat(settings);
        const payload = {
          model: settings.customAudioModel,
          input: text,
          voice: settings.customAudioVoice,
          response_format: responseFormat
        };
        const headers = { 'Content-Type': 'application/json' };
        if (settings.customAudioApiKey) {
          headers['Authorization'] = `Bearer ${settings.customAudioApiKey}`;
        }

        const audioAsset = await fetchAudioAsset(settings.customAudioApiUrl, {
          method: 'POST',
          headers: headers,
          body: JSON.stringify(payload)
        }, responseFormat);

        const audio = new Audio(audioAsset.url);
        audio.play();
      }
    } catch (err) {
      console.error("TTS Failed:", err);
      setMessages(prev => [...prev, { role: 'error', content: `Audio generation failed: ${err.message}`, timestamp: Date.now() }]);
    }
  };

  // --- Artifact Handlers ---
  const saveArtifact = async () => {
    if (!newArtifactKey.trim() || !newArtifactValue.trim()) return;

    const trimmedKey = newArtifactKey.trim();
    const trimmedValue = newArtifactValue.trim();

    try {
      await saveArtifactRecord(trimmedKey, trimmedValue);
      setNewArtifactKey('');
      setNewArtifactValue('');
    } catch (error) {
      console.log(error);
    }
  };

  const deleteArtifact = async (key) => {
    const documentId = artifactDocumentIds[key];
    if (!documentId) return;

    try {
      await databases.deleteDocument(
        APPWRITE_DATABASE_ID,
        APPWRITE_COLLECTION_ID,
        documentId
      );

      setArtifacts((prev) => {
        const nextArtifacts = { ...prev };
        delete nextArtifacts[key];
        return nextArtifacts;
      });
      setArtifactDocumentIds((prev) => {
        const nextDocumentIds = { ...prev };
        delete nextDocumentIds[key];
        return nextDocumentIds;
      });
    } catch (err) {
      console.error('Failed to delete artifact', err);
    }
  };

  // --- LLM Powered Features (Gemini API) ---
  const handleEnhancePrompt = async () => {
    if (!input.trim() || isEnhancing) return;

    setIsEnhancing(true);
    try {
      const payload = {
        contents: [{
          role: 'user',
          parts: [{
            text: `Enhance the following prompt to be highly detailed, clear, and effective for an AI assistant. Return ONLY the enhanced text, without any introductory or conversational text.\n\nDraft Prompt: ${input}`
          }]
        }]
      };
      const result = await fetchWithRetry(buildGeminiUrl(settings, settings.geminiTextModel), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const enhancedText = result.candidates?.[0]?.content?.parts?.[0]?.text;
      if (enhancedText) {
        setInput(enhancedText.trim());
      }
    } catch (err) {
      console.error('Failed to enhance prompt:', err);
    } finally {
      setIsEnhancing(false);
    }
  };

  const handleAutoExtractMemory = async () => {
    if (messages.length === 0 || isExtracting) return;

    setIsExtracting(true);
    try {
      const chatHistory = messages.map((message) => `${message.role === 'user' ? 'User' : 'AI'}: ${message.content}`).join('\n');
      const payload = {
        contents: [{
          role: 'user',
          parts: [{
            text: `Analyze the following conversation and extract any important user facts, preferences, or permanent context rules. Output the result as a valid JSON object where keys are short descriptor strings (for example "user_name", "coding_preference") and values are the string facts. If nothing useful is found, return {}. Do not include markdown formatting.\n\nConversation:\n${chatHistory}`
          }]
        }],
        generationConfig: { responseMimeType: 'application/json' }
      };
      const result = await fetchWithRetry(buildGeminiUrl(settings, settings.geminiTextModel), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const jsonText = result.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!jsonText) return;

      const extractedData = JSON.parse(jsonText);
      for (const [key, value] of Object.entries(extractedData)) {
        await saveArtifactRecord(key, String(value));
      }
    } catch (err) {
      console.error('Failed to auto-extract memory:', err);
    } finally {
      setIsExtracting(false);
    }
  };

  // --- UI Renderers ---

  const renderSidebar = () => (
    <div className={`fixed inset-y-0 left-0 z-40 w-64 bg-gray-950 border-r border-gray-800 transform transition-transform duration-300 ease-in-out flex flex-col ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'} md:relative md:translate-x-0`}>
      <div className="p-4 flex items-center justify-between border-b border-gray-800">
        <h1 className="text-xl font-bold bg-gradient-to-r from-blue-400 to-purple-500 bg-clip-text text-transparent">AI Studio</h1>
        <button onClick={() => setSidebarOpen(false)} className="md:hidden text-gray-400 hover:text-white">
          <X size={20} />
        </button>
      </div>
      
      <div className="flex-1 overflow-y-auto py-4">
        <nav className="space-y-1 px-2">
          <button onClick={() => {setActiveTab('chat'); setSidebarOpen(false);}} className={`w-full flex items-center px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${activeTab === 'chat' ? 'bg-gray-800 text-white' : 'text-gray-400 hover:bg-gray-800/50 hover:text-gray-200'}`}>
            <MessageSquare size={18} className="mr-3" /> Chat Session
          </button>
          <button onClick={() => {setActiveTab('artifacts'); setSidebarOpen(false);}} className={`w-full flex items-center px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${activeTab === 'artifacts' ? 'bg-gray-800 text-white' : 'text-gray-400 hover:bg-gray-800/50 hover:text-gray-200'}`}>
            <Database size={18} className="mr-3" /> Artifacts (KV Store)
          </button>
          <button onClick={() => {setActiveTab('settings'); setSidebarOpen(false);}} className={`w-full flex items-center px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${activeTab === 'settings' ? 'bg-gray-800 text-white' : 'text-gray-400 hover:bg-gray-800/50 hover:text-gray-200'}`}>
            <Settings size={18} className="mr-3" /> Settings
          </button>
        </nav>
      </div>

      <div className="p-4 border-t border-gray-800">
        <div className="text-xs text-gray-500 flex items-center">
          <div className="w-2 h-2 rounded-full bg-green-500 mr-2 animate-pulse"></div>
          {settings.textProvider === 'gemini' ? 'Gemini 2.5 Active' : settings.textProvider === 'ollama' ? 'Ollama Local Active' : 'Custom API Active'}
        </div>
      </div>
    </div>
  );

  const renderChatTab = () => (
    <div className="flex-1 flex flex-col h-full bg-gray-900">
      {/* Header */}
      <header className="h-14 flex items-center px-4 border-b border-gray-800 bg-gray-900/50 backdrop-blur-sm sticky top-0 z-10">
        <button onClick={() => setSidebarOpen(true)} className="md:hidden mr-4 text-gray-400 hover:text-white">
          <Menu size={24} />
        </button>
        <h2 className="text-sm font-semibold text-gray-200 flex items-center">
          {settings.textProvider === 'gemini' ? <Globe size={16} className="mr-2 text-blue-400" /> : settings.textProvider === 'ollama' ? <Database size={16} className="mr-2 text-purple-400" /> : <Code size={16} className="mr-2 text-green-400" />}
          {settings.textProvider === 'gemini' ? 'Gemini Cloud' : settings.textProvider === 'ollama' ? `Ollama (${settings.ollamaModel})` : `Custom (${settings.customTextModel})`}
        </h2>
      </header>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-gray-500 space-y-4">
            <div className="w-16 h-16 rounded-2xl bg-gray-800 flex items-center justify-center">
              <MessageSquare size={32} className="text-gray-600" />
            </div>
            <p className="text-lg">How can I help you today?</p>
            <div className="flex space-x-4 mt-4">
              <span className="text-xs bg-gray-800 px-3 py-1 rounded-full">Try: /imagine a futuristic city</span>
              <span className="text-xs bg-gray-800 px-3 py-1 rounded-full">Try: /audio a calm welcome message</span>
              <span className="text-xs bg-gray-800 px-3 py-1 rounded-full">Try: /transcribe with an audio upload</span>
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => (
            <div key={idx} className={`flex max-w-4xl mx-auto ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div className={`flex items-start space-x-3 max-w-[85%] ${msg.role === 'user' ? 'flex-row-reverse space-x-reverse' : ''}`}>
                
                {/* Avatar */}
                <div className={`flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center mt-1 ${msg.role === 'user' ? 'bg-blue-600' : msg.role === 'error' ? 'bg-red-600' : 'bg-purple-600'}`}>
                  {msg.role === 'user' ? <span className="text-xs font-bold">U</span> : <Code size={14} className="text-white" />}
                </div>

                {/* Content */}
                <div className={`flex flex-col space-y-2 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                  <div className={`p-4 rounded-2xl ${msg.role === 'user' ? 'bg-blue-600/20 text-blue-50' : msg.role === 'error' ? 'bg-red-900/50 text-red-200 border border-red-800' : 'bg-gray-800 border border-gray-700'}`}>
                    
                    {/* Render Image Attachments in User Msg */}
                    {msg.attachments?.filter(a => a.type === 'image').length > 0 && (
                       <div className="flex flex-wrap gap-2 mb-3">
                         {msg.attachments.filter(a => a.type === 'image').map((img, i) => (
                           <img key={i} src={`data:${img.mimeType};base64,${img.data}`} alt="attachment" className="h-24 rounded-lg object-cover border border-gray-600" />
                         ))}
                       </div>
                    )}
                    {msg.attachments?.filter(a => a.type === 'text').length > 0 && (
                      <div className="flex flex-wrap gap-2 mb-3">
                         {msg.attachments.filter(a => a.type === 'text').map((txt, i) => (
                           <div key={i} className="flex items-center text-xs bg-gray-700 px-2 py-1 rounded border border-gray-600 text-gray-300">
                             <Paperclip size={12} className="mr-1"/> {txt.name}
                           </div>
                         ))}
                       </div>
                    )}
                    {msg.attachments?.filter(a => a.type === 'audio').length > 0 && (
                      <div className="flex flex-wrap gap-2 mb-3">
                         {msg.attachments.filter(a => a.type === 'audio').map((audio, i) => (
                           <div key={i} className="flex items-center text-xs bg-gray-700 px-2 py-1 rounded border border-gray-600 text-gray-300">
                             <Mic size={12} className="mr-1"/> {audio.name}
                           </div>
                         ))}
                       </div>
                    )}

                    {/* Main Content */}
                    {msg.type === 'image' ? (
                      <img src={msg.content} alt="Generated" className="max-w-full rounded-lg shadow-lg" />
                    ) : msg.type === 'audio' ? (
                      <div className="space-y-3">
                        <audio controls preload="metadata" className="w-full max-w-md rounded-lg">
                          <source src={msg.content} type={msg.mimeType || 'audio/wav'} />
                          Your browser cannot play this audio file.
                        </audio>
                        <div className="flex flex-wrap gap-2">
                          <a
                            href={msg.content}
                            download={msg.fileName || 'speech.wav'}
                            className="inline-flex items-center px-3 py-1.5 text-xs bg-gray-900 text-blue-300 rounded-lg border border-gray-700 hover:bg-gray-700 transition-colors"
                          >
                            Download audio
                          </a>
                          <a
                            href={msg.content}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center px-3 py-1.5 text-xs bg-gray-900 text-gray-300 rounded-lg border border-gray-700 hover:bg-gray-700 transition-colors"
                          >
                            Open audio
                          </a>
                        </div>
                      </div>
                    ) : (
                      <MarkdownRenderer content={msg.content} />
                    )}

                    {/* Sources (Web Search RAG) */}
                    {msg.sources && msg.sources.length > 0 && (
                      <div className="mt-4 pt-3 border-t border-gray-700">
                        <p className="text-xs font-semibold text-gray-400 mb-2 flex items-center"><Globe size={12} className="mr-1"/> Sources</p>
                        <div className="flex flex-wrap gap-2">
                          {msg.sources.map((src, i) => (
                            <a key={i} href={src.uri} target="_blank" rel="noreferrer" className="flex items-center text-xs bg-gray-900 text-blue-400 px-2 py-1 rounded border border-gray-700 hover:bg-gray-700 transition-colors truncate max-w-[200px]">
                              <LinkIcon size={10} className="mr-1 flex-shrink-0"/> <span className="truncate">{src.title || new URL(src.uri).hostname}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  
                  {/* Action Bar for AI */}
                  {msg.role === 'model' && msg.type !== 'image' && msg.type !== 'audio' && (
                    <div className="flex space-x-2 px-1 mt-1">
                      <button onClick={() => handleTTS(msg.content)} className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-800 rounded-md transition-colors" title="Play Audio">
                        <Play size={14} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
        {isTyping && (
           <div className="flex max-w-4xl mx-auto justify-start">
             <div className="flex items-start space-x-3">
               <div className="flex-shrink-0 w-8 h-8 rounded-full bg-purple-600 flex items-center justify-center mt-1">
                 <Loader2 size={14} className="text-white animate-spin" />
               </div>
               <div className="p-4 rounded-2xl bg-gray-800 border border-gray-700 text-gray-400 text-sm">
                 Thinking...
               </div>
             </div>
           </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {/* Input Area */}
      <div className="p-4 bg-gray-900 border-t border-gray-800">
        <div className="max-w-4xl mx-auto relative">
          
          {/* Attachment Preview */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-2 p-2 bg-gray-800 rounded-lg border border-gray-700">
              {attachments.map((att, i) => (
                <div key={i} className="relative group flex items-center bg-gray-900 rounded p-1 border border-gray-700">
                  {att.type === 'image' ? (
                    <img src={`data:${att.mimeType};base64,${att.data}`} alt="preview" className="h-8 w-8 object-cover rounded" />
                  ) : att.type === 'audio' ? (
                    <div className="flex items-center px-2 text-xs text-gray-300"><Mic size={12} className="mr-1"/> {att.name}</div>
                  ) : (
                    <div className="flex items-center px-2 text-xs text-gray-300"><Paperclip size={12} className="mr-1"/> {att.name}</div>
                  )}
                  <button onClick={() => removeAttachment(i)} className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end bg-gray-800 rounded-2xl border border-gray-700 shadow-sm focus-within:border-gray-500 transition-colors overflow-hidden">
            <div className="flex flex-col justify-end p-2 space-y-2">
              <label className="cursor-pointer p-2 text-gray-400 hover:text-white hover:bg-gray-700 rounded-xl transition-colors">
                <Plus size={20} />
                <input type="file" className="hidden" accept="image/*,audio/*,.txt,.md,.json" onChange={handleFileUpload} />
              </label>
            </div>
            
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendMessage();
                }
              }}
              placeholder={isImageMode ? "Describe the image you want to generate..." : isAudioMode ? "Enter text to synthesize into speech..." : isTranscriptionMode ? "Upload audio, then optionally add a transcription prompt..." : "Message AI Studio... (/imagine, /audio, or /transcribe)"}
              className="flex-1 max-h-48 min-h-[56px] py-4 px-2 bg-transparent text-gray-100 placeholder-gray-500 outline-none resize-none"
              rows={1}
            />

            <div className="flex items-center p-2 space-x-1">
              {settings.textProvider === 'gemini' && (
                <button 
                  onClick={() => setWebSearchEnabled(!webSearchEnabled)}
                  disabled={isImageMode || isAudioMode || isTranscriptionMode}
                  className={`p-2 rounded-xl transition-colors ${webSearchEnabled ? 'bg-blue-600/20 text-blue-400' : 'text-gray-400 hover:text-white hover:bg-gray-700 disabled:opacity-50'}`}
                  title="Toggle Web Search"
                >
                  <Globe size={18} />
                </button>
              )}
              {settings.imageProvider && (
                <button 
                  onClick={() => { setIsImageMode(!isImageMode); setIsAudioMode(false); setIsTranscriptionMode(false); }}
                  className={`p-2 rounded-xl transition-colors ${isImageMode ? 'bg-purple-600/20 text-purple-400' : 'text-gray-400 hover:text-white hover:bg-gray-700'}`}
                  title="Toggle Image Generation Mode"
                >
                  <ImageIcon size={18} />
                </button>
              )}
              {settings.audioProvider && (
                <button 
                  onClick={() => { setIsAudioMode(!isAudioMode); setIsImageMode(false); setIsTranscriptionMode(false); }}
                  className={`p-2 rounded-xl transition-colors ${isAudioMode ? 'bg-green-600/20 text-green-400' : 'text-gray-400 hover:text-white hover:bg-gray-700'}`}
                  title="Toggle Audio Generation Mode"
                >
                  <Volume2 size={18} />
                </button>
              )}
              <button 
                onClick={() => { setIsTranscriptionMode(!isTranscriptionMode); setIsImageMode(false); setIsAudioMode(false); }}
                className={`p-2 rounded-xl transition-colors ${isTranscriptionMode ? 'bg-cyan-600/20 text-cyan-400' : 'text-gray-400 hover:text-white hover:bg-gray-700'}`}
                title="Toggle Transcription Mode"
              >
                <Mic size={18} />
              </button>
              {input.trim() && !isImageMode && !isAudioMode && !isTranscriptionMode && (
                <button
                  onClick={handleEnhancePrompt}
                  disabled={isEnhancing}
                  className="p-2 rounded-xl text-yellow-500 hover:text-yellow-400 hover:bg-yellow-900/30 transition-colors disabled:opacity-50"
                  title="Enhance Prompt"
                >
                  {isEnhancing ? <Loader2 size={18} className="animate-spin" /> : <Wand2 size={18} />}
                </button>
              )}
              <button 
                onClick={handleSendMessage}
                disabled={!input.trim() && attachments.length === 0 || isTyping}
                className="p-2 bg-white text-gray-900 rounded-xl hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <Send size={18} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  const renderArtifactsTab = () => (
    <div className="flex-1 flex flex-col h-full bg-gray-900 p-4 md:p-8 overflow-y-auto">
      <div className="max-w-3xl mx-auto w-full">
        <h2 className="text-2xl font-bold text-white mb-2 flex items-center"><Database className="mr-2"/> Persistent Artifacts</h2>
        <p className="text-gray-400 text-sm mb-8">Store context, rules, or data that persists across sessions. The AI automatically reads this data as system context.</p>

        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 p-4 bg-yellow-900/10 border border-yellow-700/30 rounded-xl">
          <div>
            <h3 className="text-sm font-semibold text-yellow-400 flex items-center"><BrainCircuit size={16} className="mr-2"/> Auto-Memory Extraction</h3>
            <p className="text-xs text-gray-400 mt-1">Use Gemini to scan the current chat and pull out durable facts and preferences.</p>
          </div>
          <button 
            onClick={handleAutoExtractMemory}
            disabled={isExtracting || messages.length === 0}
            className="mt-3 md:mt-0 flex items-center text-sm bg-yellow-600/20 text-yellow-400 hover:bg-yellow-600/40 border border-yellow-500/50 px-4 py-2 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isExtracting ? <Loader2 size={16} className="mr-2 animate-spin" /> : <Sparkles size={16} className="mr-2" />}
            Extract Now
          </button>
        </div>

        <div className="bg-gray-800 rounded-xl p-4 border border-gray-700 mb-8">
          <h3 className="text-sm font-semibold text-gray-300 mb-3 flex items-center"><Plus size={16} className="mr-1"/> Add New Artifact</h3>
          <div className="flex flex-col md:flex-row gap-3">
            <input 
              type="text" 
              placeholder="Key (e.g., user_preferences)" 
              value={newArtifactKey}
              onChange={e => setNewArtifactKey(e.target.value)}
              className="flex-1 bg-gray-900 border border-gray-700 rounded-lg px-4 py-2 text-white outline-none focus:border-blue-500"
            />
            <input 
              type="text" 
              placeholder="Value (e.g., Prefers concise answers)" 
              value={newArtifactValue}
              onChange={e => setNewArtifactValue(e.target.value)}
              className="flex-[2] bg-gray-900 border border-gray-700 rounded-lg px-4 py-2 text-white outline-none focus:border-blue-500"
            />
            <button 
              onClick={saveArtifact}
              className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg transition-colors flex items-center justify-center font-medium"
            >
              <Save size={16} className="mr-2" /> Save
            </button>
          </div>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-gray-300">Stored Artifacts</h3>
          {Object.keys(artifacts).length === 0 ? (
            <div className="text-center py-8 bg-gray-800/50 rounded-xl border border-gray-700 border-dashed text-gray-500">
              No artifacts stored yet.
            </div>
          ) : (
            Object.entries(artifacts).map(([key, value]) => (
              <div key={key} className="flex flex-col md:flex-row justify-between items-start md:items-center p-4 bg-gray-800 rounded-xl border border-gray-700 group">
                <div className="mb-2 md:mb-0 max-w-[80%]">
                  <span className="font-mono text-sm text-blue-400 block mb-1">{key}</span>
                  <span className="text-sm text-gray-300 break-words">{value}</span>
                </div>
                <button 
                  onClick={() => deleteArtifact(key)}
                  className="text-red-400 hover:text-red-300 hover:bg-red-900/30 p-2 rounded-lg transition-colors"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );

  const renderSettingsTab = () => (
    <div className="flex-1 flex flex-col h-full bg-gray-900 p-4 md:p-8 overflow-y-auto">
      <div className="max-w-2xl mx-auto w-full space-y-8 pb-12">
        <div>
          <h2 className="text-2xl font-bold text-white mb-2 flex items-center"><Settings className="mr-2"/> Settings</h2>
          <p className="text-gray-400 text-sm">Configure independent API providers for different modalities.</p>
          <p className="text-gray-500 text-xs mt-2">Settings auto-save in this browser. Use the sync panel below if you also want the frontend to read or write the local `.env` file.</p>
        </div>

        <div className="space-y-6">
          <div className="space-y-4 p-4 bg-gray-800/30 rounded-xl border border-gray-800">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-amber-300 flex items-center"><Save size={16} className="mr-2"/> Config Sync</h3>
                <p className="text-[11px] text-gray-400 mt-1">Save the full frontend config to `.env`, or load `.env` back into the UI.</p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={handleLoadConfigFromEnv}
                  disabled={isLoadingConfig || isSavingConfig}
                  className="px-3 py-2 rounded-lg bg-gray-800 border border-gray-700 text-sm text-gray-100 hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {isLoadingConfig ? <span className="inline-flex items-center"><Loader2 size={14} className="mr-2 animate-spin" /> Loading...</span> : 'Load .env'}
                </button>
                <button
                  onClick={handleSaveConfigToEnv}
                  disabled={isSavingConfig || isLoadingConfig}
                  className="px-3 py-2 rounded-lg bg-amber-500/20 border border-amber-400/30 text-sm text-amber-100 hover:bg-amber-500/30 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {isSavingConfig ? <span className="inline-flex items-center"><Loader2 size={14} className="mr-2 animate-spin" /> Saving...</span> : <span className="inline-flex items-center"><Save size={14} className="mr-2" /> Save to .env</span>}
                </button>
              </div>
            </div>
            {configSyncMessage && (
              <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2">
                {configSyncMessage}
              </div>
            )}
            {configSyncError && (
              <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
                {configSyncError}
              </div>
            )}
            <p className="text-[10px] text-gray-500">This requires the local Vite server route. Static hosting can still use browser auto-save, but it cannot write server files from the frontend.</p>
          </div>

          <div className="space-y-4 p-4 bg-gray-800/30 rounded-xl border border-gray-800">
            <h3 className="text-sm font-semibold text-indigo-300 flex items-center"><BrainCircuit size={16} className="mr-2"/> Gemini Cloud Config</h3>
            <div className="space-y-2">
              <label className="text-xs text-gray-400">Gemini API Key</label>
              <input
                type="password"
                value={settings.geminiApiKey}
                onChange={e => setSettings({...settings, geminiApiKey: e.target.value})}
                placeholder="AIza..."
                className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-indigo-500"
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs text-gray-400">Gemini Base URL</label>
              <input
                type="text"
                value={settings.geminiApiBaseUrl}
                onChange={e => setSettings({...settings, geminiApiBaseUrl: e.target.value})}
                placeholder="https://generativelanguage.googleapis.com/v1beta/models"
                className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-indigo-500"
              />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <label className="text-xs text-gray-400">Text Model Path</label>
                <input
                  type="text"
                  value={settings.geminiTextModel}
                  onChange={e => setSettings({...settings, geminiTextModel: e.target.value})}
                  placeholder="gemini-2.5-flash-preview-09-2025:generateContent"
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-indigo-500"
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs text-gray-400">Image Model Path</label>
                <input
                  type="text"
                  value={settings.geminiImageModel}
                  onChange={e => setSettings({...settings, geminiImageModel: e.target.value})}
                  placeholder="imagen-4.0-generate-001:predict"
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-indigo-500"
                />
              </div>
              <div className="space-y-2 md:col-span-2">
                <label className="text-xs text-gray-400">TTS Model Path</label>
                <input
                  type="text"
                  value={settings.geminiTtsModel}
                  onChange={e => setSettings({...settings, geminiTtsModel: e.target.value})}
                  placeholder="gemini-2.5-flash-preview-tts:generateContent"
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-indigo-500"
                />
              </div>
            </div>
            <p className="text-[10px] text-gray-500">These values power Gemini text, image, and speech requests immediately in the current tab and can also be pushed into `.env`.</p>
          </div>

          {/* General Settings */}
          <div className="space-y-2">
            <label className="text-sm font-semibold text-gray-300 block">System Prompt</label>
            <textarea 
              value={settings.systemPrompt}
              onChange={e => setSettings({...settings, systemPrompt: e.target.value})}
              className="w-full h-24 bg-gray-800 border border-gray-700 rounded-lg p-3 text-white text-sm outline-none focus:border-blue-500 resize-none"
            />
          </div>

          {/* Text Generation Provider Selection */}
          <div className="space-y-4 p-4 bg-gray-800/30 rounded-xl border border-gray-800">
            <h3 className="text-sm font-semibold text-blue-400 flex items-center"><MessageSquare size={16} className="mr-2"/> Text Generation</h3>
            <div className="flex bg-gray-800 rounded-lg p-1 border border-gray-700">
              <button 
                onClick={() => setSettings({...settings, textProvider: 'gemini'})}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${settings.textProvider === 'gemini' ? 'bg-gray-700 text-white shadow' : 'text-gray-400 hover:text-gray-200'}`}
              >
                Gemini (Cloud)
              </button>
              <button 
                onClick={() => setSettings({...settings, textProvider: 'ollama'})}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${settings.textProvider === 'ollama' ? 'bg-gray-700 text-white shadow' : 'text-gray-400 hover:text-gray-200'}`}
              >
                Ollama (Local)
              </button>
              <button 
                onClick={() => setSettings({...settings, textProvider: 'custom'})}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${settings.textProvider === 'custom' ? 'bg-gray-700 text-white shadow' : 'text-gray-400 hover:text-gray-200'}`}
              >
                Custom API
              </button>
            </div>

            {settings.textProvider === 'gemini' && (
              <p className="text-[10px] text-gray-500">Gemini text uses the shared Gemini config block above, including the key, base URL, and model path.</p>
            )}

            {settings.textProvider === 'ollama' && (
              <div className="p-4 bg-gray-800/50 rounded-xl border border-gray-700 space-y-4">
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">Ollama Endpoint URL</label>
                  <input 
                    type="text" 
                    value={settings.ollamaUrl}
                    onChange={e => setSettings({...settings, ollamaUrl: e.target.value})}
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-purple-500"
                  />
                  <p className="text-[10px] text-gray-500">Ensure OLLAMA_ORIGINS="*" is set if running in browser to prevent CORS errors.</p>
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">Ollama Model Name</label>
                  <input 
                    type="text" 
                    value={settings.ollamaModel}
                    onChange={e => setSettings({...settings, ollamaModel: e.target.value})}
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-purple-500"
                  />
                </div>
              </div>
            )}

            {settings.textProvider === 'custom' && (
              <div className="p-4 bg-gray-800/50 rounded-xl border border-gray-700 space-y-4">
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">Endpoint URL (OpenAI-Compatible Text)</label>
                  <input 
                    type="text" 
                    value={settings.customTextApiUrl}
                    onChange={e => setSettings({...settings, customTextApiUrl: e.target.value})}
                    placeholder="https://api.openai.com/v1/chat/completions"
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-green-500"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">API Key</label>
                  <input 
                    type="password" 
                    value={settings.customTextApiKey}
                    onChange={e => setSettings({...settings, customTextApiKey: e.target.value})}
                    placeholder="sk-..."
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-green-500"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">Model Name</label>
                  <input 
                    type="text" 
                    value={settings.customTextModel}
                    onChange={e => setSettings({...settings, customTextModel: e.target.value})}
                    placeholder="gpt-3.5-turbo"
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-green-500"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Image Generation Provider Selection */}
          <div className="space-y-4 p-4 bg-gray-800/30 rounded-xl border border-gray-800">
            <h3 className="text-sm font-semibold text-purple-400 flex items-center"><ImageIcon size={16} className="mr-2"/> Image Generation</h3>
            <div className="flex bg-gray-800 rounded-lg p-1 border border-gray-700">
              <button 
                onClick={() => setSettings({...settings, imageProvider: 'gemini'})}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${settings.imageProvider === 'gemini' ? 'bg-gray-700 text-white shadow' : 'text-gray-400 hover:text-gray-200'}`}
              >
                Gemini Imagen
              </button>
              <button 
                onClick={() => setSettings({...settings, imageProvider: 'custom'})}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${settings.imageProvider === 'custom' ? 'bg-gray-700 text-white shadow' : 'text-gray-400 hover:text-gray-200'}`}
              >
                Custom API (DALL-E Format)
              </button>
            </div>

            {settings.imageProvider === 'custom' && (
              <div className="p-4 bg-gray-800/50 rounded-xl border border-gray-700 space-y-4">
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">Endpoint URL (OpenAI-Compatible Image)</label>
                  <input 
                    type="text" 
                    value={settings.customImageApiUrl}
                    onChange={e => setSettings({...settings, customImageApiUrl: e.target.value})}
                    placeholder="https://api.openai.com/v1/images/generations"
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-purple-500"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">API Key</label>
                  <input 
                    type="password" 
                    value={settings.customImageApiKey}
                    onChange={e => setSettings({...settings, customImageApiKey: e.target.value})}
                    placeholder="sk-..."
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-purple-500"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">Model Name</label>
                  <input 
                    type="text" 
                    value={settings.customImageModel}
                    onChange={e => setSettings({...settings, customImageModel: e.target.value})}
                    placeholder="dall-e-3"
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-purple-500"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Audio Generation Provider Selection */}
          <div className="space-y-4 p-4 bg-gray-800/30 rounded-xl border border-gray-800">
            <h3 className="text-sm font-semibold text-green-400 flex items-center"><Mic size={16} className="mr-2"/> Text-To-Speech (Audio)</h3>
            <div className="flex bg-gray-800 rounded-lg p-1 border border-gray-700">
              <button 
                onClick={() => setSettings({...settings, audioProvider: 'gemini'})}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${settings.audioProvider === 'gemini' ? 'bg-gray-700 text-white shadow' : 'text-gray-400 hover:text-gray-200'}`}
              >
                Gemini TTS
              </button>
              <button 
                onClick={() => setSettings({...settings, audioProvider: 'custom'})}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${settings.audioProvider === 'custom' ? 'bg-gray-700 text-white shadow' : 'text-gray-400 hover:text-gray-200'}`}
              >
                Custom API (OpenAI Format)
              </button>
            </div>

            {settings.audioProvider === 'gemini' && (
              <div className="p-4 bg-gray-800/50 rounded-xl border border-gray-700 space-y-4">
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">Gemini Voice Persona</label>
                  <select 
                    value={settings.geminiVoiceName}
                    onChange={e => setSettings({...settings, geminiVoiceName: e.target.value})}
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-green-500"
                  >
                    {['Aoede', 'Puck', 'Charon', 'Kore', 'Fenrir'].map(v => (
                      <option key={v} value={v}>{v}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {settings.audioProvider === 'custom' && (
              <div className="p-4 bg-gray-800/50 rounded-xl border border-gray-700 space-y-4">
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">Endpoint URL (OpenAI-Compatible Audio)</label>
                  <input 
                    type="text" 
                    value={settings.customAudioApiUrl}
                    onChange={e => setSettings({...settings, customAudioApiUrl: e.target.value})}
                    placeholder="https://api.openai.com/v1/audio/speech"
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-green-500"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">API Key</label>
                  <input 
                    type="password" 
                    value={settings.customAudioApiKey}
                    onChange={e => setSettings({...settings, customAudioApiKey: e.target.value})}
                    placeholder="sk-..."
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-green-500"
                  />
                </div>
                <div className="flex space-x-4">
                  <div className="space-y-2 flex-1">
                    <label className="text-xs text-gray-400">Model Name</label>
                    <input 
                      type="text" 
                      value={settings.customAudioModel}
                      onChange={e => setSettings({...settings, customAudioModel: e.target.value})}
                      placeholder="tts-1"
                      className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-green-500"
                    />
                  </div>
                  <div className="space-y-2 flex-1">
                    <label className="text-xs text-gray-400">Voice</label>
                    <input 
                      type="text" 
                      value={settings.customAudioVoice}
                      onChange={e => setSettings({...settings, customAudioVoice: e.target.value})}
                      placeholder="alloy, echo, fable..."
                      className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-green-500"
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-gray-400">Response Format</label>
                  <select
                    value={settings.customAudioResponseFormat}
                    onChange={e => setSettings({...settings, customAudioResponseFormat: e.target.value})}
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-green-500"
                  >
                    {['wav', 'mp3', 'flac', 'opus', 'pcm'].map((format) => (
                      <option key={format} value={format}>{format}</option>
                    ))}
                  </select>
                  <p className="text-[10px] text-gray-500">Use the format your speech provider supports. Your current error indicates this endpoint expects `wav`.</p>
                </div>
              </div>
            )}
          </div>

          {/* Transcription Provider Selection */}
          <div className="space-y-4 p-4 bg-gray-800/30 rounded-xl border border-gray-800">
            <h3 className="text-sm font-semibold text-cyan-400 flex items-center"><Mic size={16} className="mr-2"/> Audio Transcription</h3>
            <div className="flex bg-gray-800 rounded-lg p-1 border border-gray-700">
              <button 
                onClick={() => setSettings({...settings, transcriptionProvider: 'groq'})}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${settings.transcriptionProvider === 'groq' ? 'bg-gray-700 text-white shadow' : 'text-gray-400 hover:text-gray-200'}`}
              >
                Groq Whisper
              </button>
            </div>

            <div className="p-4 bg-gray-800/50 rounded-xl border border-gray-700 space-y-4">
              <div className="space-y-2">
                <label className="text-xs text-gray-400">Endpoint URL</label>
                <input 
                  type="text" 
                  value={settings.transcriptionApiUrl}
                  onChange={e => setSettings({...settings, transcriptionApiUrl: e.target.value})}
                  placeholder="https://api.groq.com/openai/v1/audio/transcriptions"
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-cyan-500"
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs text-gray-400">API Key</label>
                <input 
                  type="password" 
                  value={settings.transcriptionApiKey}
                  onChange={e => setSettings({...settings, transcriptionApiKey: e.target.value})}
                  placeholder="gsk_..."
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-cyan-500"
                />
              </div>
              <div className="flex space-x-4">
                <div className="space-y-2 flex-1">
                  <label className="text-xs text-gray-400">Model Name</label>
                  <input 
                    type="text" 
                    value={settings.transcriptionModel}
                    onChange={e => setSettings({...settings, transcriptionModel: e.target.value})}
                    placeholder="whisper-large-v3"
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-cyan-500"
                  />
                </div>
                <div className="space-y-2 flex-1">
                  <label className="text-xs text-gray-400">Temperature</label>
                  <input 
                    type="text" 
                    value={settings.transcriptionTemperature}
                    onChange={e => setSettings({...settings, transcriptionTemperature: e.target.value})}
                    placeholder="0"
                    className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-xs text-gray-400">Response Format</label>
                <select
                  value={settings.transcriptionResponseFormat}
                  onChange={e => setSettings({...settings, transcriptionResponseFormat: e.target.value})}
                  className="w-full bg-gray-900 border border-gray-700 rounded-lg p-2.5 text-white text-sm outline-none focus:border-cyan-500"
                >
                  {['verbose_json', 'json', 'text'].map((format) => (
                    <option key={format} value={format}>{format}</option>
                  ))}
                </select>
              </div>
              <p className="text-[10px] text-gray-500">This mode uploads an audio file as multipart/form-data to Groq and returns text.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen w-full bg-gray-900 text-gray-100 font-sans overflow-hidden selection:bg-blue-500/30">
      {/* Sidebar Overlay for Mobile */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/50 z-30 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}
      
      {renderSidebar()}
      
      {/* Main Content Area */}
      {activeTab === 'chat' && renderChatTab()}
      {activeTab === 'artifacts' && renderArtifactsTab()}
      {activeTab === 'settings' && renderSettingsTab()}

    </div>
  );
}
