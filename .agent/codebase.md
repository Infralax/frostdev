# Codebase — Every Source File Explained

## src/main.ts
**Entry point.** Wired up on `DOMContentLoaded`.

Responsibilities:
- WebGL animated line-wave background (`initLineWaves`, `updateGLTheme`)
- Dark/light theme toggle with `localStorage` persistence
- Custom titlebar: minimize / maximize / close via Tauri invoke
- File menu dropdown: New File, Open Folder, Open File, Save, Exit
- Agent ↔ Editor ↔ Browser view switching (mode toggle buttons in titlebar center)
- Agent sidebar collapse toggle
- Editor sidebar collapse toggle — also updates `gridTemplateColumns` on `.editor-container`
- Activity bar icon clicks → sidebar panel switching
- Browser view navigation (URL bar, back/forward/refresh/home)
- Keyboard shortcuts: Ctrl+O (open folder), Ctrl+P (open file), Ctrl+N (new file), Ctrl+S (save), Ctrl+` (toggle terminal)
- Calls `initExplorer()` and `initTerminal()` on load

Imports: `./explorer`, `./terminal`

---

## src/explorer.ts
**File explorer, tab manager, CodeMirror editor, AI chat panel, recent folders.**

### Exports
| Export | Description |
|--------|-------------|
| `initExplorer()` | Bootstraps explorer buttons, recent folders, CodeMirror, AI panel |
| `openFolderFromMenu()` | Opens native folder picker, redirects to Editor |
| `openFileFromMenu()` | Opens native single-file picker, opens in tab |
| `newFileFromMenu()` | Creates an Untitled tab in Editor |
| `saveActiveFile()` | Ctrl+S — saves active tab to disk |
| `showToast(msg, type)` | Shows a glass toast notification |

### Recent folders
Stored in `localStorage` under key `frostdev_recent_folders` (max 10).
Functions: `addRecentFolder`, `removeRecentFolder`, `clearRecentFolders`, `renderRecentFolders`, `openRecentFolder`.
Rendered into `#recent-folders-list` inside the Home panel.

### Tab state
Each open file is a `Tab` object:
```ts
interface Tab {
  id: string;      // unique e.g. "tab-1234567890"
  path: string;    // absolute path, '' for untitled
  name: string;    // filename shown in tab
  content: string; // cached file content
  isDir: boolean;  // always false for open files
  isDirty: boolean;    // has unsaved changes
  isUntitled: boolean; // never saved to disk
}
```
Arrays: `tabs[]`, `activeTabId`. Rendered into `#editor-tabs`.

### Auto-save
On every CodeMirror `docChanged` event, `autoSave(content, path)` runs.
- Marks tab `isDirty = true` immediately
- Debounces 800ms then calls `write_file_content` Rust command
- Marks `isDirty = false` after successful write
- Skips disk write for untitled files (`path === ''`)

### Syntax highlighting
Custom `frostHighlight` HighlightStyle — no backgrounds, only bright colors for transparent glass look.
Custom `frostEditorTheme` EditorView.theme — fully transparent, `position: sticky` gutter, custom cursor.

### AI Panel
Wired inside `initAIPanel()`.
- `#ai-panel-textarea` — auto-grows, Enter to send
- `#ai-panel-messages` — message thread
- `#ai-context-pill` — shows active file name as context
- AI responses are currently placeholder — wire up your model in `sendAIMessage()`

---

## src/terminal.ts
**Integrated liquid-glass terminal panel.**

### Exports
| Export | Description |
|--------|-------------|
| `initTerminal()` | Wires up all terminal DOM events, welcome message |
| `toggleTerminal()` | Show/hide terminal panel |
| `openTerminal()` | Show terminal and focus input |
| `closeTerminal()` | Hide terminal |
| `setTerminalCwd(path)` | Update terminal working directory (called when folder opens) |

### How it works
- Renders inside `#editor-terminal` (flex column, hidden by default)
- Uses `run_command` Tauri invoke → `std::process::Command` (cmd /C on Windows, sh -c on Unix)
- **Built-ins handled client-side:** `cd`, `clear`/`cls`, `pwd`
- `cd` resolves relative paths and validates via `read_dir_shallow`
- Command history (↑↓ navigation), Ctrl+C to cancel input, Ctrl+L to clear
- Spinner animation while command runs
- stdout shown in `#e8ecf4`, stderr in `#ff8fa3`
- Prompt shows last 2 path segments for brevity

### Toggle shortcuts
- `Ctrl+`` ` — global keyboard shortcut
- Click "Terminal" in the titlebar menu
- `×` button in the terminal titlebar

---

## src/file-icons.ts
**Synchronous file/folder icon resolver.**

Maps filenames and extensions to Catppuccin icon names, then builds SVG strings.
- `EXT_MAP` — file extension → icon name (jsx/tsx → javascript/typescript since no react icon in set)
- `FOLDER_MAP` — folder name → catppuccin folder icon name
- `FILE_NAME_MAP` — specific filenames (package.json, Cargo.toml, etc.)
- `getEntryIcon(name, isDir, isOpen)` — main export, returns inline SVG string at 20×20px

**Important:** The catppuccin icon set does NOT include `react`, `tsx`, or `jsx` icons.
`jsx` maps to `javascript`, `tsx` maps to `typescript`.

---

## src/icons-data.ts
**Auto-generated.** Contains pre-inlined SVG path data for all catppuccin icons.
Each entry: `{ w: number, h: number, b: string }` where `b` is the SVG body (no outer `<svg>` tag).
Do not edit manually.

---

## src/index.html
**Single-page app shell.** All views live here, toggled with `display`.

Key element IDs:
- `#agent-view` — agent chat UI
- `#editor-view` — code editor (hidden initially)
- `#browser-view` — embedded browser iframe
- `#editor-tabs` — tab bar (JS-rendered)
- `#editor-breadcrumb` — path breadcrumb
- `#codemirror-container` — CodeMirror 6 mount point
- `#editor-welcome` — welcome screen when no file open
- `#editor-terminal` — integrated terminal panel
- `#editor-ai-panel` — AI chat sidebar
- `#recent-folders-list` — recent folders list (JS-rendered)
- `#app-toast` — toast notification element

---

## src/styles.css
**All styles.** Organized in sections:

1. CSS variables & resets
2. Titlebar & menus
3. Agent view
4. **Editor view** — scoped to `#editor-view` and `#editor-view .editor-container`
   - Activity bar
   - Sidebar panels (`ed-` prefix)
   - Editor tabs (`.editor-tab`, `.tab-dirty-dot`)
   - Breadcrumb
   - CodeMirror transparent overrides (`.cm-*`)
   - Welcome screen
   - **Terminal** (`.editor-terminal`, `.terminal-*`, `.term-*`)
   - AI chat panel (`.editor-ai-panel`, `.ai-*`)
5. Browser view
6. Toast notification (`.app-toast`)

**CRITICAL:** `.editor-container` MUST be scoped as `#editor-view .editor-container`.
Without the `#editor-view` prefix it would render over the agent view (position: fixed).

---

## src-tauri/src/lib.rs
**All Tauri commands.** See `backend.md` for full API reference.

---

## vite.config.ts
```ts
root: "src"          // index.html lives in src/
outDir: "../dist"
port: 1420           // must match tauri.conf.json devUrl
```
