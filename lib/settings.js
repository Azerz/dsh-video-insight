/**
 * 设置与凭证：profile 配置 + ~/.dsh/video-credentials.json 里保存的隐私设置。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ASR_DEFAULTS } from './asr.js';

export const CREDENTIALS_FILE = join(homedir(), '.dsh', 'video-credentials.json');

export const DEFAULTS = {
  bilibiliCookie: '',
  youtubeCookie: '',
  youtubeCookiesFile: '',
  transcriptLimitChars: 60000,
  requestTimeoutMs: 20000,
  provider: '',
  model: '',
  asr: { ...ASR_DEFAULTS },
};

const MAX_ANALYZE_BODY = 256 * 1024;


export async function readSavedCredentials() {
  try {
    const text = await readFile(CREDENTIALS_FILE, 'utf8');
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function writeSavedCredentials(next) {
  await mkdir(join(homedir(), '.dsh'), { recursive: true });
  await writeFile(CREDENTIALS_FILE, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
}

export function sanitizeAsr(raw, base) {
  const out = { ...ASR_DEFAULTS, ...(base && typeof base === 'object' ? base : {}) };
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(ASR_DEFAULTS)) {
    if (raw[key] === undefined) continue;
    const value = raw[key];
    if (key === 'enabled' || key === 'keepAudio' || key === 'autoTranscribe' || key === 'ocrFallback' || key === 'crossCheck') out[key] = Boolean(value);
    else if (key === 'whisperBackend') {
      const allowed = ['auto', 'cpu', 'cuda-11.8', 'cuda-12.4', 'cuda-13.5', 'opencl'];
      out.whisperBackend = allowed.includes(String(value)) ? String(value) : 'auto';
    } else if (key === 'engine') {
      out.engine = ['auto', 'whisper', 'sensevoice'].includes(String(value)) ? String(value) : 'auto';
    } else if (key === 'threads' || key === 'maxSeconds') {
      out[key] = Math.min(Math.max(Number(value) || 0, 0), key === 'threads' ? 32 : 4 * 60 * 60);
    } else if (key === 'ocrIntervalSeconds' || key === 'ocrMaxFrames') {
      out[key] = key === 'ocrIntervalSeconds'
        ? Math.min(Math.max(Math.round(Number(value) || 8), 3), 60)
        : Math.min(Math.max(Math.round(Number(value) || 120), 20), 240);
    } else if (key === 'frameMode') {
      out.frameMode = ['auto', 'ocr', 'vision'].includes(String(value)) ? String(value) : 'auto';
    } else if (key === 'visionMaxFrames') {
      out.visionMaxFrames = Math.min(Math.max(Math.round(Number(value) || 96), 8), 240);
    } else if (key === 'visionPack') {
      out.visionPack = String(value) === 'frames' ? 'frames' : 'sheet';
    } else if (key === 'sheetCols') {
      out.sheetCols = Math.min(Math.max(Math.round(Number(value) || 3), 2), 6);
    } else if (key === 'frameSampling') {
      out.frameSampling = String(value) === 'uniform' ? 'uniform' : 'cuts';
    } else if (key === 'cutThreshold') {
      out.cutThreshold = Math.min(Math.max(Math.round(Number(value) || 15), 6), 40);
    } else {
      out[key] = String(value ?? '').trim();
    }
  }
  return out;
}

export function settingsFrom(config, saved) {
  const merged = { ...DEFAULTS, ...(config && typeof config === 'object' ? config : {}) };
  if (typeof saved?.bilibiliCookie === 'string') merged.bilibiliCookie = saved.bilibiliCookie;
  if (typeof saved?.youtubeCookie === 'string') merged.youtubeCookie = saved.youtubeCookie;
  if (typeof saved?.youtubeCookiesFile === 'string') merged.youtubeCookiesFile = saved.youtubeCookiesFile;
  const asr = saved?.asr ? sanitizeAsr(saved.asr, sanitizeAsr(merged.asr)) : sanitizeAsr(merged.asr);
  return {
    bilibiliCookie: String(merged.bilibiliCookie ?? '').trim(),
    youtubeCookie: String(merged.youtubeCookie ?? '').trim(),
    youtubeCookiesFile: String(merged.youtubeCookiesFile ?? '').trim(),
    transcriptLimitChars: Math.min(Math.max(Number(merged.transcriptLimitChars) || DEFAULTS.transcriptLimitChars, 2000), 200000),
    requestTimeoutMs: Math.min(Math.max(Number(merged.requestTimeoutMs) || DEFAULTS.requestTimeoutMs, 3000), 60000),
    provider: String(merged.provider ?? '').trim(),
    model: String(merged.model ?? '').trim(),
    asr,
  };
}

