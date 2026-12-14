import { readLocalTranscript } from './asr.js';

/**
 * 给 doc 挂上最合适的转写稿：平台字幕 vs 本地转写稿，谁更完整用谁。
 * 有些 B 站视频只有 30 秒 AI 字幕（或简介式字幕），而本地转写是完整解说；
 * 这种情况下优先本地稿，否则 RAG/总结都会漏内容。
 */
export async function attachBestTranscript(doc) {
  if (!doc?.docId) return doc;
  let local = null;
  try {
    local = await readLocalTranscript(doc.docId);
  } catch {
    local = null;
  }
  const isLocalSource = (source) => String(source ?? '').startsWith('local-') || source === 'frame-ocr' || source === 'frame-vision' || source === 'audio+vision' || source === 'imported';
  const dropStaleWarnings = () => {
    if (Array.isArray(doc.warnings)) {
      doc.warnings = doc.warnings.filter((item) => !/没有可用字幕|只基于标题/.test(String(item)));
    }
  };
  if (!local) {
    // 缓存里已经挂着本地转写/画面文字稿的文档：把上一次「没有可用字幕」的过时提示清掉。
    if (doc.transcript?.available && isLocalSource(doc.transcript.source)) dropStaleWarnings();
    return doc;
  }
  const platformChars = doc.transcript?.available ? Number(doc.transcript.chars) || 0 : 0;
  const localChars = Number(local.chars) || 0;
  const better = !doc.transcript?.available || localChars > Math.max(platformChars * 1.5, platformChars + 400);
  if (!better) return doc;
  const warnings = Array.isArray(doc.warnings) ? doc.warnings : [];
  if (doc.transcript?.available) {
    doc.warnings = [...warnings, '平台字幕明显短于本地转写稿，已改用更完整的本地转写。'];
  } else {
    // 上一步「没有可用字幕」的提示已经过时，换成「用的是本地转写」
    dropStaleWarnings();
    const localLabel = local.source === 'frame-ocr'
      ? '本地画面文字识别稿（OCR）'
      : local.source === 'frame-vision'
        ? '本地画面分析稿（语音识别 + 视觉模型看画面）'
        : local.source === 'imported'
          ? '手动导入的字幕稿'
          : '本地语音转写稿';
    doc.warnings.push(`这个视频没有平台字幕，已使用${localLabel}。`);
  }
  doc.transcript = local;
  return doc;
}

