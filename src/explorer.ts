/**
 * Explorer — VS Code-style on-demand folder tree with catppuccin icons.
 * Includes tab management and CodeMirror 6 file rendering.
 */

import { getEntryIcon } from './file-icons';
import { setTerminalCwd } from './terminal';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, ViewUpdate } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { syntaxHighlighting, HighlightStyle, bracketMatching, foldGutter } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { json } from '@codemirror/lang-json';
import { java } from '@codemirror/lang-java';
import { cpp } from '@codemirror/lang-cpp';
import { go } from '@codemirror/lang-go';
import { markdown } from '@codemirror/lang-markdown';
import { xml } from '@codemirror/lang-xml';
import { yaml } from '@codemirror/lang-yaml';
import { sql } from '@codemirror/lang-sql';

// ── Tauri invoke — resolved lazily so we don't capture before Tauri injects __TAURI__ ──
const getInvoke = () => (window as any).__TAURI__?.core?.invoke as ((...args: any[]) => Promise<any>) | undefined;

let rootPath: string | null = null;

// ── Frost transparent syntax highlight theme ──────────────────────────────────
// High-contrast palette for readability on transparent/dark glass background
const frostHighlight = HighlightStyle.define([
  // Base text — pure white so it pops on any dark background
  { tag: [t.name, t.deleted],                color: '#ffffff' },
  { tag: t.variableName,                     color: '#e8ecf4' },

  // Keywords — vivid violet
  { tag: t.keyword,                          color: '#d4aaff', fontWeight: '600' },

  // Functions — bright sky blue
  { tag: [t.function(t.variableName), t.function(t.propertyName)],
                                             color: '#7dc8ff', fontWeight: '500' },

  // Properties / methods — cyan
  { tag: t.propertyName,                     color: '#5de4f0' },

  // Types, classes, namespaces — bright yellow
  { tag: [t.typeName, t.className, t.namespace, t.self],
                                             color: '#ffe066', fontWeight: '500' },

  // Operators & special chars — light teal
  { tag: t.operator,                         color: '#5de4f0' },

  // Strings — bright green
  { tag: t.string,                           color: '#8fffb0' },
  { tag: t.special(t.string),               color: '#8fffb0' },

  // Numbers — bright orange
  { tag: t.number,                           color: '#ffb86c' },

  // Booleans / null / undefined — soft coral
  { tag: [t.bool, t.null],                   color: '#ff8fa3' },

  // Regex — bright pink
  { tag: t.regexp,                           color: '#ff79c6' },

  // HTML/JSX tags — coral red
  { tag: t.tagName,                          color: '#ff6e87' },
  { tag: t.attributeName,                    color: '#ffe066' },
  { tag: t.attributeValue,                   color: '#8fffb0' },

  // Definitions
  { tag: t.definition(t.variableName),       color: '#e8ecf4' },
  { tag: t.definition(t.function(t.variableName)), color: '#7dc8ff', fontWeight: '500' },

  // Comments — visible but clearly secondary
  { tag: t.comment,                          color: 'rgba(200,210,240,0.55)', fontStyle: 'italic' },
  { tag: t.lineComment,                      color: 'rgba(200,210,240,0.55)', fontStyle: 'italic' },
  { tag: t.blockComment,                     color: 'rgba(200,210,240,0.55)', fontStyle: 'italic' },

  // Meta / preprocessor
  { tag: t.meta,                             color: 'rgba(200,210,240,0.6)' },

  // Markdown
  { tag: t.strong,                           fontWeight: 'bold', color: '#ffffff' },
  { tag: t.emphasis,                         fontStyle: 'italic', color: '#e8ecf4' },
  { tag: t.link,                             color: '#7dc8ff', textDecoration: 'underline' },
  { tag: t.heading,                          color: '#ffe066', fontWeight: 'bold' },

  // Punctuation — clearly visible but not competing with code
  { tag: t.punctuation,                      color: 'rgba(232,236,244,0.75)' },
  { tag: t.bracket,                          color: 'rgba(232,236,244,0.85)' },

  // Errors
  { tag: t.invalid,                          color: '#ff5555', textDecoration: 'underline wavy' },
]);

// ── Light theme syntax highlight ──────────────────────────────────────────────
// Dark-on-white colors — readable against white/light glass background
const frostHighlightLight = HighlightStyle.define([
  { tag: [t.name, t.deleted],                color: '#1a1a2e' },
  { tag: t.variableName,                     color: '#1e1e3a' },
  { tag: t.keyword,                          color: '#7c3aed', fontWeight: '600' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)],
                                             color: '#1d4ed8', fontWeight: '500' },
  { tag: t.propertyName,                     color: '#0e7490' },
  { tag: [t.typeName, t.className, t.namespace, t.self],
                                             color: '#b45309', fontWeight: '500' },
  { tag: t.operator,                         color: '#0e7490' },
  { tag: t.string,                           color: '#15803d' },
  { tag: t.special(t.string),               color: '#15803d' },
  { tag: t.number,                           color: '#c05c10' },
  { tag: [t.bool, t.null],                   color: '#dc2626' },
  { tag: t.regexp,                           color: '#9333ea' },
  { tag: t.tagName,                          color: '#dc2626' },
  { tag: t.attributeName,                    color: '#b45309' },
  { tag: t.attributeValue,                   color: '#15803d' },
  { tag: t.definition(t.variableName),       color: '#1e1e3a' },
  { tag: t.definition(t.function(t.variableName)), color: '#1d4ed8', fontWeight: '500' },
  { tag: t.comment,                          color: 'rgba(20,20,40,0.4)', fontStyle: 'italic' },
  { tag: t.lineComment,                      color: 'rgba(20,20,40,0.4)', fontStyle: 'italic' },
  { tag: t.blockComment,                     color: 'rgba(20,20,40,0.4)', fontStyle: 'italic' },
  { tag: t.meta,                             color: 'rgba(20,20,40,0.5)' },
  { tag: t.strong,                           fontWeight: 'bold', color: '#1a1a2e' },
  { tag: t.emphasis,                         fontStyle: 'italic', color: '#1e1e3a' },
  { tag: t.link,                             color: '#1d4ed8', textDecoration: 'underline' },
  { tag: t.heading,                          color: '#7c3aed', fontWeight: 'bold' },
  { tag: t.punctuation,                      color: 'rgba(20,20,40,0.55)' },
  { tag: t.bracket,                          color: 'rgba(20,20,40,0.6)' },
  { tag: t.invalid,                          color: '#dc2626', textDecoration: 'underline wavy' },
]);

// Light editor theme — white/light base, dark text
const frostEditorThemeLight = EditorView.theme({
  '&':                          { background: 'transparent !important', height: '100%' },
  '&.cm-focused':               { outline: 'none' },
  '.cm-scroller':               { background: 'transparent', overflow: 'auto',
                                  fontFamily: '"Geist Mono", "Fira Code", monospace',
                                  fontSize: '13.5px', lineHeight: '1.7',
                                  overflowX: 'auto', overflowY: 'auto' },
  '.cm-content':                { background: 'transparent', padding: '12px 0',
                                  caretColor: '#1a1a2e', color: '#1a1a2e' },
  '.cm-line':                   { background: 'transparent', color: '#1a1a2e' },
  '.cm-gutters':                { background: 'transparent', border: 'none',
                                  borderRight: '1px solid rgba(0,0,0,0.08)',
                                  position: 'sticky', left: '0', zIndex: '10',
                                  overflow: 'hidden' },
  '.cm-lineNumbers':            { background: 'transparent' },
  '.cm-lineNumbers .cm-gutterElement': { color: 'rgba(20,20,40,0.3)', minWidth: '3em',
                                          padding: '0 12px 0 8px' },
  '.cm-foldGutter':             { background: 'transparent' },
  '.cm-foldGutter .cm-gutterElement': { color: 'rgba(20,20,40,0.3)' },
  '.cm-activeLine':             { background: 'rgba(0,0,0,0.04)' },
  '.cm-activeLineGutter':       { background: 'rgba(0,0,0,0.04)',
                                  color: 'rgba(20,20,40,0.6) !important' },
  '.cm-selectionBackground':    { background: 'rgba(100,80,220,0.18) !important' },
  '&.cm-focused .cm-selectionBackground': { background: 'rgba(100,80,220,0.22) !important' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#1a1a2e', borderLeftWidth: '2px' },
  '.cm-matchingBracket':        { background: 'rgba(100,80,220,0.12)',
                                  outline: '1px solid rgba(100,80,220,0.3)', color: 'inherit' },
  '.cm-tooltip':                { background: 'rgba(250,250,255,0.96)',
                                  border: '1px solid rgba(0,0,0,0.12)',
                                  borderRadius: '8px', color: '#1a1a2e' },
});

// ── Pick the right theme based on current body class ─────────────────────────
function isLightTheme() {
  return document.body.classList.contains('light-theme');
}

function getCurrentHighlight() {
  return isLightTheme() ? frostHighlightLight : frostHighlight;
}

function getCurrentEditorTheme() {
  return isLightTheme() ? frostEditorThemeLight : frostEditorTheme;
}

/** Called from main.ts when theme toggles — reloads the active file with correct colors */
export function refreshEditorTheme() {
  if (!editorView || !activeTabId) return;
  const tab = tabs.find(t => t.id === activeTabId);
  if (!tab) return;
  loadIntoEditor(tab.content, tab.name, tab.path);
}
const frostEditorTheme = EditorView.theme({
  '&':                          { background: 'transparent !important', height: '100%' },
  '&.cm-focused':               { outline: 'none' },
  '.cm-scroller':               { background: 'transparent', overflow: 'auto',
                                  fontFamily: '"Geist Mono", "Fira Code", monospace',
                                  fontSize: '13.5px', lineHeight: '1.7',
                                  overflowX: 'auto', overflowY: 'auto' },
  '.cm-content':                { background: 'transparent', padding: '12px 0',
                                  caretColor: '#ffffff', color: '#e8ecf4' },
  '.cm-line':                   { background: 'transparent', color: '#e8ecf4' },
  '.cm-gutters':                { background: 'transparent', border: 'none',
                                  borderRight: '1px solid rgba(255,255,255,0.08)',
                                  position: 'sticky', left: '0', zIndex: '10',
                                  overflow: 'hidden' },
  '.cm-lineNumbers':            { background: 'transparent' },
  '.cm-lineNumbers .cm-gutterElement': { color: 'rgba(232,236,244,0.3)', minWidth: '3em',
                                          padding: '0 12px 0 8px' },
  '.cm-foldGutter':             { background: 'transparent' },
  '.cm-foldGutter .cm-gutterElement': { color: 'rgba(232,236,244,0.3)' },
  '.cm-activeLine':             { background: 'rgba(255,255,255,0.05)' },
  '.cm-activeLineGutter':       { background: 'rgba(255,255,255,0.05)',
                                  color: 'rgba(232,236,244,0.7) !important' },
  '.cm-selectionBackground':    { background: 'rgba(139,92,246,0.3) !important' },
  '&.cm-focused .cm-selectionBackground': { background: 'rgba(139,92,246,0.35) !important' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#ffffff', borderLeftWidth: '2px' },
  '.cm-matchingBracket':        { background: 'rgba(93,228,240,0.15)',
                                  outline: '1px solid rgba(93,228,240,0.4)', color: 'inherit' },
  '.cm-tooltip':                { background: 'rgba(12,14,22,0.95)',
                                  border: '1px solid rgba(255,255,255,0.12)',
                                  borderRadius: '8px', color: '#e8ecf4' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { background: 'rgba(139,92,246,0.3)' },
});

// ── Tab state ─────────────────────────────────────────────────────────────────

interface Tab {
  id: string;
  path: string;        // '' for unsaved untitled files
  name: string;
  content: string;
  isDir: boolean;
  isDirty: boolean;    // has unsaved changes
  isUntitled: boolean; // never been saved to disk
}

let tabs: Tab[] = [];
let activeTabId: string | null = null;
let editorView: EditorView | null = null;
let untitledCounter = 1;

// ── Public API ────────────────────────────────────────────────────────────────

export function initExplorer() {
  document.querySelectorAll('#explorer-open-folder-btn, #home-open-folder-btn')
    .forEach(btn => btn.addEventListener('click', handleOpenFolder));

  document.getElementById('home-new-file-btn')
    ?.addEventListener('click', newFileFromMenu);

  document.getElementById('recent-clear-all')
    ?.addEventListener('click', clearRecentFolders);

  // Listen for file open events dispatched from search panel
  window.addEventListener('frost:open-file', async (e: Event) => {
    const { path, name } = (e as CustomEvent).detail;
    const fakeRow = document.createElement('div');
    await openFile(fakeRow, path, name);
  });

  // Global click to close context menu
  document.addEventListener('click', () => {
    const ctx = document.getElementById('frost-context-menu');
    if (ctx) ctx.style.display = 'none';
  });

  // Auto-refresh on window focus
  window.addEventListener('focus', () => {
    if (rootPath) {
      renderRoot(rootPath);
    }
  });

  // Render persisted history on load
  renderRecentFolders();

  initCodeMirror();
  initAIPanel();
}

/** Called from main.ts → File menu → Open Folder */
export async function openFolderFromMenu() {
  await handleOpenFolder();
}

/** Opens a folder in the background (no tab change) */
export async function openFolderInBackground(path: string) {
  rootPath = path;
  const folderName = path.replace(/\\/g, '/').split('/').pop()!;

  // Save to recent history
  addRecentFolder(path);

  // Expose root path globally so search.ts can use it
  (window as any).__frostRootPath = path;

  // Update terminal working directory
  setTerminalCwd(path);

  switchToExplorerPanel();
  await renderRoot(path);
  showToast(`Folder "${folderName}" opened in background`, 'success');
}

/** Called from main.ts → File menu → Open File */
export async function openFileFromMenu() {
  const invoke = getInvoke();
  if (!invoke) {
    showToast('Tauri not available — are you running in the desktop app?', 'error');
    return;
  }

  try {
    const path = await invoke('open_file_dialog') as string | null;
    if (!path) return;

    const name = path.replace(/\\/g, '/').split('/').pop()!;

    // Make a fake "row" element (no tree row for menu-opened files)
    const fakeRow = document.createElement('div');
    await openFile(fakeRow, path, name);
    switchToEditorView();
  } catch (e) {
    console.error('[Explorer] open file error:', e);
    showToast(`Error opening file: ${e}`, 'error');
  }
}

/** Called from main.ts → File menu → New File */
export function newFileFromMenu() {
  switchToEditorView();

  const name = `Untitled-${untitledCounter++}`;
  const tab: Tab = {
    id: `tab-${Date.now()}`,
    path: '',
    name,
    content: '',
    isDir: false,
    isDirty: true,
    isUntitled: true,
  };
  tabs.push(tab);
  renderTabs();
  activateTab(tab.id);
  updateSaveButtonState();
}

/** Ctrl+S / File → Save */
export async function saveActiveFile() {
  if (!activeTabId) return;
  const tab = tabs.find(t => t.id === activeTabId);
  if (!tab) return;

  const invoke = getInvoke();
  if (!invoke) { showToast('Tauri not available', 'error'); return; }

  // Untitled — open native save dialog so user can pick where to save
  if (tab.isUntitled) {
    try {
      const savePath = await invoke('save_file_dialog', { defaultName: tab.name }) as string | null;
      if (!savePath) return; // user cancelled

      const content = editorView ? editorView.state.doc.toString() : tab.content;
      await invoke('write_file_content', { path: savePath, content });

      // Promote to a real saved file
      tab.path = savePath;
      tab.name = savePath.replace(/\\/g, '/').split('/').pop()!;
      tab.content = content;
      tab.isDirty = false;
      tab.isUntitled = false;

      renderTabs();
      updateBreadcrumb(savePath);
      updateAIContext(tab.name);
      updateSaveButtonState();
      showToast(`Saved as ${tab.name}`, 'success');
    } catch (e) {
      showToast(`Save failed: ${e}`, 'error');
    }
    return;
  }

  const content = editorView ? editorView.state.doc.toString() : tab.content;

  try {
    await invoke('write_file_content', { path: tab.path, content });
    tab.content = content;
    tab.isDirty = false;
    renderTabs();
    updateSaveButtonState();
    showToast(`Saved ${tab.name}`, 'success');
  } catch (e) {
    showToast(`Save failed: ${e}`, 'error');
  }
}

// ── Recent folders history (persisted in localStorage) ───────────────────────

const RECENT_KEY = 'frostdev_recent_folders';
const RECENT_MAX = 10;

function getRecentFolders(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
  } catch { return []; }
}

function addRecentFolder(path: string) {
  let list = getRecentFolders().filter(p => p !== path); // remove duplicate
  list.unshift(path);                                     // put latest first
  if (list.length > RECENT_MAX) list = list.slice(0, RECENT_MAX);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  renderRecentFolders();
}

function removeRecentFolder(path: string) {
  const list = getRecentFolders().filter(p => p !== path);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  renderRecentFolders();
}

function clearRecentFolders() {
  localStorage.removeItem(RECENT_KEY);
  renderRecentFolders();
}

function renderRecentFolders() {
  const list = getRecentFolders();
  const container = document.getElementById('recent-folders-list');
  const emptyState = document.getElementById('recent-empty-state');
  const clearAllBtn = document.getElementById('recent-clear-all') as HTMLElement | null;
  if (!container) return;

  // Remove all items except the empty-state element
  Array.from(container.children).forEach(child => {
    if (child.id !== 'recent-empty-state') child.remove();
  });

  if (list.length === 0) {
    if (emptyState) emptyState.style.display = 'flex';
    if (clearAllBtn) clearAllBtn.style.display = 'none';
    return;
  }

  if (emptyState) emptyState.style.display = 'none';
  if (clearAllBtn) clearAllBtn.style.display = 'inline-flex';

  list.forEach(folderPath => {
    const normalized = folderPath.replace(/\\/g, '/');
    const parts = normalized.split('/').filter(Boolean);
    const rootName = parts[parts.length - 1] || folderPath;
    const parentPath = parts.length > 1 ? parts.slice(0, -1).join('/') : '';

    const item = document.createElement('div');
    item.className = 'ed-recent-item';

    // Inline folder SVG — properly proportioned, centered
    const folderIconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="#cad3f5" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg" style="transform:translateY(-2px)"><path d="M3 7a2 2 0 0 1 2-2h3.586a1 1 0 0 1 .707.293l1.414 1.414A1 1 0 0 0 11.414 7H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;

    item.innerHTML = `
      <span class="ed-recent-icon">${folderIconSvg}</span>
      <span class="ed-recent-info">
        <span class="ed-recent-name">${escapeHtml(rootName)}</span>
        ${parentPath ? `<span class="ed-recent-path">${escapeHtml(parentPath)}</span>` : ''}
      </span>
      <button class="ed-recent-remove" title="Remove" data-path="${folderPath}">
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>`;

    item.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.ed-recent-remove')) return;
      openRecentFolder(folderPath);
    });

    item.querySelector('.ed-recent-remove')!.addEventListener('click', (e) => {
      e.stopPropagation();
      removeRecentFolder(folderPath);
    });

    container.appendChild(item);
  });
}

async function openRecentFolder(path: string) {
  const invoke = getInvoke();
  if (!invoke) { showToast('Tauri not available', 'error'); return; }

  try {
    // Verify folder still exists
    const entries = await invoke('read_dir_shallow', { path }) as any[];
    void entries; // just checking it doesn't throw
  } catch {
    showToast(`Folder not found: ${path}`, 'error');
    removeRecentFolder(path);
    return;
  }

  rootPath = path;
  const folderName = path.replace(/\\/g, '/').split('/').pop()!;
  addRecentFolder(path); // re-add to bump to top
  (window as any).__frostRootPath = path;
  setTerminalCwd(path);
  switchToEditorView();
  showToast(`Opened "${folderName}"`, 'success');
  switchToExplorerPanel();
  await renderRoot(path);
}



async function handleOpenFolder() {
  const invoke = getInvoke();
  if (!invoke) {
    showToast('Tauri not available — are you running in the desktop app?', 'error');
    return;
  }

  try {
    const path = await invoke('open_folder_dialog') as string | null;
    if (!path) return;

    rootPath = path;
    const folderName = path.replace(/\\/g, '/').split('/').pop()!;

    // Save to recent history
    addRecentFolder(path);

    // Expose root path globally so search.ts can use it
    (window as any).__frostRootPath = path;

    // Update terminal working directory
    setTerminalCwd(path);

    // Always redirect to Editor view and show toast
    switchToEditorView();
    showToast(`Folder "${folderName}" opened in Editor`, 'success');

    switchToExplorerPanel();
    await renderRoot(path);
  } catch (e) {
    console.error('[Explorer] open folder error:', e);
    showToast(`Error opening folder: ${e}`, 'error');
  }
}

// ── Switch to editor view (works from agent or any view) ──────────────────────

function switchToEditorView() {
  const agentView = document.getElementById('agent-view');
  const editorView = document.getElementById('editor-view');
  const browserView = document.getElementById('browser-view');
  const modeBtns = document.querySelectorAll('.mode-btn');

  if (agentView) agentView.style.display = 'none';
  if (browserView) browserView.style.display = 'none';
  if (editorView) editorView.style.display = 'flex';

  modeBtns.forEach(btn => {
    btn.classList.toggle('active', btn.textContent?.trim() === 'Editor');
  });
}

// ── Toast notification ────────────────────────────────────────────────────────

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function showToast(message: string, type: 'success' | 'error' | 'info' = 'info') {
  const toast = document.getElementById('app-toast');
  if (!toast) return;

  if (toastTimer) clearTimeout(toastTimer);

  toast.textContent = message;
  toast.className = `app-toast app-toast--${type} app-toast--visible`;
  toast.style.display = 'flex';

  toastTimer = setTimeout(() => {
    toast.classList.remove('app-toast--visible');
    setTimeout(() => { toast.style.display = 'none'; }, 300);
  }, 3500);
}

function switchToExplorerPanel() {
  console.log('[Explorer] switchToExplorerPanel called');
  
  document.querySelectorAll('#editor-view .activity-top .activity-icon').forEach(i => {
    (i as HTMLElement).classList.toggle('active', (i as HTMLElement).dataset.panel === 'explorer');
  });
  document.querySelectorAll('.ed-sidebar-panel').forEach(p => {
    (p as HTMLElement).style.display = p.id === 'panel-explorer' ? 'contents' : 'none';
  });
  
  const sidebarPanel = document.querySelector('.editor-sidebar-panel');
  const editorContainer = document.querySelector('#editor-view .editor-container') as HTMLElement;
  
  if (sidebarPanel) {
    sidebarPanel.classList.remove('collapsed');
  }
  
  // Restore grid column width
  if (editorContainer) {
    editorContainer.style.gridTemplateColumns = '52px 252px 1fr 260px';
  }
  
  console.log('[Explorer] Explorer panel should now be visible');
}

// ── Render root ───────────────────────────────────────────────────────────────

async function renderRoot(path: string) {
  const workspace = document.querySelector('#panel-explorer .ed-workspace');
  if (!workspace) return;

  const headSpan = workspace.querySelector('.explorer-folder-name');
  if (headSpan) {
    headSpan.textContent = path.replace(/\\/g, '/').split('/').pop()!.toUpperCase();
  }

  const actionsContainer = document.getElementById('explorer-actions');
  if (actionsContainer) {
    actionsContainer.style.display = 'flex';
  }

  workspace.querySelector('.ed-empty')?.remove();
  let tree = workspace.querySelector('.ed-file-tree') as HTMLElement;
  if (!tree) {
    tree = document.createElement('div');
    tree.className = 'ed-file-tree';
    workspace.appendChild(tree);
  }
  tree.innerHTML = '<div class="ed-tree-loading">Loading…</div>';

  const entries = await readDir(path);
  tree.innerHTML = '';
  appendEntries(entries, tree, 0);
}

// ── Read dir via Rust ─────────────────────────────────────────────────────────

async function readDir(path: string) {
  const invoke = getInvoke();
  try {
    return await invoke!('read_dir_shallow', { path }) as any[];
  } catch (e) {
    console.error('[Explorer] read_dir_shallow error:', e);
    return [];
  }
}

// ── Append entries into a container ──────────────────────────────────────────

function appendEntries(entries: any[], container: HTMLElement, depth: number) {
  for (const entry of entries) {
    const row = makeRow(entry, depth);
    container.appendChild(row);

    if (entry.is_dir) {
      const childWrap = document.createElement('div');
      childWrap.className = 'ed-tree-children';
      childWrap.style.display = 'none';
      container.appendChild(childWrap);

      row.addEventListener('click', e => {
        e.stopPropagation();
        toggleDir(row, childWrap, entry.path, depth + 1);
      });
    } else {
      row.addEventListener('click', e => {
        e.stopPropagation();
        openFile(row, entry.path, entry.name);
      });
    }
  }
}

// ── Build a single row element ────────────────────────────────────────────────

function makeRow(entry: any, depth: number) {
  const row = document.createElement('div');
  row.className = `ed-tree-row ${entry.is_dir ? 'ed-tree-dir' : 'ed-tree-file'}`;
  row.style.paddingLeft = `${6 + depth * 14}px`;
  row.dataset.path = entry.path;
  row.dataset.open = 'false';

  const arrow = document.createElement('span');
  arrow.className = 'ed-tree-arrow';
  if (entry.is_dir) arrow.innerHTML = chevronRight();

  const iconEl = document.createElement('span');
  iconEl.className = 'ed-tree-icon';
  iconEl.innerHTML = getEntryIcon(entry.name, entry.is_dir, false);

  const label = document.createElement('span');
  label.className = 'ed-tree-label';
  label.textContent = entry.name;

  row.appendChild(arrow);
  row.appendChild(iconEl);
  row.appendChild(label);

  const actions = document.createElement('div');
  actions.className = 'ed-tree-row-actions';

  const newFileBtn = document.createElement('button');
  newFileBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><line x1="9" y1="15" x2="15" y2="15"></line></svg>`;
  newFileBtn.title = 'New File';
  newFileBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelectorAll('.ed-tree-row.selected').forEach(r => r.classList.remove('selected'));
    row.classList.add('selected');
    triggerInlineCreate(false);
  });

  const newFolderBtn = document.createElement('button');
  newFolderBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path><line x1="12" y1="11" x2="12" y2="17"></line><line x1="9" y1="14" x2="15" y2="14"></line></svg>`;
  newFolderBtn.title = 'New Folder';
  newFolderBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelectorAll('.ed-tree-row.selected').forEach(r => r.classList.remove('selected'));
    row.classList.add('selected');
    triggerInlineCreate(true);
  });

  const editBtn = document.createElement('button');
  editBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>`;
  editBtn.title = 'Rename';
  editBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    triggerInlineRename(row, entry.path, entry.name);
  });

  const delBtn = document.createElement('button');
  delBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`;
  delBtn.title = 'Delete';
  delBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const invoke = getInvoke();
    if (!invoke) return;
    try {
      await invoke('move_to_trash', { path: entry.path });
      if (rootPath) await renderRoot(rootPath);
    } catch (err) {
      showToast(`Error deleting: ${err}`, 'error');
    }
  });

  if (entry.is_dir) {
    actions.appendChild(newFileBtn);
    actions.appendChild(newFolderBtn);
  }
  actions.appendChild(editBtn);
  actions.appendChild(delBtn);

  row.appendChild(actions);

  // Context Menu Logic
  row.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    showContextMenu(e.clientX, e.clientY, entry.path);
  });

  return row;
}

// ── Inline Creation ─────────────────────────────────────────────────────────────

async function triggerInlineCreate(isDir: boolean) {
  if (!rootPath) return;
  const invoke = getInvoke();
  if (!invoke) return;

  let targetPath = rootPath;
  let container = document.querySelector('.ed-file-tree') as HTMLElement;
  let depth = 0;

  const selected = document.querySelector('.ed-tree-row.selected') as HTMLElement;
  if (selected) {
    const isSelectedDir = selected.classList.contains('ed-tree-dir');
    if (isSelectedDir) {
      targetPath = selected.dataset.path!;
      
      const childWrap = selected.nextElementSibling as HTMLElement;
      if (childWrap && childWrap.classList.contains('ed-tree-children')) {
        depth = (parseInt(selected.style.paddingLeft || '6') - 6) / 14 + 1;
        if (selected.dataset.open !== 'true') {
          await toggleDir(selected, childWrap, targetPath, depth);
        }
        container = childWrap;
      }
    } else {
      const normalizedPath = selected.dataset.path!.replace(/\\/g, '/');
      const parts = normalizedPath.split('/');
      parts.pop();
      targetPath = parts.join('/');
      
      container = selected.parentElement as HTMLElement;
      depth = (parseInt(selected.style.paddingLeft || '6') - 6) / 14;
    }
  }

  const row = document.createElement('div');
  row.className = `ed-tree-row ${isDir ? 'ed-tree-dir' : 'ed-tree-file'}`;
  row.style.paddingLeft = `${6 + depth * 14}px`;
  
  const iconEl = document.createElement('span');
  iconEl.className = 'ed-tree-icon';
  iconEl.innerHTML = getEntryIcon('', isDir, false);
  // Add a slight margin since there's no chevron
  iconEl.style.marginLeft = '16px'; 

  const inputEl = document.createElement('input');
  inputEl.type = 'text';
  inputEl.className = 'ed-inline-input';
  inputEl.style.cssText = 'background: transparent; border: 1px solid rgba(139,92,246,0.8); color: #e8ecf4; font-family: monospace; font-size: 13px; outline: none; border-radius: 3px; padding: 1px 4px; width: 140px; margin-left: 6px; box-shadow: 0 0 5px rgba(139,92,246,0.3);';
  
  row.appendChild(iconEl);
  row.appendChild(inputEl);
  
  if (container.firstChild) {
    container.insertBefore(row, container.firstChild);
  } else {
    container.appendChild(row);
  }
  
  inputEl.focus();

  let isSubmitting = false;

  const commit = async () => {
    if (isSubmitting) return;
    const name = inputEl.value.trim();
    if (!name) {
      row.remove();
      return;
    }
    isSubmitting = true;
    try {
      if (isDir) {
        await invoke('create_folder', { path: `${targetPath}/${name}` });
      } else {
        await invoke('write_file_content', { path: `${targetPath}/${name}`, content: '' });
      }
      await renderRoot(rootPath!);
    } catch (err) {
      showToast(`Error creating: ${err}`, 'error');
      row.remove();
    }
  };

  inputEl.addEventListener('blur', commit);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      isSubmitting = true;
      row.remove();
    }
  });
}

async function triggerInlineRename(row: HTMLElement, currentPath: string, currentName: string) {
  const invoke = getInvoke();
  if (!invoke) return;

  const label = row.querySelector('.ed-tree-label') as HTMLElement;
  if (!label) return;

  label.style.display = 'none';

  const inputEl = document.createElement('input');
  inputEl.type = 'text';
  inputEl.value = currentName;
  inputEl.className = 'ed-inline-input';
  inputEl.style.cssText = 'background: transparent; border: 1px solid rgba(139,92,246,0.8); color: #e8ecf4; font-family: monospace; font-size: 13px; outline: none; border-radius: 3px; padding: 1px 4px; width: 140px; margin-left: 6px; box-shadow: 0 0 5px rgba(139,92,246,0.3);';
  
  row.insertBefore(inputEl, row.querySelector('.ed-tree-row-actions'));
  
  // Select text without extension
  inputEl.focus();
  const extIdx = currentName.lastIndexOf('.');
  if (extIdx > 0 && !row.classList.contains('ed-tree-dir')) {
    inputEl.setSelectionRange(0, extIdx);
  } else {
    inputEl.select();
  }

  let isSubmitting = false;

  const commit = async () => {
    if (isSubmitting) return;
    const newName = inputEl.value.trim();
    if (!newName || newName === currentName) {
      inputEl.remove();
      label.style.display = 'block';
      return;
    }
    isSubmitting = true;
    try {
      const parentDir = currentPath.substring(0, currentPath.lastIndexOf('/') + 1) || currentPath.substring(0, currentPath.lastIndexOf('\\') + 1);
      await invoke('rename_path', { old_path: currentPath, new_path: parentDir + newName });
      if (rootPath) await renderRoot(rootPath);
    } catch (err) {
      showToast(`Error renaming: ${err}`, 'error');
      inputEl.remove();
      label.style.display = 'block';
    }
  };

  inputEl.addEventListener('blur', commit);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      isSubmitting = true;
      inputEl.remove();
      label.style.display = 'block';
    }
  });
}

function showContextMenu(x: number, y: number, targetPath: string) {
  const ctx = document.getElementById('frost-context-menu');
  if (!ctx) return;

  // Position it
  ctx.style.display = 'block';
  ctx.style.left = `${x}px`;
  ctx.style.top = `${y}px`;

  // Bind actions
  const invoke = getInvoke();
  
  const copyPathBtn = document.getElementById('ctx-copy-path');
  if (copyPathBtn) {
    copyPathBtn.onclick = () => {
      navigator.clipboard.writeText(targetPath);
      showToast('Path copied to clipboard', 'success');
      ctx.style.display = 'none';
    };
  }

  const copyRelBtn = document.getElementById('ctx-copy-rel-path');
  if (copyRelBtn) {
    copyRelBtn.onclick = () => {
      if (rootPath && targetPath.startsWith(rootPath)) {
        let rel = targetPath.slice(rootPath.length);
        if (rel.startsWith('/') || rel.startsWith('\\')) rel = rel.slice(1);
        navigator.clipboard.writeText(rel);
        showToast('Relative path copied', 'success');
      } else {
        navigator.clipboard.writeText(targetPath);
      }
      ctx.style.display = 'none';
    };
  }

  const delBtn = document.getElementById('ctx-delete');
  if (delBtn) {
    delBtn.onclick = async () => {
      ctx.style.display = 'none';
      if (!invoke) return;
      try {
        await invoke('move_to_trash', { path: targetPath });
        if (rootPath) await renderRoot(rootPath);
        showToast('Moved to recycle bin', 'success');
      } catch (err) {
        showToast(`Error deleting: ${err}`, 'error');
      }
    };
  }
}

// ── Toggle folder open/close ──────────────────────────────────────────────────

async function toggleDir(row: HTMLElement, childWrap: HTMLElement, path: string, childDepth: number) {
  const isOpen = row.dataset.open === 'true';
  const name = (row.querySelector('.ed-tree-label') as HTMLElement).textContent!;
  const arrow = row.querySelector('.ed-tree-arrow') as HTMLElement;
  const iconEl = row.querySelector('.ed-tree-icon') as HTMLElement;

  if (isOpen) {
    row.dataset.open = 'false';
    row.classList.remove('ed-tree-dir--open');
    arrow.innerHTML = chevronRight();
    iconEl.innerHTML = getEntryIcon(name, true, false);
    childWrap.style.display = 'none';
  } else {
    row.dataset.open = 'true';
    row.classList.add('ed-tree-dir--open');
    arrow.innerHTML = chevronDown();
    iconEl.innerHTML = getEntryIcon(name, true, true);
    childWrap.style.display = 'block';

    if (!childWrap.dataset.loaded) {
      childWrap.dataset.loaded = 'true';
      childWrap.innerHTML = `<div class="ed-tree-loading" style="padding-left:${6 + childDepth * 14}px">Loading…</div>`;
      const entries = await readDir(path);
      childWrap.innerHTML = '';
      appendEntries(entries, childWrap, childDepth);
    }
  }
}

// ── File open / tab management ────────────────────────────────────────────────

async function openFile(row: HTMLElement, path: string, name: string) {
  // Mark selected in tree
  document.querySelectorAll('.ed-tree-row.selected').forEach(r => r.classList.remove('selected'));
  row.classList.add('selected');

  // If tab already open, just activate it
  const existing = tabs.find(t => t.path === path);
  if (existing) {
    activateTab(existing.id);
    return;
  }

  // Read file content
  let content = '';
  try {
    const invoke = getInvoke();
    if (invoke) {
      content = await invoke('read_file_content', { path }) as string;
    }
  } catch (e) {
    content = `// Could not read file: ${e}`;
  }

  // Create tab
  const tab: Tab = {
    id: `tab-${Date.now()}`,
    path,
    name,
    content,
    isDir: false,
    isDirty: false,
    isUntitled: false,
  };
  tabs.push(tab);

  renderTabs();
  activateTab(tab.id);

  // Update AI context pill
  updateAIContext(name);
}

export function reloadOpenTab(path: string, newContent: string) {
  // Normalize slashes for comparison
  const normPath = path.replace(/\\/g, '/');
  const tab = tabs.find(t => t.path && t.path.replace(/\\/g, '/') === normPath);
  
  if (tab) {
    tab.content = newContent;
    tab.isDirty = false;
    if (tab.id === activeTabId) {
      loadIntoEditor(tab.content, tab.name, tab.path);
    }
    renderTabs();
  }
}

function activateTab(id: string) {
  activeTabId = id;
  const tab = tabs.find(t => t.id === id);
  if (!tab) return;

  renderTabs();
  updateBreadcrumb(tab.path || tab.name);
  loadIntoEditor(tab.content, tab.name, tab.path);
  hideWelcome();
  updateAIContext(tab.name);
  updateSaveButtonState();
}

function closeTab(id: string, e: MouseEvent) {
  e.stopPropagation();
  const idx = tabs.findIndex(t => t.id === id);
  if (idx === -1) return;

  tabs.splice(idx, 1);

  if (tabs.length === 0) {
    activeTabId = null;
    renderTabs();
    clearEditor();
    showWelcome();
    clearAIContext();
    return;
  }

  // Activate neighbor
  const nextIdx = Math.min(idx, tabs.length - 1);
  renderTabs();
  activateTab(tabs[nextIdx].id);
}

// ── Tab rendering ─────────────────────────────────────────────────────────────

function renderTabs() {
  const tabBar = document.getElementById('editor-tabs');
  if (!tabBar) return;

  tabBar.innerHTML = '';
  for (const tab of tabs) {
    const el = document.createElement('div');
    el.className = `editor-tab${tab.id === activeTabId ? ' active' : ''}${tab.isDirty ? ' dirty' : ''}`;
    el.dataset.tabId = tab.id;

    const icon = document.createElement('span');
    icon.className = 'tab-file-icon';
    icon.innerHTML = getEntryIcon(tab.name, false);

    const label = document.createElement('span');
    label.className = 'tab-label';
    label.textContent = tab.name;

    // Dirty indicator dot (replaces close btn when unsaved)
    const dirtyDot = document.createElement('span');
    dirtyDot.className = 'tab-dirty-dot';
    dirtyDot.title = 'Unsaved changes';

    const close = document.createElement('span');
    close.className = 'tab-close';
    close.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
    close.addEventListener('click', (e) => closeTab(tab.id, e as MouseEvent));

    el.appendChild(icon);
    el.appendChild(label);
    if (tab.isDirty) el.appendChild(dirtyDot);
    el.appendChild(close);
    el.addEventListener('click', () => activateTab(tab.id));

    tabBar.appendChild(el);
  }
}

function updateSaveButtonState() {
  const tab = activeTabId ? tabs.find(t => t.id === activeTabId) : null;
  const saveBtn = document.getElementById('menu-save');
  if (!saveBtn) return;

  if (!tab || !tab.isDirty) {
    saveBtn.classList.add('disabled');
    saveBtn.setAttribute('aria-disabled', 'true');
  } else {
    saveBtn.classList.remove('disabled');
    saveBtn.removeAttribute('aria-disabled');
  }
}

// ── Breadcrumb ────────────────────────────────────────────────────────────────

function updateBreadcrumb(path: string) {
  const bc = document.getElementById('editor-breadcrumb');
  if (!bc) return;

  const normalized = path.replace(/\\/g, '/');
  const parts = normalized.split('/');

  // Remove only breadcrumb parts/separators — keep the bg-toggle button
  Array.from(bc.children).forEach(child => {
    if (!(child as HTMLElement).id?.includes('editor-bg-toggle') &&
        !(child as HTMLElement).classList.contains('editor-bg-toggle')) {
      child.remove();
    }
  });

  // Insert breadcrumb parts before the button
  const toggle = document.getElementById('editor-bg-toggle');
  parts.forEach((part, i) => {
    const span = document.createElement('span');
    span.textContent = part;
    span.className = i === parts.length - 1 ? 'bc-part bc-part--active' : 'bc-part';
    bc.insertBefore(span, toggle);

    if (i < parts.length - 1) {
      const sep = document.createElement('span');
      sep.className = 'bc-sep';
      sep.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>`;
      bc.insertBefore(sep, toggle);
    }
  });
}

// ── Welcome screen ────────────────────────────────────────────────────────────

function showWelcome() {
  const w = document.getElementById('editor-welcome');
  if (w) w.style.display = 'flex';

  const bc = document.getElementById('editor-breadcrumb');
  if (!bc) return;

  // Remove only breadcrumb content, preserve the toggle button
  const toggle = document.getElementById('editor-bg-toggle');
  Array.from(bc.children).forEach(child => {
    if (child !== toggle) child.remove();
  });

  const empty = document.createElement('span');
  empty.className = 'breadcrumb-empty';
  empty.textContent = 'No file open';
  bc.insertBefore(empty, toggle);
}

function hideWelcome() {
  const w = document.getElementById('editor-welcome');
  if (w) w.style.display = 'none';
}

// ── CodeMirror 6 ──────────────────────────────────────────────────────────────

function getLanguageExtension(filename: string) {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, any> = {
    js: javascript(), mjs: javascript(), cjs: javascript(),
    ts: javascript({ typescript: true }), tsx: javascript({ jsx: true, typescript: true }),
    jsx: javascript({ jsx: true }),
    py: python(),
    rs: rust(),
    html: html(), htm: html(),
    css: css(), scss: css(), sass: css(),
    json: json(), jsonc: json(),
    java: java(),
    cpp: cpp(), cc: cpp(), cxx: cpp(), c: cpp(), h: cpp(), hpp: cpp(),
    go: go(),
    md: markdown(), mdx: markdown(),
    xml: xml(), svg: xml(),
    yaml: yaml(), yml: yaml(),
    sql: sql(),
  };
  return map[ext] ?? [];
}

// ── Auto-save debounce ────────────────────────────────────────────────────────
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function autoSave(content: string, path: string) {
  // Mark the active tab dirty immediately on any change
  const tab = tabs.find(t => t.path === path || (path === '' && t.id === activeTabId));
  if (tab) {
    tab.isDirty = true;
    tab.content = content;
    renderTabs();
    updateSaveButtonState();
  }

  // Don't auto-write to disk for untitled files
  if (!path) return;

  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const invoke = getInvoke();
    if (!invoke) return;
    try {
      await invoke('write_file_content', { path, content });
      // Mark clean after successful write
      const savedTab = tabs.find(t => t.path === path);
      if (savedTab) {
        savedTab.isDirty = false;
        savedTab.content = content;
        renderTabs();
        updateSaveButtonState();
      }
    } catch (e) {
      console.error('[Explorer] auto-save failed:', e);
    }
  }, 800);
}

function makeAutoSaveListener(path: string) {
  return EditorView.updateListener.of((update: ViewUpdate) => {
    if (update.docChanged) {
      autoSave(update.state.doc.toString(), path);
    }
  });
}

function initCodeMirror() {
  const container = document.getElementById('codemirror-container');
  if (!container) return;

  const startState = EditorState.create({
    doc: '',
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      foldGutter(),
      history(),
      bracketMatching(),
      syntaxHighlighting(getCurrentHighlight()),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      getCurrentEditorTheme(),
      EditorView.editable.of(true),
    ],
  });

  editorView = new EditorView({
    state: startState,
    parent: container,
  });
}

function loadIntoEditor(content: string, filename: string, filePath: string) {
  if (!editorView) return;

  const langExt = getLanguageExtension(filename);

  const newState = EditorState.create({
    doc: content,
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      foldGutter(),
      history(),
      bracketMatching(),
      syntaxHighlighting(getCurrentHighlight()),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      langExt,
      getCurrentEditorTheme(),
      makeAutoSaveListener(filePath),
      EditorView.editable.of(true),
    ],
  });

  editorView.setState(newState);
}

function clearEditor() {
  if (!editorView) return;
  const clearState = EditorState.create({ doc: '' });
  editorView.setState(clearState);
}

// ── AI Panel ──────────────────────────────────────────────────────────────────

let aiContextFile: string | null = null;

function initAIPanel() {
  const textarea = document.getElementById('ai-panel-textarea') as HTMLTextAreaElement;
  const sendBtn = document.getElementById('ai-send-btn');
  const clearBtn = document.getElementById('ai-panel-clear');
  const toggleBtn = document.getElementById('ai-panel-toggle');
  const ctxRemove = document.getElementById('ai-ctx-remove');

  // Auto-grow textarea
  if (textarea) {
    textarea.addEventListener('input', () => {
      textarea.style.height = 'auto';
      textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
    });
    textarea.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendAIMessage();
      }
    });
  }

  sendBtn?.addEventListener('click', sendAIMessage);

  clearBtn?.addEventListener('click', () => {
    const msgs = document.getElementById('ai-panel-messages');
    if (msgs) {
      msgs.innerHTML = '';
      appendAIMessage('assistant', 'Chat cleared. Ask me anything about your code!');
    }
  });

  toggleBtn?.addEventListener('click', () => {
    const panel = document.getElementById('editor-ai-panel');
    const container = document.querySelector('#editor-view .editor-container') as HTMLElement;
    const isCollapsed = panel?.classList.toggle('collapsed');
    // Update grid column
    if (container) {
      container.style.gridTemplateColumns = isCollapsed
        ? '52px 252px 1fr 0px'
        : '52px 252px 1fr 260px';
    }
    // Flip arrow direction
    const svg = toggleBtn.querySelector('svg');
    if (svg) {
      svg.innerHTML = isCollapsed
        ? '<polyline points="9 18 15 12 9 6"/>'
        : '<polyline points="15 18 9 12 15 6"/>';
    }
  });

  ctxRemove?.addEventListener('click', clearAIContext);
}

function updateAIContext(filename: string) {
  aiContextFile = filename;
  const pill = document.getElementById('ai-context-pill');
  const nameEl = document.getElementById('ai-context-filename');
  if (pill) pill.style.display = 'flex';
  if (nameEl) nameEl.textContent = filename;
}

function clearAIContext() {
  aiContextFile = null;
  const pill = document.getElementById('ai-context-pill');
  if (pill) pill.style.display = 'none';
}

function sendAIMessage() {
  const textarea = document.getElementById('ai-panel-textarea') as HTMLTextAreaElement;
  if (!textarea) return;

  const text = textarea.value.trim();
  if (!text) return;

  appendAIMessage('user', text);
  textarea.value = '';
  textarea.style.height = 'auto';

  // Placeholder response (real AI integration goes here)
  setTimeout(() => {
    const ctx = aiContextFile ? ` (context: ${aiContextFile})` : '';
    appendAIMessage('assistant', `I see your message${ctx}. AI integration coming soon — wire up your preferred model here!`);
  }, 600);
}

function appendAIMessage(role: 'user' | 'assistant', text: string) {
  const msgs = document.getElementById('ai-panel-messages');
  if (!msgs) return;

  const msg = document.createElement('div');
  msg.className = `ai-msg ai-msg--${role}`;

  if (role === 'assistant') {
    msg.innerHTML = `
      <div class="ai-msg-avatar">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>
      </div>
      <div class="ai-msg-body">
        <span class="ai-msg-name">Frost</span>
        <p class="ai-msg-text">${escapeHtml(text)}</p>
      </div>`;
  } else {
    msg.innerHTML = `
      <div class="ai-msg-body ai-msg-body--user">
        <p class="ai-msg-text">${escapeHtml(text)}</p>
      </div>`;
  }

  msgs.appendChild(msg);
  msgs.scrollTop = msgs.scrollHeight;
}

function escapeHtml(str: string) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── SVG helpers ───────────────────────────────────────────────────────────────

function chevronRight() {
  return `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;
}

function chevronDown() {
  return `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
}
