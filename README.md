# dsh-video-insight · 视频解析

中文 | [English](./README.en.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-plugin-4d6bfe.svg)](https://github.com/deepseek-ai)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey.svg)](#已知限制)
[![Version](https://img.shields.io/badge/dsh--video--insight-v0.12.5-blue.svg)](package.json)

![dsh-video-insight](icon.svg)

粘贴一条 YouTube / 哔哩哔哩链接，就能在 DSH 侧边栏里边看边读。总结、章节、思维导图、分镜和带时间戳的追问自动生成，并按视频缓存。没有字幕用本机 Whisper 转写，纯无声视频直接读画面；模型用你 profile 里的，不需要额外 API key。

兜底有三档：**本机 Whisper / SenseVoice 转写**（可选引擎、线程、只转前 N 秒），音频全程不出这台电脑；**纯无声/纯画面视频**（没有配音也没有字幕）还能抽帧做**画面文字识别（OCR）**，甚至直接把画面交给**视觉模型**描述场景、人物和动作（「画面理解」，会用到支持图片输入的模型），把画面内容变成带时间戳的文字稿，摘要仍用你 profile 里的模型。

粘贴链接那一刻就进**后台队列**：首页历史里每条视频会显示解析进度条，「全部解析」把还没分析完的历史一次性排进队列（默认**不限制并发**，提交几个就跑几个；`jobs.concurrency` 设成正数可限制上限）。详情页只等元信息就打开，总结、章节、导图、分镜都等后台任务跑完自动回填，切走或回首页都不影响。，一条任务从头跑完 总结 → 思维导图 → 分镜 →（可选）画面描述，不用再切页签逐个点「生成」。状态只存在内存里，分析结果照常落盘。

追问是 **RAG（检索增强）**：先把问题在转写稿里做 BM25 检索，只把最相关的几段（带时间戳）连同对话一起喂给模型，回答里标 `[mm:ss]`，气泡下面还有「依据」按钮，点一下直接跳回那段视频。

总结 / 章节 / 思维导图 / 对话都会**按视频缓存**（`~/.dsh/video-analyses/`），从「历史」里点回来直接看到上次的结果，不用重新等模型；想重来就点「重新生成」，也可以一键清空某个视频的缓存。

> 参照 BibiGPT 的用法：链接进去，笔记和问答出来。区别是它跑在 DSH 里，用的是你 profile 里已经配好的模型，不额外要 API key。

## 入口与页面

入口在左侧栏的面板列表（`sidebar.panellist`，`order: 30`，排在默认条目之后，可按需调整）。图标是粉色播放键 + 星芒。

首页是**左标题、右操作**的一行头（不再整块居中），下面接一条通栏输入框 + 解析按钮（粘贴链接回车即可）；「最近分析」是**四列卡片流**（一屏两行放得下 8 条）：封面、时长、标题、作者，以及总结/章节/导图状态徽标，卡片右上 `⋯` 可以重新解析、复制链接、收藏或删除（历史区自己内联滚动，不带动整页）。解析出视频后才出现顶部的小号输入条，方便随时换一个链接；点历史里的视频直接回看**已有笔记**，不会重新生成。

面板顶部还有**全局任务条**：只要有视频在后台解析就常驻显示「解析队列 3/8 · 正在写总结 42%」，点「展开」是任务抽屉（运行中可取消、失败可重试、完成可打开，底部一键清除已完成）。详情页工具栏分两层：第一层是返回/封面/标题/重新生成▾/导出▾/历史/设置，第二层元信息（作者、时长、发布、播放数据）可收起。页签标题后面有小状态点：实心=已生成、呼吸=生成中、空心=还没生成。

| 页签 | 做什么 |
| --- | --- |
| 总结 | 解析完自动流式生成，**首屏是卡片化阅读**：一句话总结大卡 + 核心观点 / 适合谁看 / 值得记住的说法三张小卡，内容脉络与关键要点折叠在后面（点开可读全文）；结构固定为 一句话总结 / 核心观点 / 内容脉络 / 关键要点 / 值得记住的说法 / 适合谁看，引用带 `[mm:ss]` 时间戳——**正文里的时间戳也可点击，点一下播放器跳到该时间点继续播放**。正文末尾还让模型顺手给出 **3 条「继续追问」**（只对本期内容成立的具体问题），host 会把它从正文里剥出来、单存成 `suggestions`，面板在追问空态里渲染成带虚线的 chip |
| 章节 | 章节大纲**以思维导图的一级节点为准**（`GET /outline`；导图节点带时间点，直接作为章节起点），导图还没生成时退回模型按时间轴切的章节、视频自带章节或分 P；每行带一张 `GET /thumb` 章节缩略图，点行跳转到该章并继续播放，播放时当前章节高亮 |
| 原文 | 字幕逐段列表（`[mm:ss] 文本`），可搜索过滤、点单条复制、一键复制全文；「双语」开关把每段翻译成中文/英文（`POST /translate`，按批送模型、结果按视频缓存），开启「跟随」后播放器播到哪、对应段落就高亮滚到视野里（时间轴同步由播放器外壳每秒回传） |
| 思维导图 | 模型把字幕整理成 3 层树状大纲（`GET /mindmap`，带缓存），面板渲染成 **SVG 图形化横向树**（节点卡片 + 贝塞尔连线、按分支配色），点节点折叠/展开，支持全部展开/收起、缩放、重新生成；节点上带可点的时间徽标（模型按字幕定位），点一下跳到视频对应位置 |
| 关键画面 | 关键画面总览（PPT 模式）：与章节共用同一份大纲（`GET /outline`），一屏看到每章的代表画面；点「生成画面描述」让视觉模型一次性看完这套画面并给每章写一句描述（`POST /outline/visuals`，拼图后只发一张图），描述按视频缓存，章节页签也复用；点一张跳到那个画面并继续播放 |
| 分镜 | 按镜头切点抽帧、拼成**分镜拼图**（`POST /storyboard`，3 列；**帧数与张数按视频时长和剪辑密度自动定**：默认约每 20 秒一帧，一张最多 24 格，超过自动分成 2 张），每格左上角标时间；点任意一格跳到那个画面并继续播放。可选「附画面描述」让视觉模型逐张给每格写一句描述（悬停格子可见）。图片按视频缓存在 `~/.dsh/video-storyboards/`，切回页签秒开；低清视频和镜头切点也按视频缓存在 `~/.dsh/video-assets/`，转写、画面理解、分镜共用同一份，第二次打开页签不再重新下载 |
| 追问 | 左栏下方对话框：基于转写稿的 RAG 多轮问答（检索相关段落后再回答），回答带 `[mm:ss]`，下方「依据」chip 可点击跳转；对话按视频缓存。空态先给固定三句，再给 **AI 根据本视频总结生成的 3 条建议追问**（虚线 chip，点一下直接问） |
| 设置 | 填 B 站 Cookie（SESSDATA）与可选的 YouTube 登录 Cookie，保存到 `~/.dsh/video-credentials.json`（0600）；可清除 |
| 历史 | 最近 100 条解析/分析记录（可搜索、可收藏星标），存在 `~/.dsh/video-history.json`（跨浏览器、跨重启都在），点击重新打开，可单条删除或清空 |

左栏的**可折叠内嵌播放器**：面板里的 iframe 指向 host 的 `/dsh-video/api/player` 外壳页——桌面客户端主界面跑在 `dsh-app://` 自定义协议下，直接嵌 YouTube 会被拒绝播放，外壳页以 http 起源加载后再嵌真正的播放器：YouTube 走官方 IFrame Player API（`seekTo` + `playVideo`，点时间戳直接跳过去并继续播放），B 站走 `player.bilibili.com`（分 P、`t` 起始秒数都支持，seek 只重载内层 iframe）。章节、原文、思维导图里的时间戳点了会 seek 到对应位置，折叠状态下会先展开再跳。折叠偏好记在 localStorage。窄窗口（<980px）自动改成单列堆叠。

顶部还有「重新生成 / 停止 / 复制」；错误一律是中文可读文案，不抛原始堆栈。

## 数据从哪来（降级顺序）

**YouTube**

1. 抓 `watch` 页，从 `ytInitialPlayerResponse` 取标题、作者、时长、播放、简介、发布日期、章节标记；
2. 字幕走 **ANDROID innertube player**（`youtubei/v1/player`，client `ANDROID/20.10.38`）拿 `captionTracks` 的 `baseUrl`，再下载 `timedtext`（XML `<p t= d=>` 或 json3 都兼容）——WEB 的 timedtext 实测返回空 body，**必须**用 ANDROID 这条；
3. 语言偏好：中文 > 英文，人工字幕优先于 ASR；
4. 无字幕时如实说明「没有字幕，模型只能基于标题/简介/章节分析」。

**哔哩哔哩**

1. `x/web-interface/view` 免登录拿元信息（标题、UP 主、时长、播放/点赞/评论/收藏/弹幕、分 P、简介）；
2. 字幕与官方 AI 总结需要登录 Cookie（`SESSDATA`）：字幕走 wbi 签名版 `x/player/wbi/v2` 的 `subtitle.subtitles[].subtitle_url`，官方总结走 `x/web-interface/view/conclusion/get`；
3. 没 Cookie 时不伪造，只给可读的告警条：拿到不 AI 字幕 / 官方总结，但简介、分 P 标题仍可分析；
4. 接口对并发敏感（同时打几下就 `-352`），插件内做了**全局串行队列** + `buvid3/buvid4` 指纹兜底。

**B 站 Cookie 怎么填**：浏览器登录 bilibili.com → DevTools → Application → Cookies → 复制 `SESSDATA` 的值，粘进面板「设置」。插件会自己拼成 `SESSDATA=...` 并补 `buvid3`。只填 SESSDATA 就够。

**YouTube 登录 Cookie（可选）**：YouTube 偶尔会要求登录验证（「请登录，以便我们确认你不是聊天机器人」），这时不填 Cookie 只会提示 `needs-cookies`。在「设置 → YouTube 登录」里粘贴浏览器里 youtube.com 的 Cookie（整串即可，插件会转成 yt-dlp 能读的 Netscape 格式），或填一个导出的 `cookies.txt` 绝对路径；解析与 yt-dlp 下载都会带上。

## 没有字幕？本地语音转写兜底

有些视频（尤其 B 站 UGC / YouTube 音乐、直播回放）没有字幕轨。面板会显示一条「这个视频没有字幕」的提示条，「本地转写」按钮会走这台电脑上的语音识别：

1. 用 **yt-dlp** 把音轨下载到临时目录（B 站没有 yt-dlp 时退回官方 `playurl` 直链）；
2. 用 **ffmpeg** 转成 16kHz 单声道 wav（可选 `maxSeconds` 只转前 N 秒）；
3. 用 **whisper.cpp**（默认）或 **sherpa-onnx 的 SenseVoice** 识别，结果覆盖 `doc.transcript`，后面的总结 / 章节 / 追问 / 原文直接使用；
4. 临时文件用完即删（`keepAudio: true` 时保留最后一份到 `~/.dsh/video-models/last-audio.*` 便于排查）。转写结果持久化在 `~/.dsh/video-transcripts/<docId>.json`，解析缓存过期后也不会重复跑几分钟的识别。

**隐私**：识别完全在本机完成，音频不会上传到任何服务；只有最终的文字稿会随总结/追问请求发给当前配置的模型。摘要想完全离线，需要本地模型（本插件目前只对接 profile 里的模型服务）。

依赖（都可以 `brew install`，装完在面板「设置 → 本地语音转写」里能看到每项是否可用）：

```bash
brew install ffmpeg yt-dlp whisper.cpp
# Whisper 模型（默认 large-v3-turbo q5_0，约 574MB）
mkdir -p ~/.dsh/video-models && cd ~/.dsh/video-models
curl -L -o ggml-large-v3-turbo-q5_0.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
# 可选：SenseVoice（sherpa-onnx 预编译包 + 模型）
# https://github.com/k2-fsa/sherpa-onnx/releases 下 osx-arm64 包解压到 ~/.dsh/video-tools/sherpa-onnx/
# 模型 model.int8.onnx + tokens.txt 放到 ~/.dsh/video-models/sensevoice/
```

实测速度（M 系列 Mac）：Whisper large-v3-turbo 约 **RTF 0.12**（10 分钟视频 ≈ 1.5 分钟）；SenseVoice 快 5 倍左右但没有句子级时间戳，插件按标点把 token 聚合成段。

### 连声音都没有？画面文字识别（OCR）+ 画面理解（视觉模型）

纯音乐、无声演示、PPT 录屏这类视频，语音识别只会得到 `*music*`。插件会自动兜底到画面管线：

1. yt-dlp 下载 480p 以内的视频；
2. **按镜头切点抽帧**（`frameSampling: cuts`，默认）：先扫一遍画面找剪辑点，一个镜头取一张，再按时间轴等分补齐（镜头太少时退化成均匀铺满）；切分失败会自动退回「每 `ocrIntervalSeconds` 秒抽一帧」（`frameSampling: uniform`）。阈值 `cutThreshold` 默认 27，越高只抓越明显的转场；扫描只多一次 64×36 解码（实测 10 分钟片子约 4 秒），抽帧按时间点精确定位；
3. **本机 OCR**：用 macOS 自带的 Vision 框架离线识别中英文文字（首次使用会把一个小工具编译到 `~/.dsh/video-tools/ocr/`，约 10-20 秒，之后复用），完全不出本机；
4. **画面理解（可选）**：把抽样的若干帧（帧数按时长自动定，默认约每 20 秒一帧、最多 96 帧；每 24 帧拼一张，可放多张）**拼成一张分镜图**（`visionPack: sheet`，默认 3 列、行数按帧数自动算）再交给支持图片输入的模型，让它按「第几格 = 第几秒」逐格描述场景、人物/物体、动作和画面文字；拼图失败会自动回落到逐帧发送（`visionPack: frames`）。默认 `frameMode: auto` 时，只有 OCR 平均每帧不足 4 字（比如纯动画、vlog）才追加这一轮；
5. 合并成带时间戳的文字稿：有画面描述时 `source: frame-vision`（视觉模型），只有本机文字时 `source: frame-ocr`；后续总结、章节、思维导图、追问都能用。

**为什么拼成一张图**：逐帧发时 12 帧就是 3 次请求、24 帧是 6 次，每张图都单独占一份图片 token；拼图后 24 帧只用 1 次请求、1 张图。实测同一段素材（Big Buck Bunny，24 帧）：输入 token 13,312 → 1,905（−86%），耗时 66.0s → 26.9s（−59%），描述覆盖度与逐帧基本一致；12 帧时也分别是 −73% 和 −38%。

**隐私差别**：OCR 完全在本机；画面理解会把拼好的画面图片发给当前模型（`visionModel` 留空即用会话默认模型，当前模型需声明 `image` 输入能力，否则面板会给出候选模型提示），设置里可以切换成「仅画面文字（OCR）」或关掉整个画面兜底。

识别质量取决于画面清晰度和画面文字；和真实字幕没法比。解析到无字幕视频时**默认会自动开始**这次转写（设置里可关掉「无字幕视频自动转写」）；转写完成后总结 / 章节 / 追问 / 原文全部改用新文字稿。

解析到无字幕视频时**默认会自动开始**这次转写（设置里可关掉「无字幕视频自动转写」）；转写完成后总结 / 章节 / 追问 / 原文全部改用新文字稿。

## 安装

已经发布到 npm：[`dsh-video-insight`](https://www.npmjs.com/package/dsh-video-insight)。

**① 让 harness 里的 agent 装（最省事）** —— 在任意会话里说「装一下 npm 包 dsh-video-insight 这个插件」，或直接调用插件管理工具 `plugin_manager`：

```jsonc
{ "action": "install_bundle", "target": "dsh-video-insight" }
```

安装器会自动把它写进 profile 的 `dependencies` 和 `dsh.profile.bundles`，live profile 立即生效，刷新页面就能看到左侧栏入口。

**② 装本地克隆/目录** —— 想改代码或尝鲜时：

```bash
git clone https://github.com/Azerz/dsh-video-insight.git
```

然后让 agent 装，或直接调用插件管理工具 `plugin_manager`：

```jsonc
{ "action": "install_bundle", "target": "/path/to/dsh-video-insight" }
```

安装器会自动把 `"dsh-video-insight": "link:/path/to/dsh-video-insight"` 写进 profile 的 `dependencies`，并把 `"dsh-video-insight"` 追加进 `dsh.profile.bundles`。

**③ 手工装** —— 编辑 `~/.dsh/profiles/desktop/package.json`：

```jsonc
{
  "dependencies": { "dsh-video-insight": "link:/path/to/dsh-video-insight" },
  "dsh": { "profile": { "bundles": [ /* …, */ "dsh-video-insight" ] } }
}
```

然后在该 profile 目录里 `pnpm install`，重启 App。

装好后确认路由在线：

```bash
curl -s http://127.0.0.1:49269/dsh-video/api/status   # 端口以实际 GUI 为准
```

host 半零外部依赖（只用 Node 内置 `fetch`/`crypto`），不写锁文件、不跑构建。可选依赖（仅本地转写/画面识别需要）：`brew install ffmpeg yt-dlp whisper.cpp`，详见上文。

### 本机组件与本地模型（可选）

只有「没字幕的视频」才会用到本机组件；有字幕时什么都不用装。

| 组件 | 用途 | macOS | Windows |
| --- | --- | --- | --- |
| ffmpeg / ffprobe | 抽帧、转 wav | `brew install ffmpeg` | `winget install Gyan.FFmpeg` |
| yt-dlp | 下音频/低清视频 | `brew install yt-dlp` | `winget install yt-dlp.yt-dlp` |
| whisper.cpp（`whisper-cli`） | Whisper 本地转写 | `brew install whisper.cpp` | 从 [whisper.cpp releases](https://github.com/ggml-org/whisper.cpp/releases) 下对应构建（默认 CPU；NVIDIA 显卡可选 CUDA 版）解压，把 `whisper-cli.exe` 路径填进设置，或在设置里点「自动安装」 |
| sherpa-onnx | SenseVoice 本地转写 | 从 [sherpa-onnx releases](https://github.com/k2-fsa/sherpa-onnx/releases) 下 macOS 包解压到 `~/.dsh/video-tools/sherpa-onnx` | 同上，下 Windows 包解压到同一位置 |

**Windows 上 whisper 选哪个构建？** 面板会自动读显卡型号并推荐：设置 → 本机组件 →「whisper 后端」可选 `自动（按显卡推荐）` / `CPU` / `NVIDIA CUDA 12.4` / `NVIDIA CUDA 11.8`（arm64 另有 CUDA 13.5、OpenCL）。模型文件与后端无关，换后端只是换 `whisper-cli` 二进制；CUDA 版需要 NVIDIA 显卡和对应 CUDA 运行库。判断当前用的是哪种：跑一次 `whisper-cli -m <模型> -f <wav>`，看开头 `load_backend: loaded CUDA backend` / `loaded CPU backend`。

模型文件默认放在 `~/.dsh/video-models/`（Windows 是 `C:\Users\<你>\.dsh\video-models\`）：

- `ggml-large-v3-turbo-q5_0.bin`（约 574 MB，Whisper）
- `sensevoice/model.int8.onnx` + `sensevoice/tokens.txt`（约 240 MB，SenseVoice）

三种准备方式，任选一种：

1. **在面板里点一下**：设置 → 本地语音转写 → 模型卡片「下载」，进度条走完即用（`POST /dsh-video/api/asr/models`）。
2. **手动下载**：[Whisper 模型](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin) / [SenseVoice 模型](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx) + [tokens.txt](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt)，放到上面目录。
3. **放到别处**：设置里把 `whisperModelPath` / `sensevoiceModelPath` / `sensevoiceTokensPath` 改成你的路径；组件同理可改 `ffmpegPath` / `ytdlpPath` / `whisperBinaryPath` / `sherpaBinaryPath`（留空用默认与 PATH 查找）。

`GET /dsh-video/api/asr/models` 可以随时看每个文件在不在、大小对不对。

## 同源 API（面板用，也可自己 curl）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/dsh-video/api/status` | `{ok,value:{version,model,bilibili:{cookie},platforms,transcriptLimitChars,asr:{enabled,ready,engine,activeEngine,engineLabel,downloadReady}}}` |
| GET | `/dsh-video/api/resolve?url=&force=1` | 解析链接 → `VideoDoc`（失败也是 HTTP 200 + `{ok:false,code,error}`） |
| GET | `/dsh-video/api/asr/status?fresh=1` | 本地转写组件/引擎/模型状态 + `ocr`（画面文字识别）+ `vision`（画面理解/视觉模型能力）+ `privacy` 文案 + `hints` |
| POST | `/dsh-video/api/asr/config` | `{enabled?,engine?,threads?,maxSeconds?,keepAudio?,autoTranscribe?,crossCheck?,ocrFallback?,ocrIntervalSeconds?,ocrMaxFrames?,frameSampling?:cuts\|uniform,cutThreshold?,frameMode?:auto\|ocr\|vision,visionModel?,visionMaxFrames?,visionPack?:sheet\|frames,sheetCols?,whisperBackend?:auto\|cpu\|cuda-12.4\|cuda-11.8\|cuda-13.5\|opencl}` → 新状态 |
| GET | `/dsh-video/api/asr/models` | 本地模型（Whisper / SenseVoice）文件状态：每个文件的路径、期望/实际大小、是否存在 |
| POST | `/dsh-video/api/asr/models` | SSE 下载模型：`{id:"whisper"\|"sensevoice"\|"all", force?}`，帧 `phase` / `progress{percent,received,total}` / `done` / `error{code}` |
| GET | `/dsh-video/api/storage` | 本地缓存概览：各类目录的 `files`/`bytes`/保留策略 + 只读的模型/组件体积 + `lastPrunedAt` |
| POST | `/dsh-video/api/storage/clear` | `{kind:\"assets\"\|\"storyboards\"\|\"transcripts\"\|\"analyses\"\|\"outlines\"\|\"translations\"\|\"all\"}` → 清空该目录并返回新概览 |
| POST | `/dsh-video/api/storage/prune` | 立即执行一次过期清理（绕过 6 小时节流） |
| GET | `/dsh-video/api/install/plan` | 本机组件（ffmpeg/ffprobe/yt-dlp/whisper-cli/sherpa-onnx）是否已装、安装方式与预计大小；含 `gpus`（Windows 检测到的显卡）、`suggested`（推荐 whisper 后端）与 whisper 的 `variants`/`backend`/`activeBackend` |
| POST | `/dsh-video/api/install` | SSE 一键安装组件：`{id:"ffmpeg"\|"ffprobe"\|"ytdlp"\|"whisper"\|"sherpa"\|"all", backend?}`（`backend` 仅 whisper 用：`auto`\|`cpu`\|`cuda-12.4`\|`cuda-11.8`\|`cuda-13.5`\|`opencl`），帧 `phase` / `progress{component,stage,percent}` / `installed{component,path,backend?}` / `done` / `error{code}` |
| POST | `/dsh-video/api/transcribe` | SSE：`{url?/docId?, force?}`，帧 `phase` / `progress{percent,stage}` / `done{docId,transcript,cached?}` / `error{code,message}`；无语音时自动兜底 OCR / 画面理解（stage 含 `vision`） |
| POST | `/dsh-video/api/analyze` | SSE：`{mode:'summary'\|'ask', url?/docId?, question?, history?}`，帧 `phase` / `delta` / `done` / `error` |
| POST | `/dsh-video/api/chapters` | `{url?/docId?}` → `{ok,value:{chapters:[{start,title,gist}],duration}}` |
| GET | `/dsh-video/api/storyboard?docId=` | 取缓存的分镜：`{ok,value:{docId,url,title,platform,duration,generatedAt,tookMs,frameSampling,cuts,frames,budget?,cols,rows,cellWidth,cellHeight,sheets:[{index,cols,rows,cellWidth,cellHeight,cells}],described,cells:[{index,sheet,row,col,seconds,description?}]}}\|null` |
| GET | `/dsh-video/api/storyboard/image?docId=&sheet=` | 第 N 张分镜拼图（`sheet` 从 0 开始，默认 0）`image/jpeg`（`no-store`）；没生成过返回 `{code:'not-found'}` |
| POST | `/dsh-video/api/storyboard` | SSE：`{docId?/url?, frames?:0, cols?:3, describe?:boolean, force?:boolean}`（`frames: 0/缺省` = 按时长自动预算），帧 `phase` / `progress{stage:download\|scan\|frames,percent}` / `done{cached,docId,storyboard}` / `error{code,message}` |
| POST | `/dsh-video/api/storyboard/clear` | `{docId}` 删掉该视频的分镜（json + jpg） |
| POST | `/dsh-video/api/history/favorite` | `{docId, favorite}` 历史列表星标：返回 `{ok,value:{items}}`（重新解析不会冲掉） |
| GET | `/dsh-video/api/outline?docId=` | 章节/关键画面共用的大纲：`{ok,value:{docId,duration,source:'mindmap'\|'chapters'\|'uniform',signature,visuals,items:[{seconds,title,detail,description}]}}`；`visuals` 是已缓存的画面描述（没有则 null） |
| POST | `/dsh-video/api/outline/visuals` | SSE，body `{docId?/url?, force}`：抽帧 → 拼一张图 → 视觉模型逐格描述；帧 `phase`/`progress`/`done{items,cached,usage}`/`error` |
| POST | `/dsh-video/api/outline/clear` | `{docId}` 删掉该视频缓存的画面描述 |
| GET | `/dsh-video/api/keyframes?docId=&count=16` | 关键画面时间点（与 `/outline` 同源，保留给旧客户端）：`{ok,value:{docId,duration,items:[{seconds,label}]}}` |
| GET | `/dsh-video/api/thumb?docId=&seconds=&w=320` | 某个时间点的画面缩略图（`image/jpeg`，320×180；从缓存的低清视频里截，同一时间点只截一次）；也可传 `url=` 代替 `docId=` |
| GET | `/dsh-video/api/assets?docId=` | 素材缓存状态：`{ok,value:{video:{bytes,duration,downloadedAt},cuts:{count,threshold,createdAt}}}` 或 `null` |
| POST | `/dsh-video/api/assets/clear` | `{docId}` 清掉该视频的低清视频与切点缓存 |
| GET | `/dsh-video/api/translate?docId=&lang=zh\|en` | 取缓存的双语对照：`{ok,value:{docId,lang,count,translations:[{start,end,text,translation}]}\|null}` |
| POST | `/dsh-video/api/translate` | SSE：`{docId?/url?, lang:'zh'\|'en', force?}`，帧 `phase` / `progress{stage:'translate',percent}` / `done{cached,count,translations}` / `error{code}`；按 40 段 / 3200 字一批翻译，缓存到 `~/.dsh/video-translations/` |
| POST | `/dsh-video/api/translate/clear` | `{docId, lang}` 删掉该视频该语言的译文 |
| GET | `/dsh-video/api/mindmap?docId=&force=1` | 字幕 → `{ok,value:{docId,mindmap:{title,children[]},source:'llm'\|'cache',generatedAt,cached}}`；无字幕 `code:'no-transcript'`；结果写分析缓存 |
| GET | `/dsh-video/api/player?platform=&id=&page=&start=` | 播放器外壳 HTML：桌面端自定义协议下让 YouTube 能正常内嵌播放，面板 iframe 指向它 |
| POST | `/dsh-video/api/credentials` | `{bilibiliCookie}` / `{youtubeCookie, youtubeCookiesFile}` 保存；传空串即清除 |
| POST | `/dsh-video/api/credentials/clear` | 清空凭证 |
| GET | `/dsh-video/api/analysis?docId=` | 取某个视频的分析缓存：`{ok,value:{docId,analysis:{summary,chapters,mindmap,chat}}}` |
| POST | `/dsh-video/api/analysis/clear` | `{docId}` 清掉该视频全部缓存（总结/章节/导图/对话） |
| POST | `/dsh-video/api/analysis/chat/clear` | `{docId}` 只清对话 |
| POST | `/dsh-video/api/jobs` | 开始一个后台解析任务：`{docId?/url?, describe?:true}` → `{ok,value:{job,created}}`；同一视频已在队列里时不重复排队（`created:false`） |
| GET | `/dsh-video/api/jobs` | 任务队列快照：`{ok,value:{concurrency,active,running,jobs:[{id,docId,url,title,status,stage,stageLabel,percent,describe,error,warnings,queuedAt,startedAt,finishedAt}]}}`（进度条就轮询这个） |
| POST | `/dsh-video/api/jobs/all` | 批量解析历史里还没分析完的视频：`{limit?:20, force?:false, describe?:true}` → `{ok,value:{started,skipped,jobs}}` |
| POST | `/dsh-video/api/jobs/cancel` | `{id}` 或 `{docId}` 取消排队/运行中的任务 → `{ok,value:{cancelled,jobs}}` |
| POST | `/dsh-video/api/jobs/clear` | 清掉已结束的任务记录 |
| GET | `/dsh-video/api/history` | `{ok,value:{items:[…]}}`，最近 100 条，新的在前（解析/分析成功后 host 自动写入）；带 `hasSummary/hasChapters/hasMindmap/chatCount` 标记 |
| POST | `/dsh-video/api/history/remove` | `{docId}` 删一条 → `{ok,value:{items}}` |
| POST | `/dsh-video/api/history/clear` | 清空历史 → `{ok,value:{items:[]}}` |

`POST /analyze` 的 `done` 帧在 `mode=ask` 时带 `citations: [{start,end,preview,score}]`（RAG 召回的段落）；`GET /resolve` 的 `VideoDoc` 可能带 `analysis` 字段（已有缓存时）。详见 [CONTRACT.md](./CONTRACT.md)。

`VideoDoc` 字段见 [CONTRACT.md](./CONTRACT.md)：`platform/docId/id/url/title/author/authorAvatar/cover/duration/publishedAt/description/stats/pages/officialChapters/transcript{available,source,lang,chars,segments[{start,end,text}]}/officialSummary{summary,outline[]}/warnings`。

## 给助手的工具

插件注册了**两个全局工具**（`ctx.tools.register`，不是 agent scope），所以任何会话——包括 qqbot 用 `ctx.agents.create()` 起的 QQ 会话——都能直接调用，不用额外配置：

| 工具 | 用途 |
| --- | --- |
| `video_digest` | 聊天里首选：`url`（必填）+ 可选 `question`，返回一段可直接转述的中文摘要（标题、作者、时长、链接、字幕来源、六段式总结，或对问题的回答）。`maxChars` 默认 1800 |
| `video` | 需要细节时用：`action=resolve`（元信息 + 带 `[mm:ss]` 的字幕）、`transcribe`（本地语音/OCR 兜底）、`summary`、`ask`（RAG 追问，结果带「依据」时间戳） |

两个工具与面板共用 B 站 Cookie；**通过工具解析/分析的视频也会写进历史记录和综合分析缓存**（动作分别记成浏览/分析，总结会缓存），在面板的「最近分析」里能直接看到并复用。`url` 支持完整链接、`youtu.be` 短链、`b23.tv` 短链、`BV` 号。

## 配置

`cordis.patch.yml` 里可写：

```yaml
- insert:
    - id: video
      name: 'dsh-video-insight'
      config:
        bilibiliCookie: ''      # 也可以（推荐）在面板「设置」里填
        transcriptLimitChars: 60000
        requestTimeoutMs: 20000
        asr:
          enabled: true
          engine: auto          # auto | whisper | sensevoice
          autoTranscribe: true  # 解析到无字幕视频时自动本地转写
          crossCheck: true      # 语音与画面两路并行分析、结果互相印证（默认 true）
          ocrFallback: true       # 连语音都没有时，抽帧做画面文字识别（OCR）
          frameSampling: cuts     # cuts=按镜头切点抽帧（默认）| uniform=固定间隔
          cutThreshold: 27        # 镜头切点阈值（6-40），越高越只抓明显转场
          ocrIntervalSeconds: 8   # 退回固定间隔抽帧时的间隔（秒）
          ocrMaxFrames: 120       # 最多识别帧数
          frameMode: auto         # auto | ocr | vision（画面理解）
          visionModel: ''         # provider/model，留空用会话默认模型
          visionMaxFrames: 48     # 画面理解最多取几帧
          visionPack: sheet       # sheet=多帧拼一张分镜图（默认，省图省时）| frames=逐帧发
          sheetCols: 3            # 分镜图列数（行数按帧数自动算）
        jobs:
          concurrency: 0          # 后台解析并发数：0 = 不限制（默认），>0 限制上限（最大 16）
```

面板「设置」里保存的 Cookie 与本地转写配置都写在 `~/.dsh/video-credentials.json`，**优先级高于**行配置，改完立即生效。

## 手动导入字幕

有些 YouTube 视频既没有 CC、也拿不到音轨（反机器人限制），yt-dlp 同样下不动。这时打开「原文」页，把 YouTube「… 更多 → 显示转录稿」里的文字整段粘贴进来，点「导入并分析」即可：带不带时间戳都行，导入后总结、章节、导图、追问都会用它。

## 多语言

- **界面跟随 DSH**：默认「跟随 DSH」——DSH 是中文界面就用中文，其它语言用英文（`ja/es/fr/de/ru/pt` 等 DSH 已内置的 locale 会传给 AI 作为输出语言）。
- **可在设置里覆盖**：设置 → 语言，三选一「跟随 DSH / 中文 / English」，切换立即生效（存在本地 `dsh-video.lang`）。
- **AI 输出对应语言**：总结、追问、章节、思维导图、画面描述都按当前语言生成；中文 / 英文有完整模板与小节标题，其它语言按英文模板 + 目标语言指令输出。
- **缓存按语言分开**：同一条视频的中文总结和英文总结各自缓存，切换语言不会看到上一门语言的旧内容。

## 存储与清理

所有缓存都在 `~/.dsh/` 下，面板「设置 → 存储管理」能看到每类的体积并可单独清理：

| 目录 | 内容 | 自动清理 |
| --- | --- | --- |
| `video-assets/` | 低清视频、镜头切点、章节缩略图 | 最近 8 个视频 / 总量 2 GiB / 30 天未使用 |
| `video-storyboards/` | 分镜拼图 | 最近 60 个视频 / 90 天 |
| `video-transcripts/` | 本地转写 / OCR / 画面理解稿 | 90 天 |
| `video-analyses/` | 总结 / 章节 / 导图 / 对话 | 90 天 |
| `video-outlines/` | 章节画面描述 | 90 天 |
| `video-translations/` | 双语翻译 | 90 天 |
| `video-models/`、`video-tools/` | 模型与组件 | 不自动清理（重下代价高） |

清理是惰性的：插件启动 5 秒后跑一次，之后最多每 6 小时一次；也可以点「立即清理过期缓存」。删除历史记录不会删磁盘缓存，想清空用存储管理。

## 已知限制

- 解析缓存 30 分钟（LRU 24 条）；`force=1` 可强制刷新（分析缓存不受影响，按视频永久保留）。
- RAG 是关键词检索（BM25 + 繁简归一化），不做向量语义检索；问法太抽象或字幕用词差异很大时可能召回不到，此时会直接说「视频里没有提到」。
- 分析缓存不存字幕：平台字幕靠 `/resolve` 重新抓取，本地转写稿单独存在 `~/.dsh/video-transcripts/`。
- YouTube 字幕是定时文本，标点/语气词可能有噪声；滚动字幕的重复窗口已做去重。
- B 站字幕只有「有 Cookie + 该视频确有 AI 字幕」才拿得到，不是每个视频都有。
- 按镜头抽帧时，画面文字段的「结束时间」按相邻帧间隔的中位数估算（各帧自身的秒数是准的），时间轴粗一点但不会串行；
- 语音转写与画面分析**并行**：`crossCheck` 默认开启，`POST /transcribe` 一开始就同时下载音频和低清视频、跑 whisper 与抽帧识别，两路结果合并成一份稿子（画面描述带「画面：」前缀）互相印证；显式设 `crossCheck: false` 才回到「先语音、没有语音再看画面」的顺序。
- 画面文字识别：只在 macOS 可用（依赖系统 Vision 框架）；识别质量取决于画面文字是否清晰，滚动弹幕/花哨字体容易出错；抽帧默认按镜头切点（找不到切点时均匀铺满），因此长视频的覆盖密度取决于镜头数量而不是固定间隔。
### 帧数是怎么定的

不再固定 24 帧。`lib/budget.js` 按「时长 + 剪辑密度」算预算（参考 dsh-video-storyboard 的窗口思路）：

| 情况 | 密度 | 例 |
|---|---|---|
| 常规节奏 | 每 20 秒 1 帧 | 20 分钟 → 60 帧（分 3 张拼图，受上限裁到 48 帧 / 2 张） |
| 剪辑密集（平均 <8 秒一个镜头） | 每 12 秒 1 帧 | 3.5 分钟 MV → 28 帧 / 2 张 |
| 长镜头 / 口播（平均 >45 秒一个镜头） | 每 30 秒 1 帧 | 1 小时讲座 → 96 帧（上限） |

- 下限 6 帧、上限 `visionMaxFrames`（默认 96，可调到 240）；
- 镜头数也参与：至少接近「一镜半帧」，碎剪的片子不会因为时长预算被削平；
- 一张拼图最多 24 格，超出的自动分第二张，视觉模型逐张描述后合并。

- 画面理解：需要当前（或设置里指定的）模型声明 `image` 输入能力；会把拼好的分镜图发给模型（与 OCR 的本机离线不同）；默认一张图装 9–24 格，所以按「张」而不是按「帧」计费（比逐帧省很多），单次生成仍要 15–30s；画面里既没字也没可描述内容时仍会得到 `asr-empty`。
- 本地转写：Whisper 首次加载 574MB 模型约 6–12 秒（每次调用固定成本，长视频占比可忽略）；SenseVoice 段级时间戳是按标点聚合的近似值；`threads: 0` 交给引擎自己决定（whisper.cpp 默认 4）。
- 双语对照：翻译按批调用当前模型（40 段 / 3200 字一批），长视频要十几批、每批几秒；译文质量和模型相关；「跟随播放」高亮依赖播放器外壳回传时间，目前只有 YouTube 内嵌播放器会发，B 站播放器拿不到播放进度（不报错、不高亮）。
- 分镜：最多 2 张拼图 / 48 格（20 分钟片子约 46 格），第一次生成要下 480p + 跑一遍切点扫描（10 分钟片子约 10–20 秒）；低清视频与切点会按视频缓存（`~/.dsh/video-assets/`，最多 8 个 / 2GB / 30 天），之后转写、画面理解、分镜都复用，重新生成约 1 秒；「附画面描述」会调用视觉模型，图片会离开本机。
- 只支持单条链接，不做播放列表 / 合集递归。

## 自动发布（GitHub Actions）

推一个 `v*` tag 就会自动跑测试并发布到 npm（npm Trusted Publishing，OIDC，不需要 `NPM_TOKEN`）：

```bash
npm version patch --no-git-tag-version   # 或手动改版本号
git commit -am "chore: release vX.Y.Z"
git tag vX.Y.Z
git push origin main vX.Y.Z              # 触发 .github/workflows/release.yml
```

前置条件（只需在 npm 网页设置一次）：npmjs.com → 你的包 → Settings → Trusted Publisher → 添加 GitHub Actions，仓库填 `Azerz/dsh-video-insight`、workflow 填 `release.yml`。

普通 push / PR 会跑 `.github/workflows/ci.yml`（语法检查 + 客户端测试 + `npm pack --dry-run`）。

## 开发与自测

```bash
node test/client.test.mjs   # 面板客户端自测（无第三方依赖；自带 fake DOM / fetch / SSE）
```

## 开源

- 仓库：[github.com/Azerz/dsh-video-insight](https://github.com/Azerz/dsh-video-insight)
- 协议：[MIT](LICENSE)，欢迎 issue / PR。
- 这是个人自用的插件，接口（`/dsh-video/api/*`）与目录结构可能随版本调整；升级前建议先看 `CONTRACT.md`。
- 与 BibiGPT 的关系：功能灵感来自 BibiGPT 的「链接进去、笔记和问答出来」，实现是独立的，跑在 DeepSeek Harness 上、用你 profile 里已有的模型。
