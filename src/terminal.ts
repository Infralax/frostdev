/**
 * Frost Terminal — real PTY bridge via portable_pty Rust crate.
 * Each tab spawns an independent PowerShell (Windows) / bash (Unix) session.
 * Output is streamed via Tauri Channel<Response> as raw bytes.
 * ANSI escape codes are rendered with a lightweight inline decoder.
 */

const getTauri = () => (window as any).__TAURI_INTERNALS__ as any;
const getInvoke = () => (window as any).__TAURI__?.core?.invoke as
  ((...args: any[]) => Promise<any>) | undefined;

// ── Tab state ─────────────────────────────────────────────────────────────────

interface TermTab {
  id: number;       // sequential tab number
  ptyId: number;    // PTY session ID from Rust (0 = not yet open)
  cwd: string;
  label: string;
}

let tabs: TermTab[] = [];
let activeTabId = 0;
let tabCounter = 0;
let defaultCwd = 'C:\\Users';

// Current output element — swapped when switching tabs
const outputBuffers = new Map<number, string>(); // tabId → saved innerHTML

// ── Public API ────────────────────────────────────────────────────────────────

export function setTerminalCwd(path: string) {
  defaultCwd = path;
  const tab = activeTab();
  if (tab && tab.ptyId === 0) tab.cwd = path;
}

export function toggleTerminal() {
  const el = document.getElementById('editor-terminal');
  if (!el) return;
  const hidden = el.style.display === 'none' || el.style.display === '';
  if (hidden) openTerminal(); else closeTerminal();
}

export function openTerminal() {
  const el = document.getElementById('editor-terminal');
  if (!el) return;
  el.style.display = 'flex';
  if (tabs.length === 0) createTab();
  else focusInput();
}

export function closeTerminal() {
  const el = document.getElementById('editor-terminal');
  if (el) el.style.display = 'none';
}

// ── Init ──────────────────────────────────────────────────────────────────────

export function initTerminal() {
  document.getElementById('terminal-close-btn')?.addEventListener('click', closeTerminal);
  document.getElementById('terminal-clear-btn')?.addEventListener('click', clearOutput);
  document.getElementById('terminal-new-tab-btn')?.addEventListener('click', () => createTab());
  document.getElementById('terminal-menu-btn')?.addEventListener('click', toggleTerminal);
  document.getElementById('terminal-output')?.addEventListener('click', () => focusInput());

  wireInput();
  setupResizeObserver();

  if ((window as any).__frostRootPath) {
    defaultCwd = (window as any).__frostRootPath;
  }
}

// ── PTY session ───────────────────────────────────────────────────────────────

async function openPty(tab: TermTab): Promise<void> {
  const tauri = getTauri();
  const invoke = getInvoke();
  if (!invoke || !tauri) {
    appendRaw(tab.id, `<span class="term-error">Tauri not available</span>\r\n`);
    return;
  }

  const output = document.getElementById('terminal-output');
  const cols = output ? Math.floor(output.clientWidth / 7.5) : 120;
  const rows = output ? Math.floor(output.clientHeight / 19) : 30;

  try {
    // Use Tauri Channel for streaming PTY output
    const { Channel } = (window as any).__TAURI__.core;

    const onData = new Channel<ArrayBuffer>();
    onData.onmessage = (raw: ArrayBuffer) => {
      const bytes = new Uint8Array(raw);
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      handlePtyOutput(tab.id, text);
    };

    const onExit = new Channel<number>();
    onExit.onmessage = (code: number) => {
      appendRaw(tab.id, `\r\n<span class="term-muted">Process exited with code ${code}</span>\r\n`);
      tab.ptyId = 0;
    };

    const ptyId: number = await invoke('pty_open', {
      cols, rows,
      cwd: tab.cwd,
      onData,
      onExit,
    });

    tab.ptyId = ptyId;
  } catch (e) {
    appendRaw(tab.id, `<span class="term-error">Failed to open PTY: ${escHtml(String(e))}</span>\r\n`);
  }
}

async function writeToActivePty(data: string) {
  const tab = activeTab();
  if (!tab) return;

  const invoke = getInvoke();
  if (!invoke) return;

  if (tab.ptyId === 0) {
    // PTY not open yet — open it first
    await openPty(tab);
    if (tab.ptyId === 0) return;
  }

  const bytes = new TextEncoder().encode(data);
  try {
    // Use raw IPC with x-pty-id header (same as Terax)
    const { invoke: rawInvoke } = (window as any).__TAURI__.core;
    await rawInvoke('pty_write', bytes, { headers: { 'x-pty-id': String(tab.ptyId) } });
  } catch (e) {
    // Fallback: use regular invoke
    try {
      await invoke('pty_write', { id: tab.ptyId, data });
    } catch {}
  }
}

function resizePty() {
  const tab = activeTab();
  if (!tab || tab.ptyId === 0) return;
  const invoke = getInvoke();
  if (!invoke) return;
  const output = document.getElementById('terminal-output');
  if (!output) return;
  const cols = Math.max(40, Math.floor(output.clientWidth / 7.5));
  const rows = Math.max(10, Math.floor(output.clientHeight / 19));
  invoke('pty_resize', { id: tab.ptyId, cols, rows }).catch(() => {});
}

// ── ANSI output rendering ─────────────────────────────────────────────────────

// Current SGR state per tab
const ansiState = new Map<number, { fg: string; bg: string; bold: boolean; italic: boolean; dim: boolean; }>();

function getAnsiState(tabId: number) {
  if (!ansiState.has(tabId)) {
    ansiState.set(tabId, { fg: '', bg: '', bold: false, italic: false, dim: false });
  }
  return ansiState.get(tabId)!;
}

const ANSI_COLORS_FG: Record<number, string> = {
  30: '#1e1e2e', 31: '#ff6e87', 32: '#8fffb0', 33: '#ffe066',
  34: '#7dc8ff', 35: '#d4aaff', 36: '#5de4f0', 37: '#e8ecf4',
  90: '#6c7086', 91: '#ff8fa3', 92: '#a6e3a1', 93: '#f9e2af',
  94: '#89b4fa', 95: '#cba6f7', 96: '#94e2d5', 97: '#ffffff',
};
const ANSI_COLORS_BG: Record<number, string> = {
  40: '#1e1e2e', 41: '#ff6e87', 42: '#8fffb0', 43: '#ffe066',
  44: '#7dc8ff', 45: '#d4aaff', 46: '#5de4f0', 47: '#e8ecf4',
};

function applySgr(tabId: number, codes: number[]) {
  const s = getAnsiState(tabId);
  if (codes.length === 0 || (codes.length === 1 && codes[0] === 0)) {
    s.fg = ''; s.bg = ''; s.bold = false; s.italic = false; s.dim = false;
    return;
  }
  for (const c of codes) {
    if (c === 0) { s.fg = ''; s.bg = ''; s.bold = false; s.italic = false; s.dim = false; }
    else if (c === 1) s.bold = true;
    else if (c === 2) s.dim = true;
    else if (c === 3) s.italic = true;
    else if (c === 22) { s.bold = false; s.dim = false; }
    else if (c === 23) s.italic = false;
    else if (ANSI_COLORS_FG[c]) s.fg = ANSI_COLORS_FG[c];
    else if (ANSI_COLORS_BG[c]) s.bg = ANSI_COLORS_BG[c];
    else if (c === 39) s.fg = '';
    else if (c === 49) s.bg = '';
  }
}

function styledSpan(tabId: number, text: string): string {
  if (!text) return '';
  const s = getAnsiState(tabId);
  let style = '';
  if (s.fg) style += `color:${s.fg};`;
  if (s.bg) style += `background:${s.bg};`;
  if (s.bold) style += 'font-weight:600;';
  if (s.italic) style += 'font-style:italic;';
  if (s.dim) style += 'opacity:0.6;';
  // Linkify URLs
  const escaped = escHtml(text);
  const linked = escaped.replace(
    /(https?:\/\/[^\s&<>"]+)/g,
    '<a class="term-link" href="$1" data-url="$1">$1</a>'
  );
  return style ? `<span style="${style}">${linked}</span>` : linked;
}

function handlePtyOutput(tabId: number, raw: string) {
  // Parse ANSI escape sequences
  // Handles: CSI SGR (m), cursor up/down/left/right/home, erase line, clear screen
  let result = '';
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === '\x1b' && i + 1 < raw.length) {
      if (raw[i + 1] === '[') {
        // CSI sequence
        let j = i + 2;
        while (j < raw.length && !raw[j].match(/[A-Za-z]/)) j++;
        const cmd = raw[j];
        const params = raw.slice(i + 2, j);

        if (cmd === 'm') {
          // SGR — flush current text, apply new style
          result += styledSpan(tabId, ''); // no-op but flushes
          const codes = params ? params.split(';').map(Number) : [0];
          applySgr(tabId, codes);
        } else if (cmd === 'J') {
          // Erase display
          if (params === '2' || params === '') {
            // Clear screen
            const output = document.getElementById('terminal-output');
            if (output && tabId === activeTabId) output.innerHTML = '';
            outputBuffers.set(tabId, '');
            ansiState.delete(tabId);
          }
        } else if (cmd === 'K') {
          // Erase line — ignore in block rendering
        } else if (cmd === 'H' || cmd === 'f') {
          // Cursor position — ignore
        }
        // Skip all other CSI sequences
        i = j + 1;
        continue;
      } else if (raw[i + 1] === 'c') {
        // Full reset
        const output = document.getElementById('terminal-output');
        if (output && tabId === activeTabId) output.innerHTML = '';
        outputBuffers.set(tabId, '');
        ansiState.delete(tabId);
        i += 2;
        continue;
      } else {
        // Other escape — skip 2 chars
        i += 2;
        continue;
      }
    }

    // Control chars
    if (raw[i] === '\r') { i++; continue; }
    if (raw[i] === '\x07') { i++; continue; } // bell
    if (raw[i] === '\x08') { i++; continue; } // backspace — ignore in block mode

    if (raw[i] === '\n') {
      result += styledSpan(tabId, '') + '<br>';
      i++;
      continue;
    }

    // Collect text run
    let j = i;
    while (j < raw.length && raw[j] !== '\x1b' && raw[j] !== '\n' && raw[j] !== '\r' && raw[j] !== '\x07') j++;
    result += styledSpan(tabId, raw.slice(i, j));
    i = j;
  }

  if (result) appendRaw(tabId, result);
}

// ── DOM helpers ───────────────────────────────────────────────────────────────

function appendRaw(tabId: number, html: string) {
  if (tabId !== activeTabId) {
    // Buffer for inactive tab
    const prev = outputBuffers.get(tabId) || '';
    outputBuffers.set(tabId, prev + html);
    return;
  }
  const output = document.getElementById('terminal-output');
  if (!output) return;
  output.innerHTML += html;
  output.scrollTop = output.scrollHeight;
  // Also update buffer
  outputBuffers.set(tabId, output.innerHTML);
}

function clearOutput() {
  const tab = activeTab();
  const output = document.getElementById('terminal-output');
  if (output) output.innerHTML = '';
  if (tab) {
    outputBuffers.set(tab.id, '');
    ansiState.delete(tab.id);
    // Send clear to PTY
    if (tab.ptyId !== 0) writeToActivePty('\x0c'); // Ctrl+L
  }
}

function updatePrompt() {
  // PTY handles its own prompt — nothing to update
}

function focusInput() {
  setTimeout(() => {
    (document.getElementById('terminal-input') as HTMLInputElement)?.focus();
  }, 30);
}

// ── Tab management ────────────────────────────────────────────────────────────

function createTab() {
  const id = ++tabCounter;
  const tab: TermTab = {
    id,
    ptyId: 0,
    cwd: defaultCwd || 'C:\\Users',
    label: 'Frost Terminal',
  };
  tabs.push(tab);
  activeTabId = id;
  outputBuffers.set(id, '');
  renderTabBar();
  restoreOutput(id);
  focusInput();
  // Open PTY immediately
  openPty(tab);
}

function switchTab(id: number) {
  // Save current output
  const output = document.getElementById('terminal-output');
  if (output) outputBuffers.set(activeTabId, output.innerHTML);

  activeTabId = id;
  renderTabBar();
  restoreOutput(id);
  focusInput();
}

function closeTab(id: number) {
  // Kill PTY
  const tab = tabs.find(t => t.id === id);
  if (tab && tab.ptyId !== 0) {
    const invoke = getInvoke();
    invoke?.('pty_close', { id: tab.ptyId }).catch(() => {});
  }
  outputBuffers.delete(id);
  ansiState.delete(id);

  const idx = tabs.findIndex(t => t.id === id);
  if (idx === -1) return;
  tabs.splice(idx, 1);

  if (tabs.length === 0) { closeTerminal(); return; }
  const nextId = tabs[Math.min(idx, tabs.length - 1)].id;
  activeTabId = 0;
  switchTab(nextId);
}

function activeTab(): TermTab | undefined {
  return tabs.find(t => t.id === activeTabId);
}

function restoreOutput(tabId: number) {
  const output = document.getElementById('terminal-output');
  if (!output) return;
  output.innerHTML = outputBuffers.get(tabId) || '';
  output.scrollTop = output.scrollHeight;
}

function renderTabBar() {
  const tabsEl = document.getElementById('terminal-tabs');
  const newTabBtn = document.getElementById('terminal-new-tab-btn');
  if (!tabsEl) return;
  tabsEl.querySelectorAll('.terminal-tab').forEach(el => el.remove());

  for (const tab of tabs) {
    const el = document.createElement('div');
    el.className = `terminal-tab${tab.id === activeTabId ? ' active' : ''}`;
    el.dataset.tabId = String(tab.id);
    el.innerHTML = `
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>
      </svg>
      <span>${tab.label}</span>
      <button class="terminal-tab-close" title="Close" data-close-id="${tab.id}">
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>`;
    el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.terminal-tab-close')) return;
      switchTab(tab.id);
    });
    el.querySelector('.terminal-tab-close')!.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab.id);
    });
    tabsEl.insertBefore(el, newTabBtn || null);
  }
}

// ── Input wiring ──────────────────────────────────────────────────────────────

function wireInput() {
  const input = document.getElementById('terminal-input') as HTMLInputElement;
  if (!input) return;

  input.addEventListener('keydown', async (e: KeyboardEvent) => {
    // Ctrl+C
    if (e.key === 'c' && e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      await writeToActivePty('\x03');
      return;
    }
    // Ctrl+D
    if (e.key === 'd' && e.ctrlKey) {
      e.preventDefault();
      await writeToActivePty('\x04');
      return;
    }
    // Ctrl+L — clear
    if (e.key === 'l' && e.ctrlKey) {
      e.preventDefault();
      clearOutput();
      return;
    }
    // Arrow keys — send to PTY
    if (e.key === 'ArrowUp') { e.preventDefault(); await writeToActivePty('\x1b[A'); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); await writeToActivePty('\x1b[B'); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); await writeToActivePty('\x1b[C'); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); await writeToActivePty('\x1b[D'); return; }
    // Tab completion
    if (e.key === 'Tab') { e.preventDefault(); await writeToActivePty('\t'); return; }
    // Enter — send line
    if (e.key === 'Enter') {
      e.preventDefault();
      const line = input.value + '\r';
      input.value = '';
      await writeToActivePty(line);
      return;
    }
    // Backspace
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (input.value.length > 0) {
        input.value = input.value.slice(0, -1);
        await writeToActivePty('\x7f');
      }
      return;
    }
  });

  input.addEventListener('input', async (e: Event) => {
    // Handle regular character input
    const ev = e as InputEvent;
    if (ev.inputType === 'insertText' && ev.data) {
      // Send the typed char to PTY, clear the input display (PTY echoes it back)
      const char = ev.data;
      input.value = input.value.slice(0, -char.length); // remove — PTY will echo
      await writeToActivePty(char);
    }
  });

  // Ctrl+click on links
  document.getElementById('terminal-output')?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.classList.contains('term-link') && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      const url = target.dataset.url;
      if (url) {
        const invoke = getInvoke();
        invoke?.('open_browser_window', { url }).catch(() => {});
      }
    }
  });
}

function setupResizeObserver() {
  const output = document.getElementById('terminal-output');
  if (!output || typeof ResizeObserver === 'undefined') return;
  const ro = new ResizeObserver(() => resizePty());
  ro.observe(output);
}

// ── Utilities ─────────────────────────────────────────────────────────────────

function escHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
