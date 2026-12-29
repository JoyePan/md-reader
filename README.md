<p align="center">
  <img src="src-tauri/icons/icon.png" alt="MD Reader Logo" width="128" />
</p>

# MD Reader

[English](README.en.md) | **简体中文**

[![Release](https://img.shields.io/github/v/release/JoyePan/md-reader?include_prereleases&color=blue)](https://github.com/JoyePan/md-reader/releases)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Platform](<https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux%20(experimental)-lightgrey>)]()

轻量、快速的桌面 Markdown 阅读器与编辑器，基于 **Tauri 2 + Vue 3 + Rust** 构建，与 **[PQ Reader](https://github.com/JoyePan/parquet-reader)** 共享同一套界面外壳、家族化图标与精简工具栏设计语言。

支持多标签页、实时格式化与源码双模式编辑、数学公式、Mermaid 图表、代码高亮、文件树、跨文件全文搜索以及 PDF / PNG / HTML / DOCX 导出。

<p>
  <a href="https://github.com/JoyePan/md-reader/releases/download/v0.1.0/MD.Reader.0.1.0.x64.portable.exe"><b>⬇ Windows 便携版</b></a> ·
  <a href="https://github.com/JoyePan/md-reader/releases/download/v0.1.0/MD.Reader.0.1.0.x64.setup.exe">Windows 安装版</a> ·
  <a href="https://github.com/JoyePan/md-reader/releases/download/v0.1.0/MD.Reader_0.1.0_universal.dmg">macOS (.dmg)</a> ·
  <a href="https://github.com/JoyePan/md-reader/releases/download/v0.1.0/MD.Reader_0.1.0_amd64.AppImage">Linux (AppImage)</a> ·
  <a href="https://github.com/JoyePan/md-reader/releases/latest">全部下载 →</a>
</p>

---

## 界面预览

| 白天模式（浅色） | 夜间模式（深色） |
| :---: | :---: |
| ![MD Reader Light Mode](screenshots/light.png) | ![MD Reader Dark Mode](screenshots/dark.png) |

## 主要特性

### 家族化界面与多标签

- Office / Fluent 风格琥珀橙家族图标与 `.md` 文件关联图标（含 16–256px 十档尺寸）
- 精简扁平工具栏（`1.6px` 单色线性图标为主，仅主题与高亮保留克制语义彩色），自适应浅色 / 深色 / 跟随系统主题
- 多标签切换、中键关闭、重复打开自动聚焦已有标签；重启后自动恢复上次标签页与激活项
- 标签页独立保留内容、草稿、编辑/预览模式、大纲与滚动位置；支持右键菜单（关闭 / 关闭其他 / 关闭全部、刷新、复制路径、在资源管理器中显示、新窗口打开）

### 阅读与导航

- CommonMark + GitHub Flavored Markdown，支持任务列表、脚注、Emoji、标题锚点
- YAML Front Matter 信息卡片解析，正文与大纲自动剥离顶部元数据
- highlight.js 代码高亮（30+ 语言）、KaTeX 数学公式（按需加载）、Mermaid 图表（20+ 种，按需加载并清洗 SVG）
- 左侧文件树与跨文件全文搜索（Rust 流式扫描），大纲（TOC）支持滚动同步高亮与分级折叠，可在设置中切换左侧或右侧
- 三栏可拖拽分隔条与独立显隐，支持文档内相对链接跳转与相对路径图片解析

### 编辑

- **实时格式化 / Markdown 源码双模式**（CodeMirror 6），`Ctrl+E` 一键切换预览与编辑并按行同步视口
- 顶部格式化工具栏：
  - **撤销 / 重做**（按编辑历史实时启用/禁用）
  - 标题级别下拉（正文、H1–H6）
  - 行内格式：**加粗**、**斜体**、**下划线**、**删除线**、**高亮**、**行内代码**
  - 块级与插入：**无序列表**、**有序列表**、**任务列表**、**引用**、**智能插入链接**（自动识别选中 URL 或文本）、**插入 3×2 GFM 表格**、**代码块**、**分割线**
- 编辑模式下 `Ctrl+V` 粘贴图片自动保存到同目录 `images/` 并插入相对链接
- 分栏对比模式（左编辑 + 右实时预览）
- 保存 / 另存为与未保存改动保护（切换标签、关闭标签、关闭窗口、外部变更）

### 查找与导出

- `Ctrl+F` 当前文档查找（预览态页内查找 / 编辑态 CodeMirror 查找与替换），`Ctrl+Shift+F` 跨文件全文搜索
- **PDF**：调用系统 Edge / Chrome headless，所见即所得，内置 24 套预设模板，支持字体、颜色、间距密度、页面尺寸与实时预览
- **PNG 长图**：整篇渲染导出，默认 2 倍缩放，超长文档自动适配画布上限
- **HTML**：自包含单文件（样式与图片内嵌）
- **DOCX**：通过 pandoc 导出，支持自定义参考模板（`.docx`）

### 桌面体验

- 阅读与编辑器设置：字号、行高、宽度、字体、亮/暗主题背景色、大纲位置
- 可自定义快捷键（设置 → 快捷键），支持冲突检测、逐项停用与重置
- 文件变更自动监听刷新、最近文件列表、拖拽打开、Windows 单例运行与 `.md / .markdown / .mdx` 文件关联
- 中 / 英文界面即时切换

## 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `Ctrl+N` / `Ctrl+O` | 新建 / 打开 Markdown 文件 |
| `Ctrl+S` / `Ctrl+Shift+S` | 保存 / 另存为 |
| `Ctrl+E` | 切换预览 / 编辑模式 |
| `Ctrl+Z` / `Ctrl+Y` | 撤销 / 重做（编辑模式） |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+U` / `Ctrl+L` | 加粗 / 斜体 / 下划线 / 高亮（编辑模式） |
| `` Ctrl+Shift+` `` | 行内代码（编辑模式） |
| `Ctrl+F` / `Ctrl+H` / `Ctrl+G` | 查找 / 替换 / 跳转行 |
| `Ctrl+Shift+F` | 跨文件全文搜索 |
| `Ctrl+W` / `Ctrl+Tab` / `Ctrl+Shift+Tab` | 关闭标签 / 切换标签 |
| `Ctrl+,` | 打开设置 |
| `Ctrl+P` | 打印 / 另存为 PDF |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | 放大 / 缩小 / 重置字号（也支持 `Ctrl+滚轮`） |
| `Esc` | 关闭菜单 / 查找 / 对话框 |

> 除 `Esc` 与滚轮缩放外，上述快捷键均可在「设置 → 快捷键」中修改。

## 外部依赖（可选）

核心阅读、编辑、搜索及 HTML / PNG 导出无需安装额外工具：

| 功能 | 依赖 | 说明 |
| :--- | :--- | :--- |
| **PDF 导出** | Microsoft Edge / Chrome | Windows 10/11 通常自带 Edge；缺失时可手动指定可执行文件路径 |
| **DOCX 导出** | [pandoc](https://pandoc.org/) ≥ 2.x | `winget install --id JohnMacFarlane.Pandoc -e`，安装后重启应用 |

## 本地开发与构建

环境要求：Node.js ≥ 18、pnpm（或 `corepack pnpm`）、Rust ≥ 1.77、WebView2 Runtime、Visual Studio Build Tools（含 C++ 桌面开发工作负载）。

```powershell
pnpm install --frozen-lockfile
pnpm lint
pnpm build
pnpm tauri dev
pnpm tauri build
```

> 若系统未全局安装 `pnpm`，可使用 `corepack pnpm`；更换 `src-tauri/icons/icon.ico` 后需 `touch src-tauri/build.rs` 以触发重新嵌入图标。

## 技术栈

Tauri 2 · Vue 3 · TypeScript · Vite · CodeMirror 6 · markdown-it · KaTeX · Mermaid · highlight.js · modern-screenshot · vue-i18n · Rust（notify / walkdir）

## 致谢与许可

本项目参考了原项目 [Neilooo/md-reader](https://github.com/Neilooo/md-reader)，在此基础上进行了功能与界面调整。

[MIT](LICENSE)
