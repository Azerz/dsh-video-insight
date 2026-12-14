/**
 * 独立的 loopback 播放器外壳服务（只读、无认证、只此一个路由）。
 *
 * 为什么不能复用 DSH 的 host webserver：
 * 桌面端主界面跑在自定义协议 `dsh-app://app` 下。面板里的 iframe 直接请求
 * `http://127.0.0.1:<host>/dsh-video/api/player` 时：
 *   - 请求不带 host 的认证 cookie（只有一个只给 WS 注入的 dsh-desktop-session）；
 *   - 带着 `Sec-Fetch-Site: cross-site`，会被 client-connection 的
 *     isTrustedApiRequest 直接拒绝（实测 403）。
 * 结果就是播放器外壳页根本加载不出来 —— 视频窗口空白、打不开视频。
 *
 * 这里用 node:http 在 127.0.0.1 的随机端口上提供外壳 HTML：只返回播放器页面，
 * 不暴露任何 API/凭证；它自己是普通的 http 起源，对 YouTube / 哔哩哔哩都是
 * 合法的嵌入父页面，也不经过 DSH 的 webserver 认证层。面板通过 `/status`
 * 拿到 `playerBase` 后把 iframe 指到这里。
 */

import { createServer } from 'node:http';
import { buildPlayerDocument, parsePlayerQuery, PLAYER_PATH } from './player.js';

export function createPlayerShell() {
  let base = '';
  let server = null;

  function handle(req, res) {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== PLAYER_PATH) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { allow: 'GET, HEAD' });
        res.end();
        return;
      }
      const player = parsePlayerQuery(url.searchParams);
      if (!player) {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end('播放器参数不合法。');
        return;
      }
      const body = buildPlayerDocument(player);
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'x-content-type-options': 'nosniff',
        'content-length': Buffer.byteLength(body),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      try { res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end('player error'); } catch { /* ignore */ }
    }
  }

  return {
    get base() { return base; },
    listen() {
      if (server) return Promise.resolve(base);
      return new Promise((resolve) => {
        const s = createServer(handle);
        s.once('error', () => { try { s.close(); } catch { /* ignore */ } resolve(''); });
        s.listen(0, '127.0.0.1', () => {
          server = s;
          const address = s.address();
          base = address && typeof address === 'object' ? `http://127.0.0.1:${address.port}` : '';
          resolve(base);
        });
      });
    },
    close() {
      const s = server;
      server = null;
      base = '';
      try { s?.close(); } catch { /* ignore */ }
      try { s?.closeAllConnections?.(); } catch { /* ignore */ }
    },
  };
}
