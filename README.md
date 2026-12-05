# YouTube Subtitle Vocab Collector (YouTube 字幕生词静默收录)

[中文说明](#中文说明) | [English](#english)

---

## 中文说明

一款轻量级 Chrome / Edge 浏览器扩展（Manifest V3）：在 YouTube 观看英语视频时，**单击字幕中的任意英文单词即可静默收录**，不暂停视频、不打断观看，并自动记录当前英文例句、中文译文（如有）、视频标题、精确时间戳与一键回跳链接。

### 核心特性

- **零 DOM 侵入，兼容沉浸式翻译**：不改写字幕节点、不拆分 `<span>` 标签；通过 `composedPath()` 穿透沉浸式翻译的开放 `#shadow-root`，结合 `Range.getClientRects()` 精准定位鼠标点击的英文单词，不影响双语字幕渲染、字幕拖拽与双击划词翻译。
- **静默收录，不打断观看**：单击英文单词时自动拦截播放器暂停事件，仅在视频右上角显示轻量 Toast 提示（支持全屏模式）。
- **完整语境与一键回看**：自动保存单词、所在英文例句、双语中文译文、视频标题、视频时间点（如 `02:15`）、带时间戳的 YouTube 跳转链接及收录时间；重复收录同一单词会自动累计次数并更新最新语境。
- **导出兼容 Excel / Anki**：内置生词本弹窗支持关键词搜索、单条删除、总开关与 `Alt+点击` 模式切换，并支持一键导出 **CSV（UTF-8 BOM）** 与 **JSON**。

### 安装步骤（Chrome / Edge）

1. 下载并解压 `yt-vocab-collector.zip` 到本地固定目录。
2. 在浏览器地址栏打开扩展程序管理页面：
   - Chrome：`chrome://extensions/`
   - Edge：`edge://extensions/`
3. 开启 **开发者模式（Developer mode）**。
4. 点击 **加载已解压的扩展程序（Load unpacked）**，选择包含 `manifest.json` 的 `yt-vocab-collector` 文件夹。

### 导出字段说明（CSV / JSON）

| 字段 | 说明 |
| :--- | :--- |
| `word` | 收录的英文单词 |
| `sentence` | 当时出现的英文例句 |
| `translation` | 同步捕获的中文译文（开启沉浸式翻译时） |
| `video_title` | YouTube 视频标题 |
| `video_time` | 视频播放时间戳（如 `02:15`） |
| `url` | 带 `&t=xxx` 的精确时间点跳转链接 |
| `collected_at` | 收录日期与时间 |
| `count` | 累计收录次数 |

---

## English

A lightweight Manifest V3 browser extension for Chrome and Edge that lets you **silently collect unfamiliar English words with a single click on YouTube subtitles**—without pausing playback or breaking third-party bilingual subtitle extensions such as **Immersive Translate**.

### Key Features

- **Zero DOM Mutation**: Never injects or wraps `<span>` tags inside subtitle nodes. Uses `event.composedPath()` to pierce open Shadow DOMs (including Immersive Translate's `#immersive-translate-caption-window`) and `Range.getClientRects()` for accurate word hit-testing while preserving subtitle dragging and double-click selection.
- **Silent Capture**: Intercepts single-click events on English words so YouTube does not toggle play/pause, showing a minimal fullscreen-compatible toast in the top-right corner.
- **Rich Context & Timestamp Deep-Links**: Automatically records the word, English context sentence, bilingual translation (when visible), video title, formatted video timestamp, direct YouTube timestamp link (`&t=...s`), collection time, and encounter count.
- **Built-in Manager & Export**: Search saved vocabulary, jump back to the exact video moment, toggle single-click vs. `Alt+Click` mode, and export to **CSV (UTF-8 BOM, Excel/Anki ready)** or **JSON**.

### Installation

1. Clone this repository or unzip `yt-vocab-collector.zip`.
2. Open `chrome://extensions/` (or `edge://extensions/`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the folder containing `manifest.json`.

## License

This project is licensed under the [MIT License](LICENSE).
