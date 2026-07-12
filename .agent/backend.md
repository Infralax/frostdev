# Backend — Tauri Rust Commands

All commands live in `src-tauri/src/lib.rs`.
Called from frontend via `(window as any).__TAURI__?.core?.invoke(name, args)`.

**IMPORTANT:** Always resolve invoke lazily:
```ts
const getInvoke = () => (window as any).__TAURI__?.core?.invoke;
```
Never capture it at module parse time — Tauri injects `__TAURI__` after module load.

---

## Window controls

### `minimize_window` / `maximize_window` / `close_window`
No params. Tauri window operations.

---

## File system dialogs

### `open_folder_dialog`
```ts
const path: string | null = await invoke('open_folder_dialog')
```

### `open_file_dialog`
```ts
const path: string | null = await invoke('open_file_dialog')
```

### `save_file_dialog`
```ts
const path: string | null = await invoke('save_file_dialog', { defaultName: string })
```
Opens native save dialog. Returns chosen path or null if cancelled.
Used for saving untitled files (Ctrl+S on an unsaved tab).

---

## File I/O

### `read_file_content`
```ts
const content: string = await invoke('read_file_content', { path: string })
```

### `write_file_content`
```ts
await invoke('write_file_content', { path: string, content: string })
```

### `read_dir_shallow`
```ts
interface DirEntry { name: string; path: string; is_dir: boolean; }
const entries: DirEntry[] = await invoke('read_dir_shallow', { path: string })
```
Sorted: folders first, then files, alphabetical.

---

## Search

### `fs_search`
```ts
interface SearchHit { name: string; path: string; rel: string; is_dir: boolean; }
interface SearchResult { hits: SearchHit[]; truncated: boolean; }
const res = await invoke('fs_search', { root: string, query: string, limit?: number })
```
Recursive filename search (case-insensitive substring).
Skips: `node_modules`, `.git`, `target`, `dist`, `.next`, `out`, `.cache`, `__pycache__`.
Exact name matches ranked first. Max 150 results by default.

---

## Shell execution

### `run_command`
```ts
interface CommandOutput { stdout: string; stderr: string; exit_code: number; }
const result = await invoke('run_command', { command: string, cwd: string })
```
Windows: `powershell -NoProfile -NonInteractive -Command <command>`
Unix/Mac: `sh -c <command>`
Returns stdout/stderr/exit_code. Does NOT throw on non-zero exit.

---

## Browser

### `open_browser_window`
```ts
await invoke('open_browser_window', { url: string })
```
Opens URL in a native Tauri WebviewWindow (real Chromium/WebKit engine).
Reuses existing `"browser"` labelled window if already open.

---

## Git

### `git_status`
```ts
interface GitFile { status: string; path: string; }
interface GitStatus {
  branch: string; ahead: number; behind: number;
  staged: GitFile[]; unstaged: GitFile[]; untracked: GitFile[];
  has_git: boolean;
}
const status = await invoke('git_status', { cwd: string })
```
Returns full git status. `has_git: false` if no `.git` directory found.
Status codes: `M`=modified, `A`=added, `D`=deleted, `R`=renamed, `?`=untracked.

### `git_stage`
```ts
await invoke('git_stage', { cwd: string, path: string })
```
Runs `git add <path>`.

### `git_unstage`
```ts
await invoke('git_unstage', { cwd: string, path: string })
```
Runs `git restore --staged <path>`.

### `git_commit`
```ts
const output: string = await invoke('git_commit', { cwd: string, message: string })
```
Runs `git commit -m <message>`. Returns commit output.

---

## Capabilities (`src-tauri/capabilities/default.json`)

```json
{
  "permissions": [
    "core:default", "opener:default", "dialog:default",
    "fs:default", "fs:read-dirs", "fs:read-files", "fs:read-meta", "fs:write-files"
  ]
}
```

**CRITICAL — BOM issue:** This file MUST be written without a UTF-8 BOM.
Use: `$enc = New-Object System.Text.UTF8Encoding $false` then `[System.IO.File]::WriteAllText($path, $json, $enc)`
A BOM causes `expected value at line 1 column 1` at Tauri compile time.
