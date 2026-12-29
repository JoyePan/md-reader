<p align="center">
  <img src="src-tauri/icons/icon.png" alt="MD Reader Logo" width="128" />
</p>

# MD Reader

**English** | [简体中文](README.md)

[![Release](https://img.shields.io/github/v/release/JoyePan/md-reader?include_prereleases&color=blue)](https://github.com/JoyePan/md-reader/releases)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Platform](<https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux%20(experimental)-lightgrey>)]()

A lightweight, fast desktop Markdown reader and editor built with **Tauri 2 + Vue 3 + Rust**. Shares its window shell, icon family, and refined toolbar language with **PQ Reader**.

Includes multi-tab editing, formatted & source Markdown modes, KaTeX math, Mermaid diagrams, syntax highlighting, file tree, full-text search, and PDF / PNG / HTML / DOCX export.

---

## Screenshots

| Light Mode | Dark Mode |
| :---: | :---: |
| ![MD Reader Light Mode](screenshots/light.png) | ![MD Reader Dark Mode](screenshots/dark.png) |

## Highlights

### Family UI & Multi-tab

- Office/Fluent-inspired amber-copper app icon and `.md` file icon (10-size ICO, ICNS, and PNG set)
- Clean flat toolbar (`1.6px` monochrome line icons with restrained theme/highlight accents), supporting light, dark, and system themes
- Multi-tab bar with middle-click close, deduplicated reopening, session restore, and per-tab drafts/mode/outline/scroll state
- Tab context menu: close, close others, close all, reload, copy path, reveal in folder, open in new window

### Reading & Navigation

- CommonMark + GitHub Flavored Markdown with task lists, footnotes, emoji, and heading anchors
- YAML Front Matter rendered as a metadata card and stripped from body/outline
- Lazy-loaded KaTeX math, 20+ Mermaid diagram types (DOM-sanitized SVG), and highlight.js (30+ languages)
- File tree, streaming Rust full-text search (`Ctrl+Shift+F`), collapsible scroll-synced outline (configurable left/right), resizable panes, relative link navigation, and image resolution

### Editing

- **Formatted (WYSIWYG) and raw Markdown source modes** powered by CodeMirror 6, toggled with `Ctrl+E` and synced by source line
- Expanded formatting toolbar:
  - **Undo / Redo** buttons wired to CodeMirror history depth
  - Heading selector (Paragraph, H1–H6)
  - Inline: **Bold**, **Italic**, **Underline**, **Strikethrough**, **Highlight**, **Inline code**
  - Blocks & inserts: **Bullet list**, **Ordered list**, **Task list**, **Quote**, **Smart link insert** (detects selected URL or text), **3×2 GFM table template**, **Code block**, **Divider**
- `Ctrl+V` image paste saves files to `images/` next to the active document and inserts a relative link
- Split editor + live preview mode and unsaved-change protection across tab/window/external-change events

### Find & Export

- `Ctrl+F` in-page / editor find (plus replace & go-to-line in edit mode), `Ctrl+Shift+F` cross-file search
- **PDF**: Edge/Chrome headless WYSIWYG export with 24 preset templates, customizable fonts/colors/density/page layout, and live preview
- **PNG**: Full-document long image export (2× default scale, canvas-safe auto-scaling)
- **HTML**: Self-contained single file with inlined styles and images
- **DOCX**: Export via pandoc with optional `--reference-doc` Word template

### Desktop Experience

- Configurable typography, custom light/dark reading backgrounds, and outline position
- Customizable keyboard shortcuts with conflict detection and per-item enable/reset
- Live file watching, recent files, drag-and-drop open, single-instance mode, `.md / .markdown / .mdx` associations, and instant Chinese / English switching

## Key Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+N` / `Ctrl+O` | New / Open Markdown file |
| `Ctrl+S` / `Ctrl+Shift+S` | Save / Save as |
| `Ctrl+E` | Toggle preview / edit mode |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo (edit mode) |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+U` / `Ctrl+L` | Bold / Italic / Underline / Highlight |
| `` Ctrl+Shift+` `` | Inline code |
| `Ctrl+F` / `Ctrl+H` / `Ctrl+G` | Find / Replace / Go to line |
| `Ctrl+Shift+F` | Cross-file full-text search |
| `Ctrl+W` / `Ctrl+Tab` / `Ctrl+Shift+Tab` | Close / Switch tabs |
| `Ctrl+,` | Open settings |
| `Ctrl+P` | Print / Save as PDF |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Zoom font / Reset (`Ctrl+Wheel` supported) |
| `Esc` | Close menu / find / dialog |

> All shortcuts except `Esc` and wheel zoom can be customized in Settings → Shortcuts.

## Optional External Tools

Core reading, editing, search, HTML export, and PNG export require no external tools.

- **PDF export**: Microsoft Edge (preinstalled on Windows 10/11) or Chrome
- **DOCX export**: [pandoc](https://pandoc.org/) ≥ 2.x (`winget install --id JohnMacFarlane.Pandoc -e`, then restart)

## Development

Requires Node.js ≥ 18, pnpm (or `corepack pnpm`), Rust ≥ 1.77, WebView2 Runtime, and Visual Studio Build Tools (C++ desktop workload).

```powershell
pnpm install --frozen-lockfile
pnpm lint
pnpm build
pnpm tauri dev
pnpm tauri build
```

> If `pnpm` is not installed globally, use `corepack pnpm`. After updating `src-tauri/icons/icon.ico`, touch `src-tauri/build.rs` so `tauri-build` re-embeds the icon.

## Acknowledgements & License

This project references and builds upon the original [Neilooo/md-reader](https://github.com/Neilooo/md-reader) project.

[MIT](LICENSE)
