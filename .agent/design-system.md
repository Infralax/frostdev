# Design System — Liquid Glass UI

## Core aesthetic
Everything is transparent glass over a live WebGL animated wave background.
No solid backgrounds. Every panel uses `backdrop-filter: blur()` and `rgba` borders.

## CSS variables (defined on `#editor-view`)

```css
--ed-glass-bg:        rgba(255, 255, 255, 0.04)
--ed-glass-border:    rgba(255, 255, 255, 0.08)
--ed-glass-highlight: rgba(255, 255, 255, 0.06)
--ed-glass-radius:    16px
--ed-glass-blur:      blur(16px)
```

Light theme overrides (on `body.light-theme #editor-view`):
```css
--ed-glass-bg:        rgba(255, 255, 255, 0.55)
--ed-glass-border:    rgba(0, 0, 0, 0.08)
--ed-glass-highlight: rgba(255, 255, 255, 0.75)
```

## Glass panel recipe
Every floating panel uses this pattern:
```css
background: var(--ed-glass-bg);
backdrop-filter: var(--ed-glass-blur);
-webkit-backdrop-filter: var(--ed-glass-blur);
border: 1px solid var(--ed-glass-border);
border-radius: var(--ed-glass-radius);
box-shadow: inset 0 1px 0 var(--ed-glass-highlight);
```

## Color palette (syntax + UI accents)
Source: Catppuccin Macchiato — boosted for readability on transparent backgrounds.

| Role | Color | Hex |
|------|-------|-----|
| Base text | White | `#e8ecf4` / `#ffffff` |
| Keywords | Vivid violet | `#d4aaff` |
| Functions | Sky blue | `#7dc8ff` |
| Properties | Cyan | `#5de4f0` |
| Types/classes | Yellow | `#ffe066` |
| Strings | Bright green | `#8fffb0` |
| Numbers | Orange | `#ffb86c` |
| Booleans/null | Coral | `#ff8fa3` |
| Regex | Pink | `#ff79c6` |
| HTML tags | Red | `#ff6e87` |
| Comments | Muted white | `rgba(200,210,240,0.55)` italic |
| Punctuation | Semi-white | `rgba(232,236,244,0.75)` |
| Accent/selection | Purple | `rgba(139,92,246,…)` |
| Terminal prompt | Cyan | `rgba(93,228,240,0.85)` |
| Terminal prompt char | Purple | `rgba(139,92,246,0.9)` |

## Typography
```css
/* UI */
font-family: 'Inter', sans-serif;

/* Code & Terminal */
font-family: 'Geist Mono', 'Fira Code', 'Cascadia Code', monospace;
font-size: 13–13.5px;
line-height: 1.65–1.7;
```

## Spacing & radius
- Panel radius: `16px` (`--ed-glass-radius`)
- Tab radius: `8px 8px 0 0`
- Button radius: `8–12px`
- Small elements: `4–6px`

## WebGL background
Animated line-wave shader. Two color modes:
- **Dark:** `rgb(1.0, 1.0, 1.0)` at brightness `0.16` — soft white lines
- **Light:** `rgb(0.52, 0.70, 0.86)` at brightness `0.18` — ice blue lines
Updates live when theme is toggled via `updateGLTheme(isLight)`.

## Editor layout grid
```
grid-template-columns: 52px 252px 1fr 260px
```
- Col 1: Activity bar (52px fixed)
- Col 2: Sidebar (252px, collapses to 0)
- Col 3: Main code area (flex, takes remaining space)
- Col 4: AI chat panel (260px, collapses to 0)

Collapsing is done by updating `gridTemplateColumns` inline via JS:
```ts
container.style.gridTemplateColumns = '52px 0px 1fr 260px'; // sidebar hidden
container.style.gridTemplateColumns = '52px 252px 1fr 0px'; // AI panel hidden
```

## Tab dirty indicator
Unsaved files show an amber dot instead of hiding the close button:
```css
.tab-dirty-dot { width: 8px; height: 8px; border-radius: 50%;
  background: rgba(255, 180, 50, 0.9);
  box-shadow: 0 0 4px rgba(255, 180, 50, 0.5); }
```

## Toast notifications
Bottom-center, glass style, fades in/out with transform.
Types: `success` (green border), `error` (red border/text), `info` (blue border).
Auto-dismiss after 3.5s.

## DO / DON'T

✅ DO:
- Scope all editor CSS under `#editor-view` to avoid bleeding into agent view
- Use `rgba` for all backgrounds — never solid colors
- Keep CodeMirror containers transparent (override `.cm-*` aggressively with `!important`)
- Use `position: sticky; left: 0; z-index: 10` on `.cm-gutters` to prevent horizontal scroll bleed

❌ DON'T:
- Add `background` or `backdrop-filter` to `.cm-gutters` — it makes it look opaque
- Use `position: fixed` without scoping to `#editor-view`
- Write capabilities JSON with PowerShell's default UTF8 encoding (adds BOM, breaks Rust build)
- Import `oneDark` from `@codemirror/theme-one-dark` — it sets `background: #282c34` which is not transparent
- Capture `window.__TAURI__?.core?.invoke` at module parse time (it's undefined then)
