# Rules — Every AI Agent MUST Follow These

Read this before touching any file in this project.

---

## 1. Scoping CSS to the editor view

**ALWAYS** prefix editor CSS with `#editor-view`:
```css
/* ✅ CORRECT */
#editor-view .editor-container { ... }

/* ❌ WRONG — leaks onto agent view (position: fixed, z-index: 100) */
.editor-container { ... }
```
The editor container is `position: fixed; top: 40px; z-index: 100`.
Without the `#editor-view` prefix it overlays the agent window even when hidden.

---

## 2. Tauri invoke — NEVER capture at module parse time

```ts
// ❌ WRONG — undefined at parse time, Tauri hasn't injected __TAURI__ yet
const invoke = window.__TAURI__?.core?.invoke;

// ✅ CORRECT — resolved lazily at call time
const getInvoke = () => (window as any).__TAURI__?.core?.invoke;
```
This applies to EVERY module that calls Tauri commands.

---

## 3. capabilities/default.json — NO BOM

When writing this file with PowerShell, use:
```powershell
$enc = New-Object System.Text.UTF8Encoding $false   # false = no BOM
[System.IO.File]::WriteAllText($path, $content, $enc)
```
`Set-Content -Encoding UTF8` and `[System.Text.Encoding]::UTF8` both add a BOM.
A BOM causes the Tauri build script to fail with `expected value at line 1 column 1`.

---

## 4. No oneDark theme

Do NOT import `oneDark` from `@codemirror/theme-one-dark`.
It sets `background: #282c34` on `.cm-editor` and kills the transparent glass look.
Use the custom `frostHighlight` and `frostEditorTheme` defined in `explorer.ts`.

---

## 5. CodeMirror backgrounds — always transparent

Any new CodeMirror extension must not introduce backgrounds.
The CSS override block forces transparency:
```css
#editor-view .cm-editor,
#editor-view .cm-scroller,
#editor-view .cm-content,
#editor-view .cm-line { background: transparent !important; }
```
The `.cm-gutters` is NOT in this list — it needs `position: sticky` and `overflow: hidden`
to prevent horizontal scroll bleed, but NO backdrop-filter/brightness (looks opaque).

---

## 6. Grid column management

The editor has 4 columns: `52px 252px 1fr 260px`.
Collapsing is done via inline JS on `.editor-container`:
```ts
container.style.gridTemplateColumns = '52px 0px 1fr 260px';  // sidebar hidden
container.style.gridTemplateColumns = '52px 252px 1fr 0px';  // AI panel hidden
container.style.gridTemplateColumns = '52px 252px 1fr 260px'; // both visible
```
Do NOT use `width: 0` or `display: none` on columns — use the grid column size.
Do NOT add a `width` property to `.editor-sidebar-panel` or `.editor-ai-panel`.

---

## 7. No React, no framework

This is vanilla TypeScript. Do not introduce React, Vue, Angular, or any UI framework.
All DOM manipulation is done with `document.createElement`, `innerHTML`, etc.

---

## 8. Catppuccin icons — react/tsx/jsx don't exist

The `@iconify-json/catppuccin` set does NOT have `react`, `tsx`, or `jsx` icons.
Mappings in `file-icons.ts`:
- `jsx` → `javascript`
- `tsx` → `typescript`
Do not change these to `react` — `buildSvg('react')` returns `null` and falls back to generic file icon.

---

## 9. Tauri plugin additions require 3 steps

When adding a new Tauri plugin:
1. Add to `Cargo.toml` dependencies
2. Register `.plugin(tauri_plugin_xxx::init())` in `lib.rs`
3. Add permissions to `capabilities/default.json` (no BOM — see rule 3)

If the plugin's permissions aren't valid, the build fails at step 3 with a JSON parse error
(misleading — actually a permission validation error from the Tauri build script).
Check the plugin's docs for exact permission identifier strings.

---

## 10. Tab state lives in explorer.ts

All tab state (`tabs[]`, `activeTabId`, `editorView`) is module-level in `explorer.ts`.
If you need to read/write tab state from another module, export a function from `explorer.ts`.
Do not duplicate or shadow this state elsewhere.

---

## 11. Auto-save skips untitled files

Untitled files (`tab.isUntitled === true`, `tab.path === ''`) are NOT written to disk automatically.
The user must save them explicitly (Ctrl+S), which currently just shows a hint toast.
Do not try to `write_file_content` with an empty path.

---

## 12. Run the build to verify after every change

```bash
npm run build           # verify frontend (Vite)
cargo check             # verify Rust backend
```
Both must pass before considering a change done.
The PowerShell exit code for `cargo check` will be 1 even on success (stderr output = non-zero exit in PS).
Look for `Finished` in the output, not the exit code.
