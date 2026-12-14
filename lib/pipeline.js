/**
 * 后台完整解析管线：解析 → 文字稿（需要时）→ 并行（总结 / 思维导图 + 画面描述 / 分镜）。
 *
 * 进度写进 job（面板轮询 GET /jobs 画进度条）；总结、导图失败会让任务失败，
 * 分镜与画面描述属于锦上添花，失败只记 warning。
 */
import { VideoError } from './util.js';
import { readSavedCredentials, settingsFrom } from './settings.js';
import { readHistory, recordHistory } from './history.js';
import { rememberDoc, saveSummary, saveMindmap } from './analysis.js';
import { runSummary } from './analyze.js';
import { runMindmap } from './mindmap.js';
import { DEFAULT_LANG, normalizeLang as normalizeUiLang } from './lang.js';
import { transcribeVideo } from './asr.js';
import { attachBestTranscript } from './transcript-attach.js';
import { generateStoryboard } from './storyboard.js';
import { generateOutlineVisuals } from './outline.js';

export async function withRetry(task, { attempts = 3, baseDelay = 1500, signal } = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (signal?.aborted) throw new VideoError('aborted', '已取消');
    try {
      return await task(attempt);
    } catch (error) {
      lastError = error;
      const code = String(error?.code ?? '');
      const retriable = code === 'llm-empty' || code === 'llm-failed' || code === 'asr-failed' || code === 'vision-failed';
      if (!retriable || attempt === attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, baseDelay * attempt));
    }
  }
  throw lastError;
}

export function progressBetween(from, to, percent) {
  const value = Number(percent);
  if (!Number.isFinite(value)) return null;
  const clamped = Math.max(0, Math.min(100, value));
  return Math.round(from + ((to - from) * clamped) / 100);
}

/**
 * 一次完整的后台解析：解析 → 文字稿（需要时）→ 总结 / 思维导图（含画面描述）/ 分镜 三路并行。
 */
export async function runFullJob(job, helpers, { aiCtx, config, resolverFor }) {
  const saved = await readSavedCredentials();
  const settings = settingsFrom(config, saved);
  const resolver = resolverFor(settings);
  const signal = helpers.signal;
  const lang = normalizeUiLang(job?.lang, DEFAULT_LANG);

  helpers.setStage('resolve', '正在解析视频信息…', 2);
  let doc = job.docId ? resolver.cache.get(job.docId) : null;
  if (!doc) {
    // 只给了 docId（例如从历史里点「重新解析」）时，解析缓存可能已经过期，回历史里找链接。
    let link = job.url;
    if (!link && job.docId) {
      const items = await readHistory().catch(() => []);
      link = items.find((item) => item?.docId === job.docId)?.url ?? '';
    }
    if (!link) throw new VideoError('bad-url', '这个视频既不在解析缓存里，也没有可用的链接，请重新解析一次。');
    job.url = link;
    doc = await attachBestTranscript(await resolver.resolve(link));
  }
  job.docId = doc.docId;
  job.url = doc.url;
  job.title = doc.title;
  await rememberDoc(doc);
  helpers.setPercent(4);

  if (!doc.transcript?.available && settings.asr?.enabled) {
    helpers.setStage('transcript', '正在准备文字稿（语音 / 画面）…', 6);
    doc.transcript = await transcribeVideo({
      doc,
      settings,
      ai: aiCtx,
      attachments: aiCtx.attachments,
      signal,
      onPhase: (text) => helpers.setStage('transcript', text, null),
      onProgress: (event) => {
        const mapped = progressBetween(6, 40, event?.percent);
        if (mapped !== null) helpers.setPercent(mapped);
      },
    });
    doc = (await attachBestTranscript(doc)) ?? doc;
    helpers.setPercent(40);
  }

  // ---- 总结 / 思维导图（+画面描述）/ 分镜 三路并行 ----
  // 以前是串行：总结 10–20s + 导图 8–15s + 分镜 5–20s 相加；并行后总耗时约等于最慢的一路。
  const lane = { summary: 0, mindmap: 0, storyboard: 0, visuals: 0 };
  const WEIGHT = { summary: 20, mindmap: 14, storyboard: 16, visuals: 4 };
  const BASE = 42;
  let phaseLabel = '正在并行生成：总结 / 导图 / 分镜…';
  helpers.setStage('parallel', phaseLabel, 44);
  const report = (label) => {
    if (typeof label === 'string' && label) phaseLabel = label;
    const progress = lane.summary * WEIGHT.summary + lane.mindmap * WEIGHT.mindmap
      + lane.storyboard * WEIGHT.storyboard + lane.visuals * WEIGHT.visuals;
    helpers.setStage('parallel', phaseLabel, Math.min(96, BASE + Math.round(progress / 100)));
  };

  // 一路失败（或取消）就 abort 另外两路，避免失败后还白跑 LLM。
  const laneAbort = new AbortController();
  const onParentAbort = () => { try { laneAbort.abort(); } catch { /* ignore */ } };
  if (signal?.aborted) onParentAbort();
  else signal?.addEventListener?.('abort', onParentAbort, { once: true });
  const laneSignal = laneAbort.signal;
  const guard = (promise) => promise.catch((error) => {
    try { laneAbort.abort(); } catch { /* ignore */ }
    throw error;
  });

  const summaryLane = guard((async () => {
    lane.summary = 10; report();
    const summary = await withRetry(
      () => runSummary(aiCtx, settings, doc, { signal: laneSignal, lang }),
      { signal: laneSignal },
    );
    await saveSummary(doc.docId, {
      text: summary.text,
      usage: summary.usage,
      suggestions: summary.suggestions ?? [],
      lang,
    });
    lane.summary = 100; report();
  })());

  const mindmapLane = guard((async () => {
    lane.mindmap = 10; report();
    const mindmap = await withRetry(
      () => runMindmap(aiCtx, settings, doc, { signal: laneSignal, lang }),
      { signal: laneSignal },
    );
    if (mindmap?.mindmap) await saveMindmap(doc.docId, mindmap.mindmap, lang);
    lane.mindmap = 100; report();
    if (!job.describe) return;
    lane.visuals = 8; report('正在让视觉模型描述画面…');
    try {
      await generateOutlineVisuals({
        doc,
        docId: doc.docId,
        settings,
        aiCtx,
        lang,
        signal: laneSignal,
        force: false,
        onPhase: (text) => report(`画面描述：${text}`),
        onProgress: (event) => {
          const mapped = progressBetween(0, 100, event?.percent);
          if (mapped !== null) { lane.visuals = Math.max(8, mapped); report(); }
        },
      });
      lane.visuals = 100; report();
    } catch (error) {
      if (error?.code === 'aborted' || laneSignal.aborted) throw error;
      helpers.warn(`画面描述没生成：${error?.message ?? error}`);
      lane.visuals = 100; report();
    }
  })());

  const storyboardLane = guard((async () => {
    lane.storyboard = 6; report('正在抽帧、拼分镜…');
    try {
      await generateStoryboard({
        doc,
        settings,
        aiCtx,
        frames: 0,
        cols: 3,
        describe: false,
        lang,
        signal: laneSignal,
        onPhase: (text) => report(`分镜：${text}`),
        onProgress: (event) => {
          const mapped = progressBetween(0, 100, event?.percent);
          if (mapped !== null) { lane.storyboard = Math.max(6, mapped); report(); }
        },
      });
    } catch (error) {
      if (error?.code === 'aborted' || laneSignal.aborted) throw error;
      helpers.warn(`分镜没生成：${error?.message ?? error}`);
    }
    lane.storyboard = 100; report();
  })());

  const results = await Promise.allSettled([summaryLane, mindmapLane, storyboardLane]);
  try { signal?.removeEventListener?.('abort', onParentAbort); } catch { /* ignore */ }
  const failure = results.find((result) => result.status === 'rejected' && result.reason?.code !== 'aborted' && result.reason?.name !== 'AbortError')
    ?? results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
  lane.summary = 100; lane.mindmap = 100; lane.storyboard = 100; lane.visuals = 100;
  helpers.setStage('parallel', '正在收尾…', 97);

  await rememberDoc(doc);
  await recordHistory(doc, 'analyze');
  helpers.setPercent(99);
}
