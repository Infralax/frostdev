/**
 * Catppuccin file/folder icon resolver — uses pre-built inline icon data.
 * Fully synchronous, no fetch needed.
 */
import { ICONS } from './icons-data';

// ── Extension → catppuccin icon name ────────────────────────────────────────
const EXT_MAP = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', mts: 'typescript', cts: 'typescript',
  jsx: 'javascript', tsx: 'typescript',   // no react icon in set — use js/ts
  html: 'html', htm: 'html',
  css: 'css', scss: 'sass', sass: 'sass', less: 'less',
  json: 'json', jsonc: 'json', json5: 'json',
  yaml: 'yaml', yml: 'yaml',
  toml: 'toml',
  xml: 'xml', csv: 'csv',
  md: 'markdown', mdx: 'markdown',
  txt: 'text', pdf: 'pdf',
  py: 'python', rs: 'rust', go: 'go', java: 'java',
  kt: 'kotlin', kts: 'kotlin', swift: 'swift',
  c: 'c', h: 'c-header',
  cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp',
  cs: 'csharp', php: 'php', rb: 'ruby', dart: 'dart', lua: 'lua',
  sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash',
  bat: 'batch', cmd: 'batch', ps1: 'powershell',
  r: 'r', jl: 'julia',
  ex: 'elixir', exs: 'elixir',
  erl: 'erlang', hs: 'haskell',
  clj: 'clojure', cljs: 'clojure',
  scala: 'scala', pl: 'perl', zig: 'zig', nim: 'nim',
  vue: 'vue', svelte: 'svelte', astro: 'astro',
  env: 'dotenv',
  svg: 'svg',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', ico: 'image',
  mp4: 'video', mov: 'video', avi: 'video', mkv: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', flac: 'audio',
  zip: 'zip', tar: 'zip', gz: 'zip', rar: 'zip', '7z': 'zip',
  wasm: 'assembly', sol: 'solidity',
  graphql: 'graphql', gql: 'graphql',
  prisma: 'prisma', lock: 'lock',
};

// ── Folder name → catppuccin folder icon name ────────────────────────────────
const FOLDER_MAP = {
  src: 'folder-src', source: 'folder-src',
  lib: 'folder-lib', libs: 'folder-lib',
  dist: 'folder-dist', build: 'folder-dist', out: 'folder-dist',
  node_modules: 'folder-node',
  '.git': 'folder-git', '.github': 'folder-github', '.gitlab': 'folder-gitlab',
  '.vscode': 'folder-vscode',
  public: 'folder-public',
  assets: 'folder-assets', static: 'folder-assets',
  images: 'folder-images', img: 'folder-images', icons: 'folder-images',
  fonts: 'folder-fonts',
  styles: 'folder-styles', css: 'folder-styles',
  components: 'folder-components',
  pages: 'folder-routes', routes: 'folder-routes',
  api: 'folder-api',
  config: 'folder-config', configs: 'folder-config',
  scripts: 'folder-scripts',
  tests: 'folder-tests', test: 'folder-tests', '__tests__': 'folder-tests', spec: 'folder-tests',
  docs: 'folder-docs', doc: 'folder-docs',
  utils: 'folder-utils', util: 'folder-utils', helpers: 'folder-utils',
  hooks: 'folder-hooks',
  store: 'folder-redux', redux: 'folder-redux',
  types: 'folder-types', typings: 'folder-types',
  middleware: 'folder-middleware',
  server: 'folder-server', client: 'folder-client',
  database: 'folder-database', db: 'folder-database',
  firebase: 'folder-firebase',
  android: 'folder-android', ios: 'folder-macos',
  windows: 'folder-windows', linux: 'folder-linux',
  docker: 'folder-docker',
  kubernetes: 'folder-kubernetes', k8s: 'folder-kubernetes',
  plugins: 'folder-plugins', packages: 'folder-packages',
  functions: 'folder-functions', lambda: 'folder-functions',
  locales: 'folder-locales', i18n: 'folder-locales', lang: 'folder-locales',
  themes: 'folder-themes', layouts: 'folder-layouts', views: 'folder-views',
  models: 'folder-database', controllers: 'folder-controllers',
  services: 'folder-server', shared: 'folder-shared', core: 'folder-core',
  content: 'folder-content',
  downloads: 'folder-download', uploads: 'folder-upload',
  temp: 'folder-temp', tmp: 'folder-temp', cache: 'folder-temp',
  '.tauri': 'folder-tauri', 'src-tauri': 'folder-tauri',
  storybook: 'folder-storybook', '.storybook': 'folder-storybook',
  coverage: 'folder-coverage', benchmarks: 'folder-benchmark',
  examples: 'folder-examples', demos: 'folder-examples',
  include: 'folder-include', svg: 'folder-svg',
  audio: 'folder-audio', video: 'folder-video', security: 'folder-security',
  prisma: 'folder-prisma', graphql: 'folder-graphql', turbo: 'folder-turbo',
  next: 'folder-next', nuxt: 'folder-nuxt',
  '.next': 'folder-next', '.nuxt': 'folder-nuxt',
};

// ── Specific filename → catppuccin icon name ─────────────────────────────────
const FILE_NAME_MAP = {
  'package.json': 'nodejs', 'package-lock.json': 'nodejs',
  'yarn.lock': 'yarn', 'bun.lockb': 'bun-lock', 'bun.lock': 'bun-lock',
  'pnpm-lock.yaml': 'nodejs',
  'tsconfig.json': 'typescript', 'jsconfig.json': 'javascript',
  '.babelrc': 'babel', 'babel.config.js': 'babel', 'babel.config.ts': 'babel',
  'vite.config.js': 'vite', 'vite.config.ts': 'vite',
  'webpack.config.js': 'webpack', 'webpack.config.ts': 'webpack',
  'rollup.config.js': 'rollup', 'esbuild.config.js': 'esbuild',
  'tailwind.config.js': 'tailwind', 'tailwind.config.ts': 'tailwind',
  'postcss.config.js': 'postcss', 'postcss.config.mjs': 'postcss',
  '.eslintrc': 'eslint', '.eslintrc.js': 'eslint', '.eslintrc.ts': 'eslint', '.eslintrc.json': 'eslint',
  '.prettierrc': 'prettier', '.prettierrc.js': 'prettier', '.prettierrc.json': 'prettier',
  '.editorconfig': 'editorconfig',
  '.gitignore': 'git', '.gitattributes': 'git',
  'dockerfile': 'docker', 'Dockerfile': 'docker',
  'docker-compose.yml': 'docker', 'docker-compose.yaml': 'docker',
  '.env': 'dotenv', '.env.local': 'dotenv', '.env.example': 'dotenv',
  'readme.md': 'readme', 'README.md': 'readme',
  'changelog.md': 'changelog', 'CHANGELOG.md': 'changelog',
  'license': 'certificate', 'LICENSE': 'certificate',
  'Cargo.toml': 'cargo', 'Cargo.lock': 'cargo-lock',
  'go.mod': 'go', 'go.sum': 'go',
  'requirements.txt': 'python', 'pyproject.toml': 'python', 'setup.py': 'python',
  'Makefile': 'makefile', 'makefile': 'makefile',
  'CMakeLists.txt': 'cmake', 'biome.json': 'biome', 'turbo.json': 'turbo',
  '.npmrc': 'nodejs', '.nvmrc': 'nodejs',
};

function buildSvg(name, size = 20) {
  const icon = ICONS[name];
  if (!icon) return null;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icon.w} ${icon.h}" width="${size}" height="${size}">${icon.b}</svg>`;
}

function defaultIcon(isDir, size = 20) {
  if (isDir) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}"><path fill="none" stroke="#cad3f5" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M3 7a2 2 0 0 1 2-2h3.586a1 1 0 0 1 .707.293L10.707 6.7A1 1 0 0 0 11.414 7H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}"><path fill="none" stroke="#a5adcb" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline fill="none" stroke="#a5adcb" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" points="14 2 14 8 20 8"/></svg>`;
}

/**
 * Get SVG icon for a file/folder entry.
 * No async needed — icons are inlined.
 */
export function getEntryIcon(name, isDir, isOpen = false) {
  let iconName;

  if (isDir) {
    const lower = name.toLowerCase();
    const base = FOLDER_MAP[name] || FOLDER_MAP[lower];
    if (base) {
      const openName = `${base}-open`;
      iconName = isOpen && ICONS[openName] ? openName : base;
    } else {
      iconName = isOpen ? 'folder-open' : 'folder';
    }
  } else {
    const specific = FILE_NAME_MAP[name] || FILE_NAME_MAP[name.toLowerCase()];
    if (specific) {
      iconName = specific;
    } else {
      const dotIdx = name.lastIndexOf('.');
      if (dotIdx !== -1) {
        const ext = name.slice(dotIdx + 1).toLowerCase();
        iconName = EXT_MAP[ext] || 'file';
      } else {
        iconName = 'file';
      }
    }
  }

  return buildSvg(iconName)
    || buildSvg(isDir ? 'folder' : 'file')
    || defaultIcon(isDir);
}
