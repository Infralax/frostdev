# Changelog — Everything Built So Far

---

## Sessions 1–12
See previous version for sessions 1–12 (project bootstrap through terminal).

---

## Session 13 — Activity bar icons replaced

**Replaced:**
- `<>` Source Control → **Git** (branch/commit graph icon), panel shows real git status
- People Collaboration → **Browser** (globe icon), panel has URL input + quick links
- 4-square Extensions → **Keyboard Shortcuts** (keyboard icon), shows all shortcuts with kbd badges

**Browser panel:** URL input + "Open in Browser" button → `open_browser_window` Rust command (native WebviewWindow). Quick links: Google, GitHub, Stack Overflow, MDN, crates.io, npm.

**Shortcuts panel:** All current keyboard shortcuts listed with glass kbd styling.

---

## Session 14 — Git panel working

**Added Rust commands:** `git_status`, `git_stage`, `git_unstage`, `git_commit`
- `git_status`: checks for `.git` dir, runs `git status --porcelain`, parses staged/unstaged/untracked
- Returns `has_git: false` if no git repo → panel shows "No git repository found"
- `git_stage`, `git_unstage`, `git_commit`: wrap git CLI commands

---

## Session 15 — File search panel (Search icon)

**Built `src/search.ts`:**
- Debounced filename search via `fs_search` Rust command
- Min 2 chars, 300ms debounce
- Results: catppuccin icon + filename (bold) + relative path (rtl truncation)
- ↑↓ keyboard navigation, Enter to open, Esc to clear
- Opens file in editor and switches to Editor view
- `__frostRootPath` global set by explorer.ts when folder opens

**Rust `fs_search`:** Recursive, skips node_modules/.git/target, max 150 results.

---

## Session 16 — Terminal multi-tab + PowerShell

**Rebuilt `src/terminal.ts` completely:**
- Multi-tab: each tab is an independent `TermTab` with own cwd, history, output
- `+` button creates new tab; `×` on each tab closes it; click tab to switch
- Switching tabs saves/restores output HTML
- PowerShell on Windows (`powershell -NoProfile -NonInteractive`)
- Built-ins: `cd` (with validation), `clear`/`cls`, `pwd`
- Command history ↑↓, Ctrl+C cancel, Ctrl+L clear
- Closing last tab closes the terminal panel
- `setTerminalCwd()` updates both default and active tab cwd

**CSS added:** `.terminal-tab-close` (hidden until hover, red on hover)

**Input row moved to top** (just under titlebar), output fills rest.

---

## Session 17 — Keyboard shortcuts fixed

**Root cause:** Browser native handlers (`Ctrl+N`, `Ctrl+S`, `Ctrl+B`) intercepted events in bubble phase before JS ran.

**Fix:** `document.addEventListener("keydown", handler, { capture: true })` — runs in capture phase before browser defaults.

**All shortcuts now in one switch in `main.ts`:**
- `Ctrl+O` — Open Folder
- `Ctrl+P` — Open File
- `Ctrl+N` — New File (untitled)
- `Ctrl+S` — Save (opens save dialog for untitled files)
- `Ctrl+B` — Toggle editor sidebar
- `Ctrl+`` ` `` — Toggle terminal

**`save_file_dialog` re-added to Rust** for Ctrl+S on untitled files.

**Untitled Ctrl+S flow:** Opens native save dialog → writes file → promotes tab from untitled to saved (updates path, name, isDirty, isUntitled).

---

## Session 18 — Theme toggle button redesigned

Replaced the tiny `titlebar-button` with a proper `.theme-toggle-pill`:
- Frosted glass pill with text "Theme" + sun/moon icon
- Dark mode: white semi-transparent pill + sun icon
- Light mode: dark pill + moon icon
- Icon swap handled entirely by CSS (no JS)

---

## Session 19 — Light theme editor fixes

Full light theme CSS block added for all editor elements:
- Activity icons, file tree labels/arrows, catppuccin icons (filter: brightness(0.4))
- Tabs, breadcrumb, welcome screen, home panel, recent folders
- CodeMirror: dark-on-white text, syntax colors (purple keywords, green strings, blue functions, etc.)
- AI panel, terminal
- Code container: always white glass in light theme, vivid toggle hidden

**Separate `frostHighlightLight` HighlightStyle** in `explorer.ts`:
- Dark-on-white color scheme (purple keywords, green strings, orange numbers, blue functions)
- `getCurrentHighlight()` and `getCurrentEditorTheme()` pick correct theme at load/switch time
- `refreshEditorTheme()` exported — call when theme toggles to reload active file with correct colors

---

## Session 20 — WebGL silver theme

Light theme wave lines changed from ice-blue to neutral silver:
- `rgb(0.55, 0.55, 0.55)` at brightness `0.55`
- Pure neutral grey (zero chroma), clearly visible on white background

---

## Known issues / not yet built

- Git panel shows status data but no interactive stage/unstage UI yet
- AI panel sends placeholder responses — wire up your model in `sendAIMessage()` in `explorer.ts`
- Terminal is non-interactive (run_command is stateless — each command spawns a new process)
- No real PTY (interactive commands like vim, ssh, python REPL won't work)
- Browser view iframe removed; native window used instead
- Source control panel replaced with git — no diff view yet
