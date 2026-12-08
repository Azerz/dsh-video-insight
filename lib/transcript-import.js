/**
 * 手动导入字幕稿：YouTube 的「显示转录稿」面板复制出来的文本，或任意「时间 + 文本」格式。
 * 解析成带时间戳的 segments，写进本地转写缓存，后续总结/章节/导图/RAG 都能用。
 */

const MAX_IMPORT_CHARS = 400_000;

/** `1:02:03` / `12:34` / `[00:12]` / `00:12.500` → 秒。 */
export function clockToSeconds(label) {
  const text = String(label ?? '').trim().replace(/^\[|\]$/g, '');
  const match = /^(?:(\d{1,3}):)?([0-5]?\d):([0-5]\d)(?:[.,](\d{1,3}))?$/.exec(text);
  if (!match) return null;
  const [, h, m, s, frac] = match;
  const seconds = Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s);
  return Number.isFinite(seconds) ? seconds + (frac ? Number(`0.${frac}`) : 0) : null;
}

/**
 * 解析转录稿文本。
 * 支持两种常见形态：
 *  a) 时间戳和文本同行：`0:05 大家好` / `[00:12] 内容`
 *  b) 时间戳独占一行，下一行是文本（YouTube「显示转录稿」复制出来的样子）
 * 另外容忍纯文本（无时间戳时按 5 秒/段均分，时间戳只是近似）。
 */
export function parseTranscriptText(raw) {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n').slice(0, MAX_IMPORT_CHARS);
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  // 完全没有时间戳：按行切段，每段给 5 秒（只是让排序/定位有个近似位置）。
  if (!lines.some((line) => clockToSeconds(line) !== null || /^\[?((?:\d{1,3}:)?[0-5]?\d:[0-5]\d)/.test(line))) {
    const segments = lines.map((line, index) => ({ start: index * 5, end: index * 5 + 5, text: line }));
    return { segments, chars: segments.reduce((sum, item) => sum + item.text.length, 0) };
  }
  const items = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const inline = /^\[?((?:\d{1,3}:)?[0-5]?\d:[0-5]\d(?:[.,]\d{1,3})?)\]?\s+(.+)$/.exec(line);
    if (inline) {
      const seconds = clockToSeconds(inline[1]);
      const body = inline[2].trim();
      if (seconds !== null && body) { items.push({ start: seconds, text: body }); continue; }
    }
    const onlyClock = clockToSeconds(line);
    if (onlyClock !== null) {
      const next = lines[i + 1];
      if (next && clockToSeconds(next) === null) {
        items.push({ start: onlyClock, text: next });
        i += 1;
      }
      continue;
    }
    if (items.length > 0) items[items.length - 1].text += ` ${line}`;
    else items.push({ start: null, text: line });
  }
  if (items.length === 0) return { segments: [], chars: 0 };
  // 没有时间戳的纯文本：按 5 秒均分，只为了能排序和给个大概位置。
  if (items.every((item) => item.start === null)) {
    const segments = items.map((item, index) => ({ start: index * 5, end: index * 5 + 5, text: item.text }));
    return { segments, chars: segments.reduce((sum, s) => sum + s.text.length, 0) };
  }
  let cursor = 0;
  const segments = items
    .map((item) => ({ start: item.start === null ? cursor : item.start, text: item.text }))
    .sort((a, b) => a.start - b.start)
    .map((item, index, list) => {
      cursor = item.start;
      const next = list[index + 1];
      const end = next ? Math.max(item.start + 0.5, next.start) : item.start + Math.max(2, Math.min(15, item.text.length / 8));
      return { start: Number(item.start.toFixed(2)), end: Number(end.toFixed(2)), text: item.text };
    });
  return { segments, chars: segments.reduce((sum, s) => sum + s.text.length, 0) };
}
