/**
 * File search panel — debounced filename search via fs_search Rust command.
 * Matches Terax's ExplorerSearch behaviour: min 2 chars, 300ms debounce,
 * ↑↓ keyboard navigation, Enter to open.
 */

import { getEntryIcon } from './file-icons';

const getInvoke = () => (window as any).__TAURI__?.core?.invoke as
  ((...args: any[]) => Promise<any>) | undefined;

interface SearchHit {
  name: string;
  path: string;
  rel: string;
  is_dir: boolean;
}

const MIN_LEN = 2;
const DEBOUNCE_MS = 300;

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let currentResults: SearchHit[] = [];
let selectedIndex = 0;
let openFileCallback: ((path: string, name: string) => void) | null = null;

// Set by explorer.ts after init so we can open files from results
export function setSearchOpenCallback(cb: (path: string, name: string) => void) {
  openFileCallback = cb;
}

export function initSearch() {
  const input = document.getElementById('search-input') as HTMLInputElement | null;
  const clearBtn = document.getElementById('search-clear') as HTMLElement | null;
  if (!input) return;

  input.addEventListener('input', () => {
    const q = input.value;
    if (clearBtn) clearBtn.style.display = q ? 'flex' : 'none';

    if (debounceTimer) clearTimeout(debounceTimer);

    if (q.trim().length < MIN_LEN) {
      currentResults = [];
      selectedIndex = 0;
      showHint(q.trim().length > 0 ? 'Type at least 2 characters…' : 'Type to search files');
      return;
    }

    showSearching();

    debounceTimer = setTimeout(() => runSearch(q.trim()), DEBOUNCE_MS);
  });

  input.addEventListener('keydown', (e: KeyboardEvent) => {
    if (currentResults.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIndex = (selectedIndex + 1) % currentResults.length;
      renderResults(currentResults);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIndex = (selectedIndex - 1 + currentResults.length) % currentResults.length;
      renderResults(currentResults);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const hit = currentResults[selectedIndex];
      if (hit && !hit.is_dir) openHit(hit);
    } else if (e.key === 'Escape') {
      input.value = '';
      if (clearBtn) clearBtn.style.display = 'none';
      currentResults = [];
      selectedIndex = 0;
      showHint('Type to search files');
    }
  });

  clearBtn?.addEventListener('click', () => {
    input.value = '';
    clearBtn.style.display = 'none';
    currentResults = [];
    selectedIndex = 0;
    showHint('Type to search files');
    input.focus();
  });
}

async function runSearch(query: string) {
  const invoke = getInvoke();

  // Get current root from the explorer (stored on window for simplicity)
  const root: string = (window as any).__frostRootPath || '';
  if (!root) {
    showHint('Open a folder first');
    return;
  }

  if (!invoke) {
    showHint('Tauri not available');
    return;
  }

  try {
    const res: { hits: SearchHit[]; truncated: boolean } =
      await invoke('fs_search', { root, query, limit: 150 });

    currentResults = res.hits;
    selectedIndex = 0;

    if (res.hits.length === 0) {
      showEmpty(query);
    } else {
      renderResults(res.hits, res.truncated);
    }
  } catch (e) {
    console.error('[Search] fs_search failed:', e);
    showHint('Search error — check console');
  }
}

function renderResults(hits: SearchHit[], truncated = false) {
  const container = document.getElementById('search-results');
  if (!container) return;

  container.innerHTML = '';

  hits.forEach((hit, i) => {
    const row = document.createElement('button');
    row.className = `ed-search-row${i === selectedIndex ? ' selected' : ''}`;
    row.type = 'button';
    row.title = hit.path;
    row.dataset.index = String(i);

    // Icon — use catppuccin icon same as file tree
    const iconWrap = document.createElement('span');
    iconWrap.className = 'ed-search-row-icon';
    iconWrap.innerHTML = getEntryIcon(hit.name, hit.is_dir, false);

    // Name
    const name = document.createElement('span');
    name.className = 'ed-search-row-name';
    name.textContent = hit.name;

    // Relative path
    const rel = document.createElement('span');
    rel.className = 'ed-search-row-rel';
    rel.textContent = hit.rel;

    row.appendChild(iconWrap);
    row.appendChild(name);
    row.appendChild(rel);

    row.addEventListener('mouseenter', () => {
      selectedIndex = i;
      // Update active state without full re-render
      container.querySelectorAll('.ed-search-row').forEach((r, ri) => {
        r.classList.toggle('selected', ri === i);
      });
    });

    row.addEventListener('click', () => {
      if (!hit.is_dir) openHit(hit);
    });

    container.appendChild(row);
  });

  // Scroll selected into view
  const sel = container.querySelector('.ed-search-row.selected') as HTMLElement;
  sel?.scrollIntoView({ block: 'nearest' });

  if (truncated) {
    const note = document.createElement('div');
    note.className = 'ed-search-truncated';
    note.textContent = 'Showing partial results — refine your query';
    container.appendChild(note);
  }
}

function openHit(hit: SearchHit) {
  if (openFileCallback) openFileCallback(hit.path, hit.name);
}

function showHint(msg: string) {
  const container = document.getElementById('search-results');
  if (!container) return;
  container.innerHTML = `
    <div class="ed-search-empty" id="search-hint">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      <span>${msg}</span>
    </div>`;
}

function showEmpty(query: string) {
  const container = document.getElementById('search-results');
  if (!container) return;
  container.innerHTML = `
    <div class="ed-search-empty">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      <span>No matches for "<strong>${escHtml(query)}</strong>"</span>
    </div>`;
}

function showSearching() {
  const container = document.getElementById('search-results');
  if (!container) return;
  container.innerHTML = `
    <div class="ed-search-empty">
      <span class="ed-search-spinner">⠋</span>
      <span>Searching…</span>
    </div>`;

  // Animate spinner
  const frames = ['⠋','⠙','⠹','⠸','⠼','⠴','⠦','⠧','⠇','⠏'];
  let f = 0;
  const spin = setInterval(() => {
    const el = container.querySelector('.ed-search-spinner');
    if (!el) { clearInterval(spin); return; }
    el.textContent = frames[f++ % frames.length];
  }, 80);
}

function escHtml(s: string) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
