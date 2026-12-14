/**
 * dsh-video-insight 浏览器半 · 「视频解析」面板
 *
 * 两个插槽：
 *  - sidebar.panellist：播放 + 星芒图标（order 30），点击由侧边栏 layout.selectPanel('video')；
 *  - main（key 'video'）：面板页，自己管理全部状态。
 * 数据全部来自同插件 host 半的同源接口 `/dsh-video/api/*`（JSON + /analyze 的 SSE），
 * 浏览器半不直连平台、不持有凭证。
 */
window.__ModuleLoader__.load({
  id: 'dsh-video-insight',
  factory: (require) => {
    const React = require('react');
    const { useCallback, useEffect, useRef, useState } = React;
    const h = React.createElement;

    const PANEL_ID = 'video';
    const PLAYER_KEY = 'dsh-video.player.collapsed';
    const META_KEY = 'dsh-video.meta.collapsed';
    const HISTORY_LIMIT = 100;
    const HOME_RECENT_LIMIT = 8;
    const SEGMENT_LIMIT = 400;
    /** 后台解析队列轮询间隔：有任务在跑时 2s，空闲时 10s。 */
    const JOBS_ACTIVE_MS = 2000;
    const JOBS_IDLE_MS = 10000;

    /** 同源 API 基址：应用路由是 document-relative，所以从 baseURI 解析。 */
    const API_BASE = (() => {
      try { return new URL('dsh-video/api/', document.baseURI).toString(); }
      catch { return '/dsh-video/api/'; }
    })();

    /**
     * 资源（图片）地址：必须和 fetch 走同一个同源基址（API_BASE）。
     * 桌面端页面在 dsh-app://app 下，只有经应用协议转发的同源请求才带桌面会话 Cookie；
     * 之前用 transport 的 http://127.0.0.1:<port> 绝对地址会被 Host 以 401/403 拒掉，分镜图一直加载失败。
     */
    function apiAssetUrl(pathAndQuery) {
      try { return new URL(pathAndQuery, API_BASE).toString(); }
      catch { return pathAndQuery; }
    }


    /* ------------------------------------------------------------------ i18n */

    const LANG_KEY = 'dsh-video.lang';
    const AI_LANGS = ['ja', 'es', 'fr', 'de', 'ru', 'pt'];
    const LANG_OPTIONS = [['auto', 'settings.langAuto'], ['zh', 'settings.langZh'], ['en', 'settings.langEn']];
    let localeService = null;
    let activeUiLang = 'zh';

    /** 文案表：key → [中文, English]。{name} 形式占位由 t() 替换。 */
    const STRINGS = {
      'tab.summary': ['总结', 'Summary'],
      'tab.chapters': ['章节', 'Chapters'],
      'tab.transcript': ['原文', 'Transcript'],
      'tab.storyboard': ['分镜', 'Storyboard'],
      'tab.mindmap': ['思维导图', 'Mindmap'],
      'app.title': ['视频解析', 'Video Insights'],
      'app.subtitle': ['粘贴一条链接，30 秒看清一个视频值不值得看。', 'Paste a link and see in 30 seconds whether a video is worth watching.'],
      'home.placeholder': ['粘贴视频链接，例如 https://www.youtube.com/watch?v=... 或 https://www.bilibili.com/video/BV...', 'Paste a video link, e.g. https://www.youtube.com/watch?v=... or https://www.bilibili.com/video/BV...'],
      'home.enter': ['粘贴后回车解析', 'Paste and press Enter'],
      'home.resolve': ['解析', 'Analyze'],
      'home.resolving': ['解析中…', 'Analyzing…'],
      'home.cookieHint': ['B 站 AI 字幕需要登录 Cookie：', 'Bilibili AI captions require a signed-in cookie:'],
      'home.goSettings': ['去设置', 'Settings'],
      'home.recent': ['最近分析', 'Recent analyses'],
      'home.recentCount': ['共 {n} 条 · 最多保留 {max} 条', '{n} items · up to {max} kept'],
      'home.parseAll': ['全部解析', 'Analyze all'],
      'home.parsingN': ['解析中 {n}', 'Analyzing {n}'],
      'home.openAll': ['打开历史查看全部', 'Open history'],
      'home.empty': ['还没有分析记录，粘贴一个链接开始吧。', 'No analyses yet. Paste a link to get started.'],
      'home.ex1': ['TED 演讲 · 24min', 'TED talk · 24min'],
      'home.ex2': ['哔哩哔哩科普 · 16min', 'Bilibili explainer · 16min'],
      'home.ex3': ['无字幕动画 · 10min', 'Animation without captions · 10min'],
      'home.hostError': ['插件主机未就绪：{err}（面板要等 host 半启动后才能解析）', 'Plugin host is not ready: {err} (the panel needs the host side running before analyzing)'],
      'player.title': ['播放器', 'Player'],
      'player.collapsed': ['播放器已收起', 'Player collapsed'],
      'player.open': ['在 {name} 打开', 'Open on {name}'],
      'player.expand': ['展开播放器', 'Expand player'],
      'player.position': ['当前播放位置', 'Current playback position'],
      'player.collapse': ['收起播放器', 'Collapse player'],
      'player.empty': ['当前环境无法内嵌播放器', 'Inline player is unavailable here'],
      'player.emptyNote': ['请用「在 {name} 打开」在新窗口播放。', 'Use “Open on {name}” to watch in a new window.'],
      'toolbar.back': ['← 返回', '← Back'],
      'toolbar.backHome': ['返回首页', 'Back to home'],
      'toolbar.backUp': ['返回上一级', 'Back'],
      'toolbar.history': ['历史', 'History'],
      'toolbar.historyN': ['历史 {n}', 'History {n}'],
      'toolbar.settings': ['设置', 'Settings'],
      'toolbar.regenerate': ['重新生成 ▾', 'Regenerate ▾'],
      'toolbar.regenSummary': ['重新生成总结', 'Regenerate summary'],
      'toolbar.regenMindmap': ['重新生成思维导图', 'Regenerate mindmap'],
      'toolbar.regenStoryboard': ['重新生成分镜', 'Regenerate storyboard'],
      'toolbar.export': ['导出 ▾', 'Export ▾'],
      'toolbar.copyMd': ['复制 Markdown', 'Copy Markdown'],
      'toolbar.downloadMd': ['下载 .md', 'Download .md'],
      'toolbar.copyFull': ['复制全文', 'Copy full text'],
      'toolbar.expandMeta': ['展开视频信息', 'Show video details'],
      'toolbar.collapseMeta': ['收起视频信息', 'Hide video details'],
      'meta.duration': ['时长 {t}', 'Duration {t}'],
      'stat.views': ['播放', 'views'],
      'stat.likes': ['点赞', 'likes'],
      'stat.comments': ['评论', 'comments'],
      'job.bg': ['后台解析 {pct}% · {stage}', 'Background analysis {pct}% · {stage}'],
      'job.cancelBg': ['取消后台解析', 'Cancel background analysis'],
      'job.queued': ['排队中…', 'Queued…'],
      'job.parsing': ['解析中…', 'Analyzing…'],
      'job.done': ['已完成', 'Done'],
      'job.failed': ['解析失败', 'Failed'],
      'job.queueTitle': ['解析队列', 'Parse queue'],
      'job.queueCount': ['解析队列 {done}/{total}', 'Parse queue {done}/{total}'],
      'job.runningCount': ['{running} 个进行中 · {queued} 个排队', '{running} running · {queued} queued'],
      'job.expand': ['展开', 'Expand'],
      'job.running': ['运行中', 'Running'],
      'job.recent': ['最近完成', 'Recently completed'],
      'job.clearDone': ['清除已完成', 'Clear completed'],
      'job.emptyDrawer': ['目前没有后台任务。在首页或历史里重新解析视频即可开始。', 'No background tasks. Re-analyze a video from the home page or history to start.'],
      'job.untitled': ['未命名视频', 'Untitled video'],
      'job.cancel': ['取消', 'Cancel'],
      'job.retry': ['重试', 'Retry'],
      'job.open': ['打开', 'Open'],
      'history.title': ['历史记录', 'History'],
      'history.search': ['搜索历史记录', 'Search history'],
      'history.searchPlaceholder': ['搜索标题、作者或链接…', 'Search title, author or link…'],
      'history.all': ['全部', 'All'],
      'history.favorites': ['已收藏', 'Favorites'],
      'history.clear': ['清空历史', 'Clear history'],
      'history.clearConfirm': ['确认清空？', 'Clear all?'],
      'history.empty': ['还没有分析记录。', 'No history yet.'],
      'history.emptyNote': ['解析过的视频会出现在这里，最多保留 {max} 条。', 'Analyzed videos appear here, up to {max} kept.'],
      'history.noMatch': ['没有匹配的历史记录', 'No matching history'],
      'history.delete': ['删除', 'Delete'],
      'history.favorite': ['收藏', 'Favorite'],
      'history.unfavorite': ['取消收藏', 'Unfavorite'],
      'history.maxNote': ['最多保留 {max} 条', 'Up to {max} kept'],
      'common.cancel': ['取消', 'Cancel'],
      'common.close': ['关闭', 'Close'],
      'common.copied': ['已复制', 'Copied'],
      'common.save': ['保存', 'Save'],
      'common.saving': ['保存中…', 'Saving…'],
      'common.clear': ['清除', 'Clear'],
      'common.refresh': ['刷新状态', 'Refresh'],
      'common.regenerate': ['重新生成', 'Regenerate'],
      'common.copy': ['复制', 'Copy'],
      'common.stop': ['停止', 'Stop'],
      'common.expand': ['展开', 'Expand'],
      'common.collapse': ['收起', 'Collapse'],
      'common.expandAll': ['全部展开', 'Expand all'],
      'common.collapseAll': ['全部收起', 'Collapse all'],
      'common.retry': ['重试', 'Retry'],
      'common.generate': ['生成', 'Generate'],
      'common.generating': ['生成中…', 'Generating…'],
      'common.cached': ['已缓存 · {when}', 'Cached · {when}'],
      'summary.none': ['还没有生成总结。', 'No summary yet.'],
      'summary.generate': ['生成总结', 'Generate summary'],
      'summary.copyMd': ['复制 Markdown', 'Copy Markdown'],
      'summary.download': ['下载 .md', 'Download .md'],
      'summary.exportHint': ['先生成总结', 'Generate a summary first'],
      'summary.bg': ['后台解析中 {pct}% · {stage}', 'Background analysis {pct}% · {stage}'],
      'summary.bgNote': ['总结、章节、思维导图与分镜会在后台生成，完成后自动回填。', 'Summary, chapters, mindmap and storyboard are generated in the background and filled in automatically.'],
      'summary.generating': ['正在生成总结…', 'Generating summary…'],
      'summary.official': ['B 站官方 AI 摘要', 'Bilibili official AI summary'],
      'summary.noCapTitle': ['这个视频没拿到字幕', 'No captions for this video'],
      'summary.noCapBili': ['B 站需要登录 Cookie 才能读取 AI 字幕与官方总结。去「设置」粘贴 SESSDATA 后重新解析这个链接即可。', 'Bilibili needs a signed-in cookie to read AI captions and the official summary. Paste SESSDATA in Settings, then re-analyze this link.'],
      'summary.noCapYt': ['YouTube 视频可能本身没有字幕，或作者关闭了自动字幕。', 'The YouTube video may have no captions, or the author disabled auto-captions.'],
      'summary.more': ['展开更多', 'Show more'],
      'summary.point': ['要点', 'Key points'],
      'chapters.none': ['还没有可用的章节', 'No chapters available'],
      'chapters.noneNote': ['这个视频可能太短，或者还没有字幕可以切分。', 'This video may be too short, or has no captions to split.'],
      'chapters.loading': ['正在读取章节…', 'Loading chapters…'],
      'chapters.count': ['{n} 节', '{n} sections'],
      'chapters.list': ['列表', 'List'],
      'chapters.grid': ['网格', 'Grid'],
      'chapters.genDesc': ['生成画面描述', 'Generate descriptions'],
      'chapters.regenDesc': ['重新生成描述', 'Regenerate descriptions'],
      'chapters.genTitles': ['生成章节标题', 'Generate chapter titles'],
      'chapters.noDoc': ['先解析一个视频，再来看章节。', 'Analyze a video first to see its chapters.'],
      'chapters.noDocNote': ['在首页粘贴链接，解析完成后这里会列出章节。', 'Paste a link on the home page; chapters will appear here once analyzed.'],
      'chapters.genProgress': ['正在生成画面描述…', 'Generating descriptions…'],
      'chapters.goMindmap': ['去思维导图', 'Open mindmap'],
      'chapters.titlesBusy': ['正在生成…', 'Generating…'],
      'transcript.noCapTitle': ['这个视频没拿到字幕', 'No captions for this video'],
      'transcript.noCapBili': ['B 站要登录 Cookie 才能读 AI 字幕。去「设置」里粘贴 SESSDATA，再重新解析。', 'Bilibili needs a signed-in cookie for AI captions. Paste SESSDATA in Settings and re-analyze.'],
      'transcript.noCapYt': ['YouTube 视频可能没有字幕，或作者关闭了自动字幕。', 'The YouTube video may have no captions, or the author disabled auto-captions.'],
      'transcript.importTitle': ['拿不到字幕？可以手动粘贴一份', 'No captions? Paste a transcript manually'],
      'transcript.importHint': ['YouTube 网页里「… 更多 → 显示转录稿」全选复制，粘贴到下面；格式是「时间 + 文字」或纯文字都行。', 'On the YouTube page open “… More → Show transcript”, copy it all, and paste below. Timestamps are optional.'],
      'transcript.importPlaceholder': ['0:05 大家好，今天聊聊…\n0:12 首先看第一个…', '0:05 Hi everyone, today we…\n0:12 First, let’s look at…'],
      'transcript.importBtn': ['导入并分析', 'Import'],
      'transcript.importing': ['导入中…', 'Importing…'],
      'transcript.importEmpty': ['请先粘贴字幕文本。', 'Paste some transcript text first.'],
      'transcript.importOk': ['已导入 {n} 条字幕，可以重新生成总结了。', 'Imported {n} segments — you can regenerate the summary now.'],
      'asr.install.diagnostics': ['复制诊断信息', 'Copy diagnostics'],
      'asr.install.diagnosticsOk': ['诊断信息已复制，可以贴到 GitHub issue 里', 'Diagnostics copied to clipboard'],
      'asr.install.failedGeneric': ['安装失败。点「复制诊断信息」把环境与日志贴到 GitHub issue 里。', 'Install failed. Click “Copy diagnostics” and paste it into a GitHub issue.'],
      'transcript.importFail': ['导入失败：{msg}', 'Import failed: {msg}'],
      'transcript.search': ['在字幕里搜索关键词…', 'Search captions…'],
      'transcript.searchAria': ['搜索字幕', 'Search captions'],
      'transcript.count': ['共 {n} 条', '{n} segments'],
      'transcript.copyAll': ['复制全部', 'Copy all'],
      'transcript.bilingual': ['双语', 'Bilingual'],
      'transcript.follow': ['跟随', 'Follow'],
      'transcript.empty': ['这个视频的字幕是空的。', 'Captions for this video are empty.'],
      'transcript.noMatch': ['没有匹配的字幕。', 'No matching captions.'],
      'transcript.translating': ['正在翻译字幕…', 'Translating captions…'],
      'ask.title': ['追问', 'Ask'],
      'ask.subtitle': ['基于当前视频的字幕回答', 'Answers based on this video’s captions'],
      'ask.placeholder': ['就这个视频继续追问，Enter 发送 / Shift+Enter 换行', 'Ask follow-ups about this video; Enter to send, Shift+Enter for a new line'],
      'ask.send': ['发送', 'Send'],
      'ask.sending': ['生成中…', 'Generating…'],
      'ask.examplesTitle': ['不知道问什么？从这三句开始：', 'Not sure what to ask? Start with these:'],
      'ask.aiSuggest': ['AI 看完这个视频，猜你可能想问：', 'Suggested follow-ups:'],
      'ask.thinking': ['正在思考…', 'Thinking…'],
      'ask.citations': ['依据', 'Sources'],
      'ask.ex1': ['这个视频最核心的论点是什么？', 'What is the core argument of this video?'],
      'ask.ex2': ['作者的观点有哪些可疑之处？', 'What is questionable about the author’s claims?'],
      'ask.ex3': ['用 5 句话讲给完全不懂的人听', 'Explain it in 5 sentences to a complete beginner'],
      'mindmap.gen': ['重新生成', 'Regenerate'],
      'mindmap.loading': ['正在生成思维导图…', 'Generating mindmap…'],
      'mindmap.empty': ['还没有生成思维导图。点「重新生成」开始。', 'No mindmap yet. Click “Regenerate” to start.'],
      'mindmap.expandAll': ['全部展开', 'Expand all'],
      'mindmap.collapseAll': ['全部收起', 'Collapse all'],
      'mindmap.zoomIn': ['放大', 'Zoom in'],
      'mindmap.zoomOut': ['缩小', 'Zoom out'],
      'mindmap.generated': ['生成于 {when}', 'Generated {when}'],
      'storyboard.gen': ['生成分镜', 'Generate storyboard'],
      'storyboard.regen': ['重新生成', 'Regenerate'],
      'storyboard.describe': ['附画面描述', 'Include descriptions'],
      'storyboard.openLarge': ['打开大图', 'Open large image'],
      'storyboard.empty': ['这个视频还没有分镜。点「生成分镜」开始。', 'No storyboard yet. Click “Generate storyboard” to start.'],
      'storyboard.loading': ['正在读取分镜…', 'Loading storyboard…'],
      'storyboard.loadingGen': ['正在生成分镜…', 'Generating storyboard…'],
      'storyboard.cached': ['已缓存 · {when}', 'Cached · {when}'],
      'storyboard.described': ['含描述', 'With descriptions'],
      'storyboard.frameSample': ['按镜头切点抽帧', 'Frames at shot cuts'],
      'storyboard.intervalSample': ['按间隔抽帧', 'Frames at intervals'],
      'settings.title': ['设置', 'Settings'],
      'settings.language': ['语言 / Language', 'Language / 语言'],
      'settings.langAuto': ['跟随 DSH', 'Follow DSH'],
      'settings.langZh': ['中文', 'Chinese'],
      'settings.langEn': ['English', 'English'],
      'settings.model': ['当前模型', 'Current model'],
      'settings.cookie': ['B 站 Cookie', 'Bilibili cookie'],
      'settings.youtubeTitle': ['YouTube 登录（可选）', 'YouTube sign-in (optional)'],
      'settings.youtubeDesc': ['YouTube 偶尔会要求登录验证（“请登录，以便我们确认你不是聊天机器人”）。填一次 Cookie 就能继续解析这类视频。', 'YouTube sometimes asks for sign-in ("Sign in to confirm you’re not a bot"). Paste cookies once to analyze these videos.'],
      'settings.youtubeCookie': ['Cookie 字符串', 'Cookie string'],
      'settings.youtubeCookiePlaceholder': ['从浏览器 F12 → Application → Cookies → youtube.com 复制（可整串粘贴）', 'Copy from DevTools → Application → Cookies → youtube.com (paste the whole string)'],
      'settings.youtubeCookiesFile': ['cookies.txt 路径（可选）', 'cookies.txt path (optional)'],
      'settings.youtubeSave': ['保存 YouTube 登录', 'Save YouTube sign-in'],
      'settings.youtubeSaved': ['已保存 YouTube 登录', 'YouTube sign-in saved'],
      'settings.youtubeCleared': ['已清除 YouTube 登录', 'YouTube sign-in cleared'],
      'settings.cookieSet': ['已配置', 'Configured'],
      'settings.cookieUnset': ['未配置', 'Not configured'],
      'settings.cookieLabel': ['B 站 Cookie（SESSDATA）', 'Bilibili cookie (SESSDATA)'],
      'settings.caps': ['各平台字幕能力', 'Caption support per platform'],
      'settings.cacheTitle': ['本视频分析缓存', 'Analysis cache for this video'],
      'settings.cacheNone': ['暂无缓存', 'No cache'],
      'settings.clearChat': ['清空对话', 'Clear chat'],
      'settings.clearCache': ['清空本视频分析缓存', 'Clear this video’s analysis cache'],
      'settings.confirmClear': ['确认清空？', 'Clear?'],
      'error.bad-url': ['没认出这个链接：请粘贴 YouTube 或哔哩哔哩的视频链接（支持 BV 号、分享短链）。', 'Unrecognized link: paste a YouTube or Bilibili video URL (BV id or share link works).'],
      'error.not-found': ['没有找到这个视频，可能被删除或需要登录。', 'Video not found; it may be deleted or require sign-in.'],
      'error.needs-cookies': ['YouTube 要求登录验证（反机器人检查）：在「设置 → YouTube 登录」粘贴 Cookie 或填写 cookies.txt 路径后重试。', 'YouTube asks for sign-in (bot check). Paste cookies or set a cookies.txt path under Settings → YouTube sign-in, then retry.'],
      'error.no-transcript': ['这个视频没有字幕，无法生成内容。可以先在设置里启用本地语音转写。', 'This video has no captions. You can enable local transcription in Settings.'],
      'error.unsupported': ['不支持的视频链接。', 'Unsupported video link.'],
      'error.internal': ['插件主机内部错误，请稍后重试。', 'Plugin host internal error; please retry later.'],
      'error.no-model': ['没有可用的模型：请在设置里检查模型配置。', 'No model available; check the model configuration in Settings.'],
      'error.llm-failed': ['模型调用失败，请稍后重试。', 'Model call failed; please retry later.'],
      'error.llm-empty': ['模型没有返回内容，请重试。', 'The model returned nothing; please retry.'],
      'error.bad-json': ['模型返回的内容无法解析，请重试。', 'The model response could not be parsed; please retry.'],
      'error.asr-disabled': ['本地语音转写没有开启，去设置里打开。', 'Local transcription is disabled; enable it in Settings.'],
      'error.asr-unavailable': ['本机转写组件还没装好：{message}', 'Local transcription tools are not installed: {message}'],
      'error.toast.copied': ['已复制', 'Copied'],
      'home.videoLink': ['视频链接', 'Video link'],
      'player.frameTitle': ['视频播放器', 'Video player'],
      'toolbar.noTitle': ['无标题视频', 'Untitled video'],
      'meta.source': ['来源：{source}', 'Source: {source}'],
      'mindmap.title': ['思维导图', 'Mindmap'],
      'mindmap.model': ['当前模型', 'current model'],
      'mindmap.emptyTitle': ['还没有生成思维导图', 'No mindmap yet'],
      'mindmap.emptyNote': ['点「重新生成」开始生成。', 'Click “Regenerate” to start.'],
      'mindmap.emptyDataTitle': ['导图内容是空的', 'Mindmap is empty'],
      'mindmap.emptyDataNote': ['点「重新生成」再试一次。', 'Click “Regenerate” to try again.'],
      'storyboard.noDocTitle': ['先解析一个视频，再来看它的分镜。', 'Analyze a video first to see its storyboard.'],
      'storyboard.noDocNote': ['解析完成后「分镜」页会把整段视频的画面拼成网格。', 'Once analyzed, the Storyboard tab arranges the video frames into a grid.'],
      'storyboard.justNow': ['刚刚生成', 'Just generated'],
      'storyboard.failedTitle': ['分镜图加载失败', 'Storyboard image failed to load'],
      'storyboard.frameAlt': ['{title} 的分镜图（第 {n} 张）', '{title} storyboard (image {n})'],
      'storyboard.hint': ['把鼠标放到格子上可以看到画面描述；点击格子会跳到对应画面。', 'Hover a cell to see its description; click a cell to seek to that moment.'],
      'transcript.countOf': ['共 {shown} 条 / 全部 {total} 条', '{shown} of {total} segments'],
      'history.searchPlaceholder2': ['搜索标题 / 作者 / 链接', 'Search title / author / link'],
      'history.recordsCount': ['历史记录 · {n}', 'History · {n}'],
      'job.confirmParse': ['确认解析？', 'Start parsing?'],
      'toast.favAdded': ['已收藏', 'Added to favorites'],
      'toast.favRemoved': ['已取消收藏', 'Removed from favorites'],
      'toast.parseDone': ['后台解析完成', 'Background analysis finished'],
      'toast.parseCancelled': ['已取消后台解析', 'Background analysis cancelled'],
      'toast.cookieSaved': ['已保存，B 站字幕能力已刷新', 'Saved; Bilibili caption access refreshed'],
      'toast.cookieCleared': ['已清除 B 站 Cookie', 'Bilibili cookie cleared'],
      'toast.copyFailed': ['复制失败，请手动选中文本复制', 'Copy failed; select the text and copy manually'],
      'toast.sbCancelled': ['已取消生成分镜', 'Storyboard generation cancelled'],
      'toast.cacheCleared': ['已清空本视频的分析缓存', 'Analysis cache cleared'],
      'toast.chatCleared': ['已清空这个视频的对话记录', 'Chat history cleared'],
      'toast.transcribeCancelled': ['已取消本地转写', 'Local transcription cancelled'],
      'toast.summaryFirstCopy': ['先生成总结再复制', 'Generate a summary first'],
      'toast.summaryFirstDownload': ['先生成总结再下载', 'Generate a summary first'],
      'toast.mdDownloaded': ['已下载 Markdown 文件', 'Markdown file downloaded'],
      'toast.noDocIdDelete': ['这条记录缺少 docId，无法删除', 'This record has no docId and cannot be deleted'],
      'toast.historyDeleted': ['已删除这条记录', 'Record deleted'],
      'toast.historyCleared': ['历史已清空', 'History cleared'],
      'toast.noDocIdFav': ['这条记录缺少 docId，无法收藏', 'This record has no docId and cannot be favorited'],
      'toast.bgRunning': ['后台解析中，完成后会自动回填总结', 'Background analysis is running; the summary will be filled in when done'],
      'toast.visualsCancelled': ['已取消生成画面描述', 'Visual description generation cancelled'],
      'toast.noDocIdCancel': ['这条任务缺少 docId，无法取消', 'This job has no docId and cannot be cancelled'],
      'toast.noDocIdRetry': ['这条任务缺少 docId，无法重试', 'This job has no docId and cannot be retried'],
      'toast.jobRequeued': ['已重新加入解析队列', 'Job queued again'],
      'toast.jobsCleared': ['已清除已完成任务', 'Finished jobs cleared'],
      'toast.noHistory': ['还没有历史记录可以解析', 'No history to analyze yet'],
      'toast.translateCancelled': ['已取消翻译', 'Translation cancelled'],
      'toast.noSegments': ['没有可复制的字幕', 'No captions to copy'],
      'setup.title': ['环境准备', 'Setup required'],
      'setup.body': ['本地转写组件还没就绪：缺 ffmpeg / yt-dlp / 模型时，没字幕的视频会退回只按标题和简介分析。', 'Local transcription is not ready yet: without ffmpeg / yt-dlp / models, videos without captions fall back to title and description only.'],
      'setup.go': ['去设置里手动安装/填写路径 →', 'Open settings to install manually or set paths →'],
      'setup.dismiss': ['关闭提示', 'Dismiss'],
      'asr.comp.title': ['本机组件', 'Local tools'],
      'asr.comp.refresh': ['重新检测', 'Re-check'],
      'asr.comp.available': ['可用', 'Ready'],
      'asr.comp.missing': ['未找到', 'Not found'],
      'asr.comp.save': ['保存路径', 'Save path'],
      'asr.comp.saved': ['路径已保存（留空 = 使用默认路径）', 'Path saved (empty = default)'],
      'asr.comp.placeholder': ['留空 = 使用默认路径', 'Empty = default path'],
      'asr.comp.all': ['全部自动安装', 'Install all'],
      'asr.comp.install': ['自动安装', 'Install'],
      'asr.comp.brewInstall': ['用 Homebrew 安装', 'Install via Homebrew'],
      'asr.comp.whisperBackend': ['whisper 后端', 'Whisper backend'],
      'asr.comp.whisperAuto': ['自动（按显卡推荐）', 'Auto (detect GPU)'],
      'asr.comp.gpuDetected': ['检测到显卡：{gpus}', 'Detected GPU: {gpus}'],
      'asr.comp.gpuSuggested': ['推荐后端：{backend}', 'Suggested backend: {backend}'],
      'asr.comp.gpuNone': ['没有检测到独立显卡，默认用 CPU 构建', 'No discrete GPU detected, using the CPU build'],
      'asr.comp.whisperBackendMac': ['whisper 后端：Homebrew 构建（自动用 Metal/CPU，无需选择）', 'Whisper backend: Homebrew build (Metal/CPU automatically, nothing to choose)'],
      'asr.comp.whisperBackendWinOnly': ['CPU / CUDA 构建的选择只在 Windows 上提供', 'CPU / CUDA build selection is Windows only'],
      'settings.storageTitle': ['存储管理', 'Storage'],
      'settings.storageDesc': ['缓存都在 ~/.dsh 下，按最近使用自动清理：低清视频保留最近 8 个 / 30 天，分镜保留最近 60 个视频 / 90 天，其余 90 天。', 'Caches live under ~/.dsh and are pruned by last use: low-res videos keep the latest 8 / 30 days, storyboards the latest 60 videos / 90 days, everything else 90 days.'],
      'settings.storageFiles': ['{n} 个文件', '{n} files'],
      'settings.storageClear': ['清理', 'Clear'],
      'settings.storageConfirm': ['确认清理？', 'Clear?'],
      'settings.storageAll': ['全部清理', 'Clear all'],
      'settings.storagePrune': ['立即清理过期缓存', 'Prune expired now'],
      'settings.storagePruned': ['已清理 {n} 个文件，释放 {size}', 'Removed {n} files, freed {size}'],
      'settings.storageKeep': ['不自动清理', 'Never auto-pruned'],
      'settings.storageTotal': ['合计 {size}', 'Total {size}'],
      'settings.storagePruneNone': ['没有需要清理的过期缓存', 'Nothing to prune'],
      'common.clearing': ['清理中…', 'Clearing…'],
      'settings.storageLast': ['上次自动清理：{time}', 'Last auto-prune: {time}'],
      'settings.kind.assets': ['低清视频与缩略图', 'Low-res video & thumbnails'],
      'settings.kind.storyboards': ['分镜拼图', 'Storyboard sheets'],
      'settings.kind.transcripts': ['本地转写稿', 'Local transcripts'],
      'settings.kind.analyses': ['分析缓存（总结/章节/导图/对话）', 'Analysis cache (summary/chapters/mindmap/chat)'],
      'settings.kind.outlines': ['章节画面描述', 'Chapter visuals'],
      'settings.kind.translations': ['双语翻译稿', 'Translations'],
      'settings.kind.models': ['模型文件', 'Model files'],
      'settings.kind.tools': ['本机组件', 'Local tools'],
      'asr.comp.whisperHint': ['模型文件与后端无关；换后端只是换 whisper-cli 二进制。CUDA 构建需要 NVIDIA 显卡和对应 CUDA 运行库。', 'The model file is the same; only the whisper-cli binary changes. The CUDA build needs an NVIDIA GPU and matching CUDA runtime.'],
      'asr.comp.backendCpu': ['CPU', 'CPU'],
      'asr.comp.backendCuda124': ['NVIDIA CUDA 12.4', 'NVIDIA CUDA 12.4'],
      'asr.comp.backendCuda118': ['NVIDIA CUDA 11.8', 'NVIDIA CUDA 11.8'],
      'asr.comp.backendCuda135': ['NVIDIA CUDA 13.5', 'NVIDIA CUDA 13.5'],
      'asr.comp.backendOpencl': ['OpenCL（Adreno 核显）', 'OpenCL (Adreno iGPU)'],
      'asr.comp.brewHint': ['需要本机已安装 Homebrew；也可以直接在上面填路径', 'Needs Homebrew on this machine; you can also type a path above'],
      'asr.comp.installing': ['安装中…', 'Installing…'],
      'asr.comp.extracting': ['正在解压…', 'Extracting…'],
      'asr.comp.installPlanError': ['读取安装信息失败：{message}', 'Failed to read install plan: {message}'],
      'asr.installFailed': ['安装失败：{message}', 'Install failed: {message}'],
      'asr.installedPath': ['已安装到 {path}', 'Installed at {path}'],
      'setup.installAll': ['一键安装缺失组件', 'Install missing components'],
      'toast.installDone': ['已安装 {name}', 'Installed {name}'],
      'toast.installAllDone': ['已安装 {count} 个组件', 'Installed {count} components'],
      'toast.installCancelled': ['已取消安装', 'Install cancelled'],
      'error.install-needs-brew': ['需要先在本机安装 Homebrew 才能用 brew 安装这个组件', 'Homebrew is required on this machine to install this component'],
      'error.install-download-failed': ['下载失败：网络或镜像不可用，稍后重试或手动安装', 'Download failed: network or mirror unavailable; retry later or install manually'],
      'error.install-extract-failed': ['解压或校验失败：下载文件可能不完整，稍后重试', 'Extract/verify failed: the download may be incomplete; retry later'],
      'error.install-unavailable': ['当前平台没有可自动安装的包，请手动安装', 'No prebuilt installer for this platform; install manually'],
      'error.bad-component': ['未知组件', 'Unknown component'],
      'asr.comp.ffmpeg': ['ffmpeg', 'ffmpeg'],
      'asr.comp.ytdlp': ['yt-dlp', 'yt-dlp'],
      'asr.comp.whisper': ['whisper-cli', 'whisper-cli'],
      'asr.comp.sherpa': ['sherpa-onnx', 'sherpa-onnx'],
      'asr.models.title': ['模型文件', 'Model files'],
      'asr.models.loading': ['正在读取模型信息…', 'Loading model info…'],
      'asr.models.ready': ['已就绪', 'Ready'],
      'asr.models.missing': ['未下载', 'Missing'],
      'asr.models.download': ['下载', 'Download'],
      'asr.models.redownload': ['重新下载', 'Re-download'],
      'asr.models.cancel': ['取消下载', 'Cancel download'],
      'asr.models.downloading': ['正在下载…', 'Downloading…'],
      'asr.models.path': ['模型路径', 'Model path'],
      'asr.models.tokens': ['词表路径', 'Tokens path'],
      'asr.install.title': ['安装提示', 'Installation'],
      'asr.install.copy': ['复制', 'Copy'],
      'asr.install.copied': ['已复制', 'Copied'],
      'asr.install.macHint': ['macOS 可用 Homebrew 安装：', 'On macOS, install with Homebrew:'],
      'asr.install.winHint': ['Windows 可用 winget 安装：', 'On Windows, install with winget:'],
      'asr.install.whisperWin': ['whisper.cpp：从 Releases 下载 whisper-bin-x64.zip，解压后把 whisper-cli.exe 路径填到上面的「whisper-cli」。', 'whisper.cpp: download whisper-bin-x64.zip from Releases, unzip, then paste the whisper-cli.exe path above.'],
      'asr.install.sherpaWin': ['sherpa-onnx：从 Releases 下载 Windows 包，解压到 ~/.dsh/video-tools/sherpa-onnx。', 'sherpa-onnx: download the Windows package from Releases and unzip it to ~/.dsh/video-tools/sherpa-onnx.'],
      'asr.install.sherpaMac': ['sherpa-onnx：从 GitHub Releases 下载 macOS 包，解压到 ~/.dsh/video-tools/sherpa-onnx。', 'sherpa-onnx: download the macOS build from GitHub Releases and unzip it to ~/.dsh/video-tools/sherpa-onnx.'],
      'common.subtitle': ['字幕：', 'Captions: '],
      'common.unknown': ['未知错误', 'Unknown error'],
      'summary.copyMdTitle': ['复制整篇总结（Markdown）', 'Copy the whole summary (Markdown)'],
      'summary.downloadTitle': ['下载 Markdown 文件', 'Download the Markdown file'],
      'transcribe.note': ['识别完全在本机运行，音频不会上传；摘要仍使用当前配置的模型。', 'Recognition runs entirely on this machine; audio is not uploaded. Summaries still use the configured model.'],
      'transcribe.phase': ['正在准备语音转写…', 'Preparing transcription…'],
      'transcribe.offNote': ['当前视频没有字幕，且自动转写已关闭。可以在「设置 → 本地语音转写」里开启。', 'This video has no captions and auto transcription is off. Enable it in Settings → Local transcription.'],
      'transcribe.again': ['重新转写', 'Transcribe again'],
      'transcribe.missing': ['无字幕', 'No captions'],
      'transcribe.retry': ['重试转写', 'Retry transcription'],
      'transcribe.start': ['本地转写', 'Transcribe locally'],
      'transcribe.working': ['转写中…', 'Transcribing…'],
      'asr.title': ['本地语音转写', 'Local transcription'],
      'asr.saving': ['保存中…', 'Saving…'],
      'asr.loading': ['正在读取本地转写状态…', 'Loading local transcription status…'],
      'asr.loadError': ['本地转写状态读取失败：{message}（点右上角「刷新状态」重试）', 'Failed to read local transcription status: {message} (click Refresh in the top-right to retry)'],
      'asr.privacy': ['语音转写与画面文字识别完全在本机运行；画面理解会把抽样的画面图片发给当前模型（会离开本机）；摘要使用当前配置的模型。', 'Speech transcription and on-screen OCR run entirely on this machine; visual understanding sends sampled frames to the current model (they leave this machine); summaries use the configured model.'],
      'asr.notReady': ['本机转写组件还没装好：{reason}。装好后点「重新检测」重新检测。', 'Local transcription tools are not ready: {reason}. Click "Re-check" after installing them.'],
      'asr.notReadyFallback': ['缺少 ffmpeg / whisper / sherpa 之一', 'missing ffmpeg / whisper / sherpa'],
      'asr.downloadNote': ['提示：下载视频音轨需要 yt-dlp；ffmpeg 用于提取与转换音频。', 'Note: yt-dlp is required to download audio; ffmpeg extracts and converts it.'],
      'asr.enabledOn': ['已开启：无字幕视频可以在这台电脑上转写', 'Enabled: videos without captions can be transcribed on this machine'],
      'asr.enabledOff': ['已关闭：无字幕视频不会转写', 'Disabled: videos without captions are not transcribed'],
      'asr.autoCheck': ['无字幕视频自动转写（解析到没有字幕的视频时自动在本地跑一次转写，长视频可能要等一会儿）', 'Auto-transcribe videos without captions (runs once locally; long videos may take a while)'],
      'asr.crossCheck': ['语音与画面并行分析', 'Run speech and vision analysis in parallel'],
      'asr.crossNote': ['和语音转写同时跑画面分析，两路结果互相印证（多花一次视觉模型调用）。', 'Runs visual analysis alongside transcription so both results corroborate each other (one extra vision-model call).'],
      'asr.ocrAvailable': ['没有语音时识别画面文字（OCR）：可用（纯音乐/无声视频也能出文字稿）', 'Recognize on-screen text when there is no speech (OCR): available (also works for silent videos)'],
      'asr.ocrUnavailable': ['没有语音时识别画面文字（OCR）：不可用{reason}', 'Recognize on-screen text when there is no speech (OCR): unavailable{reason}'],
      'asr.ocrFallbackReason': ['暂不支持', 'not supported here'],
      'asr.ocrInterval': ['抽帧间隔（秒）', 'Frame interval (seconds)'],
      'asr.ocrIntervalHint': ['越小越细但更慢', 'Smaller = finer but slower'],
      'asr.ocrFrames': ['最多识别帧数', 'Max OCR frames'],
      'asr.ocrFramesHint': ['默认 120 帧', '120 frames by default'],
      'asr.ocrPrivacy': ['画面文字识别用系统自带的 Vision 框架离线完成，视频和画面都不会上传。', 'On-screen OCR uses the built-in Vision framework offline; neither the video nor the frames are uploaded.'],
      'asr.visionTitle': ['画面理解（视觉模型）', 'Visual understanding (vision model)'],
      'asr.visionMode': ['画面理解模式', 'Visual understanding mode'],
      'asr.frameAuto': ['自动', 'Auto'],
      'asr.frameOcr': ['仅画面文字', 'OCR only'],
      'asr.frameVision': ['画面理解', 'Vision'],
      'asr.frameAutoDesc': ['自动（推荐）：先在本机识别画面文字，文字太少时再让视觉模型看画面。', 'Auto (recommended): OCR on-device first; the vision model steps in only when there is little text.'],
      'asr.frameOcrDesc': ['仅画面文字（OCR）：完全在本机运行，抽帧与识别都不会联网。', 'OCR only: runs entirely on-device; no frames or text leave this machine.'],
      'asr.frameVisionDesc': ['画面理解（视觉模型）：会抽取画面图片发给当前模型（图片会离开本机）。', 'Vision: sampled frames are sent to the configured model (images leave this machine).'],
      'asr.visionReady': ['画面理解可用 · {route}{actual}', 'Visual understanding ready · {route}{actual}'],
      'asr.visionActual': ['（当前实际：{mode}）', ' (currently using {mode})'],
      'asr.visionUnavailable': ['画面理解不可用：{reason}', 'Visual understanding unavailable: {reason}'],
      'asr.visionFallbackReason': ['当前没有可用的视觉模型或附件服务', 'no vision model or attachment service is available'],
      'asr.visionTry': ['可切换为 {list}', 'Try: {list}'],
      'asr.visionNoImage': ['当前模型不支持图片输入：请改用「自动」或「仅画面文字」。', 'The current model does not support image input: switch to Auto or OCR only.'],
      'asr.visionModel': ['视觉模型', 'Vision model'],
      'asr.visionModelHint': ['留空 = 使用会话默认模型；可填 provider/model 覆盖', 'Empty = use the session default model; provider/model overrides it'],
      'asr.visionFrames': ['画面理解最多帧数', 'Max vision frames'],
      'asr.visionFramesHint': ['每帧约 2-4 秒；可填 8–160 帧', 'About 2–4 s per frame; 8–160 allowed'],
      'asr.visionPrivacy': ['画面理解会把抽出来的画面图片交给当前模型（会离开本机）；OCR 仍然完全在本机运行。', 'Visual understanding sends sampled frames to the current model (they leave this machine); OCR still runs entirely on-device.'],
      'asr.engine': ['识别引擎', 'Engine'],
      'asr.engineAuto': ['自动选择', 'Auto'],
      'asr.engineWhisper': ['Whisper（whisper.cpp）', 'Whisper (whisper.cpp)'],
      'asr.engineSenseVoice': ['SenseVoice（sherpa-onnx）', 'SenseVoice (sherpa-onnx)'],
      'asr.engineNotReady': ['（未就绪）', ' (not ready)'],
      'asr.engineUnknown': ['未知', 'unknown'],
      'asr.engineCurrent': ['当前使用：{engine}', 'In use: {engine}'],
      'asr.threads': ['线程数', 'Threads'],
      'asr.threadsHint': ['0 = 自动', '0 = auto'],
      'asr.maxSeconds': ['最长处理时长（秒）', 'Max duration (seconds)'],
      'asr.maxSecondsHint': ['0 = 不限制；只处理前 N 秒可以明显加速', '0 = unlimited; limiting to the first N seconds speeds things up'],
      'asr.keepAudio': ['保留临时音频（~/.dsh/video-models/last-audio.*，默认不保留）', 'Keep temporary audio (~/.dsh/video-models/last-audio.*, off by default)'],
      'asr.hintPrefix': ['提示：', 'Tip: '],
      'asr.hintGeneric': ['部分组件缺失或未就绪，请检查下方安装提示与路径配置。', 'Some components are missing or not ready; check the installation hints and paths below.'],
      'asr.unnamedModel': ['未命名模型', 'unnamed model'],
      'asr.modelWhisper': ['Whisper', 'Whisper'],
      'asr.modelSenseVoice': ['SenseVoice', 'SenseVoice'],
      'asr.stageVision': ['画面理解中', 'Understanding frames'],
      'asr.stageOcr': ['画面文字识别中', 'Reading on-screen text'],
      'error.model-load': ['读取模型信息失败：{message}', 'Failed to load model info: {message}'],
      'error.model-download': ['下载模型失败：{message}', 'Model download failed: {message}'],
      'error.model-cancelled': ['已取消下载模型', 'Model download cancelled'],
      'toast.modelDone': ['模型已下载完成', 'Models downloaded'],
      'toast.pathSaved': ['路径已保存，正在重新检测…', 'Path saved, re-checking…'],
      'toast.askTip': ['后台解析中，完成后会自动回填总结', 'Background analysis is running; the summary will fill in when done'],
      'chapters.untitled': ['(未命名章节)', '(Untitled chapter)'],
      'transcript.toggleOn': ['关闭双语对照', 'Turn off bilingual view'],
      'transcript.toggleOff': ['显示原文与译文对照', 'Show original with translation'],
      'transcript.followOff': ['关闭跟随播放高亮', 'Turn off follow-playback highlight'],
      'transcript.followOn': ['开启跟随播放高亮', 'Turn on follow-playback highlight'],
      'mindmap.emptyNode': ['（空节点）', '(empty node)'],
      'storyboard.emptyTitle': ['这个视频还没有分镜。', 'No storyboard for this video yet.'],
      'job.queuedLabel': ['排队中', 'Queued'],
      'transcribe.title': ['这个视频没有字幕', 'This video has no captions'],
      'transcribe.settings': ['转写设置', 'Transcription settings'],
      'transcribe.goEnable': ['去设置里开启', 'Enable in settings'],
      'transcribe.goCheck': ['去设置查看', 'Check settings'],

    };

    /** 取当前界面语言下的文案，`{name}` 会被 params 替换。 */
    function t(key, params) {
      const entry = STRINGS[key];
      // 每条文案是 [中文, English] 两元数组，按当前语言取下标。
      const index = activeUiLang === 'en' ? 1 : 0;
      let text = entry ? (entry[index] ?? entry[0] ?? '') : String(key);
      if (params) {
        text = text.replace(/\{([\w.]+)\}/g, (match, name) => (params[name] === undefined || params[name] === null ? match : String(params[name])));
      }
      return text;
    }
    function setActiveUiLang(lang) { activeUiLang = lang === 'en' ? 'en' : 'zh'; }
    function readLangSetting() {
      try {
        const value = String(localStorage.getItem(LANG_KEY) || '');
        return value === 'zh' || value === 'en' ? value : 'auto';
      } catch { return 'auto'; }
    }
    function writeLangSetting(value) {
      try { localStorage.setItem(LANG_KEY, String(value === 'zh' || value === 'en' ? value : 'auto')); } catch { /* ignore */ }
    }
    function dshLocaleActive() {
      try { return String(localeService && typeof localeService.getLocale === 'function' ? (localeService.getLocale().active || '') : '').toLowerCase(); } catch { return ''; }
    }
    /** 界面语言：显式 zh/en 优先；auto 时 DSH 是 zh* → 中文，其它一律英文。 */
    function uiLangFor(setting) {
      const value = setting === 'zh' || setting === 'en' ? setting : 'auto';
      if (value !== 'auto') return value;
      const active = dshLocaleActive();
      if (!active) return 'zh'; // 没有 DSH locale 服务时按中文兜底，避免误判成英文。
      return active.startsWith('zh') ? 'zh' : 'en';
    }
    /** 产出文字的请求语言：auto 且 DSH 是 ja/es/fr/de/ru/pt 时传该语言，其余按界面语言。 */
    function aiLangFor(setting) {
      const value = setting === 'zh' || setting === 'en' ? setting : 'auto';
      if (value !== 'auto') return value;
      const active = dshLocaleActive();
      if (!active) return 'zh';
      const base = active.split('-')[0];
      if (base === 'zh') return 'zh';
      return AI_LANGS.indexOf(base) >= 0 ? base : 'en';
    }
    /** 优先用 code 的本地文案；没有对应映射时返回空串（调用方再退回 host message）。 */
    function codeText(error) {
      const code = String((error && error.code) || '');
      if (!code) return '';
      return STRINGS['error.' + code] ? t('error.' + code, { message: (error && error.message) || '' }) : '';
    }

    const EMPTY_SUMMARY = { text: '', suggestions: [], loading: false, phase: '', error: '', done: false, cached: false, cachedAt: '' };
    const EMPTY_CHAPTERS = { loading: false, error: '', note: '', items: null, source: '', cachedAt: '' };
    const EMPTY_TRANSCRIBE = { loading: false, phase: '', percent: null, error: '' };
    const ASR_ENGINES = [['auto', '自动选择'], ['whisper', 'Whisper'], ['sensevoice', 'SenseVoice']];
    const ASR_TOOLS = [['ffmpeg', 'ffmpeg'], ['ytdlp', 'yt-dlp'], ['whisper', 'whisper-cli'], ['sherpa', 'sherpa-onnx']];
    const FRAME_MODES = [['auto', '自动'], ['ocr', '仅画面文字'], ['vision', '画面理解']];
    const FRAME_MODE_DESC = {
      auto: '自动（推荐）：先在本机识别画面文字，文字太少时再让视觉模型看画面。',
      ocr: '仅画面文字（OCR）：完全在本机运行，抽帧与识别都不会联网。',
      vision: '画面理解（视觉模型）：会抽取画面图片发给当前模型（图片会离开本机）。',
    };
    const STAGE_LABEL = { vision: '画面理解中', ocr: '画面文字识别中' };
    const VISION_MODEL_PLACEHOLDER = 'opencode-go/deepseek-v4.1-flash';
    /** 分镜：host 生成的分镜拼图（GET 读缓存 / POST SSE 生成），格子带秒数可 seek。 */
    const EMPTY_STORYBOARD = { data: null, loading: false, phase: '', percent: null, error: '', code: '' };
    const EMPTY_INSTALL = { id: '', loading: false, phase: '', percent: null, received: 0, total: 0 };
    /** 大纲：host 按「思维导图一级节点 → 章节 → 均匀切分」给出，章节与关键画面共用同一份数据与画面描述缓存。 */
    const EMPTY_OUTLINE = { docId: '', loading: false, loaded: false, error: '', code: '', data: null, genLoading: false, genPhase: '', genPercent: null, genError: '' };
    const OUTLINE_SOURCE_LABEL = { mindmap: '按思维导图切分', chapters: '按视频章节切分', uniform: '按时长均匀切分' };
    const OUTLINE_STAGE_LABEL = { download: '正在准备视频…', scan: '正在抽取画面…', frames: '正在抽取画面…', describe: t('chapters.genProgress'), vision: '正在理解画面…', translate: '正在整理描述…' };
    const STORYBOARD_STAGE_LABEL = { download: '正在下载视频…', scan: '正在扫描镜头…', frames: '正在抽取画面…' };

    /** 原文双语对照：host 按视频缓存翻译结果（GET 读缓存 / POST SSE 生成）。 */
    const EMPTY_TRANSLATION = { lang: '', loading: false, phase: '', percent: null, error: '', code: '', data: null, cached: false, createdAt: 0 };
    const TRANSLATE_LANGS = [['zh', '中文（zh）'], ['en', 'English（en）']];
    const TRANSLATE_STAGE_LABEL = { translate: t('transcript.translating') };

    /* ------------------------------------------------------------------ 常量 */

    const PLATFORM_META = {
      youtube: { label: 'YouTube', short: 'YouTube', color: '#FF0033' },
      bilibili: { label: '哔哩哔哩', short: 'B 站', color: '#FB7299' },
    };
    const SOURCE_LABEL = {
      'bilibili-ai-subtitle': 'B 站 AI 字幕', 'bilibili-subtitle': 'B 站字幕',
      'youtube-caption': 'YouTube 官方字幕', 'youtube-asr': 'YouTube 自动字幕', none: '无字幕',
      'local-whisper': '本地 Whisper', 'local-sensevoice': '本地 SenseVoice',
      'frame-ocr': '画面文字（OCR）',
      'frame-vision': '画面理解',
      'audio+vision': '语音 + 画面',
      'audio+ocr': '语音 + 画面文字',
      imported: '手动导入字幕',
    };
    const LANG_LABEL = {
      zh: '中文', 'zh-cn': '中文', 'zh-hans': '中文', 'zh-tw': '繁體中文', 'zh-hant': '繁體中文',
      en: 'English', 'en-us': 'English', 'en-gb': 'English', ja: '日本語', ko: '한국어',
    };
    const TABS = ['summary', 'chapters', 'transcript', 'storyboard', 'mindmap'];
    /** 首页示例链接：点一下直接解析。 */
    const ASK_EXAMPLES = ['这个视频最核心的论点是什么？', '作者的观点有哪些可疑之处？', '用 5 句话讲给完全不懂的人听'];

    function platformMeta(platform) {
      return PLATFORM_META[platform] ?? {
        label: platform ? String(platform) : '未知平台',
        short: platform ? String(platform) : '?',
        color: 'var(--dsw-alias-label-secondary)',
      };
    }
    function guessPlatform(rawUrl) {
      const value = String(rawUrl ?? '');
      if (/bilibili\.com|b23\.tv|bili2233|BV[0-9A-Za-z]{10}/i.test(value)) return 'bilibili';
      if (/youtube\.com|youtu\.be/i.test(value)) return 'youtube';
      return '';
    }

    /* -------------------------------------------------------------- HTTP/SSE */

    function makeError(message, code) {
      const error = new Error(String(message ?? '未知错误'));
      error.code = code || '';
      return error;
    }

    /** 统一解析 `{ ok: true, value }` / `{ ok: false, code, error }`。 */
    function request(path, { params, method = 'GET', body, signal } = {}) {
      const url = new URL(path, API_BASE);
      for (const [key, value] of Object.entries(params ?? {})) {
        if (value === undefined || value === null || String(value).length === 0) continue;
        url.searchParams.set(key, String(value));
      }
      const init = { method, headers: { accept: 'application/json' }, signal };
      if (body !== undefined) {
        init.headers['content-type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      return fetch(url.toString(), init).then(async (response) => {
        let payload = null;
        try { payload = await response.json(); }
        catch { throw makeError(`插件主机返回了非 JSON 内容（HTTP ${response?.status ?? '???'}）`, 'internal'); }
        if (!payload || payload.ok !== true) {
          throw makeError(payload?.error || `请求失败（HTTP ${response?.status ?? '???'}）`, payload?.code || 'internal');
        }
        return payload.value;
      }, (error) => {
        if (error && error.name === 'AbortError') return Promise.reject(error);
        return Promise.reject(makeError(`插件主机不可达：${error?.message ?? error}`, 'internal'));
      });
    }
    const call = (path, params, options) => request(path, { ...options, params });
    const post = (path, body, options) => request(path, { ...options, method: 'POST', body: body ?? {} });

    /**
     * 读 /analyze 的 SSE：fetch + body.getReader() + TextDecoder，按 `\n\n` 切帧，
     * 每帧去 `data: ` 前缀后 JSON.parse。onEvent 返回 'stop' 表示拿到终态帧、提前收流。
     */
    async function streamSSE(path, body, { signal, onEvent } = {}) {
      const url = new URL(path, API_BASE).toString();
      let response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify(body ?? {}),
          signal,
        });
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        throw makeError(`插件主机不可达：${error?.message ?? error}`, 'internal');
      }
      if (!response || response.ok !== true) {
        let message = `HTTP ${response?.status ?? '???'}`;
        try {
          const text = String(await response.text());
          try {
            const parsed = JSON.parse(text);
            message = String(parsed?.error ?? parsed?.message ?? message);
          } catch { if (text) message = text.slice(0, 200); }
        } catch { /* 读不到 body 就用状态码 */ }
        throw makeError(message, 'internal');
      }
      const reader = response.body && typeof response.body.getReader === 'function' ? response.body.getReader() : null;
      if (!reader) throw makeError('当前环境不支持流式读取（response.body 不可用）', 'internal');
      const decoder = new TextDecoder();
      let buffer = '';
      let stopped = false;
      const handleFrame = (frame) => {
        if (!frame) return;
        const data = [];
        for (const line of frame.split('\n')) if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        if (!data.length) return;
        let event = null;
        try { event = JSON.parse(data.join('\n')); } catch { return; } // 半个 JSON / 心跳：忽略
        if (event && typeof onEvent === 'function' && onEvent(event) === 'stop') stopped = true;
      };
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r/g, '');
          for (let index = buffer.indexOf('\n\n'); index >= 0; index = buffer.indexOf('\n\n')) {
            handleFrame(buffer.slice(0, index));
            buffer = buffer.slice(index + 2);
            if (stopped) break;
          }
          if (stopped) break;
        }
        if (!stopped) {
          buffer += decoder.decode();
          if (buffer.trim()) handleFrame(buffer.trim());
        }
      } finally {
        if (stopped) { try { await reader.cancel(); } catch { /* ignore */ } }
        try { reader.releaseLock?.(); } catch { /* ignore */ }
      }
    }

    /* --------------------------------------------------------- 文本 / 格式化 */

    const pad2 = (value) => String(value).padStart(2, '0');

    /** 秒 → m:ss / h:mm:ss。 */
    function fmtTime(value) {
      const total = Math.max(0, Math.floor(Number(value) || 0));
      const hours = Math.floor(total / 3600);
      const tail = `${Math.floor(total / 60) % 60}:${pad2(total % 60)}`;
      return hours > 0 ? `${hours}:${pad2(Math.floor(total / 60) % 60)}:${pad2(total % 60)}` : tail;
    }
    /** `[03:12]` / `[1:03:12]` 里的时钟 → 秒数；解析失败返回 null。 */
    /** 分镜格子的时间戳（与字幕时间一致：mm:ss，超过 1 小时带小时）。 */
    function formatClock(seconds) {
      return fmtTime(seconds);
    }

    function clockToSeconds(label) {
      const text = String(label ?? '').trim().replace(/^\[/, '').replace(/\]$/, '');
      const match = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(text);
      if (!match) return null;
      const first = Number(match[1]);
      const second = Number(match[2]);
      const third = match[3] === undefined ? null : Number(match[3]);
      return third === null ? first * 60 + second : first * 3600 + second * 60 + third;
    }

    /* ---------- 播放时间小 store：只让订阅它的组件重渲染，不再每秒重渲整棵面板 ---------- */
    const playbackTime = { seconds: null, listeners: new Set() };
    function setPlaybackTime(seconds) {
      const next = Number.isFinite(Number(seconds)) && Number(seconds) >= 0 ? Number(seconds) : null;
      if (playbackTime.seconds === next) return;
      playbackTime.seconds = next;
      for (const listener of Array.from(playbackTime.listeners)) {
        try { listener(next); } catch { /* ignore */ }
      }
    }
    function usePlaybackSeconds() {
      const [value, setValue] = useState(playbackTime.seconds);
      useEffect(() => {
        playbackTime.listeners.add(setValue);
        return () => { playbackTime.listeners.delete(setValue); };
      }, []);
      return value;
    }
    /** 过万显示 x.x万、过亿显示 x.x亿。 */
    function fmtCount(value) {
      const number = Number(value);
      if (!Number.isFinite(number) || number <= 0) return '';
      const trim = (v) => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '');
      if (number >= 1e8) return `${trim(number / 1e8)}亿`;
      if (number >= 1e4) return `${trim(number / 1e4)}万`;
      return String(Math.round(number));
    }
    function fmtDate(value) {
      if (!value) return '';
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? '' : `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
    }
    function fmtWhen(timestamp) {
      if (!timestamp) return '';
      const date = new Date(timestamp);
      if (Number.isNaN(date.getTime())) return '';
      const now = new Date();
      const clock = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
      if (date.toDateString() === now.toDateString()) return `今天 ${clock}`;
      if (date.toDateString() === new Date(now.getTime() - 864e5).toDateString()) return `昨天 ${clock}`;
      return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${clock}`;
    }
    function langLabel(lang) {
      const key = String(lang ?? '').trim();
      return key ? LANG_LABEL[key] || LANG_LABEL[key.toLowerCase()] || key : '';
    }
    const shortUrl = (rawUrl) => String(rawUrl ?? '').replace(/^https?:\/\//, '').slice(0, 46);
    const hasTranscript = (doc) => Boolean(doc && doc.transcript && doc.transcript.available);
    function transcriptSegments(doc) {
      const list = doc && doc.transcript && Array.isArray(doc.transcript.segments) ? doc.transcript.segments : [];
      return list.filter((segment) => segment && typeof segment.text === 'string' && segment.text.trim());
    }

    /* --------------------------------------------------- 播放器地址 / 相对时间 */

    /** 平台视频 id：YouTube 是 11 位 id，B 站是 BV 号；doc.id 缺失时从 docId / url 兜底。 */
    function videoId(doc) {
      if (!doc) return '';
      const raw = String(doc.id || (String(doc.docId || '').split(':').slice(1).join(':') || '')).trim();
      if (raw) return raw;
      try {
        const parsed = new URL(String(doc.url || ''), 'https://example.com/');
        if (doc.platform === 'youtube') return String(parsed.searchParams.get('v') || '').trim();
      } catch { /* 非 URL：放弃 */ }
      return '';
    }

    /** 多 P：从 doc.url 的 p 参数取当前分 P，缺省 1。 */
    function playerPage(doc) {
      try {
        const page = Number(new URL(String((doc && doc.url) || ''), 'https://example.com/').searchParams.get('p') || 1);
        return Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
      } catch { return 1; }
    }

    /** 独立 loopback 播放器外壳基址（GET /status 的 playerBase）；空串表示还没拿到。 */
    let playerShellBase = '';

    /** 规范化 Host 起源：只接受 http(s)，去掉尾部斜杠。 */
    function normalizeHostBase(value) {
      const raw = String(value || '').trim().replace(/\/+$/, '');
      return /^https?:\/\//i.test(raw) ? raw : '';
    }

    /** 传输层注入的 Host HTTP 起源（桌面客户端跑在 dsh-app:// 下时靠它找到 http 外壳）。 */
    function playerTransportBase() {
      const scopes = [];
      try { if (typeof globalThis !== 'undefined' && globalThis) scopes.push(globalThis); } catch { /* ignore */ }
      try { if (typeof window !== 'undefined' && window && window !== globalThis) scopes.push(window); } catch { /* ignore */ }
      for (const scope of scopes) {
        try {
          const transport = scope.__DSH_TRANSPORT__;
          const candidate = transport && (transport.streamBaseUrl || transport.streamBaseURL);
          const base = normalizeHostBase(candidate);
          if (base) return base;
        } catch { /* 继续找下一个 scope */ }
      }
      return '';
    }

    /** 面板自身就是 http(s) 起源时可用的同源基址。 */
    function playerOriginBase() {
      try {
        const origin = window.location && window.location.origin;
        return normalizeHostBase(origin);
      } catch { return ''; }
    }

    /** 播放器外壳基址：优先传输层，其次面板起源（同源时用相对路径）。 */
    function playerHostBase() {
      return playerTransportBase() || playerOriginBase();
    }

    /**
     * iframe 地址：不再直接嵌平台播放器（dsh-app:// 下 YouTube 会拒播），
     * 改为 Host 的 /player 外壳（http 起源），由外壳再嵌内层播放器。
     * 拿不到任何 http 基址时返回 null，由播放器区显示占位提示。
     */
    function playerSrc(doc, startAt) {
      const id = videoId(doc);
      if (!id || !doc) return null;
      const platform = doc.platform === 'youtube' ? 'youtube' : 'bilibili';
      const start = Math.max(0, Math.floor(Number(startAt) || 0));
      const query = `platform=${platform}&id=${encodeURIComponent(id)}&page=${playerPage(doc)}&start=${start}`;
      // 桌面端（dsh-app://）：host 的 /dsh-video/api/player 对跨站 iframe 请求返回 403，
      // 用插件自起的 loopback 外壳服务（无认证、只出播放器页）。
      if (playerShellBase) return `${playerShellBase}/player?${query}`;
      const path = `/dsh-video/api/player?${query}`;
      const transport = playerTransportBase();
      if (transport) return `${transport}${path}`;
      // 面板本身是 http(s)：走同源相对路径，Host 会把 /dsh-video/api/* 代理到插件。
      if (playerOriginBase()) return path;
      return null;
    }

    /**
     * 章节缩略图地址：Host 按 docId + 秒数截图（320×180 等比，w=160 返回 64×36 档）。
     * 只有解析缓存里存在的 docId 才有图，未命中直接 404；客户端按需懒加载，绝不一次请求全部。
     */
    function chapterThumbSrc(doc, start, width) {
      if (!doc) return null;
      const seconds = Math.max(0, Math.floor(Number(start) || 0));
      const size = Number(width) === 320 ? 320 : 160;
      const path = `thumb?docId=${encodeURIComponent(String(doc.docId || ''))}&seconds=${seconds}&w=${size}`;
      return apiAssetUrl(path);
    }

    /** 大纲接口错误：code → 用户能看懂的中文。 */
    function friendlyOutlineError(error) {
      const code = String((error && error.code) || ''), message = String((error && error.message) || error || '');
      if (code === 'not-found' || /not-found|not found|没有|找不到/i.test(message)) return '还没有这个视频的大纲：先重新解析一次视频，再来看章节和关键画面。';
      if (code === 'no-transcript') return '这个视频还没有字幕：先在「原文」里开启本地转写，生成字幕后就能切分大纲。';
      if (code === 'no-route' || code === 'llm-failed') return `生成画面描述失败：${message || '当前模型不可用'}，可以稍后重试。`;
      const localized = codeText(error);
      if (localized) return localized;
      return `大纲加载失败：${message || '未知错误'}`;
    }

    function readPlayerCollapsed() {
      try { return window.localStorage.getItem(PLAYER_KEY) === '1'; }
      catch { return false; }
    }

    /** 元信息行是否折叠（localStorage 记忆，默认展开）。 */
    function readMetaCollapsed() {
      try { return window.localStorage.getItem(META_KEY) === '1'; }
      catch { return false; }
    }

    function writeMetaCollapsed(collapsed) {
      try { window.localStorage.setItem(META_KEY, collapsed ? '1' : '0'); }
      catch { /* 忽略隐私模式等异常 */ }
    }
    function writePlayerCollapsed(collapsed) {
      try { window.localStorage.setItem(PLAYER_KEY, collapsed ? '1' : '0'); }
      catch { /* 隐私模式 / 配额满：只影响记住折叠状态 */ }
    }

    /** 相对时间：刚刚 / N 分钟前 / N 小时前 / 昨天 / M月D日。 */
    function fmtRelative(timestamp) {
      if (!timestamp) return '';
      const date = new Date(timestamp);
      if (Number.isNaN(date.getTime())) return '';
      const diff = Date.now() - date.getTime();
      if (diff < 60e3) return '刚刚';
      if (diff < 3600e3) return `${Math.max(1, Math.floor(diff / 60e3))} 分钟前`;
      if (diff < 86400e3) return `${Math.floor(diff / 3600e3)} 小时前`;
      const yesterday = new Date(Date.now() - 864e5);
      if (date.toDateString() === yesterday.toDateString()) return '昨天';
      return `${date.getMonth() + 1}月${date.getDate()}日`;
    }

    /** RAG 引用：容错清洗 host 返回的 citations（可能缺字段，也可能是旧数据）。 */
    function sanitizeCitations(input) {
      if (!Array.isArray(input)) return [];
      return input.map((item) => {
        if (!item || typeof item !== 'object') return null;
        const start = Number(item.start);
        if (!Number.isFinite(start) || start < 0) return null;
        const end = Number(item.end);
        const score = Number(item.score);
        return {
          start,
          end: Number.isFinite(end) && end >= start ? end : start,
          preview: typeof item.preview === 'string' ? item.preview : '',
          score: Number.isFinite(score) ? score : undefined,
        };
      }).filter(Boolean);
    }

    /** 引用 chip 的文字：mm:ss–mm:ss（分钟补零；超过 1 小时自动 h:mm:ss）。 */
    function citationLabel(citation) {
      const start = Number(citation && citation.start);
      const endRaw = Number(citation && citation.end);
      if (!Number.isFinite(start) || start < 0) return '';
      const end = Number.isFinite(endRaw) && endRaw >= start ? endRaw : start;
      const pad2 = (value) => String(Math.max(0, Math.floor(value))).padStart(2, '0');
      const stamp = (seconds) => {
        const total = Math.max(0, Math.floor(seconds));
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const sec = total % 60;
        return h > 0 ? `${h}:${pad2(m)}:${pad2(sec)}` : `${pad2(m)}:${pad2(sec)}`;
      };
      return `${stamp(start)}–${stamp(end)}`;
    }

    /**
     * 读取 /resolve 返回的 doc.analysis（host 0.4.0 的分析缓存）。
     * 字段可能缺失 / 为 null / 来自旧版本，这里统一容错成面板用的形状；
     * 没有任何可回填内容时返回 null。
     */
    function readCachedAnalysis(doc) {
      const raw = doc && doc.analysis;
      if (!raw || typeof raw !== 'object') return null;
      // host 的时间字段可能是 ISO 字符串，也可能是毫秒时间戳（实测 host 0.4.0 用数字），两种都接受。
      const stamp = (value) => {
        if (typeof value === 'string' && value) return value;
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        return '';
      };
      const cache = {
        savedAt: stamp(raw.savedAt),
        summary: null, chapters: null, mindmap: null, chat: [],
      };
      const summary = raw.summary;
      if (summary && typeof summary === 'object' && typeof summary.text === 'string' && summary.text.trim()) {
        cache.summary = {
          text: summary.text,
          suggestions: Array.isArray(summary.suggestions)
            ? summary.suggestions.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 3)
            : [],
          generatedAt: stamp(summary.generatedAt),
        };
      }
      const chapters = raw.chapters;
      if (chapters && typeof chapters === 'object' && Array.isArray(chapters.items)) {
        const items = chapters.items.filter((item) => item && typeof item === 'object').map((item) => {
          const start = Number(item.start);
          return {
            start: Number.isFinite(start) && start >= 0 ? start : null,
            title: String(item.title || t('chapters.untitled')),
            gist: String(item.gist || ''),
          };
        });
        if (items.length) {
          cache.chapters = {
            items,
            source: typeof chapters.source === 'string' ? chapters.source : 'cache',
            generatedAt: stamp(chapters.generatedAt),
          };
        }
      }
      const mindmap = raw.mindmap;
      if (mindmap && typeof mindmap === 'object') {
        const tree = mindmap.mindmap && typeof mindmap.mindmap === 'object' ? mindmap.mindmap : null;
        if (tree && Array.isArray(tree.children)) {
          cache.mindmap = {
            data: tree,
            generatedAt: stamp(mindmap.generatedAt),
          };
        }
      }
      const chat = Array.isArray(raw.chat) ? raw.chat : [];
      cache.chat = chat.filter((message) => message && typeof message === 'object'
        && (message.role === 'user' || message.role === 'assistant')
        && typeof message.text === 'string').map((message) => ({
        role: message.role === 'user' ? 'user' : 'assistant',
        text: message.text,
        citations: message.role === 'assistant' ? sanitizeCitations(message.citations) : [],
        at: stamp(message.at),
      }));
      return cache;
    }


    /* ---- 本机组件的可配置路径与模型下载（task-28） ---- */

    const SETUP_KEY = 'dsh-video.setupDismissed';
    function readSetupDismissed() {
      try { return localStorage.getItem(SETUP_KEY) === '1'; } catch { return false; }
    }
    function writeSetupDismissed() {
      try { localStorage.setItem(SETUP_KEY, '1'); } catch { /* ignore */ }
    }

    const ASR_BINARIES = [
      ['ffmpeg', 'asr.comp.ffmpeg', 'ffmpegPath'],
      ['ytdlp', 'asr.comp.ytdlp', 'ytdlpPath'],
      ['whisper', 'asr.comp.whisper', 'whisperBinaryPath'],
      ['sherpa', 'asr.comp.sherpa', 'sherpaBinaryPath'],
    ];

    function fmtBytes(bytes) {
      const size = Number(bytes);
      if (!Number.isFinite(size) || size <= 0) return '';
      const units = ['B', 'KB', 'MB', 'GB', 'TB'];
      let value = size;
      let index = 0;
      while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1; }
      const text = value >= 10 || index === 0 ? String(Math.round(value)) : String(Math.round(value * 10) / 10);
      return `${text} ${units[index]}`;
    }

    function friendlyInstallError(error) {
      const localized = codeText(error);
      if (localized) return localized;
      const message = String((error && error.message) || '').trim();
      return t('asr.installFailed', { message: message || t('common.unknown') });
    }

    function friendlyModelError(error) {
      const code = String(error?.code || '');
      const message = String(error?.message || '').trim();
      if (code === 'aborted') return t('error.model-cancelled');
      if (code === 'model-unavailable' || code === 'download-failed' || code === 'http-error' || code === 'network-error') {
        return t('error.model-download', { message: message || code });
      }
      return t('error.model-download', { message: message || code || t('common.unknown', { fallback: 'unknown' }) });
    }

    function friendlyResolveError(error, rawUrl) {
      const localized = codeText(error);
      if (localized) return localized;
      const code = String(error?.code ?? '');
      const platform = guessPlatform(rawUrl);
      const who = platform === 'bilibili' ? 'B 站' : platform === 'youtube' ? 'YouTube' : '平台';
      const message = String(error?.message ?? error ?? '未知错误');
      if (code === 'bad-url') return '没认出这个链接：请粘贴 YouTube 或哔哩哔哩的视频链接（支持 BV 号、分享短链）。';
      if (code === 'not-found') {
        return platform === 'bilibili'
          ? 'B 站里没找到这个视频：可能已删除或设为私密；也可能是没登录导致接口不返回，去「设置」填 Cookie 再试。'
          : `${who}里没找到这个视频：可能已删除、设为私密或地区受限。`;
      }
      if (code === 'unsupported') return `这个视频暂不支持解析：${message}`;
      if (code === 'fetch-failed') {
        const limited = /-352|-412|-401|-403|风控|限流/.test(message);
        const hint = limited
          ? (platform === 'bilibili' ? '，稍后重试或去「设置」里填 Cookie' : '，稍后重试')
          : '，平台接口暂时不可用，稍后重试';
        return `${who}解析失败：${message}${hint}。`;
      }
      return `解析失败：${message}`;
    }
    function friendlyStreamError(error, kind) {
      const localized = codeText(error);
      if (localized) return localized;
      const message = String(error?.message ?? error ?? '未知错误');
      if (/401|403|unauthorized|权限/i.test(message)) return `${kind}生成失败：模型或接口没有权限，检查 DSH 的模型配置（${message}）`;
      if (/超时|timeout/i.test(message)) return `${kind}生成失败：请求超时，稍后重试（${message}）`;
      return `${kind}生成失败：${message}`;
    }

    /** /transcribe 的错误码 → 用户能执行的中文提示（host 自带安装提示时原样透出）。 */
    function friendlyAsrError(error) {
      const localized = codeText(error);
      if (localized) return localized;
      const code = String(error?.code ?? '');
      const message = String(error?.message ?? error ?? '未知错误');
      if (code === 'asr-needs-ytdlp' || /yt-dlp[^\n]*(缺|没有|not found|ENOENT)/i.test(message)) {
        return '本地转写失败：缺少 yt-dlp（下载视频音轨要用），在终端执行 `brew install yt-dlp`，然后去设置点「刷新状态」再试。';
      }
      if (code === 'needs-cookies') return '这个视频要求 YouTube 登录验证：去「设置 → YouTube 登录」粘贴 Cookie 或填 cookies.txt 路径；如果还是不行，在「原文」页手动粘贴字幕稿。';
      if (code === 'youtube-no-formats') return 'YouTube 没有给这个视频可下载的音视频（只返回了 storyboard，通常是反机器人限制）：可以配置 YouTube 登录 Cookie 后重试，或在「原文」页手动粘贴字幕稿。';
      if (code === 'video-unavailable') return '这个视频当前不可用（可能被删除、私享或地区限制）。';
      if (code === 'asr-no-tools' || /ffmpeg[^\n]*(缺|没有|not found|ENOENT)/i.test(message)) {
        return '本地转写失败：缺少 ffmpeg，在终端执行 `brew install ffmpeg`，然后去设置点「刷新状态」再试。';
      }
      if (code === 'asr-disabled') return '本地转写已关闭：去「设置 → 本地语音转写」打开开关后再试。';
      if (code === 'asr-empty') return '没有识别出可用语音，画面里也没有可用的文字：这个视频可能是纯音乐或纯画面。';
      if (code === 'ocr-unavailable') return `画面文字识别不可用：${message}`;
      if (code === 'ocr-needs-ytdlp') return '画面文字识别需要 yt-dlp 下载视频：在终端执行 `brew install yt-dlp`，然后去设置点「刷新状态」再试。';
      if (code === 'ocr-no-ffmpeg') return '画面文字识别需要 ffmpeg 抽帧：在终端执行 `brew install ffmpeg`，然后去设置点「刷新状态」再试。';
      if (code === 'ocr-frames-failed') return `抽帧失败：${message}`;
      if (code === 'ocr-failed') return `画面文字识别失败：${message}`;
      if (code === 'vision-unavailable') return '画面理解不可用：当前没有可用的视觉模型或附件服务，可以改用「仅画面文字」。';
      if (code === 'vision-no-model') return '没有可用的视觉模型：请在设置里指定一个支持图片输入的模型。';
      if (code === 'vision-failed') return `画面理解失败：${message}，可以重试或改用「仅画面文字」。`;
      if (code === 'ocr-download-failed') return `下载视频失败（抽帧要用）：${message}`;
      if (code === 'asr-convert-failed') return `音频转换失败：检查 ffmpeg 是否可用（${message}）。`;
      if (code === 'aborted') return '已取消本地转写。';
      if (code === 'asr-unavailable') return `本机转写组件还没就绪：${message}（装好后点设置里的「刷新状态」）`;
      return `本地转写失败：${message}`;
    }

    /** /transcribe 的 progress.stage → 用户能看懂的中文阶段名（未知阶段原样显示）。 */
    function stageText(stage) {
      const key = String(stage ?? '').trim();
      if (!key) return '';
      if (key === 'vision') return t('asr.stageVision');
      if (key === 'ocr') return t('asr.stageOcr');
      return STAGE_LABEL[key] || key;
    }

    /* --------------------------------------------------------------- 剪贴板 */

    async function copyText(value) {
      const text = String(value ?? '');
      if (!text) return false;
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch { /* 落到 execCommand 兜底 */ }
      try {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.top = '-1000px';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
        document.body.removeChild(area);
        return Boolean(ok);
      } catch { return false; }
    }

    /** 去掉文件名里不允许的字符（各平台/Windows 一致），避免下载失败。 */
    function sanitizeFileName(value) {
      const text = String(value ?? '')
        .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return text || 'video-note';
    }

    /** 生成可导出/保存的 Markdown 笔记：标题、来源信息、总结正文、章节列表。 */
    function buildNoteMarkdown(doc, parts) {
      const source = doc || {};
      const rawSummary = parts && parts.summary !== undefined ? parts.summary : '';
      const summaryText = String(
        typeof rawSummary === 'string' ? rawSummary : (rawSummary && rawSummary.text) || '',
      ).trim();
      const rawChapters = parts ? parts.chapters : [];
      const chapters = Array.isArray(rawChapters)
        ? rawChapters
        : (rawChapters && Array.isArray(rawChapters.items) ? rawChapters.items : []);
      const title = String(source.title || source.docId || '视频笔记').trim();
      const platform = source.platform || guessPlatform(source.url);
      const meta = [];
      if (platform) meta.push(platformMeta(platform).label);
      if (source.author) meta.push(String(source.author));
      const duration = Number(source.duration);
      if (Number.isFinite(duration) && duration > 0) meta.push(fmtTime(duration));
      if (source.url) meta.push(String(source.url));
      const lines = [`# ${title}`, ''];
      if (meta.length) lines.push(`> ${meta.join(' · ')}`, '');
      if (summaryText) lines.push(summaryText, '');
      const chapterRows = chapters.map((item) => {
        const start = Number(item && item.start);
        if (!item || !Number.isFinite(start)) return null;
        const chapterTitle = String(item.title || '').trim();
        return `- [${fmtTime(start)}]${chapterTitle ? ` ${chapterTitle}` : ''}`;
      }).filter(Boolean);
      if (chapterRows.length) lines.push('## 章节', ...chapterRows, '');
      return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim()}\n`;
    }

    /* ------------------------------------------------------- markdown-lite 渲染 */

    const INLINE_PATTERN = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[\d{1,2}:\d{2}(?::\d{2})?\])/g;

    function renderInline(text, prefix, onSeek) {
      return String(text ?? '').split(INLINE_PATTERN).map((part, index) => {
        if (!part) return null;
        const key = `${prefix}-${index}`;
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          // 递归一层：`**[12:34]**` 里的时间戳仍要变成徽标
          return h('strong', { key }, renderInline(part.slice(2, -2), `${key}-b`, onSeek));
        }
        if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
          return h('code', { key, className: 'dvv-code' }, part.slice(1, -1));
        }
        if (/^\[\d{1,2}:\d{2}(?::\d{2})?\]$/.test(part)) {
          const label = part.slice(1, -1);
          if (typeof onSeek !== 'function') return h('span', { key, className: 'dvv-ts' }, label);
          const seconds = clockToSeconds(label);
          if (seconds === null) return h('span', { key, className: 'dvv-ts' }, label);
          return h('button', {
            key, type: 'button', className: 'dvv-ts dvv-ts-btn',
            title: `跳转到 ${label} 播放`,
            onClick: () => onSeek(seconds),
          }, label);
        }
        return part;
      }).filter((node) => node !== null);
    }

    /** 极简 markdown → React 节点：##/### 标题、- / * 与 1. 列表、**粗体**、`行内代码`、[mm:ss]、段落。 */
    function renderMarkdown(text, onSeek) {
      const blocks = [];
      let paragraph = [];
      let list = null;
      let counter = 0;
      const flushParagraph = () => {
        if (!paragraph.length) return;
        const prefix = `p${counter++}`;
        blocks.push(h('p', { key: prefix, className: 'dvv-md-p' }, renderInline(paragraph.join('\n'), prefix, onSeek)));
        paragraph = [];
      };
      const flushList = () => {
        if (!list) return;
        const prefix = `l${counter++}`;
        blocks.push(h(list.ordered ? 'ol' : 'ul', { key: prefix, className: 'dvv-md-list' },
          list.items.map((item, index) => h('li', { key: `${prefix}-${index}` }, renderInline(item, `${prefix}-${index}`, onSeek)))));
        list = null;
      };
      for (const raw of String(text ?? '').replace(/\r/g, '').split('\n')) {
        const line = raw.replace(/\s+$/, '');
        if (!line.trim()) { flushParagraph(); flushList(); continue; }
        const heading = /^(#{1,4})\s+(.*)$/.exec(line);
        if (heading) {
          flushParagraph(); flushList();
          const level = Math.min(heading[1].length, 3);
          blocks.push(h(`h${level + 2}`, { key: `h${counter++}`, className: `dvv-md-h dvv-md-h${level}` }, renderInline(heading[2], `h${counter}`, onSeek)));
          continue;
        }
        const bullet = /^[-*+]\s+(.*)$/.exec(line);
        const ordered = /^(\d{1,3})[.)]\s+(.*)$/.exec(line);
        if (bullet || ordered) {
          flushParagraph();
          const isOrdered = !bullet;
          if (!list || list.ordered !== isOrdered) { flushList(); list = { ordered: isOrdered, items: [] }; }
          list.items.push(bullet ? bullet[1] : ordered[2]);
          continue;
        }
        if (list) flushList();
        paragraph.push(line);
      }
      flushParagraph();
      flushList();
      return blocks;
    }

    /* ------------------------------------------------------------------ 图标 */

    /** 16x16 原创图标：播放三角 + 三颗星芒，active 时用品牌色。 */
    function VideoIcon({ size = 16, active = false }) {
      const stroke = active ? 'var(--dsw-alias-brand-primary, currentColor)' : 'currentColor';
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' }, [
        h('path', { key: 'p', d: 'M2.9 4.1 9.6 8 2.9 11.9Z', stroke, strokeWidth: 1.3, strokeLinejoin: 'round', strokeLinecap: 'round' }),
        h('path', { key: 'r1', d: 'M12.4 1.9v2.8', stroke, strokeWidth: 1.3, strokeLinecap: 'round' }),
        h('path', { key: 'r2', d: 'M11 3.3h2.8', stroke, strokeWidth: 1.3, strokeLinecap: 'round' }),
        h('circle', { key: 's', cx: 12.4, cy: 11.1, r: 0.9, fill: stroke }),
      ]);
    }

    /* ---------------------------------------------------------------- 小组件 */

    function PlatformBadge({ platform, compact = false }) {
      const meta = platformMeta(platform);
      return h('span', {
        className: `dvv-plat${compact ? ' dvv-plat-compact' : ''}`,
        style: { background: meta.color }, title: meta.label,
      }, compact ? meta.short : meta.label);
    }

    function CoverImage({ src, alt }) {
      const [broken, setBroken] = useState(false);
      const url = String(src ?? '');
      if (!url || broken) return h('div', { className: 'dvv-cover dvv-cover-ph', 'aria-hidden': 'true' }, h('span', null, '无封面'));
      return h('div', { className: 'dvv-cover' }, h('img', { src: url, alt: alt ?? '', loading: 'lazy', onError: () => setBroken(true) }));
    }

    function CapabilityRow({ name, ok, text }) {
      return h('div', { className: 'dvv-cap' }, [
        h('span', { key: 'd', className: 'dvv-cap-dot', 'data-ok': ok ? 'true' : 'false' }),
        h('span', { key: 't', className: 'dvv-cap-text' }, [h('strong', { key: 'n' }, `${name}：`), text]),
      ]);
    }

    /* ------------------------------------------------------------ 统一状态组件 */

    /** 统一空态：标题 + 说明 + 可选操作。 */
    function EmptyState({ title, note, action }) {
      return h('div', { className: 'dvv-state dvv-state-empty' }, [
        h('div', { key: 't', className: 'dvv-state-title' }, title || '暂无内容'),
        note ? h('div', { key: 'n', className: 'dvv-state-note' }, note) : null,
        action || null,
      ].filter(Boolean));
    }

    /** 统一骨架屏：若干行 shimmer。 */
    function Skeleton({ rows, note }) {
      const count = Number(rows) > 0 ? Math.floor(Number(rows)) : 6;
      return h('div', { className: 'dvv-state dvv-state-loading', 'aria-busy': 'true' }, [
        h('div', { key: 'skel', className: 'dvv-skel-lines' }, Array.from({ length: count }, (_, index) =>
          h('div', { key: index, className: 'dvv-skel', style: { width: `${92 - (index % 3) * 12}%` } }))),
        note ? h('div', { key: 'n', className: 'dvv-state-note' }, note) : null,
      ].filter(Boolean));
    }

    /** 统一错误态：中文信息 + 重试按钮。 */
    function ErrorState({ text, onRetry, retryLabel }) {
      return h('div', { className: 'dvv-state dvv-state-error' }, [
        h('div', { key: 't', className: 'dvv-state-title' }, '出错了'),
        h('div', { key: 'n', className: 'dvv-state-note' }, String(text || '请求失败，请稍后重试。')),
        onRetry ? h('div', { key: 'a', className: 'dvv-actions' },
          h('button', { type: 'button', className: 'dvv-btn', onClick: onRetry }, retryLabel || t('common.retry'))) : null,
      ].filter(Boolean));
    }

    /* ------------------------------------------------------------------ 空态 */

    /** 首页：Google 式居中的大号解析框 + 最近分析列表。 */
    function HomeHero({ url, busy, statusError, biliReady, onUrl, onSubmit, onGoSettings }) {
      const canSubmit = !busy && String(url ?? '').trim().length > 0;
      const submit = (event) => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (canSubmit) onSubmit();
      };
      return h('div', { className: 'dvv-home' }, [
        statusError ? h('div', { key: 'host', className: 'dvv-error' }, t('home.hostError', { err: statusError })) : null,
        h('div', { key: 'hero', className: 'dvv-home-hero' }, [
          h('div', { key: 'head', className: 'dvv-home-head' }, [
            h('div', { key: 'text', className: 'dvv-home-headtext' }, [
              h('h1', { key: 't', className: 'dvv-home-title' }, t('app.title')),
              h('p', { key: 's', className: 'dvv-home-sub' }, t('app.subtitle')),
            ]),
          ]),
          h('form', { key: 'form', className: 'dvv-home-form', onSubmit: submit }, [
            h('input', {
              key: 'i', className: 'dvv-home-input', type: 'text', value: url,
              placeholder: t('home.placeholder'),
              'aria-label': t('home.videoLink'), spellCheck: false,
              onChange: (event) => onUrl(event.target.value),
              onKeyDown: (event) => { if (event.key === 'Enter') submit(event); },
            }),
            h('button', {
              key: 'go', type: 'submit', className: 'dvv-btn dvv-home-btn', 'data-primary': 'true', disabled: !canSubmit,
            }, busy ? t('home.resolving') : t('home.resolve')),
          ]),
          !biliReady ? h('div', { key: 'cookie', className: 'dvv-home-hint' }, [
            h('span', { key: 't' }, t('home.cookieHint')),
            h('button', { key: 'b', type: 'button', className: 'dvv-btn dvv-btn-mini', onClick: onGoSettings }, t('home.goSettings')),
          ]) : null,
        ]),
      ].filter(Boolean));
    }

    /* ------------------------------------------------------------------ 播放器 */

    function PlayerArea({ doc, collapsed, startAt, frameRef, onToggle, onLoaded }) {
      const meta = platformMeta(doc.platform);
      const src = playerSrc(doc, startAt);
      return h('section', { className: 'dvv-player' }, [
        h('div', { key: 'bar', className: 'dvv-player-bar' }, [
          h('span', { key: 't', className: 'dvv-player-title' }, collapsed ? t('player.collapsed') : t('player.title')),
          h('div', { key: 's', className: 'dvv-spacer' }),
          h('a', {
            key: 'open', className: 'dvv-btn dvv-link-btn', href: doc.url || '#', target: '_blank', rel: 'noreferrer noopener',
          }, t('player.open', { name: meta.short })),
          h('button', { key: 'toggle', type: 'button', className: 'dvv-btn', onClick: onToggle }, collapsed ? t('player.expand') : t('player.collapse')),
        ]),
        collapsed ? null : h('div', { key: 'body', className: 'dvv-player-body' },
          src
            ? h('div', { className: 'dvv-frame-wrap' }, h('iframe', {
                key: `frame-${startAt ?? 0}`,
                ref: frameRef,
                className: 'dvv-frame',
                src,
                title: String(doc.title || t('player.frameTitle')),
                allowFullScreen: true,
                allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen',
                referrerPolicy: 'strict-origin-when-cross-origin',
                loading: 'lazy',
                frameBorder: '0',
                onLoad: onLoaded,
              }))
            : h('div', { className: 'dvv-player-empty' }, [
                h('div', { key: 't', className: 'dvv-player-empty-title' }, t('player.empty')),
                h('div', { key: 'd', className: 'dvv-player-empty-note' }, t('player.emptyNote', { name: meta.short })),
              ])),
      ].filter(Boolean));
    }

    /* -------------------------------------------------------------- 顶部工具栏 */

    /**
     * 顶部紧凑工具栏：返回 + 标题/平台/状态 + 历史/设置。
     * 视频信息压缩成两行（标题一行省略、元信息一行），不再占掉一整块纵向空间。
     */
    function VideoToolbar({ doc, job, historyCount, canGoBack, onBack, onHistory, onSettings, onCancelJob, onRegenerate, onExport }) {
      const [metaCollapsed, setMetaCollapsed] = useState(readMetaCollapsed);
      const [menu, setMenu] = useState('');
      const toggleMeta = () => {
        const next = !metaCollapsed;
        setMetaCollapsed(next);
        writeMetaCollapsed(next);
      };
      const stats = doc ? (doc.stats ?? {}) : {};
      const statBits = [['stat.views', stats.views], ['stat.likes', stats.likes], ['stat.comments', stats.comments]]
        .filter(([, value]) => Number(value) > 0)
        .map(([key, value], index) => h('span', { key: `s-${key}` }, `${index ? '· ' : ''}${t(key)} ${fmtCount(value)}`));
      const closeMenu = () => setMenu('');
      const runAction = (kind) => { closeMenu(); if (kind === 'summary' && onRegenerate) onRegenerate('summary'); if (kind === 'mindmap' && onRegenerate) onRegenerate('mindmap'); if (kind === 'storyboard' && onRegenerate) onRegenerate('storyboard'); };
      const exportAction = (kind) => { closeMenu(); if (onExport) onExport(kind); };
      const menuList = (items) => h('div', { className: 'dvv-menu-pop', role: 'menu' }, items.map(([key, label, action]) =>
        h('button', { key, type: 'button', className: 'dvv-menu-item', role: 'menuitem', onClick: action }, label)));
      return h('header', { className: 'dvv-toolbar', style: { width: '100%', maxWidth: 'none', alignSelf: 'stretch' } }, [
        h('div', { key: 'row', className: 'dvv-toolbar-row' }, [
          h('div', { key: 'left', className: 'dvv-toolbar-left' }, [
            canGoBack ? h('button', {
              key: 'back', type: 'button', className: 'dvv-btn dvv-back',
              title: doc ? t('toolbar.backHome') : t('toolbar.backUp'), 'aria-label': doc ? t('toolbar.backHome') : t('toolbar.backUp'),
              onClick: () => { if (onBack) onBack(); },
            }, t('toolbar.back')) : null,
          doc ? h('div', { key: 'cover', className: 'dvv-toolbar-cover' }, h(CoverImage, { src: doc.cover, alt: doc.title })) : null,
          h('div', { key: 'main', className: 'dvv-toolbar-main' }, doc ? [
            h('a', {
              key: 'title', className: 'dvv-toolbar-title', href: doc.url || '#', target: '_blank',
              rel: 'noreferrer noopener', title: doc.title || '',
            }, doc.title || t('toolbar.noTitle')),
            h('div', { key: 'sub', className: 'dvv-toolbar-sub' }, [
              h(PlatformBadge, { key: 'plat', platform: doc.platform, compact: true }),
              doc.author ? h('span', { key: 'author', className: 'dvv-toolbar-author' }, doc.author) : null,
            ].filter(Boolean)),
          ] : [
            h('div', { key: 't', className: 'dvv-toolbar-title-plain' }, t('app.title')),
          ]),
          ]),
          h('div', { key: 'actions', className: 'dvv-toolbar-actions' }, [
            job && jobActive(job) ? h('div', {
              key: 'job', className: 'dvv-job-chip',
              title: `${jobStageText(job)} · ${jobPercent(job)}%`,
            }, [
              h('span', { key: 't', className: 'dvv-job-chip-text' }, t('job.bg', { pct: jobPercent(job), stage: jobStageText(job) })),
              h('button', {
                key: 'x', type: 'button', className: 'dvv-job-chip-x', title: t('job.cancelBg'), 'aria-label': t('job.cancelBg'),
                onClick: () => { if (onCancelJob) onCancelJob(job); },
              }, '×'),
            ]) : null,
            doc && onRegenerate ? h('div', { key: 'regen', className: 'dvv-menu' }, [
              h('button', {
                key: 'b', type: 'button', className: 'dvv-btn', 'aria-haspopup': 'menu',
                'data-open': menu === 'regen' ? 'true' : undefined,
                onClick: () => setMenu(menu === 'regen' ? '' : 'regen'),
              }, t('toolbar.regenerate')),
              menu === 'regen' ? menuList([
                ['summary', t('toolbar.regenSummary'), () => runAction('summary')],
                ['mindmap', t('toolbar.regenMindmap'), () => runAction('mindmap')],
                ['storyboard', t('toolbar.regenStoryboard'), () => runAction('storyboard')],
              ]) : null,
            ]) : null,
            doc && onExport ? h('div', { key: 'export', className: 'dvv-menu' }, [
              h('button', {
                key: 'b', type: 'button', className: 'dvv-btn', 'aria-haspopup': 'menu',
                'data-open': menu === 'export' ? 'true' : undefined,
                onClick: () => setMenu(menu === 'export' ? '' : 'export'),
              }, t('toolbar.export')),
              menu === 'export' ? menuList([
                ['md-copy', t('toolbar.copyMd'), () => exportAction('markdown')],
                ['md-dl', t('toolbar.downloadMd'), () => exportAction('download')],
                ['full', t('toolbar.copyFull'), () => exportAction('fulltext')],
              ]) : null,
            ]) : null,
            h('button', { key: 'history', type: 'button', className: 'dvv-btn', onClick: onHistory }, historyCount ? t('toolbar.historyN', { n: historyCount }) : t('toolbar.history')),
            h('button', { key: 'settings', type: 'button', className: 'dvv-btn', onClick: onSettings }, t('toolbar.settings')),
          ].filter(Boolean)),
        ]),
        doc ? h('div', { key: 'meta', className: 'dvv-meta', 'data-collapsed': metaCollapsed ? 'true' : 'false' }, [
          metaCollapsed
            ? h('button', { key: 'expand', type: 'button', className: 'dvv-meta-toggle', onClick: toggleMeta }, t('toolbar.expandMeta'))
            : [
                doc.duration ? h('span', { key: 'dur', className: 'dvv-dur' }, t('meta.duration', { t: fmtTime(doc.duration) })) : null,
                doc.publishedAt ? h('span', { key: 'when', className: 'dvv-note' }, fmtDate(doc.publishedAt)) : null,
                statBits.length ? h('span', { key: 'stats', className: 'dvv-toolbar-stats' }, statBits) : null,
                h('button', { key: 'toggle', type: 'button', className: 'dvv-meta-toggle', onClick: toggleMeta }, t('toolbar.collapseMeta')),
              ].filter(Boolean),
        ]) : null,
      ].filter(Boolean));
    }

    /** 进度条：percent 不是有效数字时用不确定进度动画。 */
    function AsrProgress({ percent }) {
      const raw = percent;
      const value = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
      const known = Number.isFinite(value) && value >= 0;
      return h('div', { className: 'dvv-progress', 'data-indeterminate': known ? undefined : 'true' },
        h('div', { className: 'dvv-progress-fill', style: known ? { width: `${Math.min(100, Math.max(0, value))}%` } : undefined }));
    }

    /** 本地转写来源徽标（local-whisper / local-sensevoice）。 */
    function LocalBadge({ source }) {
      const label = SOURCE_LABEL[source];
      return label ? h('span', { className: 'dvv-local-badge' }, label) : null;
    }

    /** 字幕来源行的其余信息：语言 · N 条 · M 字 · 用时。 */
    function transcriptMetaBits(doc) {
      const transcript = doc.transcript ?? {};
      const bits = [];
      const lang = langLabel(transcript.lang);
      if (lang) bits.push(lang);
      const count = transcriptSegments(doc).length;
      if (count) bits.push(`${count} 条`);
      if (transcript.chars) bits.push(`${fmtCount(transcript.chars)} 字`);
      const took = Number(transcript.tookMs);
      if (Number.isFinite(took) && took > 0) bits.push(`用时 ${(took / 1000).toFixed(1)}s`);
      return bits;
    }

    /**
     * 视频头卡下方的字幕行：
     *  - 有字幕：来源 · 语言 · 条数 · 字数（本地转写用徽标）；
     *  - 无字幕：本地转写引导条（自动转写进行中显示阶段/进度/取消，失败可重试）。
     */
    function TranscriptNote({ doc, asr, transcribe, onTranscribe, onCancel, onGoSettings }) {
      const transcript = doc.transcript ?? {};
      const warnings = Array.isArray(doc.warnings) ? doc.warnings.filter(Boolean) : [];
      const available = Boolean(transcript.available);
      const source = String(transcript.source || '');
      const local = source.startsWith('local-');
      if (available) {
        const parts = [
          h('span', { key: 'k', className: 'dvv-note' }, t('common.subtitle')),
          h('span', { key: 's0', className: 'dvv-meta-sep' }, '·'),
        ];
        if (local) parts.push(h(LocalBadge, { key: 'badge', source }));
        else parts.push(h('span', { key: 'src' }, SOURCE_LABEL[source] || source || '未知来源'));
        transcriptMetaBits(doc).forEach((bit, index) => {
          parts.push(h('span', { key: `sep-${index}`, className: 'dvv-meta-sep' }, '·'));
          parts.push(h('span', { key: `bit-${index}` }, bit));
        });
        return h('div', { className: 'dvv-meta-line' }, parts);
      }

      const enabled = Boolean(asr && asr.enabled !== false);
      const ready = Boolean(asr && asr.ready !== false);
      const hints = asr && Array.isArray(asr.hints) ? asr.hints.filter(Boolean) : [];
      const parts = [];
      parts.push(h('div', { key: 'title', className: 'dvv-asr-note-title' }, t('transcribe.title')));
      parts.push(h('div', { key: 'desc', className: 'dvv-note' }, warnings[0]
        ? `${warnings[0]}。可以在这台电脑上本地转写（音频不会上传），或先看简介做分析。`
        : t('transcribe.note')));
      if (transcribe && transcribe.loading) {
        parts.push(h('div', { key: 'phase', className: 'dvv-asr-phase' }, [
          h('span', { key: 's', className: 'dvv-spinner' }),
          transcribe.phase || t('transcribe.phase'),
        ]));
        parts.push(h(AsrProgress, { key: 'bar', percent: transcribe.percent }));
        parts.push(h('div', { key: 'actions', className: 'dvv-actions' },
          h('button', { key: 'cancel', type: 'button', className: 'dvv-btn', onClick: onCancel }, t('common.cancel'))));
      } else {
        if (transcribe && transcribe.error) parts.push(h('div', { key: 'error', className: 'dvv-error' }, transcribe.error));
        const actions = [];
        if (!asr) {
          actions.push(h('button', { key: 'go', type: 'button', className: 'dvv-btn', onClick: onGoSettings }, t('transcribe.settings')));
        } else if (!enabled) {
          parts.push(h('div', { key: 'off', className: 'dvv-note' }, t('transcribe.offNote')));
          actions.push(h('button', { key: 'go', type: 'button', className: 'dvv-btn', onClick: onGoSettings }, t('transcribe.goEnable')));
        } else if (!ready) {
          parts.push(h('div', { key: 'miss', className: 'dvv-note' }, t('transcribe.missing', { hint: hints[0] || 'ffmpeg / whisper / sherpa' })));
          actions.push(h('button', { key: 'go', type: 'button', className: 'dvv-btn', onClick: onGoSettings }, t('transcribe.goCheck')));
        } else {
          actions.push(h('button', {
            key: 'go', type: 'button', className: 'dvv-btn', 'data-primary': 'true',
            onClick: () => onTranscribe(),
          }, transcribe && transcribe.error ? t('transcribe.retry') : (local ? t('transcribe.again') : t('transcribe.start'))));
        }
        if (actions.length) parts.push(h('div', { key: 'actions', className: 'dvv-actions' }, actions));
      }
      return h('div', { className: 'dvv-asr-note' }, parts);
    }

    /* ---------------------------------------------------------- 总结卡片化 */

    /** 把总结 markdown 按 `## 标题` 切成若干段（没有 `##` 时返回空数组，调用方回退整段渲染）。 */
    function parseSummarySections(text) {
      const source = String(text ?? '');
      if (!source.trim()) return [];
      const sections = [];
      let current = null;
      for (const line of source.split('\n')) {
        const match = /^##\s+(.+?)\s*$/.exec(line);
        if (match) {
          if (current) sections.push(current);
          current = { title: match[1].trim(), lines: [] };
        } else if (current) {
          current.lines.push(line);
        } else if (line.trim()) {
          current = { title: '', lines: [line] };
        }
      }
      if (current) sections.push(current);
      const mapped = sections
        .map((section) => ({ title: section.title, body: section.lines.join('\n').trim() }))
        .filter((section) => section.title || section.body);
      // 只有标题命中当前语言的小节名才卡片化；否则退回纯 Markdown（不报错）。
      const titles = summaryTitles();
      const known = [].concat(titles.big, titles.small, titles.folded).map((name) => String(name).toLowerCase());
      const matched = mapped.some((section) => section.title && known.some((name) => section.title.toLowerCase().indexOf(name) >= 0));
      if (matched) return mapped;
      // 没有小节标题的单段总结：整段当主卡，避免卡片化后内容丢失。
      if (mapped.length === 1 && !mapped[0].title) return mapped;
      return [];
    }

    const SUMMARY_SECTIONS = {
      zh: { big: ['一句话总结', '总结', '结论'], small: ['核心观点', '适合谁看', '值得记住的说法'], folded: ['内容脉络', '关键要点'] },
      en: { big: ['One-sentence summary', 'Summary'], small: ['Key points', 'Who should watch', 'Memorable quotes'], folded: ['Outline', 'Key takeaways'] },
    };
    function summaryTitles() { return SUMMARY_SECTIONS[activeUiLang] || SUMMARY_SECTIONS.zh; }

    /** 卡片化总结：一句话大卡 + 三张小卡 + 可折叠详读。没有 `##` 分段时由调用方回退。 */
    function SummaryCards({ text, onSeek }) {
      const sections = parseSummarySections(text);
      const [expanded, setExpanded] = useState({});
      const [showAllSmall, setShowAllSmall] = useState(false);
      if (!sections.length) return null;
      const titles = summaryTitles();
      const matches = (names) => sections.filter((section) => names.some((name) => String(section.title || '').toLowerCase().indexOf(String(name).toLowerCase()) >= 0));
      const bigSection = matches(titles.big)[0] || sections[0];
      const smallSections = matches(titles.small);
      const foldedSections = matches(titles.folded);
      const otherSections = sections.filter((section) => section !== bigSection
        && !smallSections.includes(section) && !foldedSections.includes(section));
      const body = (section) => h('div', { className: 'dvv-md dvv-sum-md' }, renderMarkdown(section.body, onSeek));
      const isOpen = (key, fallback) => (key in expanded ? Boolean(expanded[key]) : Boolean(fallback));
      const toggle = (key, fallback) => setExpanded((current) => ({ ...current, [key]: !isOpen(key, fallback) }));
      const parts = [
        h('div', { key: 'big', className: 'dvv-sum-big' }, [
          bigSection.title ? h('div', { key: 't', className: 'dvv-sum-big-title' }, bigSection.title === '一句话总结' ? '一句话总结' : bigSection.title) : null,
          bigSection.body ? body(bigSection) : null,
        ].filter(Boolean)),
      ];
      if (smallSections.length) {
        parts.push(h('div', { key: 'small', className: 'dvv-sum-cards' }, smallSections.map((section, index) => {
          const lines = section.body.split('\n').filter((line) => line.trim());
          const limited = !showAllSmall && lines.length > 6;
          const shown = limited ? lines.slice(0, 6).join('\n') : section.body;
          return h('div', { key: `s-${index}`, className: 'dvv-sum-card' }, [
            h('div', { key: 't', className: 'dvv-sum-card-title' }, section.title || t('summary.point')),
            h('div', { key: 'b', className: 'dvv-md' }, renderMarkdown(shown, onSeek)),
            limited ? h('button', {
              key: 'more', type: 'button', className: 'dvv-btn dvv-btn-mini',
              onClick: () => setShowAllSmall(true),
            }, t('summary.more')) : null,
          ].filter(Boolean));
        })));
      }
      for (const section of [...foldedSections, ...otherSections]) {
        const key = section.title || '其他';
        const defaultOpen = String(section.title || '').toLowerCase().indexOf(String(titles.folded[0] || '').toLowerCase()) >= 0;
        const open = isOpen(key, defaultOpen);
        parts.push(h('div', { key: `f-${key}`, className: 'dvv-sum-fold', 'data-open': open ? 'true' : 'false' }, [
          h('button', {
            key: 'h', type: 'button', className: 'dvv-sum-fold-head', onClick: () => toggle(key, defaultOpen),
          }, [
            h('span', { key: 't', className: 'dvv-sum-fold-title' }, key),
            h('span', { key: 'x', className: 'dvv-sum-fold-arrow' }, open ? t('common.collapse') : t('common.expand')),
          ]),
          open ? body(section) : null,
        ].filter(Boolean)));
      }
      return h('div', { className: 'dvv-sum' }, parts);
    }

    /* ------------------------------------------------------------------ 总结 */

    function SummaryTab({ doc, summary, job, onRun, onStop, onCopy, onCopyMarkdown, onDownloadMarkdown, onGoSettings, onSeek }) {
      const available = hasTranscript(doc);
      const official = doc && doc.officialSummary && doc.officialSummary.summary ? String(doc.officialSummary.summary) : '';
      const parts = [];
      if (!available) {
        // 无字幕说明已经由页签上方的 TranscriptNote 统一展示（避免同屏两遍同样的提示）；
        // 这里只在有官方摘要时直接展示它。
        if (official) {
          parts.push(h('div', { key: 'official', className: 'dvv-official' }, [
            h('div', { key: 'l', className: 'dvv-label' }, t('summary.official')),
            h('div', { key: 't', className: 'dvv-md' }, renderMarkdown(official, onSeek)),
          ]));
        }
        return h('div', { className: 'dvv-tabpane' }, parts);
      }
      if (summary.cached && summary.cachedAt) {
        parts.push(h('div', { key: 'cached', className: 'dvv-cache-note dvv-note' }, t('common.cached', { when: fmtRelative(summary.cachedAt) })));
      }
      if (summary.error) parts.push(h('div', { key: 'err', className: 'dvv-error' }, summary.error));
      const bgActive = Boolean(job && jobActive(job));
      if (bgActive && !summary.loading && !summary.text && !summary.error) {
        parts.push(h('div', { key: 'bg', className: 'dvv-loading-block dvv-bg-block' }, [
          h('span', { key: 's', className: 'dvv-spinner' }),
          h('span', { key: 't' }, t('summary.bg', { pct: jobPercent(job), stage: jobStageText(job) })),
          h('span', { key: 'n', className: 'dvv-note' }, t('summary.bgNote')),
        ]));
      }
      if (summary.loading && !summary.text) {
        parts.push(h(Skeleton, { key: 'loading', rows: 6, note: summary.phase || t('summary.generating') }));
      }
      if (summary.text) {
        const sections = parseSummarySections(summary.text);
        parts.push(sections.length
          ? h(SummaryCards, { key: 'cards', text: summary.text, onSeek })
          : h('div', { key: 'md', className: 'dvv-md dvv-md-wrap' }, [
              ...renderMarkdown(summary.text, onSeek),
              summary.loading ? h('span', { key: 'caret', className: 'dvv-caret' }) : null,
            ].filter(Boolean)));
        if (summary.loading) parts.push(h('span', { key: 'caret', className: 'dvv-caret' }));
      }
      if (summary.loading && summary.text && summary.phase) parts.push(h('div', { key: 'phase', className: 'dvv-note' }, summary.phase));
      const actions = [];
      if (summary.loading) actions.push(h('button', { key: 'stop', type: 'button', className: 'dvv-btn', onClick: onStop }, t('common.stop')));
      else {
        if (summary.text || summary.error) actions.push(h('button', { key: 'again', type: 'button', className: 'dvv-btn', onClick: onRun }, t('common.regenerate')));
        if (summary.text) actions.push(h('button', { key: 'copy', type: 'button', className: 'dvv-btn', onClick: onCopy }, t('common.copy')));
      }
      const canExport = Boolean(summary.text);
      const exportHint = canExport ? '' : t('summary.exportHint');
      actions.push(h('span', { key: 'spacer', className: 'dvv-actions-spacer' }));
      actions.push(h('button', {
        key: 'md-copy', type: 'button', className: 'dvv-btn', 'data-export': 'copy',
        disabled: !canExport, title: canExport ? t('summary.copyMdTitle') : exportHint,
        onClick: onCopyMarkdown,
      }, t('summary.copyMd')));
      actions.push(h('button', {
        key: 'md-download', type: 'button', className: 'dvv-btn', 'data-export': 'download',
        disabled: !canExport, title: canExport ? t('summary.downloadTitle') : exportHint,
        onClick: onDownloadMarkdown,
      }, t('summary.download')));
      parts.push(h('div', { key: 'actions', className: 'dvv-actions' }, actions));
      if (!summary.loading && !summary.text && !summary.error && !bgActive) {
        parts.push(h('div', { key: 'idle', className: 'dvv-notice' }, [
          h('div', { key: 'n', className: 'dvv-note' }, t('summary.none')),
          h('div', { key: 'a', className: 'dvv-actions' }, h('button', { type: 'button', className: 'dvv-btn', 'data-primary': 'true', onClick: onRun }, t('summary.generate'))),
        ]));
      }
      return h('div', { className: 'dvv-tabpane' }, parts);
    }

    /* ------------------------------------------------------------------ 章节 */

    function ChapterRow({ item, index, current, onSeek, doc }) {
      const rawStart = item.start !== null && item.start !== undefined ? item.start : item.seconds;
      const start = rawStart !== null && rawStart !== undefined && Number.isFinite(Number(rawStart)) ? Number(rawStart) : null;
      const [thumbBroken, setThumbBroken] = useState(false);
      const detail = Array.isArray(item.detail) ? item.detail.filter(Boolean) : [];
      const activate = () => { if (start !== null) onSeek(start); };
      const thumb = start !== null && doc && !thumbBroken
        ? h('span', { key: 'thumb', className: 'dvv-ch-thumb' }, h('img', {
            key: 'i', className: 'dvv-ch-thumb-img', src: chapterThumbSrc(doc, start, 160), alt: '',
            width: 96, height: 54, loading: 'lazy', decoding: 'async', onError: () => setThumbBroken(true),
          }))
        : h('span', { key: 'thumb', className: 'dvv-ch-thumb' });
      return h('div', {
        key: `ch-${index}`, className: 'dvv-ch', 'data-current': current ? 'true' : 'false',
        role: 'button', tabIndex: 0, title: start !== null ? `跳到 ${formatClock(start)} 播放` : '',
        onClick: activate,
        onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } },
      }, [
        thumb,
        h('div', { key: 'main', className: 'dvv-ch-main' }, [
          h('div', { key: 'top', className: 'dvv-ch-top' }, [
            h('span', { key: 'ts', className: 'dvv-ts' }, start !== null ? `[${fmtTime(start)}]` : `P${index + 1}`),
            h('span', { key: 'title', className: 'dvv-ch-title' }, item.title || t('chapters.untitled')),
          ]),
          detail.length ? h('div', { key: 'gist', className: 'dvv-ch-gist' }, detail[0]) : null,
          item.description ? h('div', { key: 'desc', className: 'dvv-ch-desc', title: item.description }, item.description) : null,
        ].filter(Boolean)),
      ]);
    }

    /** 页签栏里的当前播放位置（仅 YouTube 外壳会回报时间；没有时间就不渲染）。 */
    function TimePill() {
      const seconds = usePlaybackSeconds();
      if (seconds === null || seconds === undefined) return null;
      return h('span', { className: 'dvv-time-pill', title: t('player.position') }, fmtTime(seconds));
    }

    function ChaptersTab({ outline, doc, view, onView, onSeek, onRetry, onGenerate, onCancel, hint, titlesBusy, onGenerateTitles, onGoMindmap }) {
      const currentSeconds = usePlaybackSeconds();
      if (!doc) return h('div', { className: 'dvv-tabpane' }, h(EmptyState, { title: t('chapters.noDoc'), note: t('chapters.noDocNote') }));
      if (outline.loading) {
        return h('div', { className: 'dvv-tabpane' }, h(Skeleton, { rows: 4, note: t('chapters.loading') }));
      }
      const data = outline.data && typeof outline.data === 'object' ? outline.data : {};
      const items = Array.isArray(data.items) ? data.items.filter(Boolean) : [];
      const visuals = data.visuals && data.visuals.generatedAt ? data.visuals : null;
      const seconds = Number(currentSeconds);
      let currentIndex = -1;
      if (Number.isFinite(seconds) && seconds > 0) {
        let bestStart = -Infinity;
        items.forEach((item, idx) => {
          const value = Number(item && item.seconds);
          if (Number.isFinite(value) && value <= seconds && value >= bestStart) { bestStart = value; currentIndex = idx; }
        });
      }
      const bar = h('div', { key: 'bar', className: 'dvv-ol-bar' }, [
        h('span', { key: 'src', className: 'dvv-badge' }, OUTLINE_SOURCE_LABEL[data.source] || OUTLINE_SOURCE_LABEL.uniform),
        visuals ? h('span', { key: 'cached', className: 'dvv-mini' }, `已缓存 · ${fmtRelative(visuals.generatedAt)}`) : null,
        h('span', { key: 'view', className: 'dvv-ch-view' }, [
          h('button', { key: 'list', type: 'button', className: 'dvv-btn', 'data-active': view !== 'grid' ? 'true' : 'false', onClick: () => onView('list') }, t('chapters.list')),
          h('button', { key: 'grid', type: 'button', className: 'dvv-btn', 'data-active': view === 'grid' ? 'true' : 'false', onClick: () => onView('grid') }, t('chapters.grid')),
        ]),
        h('span', { key: 'sp', className: 'dvv-spacer' }),
        items.length ? h('span', { key: 'n', className: 'dvv-mini' }, `${items.length} 节`) : null,
        h('button', { key: 'gen', type: 'button', className: 'dvv-btn', disabled: outline.genLoading, onClick: onGenerate },
          outline.genLoading ? t('ask.sending') : visuals ? t('chapters.regenDesc') : t('chapters.genDesc')),
      ].filter(Boolean));
      const parts = [bar];
      const hintText = String(hint || '').trim();
      if (hintText) {
        parts.push(h('div', { key: 'hint', className: 'dvv-outline-hint', role: 'status' }, [
          h('span', { key: 't', className: 'dvv-outline-hint-text' }, hintText),
          h('div', { key: 'a', className: 'dvv-outline-hint-actions' }, [
            h('button', {
              key: 'gen', type: 'button', className: 'dvv-btn', 'data-primary': 'true',
              disabled: Boolean(titlesBusy), onClick: () => { if (typeof onGenerateTitles === 'function') onGenerateTitles(); },
            }, titlesBusy ? t('chapters.titlesBusy') : t('chapters.genTitles')),
            h('button', {
              key: 'mm', type: 'button', className: 'dvv-btn',
              onClick: () => { if (typeof onGoMindmap === 'function') onGoMindmap(); },
            }, t('chapters.goMindmap')),
          ]),
        ]));
      }
      if (outline.genLoading) {
        parts.push(h('div', { key: 'load', className: 'dvv-tr-progress' }, [
          h('span', { key: 'p', className: 'dvv-note' }, outline.genPhase || t('chapters.genProgress')),
          h(AsrProgress, { key: 'g', percent: outline.genPercent }),
          h('button', { key: 'c', type: 'button', className: 'dvv-btn', onClick: onCancel }, t('common.cancel')),
        ]));
      }
      if (outline.genError) parts.push(h('div', { key: 'gerr', className: 'dvv-error' }, outline.genError));
      if (outline.error) parts.push(h(ErrorState, { key: 'err', text: outline.error, onRetry }));
      if (items.length) {
        if (view === 'grid') {
          parts.push(h('div', { key: 'grid', className: 'dvv-kf-grid' }, items.map((item, index) => h(KeyframeCard, { key: `card-${index}`, doc, item, onSeek }))));
        } else {
          parts.push(h('div', { key: 'list', className: 'dvv-chlist' }, items.map((item, index) => h(ChapterRow, {
            key: `ch-${index}`, item, index, current: currentIndex === index, onSeek, doc,
          }))));
        }
      } else if (!outline.loading && !outline.error) {
        parts.push(h(EmptyState, {
          key: 'empty', title: t('chapters.none'),
          note: t('chapters.noneNote'),
        }));
      }
      return h('div', { className: 'dvv-tabpane' }, parts);
    }

    /* ------------------------------------------------------------------ 原文 */

    function TranscriptTab(props) {
      const { doc, query, showAll, onQuery, onShowAll, onCopySegment, onCopyAll, onGoSettings, onSeek, onImport, importing } = props;
      const [importText, setImportText] = useState('');
      const translateOn = Boolean(props.translateOn);
      const translateState = props.translate || EMPTY_TRANSLATION;
      const follow = props.follow !== false;
      const targetLang = props.targetLang || 'zh';
      const currentSeconds = Number(usePlaybackSeconds());
      const rowsRef = useRef({});
      const segments = hasTranscript(doc) ? transcriptSegments(doc) : [];
      const trMap = buildTranslationMap(translateState.data);
      const currentIndex = (() => {
        if (!Number.isFinite(currentSeconds) || !segments.length) return -1;
        for (let index = 0; index < segments.length; index += 1) {
          const start = Number(segments[index].start);
          if (!Number.isFinite(start) || currentSeconds < start) continue;
          const next = segments[index + 1];
          const nextStart = next ? Number(next.start) : Infinity;
          const boundary = Number.isFinite(nextStart) && nextStart > start ? nextStart : Infinity;
          if (currentSeconds < boundary) return index;
        }
        return -1;
      })();
      useEffect(() => {
        if (!follow || currentIndex < 0) return;
        const row = rowsRef.current[currentIndex];
        if (!row) return;
        const rowRect = typeof row.getBoundingClientRect === 'function' ? row.getBoundingClientRect() : null;
        const parent = row.parentElement;
        const box = parent && typeof parent.getBoundingClientRect === 'function' ? parent.getBoundingClientRect() : null;
        const visible = Boolean(rowRect && box && rowRect.top >= box.top && rowRect.bottom <= box.bottom);
        if (!visible && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
      }, [follow, currentIndex]);
      if (!hasTranscript(doc)) {
        const submitImport = () => {
          const text = String(importText ?? '').trim();
          if (!text || typeof onImport !== 'function') return;
          onImport(text);
        };
        // 无字幕说明统一由页签上方的 TranscriptNote 展示，这里只留「手动粘贴字幕」的入口。
        return h('div', { className: 'dvv-tabpane' }, [
          h('div', { key: 'import', className: 'dvv-import' }, [
            h('div', { key: 'h', className: 'dvv-import-title' }, t('transcript.importTitle')),
            h('div', { key: 'hint', className: 'dvv-note' }, t('transcript.importHint')),
            h('textarea', {
              key: 'ta', className: 'dvv-textarea dvv-import-text', value: importText,
              placeholder: t('transcript.importPlaceholder'),
              onChange: (event) => setImportText(event.target.value),
            }),
            h('div', { key: 'row', className: 'dvv-actions' }, h('button', {
              key: 'go', type: 'button', className: 'dvv-btn', 'data-primary': 'true',
              disabled: Boolean(importing) || !String(importText).trim(), onClick: submitImport,
            }, importing ? t('transcript.importing') : t('transcript.importBtn'))),
          ]),
        ]);
      }
      const keyword = String(query ?? '').trim().toLowerCase();
      const entries = segments.map((segment, index) => {
        const translation = translationOf(trMap, segment);
        return { segment, index, translation };
      }).filter((entry) => {
        if (!keyword) return true;
        const source = String(entry.segment.text ?? '').toLowerCase();
        return source.includes(keyword) || (entry.translation && entry.translation.toLowerCase().includes(keyword));
      });
      const shown = !showAll && entries.length > SEGMENT_LIMIT ? entries.slice(0, SEGMENT_LIMIT) : entries;
      const parts = [
        h('div', { key: 'bar', className: 'dvv-segbar' }, [
          h('input', {
            key: 'q', className: 'dvv-search', value: query, placeholder: t('transcript.search'), 'aria-label': t('transcript.searchAria'),
            onChange: (event) => onQuery(event.target.value),
          }),
          h('span', { key: 'count', className: 'dvv-note' }, `共 ${entries.length} 条${keyword ? ` / 全部 ${segments.length} 条` : ''}`),
          h('button', {
            key: 'tr', type: 'button', className: 'dvv-btn',
            'data-active': translateOn ? 'true' : undefined,
            title: translateOn ? t('transcript.toggleOn') : t('transcript.toggleOff'),
            onClick: () => { if (typeof props.onToggleTranslate === 'function') props.onToggleTranslate(); },
          }, t('transcript.bilingual')),
          translateOn ? h('select', {
            key: 'lang', className: 'dvv-select', value: targetLang, 'aria-label': '翻译目标语言',
            onChange: (event) => { if (typeof props.onTargetLang === 'function') props.onTargetLang(event.target.value); },
          }, TRANSLATE_LANGS.map(([key, label]) => h('option', { key, value: key }, label))) : null,
          h('button', {
            key: 'follow', type: 'button', className: 'dvv-btn',
            'data-active': follow ? 'true' : undefined,
            title: follow ? t('transcript.followOff') : t('transcript.followOn'),
            onClick: () => { if (typeof props.onToggleFollow === 'function') props.onToggleFollow(); },
          }, t('transcript.follow')),
          h('button', { key: 'copy', type: 'button', className: 'dvv-btn', disabled: !entries.length, onClick: () => onCopyAll(shown) }, t('transcript.copyAll')),
        ].filter(Boolean)),
        translateOn && translateState.loading ? h('div', { key: 'trload', className: 'dvv-tr-progress' }, [
          h('span', { key: 'p', className: 'dvv-note' }, translateState.phase || t('transcript.translating')),
          h(AsrProgress, { key: 'g', percent: translateState.percent }),
          h('button', { key: 'c', type: 'button', className: 'dvv-btn', onClick: () => { if (typeof props.onCancelTranslate === 'function') props.onCancelTranslate(); } }, t('common.cancel')),
        ]) : null,
        translateOn && translateState.error ? h('div', { key: 'trerr', className: 'dvv-error dvv-tr-error' }, [
          h('span', { key: 'e' }, translateState.error),
          h('button', { key: 'r', type: 'button', className: 'dvv-btn', onClick: () => { if (typeof props.onRetryTranslate === 'function') props.onRetryTranslate(); } }, t('common.retry')),
        ]) : null,
        !segments.length ? h('div', { key: 'empty', className: 'dvv-note' }, t('transcript.empty')) : null,
        segments.length && !entries.length ? h('div', { key: 'nomatch', className: 'dvv-note' }, t('transcript.noMatch')) : null,
        h('div', { key: 'list', className: 'dvv-segs' }, shown.map((entry) => {
          return h('button', {
            key: `seg-${entry.index}`, type: 'button', className: 'dvv-seg',
            'data-tr': translateOn ? 'true' : undefined,
            'data-current': entry.index === currentIndex ? 'true' : undefined,
            ref: (node) => { rowsRef.current[entry.index] = node; },
            onClick: () => {
              onCopySegment(entry.segment); // 原有行为：点单条复制
              const start = Number(entry.segment.start);
              if (Number.isFinite(start)) onSeek(start); // 同时跳转播放位置
            },
          }, [
            h('span', { key: 't', className: 'dvv-seg-time' }, `[${fmtTime(entry.segment.start)}]`),
            h('span', { key: 'x', className: 'dvv-seg-text' }, entry.segment.text),
            entry.translation ? h('span', { key: 'tr', className: 'dvv-tr-text' }, entry.translation) : null,
          ].filter(Boolean));
        })),
        entries.length > SEGMENT_LIMIT && !showAll
          ? h('div', { key: 'more', className: 'dvv-actions' }, h('button', { type: 'button', className: 'dvv-btn', onClick: onShowAll }, `显示全部（${entries.length} 条）`))
          : null,
      ].filter(Boolean);
      return h('div', { className: 'dvv-tabpane' }, parts);
    }

    /* -------------------------------------------------------------- 追问对话框 */

    /**
     * 左栏常驻的追问对话框：占满播放器下方的剩余高度。
     * 消息区独立滚动，输入框固定在卡片底部（不再随页签切换而卸载）。
     */
    function AskPanel({ chat, input, busy, onInput, onSend, onSeek, suggestions }) {
      const parts = [];
      const aiSuggestions = Array.isArray(suggestions) ? suggestions.slice(0, 3) : [];
      if (!chat.length) {
        parts.push(h('div', { key: 'examples', className: 'dvv-examples' }, [
          h('div', { key: 'l', className: 'dvv-note' }, t('ask.examplesTitle')),
          ...ASK_EXAMPLES.map((example) => h('button', { key: example, type: 'button', className: 'dvv-example', onClick: () => onSend(example) }, example)),
          // 这三条是模型读完本视频总结后给出的，只对本期内容成立
          aiSuggestions.length
            ? h('div', { key: 'ai-l', className: 'dvv-note dvv-note-ai' }, t('ask.aiSuggest'))
            : null,
          ...aiSuggestions.map((example) => h('button', {
            key: `ai-${example}`, type: 'button', className: 'dvv-example', 'data-ai': 'true',
            onClick: () => onSend(example),
          }, example)),
        ].filter(Boolean)));
      }
      parts.push(h('div', { key: 'chat', className: 'dvv-chat' }, chat.map((message, index) => {
        if (message.role === 'user') return h('div', { key: `m-${index}`, className: 'dvv-bubble', 'data-role': 'user' }, message.text);
        const body = [];
        if (message.text) body.push(h('div', { key: 't', className: 'dvv-md' }, renderMarkdown(message.text, onSeek)));
        if (message.error) body.push(h('div', { key: 'e', className: 'dvv-note' }, message.error));
        if (message.streaming && !message.text) body.push(h('span', { key: 'ph', className: 'dvv-note' }, message.phase || t('ask.thinking')));
        if (message.streaming) body.push(h('span', { key: 'c', className: 'dvv-caret' }));
        const citations = Array.isArray(message.citations) ? message.citations : [];
        if (citations.length) {
          body.push(h('div', { key: 'cites', className: 'dvv-cites' }, [
            h('span', { key: 'l', className: 'dvv-cites-label' }, t('ask.citations')),
            ...citations.map((citation, citeIndex) => h('button', {
              key: `c-${citeIndex}`, type: 'button', className: 'dvv-cite',
              title: citation.preview || `跳到 ${fmtTime(citation.start)}`,
              onClick: () => { if (typeof onSeek === 'function') onSeek(citation.start); },
            }, citationLabel(citation))),
          ]));
        }
        return h('div', { key: `m-${index}`, className: 'dvv-bubble', 'data-role': 'assistant', 'data-error': message.error ? 'true' : undefined }, body);
      })));
      return h('section', { className: 'dvv-chat-panel' }, [
        h('div', { key: 'head', className: 'dvv-chat-head' }, [
          h('span', { key: 't', className: 'dvv-chat-head-title' }, t('ask.title')),
          h('span', { key: 'n', className: 'dvv-note' }, t('ask.subtitle')),
        ]),
        h('div', { key: 'scroll', className: 'dvv-chat-scroll' }, parts),
        h('div', { key: 'composer', className: 'dvv-composer' }, [
          h('textarea', {
            key: 'input', className: 'dvv-textarea', value: input,
            placeholder: t('ask.placeholder'),
            onChange: (event) => onInput(event.target.value),
            onKeyDown: (event) => {
              if (event.key !== 'Enter' || event.shiftKey) return;
              if (event.isComposing || (event.nativeEvent && event.nativeEvent.isComposing)) return;
              event.preventDefault();
              if (String(input).trim() && !busy) onSend(input);
            },
          }),
          h('button', {
            key: 'send', type: 'button', className: 'dvv-btn', 'data-primary': 'true',
            disabled: busy || !String(input).trim(), onClick: () => onSend(input),
          }, busy ? t('ask.sending') : t('ask.send')),
        ]),
      ]);
    }

    /* -------------------------------------------------------------- 思维导图 */

    const EMPTY_MINDMAP = { data: null, loading: false, error: '', code: '', source: '', generatedAt: '', cached: false, cachedAt: '' };

    /** 思维导图错误 → 用户能看懂的中文。 */
    function friendlyMindmapError(error) {
      const code = String((error && error.code) || '');
      const message = String((error && error.message) || error || '未知错误');
      if (code === 'no-transcript' || /no-transcript|没有字幕|无字幕|还没有字幕|transcript/i.test(message)) {
        return '这个视频还没有字幕或本地转写，先生成字幕再生成思维导图。';
      }
      if (code === 'llm-failed' || code === 'no-route' || code === 'llm-empty' || code === 'bad-json') {
        return `生成思维导图失败：${message}`;
      }
      const localized = codeText(error);
      if (localized) return localized;
      return `生成思维导图失败：${message}`;
    }

    /* ---- 图形化布局：纯计算、不读 DOM，方便单测 ---- */

    const MM_CANVAS_PAD = 18;
    const MM_GAP_X = 64;
    const MM_GAP_Y = 14;
    const MM_DEPTH_WIDTHS = [200, 170, 150];
    const MM_BRANCH_COUNT = 8;

    /* -------------------------------------------------------------- 分镜 */

    /** 分镜图地址：优先 transport 的 http 起源，其次同源相对路径（与播放器外壳一致）。 */
    function storyboardImageSrc(storyboard, docId, sheetIndex) {
      const id = String((storyboard && storyboard.docId) || docId || '').trim();
      if (!id) return '';
      const version = storyboard && storyboard.generatedAt ? String(storyboard.generatedAt) : '';
      let path = `storyboard/image?docId=${encodeURIComponent(id)}`;
      if (sheetIndex !== undefined && sheetIndex !== null) path += `&sheet=${Math.max(0, Math.floor(Number(sheetIndex) || 0))}`;
      if (version) path += `&v=${encodeURIComponent(version)}`;
      return apiAssetUrl(path);
    }

    /** 分镜进度 stage → 中文文案。 */
    function storyboardStageText(stage) {
      return STORYBOARD_STAGE_LABEL[stage] ?? '';
    }

    /** 分镜错误：code → 用户能看懂的中文（缺工具时给出安装提示）。 */
    function friendlyStoryboardError(error) {
      const localized = codeText(error);
      if (localized) return localized;
      const code = String((error && error.code) || '');
      const message = String((error && error.message) || error || '未知错误');
      if (code === 'ocr-needs-ytdlp') return '生成分镜需要下载视频：请先执行 brew install yt-dlp，或去设置里检查本机组件。';
      if (code === 'ocr-no-ffmpeg') return '生成分镜需要 ffmpeg：请先执行 brew install ffmpeg，或去设置里检查本机组件。';
      if (code === 'ocr-empty') return `这个视频没有抽到可用的画面：${message}`;
      if (code === 'bad-url') return '没有解析出视频链接，请重新粘贴链接解析。';
      if (code === 'vision-unavailable' || code === 'vision-no-model' || code === 'vision-failed') {
        return `画面描述没生成成：${message}。分镜只需要画面时可以关掉「附画面描述」再重试。`;
      }
      return `生成分镜失败：${message}`;
    }

    /** 目标语言：按字幕语言推断（中文字幕 → 英文，其余 → 中文）。 */
    function preferredTranslateLang(doc) {
      const lang = String((doc && doc.transcript && doc.transcript.lang) || '').toLowerCase();
      return /(zh|chi|chinese|中文|cmn|yue)/.test(lang) ? 'en' : 'zh';
    }

    /** 翻译进度 stage → 中文文案。 */
    function translateStageText(stage) {
      return TRANSLATE_STAGE_LABEL[stage] ?? '';
    }

    /** 翻译错误：code → 用户能看懂的中文。 */
    function friendlyTranslateError(error) {
      const localized = codeText(error);
      if (localized) return localized;
      const code = String((error && error.code) || '');
      const message = String((error && error.message) || error || '未知错误');
      if (code === 'no-transcript') return '这个视频还没有转写稿：先在设置里本地转写，或换一个带字幕的视频。';
      if (code === 'bad-lang') return '只支持中文 / English 两种目标语言。';
      if (code === 'bad-json') return '译文格式不对，重试一次就好。';
      if (code === 'no-route') return '没有可用的模型：请先在 Harness 里选择一个模型。';
      if (code === 'llm-failed') return `翻译失败：${message}。可以重试一次。`;
      if (code === 'aborted') return '已取消翻译。';
      if (code === 'internal') return `翻译失败：${message}`;
      return `翻译失败：${message}`;
    }

    /** 译文按「开始秒」对回字幕段落（host 的 translations 与 segments 同序同时间轴）。 */
    function buildTranslationMap(data) {
      const map = new Map();
      const list = Array.isArray(data && data.translations) ? data.translations : [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const start = Number(item.start);
        const text = typeof item.translation === 'string' ? item.translation.trim() : '';
        if (Number.isFinite(start) && text) map.set(Math.round(start * 1000), text);
      }
      return map;
    }

    function translationOf(map, segment) {
      if (!map || !segment) return '';
      const start = Number(segment.start);
      return Number.isFinite(start) ? map.get(Math.round(start * 1000)) || '' : '';
    }

    function mindmapNodeWidth(depth) {
      const index = Math.max(0, Math.min(Number(depth) || 0, MM_DEPTH_WIDTHS.length - 1));
      return MM_DEPTH_WIDTHS[index];
    }

    /** 估算标题在卡片里占几行（宽度决定每行字数，最多两行，超出用 CSS 截断）。 */
    function mindmapTextLines(title, width) {
      const text = String(title ?? '');
      const perLine = Math.max(6, Math.floor((width - 28) / 13));
      return text.length > perLine ? 2 : 1;
    }

    function mindmapNodeHeight(depth, title) {
      return mindmapTextLines(title, mindmapNodeWidth(depth)) > 1 ? 54 : 36;
    }

    function walkMindmap(node, path, depth, visit) {
      if (!node || typeof node !== 'object') return;
      visit(node, path, depth);
      const children = Array.isArray(node.children) ? node.children : [];
      children.forEach((child, index) => walkMindmap(child, `${path}.${index}`, depth + 1, visit));
    }

    /** 默认展开前两层（根节点 + 一级子节点）。 */
    function defaultMindmapExpanded(tree) {
      const map = {};
      walkMindmap(tree, '0', 0, (node, path, depth) => { if (depth < 2) map[path] = true; });
      return map;
    }

    function allMindmapPaths(tree) {
      const map = {};
      walkMindmap(tree, '0', 0, (node, path) => { map[path] = true; });
      return map;
    }

    /**
     * 横向树布局：根在左侧居中，一级分支向右展开，子节点继续向右。
     * 返回 { nodes, links, width, height }：
     * - nodes：{ path, depth, branch, title, width, height, x, y, hasChildren, open, childPaths }
     * - links：{ from, to, branch, d }（d 是 SVG 三次贝塞尔路径）
     * 纯函数、不依赖 DOM，测试可直接调用。
     */
    function buildMindmapLayout(tree, expanded) {
      if (!tree || typeof tree !== 'object') {
        return { nodes: [], links: [], width: MM_CANVAS_PAD * 2, height: MM_CANVAS_PAD * 2 };
      }
      const byPath = new Map();
      const order = [];
      const depthWidths = [];
      const buildNode = (node, path, depth, branch) => {
        const title = String(node?.title ?? '');
        const children = Array.isArray(node?.children)
          ? node.children.filter((child) => child && typeof child === 'object')
          : [];
        const width = mindmapNodeWidth(depth);
        const tValue = node && node.t !== null && node.t !== undefined ? Number(node.t) : NaN;
        const t = Number.isFinite(tValue) && tValue >= 0 ? tValue : null;
        const record = {
          path,
          depth,
          branch,
          title,
          t,
          width,
          height: mindmapNodeHeight(depth, title),
          x: 0,
          y: 0,
          hasChildren: children.length > 0,
          open: children.length > 0 && Boolean(expanded && expanded[path]),
          childPaths: [],
        };
        depthWidths[depth] = Math.max(depthWidths[depth] || 0, width);
        byPath.set(path, record);
        order.push(record);
        if (record.open) {
          children.forEach((child, index) => {
            const childPath = `${path}.${index}`;
            const childBranch = depth === 0 ? index % MM_BRANCH_COUNT : branch;
            record.childPaths.push(childPath);
            buildNode(child, childPath, depth + 1, childBranch);
          });
        }
        return record;
      };
      const root = buildNode(tree, '0', 0, 0);

      // x：每层宽度取该层最宽节点，逐层向右累加；同层节点左对齐
      const columnX = [];
      let cursorX = MM_CANVAS_PAD;
      for (let depth = 0; depth < depthWidths.length; depth += 1) {
        columnX[depth] = cursorX;
        cursorX += (depthWidths[depth] || 0) + MM_GAP_X;
      }
      for (const record of order) record.x = columnX[record.depth] ?? MM_CANVAS_PAD;

      // y：叶子按顺序垂直排开，父节点居中于首尾子节点之间
      let leafCursor = MM_CANVAS_PAD;
      const place = (record) => {
        if (record.open && record.childPaths.length) {
          const kids = record.childPaths.map((childPath) => byPath.get(childPath)).filter(Boolean);
          kids.forEach(place);
          record.y = (kids[0].y + kids[kids.length - 1].y) / 2;
        } else {
          record.y = leafCursor + record.height / 2;
          leafCursor += record.height + MM_GAP_Y;
        }
        return record;
      };
      place(root);

      // 连线：父节点右边缘中点 → 子节点左边缘中点
      const links = [];
      for (const record of order) {
        for (const childPath of record.childPaths) {
          const child = byPath.get(childPath);
          if (!child) continue;
          const x1 = record.x + record.width;
          const y1 = record.y;
          const x2 = child.x;
          const y2 = child.y;
          const curve = Math.max(26, Math.round((x2 - x1) * 0.55));
          links.push({
            from: record.path,
            to: child.path,
            branch: child.branch,
            d: `M ${x1} ${y1} C ${x1 + curve} ${y1}, ${x2 - curve} ${y2}, ${x2} ${y2}`,
          });
        }
      }

      const width = Math.max(cursorX - MM_GAP_X + MM_CANVAS_PAD, MM_CANVAS_PAD * 2);
      const height = Math.max(leafCursor - MM_GAP_Y + MM_CANVAS_PAD, MM_CANVAS_PAD * 2);
      return { nodes: order, links, width, height };
    }

    /** 一个图形化导图节点：绝对定位卡片，点击折叠/展开子分支。 */
    function MindGraphNode({ record, onToggle, onSeek }) {
      const toggle = record.hasChildren ? () => onToggle(record.path) : undefined;
      const time = Number.isFinite(record.t) ? record.t : null;
      const timeLabel = time === null ? '' : formatClock(time);
      const seek = time === null || typeof onSeek !== 'function' ? null : (event) => {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        onSeek(time);
      };
      return h('div', {
        className: `dvv-mm2-node dvv-mm-branch-${record.branch}`,
        'data-depth': String(record.depth),
        'data-open': record.open ? 'true' : 'false',
        title: record.title,
        style: {
          left: `${Math.round(record.x)}px`,
          top: `${Math.round(record.y - record.height / 2)}px`,
          width: `${record.width}px`,
          height: `${record.height}px`,
        },
        onClick: toggle,
      }, [
        h('span', { key: 't', className: 'dvv-mm2-title' }, record.title || t('mindmap.emptyNode')),
        time === null ? null : h('button', {
          key: 'time', type: 'button', className: 'dvv-mm-t',
          title: `跳到 ${timeLabel} 播放`, 'aria-label': `跳到 ${timeLabel} 播放`, onClick: seek,
        }, timeLabel),
        record.hasChildren
          ? h('span', { key: 'c', className: 'dvv-mm2-count', 'aria-hidden': 'true' }, record.open ? '▾' : '▸')
          : null,
      ].filter(Boolean));
    }

    /** 思维导图页签：loading / 错误（含 no-transcript 引导）/ 横向树状图。 */
    function MindmapTab({ doc, mindmap, expanded, onRetry, onExpandAll, onCollapseAll, onToggle, onSeek, onGoTranscript }) {
      const [zoom, setZoom] = useState(1);
      const layout = mindmap.data && !mindmap.loading && !mindmap.error
        ? buildMindmapLayout(mindmap.data, expanded)
        : null;
      const zoomBy = (delta) => setZoom((current) => Math.min(1.6, Math.max(0.5, Math.round((current + delta) * 10) / 10)));
      const bar = h('div', { key: 'bar', className: 'dvv-mm-bar' }, [
        h('span', { key: 't', className: 'dvv-mm-bar-title' }, t('mindmap.title')),
        h('div', { key: 's', className: 'dvv-spacer' }),
        h('button', { key: 'all', type: 'button', className: 'dvv-btn', disabled: !mindmap.data, onClick: onExpandAll }, '全部展开'),
        h('button', { key: 'none', type: 'button', className: 'dvv-btn', disabled: !mindmap.data, onClick: onCollapseAll }, '全部收起'),
        h('button', { key: 'zout', type: 'button', className: 'dvv-btn', disabled: !layout, onClick: () => zoomBy(-0.1) }, t('mindmap.zoomOut')),
        h('span', { key: 'z', className: 'dvv-mm-zoom' }, `${Math.round(zoom * 100)}%`),
        h('button', { key: 'zin', type: 'button', className: 'dvv-btn', disabled: !layout, onClick: () => zoomBy(0.1) }, t('mindmap.zoomIn')),
        h('button', { key: 'again', type: 'button', className: 'dvv-btn', disabled: mindmap.loading, onClick: onRetry }, mindmap.loading ? t('ask.sending') : t('common.regenerate')),
      ]);
      let body;
      if (mindmap.loading) {
        body = h(Skeleton, { key: 'loading', rows: 5, note: t('mindmap.loading') });
      } else if (mindmap.error) {
        const canRetry = mindmap.code === 'no-transcript' && doc && !hasTranscript(doc);
        body = h(ErrorState, {
          key: 'error', text: mindmap.error,
          onRetry: canRetry ? onGoTranscript : onRetry,
          retryLabel: canRetry ? '本地转写' : t('common.retry'),
        });
      } else if (!mindmap.data) {
        body = h(EmptyState, { key: 'empty', title: '还没有生成思维导图', note: '点「重新生成」开始生成。' });
      } else if (!layout || !layout.nodes.length) {
        body = h(EmptyState, { key: 'empty', title: '导图内容是空的', note: '点「重新生成」再试一次。' });
      } else {
        const edges = h('svg', {
          key: 'edges',
          className: 'dvv-mm2-svg',
          width: layout.width,
          height: layout.height,
          viewBox: `0 0 ${layout.width} ${layout.height}`,
          'aria-hidden': 'true',
          focusable: 'false',
        }, layout.links.map((link) => h('path', {
          key: `${link.from}->${link.to}`,
          className: `dvv-mm2-link dvv-mm-branch-${link.branch}`,
          d: link.d,
          fill: 'none',
        })));
        const cards = layout.nodes.map((record) => h(MindGraphNode, { key: record.path, record, onToggle, onSeek }));
        const inner = h('div', {
          key: 'inner',
          className: 'dvv-mm2-inner',
          style: {
            width: `${layout.width}px`,
            height: `${layout.height}px`,
            transform: `scale(${zoom})`,
            transformOrigin: 'top left',
          },
        }, [edges].concat(cards));
        body = h('div', { key: 'canvas', className: 'dvv-mm2-scroll' }, h('div', {
          key: 'box',
          className: 'dvv-mm2-box',
          style: { width: `${Math.round(layout.width * zoom)}px`, height: `${Math.round(layout.height * zoom)}px` },
          'data-nodes': String(layout.nodes.length),
          'data-links': String(layout.links.length),
        }, inner));
      }
      const metaBits = [];
      if (mindmap.source) metaBits.push(`来源：${mindmap.source === 'llm' ? '当前模型' : mindmap.source}`);
      if (mindmap.cached && mindmap.generatedAt) metaBits.push(`已缓存 · ${fmtRelative(mindmap.generatedAt)}`);
      else if (mindmap.generatedAt) metaBits.push(`生成于 ${fmtRelative(mindmap.generatedAt)}`);
      return h('div', { className: 'dvv-tabpane dvv-mm' }, [
        bar,
        metaBits.length ? h('div', { key: 'meta', className: 'dvv-mm-meta dvv-note' }, metaBits.join(' · ')) : null,
        body,
      ].filter(Boolean));
    }

    /* -------------------------------------------------------------- 分镜 */

    /** 分镜页签：host 拼好的分镜图（可能多张）+ 每格时间戳覆盖层（点击 seek）。 */
    function StoryboardTab({ doc, storyboard, describe, onDescribe, onGenerate, onCancel, onSeek }) {
      const [brokenSheets, setBrokenSheets] = useState({});
      const data = storyboard ? storyboard.data : null;
      const loading = Boolean(storyboard && storyboard.loading);
      const error = storyboard ? storyboard.error : '';
      useEffect(() => { setBrokenSheets({}); }, [data && data.generatedAt]);
      if (!doc) {
        return h('div', { className: 'dvv-tabpane dvv-sb-tab' },
          h(EmptyState, { title: '先解析一个视频，再来看它的分镜。', note: '解析完成后「分镜」页会把整段视频的画面拼成网格。' }));
      }
      const budget = data && data.budget ? data.budget : null;
      const sheets = data
        ? (Array.isArray(data.sheets) && data.sheets.length ? data.sheets : [{ index: 0, cols: data.cols, rows: data.rows }])
        : [];
      const sheetCount = sheets.length || 1;
      const secondsPerFrame = budget ? Number(budget.secondsPerFrame) : 0;
      const budgetReason = budget && budget.reason ? String(budget.reason) : '';
      const toolbar = h('div', { key: 'bar', className: 'dvv-sb-toolbar' }, [
        data ? h('span', { key: 'cached', className: 'dvv-mini' },
          storyboard.cached === false ? '刚刚生成' : `已缓存${data.generatedAt ? ` · ${fmtRelative(data.generatedAt)}` : ''}`) : null,
        data && data.described ? h('span', { key: 'described', className: 'dvv-mini', 'data-ok': 'true' }, '含描述') : null,
        data && data.frames ? h('span', {
          key: 'count', className: 'dvv-sb-meta',
          title: budgetReason || undefined,
        }, `${data.frames} 帧 · ${sheetCount} 张${secondsPerFrame > 0 ? ` · 每 ${secondsPerFrame}s 一帧` : ''}`) : null,
        data && data.frames ? h('span', { key: 'sampling', className: 'dvv-sb-meta' },
          data.frameSampling === 'interval' ? '按间隔抽帧' : '按镜头切点抽帧') : null,
        h('span', { key: 'spacer', className: 'dvv-sb-spacer' }),
        h('label', { key: 'describe', className: 'dvv-sb-check' }, [
          h('input', {
            key: 'input', type: 'checkbox', checked: Boolean(describe),
            onChange: (event) => onDescribe(event.target.checked),
          }),
          t('storyboard.describe'),
        ]),
        data ? h('a', {
          key: 'big', className: 'dvv-btn dvv-link-btn',
          href: storyboardImageSrc(data, doc.docId, 0), target: '_blank', rel: 'noreferrer',
        }, t('storyboard.openLarge')) : null,
        h('button', {
          key: 'generate', type: 'button', className: 'dvv-btn', disabled: loading,
          onClick: () => onGenerate(),
        }, loading ? t('ask.sending') : (data ? t('common.regenerate') : t('storyboard.gen'))),
      ].filter(Boolean));
      let body;
      if (loading) {
        body = h('div', { key: 'progress', className: 'dvv-sb-progress' }, [
          h(AsrProgress, { key: 'progress', percent: storyboard.percent }),
          h(Skeleton, { key: 'skel', rows: 4, note: storyboard.phase || t('storyboard.loadingGen') }),
          h('div', { key: 'actions', className: 'dvv-actions' },
            h('button', { key: 'cancel', type: 'button', className: 'dvv-btn', onClick: onCancel }, t('common.cancel'))),
        ]);
      } else if (error) {
        body = h(ErrorState, { key: 'error', text: error, onRetry: () => onGenerate() });
      } else if (!data) {
        body = h(EmptyState, {
          key: 'empty', title: '这个视频还没有分镜',
          note: '点「生成分镜」，把整段视频的画面拼成一张图。',
        });
      } else {
        const allCells = Array.isArray(data.cells) ? data.cells : [];
        const sheetNodes = sheets.map((sheet, index) => {
          const sheetIndex = Number.isFinite(Number(sheet.index)) ? Math.max(0, Math.floor(Number(sheet.index))) : index;
          const own = Array.isArray(sheet.cells) && sheet.cells.length
            ? sheet.cells
            : allCells.filter((cell) => Math.max(0, Math.floor(Number(cell.sheet) || 0)) === sheetIndex);
          const cols = Math.max(1, Number(sheet.cols) || Number(data.cols) || 1);
          const rows = Math.max(1, Number(sheet.rows) || Number(data.rows) || 1);
          const broken = Boolean(brokenSheets[sheetIndex]);
          return h('div', { key: `sheet-${sheetIndex}`, className: 'dvv-sb-sheet', 'data-sheet': String(sheetIndex) }, [
            broken
              ? h('div', { key: 'broken', className: 'dvv-sb-broken' }, [
                h('div', { key: 'title', className: 'dvv-sb-broken-title' }, '分镜图加载失败'),
                h('button', { key: 'retry', type: 'button', className: 'dvv-btn', onClick: () => onGenerate() }, t('common.regenerate')),
              ])
              : h('div', { key: 'sb', className: 'dvv-sb' }, [
                h('img', {
                  key: 'img', className: 'dvv-sb-img',
                  src: storyboardImageSrc(data, doc.docId, sheetIndex),
                  alt: `${doc.title || '视频'} 的分镜图（第 ${index + 1} 张）`, loading: 'lazy',
                  onError: () => setBrokenSheets((prev) => ({ ...prev, [sheetIndex]: true })),
                }),
                ...own.map((cell) => {
                  const col = Math.max(0, Number(cell.col) || 0);
                  const row = Math.max(0, Number(cell.row) || 0);
                  const label = formatClock(cell.seconds);
                  return h('button', {
                    key: `cell-${sheetIndex}-${cell.index}-${row}-${col}`, type: 'button', className: 'dvv-sb-cell',
                    style: {
                      left: `${(col / cols) * 100}%`,
                      top: `${(row / rows) * 100}%`,
                      width: `${100 / cols}%`,
                      height: `${100 / rows}%`,
                    },
                    title: cell.description || `跳到 ${label}`,
                    'data-seconds': String(cell.seconds),
                    'data-sheet': String(sheetIndex),
                    onClick: () => onSeek(cell.seconds),
                  }, h('span', { key: 'clock', className: 'dvv-sb-clock' }, label));
                }),
              ]),
            h('div', { key: 'cap', className: 'dvv-sb-cap' }, `第 ${index + 1}/${sheetCount} 张 · ${cols}×${rows} 格`),
          ]);
        });
        body = h('div', { key: 'sheets', className: 'dvv-sb-wrap' }, [
          ...sheetNodes,
          data.described ? h('div', { key: 'note', className: 'dvv-sb-note' },
            '把鼠标放到格子上可以看到画面描述；点击格子会跳到对应画面。') : null,
        ].filter(Boolean));
      }
      return h('div', { className: 'dvv-tabpane dvv-sb-tab' }, [toolbar, body].filter(Boolean));
    }

    /* ---- 关键画面（同一份大纲的卡片网格）---- */
    function KeyframeCard({ doc, item, onSeek }) {
      const [broken, setBroken] = useState(false);
      const seconds = Math.max(0, Math.floor(Number(item && item.seconds) || 0));
      const title = String((item && item.title) || ''), description = String((item && item.description) || '');
      return h('button', {
        type: 'button', className: 'dvv-kf-card', 'data-seconds': String(seconds),
        title: title ? `${title} · ${formatClock(seconds)}` : `跳到 ${formatClock(seconds)}`,
        onClick: () => onSeek(seconds),
      }, [
        h('div', { key: 'thumb', className: 'dvv-kf-thumb' }, [
          broken ? h('div', { key: 'ph', className: 'dvv-kf-ph', 'aria-hidden': 'true' })
            : h('img', { key: 'img', className: 'dvv-kf-img', src: chapterThumbSrc(doc, seconds, 320), alt: title || formatClock(seconds), loading: 'lazy', onError: () => setBroken(true) }),
          h('span', { key: 'time', className: 'dvv-kf-time' }, formatClock(seconds)),
        ]),
        h('div', { key: 'body', className: 'dvv-kf-body' }, [
          h('div', { key: 'title', className: 'dvv-kf-title', title }, title || '关键画面'),
          h('div', { key: 'desc', className: 'dvv-kf-desc', 'data-empty': description ? undefined : 'true' }, description || '还没有画面描述'),
        ]),
      ]);
    }

    /* ------------------------------------------------------ 全局任务条 / 任务抽屉 */

    /** 常驻任务条：有进行中任务才渲染。 */
    function GlobalJobbar({ jobs, onExpand }) {
      const list = Array.isArray(jobs) ? jobs : [];
      const active = list.filter((job) => jobActive(job));
      if (!active.length) return null;
      const running = list.find((job) => job && job.status === 'running');
      const queued = list.filter((job) => job && job.status === 'queued');
      const finished = Math.max(0, list.length - active.length);
      const top = running || queued[0] || active[0];
      const stage = top && top.status === 'queued' ? t('job.queuedLabel') : jobStageText(top);
      const percent = top && top.status === 'running' ? ` ${jobPercent(top)}%` : '';
      return h('div', { className: 'dvv-jobbar-global', role: 'status' }, [
        h('span', { key: 'dot', className: 'dvv-jobbar-global-dot', 'aria-hidden': 'true' }),
        h('span', { key: 't', className: 'dvv-jobbar-global-text' }, `解析队列 ${finished}/${list.length}`),
        h('span', { key: 's', className: 'dvv-jobbar-global-stage' }, `· ${stage}${percent}`),
        h('div', { key: 'sp', className: 'dvv-spacer' }),
        h('button', { key: 'open', type: 'button', className: 'dvv-btn dvv-btn-mini', onClick: onExpand }, t('common.expand')),
      ].filter(Boolean));
    }

    /** 任务抽屉：运行中 / 排队中 / 最近完成。 */
    function JobDrawer({ jobs, onCancel, onRetry, onOpen, onClearDone, onClose }) {
      const list = Array.isArray(jobs) ? jobs : [];
      const running = list.filter((job) => job && job.status === 'running');
      const queued = list.filter((job) => job && job.status === 'queued');
      const recent = list.filter((job) => job && (job.status === 'done' || job.status === 'failed')).slice(0, 8);
      const row = (job, index) => h('div', {
        key: `${job.id || job.docId || 'job'}-${index}`,
        className: 'dvv-jd-row',
        'data-status': String(job.status || ''),
      }, [
        h('div', { key: 'main', className: 'dvv-jd-main' }, [
          h('div', { key: 't', className: 'dvv-jd-title', title: String(job.title || '') }, job.title || job.docId || '未命名视频'),
          h('div', { key: 's', className: 'dvv-jd-sub' }, job.status === 'failed'
            ? `解析失败：${String(job.error || '未知错误')}`
            : `${jobStageText(job)}${job.status === 'running' ? ` · ${jobPercent(job)}%` : ''}`),
          jobActive(job) ? h('div', { key: 'bar', className: 'dvv-jobbar', 'data-queued': job.status === 'queued' ? 'true' : undefined },
            h('div', { key: 'fill', className: 'dvv-jobbar-fill', style: { width: `${jobPercent(job)}%` } })) : null,
        ].filter(Boolean)),
        h('div', { key: 'actions', className: 'dvv-jd-actions' }, [
          jobActive(job) ? h('button', {
            key: 'cancel', type: 'button', className: 'dvv-btn dvv-btn-mini', onClick: () => onCancel(job),
          }, t('common.cancel')) : null,
          job.status === 'failed' ? h('button', {
            key: 'retry', type: 'button', className: 'dvv-btn dvv-btn-mini', onClick: () => onRetry(job),
          }, t('common.retry')) : null,
          job.status === 'done' ? h('button', {
            key: 'open', type: 'button', className: 'dvv-btn dvv-btn-mini', onClick: () => onOpen(job),
          }, t('job.open')) : null,
        ].filter(Boolean)),
      ].filter(Boolean));
      const section = (key, title, items) => (items.length
        ? h('div', { key, className: 'dvv-jd-section' }, [
            h('div', { key: 'h', className: 'dvv-jd-head' }, `${title} · ${items.length}`),
            ...items.map((job, index) => row(job, index)),
          ])
        : null);
      return h('div', { className: 'dvv-overlay', 'data-quiet': 'true', onClick: onClose }, h('div', {
        key: 'drawer', className: 'dvv-drawer dvv-job-drawer',
        onClick: (event) => { if (event && typeof event.stopPropagation === 'function') event.stopPropagation(); },
      }, [
        h('div', { key: 'head', className: 'dvv-drawer-head' }, [
          h('div', { key: 't', className: 'dvv-drawer-title' }, t('job.queueTitle')),
          h('span', { key: 'n', className: 'dvv-note' }, `${running.length} 个进行中 · ${queued.length} 个排队`),
          h('button', { key: 'close', type: 'button', className: 'dvv-btn', onClick: onClose }, t('common.close')),
        ]),
        h('div', { key: 'body', className: 'dvv-drawer-body' }, [
          section('running', t('job.running'), running),
          section('queued', t('job.queuedLabel'), queued),
          section('recent', t('job.recent'), recent),
          (!running.length && !queued.length && !recent.length)
            ? h('div', { key: 'empty', className: 'dvv-empty-note' }, '目前没有后台任务。在首页或历史里重新解析视频即可开始。')
            : null,
        ].filter(Boolean)),
        h('div', { key: 'foot', className: 'dvv-drawer-foot' }, [
          h('button', {
            key: 'clear', type: 'button', className: 'dvv-btn', disabled: !recent.length,
            onClick: onClearDone,
          }, t('job.clearDone')),
        ]),
      ]));
    }

    /* ---------------------------------------------------------- 历史列表 / 抽屉 */

    /** 封面缩略图：没有 cover 或加载失败时用纯色占位。 */
    function HistoryCover({ src, alt }) {
      const [broken, setBroken] = useState(false);
      const url = String(src ?? '');
      if (!url || broken) return h('div', { className: 'dvv-hist-cover dvv-hist-cover-ph', 'aria-hidden': 'true' });
      return h('img', { className: 'dvv-hist-cover', src: url, alt: alt ?? '', loading: 'lazy', onError: () => setBroken(true) });
    }

    /** 一条历史记录：封面、标题、作者/时长、平台标签、相对时间、字幕标记、星标、删除。 */
    /* ------------------------------------------------------------ 后台解析任务 */
    /** 是否仍在跑（排队或执行中）。 */
    function jobActive(job) { const status = String((job && job.status) || ''); return status === 'queued' || status === 'running'; }
    /** 百分比：夹在 0–100，排队中恒为 0。 */
    function jobPercent(job) { if (!job || job.status === 'queued') return 0; const value = Number(job.percent); if (!Number.isFinite(value)) return 0; return Math.min(100, Math.max(0, value)); }
    /** 阶段文案：排队中 / host 的 stageLabel / 兜底。 */ function jobStageText(job) { if (!job) return ''; if (job.status === 'queued') return t('job.queued'); return String(job.stageLabel || (job.status === 'done' ? t('job.done') : t('job.parsing'))); }
    /** 某个 docId 是否有在跑的后台任务（避免同时开内联 SSE 双跑）。 */
    function activeJobForDoc(list, docId) { if (!docId) return null; for (const job of Array.isArray(list) ? list : []) if (job && job.docId === docId && jobActive(job)) return job; return null; }
    /** 汇总成 docId → 最新一条任务 的 Map。 */
    function buildJobsByDoc(list) { const map = new Map(); for (const job of Array.isArray(list) ? list : []) { if (!job || !job.docId) continue; const before = map.get(job.docId); if (!before) { map.set(job.docId, job); continue; } if ((Number(job.updatedAt) || 0) >= (Number(before.updatedAt) || 0)) map.set(job.docId, job); } return map; }

    function HistoryRow({ item, job, onOpen, onRemove, onFavorite, onCancelJob }) {
      const platform = item.platform || guessPlatform(item.url);
      const duration = Number(item.duration) > 0 ? fmtTime(item.duration) : '';
      return h('div', {
        className: 'dvv-hist', role: 'button', tabIndex: 0,
        onClick: () => onOpen(item),
        onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(item); } },
      }, [
        h(HistoryCover, { key: 'cover', src: item.cover, alt: item.title }),
        h('div', { key: 'main', className: 'dvv-hist-main' }, [
          h('div', { key: 'title', className: 'dvv-hist-title' }, item.title || '(无标题视频)'),
          h('div', { key: 'sub', className: 'dvv-hist-sub' }, [
            item.author ? h('span', { key: 'author', className: 'dvv-hist-author' }, item.author) : null,
            duration ? h('span', { key: 'dur' }, duration) : null,
          ].filter(Boolean)),
          h('div', { key: 'meta', className: 'dvv-hist-meta' }, [
            h(PlatformBadge, { key: 'p', platform, compact: true }),
            h('span', { key: 'when' }, fmtRelative(item.analyzedAt)),
            h('span', { key: 'cap', className: 'dvv-mini', 'data-ok': item.hasTranscript ? 'true' : 'false' }, item.hasTranscript ? '字幕' : '无字幕'),
            item.hasSummary ? h('span', { key: 'sum', className: 'dvv-mini' }, '总结') : null,
            item.hasChapters ? h('span', { key: 'ch', className: 'dvv-mini' }, '章节') : null,
            item.hasMindmap ? h('span', { key: 'mm', className: 'dvv-mini' }, '导图') : null,
            Number(item.chatCount) > 0 ? h('span', { key: 'chat', className: 'dvv-mini' }, `${Number(item.chatCount)} 条对话`) : null,
          ]),
          job && jobActive(job) ? h('div', {
            key: 'job', className: 'dvv-job',
            onClick: (event) => { if (event && typeof event.stopPropagation === 'function') event.stopPropagation(); },
          }, [
            h('div', { key: 'bar', className: 'dvv-jobbar', 'data-queued': job.status === 'queued' ? 'true' : undefined },
              h('div', { key: 'fill', className: 'dvv-jobbar-fill', style: { width: `${jobPercent(job)}%` } })),
            h('span', { key: 'label', className: 'dvv-job-label' }, job.status === 'queued' ? '排队中…' : `${jobPercent(job)}% · ${jobStageText(job)}`),
            onCancelJob ? h('button', {
              key: 'cancel', type: 'button', className: 'dvv-del', title: t('job.cancelBg'), 'aria-label': t('job.cancelBg'),
              onClick: (event) => {
                if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
                onCancelJob(job);
              },
            }, '×') : null,
          ]) : (job && job.status === 'failed'
            ? h('span', { key: 'jobfail', className: 'dvv-job-failed', title: String(job.error || '') }, '解析失败')
            : null),
        ]),
        onFavorite ? h('button', {
          key: 'fav', type: 'button', className: 'dvv-fav', 'data-on': item.favorite ? 'true' : 'false',
          title: item.favorite ? '取消收藏' : '收藏', 'aria-label': item.favorite ? '取消收藏' : '收藏',
          onClick: (event) => {
            if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
            onFavorite(item);
          },
        }, item.favorite ? '★' : '☆') : null,
        onRemove ? h('button', {
          key: 'del', type: 'button', className: 'dvv-del', title: '删除这条记录', 'aria-label': '删除这条记录',
          onClick: (event) => {
            if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
            onRemove(item);
          },
        }, '×') : null,
      ].filter(Boolean));
    }

    /** 首页卡片流里的一张最近分析卡：封面/时长、标题、作者时间、状态徽标、任务进度与快捷操作。 */
    function HistoryCard({ item, job, onOpen, onRemove, onFavorite, onCancelJob }) {
      const platform = item.platform || guessPlatform(item.url);
      const duration = Number(item.duration) > 0 ? fmtTime(item.duration) : '';
      const [menu, setMenu] = useState(false);
      const stop = (event) => { if (event && typeof event.stopPropagation === 'function') event.stopPropagation(); };
      const open = () => onOpen(item);
      return h('article', {
        className: 'dvv-vcard', role: 'button', tabIndex: 0,
        'data-doc': item.docId || '', title: item.title || '',
        onClick: open,
        onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } },
      }, [
        h('div', { key: 'cover', className: 'dvv-vcard-cover' }, [
          h(HistoryCover, { key: 'img', src: item.cover, alt: item.title }),
          duration ? h('span', { key: 'dur', className: 'dvv-vcard-dur' }, duration) : null,
          h('span', { key: 'plat', className: 'dvv-vcard-plat' }, h(PlatformBadge, { platform, compact: true })),
        ]),
        h('div', { key: 'body', className: 'dvv-vcard-body' }, [
          h('div', { key: 'title', className: 'dvv-vcard-title', title: item.title || '' }, item.title || '(无标题视频)'),
          h('div', { key: 'sub', className: 'dvv-vcard-sub' }, [
            item.author ? h('span', { key: 'author' }, item.author) : null,
            h('span', { key: 'when' }, fmtRelative(item.analyzedAt)),
          ].filter(Boolean)),
          h('div', { key: 'badges', className: 'dvv-vcard-badges' }, [
            item.hasSummary ? h('span', { key: 'sum', className: 'dvv-mini' }, '总结') : null,
            item.hasChapters ? h('span', { key: 'ch', className: 'dvv-mini' }, '章节') : null,
            item.hasMindmap ? h('span', { key: 'mm', className: 'dvv-mini' }, '导图') : null,
            h('span', { key: 'cap', className: 'dvv-mini', 'data-ok': item.hasTranscript ? 'true' : 'false' }, item.hasTranscript ? '字幕' : '无字幕'),
          ].filter(Boolean)),
        ]),
        job && jobActive(job) ? h('div', {
          key: 'job', className: 'dvv-job dvv-vcard-job', onClick: stop,
        }, [
          h('div', { key: 'bar', className: 'dvv-jobbar', 'data-queued': job.status === 'queued' ? 'true' : undefined },
            h('div', { key: 'fill', className: 'dvv-jobbar-fill', style: { width: `${jobPercent(job)}%` } })),
          h('span', { key: 'label', className: 'dvv-job-label' }, job.status === 'queued' ? '排队中…' : `${jobPercent(job)}% · ${jobStageText(job)}`),
          onCancelJob ? h('button', {
            key: 'cancel', type: 'button', className: 'dvv-del', title: t('job.cancelBg'), 'aria-label': t('job.cancelBg'),
            onClick: (event) => { stop(event); onCancelJob(job); },
          }, '×') : null,
        ]) : (job && job.status === 'failed'
          ? h('span', { key: 'jobfail', className: 'dvv-job-failed', title: String(job.error || '') }, '解析失败')
          : null),
        h('div', { key: 'actions', className: 'dvv-vcard-actions' }, [
          onFavorite ? h('button', {
            key: 'fav', type: 'button', className: 'dvv-fav', 'data-on': item.favorite ? 'true' : 'false',
            title: item.favorite ? '取消收藏' : '收藏', 'aria-label': item.favorite ? '取消收藏' : '收藏',
            onClick: (event) => { stop(event); onFavorite(item); },
          }, item.favorite ? '★' : '☆') : null,
          h('button', {
            key: 'more', type: 'button', className: 'dvv-vcard-more', title: '更多操作', 'aria-label': '更多操作',
            onClick: (event) => { stop(event); setMenu((value) => !value); },
          }, '⋯'),
          menu ? h('div', { key: 'menu', className: 'dvv-vcard-menu', onClick: stop }, [
            h('button', { key: 're', type: 'button', className: 'dvv-vcard-mi', onClick: () => { setMenu(false); open(); } }, '重新解析'),
            h('button', { key: 'cp', type: 'button', className: 'dvv-vcard-mi', onClick: () => { setMenu(false); void copyText(String(item.url || ''), '已复制链接'); } }, '复制链接'),
            onFavorite ? h('button', { key: 'fv', type: 'button', className: 'dvv-vcard-mi', onClick: () => { setMenu(false); onFavorite(item); } }, item.favorite ? '取消收藏' : '收藏') : null,
            onRemove ? h('button', { key: 'rm', type: 'button', className: 'dvv-vcard-mi', onClick: () => { setMenu(false); onRemove(item); } }, '删除') : null,
          ].filter(Boolean)) : null,
        ]),
      ].filter(Boolean));
    }

    /** 首页「最近分析」卡片流：最多 10 张，更多去历史抽屉。 */
    function HistoryCards({ items, jobs, activeCount, parseAllBusy, parseAllConfirm, onOpen, onRemove, onFavorite, onOpenAll, onCancelJob, onParseAll }) {
      const all = Array.isArray(items) ? items : [];
      if (!all.length) return null;
      const shown = all.slice(0, HOME_RECENT_LIMIT);
      return h('section', { className: 'dvv-recent dvv-recent-cards dvv-home-recent' }, [
        h('div', { key: 'head', className: 'dvv-recent-head' }, [
          h('span', { key: 't', className: 'dvv-label' }, '最近分析'),
          h('span', { key: 'c', className: 'dvv-note' }, `共 ${all.length} 条 · 最多保留 ${HISTORY_LIMIT} 条`),
          h('div', { key: 's', className: 'dvv-spacer' }),
          onParseAll ? h('button', {
            key: 'parseAll', type: 'button', className: 'dvv-btn dvv-btn-mini',
            'data-danger': parseAllConfirm ? 'true' : undefined, disabled: Boolean(parseAllBusy),
            onClick: () => onParseAll(),
          }, parseAllConfirm ? '确认解析？' : (Number(activeCount) > 0 ? `解析中 ${Number(activeCount)}` : '全部解析')) : null,
          all.length > HOME_RECENT_LIMIT && onOpenAll
            ? h('button', { key: 'more', type: 'button', className: 'dvv-btn dvv-btn-mini', onClick: onOpenAll }, '打开历史查看全部')
            : null,
        ].filter(Boolean)),
        h('div', { key: 'grid', className: 'dvv-cards-grid' }, shown.map((item, index) => h(HistoryCard, {
          key: `${item.docId || item.url || 'item'}-${index}`, item,
          job: jobs && typeof jobs.get === 'function' ? jobs.get(item.docId) : null,
          onOpen, onRemove, onFavorite, onCancelJob,
        }))),
      ]);
    }

    /** 无视频空态时直接铺在主区的历史列表：只展示前 10 条，更多去抽屉。 */
    function HistoryList({ items, jobs, activeCount, parseAllBusy, parseAllConfirm, onOpen, onRemove, onFavorite, onOpenAll, onCancelJob, onParseAll }) {
      const all = Array.isArray(items) ? items : [];
      if (!all.length) return null;
      const shown = all.slice(0, HOME_RECENT_LIMIT);
      return h('section', { className: 'dvv-recent' }, [
        h('div', { key: 'head', className: 'dvv-recent-head' }, [
          h('span', { key: 't', className: 'dvv-label' }, '最近分析'),
          h('span', { key: 'c', className: 'dvv-note' }, `共 ${all.length} 条 · 最多保留 ${HISTORY_LIMIT} 条`),
          h('div', { key: 's', className: 'dvv-spacer' }),
          onParseAll ? h('button', {
            key: 'parseAll', type: 'button', className: 'dvv-btn dvv-btn-mini',
            'data-danger': parseAllConfirm ? 'true' : undefined, disabled: Boolean(parseAllBusy),
            onClick: () => onParseAll(),
          }, parseAllConfirm ? '确认解析？' : (Number(activeCount) > 0 ? `解析中 ${Number(activeCount)}` : '全部解析')) : null,
          all.length > HOME_RECENT_LIMIT && onOpenAll
            ? h('button', { key: 'more', type: 'button', className: 'dvv-btn dvv-btn-mini', onClick: onOpenAll }, '打开历史查看全部')
            : null,
        ].filter(Boolean)),
        h('div', { key: 'list', className: 'dvv-hist-list' }, shown.map((item, index) => h(HistoryRow, {
          key: `${item.docId || item.url || 'item'}-${index}`, item,
          job: jobs && typeof jobs.get === 'function' ? jobs.get(item.docId) : null,
          onOpen, onRemove, onFavorite, onCancelJob,
        }))),
      ]);
    }

    function HistoryDrawer({ items, jobs, error, query, filter, onQuery, onFilter, onOpen, onRemove, onFavorite, onCancelJob, onClear, onClose }) {
      const [confirming, setConfirming] = useState(false);
      const list = Array.isArray(items) ? items : [];
      const needle = String(query ?? '').trim().toLowerCase();
      const favoriteOnly = filter === 'favorite';
      const visible = list.filter((item) => {
        if (favoriteOnly && !item.favorite) return false;
        if (!needle) return true;
        const hay = [item.title, item.author, item.url, item.platform]
          .map((value) => String(value ?? '')).join(' ').toLowerCase();
        return hay.includes(needle);
      });
      return h('div', { className: 'dvv-overlay', 'data-quiet': 'true', onClick: onClose }, h('div', {
        key: 'drawer', className: 'dvv-drawer', onClick: (event) => { if (event && typeof event.stopPropagation === 'function') event.stopPropagation(); },
      }, [
        h('div', { key: 'head', className: 'dvv-drawer-head' }, [
          h('div', { key: 't', className: 'dvv-drawer-title' }, `历史记录${list.length ? ` · ${list.length}` : ''}`),
          h('span', { key: 'limit', className: 'dvv-note' }, `最多保留 ${HISTORY_LIMIT} 条`),
          h('button', { key: 'close', type: 'button', className: 'dvv-btn', onClick: onClose }, t('common.close')),
        ]),
        h('div', { key: 'bar', className: 'dvv-hist-bar' }, [
          h('input', {
            key: 'q', className: 'dvv-search', type: 'text', value: String(query ?? ''),
            placeholder: '搜索标题 / 作者 / 链接', 'aria-label': '搜索历史记录', spellCheck: false,
            onChange: (event) => onQuery(event.target.value),
          }),
          h('div', { key: 'f', className: 'dvv-hist-filters' }, [
            h('button', {
              key: 'all', type: 'button', className: 'dvv-btn dvv-btn-mini',
              'data-active': favoriteOnly ? undefined : 'true', onClick: () => onFilter('all'),
            }, '全部'),
            h('button', {
              key: 'fav', type: 'button', className: 'dvv-btn dvv-btn-mini',
              'data-active': favoriteOnly ? 'true' : undefined, onClick: () => onFilter('favorite'),
            }, '已收藏'),
          ]),
          h('span', { key: 'c', className: 'dvv-hist-count' }, `${visible.length} / ${list.length}`),
        ]),
        h('div', { key: 'body', className: 'dvv-drawer-body' }, [
          error ? h('div', { key: 'err', className: 'dvv-error' }, error) : null,
          visible.length ? visible.map((item, index) => h(HistoryRow, {
            key: `${item.docId || item.url || 'item'}-${index}`, item,
            job: jobs && typeof jobs.get === 'function' ? jobs.get(item.docId) : null,
            onOpen: (picked) => { setConfirming(false); onOpen(picked); },
            onRemove, onFavorite, onCancelJob,
          })) : h('div', { key: 'empty', className: 'dvv-empty-note' },
            list.length
              ? '没有匹配的历史记录'
              : `还没有分析记录。解析过的视频会出现在这里，最多保留 ${HISTORY_LIMIT} 条。`),
        ].filter(Boolean)),
        h('div', { key: 'foot', className: 'dvv-drawer-foot' }, [
          h('button', {
            key: 'clear', type: 'button', className: 'dvv-btn', disabled: !list.length,
            'data-danger': confirming ? 'true' : undefined,
            onClick: () => { if (!confirming) { setConfirming(true); return; } setConfirming(false); onClear(); },
          }, confirming ? '确认清空？' : '清空历史'),
          confirming ? h('button', { key: 'cancel', type: 'button', className: 'dvv-btn', onClick: () => setConfirming(false) }, t('common.cancel')) : null,
        ].filter(Boolean)),
      ]));
    }

    /* ---------------------------------------------------- 设置：本地语音转写 */

    /** 设置里的小数字输入：失焦 / 回车时提交，空值或越界会被夹紧。 */
    function AsrNumberField({ label, value, min, max, hint, onCommit }) {
      const [draft, setDraft] = useState(String(value ?? 0));
      useEffect(() => { setDraft(String(value ?? 0)); }, [value]);
      const commit = () => {
        const number = Number(draft);
        const fallback = Number(value) || 0;
        const next = Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
        setDraft(String(next));
        if (next !== Number(value ?? 0)) onCommit(next);
      };
      return h('label', { className: 'dvv-asr-field' }, [
        h('span', { key: 'l', className: 'dvv-label' }, label),
        h('input', {
          key: 'i', className: 'dvv-input dvv-input-sm', type: 'number', min, max, value: draft,
          onChange: (event) => setDraft(event.target.value),
          onBlur: commit,
          onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); commit(); } },
        }),
        hint ? h('span', { key: 'h', className: 'dvv-note' }, hint) : null,
      ].filter(Boolean));
    }

    /**
     * 视觉模型输入框：留空表示用会话默认模型；blur/Enter 时提交，空串就是清空。
     */
    function VisionModelField({ value, onCommit }) {
      const [draft, setDraft] = useState(String(value ?? ''));
      useEffect(() => { setDraft(String(value ?? '')); }, [value]);
      const commit = () => {
        const next = String(draft ?? '').trim();
        setDraft(next);
        if (next !== String(value ?? '')) onCommit(next);
      };
      return h('input', {
        className: 'dvv-input', type: 'text', value: draft, placeholder: VISION_MODEL_PLACEHOLDER,
        'aria-label': t('asr.visionModel'), spellCheck: false,
        onChange: (event) => setDraft(event.target.value),
        onBlur: commit,
        onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); commit(); } },
      });
    }

    /**
     * 设置里的「本地语音转写」区块：开关 / 引擎 / 线程数 / 时长上限 / 保留音频 /
     * 本机组件与模型路径 / host 返回的安装提示。改任一设置都会立即 POST 生效。
     */

    /**
     * 一行可编辑路径：用于本机组件可执行文件与模型文件。
     * 输入框留空 = 使用 host 默认路径；点「保存路径」才提交。
     */
    function AsrPathRow({ label, value, placeholder, saving, onSave }) {
      const [draft, setDraft] = useState(String(value ?? ''));
      useEffect(() => { setDraft(String(value ?? '')); }, [value]);
      const commit = () => {
        const next = String(draft ?? '').trim();
        setDraft(next);
        if (next !== String(value ?? '')) onSave(next);
      };
      return h('div', { className: 'dvv-path-row' }, [
        h('span', { key: 'l', className: 'dvv-label dvv-path-label' }, label),
        h('input', {
          key: 'i', className: 'dvv-input dvv-path-input', type: 'text', value: draft,
          placeholder, spellCheck: false,
          onChange: (event) => setDraft(event.target.value),
          onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); commit(); } },
        }),
        h('button', {
          key: 'b', type: 'button', className: 'dvv-btn dvv-btn-sm', disabled: Boolean(saving), onClick: commit,
        }, t('asr.comp.save')),
      ]);
    }

    /**
     * 模型卡片：Whisper / SenseVoice 的文件路径、大小与下载按钮（SSE 进度）。
     */
    function AsrModelsBlock({ models, error, downloading, saving, onDownload, onCancel, onSavePath }) {
      const uiEn = activeUiLang === 'en';
      const modelLabel = (id, meta) => {
        const label = String((meta && meta.label) || '');
        if (!uiEn || !/[㐀-鿿]/.test(label)) return label || String(id);
        return id === 'sensevoice' ? t('asr.modelSenseVoice') : t('asr.modelWhisper');
      };
      const rows = [h('div', { key: 'head', className: 'dvv-asr-head' }, h('span', { className: 'dvv-label' }, t('asr.models.title')))];
      if (!models) {
        rows.push(h('div', { key: 'loading', className: 'dvv-note' }, error ? t('error.model-load', { message: error }) : t('asr.models.loading')));
        return h('div', { className: 'dvv-model-box' }, rows);
      }
      const list = ['whisper', 'sensevoice'].filter((id) => models[id]).map((id) => {
        const meta = models[id] || {};
        const files = Array.isArray(meta.files) ? meta.files : [];
        const busy = downloading && downloading.id === id && downloading.loading;
        const rawPercent = busy ? downloading.percent : null;
        const percent = rawPercent === null || rawPercent === undefined || rawPercent === '' ? null
          : (Number.isFinite(Number(rawPercent)) ? Math.max(0, Math.min(100, Number(rawPercent))) : null);
        const exists = files.some((file) => file && file.exists);
        const fileRows = files.map((file) => {
          const label = file.key === 'sensevoiceTokensPath' ? t('asr.models.tokens') : t('asr.models.path');
          const size = fmtBytes(file.expectedBytes);
          return h('div', { key: `f-${file.key}`, className: 'dvv-model-file' }, [
            h('div', { key: 'k', className: 'dvv-label' }, `${label}${size ? ` · ${size}` : ''}${file.exists ? '' : `（${t('asr.models.missing')}）`}`),
            h(AsrPathRow, {
              key: 'p', value: '', placeholder: String(file.path || t('asr.comp.placeholder')),
              saving: Boolean(saving),
              onSave: (text) => onSavePath(file.key, text),
            }),
          ]);
        });
        return h('div', { key: `m-${id}`, className: 'dvv-model-card' }, [
          h('div', { key: 'h', className: 'dvv-model-head' }, [
            h('span', { key: 't', className: 'dvv-label' }, modelLabel(id, meta)),
            h('span', {
              key: 's', className: 'dvv-mini', 'data-ok': meta.available ? 'true' : 'false',
            }, meta.available ? t('asr.models.ready') : t('asr.models.missing')),
            h('div', { key: 'sp', className: 'dvv-actions-spacer' }),
            busy
              ? h('button', { key: 'c', type: 'button', className: 'dvv-btn dvv-btn-sm', onClick: () => onCancel() }, t('asr.models.cancel'))
              : h('button', {
                  key: 'd', type: 'button', className: 'dvv-btn dvv-btn-sm dvv-btn-primary',
                  onClick: () => onDownload(id, exists),
                }, exists ? t('asr.models.redownload') : t('asr.models.download')),
          ]),
          ...fileRows,
          busy ? h('div', { key: 'p', className: 'dvv-model-progress' }, [
            h('span', { key: 'l', className: 'dvv-note' }, `${downloading.phase || t('asr.models.downloading')}${percent === null ? '' : ` ${Math.round(percent)}%`}`),
            h(AsrProgress, { key: 'b', percent }),
          ]) : null,
        ].filter(Boolean));
      });
      rows.push(h('div', { key: 'cards', className: 'dvv-model-cards' }, list));
      return h('div', { className: 'dvv-model-box' }, rows);
    }

    /** 按平台给出可复制的安装命令与下载提示。 */
    function AsrInstallBlock({ platform, onCopied }) {
      const isWin = /win/i.test(String(platform || ''));
      const commands = isWin
        ? ['winget install Gyan.FFmpeg', 'winget install yt-dlp.yt-dlp']
        : ['brew install ffmpeg yt-dlp whisper.cpp'];
      const notes = isWin
        ? ['https://github.com/ggml-org/whisper.cpp/releases · whisper-bin-x64.zip', 'https://github.com/k2-fsa/sherpa-onnx/releases']
        : ['https://github.com/k2-fsa/sherpa-onnx/releases'];
      const copy = (text) => {
        void copyText(text).then((ok) => { if (ok) onCopied && onCopied(); });
      };
      const rows = [h('div', { key: 'head', className: 'dvv-asr-head' }, h('span', { className: 'dvv-label' }, t('asr.install.title')))];
      rows.push(h('div', { key: 'hint', className: 'dvv-note' }, isWin ? t('asr.install.winHint') : t('asr.install.macHint')));
      commands.forEach((command, index) => {
        rows.push(h('div', { key: `cmd-${index}`, className: 'dvv-cmd-row' }, [
          h('code', { key: 'c', className: 'dvv-cmd' }, command),
          h('button', { key: 'b', type: 'button', className: 'dvv-btn dvv-btn-sm', onClick: () => copy(command) }, t('asr.install.copy')),
        ]));
      });
      if (isWin) {
        rows.push(h('div', { key: 'w-note', className: 'dvv-note' }, t('asr.install.whisperWin')));
        rows.push(h('div', { key: 's-note', className: 'dvv-note' }, t('asr.install.sherpaWin')));
      } else {
        rows.push(h('div', { key: 's-note', className: 'dvv-note' }, t('asr.install.sherpaMac')));
      }
      notes.forEach((note, index) => {
        rows.push(h('div', { key: `url-${index}`, className: 'dvv-note dvv-mono' }, note));
      });
      return h('div', { className: 'dvv-install-box' }, rows);
    }

    /** 首页「环境准备」提示卡：本地转写没就绪时引导去设置，可手动关闭。 */
    function SetupCard({ onOpen, onDismiss, onInstallAll, onCancelInstall, installing }) {
      const busy = Boolean(installing && installing.loading);
      const percent = busy && Number.isFinite(installing.percent) ? installing.percent : null;
      const phase = busy ? String(installing.phase || t('asr.comp.installing')) : '';
      return h('div', { className: 'dvv-setup-card' }, [
        h('div', { key: 'main', className: 'dvv-setup-main' }, [
          h('div', { key: 't', className: 'dvv-label' }, t('setup.title')),
          h('div', { key: 'b', className: 'dvv-note' }, t('setup.body')),
          busy
            ? h('div', { key: 'prog', className: 'dvv-setup-progress' }, [
                h(AsrProgress, { key: 'bar', percent }),
                h('div', { key: 'row', className: 'dvv-install-line' }, [
                  h('span', { key: 'p', className: 'dvv-note' }, percent === null ? phase : `${phase} · ${Math.round(percent)}%`),
                  h('button', { key: 'c', type: 'button', className: 'dvv-btn dvv-btn-sm', onClick: onCancelInstall }, t('common.cancel')),
                ]),
              ])
            : h('div', { key: 'go', className: 'dvv-setup-actions' }, [
                h('button', { key: 'a', type: 'button', className: 'dvv-btn dvv-btn-sm dvv-btn-primary', onClick: onInstallAll }, t('setup.installAll')),
                h('button', { key: 'g', type: 'button', className: 'dvv-btn dvv-btn-sm', onClick: onOpen }, t('setup.go')),
              ]),
        ]),
        h('button', {
          key: 'x', type: 'button', className: 'dvv-btn dvv-btn-sm dvv-setup-close',
          title: t('setup.dismiss'), 'aria-label': t('setup.dismiss'), onClick: onDismiss,
        }, '×'),
      ]);
    }

    function AsrSection({ asr, saving, note, error, onConfig, onRefresh, models, modelsError, downloading, onDownloadModel, onCancelDownload, onCopied, plan, planError, installing, installError, onCopyDiagnostics, onInstallAll, onInstall, onCancelInstall }) {
      if (!asr) {
        return h('div', { className: 'dvv-asr-box' }, [
          h('div', { key: 't', className: 'dvv-label' }, t('asr.title')),
          h('div', { key: 'e', className: 'dvv-note' }, error ? t('asr.loadError', { message: error }) : t('asr.loading')),
        ]);
      }
      const config = asr.config || {};
      const tools = asr.tools || {};
      const modelsInfo = asr.models || {};
      const engines = asr.engines || {};
      const hints = (Array.isArray(asr.hints) ? asr.hints : []).filter(Boolean);
      const uiEn = activeUiLang === 'en';
      const hasCjk = (text) => /[\u3400-\u9fff]/.test(String(text || ''));
      const safeText = (text, fallbackKey) => {
        const value = String(text || '').trim();
        if (!value) return '';
        return uiEn && hasCjk(value) ? t(fallbackKey) : value;
      };
      const engineKeys = { auto: 'asr.engineAuto', whisper: 'asr.engineWhisper', sensevoice: 'asr.engineSenseVoice' };
      const engineName = (key) => (engineKeys[key] ? t(engineKeys[key]) : String(key));
      const engineLabel = (key) => `${engineName(key)}${engines[key] && engines[key].available === false ? t('asr.engineNotReady') : ''}`;
      const frameModes = [
        ['auto', 'asr.frameAuto', 'asr.frameAutoDesc'],
        ['ocr', 'asr.frameOcr', 'asr.frameOcrDesc'],
        ['vision', 'asr.frameVision', 'asr.frameVisionDesc'],
      ];
      const frameName = (key) => {
        const item = frameModes.filter((entry) => entry[0] === key)[0];
        return item ? t(item[1]) : String(key);
      };
      const rows = [
        h('div', { key: 'head', className: 'dvv-asr-head' }, [
          h('span', { key: 't', className: 'dvv-label' }, t('asr.title')),
          saving ? h('span', { key: 'saving', className: 'dvv-note' }, t('asr.saving')) : null,
        ].filter(Boolean)),
        h('div', { key: 'privacy', className: 'dvv-asr-privacy' }, t('asr.privacy')),
      ];
      if (asr.ready === false) {
        rows.push(h('div', { key: 'miss', className: 'dvv-warn' }, t('asr.notReady', { reason: uiEn ? t('asr.notReadyFallback') : (hints[0] || t('asr.notReadyFallback')) })));
      }
      if (asr.downloadReady === false) rows.push(h('div', { key: 'dl', className: 'dvv-note' }, t('asr.downloadNote')));
      rows.push(h('label', { key: 'enabled', className: 'dvv-check' }, [
        h('input', { key: 'c', type: 'checkbox', checked: Boolean(asr.enabled), onChange: () => onConfig({ enabled: !asr.enabled }) }),
        h('span', { key: 't' }, asr.enabled ? t('asr.enabledOn') : t('asr.enabledOff')),
      ]));
      rows.push(h('label', { key: 'auto', className: 'dvv-check' }, [
        h('input', {
          key: 'c', type: 'checkbox', checked: config.autoTranscribe !== false,
          onChange: () => onConfig({ autoTranscribe: config.autoTranscribe === false }),
        }),
        h('span', { key: 't' }, t('asr.autoCheck')),
      ]));
      rows.push(h('label', { key: 'cross', className: 'dvv-check' }, [
        h('input', {
          key: 'c', type: 'checkbox', checked: config.crossCheck !== false,
          onChange: () => onConfig({ crossCheck: config.crossCheck === false }),
        }),
        h('span', { key: 't' }, t('asr.crossCheck')),
      ]));
      rows.push(h('div', { key: 'cross-note', className: 'dvv-note' }, t('asr.crossNote')));
      const ocr = asr.ocr || {};
      const ocrReason = ocr.reason ? safeText(ocr.reason, 'asr.ocrFallbackReason') : '';
      rows.push(h('label', { key: 'ocr', className: 'dvv-check' }, [
        h('input', {
          key: 'c', type: 'checkbox', checked: config.ocrFallback !== false,
          onChange: () => onConfig({ ocrFallback: config.ocrFallback === false }),
        }),
        h('span', { key: 't' }, ocr.available ? t('asr.ocrAvailable') : t('asr.ocrUnavailable', { reason: ocrReason ? ` · ${ocrReason}` : '' })),
      ]));
      rows.push(h('div', { key: 'ocr-numbers', className: 'dvv-asr-grid' }, [
        h(AsrNumberField, {
          key: 'ocr-interval', label: t('asr.ocrInterval'), value: config.ocrIntervalSeconds ?? 8, min: 3, max: 60,
          hint: t('asr.ocrIntervalHint'), onCommit: (number) => onConfig({ ocrIntervalSeconds: number }),
        }),
        h(AsrNumberField, {
          key: 'ocr-frames', label: t('asr.ocrFrames'), value: config.ocrMaxFrames ?? 120, min: 20, max: 240,
          hint: t('asr.ocrFramesHint'), onCommit: (number) => onConfig({ ocrMaxFrames: number }),
        }),
      ]));
      rows.push(h('div', { key: 'ocr-privacy', className: 'dvv-note' }, t('asr.ocrPrivacy')));

      // 「画面理解」子区块：没有可用文字时，用视觉模型看抽样画面（图片会离开本机）。
      const vision = asr.vision || {};
      const visionConfig = vision.config || {};
      const frameMode = String(config.frameMode || visionConfig.frameMode || 'auto');
      const visionMode = String(vision.mode || frameMode);
      const visionMaxFrames = config.visionMaxFrames ?? visionConfig.visionMaxFrames ?? 48;
      const visionModelValue = String(config.visionModel ?? visionConfig.visionModel ?? '');
      const candidates = Array.isArray(vision.candidates) ? vision.candidates : [];
      const candidateLabels = candidates
        .map((item) => (typeof item === 'string' ? item : String((item && (item.routeLabel || item.label || item.model)) || '')))
        .filter(Boolean)
        .filter((label) => !uiEn || !hasCjk(label));
      rows.push(h('div', { key: 'vision-head', className: 'dvv-label' }, t('asr.visionTitle')));
      rows.push(h('div', { key: 'vision-mode', className: 'dvv-vseg', role: 'group', 'aria-label': t('asr.visionMode') },
        frameModes.map(([key, labelKey, descKey]) => h('button', {
          key, type: 'button', className: 'dvv-vseg-btn',
          'data-active': frameMode === key ? 'true' : undefined,
          'aria-pressed': frameMode === key ? 'true' : 'false',
          title: t(descKey),
          onClick: () => onConfig({ frameMode: key }),
        }, t(labelKey)))));
      const frameDesc = () => { const item = frameModes.filter((entry) => entry[0] === frameMode)[0] || frameModes[0]; return t(item[2]); };
      rows.push(h('div', { key: 'vision-mode-desc', className: 'dvv-note' }, frameDesc()));
      if (vision.available) {
        const route = safeText(vision.routeLabel || [vision.provider, vision.model].filter(Boolean).join('/'), 'asr.unnamedModel') || t('asr.unnamedModel');
        const actual = visionMode && visionMode !== frameMode ? t('asr.visionActual', { mode: frameName(visionMode) }) : '';
        rows.push(h('div', { key: 'vision-state', className: 'dvv-cap' }, [
          h('span', { key: 'd', className: 'dvv-cap-dot', 'data-ok': 'true' }),
          h('span', { key: 't', className: 'dvv-cap-text' }, t('asr.visionReady', { route, actual })),
        ]));
      } else {
        const reason = safeText(vision.reason, 'asr.visionFallbackReason') || t('asr.visionFallbackReason');
        const list = candidateLabels.slice(0, 2).join(uiEn ? ', ' : '、');
        rows.push(h('div', { key: 'vision-state', className: 'dvv-warn' },
          [t('asr.visionUnavailable', { reason }), list ? t('asr.visionTry', { list }) : ''].filter(Boolean).join(uiEn ? '; ' : '；')));
      }
      if (vision.supportsImage === false) {
        rows.push(h('div', { key: 'vision-image', className: 'dvv-note' }, t('asr.visionNoImage')));
      }
      rows.push(h('div', { key: 'vision-model', className: 'dvv-asr-field' }, [
        h('span', { key: 'l', className: 'dvv-label' }, t('asr.visionModel')),
        h(VisionModelField, { key: 'i', value: visionModelValue, onCommit: (text) => onConfig({ visionModel: text }) }),
        h('span', { key: 'h', className: 'dvv-note' }, t('asr.visionModelHint')),
      ]));
      rows.push(h('div', { key: 'vision-numbers', className: 'dvv-asr-grid' }, [
        h(AsrNumberField, {
          key: 'vision-frames', label: t('asr.visionFrames'), value: visionMaxFrames, min: 8, max: 160,
          hint: t('asr.visionFramesHint'), onCommit: (number) => onConfig({ visionMaxFrames: number }),
        }),
      ]));
      rows.push(h('div', { key: 'vision-privacy', className: 'dvv-note' }, t('asr.visionPrivacy')));
      rows.push(h('div', { key: 'engine', className: 'dvv-asr-row' }, [
        h('span', { key: 'l', className: 'dvv-label' }, t('asr.engine')),
        h('select', {
          key: 's', className: 'dvv-select', value: String(asr.engine || 'auto'), 'aria-label': t('asr.engine'),
          onChange: (event) => onConfig({ engine: event.target.value }),
        }, ['auto', 'whisper', 'sensevoice'].map((key) => h('option', {
          key, value: key, disabled: Boolean(engines[key] && engines[key].available === false),
        }, engineName(key)))),
        h('span', { key: 'cur', className: 'dvv-note' }, t('asr.engineCurrent', { engine: asr.activeEngine ? engineLabel(asr.activeEngine) : t('asr.engineUnknown') })),
      ]));
      rows.push(h('div', { key: 'numbers', className: 'dvv-asr-grid' }, [
        h(AsrNumberField, {
          key: 'threads', label: t('asr.threads'), value: config.threads ?? 0, min: 0, max: 32,
          hint: t('asr.threadsHint'), onCommit: (number) => onConfig({ threads: number }),
        }),
        h(AsrNumberField, {
          key: 'seconds', label: t('asr.maxSeconds'), value: config.maxSeconds ?? 0, min: 0, max: 7200,
          hint: t('asr.maxSecondsHint'), onCommit: (number) => onConfig({ maxSeconds: number }),
        }),
      ]));
      rows.push(h('label', { key: 'keep', className: 'dvv-check' }, [
        h('input', { key: 'c', type: 'checkbox', checked: Boolean(config.keepAudio), onChange: () => onConfig({ keepAudio: !config.keepAudio }) }),
        h('span', { key: 't' }, t('asr.keepAudio')),
      ]));
      const isWinPlatform = /win/i.test(String(tools.platform || ''));
      const whisperEntry = (plan && Array.isArray(plan.plan) ? plan.plan : []).find((item) => item && item.id === 'whisper') || null;
      const whisperVariants = Array.isArray(whisperEntry?.variants) ? whisperEntry.variants : [];
      const whisperBackendValue = String(config.whisperBackend || 'auto');
      const gpus = Array.isArray(plan?.gpus) ? plan.gpus.filter(Boolean) : [];
      const suggestedBackend = String(plan?.suggested || '');
      const backendLabel = (id) => {
        const keys = { cpu: 'asr.comp.backendCpu', 'cuda-12.4': 'asr.comp.backendCuda124', 'cuda-11.8': 'asr.comp.backendCuda118', 'cuda-13.5': 'asr.comp.backendCuda135', opencl: 'asr.comp.backendOpencl' };
        if (keys[id]) return t(keys[id]);
        const variant = whisperVariants.find((item) => item && item.id === id);
        return variant ? String(variant.label || id) : String(id);
      };
      const installList = plan && Array.isArray(plan.plan) ? plan.plan : [];
      const planEntry = (key) => installList.find((item) => item && item.id === key) || null;
      const busyId = installing && installing.loading ? String(installing.id || '') : '';
      const installProgress = (key) => {
        const percent = Number.isFinite(installing.percent) ? installing.percent : null;
        const phase = String(installing.phase || t('asr.comp.installing'));
        return h('div', { key: `inst-${key}`, className: 'dvv-install-line' }, [
          h(AsrProgress, { key: 'bar', percent }),
          h('span', { key: 'p', className: 'dvv-note' }, percent === null ? phase : `${phase} · ${Math.round(percent)}%`),
          h('button', { key: 'c', type: 'button', className: 'dvv-btn dvv-btn-sm', onClick: onCancelInstall }, t('common.cancel')),
        ]);
      };
      rows.push(h('div', { key: 'tools-head', className: 'dvv-asr-head' }, [
        h('span', { key: 't', className: 'dvv-label' }, t('asr.comp.title')),
        h('span', { key: 'sp', className: 'dvv-asr-spacer' }),
        h('button', {
          key: 'all', type: 'button', className: 'dvv-btn dvv-btn-sm',
          disabled: Boolean(busyId),
          onClick: () => { if (onInstallAll) onInstallAll(whisperBackendValue); },
        }, t('asr.comp.all')),
        h('button', { key: 'r', type: 'button', className: 'dvv-btn dvv-btn-sm', onClick: () => { if (onRefresh) onRefresh(); } }, t('asr.comp.refresh')),
      ]));
      if (busyId === 'all') rows.push(installProgress('all'));
      if (planError) rows.push(h('div', { key: 'plan-error', className: 'dvv-note' }, String(planError)));
      if (installError) {
        rows.push(h('div', { key: 'install-error', className: 'dvv-actions' }, [
          h('span', { key: 'e', className: 'dvv-error' }, activeUiLang === 'en' ? t('asr.install.failedGeneric') : String(installError)),
          onCopyDiagnostics
            ? h('button', { key: 'd', type: 'button', className: 'dvv-btn dvv-btn-sm', onClick: () => onCopyDiagnostics() }, t('asr.install.diagnostics'))
            : null,
        ].filter(Boolean)));
      }
      ASR_BINARIES.forEach(([key, labelKey, configKey]) => {
        const tool = tools[key] || {};
        const available = Boolean(tool.available);
        const entry = planEntry(key);
        const busy = busyId === key;
        const cells = [
          h('span', { key: 'd', className: 'dvv-cap-dot', 'data-ok': available ? 'true' : 'false' }),
          h('span', { key: 'l', className: 'dvv-label dvv-path-label' }, `${t(labelKey)} · ${available ? t('asr.comp.available') : t('asr.comp.missing')}`),
          h(AsrPathRow, {
            key: 'p', value: String(config[configKey] || ''), placeholder: String(tool.path || t('asr.comp.placeholder')),
            saving: Boolean(saving), onSave: (text) => onConfig({ [configKey]: text }),
          }),
        ];
        if (!available && entry && !busy) {
          const isBrew = entry.method === 'brew';
          cells.push(h('button', {
            key: 'inst', type: 'button', className: 'dvv-btn dvv-btn-sm',
            disabled: Boolean(busyId) || Boolean(saving),
            title: isBrew ? t('asr.comp.brewHint') : '',
            onClick: () => { if (onInstall) onInstall(key, whisperBackendValue); },
          }, isBrew ? t('asr.comp.brewInstall') : t('asr.comp.install')));
        }
        rows.push(h('div', { key: `tool-${key}`, className: 'dvv-path-line' }, cells));
        if (!available && entry && entry.method === 'brew' && !busy) {
          rows.push(h('div', { key: `brew-${key}`, className: 'dvv-note' }, t('asr.comp.brewHint')));
        }
        if (busy) rows.push(installProgress(key));
        if (key === 'whisper' && isWinPlatform && whisperVariants.length > 0) {
          rows.push(h('div', { key: 'whisper-backend', className: 'dvv-asr-row' }, [
            h('span', { key: 'l', className: 'dvv-label' }, t('asr.comp.whisperBackend')),
            h('select', {
              key: 's', className: 'dvv-select', value: whisperBackendValue, 'aria-label': t('asr.comp.whisperBackend'),
              onChange: (event) => { if (onConfig) onConfig({ whisperBackend: String(event.target.value) }); },
            }, [
              h('option', { key: 'auto', value: 'auto' }, t('asr.comp.whisperAuto')),
              ...whisperVariants.map((variant) => h('option', {
                key: variant.id, value: variant.id, title: String(variant.note || ''),
              }, backendLabel(variant.id))),
            ]),
            h('span', { key: 'cur', className: 'dvv-note' }, gpus.length
              ? t('asr.comp.gpuDetected', { gpus: gpus.join(' / ') })
              : t('asr.comp.gpuNone')),
          ]));
          if (suggestedBackend) {
            rows.push(h('div', { key: 'whisper-suggest', className: 'dvv-note' }, t('asr.comp.gpuSuggested', { backend: backendLabel(suggestedBackend) })));
          }
          rows.push(h('div', { key: 'whisper-hint', className: 'dvv-note' }, t('asr.comp.whisperHint')));
        }
        if (key === 'whisper' && !isWinPlatform) {
          rows.push(h('div', { key: 'whisper-backend-mac', className: 'dvv-asr-row' }, [
            h('span', { key: 'l', className: 'dvv-label' }, t('asr.comp.whisperBackend')),
            h('span', { key: 'v', className: 'dvv-note' }, t('asr.comp.whisperBackendMac')),
          ]));
          rows.push(h('div', { key: 'whisper-backend-winonly', className: 'dvv-note' }, t('asr.comp.whisperBackendWinOnly')));
        }
      });
      rows.push(h(AsrModelsBlock, {
        key: 'model-cards', models: models || null, error: modelsError || '',
        downloading: downloading || null, saving: Boolean(saving),
        onDownload: (id, force) => { if (onDownloadModel) onDownloadModel(id, force); },
        onCancel: () => { if (onCancelDownload) onCancelDownload(); },
        onSavePath: (configKey, text) => onConfig({ [configKey]: text }),
      }));
      rows.push(h(AsrInstallBlock, {
        key: 'install', platform: String(tools.platform || ''),
        onCopied: () => { if (onCopied) onCopied(); },
      }));
      const hintLines = uiEn ? [t('asr.hintGeneric')] : hints;
      hintLines.forEach((hint, index) => {
        rows.push(h('div', { key: `hint-${index}`, className: 'dvv-note' }, `${t('asr.hintPrefix')}${hint}`));
      });
      if (note) rows.push(h('div', { key: 'note', className: 'dvv-note' }, note));
      if (error) rows.push(h('div', { key: 'error', className: 'dvv-error' }, error));
      return h('div', { className: 'dvv-asr-box' }, rows);
    }

    /* -------------------------------------------------------------- 设置弹层 */

    const STORAGE_KIND_KEYS = {
      assets: 'settings.kind.assets',
      storyboards: 'settings.kind.storyboards',
      transcripts: 'settings.kind.transcripts',
      analyses: 'settings.kind.analyses',
      outlines: 'settings.kind.outlines',
      translations: 'settings.kind.translations',
      models: 'settings.kind.models',
      tools: 'settings.kind.tools',
    };

    function StorageSection({ storage, loading, error, busy, onRefresh, onClear, onPrune }) {
      const [confirm, setConfirm] = useState('');
      const kinds = storage && Array.isArray(storage.kinds) ? storage.kinds : [];
      const readonly = storage && Array.isArray(storage.readonly) ? storage.readonly : [];
      const rows = [];
      kinds.forEach((item) => {
        const confirmed = confirm === item.id;
        const clearing = busy === item.id;
        rows.push(h('div', { key: `st-${item.id}`, className: 'dvv-storage-row' }, [
          h('span', { key: 'l', className: 'dvv-label' }, t(STORAGE_KIND_KEYS[item.id] || 'settings.storageTitle')),
          h('span', { key: 's', className: 'dvv-note' }, `${fmtBytes(item.bytes || 0)} · ${t('settings.storageFiles', { n: item.files || 0 })}`),
          h('button', {
            key: 'b', type: 'button', className: 'dvv-btn dvv-btn-sm', disabled: Boolean(busy) || clearing,
            onClick: () => {
              if (confirmed) { setConfirm(''); if (onClear) onClear(item.id); return; }
              setConfirm(item.id);
              setTimeout(() => setConfirm((cur) => (cur === item.id ? '' : cur)), 3000);
            },
          }, clearing ? t('common.clearing') : confirmed ? t('settings.storageConfirm') : t('settings.storageClear')),
        ]));
      });
      readonly.forEach((item) => {
        rows.push(h('div', { key: `st-${item.id}`, className: 'dvv-storage-row' }, [
          h('span', { key: 'l', className: 'dvv-label' }, t(STORAGE_KIND_KEYS[item.id] || item.id)),
          h('span', { key: 's', className: 'dvv-note' }, `${fmtBytes(item.bytes || 0)} · ${t('settings.storageKeep')}`),
        ]));
      });
      const total = storage ? Number(storage.totalBytes || 0) : 0;
      const confirmAll = confirm === 'all';
      return h('div', { key: 'storage', className: 'dvv-field' }, [
        h('div', { key: 'head', className: 'dvv-asr-head' }, [
          h('span', { key: 't', className: 'dvv-label' }, t('settings.storageTitle')),
          h('span', { key: 'sp', className: 'dvv-asr-spacer' }),
          h('button', { key: 'r', type: 'button', className: 'dvv-btn dvv-btn-sm', disabled: Boolean(busy), onClick: () => { if (onRefresh) onRefresh(); } }, t('common.refresh')),
          h('button', {
            key: 'p', type: 'button', className: 'dvv-btn dvv-btn-sm', disabled: Boolean(busy),
            onClick: () => { if (onPrune) onPrune(); },
          }, busy === 'prune' ? t('common.clearing') : t('settings.storagePrune')),
          h('button', {
            key: 'all', type: 'button', className: 'dvv-btn dvv-btn-sm', disabled: Boolean(busy) || !kinds.length,
            onClick: () => {
              if (confirmAll) { setConfirm(''); if (onClear) onClear('all'); return; }
              setConfirm('all');
              setTimeout(() => setConfirm((cur) => (cur === 'all' ? '' : cur)), 3000);
            },
          }, busy === 'all' ? t('common.clearing') : confirmAll ? t('settings.storageConfirm') : t('settings.storageAll')),
        ]),
        h('div', { key: 'desc', className: 'dvv-note' }, t('settings.storageDesc')),
        loading ? h('div', { key: 'loading', className: 'dvv-note' }, t('common.loading')) : null,
        error ? h('div', { key: 'err', className: 'dvv-note dvv-error' }, String(error)) : null,
        ...rows,
        h('div', { key: 'total', className: 'dvv-note' }, t('settings.storageTotal', { size: fmtBytes(total) })),
      ].filter(Boolean));
    }

    function SettingsModal({ status, cookie, saving, note, onCookie, onSave, onClear, onClose, onRefresh, asr, asrSaving, asrNote, asrError, onAsrConfig, doc, onClearAnalysis, onClearChat, lang, onLang, asrModels, asrModelsError, modelDownloading, onDownloadModel, onCancelDownload, onRefreshAsr, asrPlan, installPlanError, installJob, installError, onCopyDiagnostics, onInstallComponent, onCancelInstall, storage, storageLoading, storageError, storageBusy, onRefreshStorage, onClearStorage, onPruneStorage, ytCookie, ytCookieFile, ytSaving, ytNote, onYtCookie, onYtCookieFile, onSaveYoutube, onClearYoutube }) {
      // 「清空本视频分析缓存」的二次确认只影响当前打开的视频。
      const [confirmCache, setConfirmCache] = useState(false);
      const model = status && status.model ? `${status.model.provider ?? '?'} · ${status.model.model ?? '?'}` : '未获取到（插件主机可能还没就绪）';
      const biliCookie = Boolean(status && status.bilibili && status.bilibili.cookie);
      return h('div', { className: 'dvv-overlay', onClick: onClose }, h('div', {
        key: 'modal', className: 'dvv-modal', role: 'dialog', 'aria-modal': 'true', onClick: (event) => { if (event && typeof event.stopPropagation === 'function') event.stopPropagation(); },
      }, [
        h('div', { key: 'head', className: 'dvv-drawer-head' }, [
          h('div', { key: 't', className: 'dvv-drawer-title' }, t('settings.title')),
          h('button', { key: 'refresh', type: 'button', className: 'dvv-btn', onClick: onRefresh }, t('common.refresh')),
          h('button', { key: 'close', type: 'button', className: 'dvv-btn', onClick: onClose }, t('common.close')),
        ]),
        h('div', { key: 'body', className: 'dvv-drawer-body' }, [
          h('div', { key: 'lang', className: 'dvv-field' }, [
            h('div', { key: 'l', className: 'dvv-label' }, t('settings.language')),
            h('div', { key: 'opts', className: 'dvv-actions' }, LANG_OPTIONS.map(([value, key]) => h('button', {
              key: value, type: 'button', className: 'dvv-btn',
              'data-active': String(lang || 'auto') === value ? 'true' : undefined,
              onClick: () => { if (typeof onLang === 'function') onLang(value); },
            }, t(key)))),
          ]),
          h('div', { key: 'status', className: 'dvv-status-box' }, [
            h('div', { key: 'model', className: 'dvv-kv' }, [h('span', { key: 'l', className: 'dvv-label' }, t('settings.model')), h('span', { key: 'v' }, model)]),
            h('div', { key: 'cookie', className: 'dvv-kv' }, [
              h('span', { key: 'l', className: 'dvv-label' }, t('settings.cookie')),
              h('span', { key: 'v' }, biliCookie ? t('settings.cookieSet') : t('settings.cookieUnset')),
            ]),
            status && status.version ? h('div', { key: 'ver', className: 'dvv-note' }, `dsh-video v${status.version}`) : null,
          ].filter(Boolean)),
          h('div', { key: 'field', className: 'dvv-field' }, [
            h('div', { key: 'l', className: 'dvv-label' }, 'B 站 Cookie（SESSDATA）'),
            h('textarea', {
              key: 't', className: 'dvv-textarea', value: cookie,
              placeholder: biliCookie
                ? '已保存。留空保存表示不修改；要清除请点「清除」。'
                : '浏览器 F12 → Application → Cookies → bilibili.com，复制 SESSDATA 的「值」贴进来即可（只给值、SESSDATA=xxx、整段 document.cookie 三种都认）',
              onChange: (event) => onCookie(event.target.value),
            }),
            h('div', { key: 'h', className: 'dvv-note' }, 'B 站读 AI 字幕、官方总结需要登录态；只粘 SESSDATA 的值也可以，插件会自动补上名字。YouTube 不需要这个 Cookie。凭证只写在本机 ~/.dsh/video-credentials.json（权限 600）。'),
          ]),
          h('div', { key: 'actions', className: 'dvv-actions' }, [
            h('button', { key: 'save', type: 'button', className: 'dvv-btn', 'data-primary': 'true', disabled: saving, onClick: () => onSave(cookie) }, saving ? t('common.saving') : t('common.save')),
            h('button', { key: 'clear', type: 'button', className: 'dvv-btn', disabled: saving, onClick: () => onClear() }, t('common.clear')),
            note ? h('span', { key: 'note', className: 'dvv-note' }, note) : null,
          ].filter(Boolean)),
          h('div', { key: 'yt', className: 'dvv-field' }, [
            h('div', { key: 'l', className: 'dvv-label' }, t('settings.youtubeTitle')),
            h('div', { key: 'd', className: 'dvv-note' }, t('settings.youtubeDesc')),
            h('textarea', {
              key: 'c', className: 'dvv-textarea', value: ytCookie,
              placeholder: t('settings.youtubeCookiePlaceholder'),
              onChange: (event) => onYtCookie(event.target.value),
            }),
            h('input', {
              key: 'f', className: 'dvv-input', value: ytCookieFile,
              placeholder: t('settings.youtubeCookiesFile'),
              onChange: (event) => onYtCookieFile(event.target.value),
            }),
            h('div', { key: 'a', className: 'dvv-actions' }, [
              h('button', { key: 's', type: 'button', className: 'dvv-btn', disabled: ytSaving, onClick: () => onSaveYoutube() }, ytSaving ? t('common.saving') : t('settings.youtubeSave')),
              h('button', { key: 'x', type: 'button', className: 'dvv-btn', disabled: ytSaving, onClick: () => onClearYoutube() }, t('common.clear')),
              ytNote ? h('span', { key: 'n', className: 'dvv-note' }, ytNote) : null,
            ].filter(Boolean)),
            h('div', { key: 'h2', className: 'dvv-note' }, '凭证只写在本机 ~/.dsh/video-credentials.json（权限 600）；解析与 yt-dlp 下载都会带上。'),
          ]),
          h('div', { key: 'caps', className: 'dvv-caps' }, [
            h('div', { key: 'label', className: 'dvv-label' }, t('settings.caps')),
            h(CapabilityRow, {
              key: 'yt', name: 'YouTube',
              ok: Boolean(status && status.platforms && status.platforms.youtube !== false),
              text: ytCookie || ytCookieFile ? '已配置登录 Cookie：需要登录验证的视频也能解析。' : '官方字幕 / 自动识别音轨，无需 Cookie 直接可读；遇到「要求登录验证」时在下方填 Cookie 即可。',
            }),
            h(CapabilityRow, {
              key: 'bili', name: '哔哩哔哩', ok: biliCookie,
              text: biliCookie ? '已配置 Cookie：可读 AI 字幕、B 站官方总结与分 P 信息。' : '未配置 Cookie：只能读标题、封面、时长等元信息，拿不到 AI 字幕。',
            }),
          ]),
          doc ? h('div', { key: 'cache', className: 'dvv-cache-box' }, [
            h('div', { key: 'head', className: 'dvv-cache-head' }, [
              h('span', { key: 'l', className: 'dvv-label' }, t('settings.cacheTitle')),
              h('span', { key: 't', className: 'dvv-note' }, doc.analysis && doc.analysis.savedAt ? `已缓存 · ${fmtRelative(doc.analysis.savedAt)}` : t('settings.cacheNone')),
            ]),
            h('div', { key: 'id', className: 'dvv-mono' }, String(doc.docId || '')),
            h('div', { key: 'acts', className: 'dvv-actions' }, [
              h('button', {
                key: 'chat', type: 'button', className: 'dvv-btn',
                onClick: () => { setConfirmCache(false); onClearChat(doc); },
              }, t('settings.clearChat')),
              h('button', {
                key: 'all', type: 'button', className: 'dvv-btn',
                'data-danger': confirmCache ? 'true' : undefined,
                onClick: () => {
                  if (!confirmCache) { setConfirmCache(true); return; }
                  setConfirmCache(false);
                  onClearAnalysis(doc);
                },
              }, confirmCache ? t('settings.confirmClear') : t('settings.clearCache')),
              confirmCache ? h('button', { key: 'cancel', type: 'button', className: 'dvv-btn', onClick: () => setConfirmCache(false) }, t('common.cancel')) : null,
            ].filter(Boolean)),
            h('div', { key: 'hint', className: 'dvv-note' }, '只清 host 保存的总结 / 章节 / 导图 / 对话，不影响视频本身与字幕；清空后可以重新生成。'),
          ]) : null,
          h(AsrSection, {
            key: 'asr', asr, saving: asrSaving, note: asrNote, error: asrError,
            onConfig: onAsrConfig, onRefresh: onRefreshAsr || onRefresh,
            models: asrModels && asrModels.models ? asrModels.models : null, modelsError: asrModelsError, downloading: modelDownloading,
            onDownloadModel, onCancelDownload,
            onCopied: () => {},
            plan: asrPlan, planError: installPlanError, installing: installJob,
            installError: installError || '', onCopyDiagnostics,
            onInstallAll: (backend) => { if (onInstallComponent) onInstallComponent('all', backend); },
            onInstall: (id, backend) => { if (onInstallComponent) onInstallComponent(id, backend); },
            onCancelInstall: () => { if (onCancelInstall) onCancelInstall(); },
          }),
          h(StorageSection, {
            key: 'storage', storage, loading: storageLoading, error: storageError, busy: storageBusy,
            onRefresh: onRefreshStorage, onClear: onClearStorage, onPrune: onPruneStorage,
          }),
        ]),
      ]));
    }

    /* ------------------------------------------------------------------ 主面板 */

    function VideoPanel() {
      const [status, setStatus] = useState(null);
      const [langSetting, setLangSetting] = useState(readLangSetting);
      const [, setLangTick] = useState(0);
      const [statusError, setStatusError] = useState('');
      const [url, setUrl] = useState('');
      const [doc, setDoc] = useState(null);
      const [resolveBusy, setResolveBusy] = useState(false);
      const [error, setError] = useState('');
      const [tab, setTab] = useState('summary');
      const [summary, setSummary] = useState(EMPTY_SUMMARY);
      const [chapters, setChapters] = useState(EMPTY_CHAPTERS);
      const [segQuery, setSegQuery] = useState('');
      const [segAll, setSegAll] = useState(false);
      const [translateOn, setTranslateOn] = useState(false);
      const [trLang, setTrLang] = useState('');
      const [follow, setFollow] = useState(true);
      const [translation, setTranslation] = useState(EMPTY_TRANSLATION);
      const [chat, setChat] = useState([]);
      const [askInput, setAskInput] = useState('');
      const [askBusy, setAskBusy] = useState(false);
      const [overlay, setOverlay] = useState('');
      const [cookie, setCookie] = useState('');
      const [savingCookie, setSavingCookie] = useState(false);
      const [cookieNote, setCookieNote] = useState('');
      const [ytCookie, setYtCookie] = useState('');
      const [ytCookieFile, setYtCookieFile] = useState('');
      const [savingYt, setSavingYt] = useState(false);
      const [ytNote, setYtNote] = useState('');
      const [historyItems, setHistoryItems] = useState([]);
      const [historyError, setHistoryError] = useState('');
      const [historyQuery, setHistoryQuery] = useState('');
      const [historyFilter, setHistoryFilter] = useState('all');
      const [playerCollapsed, setPlayerCollapsed] = useState(() => readPlayerCollapsed());
      const [toast, setToast] = useState('');
      const [asr, setAsr] = useState(null);
      const [asrError, setAsrError] = useState('');
      const [asrSaving, setAsrSaving] = useState(false);
      const [asrNote, setAsrNote] = useState('');
      const [asrModels, setAsrModels] = useState(null);
      const [asrModelsError, setAsrModelsError] = useState('');
      const [modelDl, setModelDl] = useState({ id: '', loading: false, phase: '', percent: null });
      const [storage, setStorage] = useState(null);
      const [storageError, setStorageError] = useState('');
      const [storageLoading, setStorageLoading] = useState(false);
      const [storageBusy, setStorageBusy] = useState('');
      const [setupDismissed, setSetupDismissed] = useState(() => readSetupDismissed());
      const [asrPlan, setAsrPlan] = useState(null);
      const [asrPlanError, setAsrPlanError] = useState('');
      const [installJob, setInstallJob] = useState(EMPTY_INSTALL);
      const [installError, setInstallError] = useState('');
      const [transcribe, setTranscribe] = useState(EMPTY_TRANSCRIBE);
      const [mindmap, setMindmap] = useState(EMPTY_MINDMAP);
      const [titlesLoading, setTitlesLoading] = useState(false);
      const [mmExpanded, setMmExpanded] = useState({});
      const [storyboard, setStoryboard] = useState(EMPTY_STORYBOARD);
      const [sbDescribe, setSbDescribe] = useState(false);
      const [outline, setOutline] = useState(EMPTY_OUTLINE);
      const [outlineView, setOutlineView] = useState('list');
      const [jobs, setJobs] = useState({ concurrency: 0, active: 0, running: 0, jobs: [] });
      const [jobsError, setJobsError] = useState('');
      const [parseAllBusy, setParseAllBusy] = useState(false);
      const [parseAllConfirm, setParseAllConfirm] = useState(false);

      const mounted = useRef(true);
      /** 同一时刻只允许一条在途请求（解析或流式），切视频 / 新请求前 abort。 */
      const active = useRef(null);
      const docRef = useRef(null);
      const titlesLoadingRef = useRef(false);
      const chatRef = useRef([]);
      const askBusyRef = useRef(false);
      const resolveTicket = useRef(0);
      const toastTimer = useRef(0);
      const frameRef = useRef(null);
      /** YouTube 的 seek 要等 iframe 加载完再补发。 */
      const pendingSeek = useRef(null);
      /** 自动转写判重：docId → running | done | cancelled | failed | manual（同一视频不重复自动触发）。 */
      const autoAsrRef = useRef(new Map());
      /** 后台自动入队判重：docId → true（同一视频每轮只自动提交一次，回首页重置）。 */
      const autoQueueRef = useRef(new Set());
      const langSettingRef = useRef(langSetting);
      langSettingRef.current = langSetting;
      const aiLang = () => aiLangFor(langSettingRef.current);
      /** 双语翻译请求的独立 AbortController（不打断总结 / 追问）。 */
      const translationAbort = useRef(null);
      /** 后台解析队列：上一轮 jobs（用于判断 running/queued → done/failed）与最近 active 数。 */
      const jobsRef = useRef([]);
      const jobsActiveRef = useRef(0);
      const jobsSeen = useRef(false);
      const jobsSigRef = useRef('');
      docRef.current = doc;
      chatRef.current = chat;
      setActiveUiLang(uiLangFor(langSetting));

      /* ---- 通用：toast / 复制 / 状态 ---- */

      const showToast = useCallback((message) => {
        if (!mounted.current) return;
        setToast(String(message ?? ''));
        if (typeof window.setTimeout !== 'function') return;
        try { window.clearTimeout(toastTimer.current); } catch { /* ignore */ }
        toastTimer.current = window.setTimeout(() => { if (mounted.current) setToast(''); }, 1600);
      }, []);

      /* ---- 手动导入字幕稿（YouTube 拿不到字幕时的兜底） ---- */

      const [importing, setImporting] = useState(false);
      const importTranscript = useCallback(async (text) => {
        const target = docRef.current;
        if (!target) return;
        setImporting(true);
        try {
          const response = await call('transcript/import', null, {
            method: 'POST',
            body: { docId: target.docId, text, lang: aiLang() },
          });
          if (!response || response.ok === false) {
            showToast(t('transcript.importFail', { msg: response?.error || '未知错误' }));
            return;
          }
          const transcript = response?.transcript ?? null;
          if (transcript) {
            setDoc((prev) => (prev ? { ...prev, transcript } : prev));
            showToast(t('transcript.importOk', { n: transcript.segments?.length ?? 0 }));
          }
        } catch (error) {
          showToast(t('transcript.importFail', { msg: error?.message || String(error) }));
        } finally {
          setImporting(false);
        }
      }, [showToast, t]);

      const copy = useCallback(async (text, okMessage) => {
        const ok = await copyText(text);
        showToast(ok ? (okMessage || '已复制') : '复制失败，请手动选中文本复制');
        return ok;
      }, [showToast]);

      /** 把当前视频的总结 + 章节拼成 Markdown 笔记写入剪贴板。 */
      const copyMarkdown = useCallback(async () => {
        const target = docRef.current;
        if (!target) return;
        const markdown = buildNoteMarkdown(target, { summary: summary.text, chapters: chapters.items });
        if (!markdown.trim()) { showToast(t('toast.summaryFirstCopy')); return; }
        const ok = await copyText(markdown);
        showToast(ok ? `已复制 Markdown（${markdown.length} 字）` : '复制失败，请手动选择文本复制');
      }, [summary.text, chapters.items, showToast]);

      /** 用 Blob + 隐藏 <a download> 把笔记保存为 .md 文件。 */
      const downloadMarkdown = useCallback(() => {
        const target = docRef.current;
        if (!target) return;
        const markdown = buildNoteMarkdown(target, { summary: summary.text, chapters: chapters.items });
        if (!markdown.trim()) { showToast(t('toast.summaryFirstDownload')); return; }
        try {
          if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
            throw new Error('当前环境不支持下载文件');
          }
          const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
          const objectUrl = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = objectUrl;
          anchor.download = `${sanitizeFileName(target.title || target.docId || 'video-note').slice(0, 60)}.md`;
          anchor.style.display = 'none';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
          setTimeout(() => { try { URL.revokeObjectURL(objectUrl); } catch { /* ignore */ } }, 1000);
          showToast(t('toast.mdDownloaded'));
        } catch (caught) {
          showToast(`下载失败：${String(caught && caught.message ? caught.message : caught)}`);
        }
      }, [summary.text, chapters.items, showToast]);

      const refreshStatus = useCallback(async () => {
        try {
          const value = await call('status');
          if (!mounted.current) return;
          if (value && typeof value.playerBase === 'string') playerShellBase = normalizeHostBase(value.playerBase);
          setStatus(value || {});
          setStatusError('');
        } catch (caught) {
          if (!mounted.current) return;
          setStatus(null);
          setStatusError(String(caught?.message ?? caught));
        }
      }, []);

      /* ---- 本地语音转写：状态与设置（GET /asr/status、POST /asr/config） ---- */

      const refreshAsr = useCallback(async (fresh) => {
        try {
          const value = await call('asr/status', fresh ? { fresh: 1 } : undefined);
          if (!mounted.current) return;
          setAsr(value || {});
          setAsrError('');
        } catch (caught) {
          if (!mounted.current) return;
          setAsr(null);
          setAsrError(String(caught?.message ?? caught));
        }
      }, []);

      /** 保存一项转写设置：host 返回最新状态直接替换，失败保留原状态并写错误。 */
      const submitAsrConfig = useCallback(async (patch) => {
        setAsrSaving(true);
        setAsrNote('');
        setAsrError('');
        try {
          const value = await post('asr/config', patch || {});
          if (!mounted.current) return;
          if (value && typeof value === 'object' && ('enabled' in value || 'config' in value)) setAsr(value);
          else await refreshAsr();
          if (mounted.current) setAsrNote('已保存，立即生效');
        } catch (caught) {
          if (mounted.current) setAsrError(`保存失败：${String(caught?.message ?? caught)}`);
        } finally {
          if (mounted.current) setAsrSaving(false);
        }
      }, [refreshAsr]);

      /** 模型文件信息（GET /asr/models）。 */
      const loadAsrModels = useCallback(async () => {
        try {
          const value = await call('asr/models');
          if (!mounted.current) return;
          setAsrModels(value && value.models ? value : null);
          setAsrModelsError('');
        } catch (caught) {
          if (!mounted.current) return;
          setAsrModels(null);
          setAsrModelsError(String(caught?.message ?? caught));
        }
      }, []);

      const modelAbort = useRef(null);
      const installAbort = useRef(null);
      const installJobRef = useRef(EMPTY_INSTALL);

      /** 一键下载模型（POST /asr/models SSE，进度/取消）。 */
      const downloadAsrModels = useCallback((id, force) => {
        if (!id) return;
        if (modelAbort.current) { try { modelAbort.current.abort(); } catch { /* ignore */ } }
        const controller = new AbortController();
        modelAbort.current = controller;
        const target = id;
        const previous = asrModels;
        let streamError = null;
        setModelDl({ id: target, loading: true, phase: t('asr.models.downloading'), percent: null });
        void (async () => {
          let finished = false;
          try {
            await streamSSE('asr/models', { id: target, force: Boolean(force) }, {
              signal: controller.signal,
              onEvent: (event) => {
                if (!mounted.current) return 'stop';
                if (event.type === 'phase') {
                  setModelDl((cur) => (cur.id === target ? { ...cur, phase: String(event.text || t('asr.models.downloading')) } : cur));
                } else if (event.type === 'progress') {
                  const raw = event.percent;
                  const percent = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
                  setModelDl((cur) => (cur.id === target ? {
                    ...cur, percent: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null,
                  } : cur));
                } else if (event.type === 'error') {
                  streamError = makeError(event.message || String(event.code || 'error'), event.code || 'model-download');
                  return 'stop';
                } else if (event.type === 'done') {
                  finished = true;
                  return 'stop';
                }
                return undefined;
              },
            });
            if (!mounted.current) return;
            if (streamError) throw streamError;
            if (!finished) throw makeError('internal', 'stream ended');
            setModelDl({ id: '', loading: false, phase: '', percent: null });
            showToast(t('toast.modelDone'));
            await refreshAsr();
            await loadAsrModels();
          } catch (caught) {
            if (!mounted.current) return;
            setModelDl({ id: '', loading: false, phase: '', percent: null });
            if (caught && caught.name === 'AbortError') { showToast(t('error.model-cancelled')); return; }
            if (previous) setAsrModels(previous);
            showToast(friendlyModelError(caught));
          } finally {
            if (modelAbort.current === controller) modelAbort.current = null;
          }
        })();
      }, [asrModels, loadAsrModels, refreshAsr, showToast]);

      const cancelModelDownload = useCallback(() => {
        if (modelAbort.current) { try { modelAbort.current.abort(); } catch { /* ignore */ } }
      }, []);

      /* ---- 本机组件一键安装：GET /install/plan、POST /install（SSE） ---- */

      const copyInstallDiagnostics = useCallback(async () => {
        try {
          const value = await call('install/diagnostics');
          const ok = await copyText(JSON.stringify(value ?? {}, null, 2));
          showToast(t(ok ? 'asr.install.diagnosticsOk' : 'toast.copyFailed'));
        } catch (caught) {
          showToast(String((caught && caught.message) || t('common.unknown')));
        }
      }, [showToast]);

      const refreshStorage = useCallback(async () => {
        setStorageLoading(true);
        try {
          const value = await call('storage');
          if (!mounted.current) return;
          setStorage(value || null);
          setStorageError('');
        } catch (caught) {
          if (!mounted.current || (caught && caught.name === 'AbortError')) return;
          setStorageError(String((caught && caught.message) || t('common.unknown')));
        } finally {
          if (mounted.current) setStorageLoading(false);
        }
      }, []);

      const clearStorageCache = useCallback(async (kind) => {
        setStorageBusy(String(kind || 'all'));
        try {
          const value = await call('storage/clear', null, { method: 'POST', body: { kind: String(kind || 'all') } });
          if (!mounted.current) return;
          if (value && value.status) setStorage(value.status);
          setStorageError('');
          showToast(t('settings.storagePruned', { n: Number(value?.removed || 0), size: fmtBytes(Number(value?.freedBytes || 0)) }));
        } catch (caught) {
          if (!mounted.current || (caught && caught.name === 'AbortError')) return;
          setStorageError(String((caught && caught.message) || t('common.unknown')));
        } finally {
          if (mounted.current) setStorageBusy('');
        }
      }, []);

      const pruneStorageCache = useCallback(async () => {
        setStorageBusy('prune');
        try {
          const value = await call('storage/prune', null, { method: 'POST' });
          if (!mounted.current) return;
          if (value && value.status) setStorage(value.status);
          const removed = Number(value?.removed || 0);
          const freed = Number(value?.freedBytes || 0);
          setStorageError('');
          showToast(removed > 0
            ? t('settings.storagePruned', { n: removed, size: fmtBytes(freed) })
            : t('settings.storagePruneNone'));
        } catch (caught) {
          if (!mounted.current || (caught && caught.name === 'AbortError')) return;
          setStorageError(String((caught && caught.message) || t('common.unknown')));
        } finally {
          if (mounted.current) setStorageBusy('');
        }
      }, []);

      const loadInstallPlan = useCallback(async () => {
        try {
          const value = await call('install/plan');
          if (!mounted.current) return;
          setAsrPlan(value || null);
          setAsrPlanError('');
        } catch (caught) {
          if (!mounted.current || (caught && caught.name === 'AbortError')) return;
          const message = String((caught && caught.message) || t('common.unknown'));
          setAsrPlanError(t('asr.comp.installPlanError', { message }));
        }
      }, []);

      const cancelInstall = useCallback(() => {
        if (installAbort.current) { try { installAbort.current.abort(); } catch { /* ignore */ } }
      }, []);

      const installComponents = useCallback((id, backend) => {
        const target = String(id || '');
        if (!target || installJobRef.current.loading) return;
        if (installAbort.current) { try { installAbort.current.abort(); } catch { /* ignore */ } }
        const controller = new AbortController();
        installAbort.current = controller;
        const start = { id: target, loading: true, phase: t('asr.comp.installing'), percent: null, received: 0, total: 0 };
        installJobRef.current = start;
        setInstallJob(start);
        void (async () => {
          let finished = false;
          let failure = null;
          const names = [];
          try {
            await streamSSE('install', { id: target, backend: String(backend || '') }, {
              signal: controller.signal,
              onEvent(event) {
                if (!mounted.current) return 'stop';
                const current = installJobRef.current;
                if (!current.loading) return 'stop';
                if (event.type === 'phase') {
                  const next = { ...current, phase: String(event.text || current.phase) };
                  installJobRef.current = next;
                  setInstallJob(next);
                } else if (event.type === 'progress') {
                  const raw = event.percent;
                  const percent = raw === null || raw === undefined || raw === '' ? null : Math.max(0, Math.min(100, Number(raw)));
                  const phase = event.stage === 'extract' ? t('asr.comp.extracting') : current.phase;
                  const next = {
                    ...current,
                    percent: Number.isFinite(percent) ? percent : null,
                    phase,
                    received: Number(event.received) || current.received,
                    total: Number(event.total) || current.total,
                  };
                  installJobRef.current = next;
                  setInstallJob(next);
                } else if (event.type === 'installed') {
                  if (event.component && !names.includes(String(event.component))) names.push(String(event.component));
                } else if (event.type === 'done') {
                  finished = true;
                  return 'stop';
                } else if (event.type === 'error') {
                  failure = { code: event.code, message: event.message };
                  return 'stop';
                }
                return undefined;
              },
            });
            if (failure) throw failure;
          } catch (caught) {
            if (caught && caught.name === 'AbortError') {
              if (mounted.current) showToast(t('toast.installCancelled'));
            } else if (mounted.current) {
              const message = friendlyInstallError(caught);
              setInstallError(message);
              showToast(message);
            }
          } finally {
            if (installAbort.current === controller) installAbort.current = null;
            installJobRef.current = EMPTY_INSTALL;
            if (mounted.current) {
              setInstallJob(EMPTY_INSTALL);
              if (finished) {
                setInstallError('');
                if (target === 'all') showToast(t('toast.installAllDone', { count: names.length }));
                else showToast(t('toast.installDone', { name: names[0] || target }));
                void refreshAsr(true);
                void loadAsrModels();
                void loadInstallPlan();
              }
            }
          }
        })();
      }, [loadAsrModels, loadInstallPlan, refreshAsr, showToast]);

      /* ---- 历史：host 持久化（GET /history、POST /history/clear|remove） ---- */

      const refreshHistory = useCallback(async () => {
        try {
          const value = await call('history');
          if (!mounted.current) return;
          const items = value && Array.isArray(value.items) ? value.items.filter(Boolean).slice(0, HISTORY_LIMIT) : [];
          setHistoryItems(items);
          setHistoryError('');
        } catch (caught) {
          if (mounted.current) setHistoryError(`历史记录加载失败：${String(caught?.message ?? caught)}`);
        }
      }, []);

      /** host 返回完整列表，直接替换本地状态（100 条上限由 host 保证，这里再裁一次）。 */
      const applyHistory = useCallback((value) => {
        const items = value && Array.isArray(value.items) ? value.items.filter(Boolean).slice(0, HISTORY_LIMIT) : [];
        setHistoryItems(items);
        setHistoryError('');
      }, []);

      const removeHistory = useCallback(async (item) => {
        const docId = String((item && item.docId) || '');
        if (!docId) { showToast(t('toast.noDocIdDelete')); return; }
        try {
          const value = await post('history/remove', { docId });
          if (!mounted.current) return;
          applyHistory(value);
          showToast(t('toast.historyDeleted'));
        } catch (caught) {
          if (mounted.current) showToast(`删除失败：${String(caught?.message ?? caught)}`);
        }
      }, [applyHistory, showToast]);

      const clearHistory = useCallback(async () => {
        try {
          const value = await post('history/clear', {});
          if (!mounted.current) return;
          applyHistory(value);
          showToast(t('toast.historyCleared'));
        } catch (caught) {
          if (mounted.current) showToast(`清空失败：${String(caught?.message ?? caught)}`);
        }
      }, [applyHistory, showToast]);

      /** 星标：POST /history/favorite，成功后用 host 返回的完整列表替换本地并提示。 */
      const toggleHistoryFavorite = useCallback(async (item) => {
        const docId = String((item && item.docId) || '');
        if (!docId) { showToast(t('toast.noDocIdFav')); return; }
        const favorite = !(item && item.favorite);
        try {
          const value = await post('history/favorite', { docId, favorite });
          if (!mounted.current) return;
          applyHistory(value);
          showToast(favorite ? '已收藏' : '已取消收藏');
        } catch (caught) {
          if (mounted.current) showToast(`收藏失败：${String(caught?.message ?? caught)}`);
        }
      }, [applyHistory, showToast]);

      /* ---- 播放器：折叠状态 + seek ---- */

      const togglePlayer = useCallback(() => {
        setPlayerCollapsed((current) => {
          const next = !current;
          writePlayerCollapsed(next);
          return next;
        });
      }, []);

      /** 通过外壳 iframe 转发 seek：外壳再转给内层播放器（YouTube 走 Message API，B 站重建内层 src）。 */
      const postWrapperSeek = useCallback((seconds) => {
        const sec = Math.max(0, Math.floor(Number(seconds) || 0));
        const frame = frameRef.current;
        const win = frame && frame.contentWindow;
        if (!win || typeof win.postMessage !== 'function') { pendingSeek.current = sec; return; }
        try { win.postMessage({ type: 'dsh-video:seek', seconds: sec }, '*'); }
        catch { pendingSeek.current = sec; } // 跨域/未就绪：留给 load / wrapper ready 补发
      }, []);

      /** 时间戳点击：折叠时先展开并挂起 seek；外壳就绪后由 onLoad / wrapper 消息补发。 */
      const seekTo = useCallback((seconds) => {
        if (!docRef.current) return;
        const sec = Math.max(0, Math.floor(Number(seconds) || 0));
        if (playerCollapsed) {
          setPlayerCollapsed(false);
          writePlayerCollapsed(false);
          pendingSeek.current = sec;
          return;
        }
        postWrapperSeek(sec);
      }, [playerCollapsed, postWrapperSeek]);

      /** 外壳（外层 iframe）加载完成：外壳会先排队，等内层播放器就绪再执行。 */
      const handleFrameLoaded = useCallback(() => {
        const pending = pendingSeek.current;
        if (pending === null || pending === undefined) return;
        postWrapperSeek(pending);
      }, [postWrapperSeek]);

      /** 外壳内层播放器就绪（dsh-video:wrapper）：补发挂起的 seek 并清空。 */
      useEffect(() => {
        const onWrapperMessage = (event) => {
          const data = event && event.data;
          if (!data || typeof data !== 'object' || data.type !== 'dsh-video:wrapper') return;
          const pending = pendingSeek.current;
          if (pending === null || pending === undefined) return;
          pendingSeek.current = null;
          postWrapperSeek(pending);
        };
        try { window.addEventListener('message', onWrapperMessage); }
        catch { return undefined; }
        return () => { try { window.removeEventListener('message', onWrapperMessage); } catch { /* ignore */ } };
      }, [postWrapperSeek]);

      /** 播放器外壳每秒上报的播放位置（dsh-video:time）→ 原文页跟随高亮。 */
      useEffect(() => {
        const onTimeMessage = (event) => {
          const data = event && event.data;
          if (!data || typeof data !== 'object' || data.type !== 'dsh-video:time') return;
          const seconds = Number(data.seconds);
          if (!Number.isFinite(seconds) || seconds < 0) return;
          setPlaybackTime(seconds);
        };
        try { window.addEventListener('message', onTimeMessage); }
        catch { return undefined; }
        return () => { try { window.removeEventListener('message', onTimeMessage); } catch { /* ignore */ } };
      }, []);

      const abortActive = useCallback(() => {
        const current = active.current;
        active.current = null;
        if (current && current.controller) { try { current.controller.abort(); } catch { /* ignore */ } }
      }, []);

      /** 打断在途请求，并把界面上「进行中」的标记收干净（已生成内容保留）。 */
      const interruptActive = useCallback(() => {
        abortActive();
        setSummary((current) => (current.loading ? { ...current, loading: false, phase: '' } : current));
        setAskBusy(false);
        askBusyRef.current = false;
        setChat((current) => (current.some((message) => message.streaming)
          ? current.map((message) => (message.streaming ? { ...message, streaming: false, phase: '' } : message))
          : current));
        setTranscribe((current) => (current.loading ? { ...current, loading: false, phase: '', percent: null } : current));
        setStoryboard((current) => (current.loading ? { ...current, loading: false, phase: '', percent: null } : current));
      }, [abortActive]);

      const resetPanels = useCallback(() => {
        if (translationAbort.current) { try { translationAbort.current.abort(); } catch { /* ignore */ } }
        translationAbort.current = null;
        setSummary(EMPTY_SUMMARY);
        setChapters(EMPTY_CHAPTERS);
        setSegQuery('');
        setSegAll(false);
        setTranslateOn(false);
        setTrLang('');
        setPlaybackTime(null);
        setTranslation(EMPTY_TRANSLATION);
        setChat([]);
        setAskInput('');
        setAskBusy(false);
        askBusyRef.current = false;
        setTranscribe(EMPTY_TRANSCRIBE);
        setStoryboard(EMPTY_STORYBOARD);
        setSbDescribe(false);
        setOutline(EMPTY_OUTLINE);
        setOutlineView('list');
      }, []);

      /** 把 host 返回的 doc.analysis 回填到面板状态（summary / chapters / mindmap / chat）。 */
      const applyAnalysisCache = useCallback((cache) => {
        if (!cache) return;
        const savedAt = cache.savedAt || '';
        if (cache.summary) {
          setSummary({
            ...EMPTY_SUMMARY,
            text: cache.summary.text,
            suggestions: Array.isArray(cache.summary.suggestions) ? cache.summary.suggestions : [],
            done: true,
            loading: false,
            cached: true,
            cachedAt: cache.summary.generatedAt || savedAt,
          });
        }
        if (cache.chapters) {
          setChapters({
            loading: false,
            error: '',
            note: '',
            items: cache.chapters.items,
            source: cache.chapters.source || 'cache',
            cachedAt: cache.chapters.generatedAt || savedAt,
          });
        }
        if (cache.mindmap) {
          setMindmap({
            ...EMPTY_MINDMAP,
            data: cache.mindmap.data,
            source: 'llm',
            generatedAt: cache.mindmap.generatedAt || savedAt,
            cached: true,
          });
          setMmExpanded(defaultMindmapExpanded(cache.mindmap.data));
        }
        if (cache.chat && cache.chat.length) {
          setChat(cache.chat.map((message) => ({ ...message, streaming: false, phase: '' })));
        }
      }, []);

      /** 拉取 host 分析缓存（GET /analysis）并回填面板；返回是否回填了内容。 */
      const loadAnalysisCache = useCallback(async (video) => {
        const target = video ?? docRef.current;
        if (!target || !target.docId || !mounted.current) return false;
        try {
          const value = await call('analysis', { docId: target.docId });
          if (!mounted.current) return false;
          const analysis = value && typeof value === 'object' ? (value.analysis || value) : null;
          const cache = readCachedAnalysis({ analysis });
          if (!cache) return false;
          applyAnalysisCache(cache);
          setDoc((current) => (current && current.docId === target.docId ? { ...current, analysis } : current));
          return true;
        } catch (caught) {
          return false;
        }
      }, [applyAnalysisCache]);

      /** 清空 host 上这个视频的分析缓存（总结 / 章节 / 导图 / 对话）。 */
      const clearAnalysisCache = useCallback(async (video) => {
        const target = video ?? docRef.current;
        if (!target || !target.docId) return;
        interruptActive();
        try {
          await post('analysis/clear', { docId: target.docId });
          if (!mounted.current) return;
          setSummary(EMPTY_SUMMARY);
          setChapters(EMPTY_CHAPTERS);
          setMindmap(EMPTY_MINDMAP);
          setMmExpanded({});
          setChat([]);
          setAskInput('');
          setTab('summary');
          setDoc((current) => (current && current.docId === target.docId ? { ...current, analysis: null } : current));
          showToast(t('toast.cacheCleared'));
        } catch (caught) {
          if (mounted.current) showToast(`清空失败：${String((caught && caught.message) || caught)}`);
        }
      }, [interruptActive, showToast]);

      /** 只清空 host 上这个视频的追问对话记录。 */
      const clearChatCache = useCallback(async (video) => {
        const target = video ?? docRef.current;
        if (!target || !target.docId) return;
        interruptActive();
        try {
          await post('analysis/chat/clear', { docId: target.docId });
          if (!mounted.current) return;
          setChat([]);
          setAskInput('');
          setDoc((current) => (current && current.docId === target.docId && current.analysis
            ? { ...current, analysis: { ...current.analysis, chat: [] } }
            : current));
          showToast(t('toast.chatCleared'));
        } catch (caught) {
          if (mounted.current) showToast(`清空对话失败：${String((caught && caught.message) || caught)}`);
        }
      }, [interruptActive, showToast]);

      /* ---- 总结：SSE 流式生成 ---- */

      const runSummary = useCallback(async (video) => {
        const target = video ?? docRef.current;
        if (!target || !mounted.current) return;
        if (activeJobForDoc(jobsRef.current, target.docId)) {
          showToast(t('toast.bgRunning'));
          return;
        }
        interruptActive();
        const controller = new AbortController();
        active.current = { controller, kind: 'summary' };
        setSummary({ text: '', loading: true, phase: '正在读取字幕…', error: '', done: false, cached: false, cachedAt: '' });
        const live = () => active.current && active.current.controller === controller && mounted.current;
        let finished = false;
        try {
          await streamSSE('analyze', { docId: target.docId, url: target.url, mode: 'summary', lang: aiLang() }, {
            signal: controller.signal,
            onEvent: (event) => {
              if (!live()) return 'stop';
              const type = event && event.type;
              if (type === 'delta') {
                const extra = String(event.text ?? '');
                if (extra) setSummary((current) => ({ ...current, phase: '', text: current.text + extra }));
              } else if (type === 'phase') {
                setSummary((current) => ({ ...current, phase: String(event.text ?? '') }));
              } else if (type === 'done') {
                finished = true;
                setSummary((current) => ({
                  ...current, loading: false, done: true, phase: '',
                  text: event.text ? String(event.text) : current.text,
                  suggestions: Array.isArray(event.suggestions) ? event.suggestions : (current.suggestions ?? []),
                }));
                void refreshHistory(); // host 在总结成功时写入历史，这里重新拉取
                return 'stop';
              } else if (type === 'error') {
                finished = true;
                setSummary((current) => ({ ...current, loading: false, phase: '', error: `总结生成失败：${String(event.message ?? '未知错误')}` }));
                return 'stop';
              }
              return undefined;
            },
          });
          if (!finished && live()) setSummary((current) => (current.loading ? { ...current, loading: false, error: '连接中断了，没有拿到完整总结，请重试。' } : current));
        } catch (caught) {
          if (caught && caught.name === 'AbortError') return;
          if (live()) setSummary((current) => ({ ...current, loading: false, phase: '', error: friendlyStreamError(caught, '总结') }));
        } finally {
          if (active.current && active.current.controller === controller) active.current = null;
        }
      }, [interruptActive, refreshHistory]);

      const stopSummary = useCallback(() => {
        abortActive();
        setSummary((current) => ({ ...current, loading: false, phase: '' }));
      }, [abortActive]);

      /* ---- 章节 / 关键画面：GET /outline 读大纲，POST /outline/visuals 生成画面描述 ---- */

      const loadOutline = useCallback(async (video) => {
        const target = video || docRef.current;
        if (!target || !target.docId) return;
        const docId = String(target.docId);
        setOutline((current) => ({ ...EMPTY_OUTLINE, docId, loading: true }));
        try {
          const value = await call('outline', { docId, lang: aiLang() });
          if (!mounted.current || docRef.current !== target) return;
          setOutline({ ...EMPTY_OUTLINE, docId, loaded: true, data: value && typeof value === 'object' ? value : null });
        } catch (caught) {
          if (!mounted.current || docRef.current !== target) return;
          setOutline({ ...EMPTY_OUTLINE, docId, error: friendlyOutlineError(caught), code: String((caught && caught.code) || '') });
        }
      }, [mounted]);

      const generateVisuals = useCallback(async (video, force) => {
        const target = video || docRef.current;
        if (!target || !target.docId) return;
        const docId = String(target.docId);
        interruptActive();
        const controller = new AbortController();
        active.current = { controller, kind: 'outline' };
        let finished = false;
        setOutline((current) => ({ ...current, genLoading: true, genPhase: t('chapters.genProgress'), genPercent: null, genError: '' }));
        try {
          await streamSSE('outline/visuals', { docId, force: Boolean(force), lang: aiLang() }, {
            signal: controller.signal,
            onEvent: (event) => {
              if (!mounted.current || docRef.current !== target) return 'stop';
              if (event.type === 'phase') { setOutline((current) => ({ ...current, genPhase: String(event.text || t('chapters.genProgress')) })); return undefined; }
              if (event.type === 'progress') {
                const raw = event.percent;
                const percent = raw === null || raw === undefined || raw === '' ? null : Math.max(0, Math.min(100, Number(raw)));
                setOutline((current) => ({ ...current, genPercent: Number.isFinite(percent) ? percent : null, genPhase: OUTLINE_STAGE_LABEL[event.stage] || current.genPhase }));
                return undefined;
              }
              if (event.type === 'done') {
                finished = true;
                const items = Array.isArray(event.items) ? event.items : [];
                setOutline((current) => ({ ...current, genLoading: false, genPhase: '', genPercent: null, data: { ...(current.data || {}), items, visuals: { generatedAt: new Date().toISOString(), described: true } } }));
                showToast(event.cached ? '画面描述已缓存' : `已生成 ${items.length} 条画面描述`);
                return 'stop';
              }
              if (event.type === 'error') {
                setOutline((current) => ({ ...current, genLoading: false, genPhase: '', genPercent: null, genError: friendlyOutlineError({ code: event.code, message: event.message }) }));
                return 'stop';
              }
              return undefined;
            },
          });
          if (!finished && mounted.current) setOutline((current) => ({ ...current, genLoading: false, genPhase: '', genPercent: null, genError: '连接中断了，没有拿到画面描述，请重试。' }));
        } catch (caught) {
          if (caught && caught.name === 'AbortError') {
            if (mounted.current) setOutline((current) => ({ ...current, genLoading: false, genPhase: '', genPercent: null }));
            return;
          }
          if (mounted.current) setOutline((current) => ({ ...current, genLoading: false, genPhase: '', genPercent: null, genError: friendlyOutlineError(caught) }));
        } finally {
          if (active.current && active.current.controller === controller) active.current = null;
        }
      }, [interruptActive, showToast]);

      const cancelVisuals = useCallback(() => {
        abortActive();
        setOutline((current) => ({ ...current, genLoading: false, genPhase: '', genPercent: null }));
        showToast(t('toast.visualsCancelled'));
      }, [abortActive, showToast]);

      /* ---- 本地语音转写：/transcribe SSE（无字幕视频用） ---- */

      /**
       * 跑一次本地转写。成功后就地替换当前 doc 的 transcript（对应旧字幕的章节/总结清掉），
       * 并切到「原文」页。auto=true 表示由「无字幕自动转写」触发，失败/取消后不自动重试。
       */
      const runTranscribe = useCallback(async (video, options) => {
        const target = video ?? docRef.current;
        if (!target || !mounted.current) return;
        const auto = Boolean(options && options.auto);
        const docId = String(target.docId || '');
        const mark = (state) => { if (docId) autoAsrRef.current.set(docId, state); };
        mark('running');
        interruptActive();
        const controller = new AbortController();
        active.current = { controller, kind: 'transcribe' };
        setTranscribe({ loading: true, phase: '正在准备音频…', percent: null, error: '' });
        const live = () => active.current && active.current.controller === controller && mounted.current;
        let finished = false;
        try {
          await streamSSE('transcribe', { docId: target.docId, url: target.url }, {
            signal: controller.signal,
            onEvent: (event) => {
              if (!live()) return 'stop';
              const type = event && event.type;
              if (type === 'phase') {
                setTranscribe((current) => ({ ...current, phase: String(event.text ?? '') || current.phase }));
              } else if (type === 'progress') {
                const rawPercent = event.percent;
                const percent = rawPercent === null || rawPercent === undefined || rawPercent === '' ? NaN : Number(rawPercent);
                setTranscribe((current) => ({
                  ...current,
                  percent: Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : null,
                  phase: stageText(event.stage) || current.phase,
                }));
              } else if (type === 'done') {
                finished = true;
                const transcript = event.transcript;
                if (transcript && typeof transcript === 'object') {
                  const next = { ...target, transcript };
                  docRef.current = next;
                  setDoc((current) => (current && current.docId === target.docId ? { ...current, transcript } : current));
                }
                setChapters(EMPTY_CHAPTERS);
                setTranscribe(EMPTY_TRANSCRIBE);
                setMindmap(EMPTY_MINDMAP); // 字幕变了，旧导图作废
                setMmExpanded({});
                setTab('transcript');
                mark('done');
                if (transcript) {
                  const engine = transcript.engineLabel || transcript.engine || '本地引擎';
                  const took = Number(transcript.tookMs);
                  const seconds = Number.isFinite(took) && took > 0 ? ` · 用时 ${(took / 1000).toFixed(1)}s` : '';
                  showToast(`已本地转写 · ${engine} · ${langLabel(transcript.lang)} · ${fmtCount(transcript.chars)} 字${seconds}`);
                }
                return 'stop';
              } else if (type === 'error') {
                finished = true;
                setTranscribe({ loading: false, phase: '', percent: null, error: friendlyAsrError({ code: event.code, message: event.message }) });
                mark(auto ? 'failed' : 'manual');
                return 'stop';
              }
              return undefined;
            },
          });
          if (!finished && live()) {
            setTranscribe((current) => (current.loading ? { ...current, loading: false, error: '连接中断了，没有拿到转写结果，请重试。' } : current));
            mark(auto ? 'failed' : 'manual');
          }
        } catch (caught) {
          if (caught && caught.name === 'AbortError') {
            mark('cancelled');
            if (live()) { setTranscribe(EMPTY_TRANSCRIBE); showToast(t('toast.transcribeCancelled')); }
            return;
          }
          if (live()) setTranscribe({ loading: false, phase: '', percent: null, error: friendlyAsrError(caught) });
          mark(auto ? 'failed' : 'manual');
        } finally {
          if (active.current && active.current.controller === controller) active.current = null;
        }
      }, [interruptActive, showToast]);

      /** 取消当前转写（自动或手动）。 */
      const cancelTranscribe = useCallback(() => {
        const video = docRef.current;
        if (video && video.docId) autoAsrRef.current.set(String(video.docId), 'cancelled');
        abortActive();
        setTranscribe(EMPTY_TRANSCRIBE);
        showToast(t('toast.transcribeCancelled'));
      }, [abortActive, showToast]);

      /* ---- 思维导图：GET /mindmap，可强制重新生成 ---- */

      const loadMindmap = useCallback(async (video, force) => {
        const target = video ?? docRef.current;
        if (!target || !target.docId || !mounted.current) return;
        setMindmap((current) => ({ ...current, loading: true, error: '', code: '', cached: false, cachedAt: '' }));
        try {
          const value = await call('mindmap', force ? { docId: target.docId, force: 1, lang: aiLang() } : { docId: target.docId, lang: aiLang() });
          if (!mounted.current) return;
          const data = value && value.mindmap && typeof value.mindmap === 'object' ? value.mindmap : null;
          setMindmap({
            data,
            loading: false,
            error: '',
            code: '',
            source: String(value?.source ?? ''),
            generatedAt: String(value?.generatedAt ?? ''),
            cached: false,
            cachedAt: '',
          });
          setMmExpanded(defaultMindmapExpanded(data));
          return '';
        } catch (caught) {
          if (!mounted.current || (caught && caught.name === 'AbortError')) return '';
          const message = friendlyMindmapError(caught);
          setMindmap({
            ...EMPTY_MINDMAP,
            error: message,
            code: String((caught && caught.code) || ''),
          });
          return message;
        }
      }, []);

      /* ---- 章节兜底（均匀切分）时，一键生成章节标题：先生成思维导图，再刷新大纲 ---- */
      const generateChapterTitles = useCallback(async (video) => {
        const target = video ?? docRef.current;
        if (!target || !target.docId || titlesLoadingRef.current) return;
        titlesLoadingRef.current = true;
        setTitlesLoading(true);
        try {
          const failure = await loadMindmap(target, false);
          if (!mounted.current) return;
          if (failure) {
            showToast(String(failure));
            return;
          }
          await loadOutline(docRef.current);
        } catch (caught) {
          if (mounted.current) showToast(friendlyMindmapError(caught));
        } finally {
          titlesLoadingRef.current = false;
          if (mounted.current) setTitlesLoading(false);
        }
      }, [loadMindmap, loadOutline, showToast]);

      const toggleMindmapNode = useCallback((path) => {
        setMmExpanded((current) => ({ ...current, [path]: !current[path] }));
      }, []);

      const expandMindmapAll = useCallback(() => { setMmExpanded(allMindmapPaths(mindmap.data)); }, [mindmap.data]);
      const collapseMindmapAll = useCallback(() => { setMmExpanded({}); }, []);

      /* ---- 分镜：GET /storyboard 读缓存，没有缓存再 POST SSE 生成 ---- */

      /**
       * 读/生成分镜：force=true 跳过缓存直接重新生成，describe=true 让视觉模型给每格补一句描述。
       * 生成中不重复触发；切走页签不打断，只有取消按钮或切换视频才 abort。
       */
      const loadStoryboard = useCallback(async (video, options) => {
        const target = video ?? docRef.current;
        const opts = options || {}; const silent = Boolean(opts.silent);
        if (!target || !target.docId || !mounted.current || storyboard.loading) return;
        interruptActive();
        const controller = new AbortController();
        active.current = { controller, kind: 'storyboard' };
        const previous = storyboard.data;
        setStoryboard({ data: previous, loading: true, phase: t('storyboard.loading'), percent: null, error: '', code: '' });
        const live = () => active.current && active.current.controller === controller && mounted.current;
        try {
          if (!opts.force) {
            let cached = null;
            try { cached = await call('storyboard', { docId: target.docId }, { signal: controller.signal }); }
            catch (caught) {
              if (caught && caught.name === 'AbortError') throw caught;
              cached = null; // 读缓存失败不致命：继续走生成
            }
            if (!live()) return;
            if (cached && Array.isArray(cached.cells) && cached.cells.length) {
              setStoryboard({ data: cached, loading: false, phase: '', percent: null, error: '', code: '' });
              return;
            }
          }
          setStoryboard((current) => ({ ...current, loading: true, phase: t('storyboard.loadingGen'), percent: null, error: '', code: '' }));
          let finished = false;
          await streamSSE('storyboard', {
            docId: target.docId,
            lang: aiLang(),
            url: target.url,
            force: Boolean(opts.force),
            describe: Boolean(opts.describe),
          }, {
            signal: controller.signal,
            onEvent: (event) => {
              if (!live()) return 'stop';
              const type = event && event.type;
              if (type === 'phase') {
                setStoryboard((current) => ({ ...current, phase: String(event.text || t('storyboard.loadingGen')) }));
              } else if (type === 'progress') {
                const stage = storyboardStageText(event.stage);
                const raw = event.percent;
                const value = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
                setStoryboard((current) => ({
                  ...current,
                  phase: stage || current.phase,
                  percent: Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null,
                }));
              } else if (type === 'done') {
                finished = true;
                const data = event.storyboard && Array.isArray(event.storyboard.cells) ? event.storyboard : null;
                setStoryboard({
                  data,
                  loading: false,
                  phase: '',
                  percent: null,
                  error: data ? '' : '分镜生成完了，但没有拿到可用的分镜数据。',
                  code: '',
                });
                if (data && !silent) {
                  const count = data.frames || data.cells.length;
                  showToast(`分镜已生成 · ${count} 格${data.described ? ' · 含描述' : ''}`);
                }
                return 'stop';
              } else if (type === 'error') {
                finished = true;
                setStoryboard({
                  data: previous,
                  loading: false,
                  phase: '',
                  percent: null,
                  error: friendlyStoryboardError({ code: event.code, message: event.message }),
                  code: String(event.code || ''),
                });
                return 'stop';
              }
              return undefined;
            },
          });
          if (!finished && live()) {
            setStoryboard((current) => (current.loading
              ? { ...current, loading: false, phase: '', error: '连接中断了，没有拿到分镜图，请重试。' }
              : current));
          }
        } catch (caught) {
          if (caught && caught.name === 'AbortError') {
            if (live()) setStoryboard((current) => ({ ...current, loading: false, phase: '', percent: null }));
            return;
          }
          if (live()) {
            setStoryboard({
              data: previous,
              loading: false,
              phase: '',
              percent: null,
              error: friendlyStoryboardError(caught),
              code: String((caught && caught.code) || ''),
            });
          }
        } finally {
          if (active.current && active.current.controller === controller) active.current = null;
        }
      }, [storyboard.loading, storyboard.data, interruptActive, showToast]);

      const cancelStoryboard = useCallback(() => {
        abortActive();
        setStoryboard((current) => ({ ...current, loading: false, phase: '', percent: null }));
        showToast(t('toast.sbCancelled'));
      }, [abortActive, showToast]);

      /* ---- 后台解析队列：GET /jobs 轮询 + 取消 + 一键全部解析 ---- */
      /** 拉一次任务列表：状态迁移时刷新历史；当前视频完成时提示并刷新大纲/分镜。 */
      const refreshJobs = useCallback(async () => {
        let value = null;
        try {
          value = await call('jobs');
        } catch (caught) {
          if (mounted.current) setJobsError(`后台任务加载失败：${String(caught?.message ?? caught)}`);
          return;
        }
        if (!mounted.current) return;
        const next = value && typeof value === 'object' ? value : {};
        const list = Array.isArray(next.jobs) ? next.jobs.filter(Boolean) : [];
        const activeCount = list.reduce((sum, job) => sum + (jobActive(job) ? 1 : 0), 0);
        const prev = jobsRef.current;
        jobsRef.current = list;
        jobsActiveRef.current = Number(next.active) > 0 ? Number(next.active) : activeCount;
        const snapshot = {
          concurrency: Number(next.concurrency) || 0,
          active: Number(next.active) || activeCount,
          running: Number(next.running) || 0,
          jobs: list,
        };
        const signature = JSON.stringify(snapshot);
        if (jobsSigRef.current !== signature) {
          jobsSigRef.current = signature;
          setJobs(snapshot);
        }
        setJobsError('');
        const prevByDoc = buildJobsByDoc(prev);
        const nextByDoc = buildJobsByDoc(list);
        const finished = [];
        for (const [docId, job] of nextByDoc.entries()) {
          const before = prevByDoc.get(docId);
          const terminal = job.status === 'done' || job.status === 'failed';
          if (!terminal) continue;
          const wasActive = before && jobActive(before);
          const isNew = !before || before.status !== job.status;
          if (wasActive || (jobsSeen.current && isNew)) finished.push(job);
        }
        if (jobsSeen.current && finished.length) void refreshHistory();
        jobsSeen.current = true;
        const current = docRef.current;
        for (const job of finished) {
          if (!current || job.docId !== current.docId) continue;
          if (job.status === 'done') {
            showToast(t('toast.parseDone'));
            void loadAnalysisCache(current);
            void loadOutline(current);
            void loadStoryboard(current, { silent: true });
          } else if (job.status === 'failed') {
            showToast(`后台解析失败：${String(job.error || '未知错误')}`);
          }
        }
      }, [refreshHistory, showToast, loadAnalysisCache, loadOutline, loadStoryboard]);

      /** 取消某个 docId 的后台任务（历史行 / 详情工具条共用）。 */
      const cancelJob = useCallback(async (jobOrDoc) => {
        const docId = String((jobOrDoc && jobOrDoc.docId) || jobOrDoc || '');
        if (!docId) { showToast(t('toast.noDocIdCancel')); return; }
        try {
          await post('jobs/cancel', { docId });
          if (!mounted.current) return;
          showToast(t('toast.parseCancelled'));
          void refreshJobs();
        } catch (caught) {
          if (mounted.current) showToast(`取消失败：${String(caught?.message ?? caught)}`);
        }
      }, [refreshJobs, showToast]);

      /** 任务抽屉「重试」：把失败的 docId 重新入队。 */
      const retryJob = useCallback(async (job) => {
        const docId = String((job && job.docId) || '');
        if (!docId) { showToast(t('toast.noDocIdRetry')); return; }
        try {
          await post('jobs', { docId, describe: true });
          if (!mounted.current) return;
          showToast(t('toast.jobRequeued'));
          void refreshJobs();
        } catch (caught) {
          if (mounted.current) showToast(`重试失败：${String(caught?.message ?? caught)}`);
        }
      }, [refreshJobs, showToast]);

      /** 任务抽屉「清除已完成」。 */
      const clearDoneJobs = useCallback(async () => {
        try {
          await post('jobs/clear', {});
          if (!mounted.current) return;
          showToast(t('toast.jobsCleared'));
          void refreshJobs();
        } catch (caught) {
          if (mounted.current) showToast(`清除失败：${String(caught?.message ?? caught)}`);
        }
      }, [refreshJobs, showToast]);

      /** 首页「全部解析」：第一次点击进入确认，第二次才真正提交。 */
      const parseAllJobs = useCallback(async () => {
        if (parseAllBusy) return;
        if (!parseAllConfirm) {
          if (!historyItems.length) { showToast(t('toast.noHistory')); return; }
          setParseAllConfirm(true);
          return;
        }
        setParseAllConfirm(false);
        setParseAllBusy(true);
        try {
          const value = await post('jobs/all', { limit: 20, describe: true });
          if (!mounted.current) return;
          const started = Number(value && value.started) || 0;
          const skipped = Number(value && value.skipped) || 0;
          showToast(`已开始 ${started} 个，跳过 ${skipped} 个`);
          void refreshJobs();
        } catch (caught) {
          if (mounted.current) showToast(`批量解析失败：${String(caught?.message ?? caught)}`);
        } finally {
          if (mounted.current) setParseAllBusy(false);
        }
      }, [parseAllBusy, parseAllConfirm, historyItems.length, showToast, refreshJobs]);

      /* ---- 原文双语对照：GET /translate 读缓存，没有就 POST SSE 生成（独立取消，不打断其它请求） ---- */

      const loadTranslation = useCallback(async (video, lang, options) => {
        const target = video ?? docRef.current;
        const targetLang = lang || preferredTranslateLang(target);
        if (!target || !target.docId || !hasTranscript(target) || !mounted.current) return;
        if (translationAbort.current) { try { translationAbort.current.abort(); } catch { /* ignore */ } }
        const controller = new AbortController();
        translationAbort.current = controller;
        setTranslation({ ...EMPTY_TRANSLATION, lang: targetLang, loading: true, phase: '正在读取翻译缓存…' });
        try {
          const cached = await call('translate', { docId: target.docId, lang: targetLang }, { signal: controller.signal });
          if (!mounted.current || controller.signal.aborted) return;
          if (cached && Array.isArray(cached.translations) && cached.translations.length) {
            setTranslation({
              lang: cached.lang || targetLang, loading: false, phase: '', percent: null, error: '', code: '',
              data: cached, cached: true, createdAt: Number(cached.createdAt) || 0,
            });
            return;
          }
        } catch (caught) {
          if (caught && caught.name === 'AbortError') return;
          /* 缓存读取失败就继续走生成 */
        }
        if (!mounted.current || controller.signal.aborted) return;
        setTranslation((current) => ({ ...current, loading: true, phase: t('transcript.translating'), percent: null }));
        let finished = false;
        try {
          await streamSSE('translate', {
            docId: target.docId,
            url: target.url,
            lang: targetLang,
            force: options && options.force ? true : undefined,
          }, {
            signal: controller.signal,
            onEvent: (event) => {
              if (!mounted.current || controller.signal.aborted) return 'stop';
              const type = event && event.type;
              if (type === 'phase') {
                setTranslation((current) => ({ ...current, phase: String(event.text ?? '') || current.phase }));
                return undefined;
              }
              if (type === 'progress') {
                const raw = event.percent;
                const percent = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
                const stage = translateStageText(event.stage);
                setTranslation((current) => ({
                  ...current,
                  percent: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null,
                  phase: stage || current.phase,
                }));
                return undefined;
              }
              if (type === 'done') {
                finished = true;
                const translations = Array.isArray(event.translations) ? event.translations : [];
                const data = {
                  docId: event.docId || target.docId,
                  lang: event.lang || targetLang,
                  langLabel: event.langLabel || '',
                  count: Number(event.count) || translations.length,
                  translations,
                };
                setTranslation({
                  lang: data.lang, loading: false, phase: '', percent: null, error: '', code: '',
                  data, cached: Boolean(event.cached), createdAt: 0,
                });
                return 'stop';
              }
              if (type === 'error') {
                finished = true;
                setTranslation((current) => ({
                  ...current, loading: false, phase: '', percent: null,
                  error: friendlyTranslateError({ code: event.code, message: event.message }),
                  code: String(event.code || ''),
                }));
                return 'stop';
              }
              return undefined;
            },
          });
          if (!finished && mounted.current && !controller.signal.aborted) {
            setTranslation((current) => ({ ...current, loading: false, phase: '', percent: null, error: '连接中断了，没拿到译文，请重试。' }));
          }
        } catch (caught) {
          if (caught && caught.name === 'AbortError') {
            if (mounted.current) setTranslation((current) => ({ ...current, loading: false, phase: '', percent: null }));
          } else if (mounted.current) {
            setTranslation((current) => ({
              ...current, loading: false, phase: '', percent: null,
              error: friendlyTranslateError(caught),
              code: String((caught && caught.code) || ''),
            }));
          }
        } finally {
          if (translationAbort.current === controller) translationAbort.current = null;
        }
      }, []);

      /** 取消翻译（保留已翻译内容）。 */
      const cancelTranslation = useCallback(() => {
        if (translationAbort.current) { try { translationAbort.current.abort(); } catch { /* ignore */ } translationAbort.current = null; }
        setTranslation((current) => ({ ...current, loading: false, phase: '', percent: null }));
        showToast(t('toast.translateCancelled'));
      }, [showToast]);

      /* ---- 无字幕自动转写：asr 开启且 autoTranscribe 为真时自动跑一次（同一视频只触发一次） ---- */

      useEffect(() => {
        const video = doc;
        if (!video || hasTranscript(video) || !asr || asr.enabled === false || asr.ready === false) return;
        const config = asr.config || {};
        if (config.autoTranscribe === false) return;
        const docId = String(video.docId || '');
        if (!docId) return;
        if (autoAsrRef.current.has(docId)) return;
        autoAsrRef.current.set(docId, 'running');
        void runTranscribe(video, { auto: true });
      }, [doc, asr, runTranscribe]);

      /* ---- 思维导图懒加载：切到该页签且还没有数据/错误时才请求 ---- */

      useEffect(() => {
        if (tab !== 'mindmap' || !doc || mindmap.loading || mindmap.data || mindmap.error) return;
        void loadMindmap(doc, false);
      }, [tab, doc, mindmap.loading, mindmap.data, mindmap.error, loadMindmap]);

      /* ---- 分镜懒加载：切到该页签、还没有数据/错误时才读缓存（无缓存时 loadStoryboard 会继续生成） ---- */

      useEffect(() => {
        if (tab !== 'storyboard' || !doc || storyboard.loading || storyboard.data || storyboard.error) return;
        void loadStoryboard(doc, { describe: sbDescribe });
      }, [tab, doc, storyboard.loading, storyboard.data, storyboard.error, sbDescribe, loadStoryboard]);

      /* ---- 双语懒加载：切到原文页、开启双语且当前语言还没数据时才请求（缓存优先，错误后等用户重试） ---- */

      const translateTarget = trLang || preferredTranslateLang(doc);

      useEffect(() => {
        if (!translateOn || tab !== 'transcript' || !doc || !hasTranscript(doc)) return;
        if (translation.loading || translation.error) return;
        if (translation.data && translation.lang === translateTarget) return;
        void loadTranslation(doc, translateTarget, {});
      }, [translateOn, tab, doc, translateTarget, translation.loading, translation.data, translation.lang, translation.error, loadTranslation]);

      /* ---- 解析：/resolve 可 aborts，切换视频时中断上一条 ---- */

      const resolve = useCallback(async (raw, options) => {
        const text = String(raw ?? url ?? '').trim();
        if (!text) {
          setError('先粘贴一个视频链接，例如 https://www.bilibili.com/video/BV...');
          return;
        }
        interruptActive();
        const controller = new AbortController();
        const ticket = resolveTicket.current + 1;
        resolveTicket.current = ticket;
        active.current = { controller, kind: 'resolve' };
        setResolveBusy(true);
        setError('');
        resetPanels();
        setDoc(null);
        docRef.current = null;
        setUrl(text);
        let followUp = null;
        let queued = false;
        let cachedSummary = false;
        try {
          const video = await call('resolve', { url: text, force: options && options.force ? 1 : undefined, lang: aiLang() }, { signal: controller.signal });
          if (!mounted.current || (active.current && active.current.controller !== controller && active.current.kind === 'resolve')) return;
          if (!video || !video.docId) throw makeError('插件主机没有返回视频信息', 'internal');
          setDoc(video);
          docRef.current = video;
          setTab('summary');
          pendingSeek.current = null;
          setMindmap(EMPTY_MINDMAP);
          setMmExpanded({});
          setStoryboard(EMPTY_STORYBOARD);
          setSbDescribe(false);
          setOutline(EMPTY_OUTLINE);
          setOutlineView('list');
          // host 0.4.0：doc 可能带分析缓存（summary / chapters / mindmap / chat），有缓存就直接回填。
          const cache = readCachedAnalysis(video);
          if (cache) {
            applyAnalysisCache(cache);
            cachedSummary = Boolean(cache.summary);
          }
          void refreshHistory(); // host 在 /resolve 成功时已写入历史，客户端只重新拉取
          // 解析成功即入队后台生成（总结 / 导图 / 分镜 / 画面描述）；已在跑或分析完整时不重复提交。
          const runningJob = activeJobForDoc(jobsRef.current, video.docId);
          const complete = Boolean(cache && cache.summary && cache.chapters && cache.mindmap);
          // 从历史记录回看时不排队重跑；force 只用于重新拉元信息，不再触发重新分析。
          const fromHistory = Boolean(options && options.fromHistory);
          const shouldQueue = !runningJob && !autoQueueRef.current.has(video.docId) && !fromHistory && !complete;
          if (shouldQueue) {
            autoQueueRef.current.add(video.docId);
            try {
              const enqueued = await post('jobs', { docId: video.docId, describe: true }, { signal: controller.signal });
              if (!mounted.current) return;
              const job = enqueued && enqueued.job;
              if (job) {
                queued = true;
                jobsRef.current = [...jobsRef.current.filter((item) => item && item.docId !== job.docId), job];
                setJobs((current) => ({
                  ...current,
                  jobs: jobsRef.current,
                }));
                void refreshJobs();
              }
            } catch (caught) {
              if (caught && caught.name === 'AbortError') return;
              queued = false; // 老 host / 网络错误：回退到内联总结，不能把解析弄坏
            }
          }
          // 后台已接手时不跑内联总结，等 job 完成后再回填；否则保持原来的内联行为。
          if (!queued) followUp = video;
        } catch (caught) {
          if (caught && caught.name === 'AbortError') return;
          if (mounted.current) setError(friendlyResolveError(caught, text));
        } finally {
          if (active.current && active.current.controller === controller) active.current = null;
          if (resolveTicket.current === ticket && mounted.current) setResolveBusy(false);
        }
        if (followUp && hasTranscript(followUp) && !cachedSummary) void runSummary(followUp);
      }, [url, interruptActive, resetPanels, refreshHistory, runSummary, applyAnalysisCache, refreshJobs]);

      /* ---- 追问：带最近 6 条 history 流式回答 ---- */

      const sendAsk = useCallback(async (raw) => {
        const video = docRef.current;
        const question = String(raw ?? '').trim();
        if (!video || !question || askBusyRef.current || !mounted.current) return;
        const prior = chatRef.current
          .filter((message) => message && message.text && !message.streaming)
          .slice(-6)
          .map((message) => ({ role: message.role === 'user' ? 'user' : 'assistant', text: String(message.text) }));
        interruptActive();
        const controller = new AbortController();
        active.current = { controller, kind: 'ask' };
        askBusyRef.current = true;
        setAskBusy(true);
        setAskInput('');
        setChat((current) => [...current, { role: 'user', text: question }, { role: 'assistant', text: '', phase: t('ask.thinking'), streaming: true }]);
        const live = () => active.current && active.current.controller === controller && mounted.current;
        const patchLast = (patch) => setChat((current) => {
          if (!current.length) return current;
          const next = current.slice();
          next[next.length - 1] = { ...next[next.length - 1], ...patch };
          return next;
        });
        let finished = false;
        try {
          await streamSSE('analyze', { docId: video.docId, url: video.url, mode: 'ask', question, history: prior, lang: aiLang() }, {
            signal: controller.signal,
            onEvent: (event) => {
              if (!live()) return 'stop';
              const type = event && event.type;
              if (type === 'delta') {
                const extra = String(event.text ?? '');
                if (extra) setChat((current) => {
                  if (!current.length) return current;
                  const next = current.slice();
                  const last = next[next.length - 1];
                  next[next.length - 1] = { ...last, phase: '', text: String(last.text ?? '') + extra };
                  return next;
                });
              } else if (type === 'phase') {
                patchLast({ phase: String(event.text ?? '') });
              } else if (type === 'done') {
                finished = true;
                patchLast({
                  streaming: false,
                  phase: '',
                  text: event.text ? String(event.text) : undefined,
                  citations: sanitizeCitations(event.citations),
                });
                void refreshHistory(); // host 在追问成功时写入历史，这里重新拉取
                return 'stop';
              } else if (type === 'error') {
                finished = true;
                patchLast({ streaming: false, phase: '', error: `回答失败：${String(event.message ?? '未知错误')}` });
                return 'stop';
              }
              return undefined;
            },
          });
          if (!finished && live()) patchLast({ streaming: false, phase: '', error: '连接中断了，回答没有生成完，请重试。' });
        } catch (caught) {
          if (!(caught && caught.name === 'AbortError') && live()) patchLast({ streaming: false, phase: '', error: friendlyStreamError(caught, t('ask.title')) });
        } finally {
          if (active.current && active.current.controller === controller) active.current = null;
          askBusyRef.current = false;
          if (mounted.current) setAskBusy(false);
        }
      }, [interruptActive, refreshHistory]);

      /* ---- 设置：凭证 ---- */

      const submitCookie = useCallback(async (value, okMessage) => {
        setSavingCookie(true);
        setCookieNote('');
        try {
          await post('credentials', { bilibiliCookie: String(value ?? '').trim() });
          if (!mounted.current) return;
          setCookieNote(okMessage || '已保存，B 站字幕能力已刷新');
          setCookie('');
          await refreshStatus();
        } catch (caught) {
          if (mounted.current) setCookieNote(`保存失败：${String(caught?.message ?? caught)}`);
        } finally {
          if (mounted.current) setSavingCookie(false);
        }
      }, [refreshStatus]);

      const submitYoutube = useCallback(async (cookieValue, fileValue, okMessage) => {
        setSavingYt(true);
        setYtNote('');
        try {
          await post('credentials', {
            youtubeCookie: String(cookieValue ?? '').trim(),
            youtubeCookiesFile: String(fileValue ?? '').trim(),
          });
          if (!mounted.current) return;
          setYtNote(okMessage || t('settings.youtubeSaved'));
          setYtCookie('');
          setYtCookieFile('');
          await refreshStatus();
        } catch (caught) {
          if (mounted.current) setYtNote(`保存失败：${String(caught?.message ?? caught)}`);
        } finally {
          if (mounted.current) setSavingYt(false);
        }
      }, [refreshStatus]);

      /* --------------------------------------------------------------- 副作用 */

      useEffect(() => () => {
        mounted.current = false;
        try { if (active.current && active.current.controller) active.current.controller.abort(); } catch { /* ignore */ }
      }, []);

      useEffect(() => { void refreshStatus(); void refreshHistory(); void refreshAsr(); void loadInstallPlan(); }, [refreshStatus, refreshHistory, refreshAsr, loadInstallPlan]);

      // 后台解析队列轮询：挂载立即拉一次；有任务 2s、空闲 10s；页面隐藏时暂停（保持 10s 心跳）。
      useEffect(() => {
        let stopped = false;
        let timer = 0;
        const schedule = (ms) => {
          if (stopped || typeof window.setTimeout !== 'function') return;
          timer = window.setTimeout(() => { void tick(); }, ms);
        };
        const tick = async () => {
          if (stopped) return;
          if (typeof document !== 'undefined' && document.hidden) { schedule(JOBS_IDLE_MS); return; }
          await refreshJobs();
          if (stopped) return;
          schedule(jobsActiveRef.current > 0 ? JOBS_ACTIVE_MS : JOBS_IDLE_MS);
        };
        void tick();
        return () => {
          stopped = true;
          try { if (timer) window.clearTimeout(timer); } catch { /* ignore */ }
        };
      }, [refreshJobs]);

      // 章节 / 关键画面共用同一份大纲：进入任一页签时按 docId 拉一次。
      useEffect(() => {
        if (tab !== 'chapters' || !doc) return;
        if (!outline.loading && !outline.loaded && !outline.error) void loadOutline(doc);
      }, [tab, doc, outline.loading, outline.loaded, outline.error, loadOutline]);

      useEffect(() => {
        if (!overlay) return undefined;
        const onKeyDown = (event) => { if (event && event.key === 'Escape') setOverlay(''); };
        try {
          if (typeof window.addEventListener === 'function') window.addEventListener('keydown', onKeyDown);
        } catch { return undefined; }
        return () => {
          try { if (typeof window.removeEventListener === 'function') window.removeEventListener('keydown', onKeyDown); } catch { /* ignore */ }
        };
      }, [overlay]);

      // DSH 语言变化时重渲染：auto 模式下界面语言跟着切（订阅返回清理函数）。
      useEffect(() => {
        const service = localeService;
        if (!service || typeof service.subscribe !== 'function') return undefined;
        let off = null;
        try { off = service.subscribe(() => setLangTick((value) => value + 1)); } catch { return undefined; }
        return () => { if (typeof off === 'function') { try { off(); } catch { /* ignore */ } } };
      }, []);

      const changeLang = useCallback((value) => {
        writeLangSetting(value);
        setLangSetting(value);
      }, []);

      /* ---------------------------------------------------------------- 渲染 */

      const openSettings = () => { setOverlay('settings'); setCookieNote(''); setAsrNote(''); void refreshAsr(); void loadAsrModels(); void loadInstallPlan(); void refreshStorage(); };

      /** 历史项点击：host 记录里 url 是原链接，优先用 url 重新解析。 */
      const openHistoryItem = (item) => {
        setOverlay('');
        const target = (item && (item.url || item.docId)) || '';
        if (!target) { setError('这条历史记录没有链接，无法重新解析。'); return; }
        // 历史记录只是「回看」：拉一次最新元信息即可，不要因此重新排队跑一遍分析。
        void resolve(target, { force: true, fromHistory: true });
      };

      const copyAllSegments = (list) => {
        const items = list ?? [];
        if (!items.length) { showToast(t('toast.noSegments')); return; }
        const lines = [];
        for (const item of items) {
          const segment = item && item.segment ? item.segment : item;
          if (!segment) continue;
          lines.push(`[${fmtTime(segment.start)}] ${segment.text}`);
          if (item && item.translation) lines.push(`  译文：${item.translation}`);
        }
        void copy(lines.join('\n'), `已复制 ${items.length} 条字幕`);
      };

      const jobList = Array.isArray(jobs.jobs) ? jobs.jobs.filter(Boolean) : [];
      const jobActiveCount = jobList.filter((job) => jobActive(job)).length;
      const jobsByDoc = buildJobsByDoc(jobs.jobs);
      const currentJob = doc ? jobsByDoc.get(doc.docId) : null;
      const jobsActiveCount = Number(jobs.active) > 0 ? Number(jobs.active) : Array.from(jobsByDoc.values()).filter(jobActive).length;
      // 当前视频的后台任务已经有工具栏进度条；全局任务条只在首页，或还有其他视频在排队/解析时才出现，
      // 避免同屏重复显示两条一样的「后台解析 N% · stage」。
      const otherJobsActive = Math.max(0, jobsActiveCount - (currentJob && jobActive(currentJob) ? 1 : 0));

      let tabBody = null;
      if (doc) {
        if (tab === 'summary') {
          tabBody = h(SummaryTab, {
            doc, summary, job: currentJob,
            onRun: () => { void runSummary(doc); },
            onStop: stopSummary,
            onCopy: () => { void copy(summary.text, '已复制总结'); },
            onCopyMarkdown: () => { void copyMarkdown(); },
            onDownloadMarkdown: downloadMarkdown,
            onGoSettings: openSettings,
            onSeek: seekTo,
          });
        } else if (tab === 'chapters') {
          tabBody = h(ChaptersTab, {
            outline, doc, view: outlineView, onView: setOutlineView,
            onSeek: seekTo,
            onRetry: () => { void loadOutline(doc); },
            onGenerate: () => { void generateVisuals(doc, Boolean(outline.data && outline.data.visuals)); },
            onCancel: cancelVisuals,
            hint: outline.data && outline.data.hint ? String(outline.data.hint) : '',
            titlesBusy: titlesLoading || mindmap.loading,
            onGenerateTitles: () => { void generateChapterTitles(docRef.current); },
            onGoMindmap: () => setTab('mindmap'),
          });
        } else if (tab === 'transcript') {
          tabBody = h(TranscriptTab, {
            doc, query: segQuery, showAll: segAll,
            onQuery: (value) => setSegQuery(value),
            onShowAll: () => setSegAll(true),
            onCopySegment: (segment) => { void copy(`[${fmtTime(segment.start)}] ${segment.text}`, '已复制这条字幕'); },
            onCopyAll: copyAllSegments,
            onGoSettings: openSettings,
            onSeek: seekTo,
            onImport: importTranscript, importing,
            translate: translation, translateOn, targetLang: translateTarget,
            follow,
            onToggleTranslate: () => setTranslateOn((value) => !value),
            onTargetLang: (lang) => setTrLang(lang),
            onToggleFollow: () => setFollow((value) => !value),
            onCancelTranslate: cancelTranslation,
            onRetryTranslate: () => { void loadTranslation(doc, translateTarget, { force: true }); },
          });
        } else if (tab === 'mindmap') {
          tabBody = h(MindmapTab, {
            doc, mindmap, expanded: mmExpanded,
            onRetry: () => { void loadMindmap(doc, true); },
            onExpandAll: expandMindmapAll,
            onCollapseAll: collapseMindmapAll,
            onToggle: toggleMindmapNode,
            onSeek: seekTo,
            onGoTranscript: () => { void runTranscribe(doc); },
          });
        } else if (tab === 'storyboard') {
          tabBody = h(StoryboardTab, {
            doc, storyboard, describe: sbDescribe,
            onDescribe: (value) => setSbDescribe(Boolean(value)),
            onGenerate: () => { void loadStoryboard(doc, { force: Boolean(storyboard.data), describe: sbDescribe }); },
            onCancel: cancelStoryboard,
            onSeek: seekTo,
          });
        }
      }

      /** 返回会话列表：layout 服务把当前 main 面板切回 null。 */
      const layoutService = getLayoutService();
      const canGoBack = Boolean(layoutService);
      /** 清空当前视频状态，回到插件首页（大输入框 + 最近分析）。 */
      const resetToHome = useCallback(() => {
        abortActive();
        autoQueueRef.current.clear();
        docRef.current = null;
        setDoc(null);
        setUrl('');
        setError('');
        setSummary(EMPTY_SUMMARY);
        setChapters(EMPTY_CHAPTERS);
        setTranscribe(EMPTY_TRANSCRIBE);
        setMindmap(EMPTY_MINDMAP);
        setMmExpanded({});
        setStoryboard(EMPTY_STORYBOARD);
        setSbDescribe(false);
        setOutline(EMPTY_OUTLINE);
        setPlaybackTime(null);
        setChat([]);
        chatRef.current = [];
        setAskInput('');
        setAskBusy(false);
        askBusyRef.current = false;
        setTab('summary');
        setSegQuery('');
        setSegAll(false);
        setOverlay('');
        setParseAllConfirm(false);
        pendingSeek.current = null;
        void refreshHistory();
      }, [abortActive, refreshHistory]);

      /** 「← 返回」：正在看视频 → 回插件首页；已经在首页 → 回上层对话界面。 */
      const goBack = () => {
        if (docRef.current) { resetToHome(); return; }
        try { getLayoutService()?.selectPanel(null); } catch { /* 服务不可用：按钮已隐藏 */ }
      };

      /** 页签状态点：ready（有内容）/ loading（后台在跑且未生成）/ empty（还没生成）。 */
      const tabDotState = (id) => {
        const jobRunning = Boolean(currentJob && jobActive(currentJob));
        if (id === 'summary') {
          if (summary.text) return 'ready';
          return summary.loading || jobRunning ? 'loading' : 'empty';
        }
        if (id === 'chapters') {
          const items = outline.data && Array.isArray(outline.data.items) ? outline.data.items : [];
          if (items.length) return 'ready';
          return outline.loading || jobRunning ? 'loading' : 'empty';
        }
        if (id === 'transcript') {
          if (hasTranscript(doc)) return 'ready';
          return transcribe.loading || jobRunning ? 'loading' : 'empty';
        }
        if (id === 'storyboard') {
          const cells = storyboard.data && Array.isArray(storyboard.data.cells) ? storyboard.data.cells : [];
          if (cells.length) return 'ready';
          return storyboard.loading || jobRunning ? 'loading' : 'empty';
        }
        if (id === 'mindmap') {
          if (mindmap.data) return 'ready';
          return mindmap.loading || jobRunning ? 'loading' : 'empty';
        }
        return 'empty';
      };

      const banners = [];
      if (error) banners.push(h('div', { key: 'error', className: 'dvv-error' }, error));
      if (resolveBusy) {
        banners.push(h('div', { key: 'resolving', className: 'dvv-loading-block' }, [h('span', { key: 's', className: 'dvv-spinner' }), '正在解析视频信息…']));
      }

      // 首页：居中的解析框 + 下面列历史记录
      let body;
      if (!doc) {
        body = h('div', { key: 'body', className: 'dvv-body dvv-body-home' }, [
          h(HomeHero, {
            key: 'hero', url, busy: resolveBusy, statusError,
            biliReady: Boolean(status && status.bilibili && status.bilibili.cookie),
            onUrl: setUrl,
            onSubmit: () => { void resolve(url); },
            onGoSettings: openSettings,
          }),
          (asr && asr.ready === false && !setupDismissed)
            ? h(SetupCard, {
                key: 'setup', onOpen: openSettings,
                onDismiss: () => { writeSetupDismissed(); setSetupDismissed(true); },
                onInstallAll: (backend) => installComponents('all', backend),
                onCancelInstall: cancelInstall,
                installing: installJob,
              })
            : null,
          historyItems.length
            ? h('div', { key: 'recent', className: 'dvv-home-recent' }, h(HistoryCards, {
                items: historyItems, jobs: jobsByDoc, activeCount: jobsActiveCount,
                parseAllBusy, parseAllConfirm,
                onOpen: openHistoryItem,
                onRemove: (item) => { void removeHistory(item); },
                onFavorite: (item) => { void toggleHistoryFavorite(item); },
                onOpenAll: () => setOverlay('history'),
                onCancelJob: (job) => { void cancelJob(job); },
                onParseAll: () => { void parseAllJobs(); },
              }))
            : h('div', { key: 'none', className: 'dvv-home-none' }, '还没有分析记录，粘贴一个链接开始吧。'),
        ].filter(Boolean));
      } else {
        // 已解析：左栏播放器 + 追问，右栏字幕提示 + 页签（各自滚动）
        body = h('div', { key: 'body', className: 'dvv-body' }, [
          h('div', { key: 'left', className: 'dvv-col-left' }, [
            h(PlayerArea, {
              key: 'player', doc, collapsed: playerCollapsed,
              frameRef, onToggle: togglePlayer, onLoaded: handleFrameLoaded,
            }),
            h(AskPanel, {
              key: 'ask', chat, input: askInput, busy: askBusy, suggestions: summary.suggestions,
              onInput: (value) => setAskInput(value),
              onSend: (value) => { void sendAsk(value); },
              onSeek: seekTo,
            }),
          ].filter(Boolean)),
          h('div', { key: 'right', className: 'dvv-col-right' }, [
            h(TranscriptNote, {
              key: 'note', doc, asr, transcribe,
              onTranscribe: () => { void runTranscribe(doc); },
              onCancel: cancelTranscribe,
              onGoSettings: openSettings,
            }),
            h('div', { key: 'tabs', className: 'dvv-tabbar' }, [
              ...TABS.map((id) => h('button', {
                key: id, type: 'button', className: 'dvv-tab', 'data-active': tab === id ? 'true' : undefined, onClick: () => setTab(id),
              }, [
                h('span', { key: 'l', className: 'dvv-tab-label' }, t('tab.' + id)),
                h('span', { key: 'd', className: 'dvv-tab-dot', 'data-state': tabDotState(id), 'aria-hidden': 'true' }),
              ])),
              h(TimePill, { key: 'clock' }),
            ]),
            h('div', { key: 'pane', className: 'dvv-pane' }, tabBody),
          ]),
        ]);
      }

      return h('div', { className: 'dvv-root', style: { width: '100%', maxWidth: 'none', alignSelf: 'stretch' } }, [
        h(VideoToolbar, {
          key: 'toolbar', doc, job: currentJob, historyCount: historyItems.length, canGoBack, onBack: goBack,
          onCancelJob: (job) => { void cancelJob(job); },
          onRegenerate: (kind) => {
            const target = docRef.current;
            if (!target) return;
            if (kind === 'summary') void runSummary(target);
            else if (kind === 'mindmap') void loadMindmap(target, true);
            else if (kind === 'storyboard') void loadStoryboard(target, { force: true, describe: sbDescribe });
          },
          onExport: (kind) => {
            if (kind === 'markdown') void copyMarkdown();
            else if (kind === 'download') downloadMarkdown();
            else if (kind === 'fulltext') copyAllSegments(transcriptSegments(doc));
          },
          onHistory: () => setOverlay(overlay === 'history' ? '' : 'history'),
          onSettings: () => {
            if (overlay === 'settings') { setOverlay(''); return; }
            openSettings();
          },
        }),
        doc ? h('div', { key: 'inputrow', className: 'dvv-inputrow' }, [
          h('input', {
            key: 'input', className: 'dvv-input', value: url,
            placeholder: t('home.placeholder'),
            'aria-label': t('home.videoLink'),
            onChange: (event) => setUrl(event.target.value),
            onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); void resolve(url); } },
          }),
          h('button', { key: 'go', type: 'button', className: 'dvv-btn', 'data-primary': 'true', disabled: resolveBusy, onClick: () => { void resolve(url); } }, resolveBusy ? t('home.resolving') : t('home.resolve')),
        ]) : null,
        jobActiveCount > 0 && (!doc || otherJobsActive > 0) ? h(GlobalJobbar, {
          key: 'jobbar', jobs: jobList, onExpand: () => setOverlay(overlay === 'jobs' ? '' : 'jobs'),
        }) : null,
        banners.length ? h('div', { key: 'banners', className: 'dvv-banners' }, banners) : null,
        body,
        overlay === 'history' ? h(HistoryDrawer, {
          key: 'drawer', items: historyItems, jobs: jobsByDoc, error: historyError,
          query: historyQuery, filter: historyFilter,
          onQuery: (value) => setHistoryQuery(value),
          onFilter: (value) => setHistoryFilter(value),
          onOpen: openHistoryItem,
          onRemove: (item) => { void removeHistory(item); },
          onFavorite: (item) => { void toggleHistoryFavorite(item); },
          onCancelJob: (job) => { void cancelJob(job); },
          onClear: () => { void clearHistory(); },
          onClose: () => setOverlay(''),
        }) : null,
        overlay === 'jobs' ? h(JobDrawer, {
          key: 'jobdrawer', jobs: jobList,
          onCancel: (job) => { void cancelJob(job); },
          onRetry: (job) => { void retryJob(job); },
          onOpen: (job) => {
            setOverlay('');
            const item = historyItems.find((entry) => entry.docId === job.docId)
              || { docId: job.docId, url: job.url, title: job.title };
            openHistoryItem(item);
          },
          onClearDone: () => { void clearDoneJobs(); },
          onClose: () => setOverlay(''),
        }) : null,
        overlay === 'settings' ? h(SettingsModal, {
          key: 'modal', status, cookie, saving: savingCookie, note: cookieNote,
          onCookie: (value) => setCookie(value),
          onSave: (value) => { void submitCookie(value, '已保存，B 站字幕能力已刷新'); },
          onClear: () => { void submitCookie('', '已清除 B 站 Cookie'); },
          onClose: () => setOverlay(''),
          onRefresh: () => { void refreshStatus(); void refreshAsr(); },
          asr, asrSaving, asrNote, asrError,
          asrModels, asrModelsError, modelDownloading: modelDl,
          onDownloadModel: (id, force) => downloadAsrModels(id, force),
          onCancelDownload: cancelModelDownload,
          onRefreshAsr: () => { void refreshAsr(true); void loadAsrModels(); void loadInstallPlan(); },
          asrPlan, installPlanError: asrPlanError, installJob, installError, onCopyDiagnostics: () => { void copyInstallDiagnostics(); },
          onInstallComponent: (id, backend) => installComponents(id, backend),
          onCancelInstall: cancelInstall,
          onAsrConfig: (patch) => { void submitAsrConfig(patch); },
          doc, lang: langSetting, onLang: changeLang,
          onClearAnalysis: (video) => { void clearAnalysisCache(video); },
          onClearChat: (video) => { void clearChatCache(video); },
          storage, storageLoading, storageError, storageBusy,
          onRefreshStorage: () => { void refreshStorage(); },
          onClearStorage: (kind) => { void clearStorageCache(kind); },
          onPruneStorage: () => { void pruneStorageCache(); },
          ytCookie, ytCookieFile, ytSaving: savingYt, ytNote,
          onYtCookie: (value) => setYtCookie(value),
          onYtCookieFile: (value) => setYtCookieFile(value),
          onSaveYoutube: () => { void submitYoutube(ytCookie, ytCookieFile, t('settings.youtubeSaved')); },
          onClearYoutube: () => { void submitYoutube('', '', t('settings.youtubeCleared')); },
        }) : null,
        toast ? h('div', { key: 'toast', className: 'dvv-toast', role: 'status' }, toast) : null,
      ].filter(Boolean));
    }

    /* ------------------------------------------------------------------ 样式 */

    const CSS = `
.dvv-root,.dvv-root *{box-sizing:border-box}
.dvv-root{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base,Canvas);color:var(--dsw-alias-label-primary,CanvasText)}
/* 顶部紧凑工具栏 */
.dvv-toolbar{flex:none;width:100%;max-width:none;margin:0;display:flex;flex-direction:column;gap:4px;padding:9px 20px 7px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));background:var(--dsw-alias-bg-base,transparent)}
.dvv-toolbar-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
.dvv-toolbar-left{display:flex;align-items:center;gap:10px;min-width:0;flex:1 1 auto}
.dvv-back{flex:none}
.dvv-toolbar-cover{flex:none;width:56px}
.dvv-toolbar-cover .dvv-cover{width:56px;aspect-ratio:16/9;border-radius:6px;object-fit:cover}
.dvv-toolbar-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.dvv-toolbar-title{font-size:14px;line-height:20px;font-weight:650;color:var(--dsw-alias-label-primary,inherit);text-decoration:none;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-all}
.dvv-toolbar-title-plain{font-size:14px;line-height:20px;font-weight:650}
a.dvv-toolbar-title:hover{color:var(--dsw-alias-brand-primary)}
.dvv-toolbar-sub{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,CanvasText)}
.dvv-toolbar-meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,CanvasText)}
.dvv-toolbar-stats{font-variant-numeric:tabular-nums}
.dvv-toolbar-actions{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.dvv-toolbar-author{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dvv-meta{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:1px 0 2px 66px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dvv-meta[data-collapsed="true"]{padding-left:66px}
.dvv-meta-toggle{appearance:none;border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:16px;padding:0 2px;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.dvv-meta-toggle:hover{color:var(--dsw-alias-brand-primary)}
.dvv-menu{position:relative}
.dvv-menu-pop{position:absolute;right:0;top:calc(100% + 4px);z-index:30;min-width:160px;display:flex;flex-direction:column;padding:4px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));background:var(--dsw-alias-bg-overlay,#fff);box-shadow:0 8px 24px rgba(0,0,0,.16)}
.dvv-menu-item{appearance:none;border:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;text-align:left;padding:6px 10px;border-radius:6px;cursor:pointer}
.dvv-menu-item:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14))}
.dvv-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:22px;padding:2px 12px;border-radius:999px;cursor:pointer;white-space:nowrap}
.dvv-btn:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14))}
.dvv-btn[data-primary="true"]{background:var(--dsw-alias-brand-primary);border-color:transparent;color:var(--dsw-alias-bg-base,Canvas);font-weight:600}
.dvv-btn[data-primary="true"]:hover{opacity:.9}
.dvv-btn:disabled{opacity:.5;cursor:not-allowed}
.dvv-inputrow{flex:none;display:flex;gap:8px;padding:0 18px 12px}
.dvv-input{flex:1;min-width:0;font:inherit;font-size:13px;line-height:24px;padding:6px 14px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));background:var(--dsw-alias-bg-layer-1,transparent);color:inherit;outline:none}
.dvv-input:focus{border-color:var(--dsw-alias-brand-primary)}
/* 主体：左栏（播放器 + 追问）/ 右栏（字幕提示 + 页签），各自独立滚动 */
.dvv-banners{flex:none;display:flex;flex-direction:column;padding:0 18px}
.dvv-body{flex:1;min-height:0;display:grid;grid-template-columns:minmax(300px,38%) minmax(0,1fr);gap:14px;padding:6px 18px 16px}
.dvv-body-home{display:flex;flex-direction:column;overflow:hidden}
.dvv-col-left,.dvv-col-right{min-width:0;min-height:0;display:flex;flex-direction:column;gap:10px}
.dvv-col-right{overflow:hidden}
.dvv-col-left>.dvv-player{padding:0}
.dvv-col-left>.dvv-player .dvv-frame-wrap{max-height:30vh}
.dvv-chat-panel{flex:1;min-height:240px;display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));border-radius:12px;background:var(--dsw-alias-bg-layer-1,transparent);overflow:hidden}
.dvv-chat-head{flex:none;display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.dvv-chat-head-title{font-size:12px;line-height:18px;font-weight:650}
.dvv-chat-scroll{flex:1;min-height:0;overflow:auto;padding:8px 12px}
.dvv-chat-panel .dvv-chat,.dvv-chat-panel .dvv-examples{max-width:none;padding:0}
.dvv-chat-panel .dvv-composer{position:static;max-width:none;padding:8px 12px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));background:transparent}
.dvv-error{display:flex;gap:8px;align-items:flex-start;font-size:12px;line-height:19px;color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.1));border-left:3px solid var(--dsw-alias-state-error-primary);border-radius:8px;padding:8px 12px;margin:8px 0}
.dvv-warn{display:flex;gap:8px;align-items:flex-start;font-size:12px;line-height:19px;color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.1));border-left:3px solid var(--dsw-alias-state-warn-primary);border-radius:8px;padding:8px 12px;margin:8px 0}
.dvv-spacer{flex:1}
.dvv-note{font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary)}
.dvv-import{margin-top:6px;display:flex;flex-direction:column;gap:8px;padding:12px 14px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));background:var(--dsw-alias-bg-layer-1,transparent)}
.dvv-import-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dvv-import-text{min-height:140px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.6}
.dvv-home{flex:none;display:flex;flex-direction:column;gap:14px;width:100%;max-width:820px;margin:0 auto;padding:3.5vh 18px 10px}
.dvv-home-hero{display:flex;flex-direction:column;align-items:stretch;text-align:left;gap:10px}
.dvv-home-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap}
.dvv-home-headtext{display:flex;flex-direction:column;gap:3px;min-width:0}
.dvv-home-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}
.dvv-home-title{margin:0;font-size:21px;line-height:28px;font-weight:700;letter-spacing:-.2px;color:var(--dsw-alias-label-primary,inherit)}
.dvv-home-sub{margin:0;max-width:640px;font-size:12.5px;line-height:19px;font-weight:400;color:var(--dsw-alias-label-secondary)}
.dvv-home-chips{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;margin:0}
.dvv-home-chip{appearance:none;font:inherit;font-size:12px;line-height:18px;padding:5px 12px;border-radius:999px;cursor:pointer;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1,transparent);border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));transition:border-color .15s ease,background .15s ease}
.dvv-home-chip:hover{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.1))}
.dvv-home-chip:disabled{opacity:.55;cursor:not-allowed}
.dvv-home-tip{flex:none;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);opacity:.65;margin-left:4px;white-space:nowrap}
.dvv-home-form{display:flex;gap:8px;width:100%;max-width:none;margin-top:2px}
.dvv-home-input{flex:1;min-width:0;font:inherit;font-size:14px;line-height:26px;padding:9px 18px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));background:var(--dsw-alias-bg-layer-1,transparent);color:inherit;outline:none;transition:border-color .15s ease,box-shadow .15s ease}
.dvv-home-input:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent)}
.dvv-home-btn{flex:none;padding:0 22px;border-radius:999px;font-size:13px}
.dvv-home-hint{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px;margin-top:4px;padding:6px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));background:var(--dsw-alias-bg-layer-1,transparent);font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary)}
.dvv-btn-mini{padding:0 10px;line-height:22px;font-size:12px;border-radius:999px}
.dvv-home-recent{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;width:100%;max-width:960px;margin:8px auto 0;padding:0 2px 12px}
.dvv-recent-cards .dvv-recent-head{justify-content:flex-start}
.dvv-cards-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(196px,1fr));gap:12px}
@media (min-width:820px){.dvv-cards-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
.dvv-vcard{position:relative;display:flex;flex-direction:column;min-width:0;border-radius:12px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));background:var(--dsw-alias-bg-layer-1,transparent);cursor:pointer;overflow:hidden;transition:border-color .15s ease,transform .12s ease}
.dvv-vcard:hover{border-color:var(--dsw-alias-brand-primary);transform:translateY(-1px)}
.dvv-vcard-cover{position:relative;aspect-ratio:16/9;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));overflow:hidden}
.dvv-vcard-cover .dvv-hist-cover{width:100%;height:100%;aspect-ratio:auto;border-radius:0;object-fit:cover}
.dvv-vcard-dur{position:absolute;right:6px;bottom:6px;padding:1px 6px;border-radius:5px;background:var(--dsw-alias-bg-overlay,rgba(0,0,0,.55));color:var(--dsw-alias-label-primary);font-size:10px;line-height:15px;font-variant-numeric:tabular-nums}
.dvv-vcard-plat{position:absolute;left:6px;top:6px}
.dvv-vcard-body{display:flex;flex-direction:column;gap:4px;padding:8px 10px 6px;min-width:0}
.dvv-vcard-title{font-size:13px;line-height:19px;font-weight:600;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-all}
.dvv-vcard-sub{display:flex;flex-wrap:wrap;gap:8px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.dvv-vcard-badges{display:flex;flex-wrap:wrap;gap:6px;margin-top:1px}
.dvv-vcard-job{padding:0 10px 8px}
.dvv-vcard .dvv-job-failed{display:block;padding:0 10px 8px}
.dvv-vcard-actions{position:absolute;right:6px;top:6px;display:flex;align-items:center;gap:4px;opacity:0;transition:opacity .15s ease}
.dvv-vcard:hover .dvv-vcard-actions,.dvv-vcard:focus-within .dvv-vcard-actions{opacity:1}
.dvv-vcard-more{width:22px;height:22px;border-radius:50%;border:none;padding:0;line-height:20px;text-align:center;cursor:pointer;background:var(--dsw-alias-bg-overlay,rgba(0,0,0,.5));color:var(--dsw-alias-label-primary);font-size:14px}
.dvv-vcard-menu{position:absolute;right:0;top:26px;z-index:25;display:flex;flex-direction:column;min-width:132px;padding:4px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));background:var(--dsw-alias-bg-overlay,#fff);box-shadow:0 8px 24px rgba(0,0,0,.18)}
.dvv-vcard-mi{appearance:none;border:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;text-align:left;padding:6px 10px;border-radius:6px;cursor:pointer;white-space:nowrap}
.dvv-vcard-mi:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14))}
.dvv-home-none{flex:none;width:100%;max-width:640px;margin:14px auto 0;padding:18px 0;text-align:center;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dvv-cover{flex:none;width:212px;aspect-ratio:16/9;border-radius:10px;overflow:hidden;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12))}
.dvv-cover img{display:block;width:100%;height:100%;object-fit:cover}
.dvv-cover-ph{display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--dsw-alias-label-secondary,CanvasText)}
/* 平台小徽标：底色是硬编码平台色（两套主题下都成立），白字是有意为之，不属于主题兜底 */
.dvv-plat{display:inline-block;font-size:11px;line-height:16px;font-weight:600;color:#fff;padding:0 7px;border-radius:999px}
.dvv-plat-compact{font-size:10px;line-height:15px;padding:0 6px}
.dvv-dur{font-size:11px;line-height:16px;padding:0 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dvv-meta-line{display:flex;flex-wrap:wrap;align-items:center;gap:5px;font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary);padding:2px 0 8px}
.dvv-time-pill{margin-left:auto;flex:none;align-self:center;font-size:11px;line-height:18px;padding:0 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dvv-tabbar{flex:none;display:flex;gap:2px;padding:2px 0 6px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.dvv-tab{appearance:none;border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:24px;padding:3px 14px;border-radius:999px;cursor:pointer}
.dvv-tab:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary)}
.dvv-tab[data-active="true"]{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.16));color:var(--dsw-alias-label-primary);font-weight:600}
.dvv-tab{display:inline-flex;align-items:center;gap:6px}
.dvv-tab-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--dsw-alias-label-secondary);opacity:.35}
.dvv-tab-dot[data-state="ready"]{background:var(--dsw-alias-brand-primary);opacity:1}
.dvv-tab-dot[data-state="loading"]{background:var(--dsw-alias-brand-primary);opacity:.9;animation:dvv-pulse 1.1s ease-in-out infinite}
@keyframes dvv-pulse{0%,100%{transform:scale(1);opacity:.45}50%{transform:scale(1.35);opacity:1}}
.dvv-tabpane{padding-top:8px}
.dvv-pane{flex:1;min-height:0;overflow:auto;padding:4px 0 8px}
.dvv-md{font-size:13.5px;line-height:24px;color:var(--dsw-alias-label-primary,inherit)}
.dvv-md-h{margin:14px 0 6px;font-weight:650;color:var(--dsw-alias-label-primary,inherit)}
.dvv-md-h2{font-size:15px;line-height:23px}
.dvv-md-h3{font-size:13.5px;line-height:21px}
.dvv-md-p{margin:6px 0;white-space:pre-wrap;word-break:break-word}
.dvv-md-list{margin:6px 0;padding-left:20px}
.dvv-md-list li{margin:3px 0}
.dvv-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;padding:1px 5px;border-radius:5px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1))}
.dvv-ts{display:inline-block;font-size:11px;line-height:16px;padding:0 6px;border-radius:5px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));color:var(--dsw-alias-brand-primary);font-variant-numeric:tabular-nums;margin:0 1px;white-space:nowrap}
.dvv-ts-btn{cursor:pointer;border:0;font:inherit;font-size:11px;line-height:16px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));color:var(--dsw-alias-brand-primary);transition:background .15s ease,color .15s ease}
.dvv-ts-btn:hover{background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.2));text-decoration:underline}
.dvv-ts-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dvv-caret{display:inline-block;width:7px;height:14px;vertical-align:-2px;margin-left:2px;background:var(--dsw-alias-brand-primary);animation:dvv-blink 1s steps(2,start) infinite}
@keyframes dvv-blink{50%{opacity:0}}
.dvv-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 0 2px}
.dvv-actions-spacer{flex:1}
.dvv-btn[disabled]{opacity:.55;cursor:not-allowed}
.dvv-bg-block{flex-wrap:wrap}
.dvv-bg-block .dvv-note{width:100%;margin:0}
.dvv-loading-block{display:flex;align-items:center;gap:8px;padding:14px 0;font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary)}
.dvv-spinner{display:inline-block;width:12px;height:12px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2,rgba(127,127,127,.35));border-top-color:var(--dsw-alias-brand-primary);animation:dvv-spin .8s linear infinite}
@keyframes dvv-spin{to{transform:rotate(360deg)}}
.dvv-notice{border:1px dashed var(--dsw-alias-border-l1,rgba(0,0,0,.14));border-radius:10px;padding:12px 14px;margin:8px 0}
.dvv-state{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:18px 16px;margin:8px 0;border:1px dashed var(--dsw-alias-border-l1,rgba(0,0,0,.14));border-radius:12px}
.dvv-state-title{font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dvv-state-note{font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary)}
.dvv-state-error{border-color:var(--dsw-alias-state-error-primary,var(--dsw-alias-border-l1))}
.dvv-state-error .dvv-state-title{color:var(--dsw-alias-state-error-primary,inherit)}
.dvv-state-loading{gap:6px;border-style:solid}
.dvv-skel-lines{display:flex;flex-direction:column;gap:8px;width:100%}
.dvv-state-loading .dvv-skel{height:14px;border-radius:6px;margin:0}
.dvv-notice-title{font-size:13px;line-height:20px;font-weight:600;margin-bottom:4px}
.dvv-sum{display:flex;flex-direction:column;gap:12px}
.dvv-sum-big{padding:14px 16px;border-radius:14px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));background:var(--dsw-alias-bg-layer-1,transparent)}
.dvv-sum-big-title{font-size:11px;line-height:16px;letter-spacing:.06em;text-transform:uppercase;color:var(--dsw-alias-label-secondary);margin-bottom:4px}
.dvv-sum-big .dvv-sum-md{font-size:22px;line-height:32px;font-weight:700;letter-spacing:-.2px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.dvv-sum-big .dvv-sum-md p{margin:0}
.dvv-sum-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.dvv-sum-card{display:flex;flex-direction:column;gap:6px;padding:12px 14px;border-radius:12px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));background:var(--dsw-alias-bg-layer-1,transparent);min-width:0}
.dvv-sum-card-title{font-size:12px;line-height:18px;font-weight:650;color:var(--dsw-alias-label-primary)}
.dvv-sum-card .dvv-md{font-size:12px;line-height:19px}
.dvv-sum-fold{border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));padding-top:8px}
.dvv-sum-fold-head{appearance:none;border:none;background:transparent;font:inherit;width:100%;display:flex;align-items:center;gap:8px;padding:4px 0;cursor:pointer;color:var(--dsw-alias-label-primary)}
.dvv-sum-fold-title{font-size:13px;line-height:20px;font-weight:600}
.dvv-sum-fold-arrow{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dvv-sum-fold .dvv-md{font-size:13px;line-height:21px}
.dvv-official{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:10px;padding:10px 12px;margin:10px 0;background:var(--dsw-alias-bg-layer-1,transparent)}
.dvv-skel{height:44px;border-radius:10px;margin-bottom:8px;background:linear-gradient(90deg,var(--dsw-alias-bg-layer-1,rgba(127,127,127,.08)) 25%,var(--dsw-alias-bg-layer-2,rgba(127,127,127,.18)) 37%,var(--dsw-alias-bg-layer-1,rgba(127,127,127,.08)) 63%);background-size:400% 100%;animation:dvv-shimmer 1.3s ease infinite}
@keyframes dvv-shimmer{0%{background-position:100% 0}100%{background-position:0 0}}
.dvv-chlist{display:flex;flex-direction:column;gap:6px;padding-top:2px}
.dvv-ch{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:10px;background:var(--dsw-alias-bg-layer-1,transparent);overflow:hidden}
.dvv-ch-head{display:flex;align-items:center;gap:10px;padding:9px 12px;cursor:pointer}
.dvv-ch-head:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.1))}
/* 章节缩略图：Host /thumb 懒加载；失败隐藏 img 只留占位底色 */
.dvv-ch-thumb{flex:none;width:64px;height:36px;border-radius:6px;overflow:hidden;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.16));border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1))}
.dvv-ch-thumb-img{display:block;width:100%;height:100%;object-fit:cover}
.dvv-ch[data-current="true"]{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.dvv-ch-title{flex:1;min-width:0;font-size:13px;line-height:20px;font-weight:550}
.dvv-ch-chev{flex:none;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dvv-ch-body{border-top:1px dashed var(--dsw-alias-border-l1,rgba(0,0,0,.1));padding:8px 12px;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.dvv-segbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:4px 0 8px}
.dvv-search{flex:1;min-width:150px;font:inherit;font-size:12px;line-height:22px;padding:4px 12px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));background:var(--dsw-alias-bg-layer-1,transparent);color:inherit;outline:none}
.dvv-search:focus{border-color:var(--dsw-alias-brand-primary)}
.dvv-segs{display:flex;flex-direction:column}
.dvv-seg{display:flex;align-items:flex-start;gap:10px;width:100%;text-align:left;border:0;background:transparent;color:inherit;font:inherit;padding:6px 8px;border-radius:8px;cursor:pointer}
.dvv-seg:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.1))}
.dvv-seg-time{flex:none;min-width:46px;font-size:12px;line-height:20px;color:var(--dsw-alias-brand-primary);font-variant-numeric:tabular-nums}
.dvv-seg-text{flex:1;min-width:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);word-break:break-word}
.dvv-seg:hover .dvv-seg-text{color:var(--dsw-alias-label-primary,inherit)}
.dvv-ol-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:10px}
.dvv-ch-view{display:inline-flex;gap:4px}
.dvv-ch-view .dvv-btn{padding:0 8px;font-size:11px;line-height:22px;border-radius:6px}
.dvv-ch{display:flex;align-items:center;gap:10px;padding:9px 12px;cursor:pointer;text-align:left}
.dvv-ch-main{flex:1;min-width:0}
.dvv-ch-top{display:flex;align-items:baseline;gap:8px;min-width:0}
.dvv-ch-gist{margin-top:2px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dvv-ch-desc{margin-top:3px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
.dvv-chat{display:flex;flex-direction:column;gap:10px;padding:4px 0 8px}
.dvv-bubble{max-width:86%;border-radius:12px;padding:8px 12px;font-size:13px;line-height:22px;white-space:pre-wrap;word-break:break-word}
.dvv-bubble[data-role="user"]{align-self:flex-end;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base,Canvas);border-bottom-right-radius:4px}
.dvv-bubble[data-role="assistant"]{align-self:flex-start;max-width:92%;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));color:var(--dsw-alias-label-primary,inherit);border-bottom-left-radius:4px}
.dvv-bubble[data-error="true"]{border:1px solid var(--dsw-alias-state-error-primary);background:transparent;color:var(--dsw-alias-state-error-primary)}
.dvv-bubble .dvv-md{font-size:13px;line-height:22px;max-width:none}
.dvv-examples{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:8px 0 4px}
.dvv-example{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:20px;padding:4px 12px;border-radius:999px;cursor:pointer}
.dvv-example:hover{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.dvv-note-ai{margin-top:6px;color:var(--dsw-alias-brand-primary,#1f6feb)}
.dvv-example[data-ai="true"]{border-style:dashed;color:var(--dsw-alias-label-primary)}
.dvv-composer{display:flex;align-items:flex-end;gap:8px;padding:8px 0 2px}
.dvv-textarea{flex:1;min-width:0;font:inherit;font-size:13px;line-height:21px;min-height:42px;max-height:140px;padding:8px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));background:var(--dsw-alias-bg-layer-1,transparent);color:inherit;outline:none;resize:vertical}
.dvv-textarea:focus{border-color:var(--dsw-alias-brand-primary)}
.dvv-overlay{position:absolute;inset:0;z-index:20;display:flex;justify-content:flex-end;background:var(--dsw-alias-bg-overlay,rgba(0,0,0,.32))}
.dvv-overlay[data-quiet="true"]{background:transparent}
.dvv-drawer{display:flex;flex-direction:column;width:min(420px,92%);height:100%;background:var(--dsw-alias-bg-layer-1,Canvas);border-left:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));box-shadow:-10px 0 32px rgba(0,0,0,.18)}
.dvv-modal{display:flex;flex-direction:column;width:min(600px,94%);max-height:88%;margin:auto;background:var(--dsw-alias-bg-layer-1,Canvas);border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));border-radius:14px;box-shadow:0 18px 48px rgba(0,0,0,.24);overflow:hidden}
.dvv-drawer-head{display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));background:var(--dsw-specific-sidebar-fill,transparent)}
.dvv-drawer-title{flex:1;min-width:0;font-size:14px;line-height:21px;font-weight:600}
.dvv-drawer-body{flex:1;min-height:0;overflow:auto;padding:12px 16px 20px}
.dvv-hist{display:flex;gap:10px;align-items:flex-start;padding:8px;border-radius:10px;cursor:pointer}
.dvv-hist:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.1))}
.dvv-hist-cover{flex:none;width:76px;aspect-ratio:16/9;border-radius:6px;object-fit:cover;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12))}
.dvv-hist-main{flex:1;min-width:0}
.dvv-hist-title{font-size:13px;line-height:19px;font-weight:550;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.dvv-hist-meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:3px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.dvv-job{display:flex;align-items:center;gap:6px;margin-top:4px}.dvv-jobbar{flex:1;min-width:0;height:4px;border-radius:999px;overflow:hidden;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.16))}.dvv-jobbar-fill{height:100%;border-radius:999px;background:var(--dsw-alias-brand-primary);transition:width .25s ease}.dvv-jobbar[data-queued="true"] .dvv-jobbar-fill{width:0!important}
.dvv-job-label{flex:none;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}.dvv-job-failed{font-size:11px;line-height:16px;color:var(--dsw-alias-state-error-primary)}
.dvv-job-chip{display:flex;align-items:center;gap:6px;min-width:0;max-width:300px;padding:2px 4px 2px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:20px}.dvv-job-chip-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}
.dvv-job-chip-x{flex:none;appearance:none;border:0;background:transparent;color:inherit;font-size:14px;line-height:18px;width:18px;height:18px;padding:0;border-radius:50%;cursor:pointer}.dvv-job-chip-x:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.16));color:var(--dsw-alias-state-error-primary)}
.dvv-status-box{display:flex;flex-direction:column;gap:6px;border:1px dashed var(--dsw-alias-border-l1,rgba(0,0,0,.14));border-radius:10px;padding:10px 12px;margin-bottom:14px}
.dvv-kv{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;font-size:12px;line-height:19px}
.dvv-label{font-size:12px;line-height:19px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.dvv-field{display:flex;flex-direction:column;gap:6px;margin-bottom:14px}
.dvv-caps{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));padding-top:12px}
.dvv-cap{display:flex;gap:8px;align-items:flex-start;font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary)}
.dvv-cap-dot{flex:none;width:6px;height:6px;border-radius:50%;margin-top:6px;background:var(--dsw-alias-state-success-primary)}
.dvv-cap-dot[data-ok="false"]{background:var(--dsw-alias-state-warn-primary)}
.dvv-cap-text{flex:1;min-width:0}
.dvv-toast{position:absolute;left:50%;bottom:20px;transform:translateX(-50%);z-index:30;pointer-events:none;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.18));color:var(--dsw-alias-label-primary,inherit);border-radius:999px;padding:5px 14px;font-size:12px;line-height:18px;max-width:80%;text-align:center}
.dvv-player{flex:none}
.dvv-player-bar{display:flex;align-items:center;gap:8px;padding:0 0 6px}
.dvv-player-title{font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.dvv-link-btn{display:inline-flex;align-items:center;text-decoration:none}
.dvv-player-body{display:flex;justify-content:center}
/* 播放器 letterbox：黑底是视频容器需求 */
.dvv-frame-wrap{position:relative;width:100%;max-width:calc(42vh * 16 / 9);aspect-ratio:16 / 9;max-height:42vh;border-radius:10px;overflow:hidden;background:#000;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12))}
.dvv-frame{display:block;width:100%;height:100%;border:0}
.dvv-player-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;width:100%;max-width:calc(42vh * 16 / 9);aspect-ratio:16 / 9;max-height:42vh;border:1px dashed var(--dsw-alias-border-l2,rgba(0,0,0,.2));border-radius:10px;background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary,rgba(0,0,0,.6));text-align:center;padding:12px;box-sizing:border-box}
.dvv-player-empty-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary,rgba(0,0,0,.85))}
.dvv-player-empty-note{font-size:12px;line-height:1.5}
.dvv-recent{margin-top:6px}
.dvv-home-recent .dvv-recent-head{justify-content:center;padding:2px 0 10px}
.dvv-recent-head{display:flex;align-items:baseline;gap:8px;padding:2px 0 8px}
.dvv-hist-list{display:flex;flex-direction:column;gap:2px}
.dvv-jobbar-global{flex:none;display:flex;align-items:center;gap:8px;margin:0 18px;padding:6px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));background:var(--dsw-alias-bg-layer-1,transparent);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dvv-jobbar-global-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-brand-primary);animation:dvv-pulse 1.1s ease-in-out infinite}
.dvv-jobbar-global-text{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.dvv-jobbar-global-stage{color:var(--dsw-alias-label-secondary)}
.dvv-jd-section{display:flex;flex-direction:column;gap:6px;padding:10px 0 4px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.dvv-jd-head{font-size:11px;line-height:16px;letter-spacing:.05em;color:var(--dsw-alias-label-secondary)}
.dvv-jd-row{display:flex;align-items:flex-start;gap:10px;padding:6px 0}
.dvv-jd-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.dvv-jd-title{font-size:13px;line-height:19px;font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dvv-jd-sub{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.dvv-jd-row[data-status="failed"] .dvv-jd-sub{color:var(--dsw-alias-state-error-primary,#c0392b)}
.dvv-jd-actions{flex:none;display:flex;gap:6px}
.dvv-hist-sub{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:2px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
/* 历史搜索 / 收藏筛选 / 星标（第 5 步） */
.dvv-hist-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:2px 0 8px}
.dvv-hist-bar .dvv-search{flex:1;min-width:130px}
.dvv-hist-filters{flex:none;display:flex;gap:4px}
.dvv-btn-mini[data-active="true"]{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary);font-weight:600}
.dvv-hist-count{flex:none;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dvv-fav{flex:none;appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:16px;line-height:24px;padding:0 2px;cursor:pointer;opacity:0}
.dvv-hist:hover .dvv-fav,.dvv-fav[data-on="true"]{opacity:1}
.dvv-fav[data-on="true"]{color:var(--dsw-alias-state-warn-primary)}
.dvv-hist-author{max-width:60%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dvv-hist-cover-ph{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12))}
.dvv-mini{font-size:10px;line-height:15px;padding:0 5px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));color:var(--dsw-alias-label-secondary)}
.dvv-mini[data-ok="false"]{color:var(--dsw-alias-state-warn-primary)}
/* RAG 依据 chip 与「本视频分析缓存」区块 */
.dvv-cites{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:6px;padding-top:6px;border-top:1px dashed var(--dsw-alias-border-l1,rgba(0,0,0,.12))}
.dvv-cites-label{font-size:10px;line-height:15px;color:var(--dsw-alias-label-secondary)}
.dvv-cite{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));color:var(--dsw-alias-brand-primary);font:inherit;font-size:10.5px;line-height:16px;padding:0 6px;border-radius:999px;cursor:pointer;font-variant-numeric:tabular-nums}
.dvv-cite:hover{border-color:var(--dsw-alias-brand-primary)}
.dvv-cache-note{margin:2px 0 6px}
.dvv-cache-box{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));padding-top:12px;margin-top:12px}
.dvv-cache-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px}
.dvv-del{flex:none;appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:16px;line-height:24px;width:24px;height:24px;padding:0;border-radius:50%;cursor:pointer}
.dvv-del:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.16));color:var(--dsw-alias-state-error-primary)}
.dvv-drawer-foot{display:flex;gap:8px;padding:10px 16px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1))}
.dvv-btn[data-danger="true"]{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.dvv-empty-note{font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary);border:1px dashed var(--dsw-alias-border-l1,rgba(0,0,0,.14));border-radius:10px;padding:12px 14px;margin:8px 0}
.dvv-asr-note{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));border-left:3px solid var(--dsw-alias-brand-primary);border-radius:10px;padding:9px 12px;margin:6px 0;background:var(--dsw-alias-bg-layer-1,transparent);display:flex;flex-direction:column;gap:5px}
.dvv-asr-note-title{font-size:13px;line-height:20px;font-weight:600}
.dvv-asr-phase{display:flex;align-items:center;gap:8px;font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary);padding:2px 0}
.dvv-progress{position:relative;height:6px;border-radius:999px;overflow:hidden;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.16));margin:2px 0}
.dvv-progress-fill{height:100%;width:0;border-radius:999px;background:var(--dsw-alias-brand-primary);transition:width .25s ease}
.dvv-progress[data-indeterminate="true"] .dvv-progress-fill{width:35%;animation:dvv-indeterminate 1.1s ease-in-out infinite}
@keyframes dvv-indeterminate{0%{transform:translateX(-120%)}100%{transform:translateX(320%)}}
.dvv-local-badge{display:inline-block;font-size:11px;line-height:16px;font-weight:600;padding:0 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));color:var(--dsw-alias-brand-primary)}
.dvv-meta-sep{opacity:.55}
.dvv-asr-box{display:flex;flex-direction:column;gap:10px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));padding-top:12px;margin-top:12px}
.dvv-asr-head{display:flex;align-items:center;gap:8px}
.dvv-asr-privacy{font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary);border:1px dashed var(--dsw-alias-border-l1,rgba(0,0,0,.14));border-radius:8px;padding:8px 10px}
.dvv-asr-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.dvv-asr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}
.dvv-asr-field{display:flex;flex-direction:column;gap:4px}
.dvv-vseg{display:flex;flex-wrap:wrap;gap:6px}
.dvv-vseg-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;padding:5px 10px;border-radius:999px;cursor:pointer}
.dvv-vseg-btn:hover{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary,inherit)}
.dvv-vseg-btn[data-active="true"]{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary,inherit);font-weight:600}
.dvv-asr-models{display:flex;flex-direction:column;gap:4px}
.dvv-check{display:flex;align-items:flex-start;gap:8px;font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dvv-check input{margin-top:2px;accent-color:var(--dsw-alias-brand-primary)}
.dvv-select{font:inherit;font-size:12px;line-height:22px;padding:2px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));background:var(--dsw-alias-bg-layer-1,Canvas);color:var(--dsw-alias-label-primary,inherit)}
.dvv-input-sm{flex:none;width:120px;font-size:12px;line-height:22px;padding:3px 10px;border-radius:8px}
.dvv-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:17px;word-break:break-all;color:var(--dsw-alias-label-secondary)}
/* 思维导图 */
.dvv-mm{display:flex;flex-direction:column;gap:4px;min-height:0}
.dvv-mm-bar{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:2px 0 4px}
.dvv-mm-bar-title{font-size:13px;line-height:20px;font-weight:650}
.dvv-mm-meta{padding:0 0 6px}
.dvv-mm-zoom{font-size:12px;line-height:20px;min-width:40px;text-align:center;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dvv-mm2-scroll{flex:1;min-height:260px;max-height:min(64vh,720px);overflow:auto;padding:8px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}
.dvv-mm2-box{position:relative;flex:none}
.dvv-mm2-inner{position:absolute;left:0;top:0}
.dvv-mm2-svg{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.dvv-mm2-link{fill:none;stroke-width:1.6;stroke-linecap:round;stroke:var(--dvv-mm-accent,var(--dsw-alias-border-l2))}
.dvv-mm2-node{position:absolute;display:flex;align-items:center;gap:6px;padding:0 10px 0 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);border-left:3px solid var(--dvv-mm-accent,var(--dsw-alias-brand-primary));background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px rgba(15,23,42,.08);overflow:hidden;cursor:pointer;transition:box-shadow .15s ease}
.dvv-mm2-node:hover{box-shadow:0 3px 10px rgba(15,23,42,.16)}
.dvv-mm2-node[data-depth="0"]{background:var(--dsw-alias-bg-overlay);border-color:var(--dvv-mm-accent,var(--dsw-alias-brand-primary))}
.dvv-mm2-title{flex:1;min-width:0;font-size:12.5px;line-height:17px;color:var(--dsw-alias-label-primary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
.dvv-mm2-node[data-depth="0"] .dvv-mm2-title{font-size:13.5px;font-weight:650}
.dvv-mm2-node[data-depth="1"] .dvv-mm2-title{font-weight:600}
.dvv-mm2-count{flex:none;font-size:10px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.dvv-mm-t{flex:none;margin:0;padding:0 5px;border:1px solid var(--dsw-alias-border-l2);border-radius:5px;background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.12));color:var(--dsw-alias-label-secondary);font:inherit;font-size:10px;line-height:16px;font-variant-numeric:tabular-nums;cursor:pointer}
.dvv-mm-t:hover{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
/* 按一级分支分配强调色：全部从 --dsw-alias-* 派生，暗色主题自动跟随 */
.dvv-mm-branch-0{--dvv-mm-accent:var(--dsw-alias-brand-primary)}
.dvv-mm-branch-1{--dvv-mm-accent:color-mix(in srgb, var(--dsw-alias-brand-primary) 62%, var(--dsw-alias-state-success-primary))}
.dvv-mm-branch-2{--dvv-mm-accent:var(--dsw-alias-state-success-primary)}
.dvv-mm-branch-3{--dvv-mm-accent:color-mix(in srgb, var(--dsw-alias-state-success-primary) 55%, var(--dsw-alias-state-warn-primary))}
.dvv-mm-branch-4{--dvv-mm-accent:var(--dsw-alias-state-warn-primary)}
.dvv-mm-branch-5{--dvv-mm-accent:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, var(--dsw-alias-state-error-primary))}
.dvv-mm-branch-6{--dvv-mm-accent:color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, var(--dsw-alias-state-error-primary))}
.dvv-mm-branch-7{--dvv-mm-accent:var(--dsw-alias-state-error-primary)}
.dvv-mm-error{flex-direction:column;align-items:flex-start;gap:8px}

/* 分镜页签：整张分镜图 + 每格时间戳覆盖层 */
.dvv-sb-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px}
.dvv-sb-spacer{flex:1}
.dvv-sb-meta{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dvv-sb-check{display:flex;align-items:center;gap:4px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dvv-sb-progress{display:flex;flex-direction:column;gap:8px;padding:12px 0}
.dvv-outline-hint{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;margin:2px 0 10px;border:1px dashed var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.dvv-outline-hint-text{flex:1 1 220px;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dvv-outline-hint-actions{display:flex;align-items:center;gap:6px}
.dvv-sb-wrap{display:flex;flex-direction:column;gap:14px}
.dvv-sb-sheet{display:flex;flex-direction:column;gap:4px;min-width:0}
.dvv-sb-cap{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dvv-sb{position:relative;width:100%;border-radius:12px;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.dvv-sb-img{display:block;width:100%;height:auto}
.dvv-sb-cell{position:absolute;appearance:none;margin:0;padding:0;border:0;background:transparent;cursor:pointer;outline:none}
.dvv-sb-cell:hover{box-shadow:inset 0 0 0 2px var(--dsw-alias-brand-primary)}
.dvv-sb-cell:focus-visible{box-shadow:inset 0 0 0 2px var(--dsw-alias-brand-primary)}
.dvv-sb-clock{position:absolute;left:5px;top:5px;font-size:10px;line-height:16px;padding:0 5px;border-radius:5px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);font-variant-numeric:tabular-nums;pointer-events:none}
.dvv-sb-note{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary)}
.dvv-sb-broken{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:220px;padding:24px;border:1px dashed var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);text-align:center}
.dvv-sb-broken-title{font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dvv-btn[data-active="true"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.dvv-tr-progress{display:flex;align-items:center;gap:10px;margin:2px 0 8px}
.dvv-tr-progress .dvv-progress{flex:1}
.dvv-tr-error{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin:2px 0 8px}
.dvv-seg[data-tr="true"]{flex-wrap:wrap}
.dvv-seg[data-current="true"]{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.dvv-tr-text{flex:1 0 100%;margin:2px 0 0 56px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);word-break:break-word}
/* 章节网格视图卡片（复用章节页的大纲数据） */
.dvv-kf-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px}.dvv-kf-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}.dvv-kf-card{display:flex;flex-direction:column;gap:6px;padding:0;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:inherit;text-align:left;cursor:pointer;overflow:hidden}.dvv-kf-card:hover{border-color:var(--dsw-alias-brand-primary)}
.dvv-kf-thumb{position:relative;width:100%;aspect-ratio:16/9;background:var(--dsw-alias-bg-layer-2)}.dvv-kf-ph{width:100%;height:100%;background:var(--dsw-alias-bg-layer-2)}.dvv-kf-img{display:block;width:100%;height:100%;object-fit:cover}.dvv-kf-time{position:absolute;left:6px;bottom:6px;padding:0 5px;border-radius:5px;font-size:11px;line-height:18px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.dvv-kf-body{display:flex;flex-direction:column;gap:2px;padding:0 8px 8px;min-width:0}.dvv-kf-title{font-size:12px;line-height:17px;font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.dvv-kf-desc{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}.dvv-kf-desc[data-empty="true"]{opacity:.6}
/* 本机组件 / 模型下载 / 安装提示 / 首页环境准备卡（task-28） */
.dvv-btn-sm{padding:4px 10px;font-size:12px}
.dvv-btn-primary{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);border-color:transparent}
.dvv-btn-primary:hover{opacity:.92}
.dvv-path-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dvv-path-row{display:flex;align-items:center;gap:8px;flex:1;min-width:0}
.dvv-path-label{flex:none}
.dvv-path-input{flex:1;min-width:180px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
.dvv-model-box{display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.dvv-model-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px}
.dvv-model-card{display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base)}
.dvv-model-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dvv-model-file{display:flex;flex-direction:column;gap:4px}
.dvv-model-progress{display:flex;flex-direction:column;gap:6px}
.dvv-install-box{display:flex;flex-direction:column;gap:8px;padding:10px;border:1px dashed var(--dsw-alias-border-l2);border-radius:10px}
.dvv-cmd-row{display:flex;align-items:center;gap:8px}
.dvv-cmd{flex:1;min-width:0;overflow:auto;padding:6px 8px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;white-space:nowrap}
.dvv-setup-card{display:flex;gap:8px;align-items:flex-start;margin:0 0 14px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-left:3px solid var(--dsw-alias-brand-primary);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.dvv-setup-main{display:flex;flex-direction:column;gap:6px;flex:1;min-width:0}
.dvv-setup-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}
.dvv-setup-progress{display:flex;flex-direction:column;gap:6px;margin-top:4px}
.dvv-install-line{display:flex;align-items:center;gap:8px;margin:2px 0 6px}
.dvv-install-line .dvv-progress{flex:1}
.dvv-asr-spacer{flex:1}
.dvv-storage-row{display:flex;align-items:center;gap:8px;padding:4px 0;border-top:1px dashed var(--dsw-alias-border-l1, rgba(0,0,0,.08))}
.dvv-storage-row .dvv-note{flex:1 1 auto;text-align:right}
.dvv-setup-close{flex:none;padding:2px 8px;font-size:14px;line-height:1.2}
@media (max-width:979px){
  /* 单列：播放器 → 页签（含字幕提示条） → 追问对话框，整页滚动。
     两栏用 display:contents 摊平，再靠 order 重排。 */
  .dvv-body{display:flex;flex-direction:column;overflow:auto;gap:10px}
  .dvv-col-left,.dvv-col-right{display:contents}
  .dvv-col-left>.dvv-player{order:1}
  .dvv-col-right>.dvv-tabbar{order:2}
  .dvv-col-right>.dvv-meta-line,.dvv-col-right>.dvv-asr-note{order:3}
  .dvv-col-right>.dvv-pane{order:4;flex:none;overflow:visible}
  .dvv-chat-panel{order:5;flex:none;min-height:320px;max-height:60vh}
  .dvv-col-left>.dvv-player .dvv-frame-wrap{max-height:42vh}
}
@media (max-width:640px){
  .dvv-toolbar{padding:8px 12px 6px}
  .dvv-toolbar-cover{display:none}
  .dvv-banners{padding:0 12px}
  .dvv-body{padding:6px 12px 12px}
  .dvv-inputrow{padding:0 12px 8px}
}
`;

    /* ------------------------------------------------------------------ 注册 */

    let inserted = false;

    /** 样式自注入：浏览器半没有样式通道，只能自己挂 <style>。 */
    function insertStyles() {
      if (inserted) return;
      inserted = true;
      try {
        const tag = document.createElement('style');
        tag.dataset.dshVideo = 'panel';
        tag.textContent = CSS;
        document.head.append(tag);
      } catch { /* 非浏览器环境：静默跳过 */ }
    }

    let pluginCtx = null;

    /**
     * 取布局服务：服务可能晚于 apply 就绪，所以每次渲染/点击时再取一次。
     * 拿不到时返回 null，返回按钮会隐藏（用户仍可从侧边栏切回会话）。
     */
    function getLayoutService() {
      try {
        const layout = pluginCtx?.get?.('layout') ?? pluginCtx?.layout ?? null;
        return layout && typeof layout.selectPanel === 'function' ? layout : null;
      } catch {
        return null;
      }
    }

    const inject = ['slots', 'layout', 'locale'];

    function apply(ctx) {
      pluginCtx = ctx;
      try { localeService = (typeof ctx.get === 'function' && ctx.get('locale')) || null; } catch { localeService = null; }
      insertStyles();
      ctx.effect(() => {
        const disposers = [];
        disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 30,
          label: () => '视频解析',
        }, VideoIcon)));
        disposers.push(ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
        }, VideoPanel)));
        return () => {
          for (const dispose of disposers) dispose?.();
        };
      }, 'dsh-video: panel');
    }

    const exports_ = {
      apply,
      inject,
      // 布局是纯函数，暴露给测试直接断言坐标/连线（Host 会忽略额外字段）。
      __test: { buildMindmapLayout, mindmapTextLines, defaultMindmapExpanded, allMindmapPaths, renderMarkdown, clockToSeconds, buildNoteMarkdown, sanitizeFileName, parseSummarySections, JOBS_ACTIVE_MS, JOBS_IDLE_MS },
    };
    return exports_;
  },
});
