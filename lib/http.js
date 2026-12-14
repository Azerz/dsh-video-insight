/**
 * HTTP 小工具：JSON 响应、读取请求体、SSE 帧。
 */
import { VideoError } from './util.js';

const MAX_ANALYZE_BODY = 256 * 1024;

/* -------------------------------- HTTP glue ------------------------------- */

export function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

export function readBody(req, limitBytes = MAX_ANALYZE_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new VideoError('too-large', '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new VideoError('bad-json', '请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

export function sseOpen(res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write(': dsh-video stream\n\n');
}

export function sseSend(res, payload) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

export function sseClose(res) {
  if (res.writableEnded || res.destroyed) return;
  res.end();
}

