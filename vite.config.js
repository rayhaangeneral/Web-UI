import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import {
  DEFAULT_SETTINGS,
  applyEnvToSettings,
  sanitizeSettings,
  settingsToEnv,
} from './src/config/settings.js';

const CONFIG_SYNC_ENDPOINT = '/__app/settings';
const PROJECT_ROOT = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE_PATH = path.join(PROJECT_ROOT, '.env');

const parseStoredEnvValue = (rawValue) => {
  const trimmedValue = rawValue.trim();

  if (!trimmedValue) {
    return '';
  }

  if (trimmedValue.startsWith('"') && trimmedValue.endsWith('"')) {
    try {
      return JSON.parse(trimmedValue);
    } catch {
      return trimmedValue.slice(1, -1).replace(/\\n/g, '\n');
    }
  }

  if (trimmedValue.startsWith("'") && trimmedValue.endsWith("'")) {
    return trimmedValue.slice(1, -1).replace(/\\n/g, '\n');
  }

  return trimmedValue;
};

const parseEnvFileContent = (content = '') => {
  const envValues = {};

  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) {
      continue;
    }

    const [, key, rawValue] = match;
    envValues[key] = parseStoredEnvValue(rawValue);
  }

  return envValues;
};

const formatEnvValue = (value = '') => JSON.stringify(String(value ?? ''));

const upsertEnvFileContent = (content, envUpdates) => {
  const lines = content ? content.split(/\r?\n/) : [];
  const seenKeys = new Set();

  const nextLines = lines.map((line) => {
    const match = line.match(/^(\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*)(.*)$/);
    if (!match) {
      return line;
    }

    const [, leadingWhitespace, key, separator] = match;
    if (!(key in envUpdates)) {
      return line;
    }

    seenKeys.add(key);
    return `${leadingWhitespace}${key}${separator}${formatEnvValue(envUpdates[key])}`;
  });

  for (const [key, value] of Object.entries(envUpdates)) {
    if (!seenKeys.has(key)) {
      nextLines.push(`${key}=${formatEnvValue(value)}`);
    }
  }

  while (nextLines.length > 0 && nextLines[nextLines.length - 1] === '') {
    nextLines.pop();
  }

  return `${nextLines.join('\n')}\n`;
};

const readEnvFile = async () => {
  try {
    return await readFile(ENV_FILE_PATH, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return '';
    }

    throw error;
  }
};

const readSettingsFromEnvFile = async () => {
  const content = await readEnvFile();
  return applyEnvToSettings(DEFAULT_SETTINGS, parseEnvFileContent(content));
};

const writeSettingsToEnvFile = async (settings) => {
  const normalizedSettings = sanitizeSettings(settings);
  const currentContent = await readEnvFile();
  const nextContent = upsertEnvFileContent(currentContent, settingsToEnv(normalizedSettings));

  await writeFile(ENV_FILE_PATH, nextContent, 'utf8');

  return normalizedSettings;
};

const readRequestBody = async (req) => {
  const decoder = new TextDecoder();
  let body = '';

  for await (const chunk of req) {
    body += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
  }

  return body + decoder.decode();
};

const sendJson = (res, statusCode, payload) => {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
};

const sendText = (res, statusCode, message) => {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(message);
};

const attachSettingsRoute = (middlewares) => {
  middlewares.use(async (req, res, next) => {
    const requestUrl = new URL(req.url || '/', 'http://localhost');
    if (requestUrl.pathname !== CONFIG_SYNC_ENDPOINT) {
      next();
      return;
    }

    try {
      if (req.method === 'GET') {
        const settings = await readSettingsFromEnvFile();
        sendJson(res, 200, { settings });
        return;
      }

      if (req.method === 'POST') {
        const rawBody = await readRequestBody(req);
        const payload = rawBody ? JSON.parse(rawBody) : {};
        const settings = await writeSettingsToEnvFile(payload.settings || {});
        sendJson(res, 200, { ok: true, settings });
        return;
      }

      sendText(res, 405, 'Method Not Allowed');
    } catch (error) {
      sendText(res, 500, error instanceof Error ? error.message : 'Config sync failed.');
    }
  });
};

const configSyncPlugin = () => ({
  name: 'config-sync-plugin',
  configureServer(server) {
    attachSettingsRoute(server.middlewares);
  },
  configurePreviewServer(server) {
    attachSettingsRoute(server.middlewares);
  },
});

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), configSyncPlugin()],
  server: {
    host: '0.0.0.0',
    allowedHosts: ['chat.rayhaan.in', '.rayhaan.in', 'localhost', '127.0.0.1'],
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: ['chat.rayhaan.in', '.rayhaan.in', 'localhost', '127.0.0.1'],
  },
});
