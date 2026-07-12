# Project: FrostCode Studio

## What it is
FrostCode Studio is an AI-native code editor and app builder desktop application.
It is built with Tauri v2 (Rust backend) + vanilla TypeScript frontend (no React, no framework).
The UI has a liquid glass aesthetic — transparent panels, WebGL animated wave background,
frosted glass cards, and Catppuccin Macchiato syntax colors.

## Product name
- App title: **FrostCode Studio**
- Window title bar says: "Frost AI Studio" in the sidebar
- The agent chat is called: **Frost AI**

## Tech stack

| Layer | Technology |
|-------|-----------|
| Desktop shell | Tauri v2 |
| Frontend language | TypeScript (vanilla, no framework) |
| Bundler | Vite 8 |
| Backend language | Rust (Tauri commands) |
| Code editor | CodeMirror 6 |
| File icons | @iconify-json/catppuccin (pre-generated SVG data in icons-data.ts) |
| Fonts | Geist Mono (code), Inter (UI) — loaded from Google Fonts |

## Key config files
- `package.json` — npm scripts: `dev`, `build`, `preview`, `tauri`
- `vite.config.ts` — root: `src/`, outDir: `../dist`, port 1420
- `src-tauri/tauri.conf.json` — app name, window config (transparent, no decorations, 1280×800)
- `src-tauri/Cargo.toml` — Rust deps: tauri, tauri-plugin-dialog, tauri-plugin-fs, tauri-plugin-opener

## How to run
```
npm run tauri dev        # full Tauri app (recommended)
npm run dev              # frontend only at http://localhost:1420
```

## Two main views
The app has two top-level views toggled by the "Agent / Editor" buttons in the title bar center:

1. **Agent View** (`#agent-view`) — AI chat interface, hero headline, suggestion pills, sidebar nav
2. **Editor View** (`#editor-view`) — VS Code-style code editor with file explorer sidebar

There is also a **Browser View** (`#browser-view`) opened from the globe icon in the agent sidebar.

## Window
- Custom titlebar (no OS chrome) — `decorations: false`, `transparent: true`
- Draggable via `data-tauri-drag-region` attributes
- Minimize/Maximize/Close wired to Rust commands
- Top bar has: sidebar toggle | File menu | Window | Terminal | Help | Agent/Editor mode toggle | theme toggle | window controls

## Grid layout (Editor view)
```
[52px activity bar] [252px sidebar] [1fr code area] [260px AI chat]
```
All columns controlled via `grid-template-columns` on `.editor-container`.
Collapsing a panel updates the grid inline via JS.
