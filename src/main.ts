// Terax App Logic - Header interactions, Theme switching, and WebGL Line Waves
import { initExplorer, openFolderFromMenu, openFileFromMenu, newFileFromMenu, saveActiveFile, openFolderInBackground } from './explorer';
import { initTerminal, toggleTerminal } from './terminal';
import { initSearch, setSearchOpenCallback } from './search';
import { invoke } from "@tauri-apps/api/core";
import { executeAI } from './mesh';
import { meshChat } from './meshapi';
import { initAttachments } from './attachments';
import arcadeBgUrl from './assets/arcade_bg.png';
declare global {
  interface Window {
    currentUserAgent: string;
  }
}

// Resolve lazily — Tauri injects __TAURI__ after module parse time
const getInvoke = () => (window as any).__TAURI__?.core?.invoke;

// WebGL Globals for theme updates
let glContext = null;
let glUniforms = {};
let gtaWebGLActive = false; // controls GTA WebGL render loop

// WebGL Line Waves Background Renderer (Terax Web design replication)
function initLineWaves() {
  const canvas = document.getElementById("bg-canvas");
  if (!canvas) return;

  const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
  if (!gl) {
    console.warn("WebGL not supported");
    return;
  }

  // Shaders Sources
  const vsSource = `
    attribute vec2 position;
    void main() {
      gl_Position = vec4(position, 0.0, 1.0);
    }
  `;

  const fsSource = `
    precision highp float;
    uniform float uTime;
    uniform vec3 uResolution;
    uniform float uSpeed;
    uniform float uInnerLines;
    uniform float uOuterLines;
    uniform float uWarpIntensity;
    uniform float uRotation;
    uniform float uEdgeFadeWidth;
    uniform float uColorCycleSpeed;
    uniform float uBrightness;
    uniform vec3 uColor1;
    uniform vec3 uColor2;
    uniform vec3 uColor3;
    uniform vec2 uMouse;
    uniform float uMouseInfluence;
    uniform bool uEnableMouse;

    #define HALF_PI 1.5707963

    float hashF(float n) {
      return fract(sin(n * 127.1) * 43758.5453123);
    }

    float smoothNoise(float x) {
      float i = floor(x);
      float f = fract(x);
      float u = f * f * (3.0 - 2.0 * f);
      return mix(hashF(i), hashF(i + 1.0), u);
    }

    float displaceA(float coord, float t) {
      float result = sin(coord * 2.123) * 0.2;
      result += sin(coord * 3.234 + t * 4.345) * 0.1;
      result += sin(coord * 0.589 + t * 0.934) * 0.5;
      return result;
    }

    float displaceB(float coord, float t) {
      float result = sin(coord * 1.345) * 0.3;
      result += sin(coord * 2.734 + t * 3.345) * 0.2;
      result += sin(coord * 0.189 + t * 0.934) * 0.3;
      return result;
    }

    vec2 rotate2D(vec2 p, float angle) {
      float c = cos(angle);
      float s = sin(angle);
      return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
    }

    void main() {
      vec2 coords = gl_FragCoord.xy / uResolution.xy;
      coords = coords * 2.0 - 1.0;
      coords = rotate2D(coords, uRotation);

      float halfT = uTime * uSpeed * 0.5;
      float fullT = uTime * uSpeed;

      float mouseWarp = 0.0;
      if (uEnableMouse) {
        vec2 mPos = rotate2D(uMouse * 2.0 - 1.0, uRotation);
        float mDist = length(coords - mPos);
        mouseWarp = uMouseInfluence * exp(-mDist * mDist * 4.0);
      }

      float warpAx = coords.x + displaceA(coords.y, halfT) * uWarpIntensity + mouseWarp;
      float warpAy = coords.y - displaceA(coords.x * cos(fullT) * 1.235, halfT) * uWarpIntensity;
      float warpBx = coords.x + displaceB(coords.y, halfT) * uWarpIntensity + mouseWarp;
      float warpBy = coords.y - displaceB(coords.x * sin(fullT) * 1.235, halfT) * uWarpIntensity;

      vec2 fieldA = vec2(warpAx, warpAy);
      vec2 fieldB = vec2(warpBx, warpBy);
      vec2 blended = mix(fieldA, fieldB, mix(fieldA, fieldB, 0.5));

      float fadeTop = smoothstep(uEdgeFadeWidth, uEdgeFadeWidth + 0.4, blended.y);
      float fadeBottom = smoothstep(-uEdgeFadeWidth, -(uEdgeFadeWidth + 0.4), blended.y);
      float vMask = 1.0 - max(fadeTop, fadeBottom);

      float tileCount = mix(uOuterLines, uInnerLines, vMask);
      float scaledY = blended.y * tileCount;
      float nY = smoothNoise(abs(scaledY));

      float ridge = pow(
        step(abs(nY - blended.x) * 2.0, HALF_PI) * cos(2.0 * (nY - blended.x)),
        5.0
      );

      float lines = 0.0;
      for (float i = 1.0; i < 3.0; i += 1.0) {
        lines += pow(max(fract(scaledY), fract(-scaledY)), i * 2.0);
      }

      float pattern = vMask * lines;

      float cycleT = fullT * uColorCycleSpeed;
      float lum = (pattern + lines * ridge) * (cos(blended.y + cycleT * 0.5) * 0.5 + 1.0);

      vec3 baseColor = (uColor1 + uColor2 + uColor3) / 3.0;
      vec3 col = lum * baseColor * uBrightness;
      float alpha = clamp(length(col), 0.0, 1.0);

      gl_FragColor = vec4(col, alpha);
    }
  `;

  // Compiler helper
  function compileShader(source, type) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error("Shader compile error:", gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  const vs = compileShader(vsSource, gl.VERTEX_SHADER);
  const fs = compileShader(fsSource, gl.FRAGMENT_SHADER);
  if (!vs || !fs) return;

  // Program setup
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error("Program link error:", gl.getProgramInfoLog(program));
    return;
  }
  gl.useProgram(program);

  // Fullscreen Quad Buffer
  const vertices = new Float32Array([
    -1, -1,
     1, -1,
    -1,  1,
    -1,  1,
     1, -1,
     1,  1
  ]);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);

  const positionLocation = gl.getAttribLocation(program, "position");
  gl.enableVertexAttribArray(positionLocation);
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

  // Uniform locations
  const uTimeLoc = gl.getUniformLocation(program, "uTime");
  const uResolutionLoc = gl.getUniformLocation(program, "uResolution");
  const uSpeedLoc = gl.getUniformLocation(program, "uSpeed");
  const uInnerLinesLoc = gl.getUniformLocation(program, "uInnerLines");
  const uOuterLinesLoc = gl.getUniformLocation(program, "uOuterLines");
  const uWarpIntensityLoc = gl.getUniformLocation(program, "uWarpIntensity");
  const uRotationLoc = gl.getUniformLocation(program, "uRotation");
  const uEdgeFadeWidthLoc = gl.getUniformLocation(program, "uEdgeFadeWidth");
  const uColorCycleSpeedLoc = gl.getUniformLocation(program, "uColorCycleSpeed");
  const uBrightnessLoc = gl.getUniformLocation(program, "uBrightness");
  const uColor1Loc = gl.getUniformLocation(program, "uColor1");
  const uColor2Loc = gl.getUniformLocation(program, "uColor2");
  const uColor3Loc = gl.getUniformLocation(program, "uColor3");
  const uMouseLoc = gl.getUniformLocation(program, "uMouse");
  const uMouseInfluenceLoc = gl.getUniformLocation(program, "uMouseInfluence");
  const uEnableMouseLoc = gl.getUniformLocation(program, "uEnableMouse");

  // Constant Uniform parameters (matching Terax Web spec exactly)
  gl.uniform1f(uSpeedLoc, 0.35);
  gl.uniform1f(uInnerLinesLoc, 40.0);
  gl.uniform1f(uOuterLinesLoc, 15.0);
  gl.uniform1f(uWarpIntensityLoc, 0.3);
  gl.uniform1f(uRotationLoc, (-38 * Math.PI) / 180);
  gl.uniform1f(uEdgeFadeWidthLoc, 0.0);
  gl.uniform1f(uColorCycleSpeedLoc, 0.0);
  gl.uniform1f(uMouseInfluenceLoc, 1.6);
  gl.uniform1i(uEnableMouseLoc, 1);

  // Store globally for runtime updates (e.g. theme changes)
  glContext = gl;
  glUniforms = {
    uColor1Loc,
    uColor2Loc,
    uColor3Loc,
    uBrightnessLoc
  };

  // Sync starting theme state
  const isLight = document.body.classList.contains("light-theme");
  updateGLTheme(isLight);

  // Mouse trail variables (LERP)
  let targetMouse = [0.5, 0.5];
  let currentMouse = [0.5, 0.5];

  window.addEventListener("mousemove", (e) => {
    const rect = canvas.getBoundingClientRect();
    targetMouse = [
      (e.clientX - rect.left) / rect.width,
      1.0 - (e.clientY - rect.top) / rect.height
    ];
  });

  window.addEventListener("mouseleave", () => {
    targetMouse = [0.5, 0.5];
  });

  // Resize handler
  function resize() {
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform3f(uResolutionLoc, canvas.width, canvas.height, canvas.width / canvas.height);
  }
  window.addEventListener("resize", resize);
  resize();

  // Animation Loop
  function render(time) {
    currentMouse[0] += 0.04 * (targetMouse[0] - currentMouse[0]);
    currentMouse[1] += 0.04 * (targetMouse[1] - currentMouse[1]);
    
    gl.uniform2f(uMouseLoc, currentMouse[0], currentMouse[1]);
    gl.uniform1f(uTimeLoc, time * 0.001);

    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    requestAnimationFrame(render);
  }
  requestAnimationFrame(render);
}

// Update WebGL theme values dynamically
function updateGLTheme(isLight) {
  if (!glContext || !glUniforms) return;
  const gl = glContext;

  if (isLight) {
    // Light Theme: bright silver — high brightness so lines are clearly visible
    // on a white background, pure neutral grey (zero chroma)
    gl.uniform3f(glUniforms.uColor1Loc, 0.55, 0.55, 0.55);
    gl.uniform3f(glUniforms.uColor2Loc, 0.55, 0.55, 0.55);
    gl.uniform3f(glUniforms.uColor3Loc, 0.55, 0.55, 0.55);
    gl.uniform1f(glUniforms.uBrightnessLoc, 0.55);
  } else {
    // Dark Theme: Draw soft white lines with standard brightness
    gl.uniform3f(glUniforms.uColor1Loc, 1.0, 1.0, 1.0);
    gl.uniform3f(glUniforms.uColor2Loc, 1.0, 1.0, 1.0);
    gl.uniform3f(glUniforms.uColor3Loc, 1.0, 1.0, 1.0);
    gl.uniform1f(glUniforms.uBrightnessLoc, 0.16);
  }
}

// Headline Typing Loop
function initTypingAnimation() {
  const target = document.getElementById("typing-target");
  if (!target) return;

  const words = ["To Reality."];
  let wordIndex = 0;
  let charIndex = words[0].length;
  let isDeleting = true;

  function type() {
    const currentWord = words[wordIndex];
    
    if (isDeleting) {
      target.textContent = currentWord.substring(0, charIndex - 1);
      charIndex--;
    } else {
      target.textContent = currentWord.substring(0, charIndex + 1);
      charIndex++;
    }

    let typeSpeed = isDeleting ? 80 : 130;

    if (!isDeleting && charIndex === currentWord.length) {
      typeSpeed = 2200; // hold word
      isDeleting = true;
    } else if (isDeleting && charIndex === 0) {
      isDeleting = false;
      wordIndex = (wordIndex + 1) % words.length;
      typeSpeed = 600; // pause before typing next word
    }

    setTimeout(type, typeSpeed);
  }
  
  setTimeout(type, 1000);
}

// DOM Setup
window.addEventListener("DOMContentLoaded", () => {
  // Assign a unique session ID for this page load (used by history persistence)
  (window as any).__frostSessionId = `session_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  // 1. Setup dark/light theme triggers
  const themeToggle = document.querySelector("#theme-toggle");
  const sunIcon = document.querySelector(".sun-icon");
  const moonIcon = document.querySelector(".moon-icon");

  let savedTheme = localStorage.getItem("theme") || "dark";
  if (savedTheme === "light") {
    document.body.classList.add("light-theme");
  }

  // Initialize Canvas WebGL waves
  initLineWaves();

  // Initialize file explorer
  initExplorer();

  // Initialize integrated terminal
  initTerminal();

  // Initialize search panel
  initSearch();
  setSearchOpenCallback((path: string, name: string) => {
    // Switch to editor and open the file
    const editorView = document.getElementById('editor-view');
    const agentView = document.getElementById('agent-view');
    if (agentView) agentView.style.display = 'none';
    if (editorView) editorView.style.display = 'flex';
    document.querySelectorAll('.mode-btn').forEach(b =>
      b.classList.toggle('active', b.textContent?.trim() === 'Editor')
    );
    // Trigger file open via a custom event explorer.ts listens to
    window.dispatchEvent(new CustomEvent('frost:open-file', { detail: { path, name } }));
  });

  // Editor background vivid toggle
  const bgToggleBtn = document.getElementById("editor-bg-toggle");
  const codeContainer = document.getElementById("codemirror-container");
  if (bgToggleBtn && codeContainer) {
    bgToggleBtn.addEventListener("click", () => {
      const isVivid = codeContainer.classList.toggle("vivid");
      bgToggleBtn.classList.toggle("active", isVivid);
      bgToggleBtn.title = isVivid ? "Background: vivid (click to go transparent)" : "Background: transparent (click to make vivid)";
    });
  }

  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      const isLight = document.body.classList.toggle("light-theme");
      if (isLight) {
        localStorage.setItem("theme", "light");
        updateGLTheme(true);
      } else {
        localStorage.setItem("theme", "dark");
        updateGLTheme(false);
      }
    });
  }

  // 2. Setup scroll class helper for Header blur scaling
  const header = document.querySelector("#site-header");
  if (header) {
    const handleScroll = () => {
      if (window.scrollY > 12) {
        header.classList.add("scrolled");
      } else {
        header.classList.remove("scrolled");
      }
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
  }

  // 3. Initialize hero headline typing animation
  initTypingAnimation();

  // 4. Setup Custom Titlebar Controls (Tauri)
  const minimizeBtn = document.getElementById("titlebar-minimize");
  if (minimizeBtn) {
    minimizeBtn.addEventListener("click", () => {
      const inv = getInvoke();
      if (inv) inv("minimize_window").catch(console.error);
    });
  }

  const maximizeBtn = document.getElementById("titlebar-maximize");
  if (maximizeBtn) {
    maximizeBtn.addEventListener("click", () => {
      const inv = getInvoke();
      if (inv) inv("maximize_window").catch(console.error);
    });
  }

  const closeBtn = document.getElementById("titlebar-close");
  if (closeBtn) {
    closeBtn.addEventListener("click", () => {
      const inv = getInvoke();
      if (inv) {
        inv("close_window").catch(console.error);
      } else {
        window.close();
      }
    });
  }

  // 4b. Setup Titlebar File Menu Dropdown
  const fileMenuBtn = document.getElementById("file-menu-btn");

  // Window button — open a new app window
  const windowMenuBtn = document.getElementById("window-menu-btn");
  if (windowMenuBtn) {
    windowMenuBtn.addEventListener("click", () => {
      const inv = getInvoke();
      if (inv) inv("new_app_window").catch(console.error);
    });
  }

  // Help button — show getting started popup
  const helpMenuBtn = document.getElementById("help-menu-btn");
  const helpOverlay  = document.getElementById("help-overlay");
  const helpCloseBtn = document.getElementById("help-close");
  helpMenuBtn?.addEventListener("click", () => { if (helpOverlay) helpOverlay.style.display = "block"; });
  helpCloseBtn?.addEventListener("click", () => { if (helpOverlay) helpOverlay.style.display = "none"; });
  helpOverlay?.addEventListener("click", (e) => { if (e.target === helpOverlay) helpOverlay.style.display = "none"; });

  // ── Settings Popup ────────────────────────────────────────────────────────
  const settingsOverlay = document.getElementById('settings-overlay');
  const settingsClose   = document.getElementById('settings-close');
  const editorSettingsBtn = document.getElementById('editor-settings-btn');

  function openSettingsPopup() {
    if (!settingsOverlay) return;
    // Sync models dropdown
    const settingsDrop = document.getElementById('settings-model-dropdown') as HTMLSelectElement;
    if (settingsDrop) {
      settingsDrop.innerHTML = '';
      const ph = document.createElement('option');
      ph.value = ''; ph.textContent = 'Select a model...'; ph.disabled = true;
      settingsDrop.appendChild(ph);
      getSavedModels().forEach(m => {
        const opt = document.createElement('option'); opt.value = m; opt.textContent = m;
        settingsDrop.appendChild(opt);
      });
      const current = modelDropdown?.value || localStorage.getItem('mesh_last_model') || '';
      if (current) settingsDrop.value = current;
    }
    // Sync API key
    const keyInput = document.getElementById('settings-api-key') as HTMLInputElement;
    if (keyInput) {
      const k = localStorage.getItem('mesh_api_key') || '';
      keyInput.value = k;
      const status = document.getElementById('settings-key-status');
      if (status) status.textContent = k ? '✓ API key saved' : 'No API key set';
    }
    // Sync theme buttons
    const isDark = !document.body.classList.contains('light-theme');
    document.getElementById('settings-theme-dark')?.classList.toggle('active', isDark);
    document.getElementById('settings-theme-light')?.classList.toggle('active', !isDark);

    settingsOverlay.style.display = 'block';
  }

  editorSettingsBtn?.addEventListener('click', openSettingsPopup);
  settingsClose?.addEventListener('click', () => { if (settingsOverlay) settingsOverlay.style.display = 'none'; });
  settingsOverlay?.addEventListener('click', (e) => { if (e.target === settingsOverlay) settingsOverlay.style.display = 'none'; });

  // Settings: change active model from dropdown
  document.getElementById('settings-model-dropdown')?.addEventListener('change', () => {
    const settingsDrop = document.getElementById('settings-model-dropdown') as HTMLSelectElement;
    if (!settingsDrop.value) return;
    localStorage.setItem('mesh_last_model', settingsDrop.value);
    if (modelDropdown) {
      if (!Array.from(modelDropdown.options).some(o => o.value === settingsDrop.value)) {
        addModelToDropdown(settingsDrop.value);
      }
      modelDropdown.value = settingsDrop.value;
    }
  });

  // Settings: add model
  const settingsAddBtn = document.getElementById('settings-add-model-btn');
  const settingsAddRow = document.getElementById('settings-add-model-row');
  const settingsModelInput = document.getElementById('settings-model-input') as HTMLInputElement;
  const settingsModelConfirm = document.getElementById('settings-model-confirm');
  const settingsModelCancel = document.getElementById('settings-model-cancel');

  settingsAddBtn?.addEventListener('click', () => {
    if (settingsAddRow) { settingsAddRow.style.display = 'flex'; settingsModelInput?.focus(); }
  });
  settingsModelCancel?.addEventListener('click', () => {
    if (settingsAddRow) settingsAddRow.style.display = 'none';
    if (settingsModelInput) settingsModelInput.value = '';
  });

  function confirmAddSettingsModel() {
    const m = settingsModelInput?.value.trim();
    if (!m) return;
    addModelToDropdown(m, true);
    // Refresh settings dropdown
    const settingsDrop = document.getElementById('settings-model-dropdown') as HTMLSelectElement;
    if (settingsDrop && !Array.from(settingsDrop.options).some(o => o.value === m)) {
      const opt = document.createElement('option'); opt.value = m; opt.textContent = m;
      settingsDrop.appendChild(opt);
    }
    if (settingsDrop) settingsDrop.value = m;
    localStorage.setItem('mesh_last_model', m);
    if (settingsAddRow) settingsAddRow.style.display = 'none';
    if (settingsModelInput) settingsModelInput.value = '';
  }
  settingsModelConfirm?.addEventListener('click', confirmAddSettingsModel);
  settingsModelInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') confirmAddSettingsModel();
    if (e.key === 'Escape') settingsModelCancel?.click();
  });

  // Settings: remove model
  document.getElementById('settings-remove-model-btn')?.addEventListener('click', () => {
    const settingsDrop = document.getElementById('settings-model-dropdown') as HTMLSelectElement;
    const val = settingsDrop?.value;
    if (!val) return;
    // Remove from settings dropdown
    settingsDrop.querySelector(`option[value="${val}"]`)?.remove();
    settingsDrop.value = '';
    // Remove from main dropdown
    modelDropdown?.querySelector(`option[value="${val}"]`)?.remove();
    if (modelDropdown?.value === val) modelDropdown.value = '';
    // Persist
    const updated = getSavedModels().filter(m => m !== val);
    persistModels(updated);
    if (localStorage.getItem('mesh_last_model') === val) localStorage.removeItem('mesh_last_model');
  });

  // Settings: save API key
  document.getElementById('settings-key-save')?.addEventListener('click', () => {
    const keyInput = document.getElementById('settings-api-key') as HTMLInputElement;
    const val = keyInput?.value.trim();
    const status = document.getElementById('settings-key-status');
    if (val) {
      localStorage.setItem('mesh_api_key', val);
      if (status) { status.textContent = '✓ API key saved'; status.style.color = '#22c55e'; }
      // Sync inline key field
      const inlineKey = document.getElementById('inline-mesh-api-key') as HTMLInputElement;
      if (inlineKey) inlineKey.value = val;
      updateInlineKeyUI();
    } else {
      localStorage.removeItem('mesh_api_key');
      if (status) { status.textContent = 'API key cleared'; status.style.color = '#f87171'; }
      updateInlineKeyUI();
    }
  });

  // Settings: theme toggle
  document.getElementById('settings-theme-dark')?.addEventListener('click', () => {
    document.body.classList.remove('light-theme');
    localStorage.setItem('theme', 'dark');
    updateGLTheme(false);
    document.getElementById('settings-theme-dark')?.classList.add('active');
    document.getElementById('settings-theme-light')?.classList.remove('active');
  });
  document.getElementById('settings-theme-light')?.addEventListener('click', () => {
    document.body.classList.add('light-theme');
    localStorage.setItem('theme', 'light');
    updateGLTheme(true);
    document.getElementById('settings-theme-light')?.classList.add('active');
    document.getElementById('settings-theme-dark')?.classList.remove('active');
  });
  const fileDropdown = document.getElementById("file-dropdown");
  if (fileMenuBtn && fileDropdown) {
    fileMenuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      fileDropdown.classList.toggle("show");
    });
    document.addEventListener("click", (e) => {
      if (!fileMenuBtn.contains(e.target as Node)) {
        fileDropdown.classList.remove("show");
      }
    });
  }

  // File menu actions
  function closeDropdown() {
    fileDropdown?.classList.remove("show");
  }

  document.getElementById("menu-open-folder")?.addEventListener("click", () => {
    closeDropdown();
    openFolderFromMenu();
  });

  document.getElementById("menu-open-file")?.addEventListener("click", () => {
    closeDropdown();
    openFileFromMenu();
  });

  document.getElementById("menu-new-file")?.addEventListener("click", () => {
    closeDropdown();
    newFileFromMenu();
  });

  document.getElementById("menu-save")?.addEventListener("click", () => {
    closeDropdown();
    saveActiveFile();
  });

  document.getElementById("menu-save-as")?.addEventListener("click", () => {
    closeDropdown();
  });

  document.getElementById("menu-exit")?.addEventListener("click", () => {
    closeDropdown();
    const inv = getInvoke();
    if (inv) inv("close_window").catch(console.error); else window.close();
  });

  // Keyboard shortcuts — capture phase so browser defaults don't fire first
  document.addEventListener("keydown", (e) => {
    // Only intercept Ctrl shortcuts we own
    if (!e.ctrlKey) return;

    switch (e.key.toLowerCase()) {
      case 'o':
        e.preventDefault();
        e.stopPropagation();
        openFolderFromMenu();
        break;
      case 'p':
        e.preventDefault();
        e.stopPropagation();
        openFileFromMenu();
        break;
      case 'n':
        // Ctrl+N (with or without shift) → new file
        e.preventDefault();
        e.stopPropagation();
        newFileFromMenu();
        break;
      case 's':
        if (!e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          saveActiveFile();
        }
        break;
      case 'b':
        e.preventDefault();
        e.stopPropagation();
        if (editorSidebarPanel && editorContainer) {
          const isCollapsed = editorSidebarPanel.classList.toggle("collapsed");
          (editorContainer as HTMLElement).style.gridTemplateColumns = isCollapsed
            ? "52px 0px 1fr"
            : "52px 252px 1fr";
        }
        break;
      case '`':
        e.preventDefault();
        e.stopPropagation();
        toggleTerminal();
        break;
    }
  }, { capture: true });

  // 5. Setup Agent / Editor Mode Toggle
  const modeBtns = document.querySelectorAll(".mode-btn");
  const agentView = document.getElementById("agent-view");
  const editorView = document.getElementById("editor-view");
  const browserView = document.getElementById("browser-view");
  const multiModelView = document.getElementById("multi-model-view");

  const exploreStudioLayout = document.getElementById("explore-studio-layout");
  const agentHeroLayout = document.getElementById("agent-hero-layout");
  const agentSplitLayout = document.getElementById("agent-split-layout");
  
  function hideAllViews() {
    if (agentView) agentView.style.display = "none";
    if (editorView) editorView.style.display = "none";
    if (browserView) browserView.style.display = "none";
    if (multiModelView) multiModelView.style.display = "none";
    gtaWebGLActive = false;
    document.body.classList.remove("gta-mode");
  }

  if (modeBtns.length === 2 && agentView && editorView) {
    modeBtns.forEach(btn => {
      btn.addEventListener("click", () => {
        modeBtns.forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        hideAllViews();

        if (btn.textContent.trim() === "Editor") {
          editorView.style.display = "flex";
        } else {
          agentView.style.display = "block";
        }
      });
    });
  }

  // 5.5 Setup Explore Studio click handler
  const navExploreStudio = document.getElementById("nav-explore-studio");
  if (navExploreStudio) {
    navExploreStudio.addEventListener("click", () => {
      // Remove active from all sidebar items
      document.querySelectorAll(".sidebar-nav-item").forEach(item => item.classList.remove("active"));
      navExploreStudio.classList.add("active");
      
      // Make sure agent view is shown
      hideAllViews();
      if (agentView) agentView.style.display = "block";
      
      // Show Explore Studio layout, hide others in agent-main
      if (agentHeroLayout) agentHeroLayout.style.display = "none";
      if (agentSplitLayout) agentSplitLayout.style.display = "none";
      if (exploreStudioLayout) exploreStudioLayout.style.display = "block";
    });
  }

  // Also allow clicking 'New app' or 'History' to go back to Home layout
  const sidebarNavItems = document.querySelectorAll(".sidebar-nav-item:not(#nav-explore-studio)");
  sidebarNavItems.forEach(item => {
    item.addEventListener("click", () => {
      // History button — open popup instead of navigating
      if ((item as HTMLElement).id === 'nav-history') {
        openHistoryPopup();
        return;
      }

      document.querySelectorAll(".sidebar-nav-item").forEach(i => i.classList.remove("active"));
      item.classList.add("active");
      
      // Make sure agent view is shown
      hideAllViews();
      if (agentView) agentView.style.display = "block";
      
      // Show Hero layout, hide explore studio
      if (agentSplitLayout && agentSplitLayout.style.display !== "flex") {
        if (agentHeroLayout) agentHeroLayout.style.display = "flex";
      }
      if (exploreStudioLayout) exploreStudioLayout.style.display = "none";
    });
  });

  // ── History Popup ────────────────────────────────────────────────────────
  const historyOverlay  = document.getElementById('history-overlay')!;
  const historyList     = document.getElementById('history-list')!;
  const historyMessages = document.getElementById('history-messages')!;
  const historyMsgInner = document.getElementById('history-messages-inner')!;
  const historyClose    = document.getElementById('history-close')!;
  const historyClearAll = document.getElementById('history-clear-all')!;
  const historyBack     = document.getElementById('history-back')!;

  function formatRelativeTime(ts: number): string {
    const diff = Date.now() - ts;
    const mins  = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days  = Math.floor(diff / 86400000);
    if (mins < 1)   return 'just now';
    if (mins < 60)  return `${mins}m ago`;
    if (hours < 24) return `${hours}h ago`;
    return `${days}d ago`;
  }

  function renderHistoryList() {
    const { loadHistorySessions } = (window as any).__frostHistoryAPI;
    const sessions: any[] = loadHistorySessions();
    historyList.innerHTML = '';
    historyMessages.style.display = 'none';
    historyList.style.display = 'flex';

    if (sessions.length === 0) {
      historyList.innerHTML = `<div class="history-empty">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
        <span>No conversations yet</span>
      </div>`;
      return;
    }

    sessions.forEach((s: any) => {
      const item = document.createElement('div');
      item.className = 'history-session-item';
      item.innerHTML = `
        <div class="history-session-preview">
          <div class="history-session-text">${s.preview || '(empty)'}</div>
          <div class="history-session-time">${formatRelativeTime(s.timestamp)}</div>
        </div>
        <button class="history-session-delete" title="Delete" data-id="${s.id}">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>
        </button>`;

      // Click row → show message detail (with Continue button)
      item.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('.history-session-delete')) return;
        renderSessionMessages(s);
      });

      // Delete button
      item.querySelector('.history-session-delete')!.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteSession(s.id);
      });

      historyList.appendChild(item);
    });
  }

  function renderSessionMessages(session: any) {
    historyList.style.display = 'none';
    historyMessages.style.display = 'flex';
    historyMsgInner.innerHTML = '';

    // Continue button at top
    const continueBtn = document.createElement('button');
    continueBtn.className = 'history-continue-btn';
    continueBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg> Continue this conversation`;
    continueBtn.addEventListener('click', () => {
      const { resumeHistorySession } = (window as any).__frostHistoryAPI;
      const viewport = document.getElementById('agent-chat-viewport');
      resumeHistorySession(session, viewport);
      historyOverlay.style.display = 'none';
      // Switch to agent split view so chat is visible
      hideAllViews();
      if (agentView) agentView.style.display = 'block';
      if (agentSplitLayout && agentSplitLayout.style.display === 'flex') {
        // already in split — good
      } else if (agentHeroLayout) {
        agentHeroLayout.style.display = 'flex';
      }
      modeBtns.forEach(b => b.classList.remove('active'));
      Array.from(modeBtns).find(b => b.textContent?.trim() === 'Agent')?.classList.add('active');
    });
    historyMsgInner.appendChild(continueBtn);

    // Message bubbles
    session.messages.forEach((m: any) => {
      const div = document.createElement('div');
      div.className = m.role === 'user' ? 'history-msg-user' : 'history-msg-assistant';
      const roleLabel = m.role === 'user' ? 'You' : 'Frost';
      const text = m.content.replace(/\[Message Sent:.*?\]\n\n/, '');
      const clean = text
        .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
        .replace(/<\$>([\s\S]*?)<\/\$>/g, '$1')
        .replace(/<[A-Za-z]+[^>]*>[\s\S]*?<\/[A-Za-z]+>/g, '')
        .trim()
        .slice(0, 600);
      div.innerHTML = `<div class="history-msg-role">${roleLabel}</div>${clean}`;
      historyMsgInner.appendChild(div);
    });
    historyMsgInner.scrollTop = 0;
  }

  function deleteSession(id: string) {
    try {
      const sessions: any[] = JSON.parse(localStorage.getItem('frost_chat_history') || '[]');
      const filtered = sessions.filter((s: any) => s.id !== id);
      localStorage.setItem('frost_chat_history', JSON.stringify(filtered));
    } catch {}
    renderHistoryList();
  }

  function openHistoryPopup() {
    renderHistoryList();
    historyOverlay.style.display = 'block';
  }

  historyClose?.addEventListener('click', () => { historyOverlay.style.display = 'none'; });
  historyOverlay?.addEventListener('click', (e) => {
    if (e.target === historyOverlay) historyOverlay.style.display = 'none';
  });
  historyClearAll?.addEventListener('click', () => {
    localStorage.removeItem('frost_chat_history');
    renderHistoryList();
  });
  historyBack?.addEventListener('click', renderHistoryList);

  // 5.7 Setup GTA Play Now handler
  const gtaPlayBtn = document.querySelector(".banner-btn-gta");
  if (gtaPlayBtn) {
    gtaPlayBtn.addEventListener("click", () => {
      document.querySelectorAll(".sidebar-nav-item").forEach(item => item.classList.remove("active"));
      hideAllViews();
      if (multiModelView) {
        multiModelView.style.display = "flex";
        gtaWebGLActive = true;
        document.body.classList.add("gta-mode");
        initGtaWebGL();
      }
    });
  }

  // GTA Top Navigation — single Back button
  const gtaNavHome = document.getElementById("gta-nav-home");

  if (gtaNavHome) {
    gtaNavHome.addEventListener("click", () => {
      hideAllViews();
      // Go back to Explore Studio (the page the GTA banner is on)
      if (agentView) agentView.style.display = "block";
      if (agentHeroLayout) agentHeroLayout.style.display = "none";
      if (agentSplitLayout) agentSplitLayout.style.display = "none";
      if (exploreStudioLayout) exploreStudioLayout.style.display = "block";
      // Restore sidebar active item
      document.querySelectorAll(".sidebar-nav-item").forEach(i => i.classList.remove("active"));
      document.getElementById("nav-explore-studio")?.classList.add("active");
      // Restore mode-btn state
      modeBtns.forEach(b => b.classList.remove("active"));
      const agentBtn = Array.from(modeBtns).find(b => b.textContent?.trim() === "Agent");
      agentBtn?.classList.add("active");
    });
  }

  // Cancel Generation
  let gtaAbortControllers: AbortController[] = [];
  let gtaIsGenerating = false;
  const gtaCancelBtn = document.getElementById("gta-cancel-btn");

  function setGtaGenerating(generating: boolean) {
    gtaIsGenerating = generating;
    if (gtaCancelBtn) {
      gtaCancelBtn.style.display = generating ? "inline-flex" : "none";
    }
    const sendBtn = document.getElementById("gta-send-btn") as HTMLButtonElement | null;
    if (sendBtn) sendBtn.disabled = generating;
  }

  if (gtaCancelBtn) {
    gtaCancelBtn.addEventListener("click", () => {
      gtaAbortControllers.forEach(ctrl => ctrl.abort());
      gtaAbortControllers = [];
      setGtaGenerating(false);
      // Mark any still-thinking columns as cancelled
      for (let i = 1; i <= 4; i++) {
        const status = document.getElementById(`gta-status-${i}`);
        if (status?.classList.contains("thinking")) {
          status.classList.remove("thinking");
          status.querySelector(".gta-status-text")!.textContent = "Cancelled";
          // Remove thinking bubble
          const chatArea = document.getElementById(`model-chat-${i}`);
          const thinkingBubble = chatArea?.querySelector(".gta-bubble-thinking");
          thinkingBubble?.remove();
        }
      }
    });
  }

  // GTA WebGL liquid black background
  function initGtaWebGL() {
    const canvas = document.getElementById("gta-bg-canvas") as HTMLCanvasElement | null;
    if (!canvas || (canvas as any)._gtaInitialized) return;
    (canvas as any)._gtaInitialized = true;

    const gl = canvas.getContext("webgl") as WebGLRenderingContext | null;
    if (!gl) return;

    const resize = () => {
      canvas.width = canvas.offsetWidth;
      canvas.height = canvas.offsetHeight;
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const vs = `
      attribute vec2 a_pos;
      void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
    `;
    const fs = `
      precision mediump float;
      uniform float u_time;
      uniform vec2 u_res;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        float a = hash(i), b = hash(i+vec2(1,0));
        float c = hash(i+vec2(0,1)), d = hash(i+vec2(1,1));
        vec2 u = f*f*(3.0-2.0*f);
        return mix(a, b, u.x) + (c-a)*u.y*(1.0-u.x) + (d-b)*u.x*u.y;
      }

      void main() {
        vec2 uv = gl_FragCoord.xy / u_res;
        float t = u_time * 0.25;

        float n1 = noise(uv * 3.0 + vec2(t, t * 0.7));
        float n2 = noise(uv * 6.0 - vec2(t * 0.5, t));
        float n3 = noise(uv * 2.0 + vec2(sin(t) * 0.5, cos(t) * 0.5));

        float wave = n1 * 0.5 + n2 * 0.3 + n3 * 0.2;

        // Liquid deep black with subtle blue-purple shimmer
        vec3 dark = vec3(0.0, 0.0, 0.0);
        vec3 shimmer1 = vec3(0.04, 0.06, 0.14); // deep blue
        vec3 shimmer2 = vec3(0.08, 0.03, 0.12); // deep purple
        vec3 col = mix(dark, mix(shimmer1, shimmer2, n2), wave * 0.7);

        // Subtle vertical vignette
        float vig = 1.0 - smoothstep(0.3, 1.0, abs(uv.y - 0.5) * 2.0);
        col *= 0.8 + vig * 0.2;

        gl_FragColor = vec4(col, 1.0);
      }
    `;

    const compileShader = (src: string, type: number) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };

    const prog = gl.createProgram()!;
    gl.attachShader(prog, compileShader(vs, gl.VERTEX_SHADER));
    gl.attachShader(prog, compileShader(fs, gl.FRAGMENT_SHADER));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uTime = gl.getUniformLocation(prog, "u_time");
    const uRes = gl.getUniformLocation(prog, "u_res");

    const start = performance.now();
    let animId: number;
    const render = () => {
      if (!gtaWebGLActive) {
        animId = requestAnimationFrame(render);
        return;
      }
      gl.uniform1f(uTime, (performance.now() - start) / 1000);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      animId = requestAnimationFrame(render);
    };
    render();
  }

  // GTA Arena — 4 models in parallel via Mesh API
  const MODEL_CONFIGS = [
    { id: 1, name: "GPT-5 mini",       model: "openai/gpt-4o-mini"              },
    { id: 2, name: "DeepSeek Chat",    model: "deepseek/deepseek-chat"          },
    { id: 3, name: "Perplexity Sonar", model: "perplexity/llama-3.1-sonar-large-128k-online" },
    { id: 4, name: "Claude 3.5",       model: "anthropic/claude-3-5-sonnet-20241022" },
  ];

  // Per-column chat history
  const gtaHistories: Array<Array<{role: string; content: string}>> = [[], [], [], []];

  function gtaSetStatus(colIndex: number, state: "ready" | "thinking" | "done" | "error", text: string) {
    const status = document.getElementById(`gta-status-${colIndex}`);
    if (!status) return;
    status.className = `gta-model-status ${state}`;
    const dot = status.querySelector(".gta-status-dot");
    const label = status.querySelector(".gta-status-text");
    if (label) label.textContent = text;
  }

  function gtaAppendBubble(colIndex: number, type: "user" | "ai" | "thinking", text: string): HTMLElement {
    const chatArea = document.getElementById(`model-chat-${colIndex}`);
    const el = document.createElement("div");
    if (type === "user") {
      el.className = "gta-bubble-user";
      el.textContent = text;
    } else if (type === "thinking") {
      el.className = "gta-bubble-thinking";
      el.innerHTML = `<div class="gta-thinking-dots"><span></span><span></span><span></span></div><span>${text}</span>`;
    } else {
      el.className = "gta-bubble-ai";
      el.textContent = text;
    }
    chatArea?.appendChild(el);
    chatArea?.scrollTo({ top: chatArea.scrollHeight, behavior: "smooth" });
    return el;
  }

  async function gtaSendToModel(colIndex: number, prompt: string, apiKey: string) {
    const cfg = MODEL_CONFIGS[colIndex - 1];
    const history = gtaHistories[colIndex - 1];

    history.push({ role: "user", content: prompt });
    gtaSetStatus(colIndex, "thinking", "Thinking...");
    const thinkingBubble = gtaAppendBubble(colIndex, "thinking", "Generating...");

    const ctrl = new AbortController();
    gtaAbortControllers.push(ctrl);

    try {
      const answer = await meshChat(history, apiKey, cfg.model);
      // Remove thinking bubble
      thinkingBubble.remove();
      history.push({ role: "assistant", content: answer });
      gtaAppendBubble(colIndex, "ai", answer);
      gtaSetStatus(colIndex, "done", "Done");
    } catch (err: any) {
      thinkingBubble.remove();
      if (err?.name === "AbortError" || ctrl.signal.aborted) return;
      gtaAppendBubble(colIndex, "ai", `Error: ${err?.message || "Request failed"}`);
      gtaSetStatus(colIndex, "error", "Error");
    }
  }

  async function gtaSendAll(prompt: string) {
    if (gtaIsGenerating || !prompt.trim()) return;
    setGtaGenerating(true);
    gtaAbortControllers = [];

    const apiKey = localStorage.getItem('mesh_api_key') || '';

    // Add user bubble to all columns
    for (let i = 1; i <= 4; i++) {
      gtaAppendBubble(i, "user", prompt);
    }

    // Fire all 4 in parallel
    const tasks = MODEL_CONFIGS.map((_, idx) => gtaSendToModel(idx + 1, prompt, apiKey));
    await Promise.allSettled(tasks);
    setGtaGenerating(false);
  }

  const multiModelInput = document.getElementById("multi-model-input") as HTMLInputElement;
  const gtaSendBtn = document.getElementById("gta-send-btn") as HTMLButtonElement | null;

  const doGtaSend = () => {
    const text = multiModelInput?.value.trim();
    if (text) {
      if (multiModelInput) multiModelInput.value = "";
      gtaSendAll(text);
    }
  };

  if (multiModelInput) {
    multiModelInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        doGtaSend();
      }
    });
  }

  if (gtaSendBtn) {
    gtaSendBtn.addEventListener("click", doGtaSend);
  }

  // 6. Setup Agent Sidebar Toggle
  const agentSidebarToggle = document.getElementById("agent-sidebar-toggle");
  const agentSidebar = document.getElementById("agent-sidebar");
  if (agentSidebarToggle && agentSidebar) {
    agentSidebarToggle.addEventListener("click", () => {
      agentSidebar.classList.toggle("collapsed");
    });
  }

  // 6b. Setup Editor Sidebar Toggle (bottom-left split-panel button)
  const editorSidebarToggle = document.getElementById("editor-sidebar-toggle");
  const editorSidebarPanel = document.querySelector(".editor-sidebar-panel");
  const editorContainer = document.querySelector("#editor-view .editor-container");
  if (editorSidebarToggle && editorSidebarPanel) {
    editorSidebarToggle.addEventListener("click", () => {
      const isCollapsed = editorSidebarPanel.classList.toggle("collapsed");
      // Collapse the grid column too
      if (editorContainer) {
        (editorContainer as HTMLElement).style.gridTemplateColumns = isCollapsed
          ? "52px 0px 1fr"
          : "52px 252px 1fr";
      }
    });
  }

  // 6c. Activity bar icon click — active glow + panel switching
  const activityIcons = document.querySelectorAll("#editor-view .activity-top .activity-icon");
  activityIcons.forEach(icon => {
    icon.addEventListener("click", () => {
      const panelId = icon.dataset.panel;
      if (!panelId) return;

      // Update active icon
      activityIcons.forEach(i => i.classList.remove("active"));
      icon.classList.add("active");

      // Show matching panel, hide others
      document.querySelectorAll(".ed-sidebar-panel").forEach(p => {
        p.style.display = p.id === `panel-${panelId}` ? "contents" : "none";
      });

      // Make sure sidebar is visible when switching panels
      if (editorSidebarPanel) {
        editorSidebarPanel.classList.remove("collapsed");
        if (editorContainer) {
          (editorContainer as HTMLElement).style.gridTemplateColumns = "52px 252px 1fr";
        }
      }
    });
  });

  // 7. Browser panel — open native webview window
  function openNativeBrowser(url: string) {
    const inv = getInvoke();
    if (!inv) { alert('Tauri not available'); return; }
    let finalUrl = url.trim();
    if (finalUrl && !finalUrl.startsWith('http://') && !finalUrl.startsWith('https://')) {
      finalUrl = 'https://' + finalUrl;
    }
    inv('open_browser_window', { url: finalUrl }).catch(console.error);
  }

  // Open button in browser panel
  document.getElementById('ed-browser-open-btn')?.addEventListener('click', () => {
    const input = document.getElementById('ed-browser-url') as HTMLInputElement;
    if (input?.value) {
      openNativeBrowser(input.value);
    }
  });

  // Enter key on url input
  (document.getElementById('ed-browser-url') as HTMLInputElement)?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const input = e.target as HTMLInputElement;
      if (input.value) {
        openNativeBrowser(input.value);
      }
    }
  });

  // Quick links
  document.querySelectorAll('.ed-quick-link').forEach(btn => {
    btn.addEventListener('click', () => {
      const url = (btn as HTMLElement).dataset.url || '';
      openNativeBrowser(url);
      // Also update the URL input
      const input = document.getElementById('ed-browser-url') as HTMLInputElement;
      if (input) input.value = url;
    });
  });

  // Legacy globe button in agent sidebar (keep working)
  const globeBtn = document.getElementById("browser-open-btn");
  if (globeBtn) {
    globeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      // Removed default URL opening on globe click if there's no specific URL intended.
    });
  }

  // 8. Browser Navigation Controls
  const browserIframe = document.getElementById("browser-iframe");
  const browserUrlInput = document.getElementById("browser-url-input");

  if (browserUrlInput && browserIframe) {
    // Navigate on Enter key
    browserUrlInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        let url = browserUrlInput.value.trim();
        if (url && !url.startsWith("http://") && !url.startsWith("https://")) {
          url = "https://" + url;
        }
        browserIframe.src = url;
        browserUrlInput.value = url;
      }
    });
  }

  const browserRefresh = document.getElementById("browser-refresh");
  if (browserRefresh && browserIframe) {
    browserRefresh.addEventListener("click", () => {
      browserIframe.src = browserIframe.src;
    });
  }

  const browserHome = document.getElementById("browser-home");
  if (browserHome && browserIframe && browserUrlInput) {
    browserHome.addEventListener("click", () => {
      browserIframe.src = "about:blank";
      browserUrlInput.value = "";
    });
  }

  // ── Agent View Split-Screen & Mesh API Setup ───────────────────────────────────


  const agentMain = document.querySelector('.agent-main');
  const agentChatViewport = document.getElementById('agent-chat-viewport');
  const attPlaceholder = document.getElementById('attached-webview-placeholder');
  const attUrlInput = document.getElementById('att-url-input') as HTMLInputElement;

  async function handleAgentSubmit(promptText: string) {
    if (!promptText.trim()) return;

    // Check if workspace directory is open
    const isOpen = !!(window as any).__frostRootPath;
    if (!isOpen) {
      const invoke = getInvoke();
      if (!invoke) {
        alert("Tauri invoke is not available.");
        return;
      }
      try {
        const path = await invoke('open_folder_dialog') as string | null;
        if (!path) return; // User cancelled
        await openFolderInBackground(path);
      } catch (err) {
        console.error("Background folder open failed:", err);
        return;
      }
    }

    // Enter split layout mode
    if (agentHeroLayout) agentHeroLayout.style.display = 'none';
    if (agentSplitLayout) agentSplitLayout.style.display = 'flex';
    if (agentMain) agentMain.classList.add('split-active');

    await executeAI(promptText, agentChatViewport);
    // Show iframe with default localhost after agent finishes generating
    const path = attUrlInput?.value.trim() || '/';
    showIframe('http://localhost:5173' + (path.startsWith('/') ? path : '/' + path));
    if (typeof (window as any).stopSnakeGame === 'function') (window as any).stopSnakeGame();
  }

  // Hook suggestion pills
  document.querySelectorAll('.suggestion-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      const textSpan = pill.querySelector('span:last-child');
      const queryText = textSpan?.textContent || pill.textContent || '';
      handleAgentSubmit(queryText.trim());
    });
  });

  // Hook home chat input keydown (Enter)
  const homeChatInput = document.querySelector('.chat-input') as HTMLTextAreaElement;
  if (homeChatInput) {
    homeChatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const val = homeChatInput.value.trim();
        if (val) {
          homeChatInput.value = '';
          handleAgentSubmit(val);
        }
      }
    });
  }

  // Hook home lucky button
  document.querySelector('.chat-lucky-btn')?.addEventListener('click', () => {
    const val = homeChatInput?.value.trim() || 'Build a simple web calculator';
    if (homeChatInput) homeChatInput.value = '';
    handleAgentSubmit(val);
  });

  // Hook split chat input keydown and send button
  const splitChatTextarea = document.getElementById('agent-chat-textarea') as HTMLTextAreaElement;
  const splitChatSendBtn = document.getElementById('agent-chat-send-btn');
  if (splitChatTextarea) {
    splitChatTextarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const val = splitChatTextarea.value.trim();
        if (val) {
          splitChatTextarea.value = '';
          handleAgentSubmit(val);
        }
      }
    });
  }
  splitChatSendBtn?.addEventListener('click', () => {
    const val = splitChatTextarea?.value.trim();
    if (val) {
      splitChatTextarea.value = '';
      handleAgentSubmit(val);
    }
  });

  // Dynamic Model Addition
  const addModelBtn = document.getElementById('agent-add-model-btn');
  const modelDropdown = document.getElementById('agent-chat-model') as HTMLSelectElement;

  // Add placeholder option
  if (modelDropdown && modelDropdown.options.length === 0) {
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Select a model...';
    placeholder.disabled = true;
    placeholder.selected = true;
    modelDropdown.appendChild(placeholder);
  }

  // Helper: get saved models
  function getSavedModels(): string[] {
    try { return JSON.parse(localStorage.getItem('custom_mesh_models') || '[]'); } catch { return []; }
  }
  // Helper: save models list
  function persistModels(list: string[]) {
    localStorage.setItem('custom_mesh_models', JSON.stringify(list));
  }
  // Helper: add model to dropdown + save
  function addModelToDropdown(model: string, setActive = false) {
    if (!model.trim()) return;
    if (!Array.from(modelDropdown.options).some(opt => opt.value === model)) {
      const opt = document.createElement('option');
      opt.value = model;
      opt.textContent = model;
      modelDropdown.appendChild(opt);
    }
    if (setActive) modelDropdown.value = model;
    // Persist
    const existing = getSavedModels();
    if (!existing.includes(model)) { existing.push(model); persistModels(existing); }
  }

  // Load persisted models on startup
  const savedModels = getSavedModels();
  savedModels.forEach(m => addModelToDropdown(m));

  // Restore last selected model
  const lastModel = localStorage.getItem('mesh_last_model');
  if (lastModel && Array.from(modelDropdown.options).some(opt => opt.value === lastModel)) {
    modelDropdown.value = lastModel;
  }

  // Save selected model when user changes dropdown
  modelDropdown?.addEventListener('change', () => {
    if (modelDropdown.value) localStorage.setItem('mesh_last_model', modelDropdown.value);
  });

  const customModelInput = document.getElementById('inline-custom-model-input') as HTMLInputElement;

  addModelBtn?.addEventListener('click', () => {
    if (modelDropdown) modelDropdown.style.display = 'none';
    if (addModelBtn) addModelBtn.style.display = 'none';
    if (customModelInput) {
      customModelInput.style.display = 'block';
      customModelInput.focus();
    }
  });

  function saveCustomModel() {
    const newModel = customModelInput?.value.trim();
    if (newModel && modelDropdown) {
      addModelToDropdown(newModel, true);
    }
    if (customModelInput) { customModelInput.value = ''; customModelInput.style.display = 'none'; }
    if (modelDropdown) modelDropdown.style.display = 'block';
    if (addModelBtn) addModelBtn.style.display = 'block';
  }

  customModelInput?.addEventListener('blur', saveCustomModel);
  customModelInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveCustomModel();
    if (e.key === 'Escape') {
      // Revert without saving
      if (customModelInput) {
        customModelInput.value = '';
        customModelInput.style.display = 'none';
      }
      if (modelDropdown) modelDropdown.style.display = 'block';
      if (addModelBtn) addModelBtn.style.display = 'block';
    }
  });

  // Inline API Key Handlers
  const inlineKeyInput = document.getElementById('inline-mesh-api-key') as HTMLInputElement;
  const setKeyBtn = document.getElementById('agent-set-key-btn') as HTMLButtonElement;

  function updateInlineKeyUI() {
    const savedKey = localStorage.getItem('mesh_api_key') || '';
    if (savedKey) {
      if (setKeyBtn) {
        setKeyBtn.textContent = 'Edit Mesh Key';
        setKeyBtn.style.display = 'block';
      }
      if (inlineKeyInput) {
        inlineKeyInput.style.display = 'none';
        inlineKeyInput.value = savedKey;
      }
    } else {
      if (setKeyBtn) setKeyBtn.style.display = 'none';
      if (inlineKeyInput) {
        inlineKeyInput.style.display = 'block';
        inlineKeyInput.value = '';
      }
    }
  }
  updateInlineKeyUI();

  setKeyBtn?.addEventListener('click', () => {
    if (setKeyBtn) setKeyBtn.style.display = 'none';
    if (inlineKeyInput) {
      inlineKeyInput.style.display = 'block';
      inlineKeyInput.focus();
    }
  });

  function saveInlineKey() {
    const val = inlineKeyInput?.value.trim() || '';
    if (val) {
      localStorage.setItem('mesh_api_key', val);
      
      const toast = document.getElementById('app-toast');
      if (toast) {
        toast.textContent = "Mesh API Key saved successfully!";
        toast.style.display = 'block';
        setTimeout(() => { toast.style.display = 'none'; }, 2000);
      }
    } else {
      localStorage.removeItem('mesh_api_key');
    }
    updateInlineKeyUI();
  }

  inlineKeyInput?.addEventListener('blur', saveInlineKey);
  inlineKeyInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveInlineKey();
  });

  // Attached Browser — iframe-based preview (replaces native webview)
  const attBtnBack = document.getElementById('att-back');
  const attBtnForward = document.getElementById('att-forward');
  const attBtnRefresh = document.getElementById('att-refresh');

  let webviewLaunched = false;
  const previewIframe = document.getElementById('attached-preview-iframe') as HTMLIFrameElement | null;

  function showIframe(url: string) {
    if (!previewIframe) return;
    // Hide the arcade/waiting state
    const waitingState = document.getElementById('preview-waiting-state');
    if (waitingState) waitingState.style.display = 'none';
    if (typeof (window as any).stopSnakeGame === 'function') (window as any).stopSnakeGame();
    previewIframe.src = url;
    previewIframe.style.display = 'block';
    webviewLaunched = true;
  }

  if (attUrlInput) {
    attUrlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        let path = attUrlInput.value.trim();
        if (!path.startsWith('/')) path = '/' + path;
        attUrlInput.value = path;
        showIframe('http://localhost:5173' + path);
      }
    });
  }

  const attRefreshBtn = document.getElementById('att-refresh');
  attRefreshBtn?.addEventListener('click', () => {
    if (previewIframe && webviewLaunched) {
      // Reload iframe by resetting src
      previewIframe.src = previewIframe.src;
    } else if (attUrlInput) {
      let path = attUrlInput.value.trim() || '/';
      if (!path.startsWith('/')) path = '/' + path;
      showIframe('http://localhost:5173' + path);
    }
  });

  // Toggle Fullscreen layout handler
  const btnToggleLayout = document.getElementById('att-toggle-layout');
  const agentSplitLeft = document.querySelector('.agent-split-left') as HTMLElement;
  const agentSplitRight = document.querySelector('.agent-split-right') as HTMLElement;
  let isFullScreen = false;

  btnToggleLayout?.addEventListener('click', () => {
    isFullScreen = !isFullScreen;
    
    const iconExpand = btnToggleLayout.querySelector('.icon-expand') as HTMLElement;
    const iconCollapse = btnToggleLayout.querySelector('.icon-collapse') as HTMLElement;
    const toggleText = btnToggleLayout.querySelector('.toggle-text') as HTMLElement;
    const splitActBar = document.querySelector('.agent-split-activity-bar') as HTMLElement;

    if (isFullScreen) {
      btnToggleLayout.classList.add('active');
      if (iconExpand) iconExpand.style.display = 'none';
      if (iconCollapse) iconCollapse.style.display = 'inline-block';
      if (toggleText) toggleText.textContent = 'Short screen';
      if (splitActBar) splitActBar.style.display = 'none';
      if (agentSplitLeft) agentSplitLeft.style.display = 'none';
      if (agentSplitRight) {
        agentSplitRight.style.display = 'flex';
        agentSplitRight.style.flex = 'none';
        agentSplitRight.style.width = '100%';
      }
    } else {
      btnToggleLayout.classList.remove('active');
      if (iconExpand) iconExpand.style.display = 'inline-block';
      if (iconCollapse) iconCollapse.style.display = 'none';
      if (toggleText) toggleText.textContent = 'Full screen';
      if (splitActBar) splitActBar.style.display = 'flex';
      if (agentSplitLeft) {
        agentSplitLeft.style.display = 'flex';
        agentSplitLeft.style.width = '380px';
        agentSplitLeft.style.flexShrink = '0';
      }
      if (agentSplitRight) {
        agentSplitRight.style.display = 'flex';
        agentSplitRight.style.flex = '1';
      }
    }
  });

  // Launch button — open in standalone browser view
  const btnLaunch = document.getElementById('att-launch-btn');
  btnLaunch?.addEventListener('click', () => {
    let path = attUrlInput?.value.trim() || '/';
    if (!path.startsWith('/')) path = '/' + path;
    openNativeBrowser('http://localhost:5173' + path);
  });

  document.getElementById('deploy-app-btn')?.addEventListener('click', () => {
    const modal = document.getElementById('deploy-modal') as HTMLElement;
    const title = document.getElementById('deploy-modal-title') as HTMLElement;
    const message = document.getElementById('deploy-modal-message') as HTMLElement;
    const link = document.getElementById('deploy-preview-link') as HTMLAnchorElement;
    const close = document.getElementById('deploy-modal-close') as HTMLButtonElement;
    const spinner = document.querySelector('.deploy-modal-spinner') as HTMLElement;
    const root = (window as any).__frostRootPath || '';
    if (!root) { alert('Open your static website folder before deploying.'); return; }
    modal.style.display = 'grid'; link.style.display = 'none'; close.style.display = 'none'; spinner.style.display = 'block';
    title.textContent = 'Deploying your website…';
    message.textContent = 'Please wait. Your preview link will be generated shortly.';
    invoke<string>('deploy_to_netlify', { root }).then(url => {
      spinner.style.display = 'none'; title.textContent = 'Your website is live!';
      message.textContent = 'Your Netlify preview link is ready.';
      link.href = url; link.textContent = 'Open preview link ↗'; link.style.display = 'inline-block'; close.style.display = 'inline-block';
    }).catch(error => {
      spinner.style.display = 'none'; title.textContent = 'Deployment failed';
      message.textContent = String(error); close.style.display = 'inline-block';
    });
  });
  document.getElementById('deploy-modal-close')?.addEventListener('click', () => {
    (document.getElementById('deploy-modal') as HTMLElement).style.display = 'none';
  });

  // Device View Handlers — resize the iframe container
  const btnMobile = document.getElementById('att-mobile-btn');
  const btnTablet = document.getElementById('att-tablet-btn');
  const btnResponsive = document.getElementById('att-responsive-btn');
  const browserPlaceholder = document.getElementById('attached-webview-placeholder');

  const setBrowserSize = (width: string, height: string, radius: string) => {
    if (browserPlaceholder) {
      browserPlaceholder.style.width = width;
      browserPlaceholder.style.height = height;
      browserPlaceholder.style.borderRadius = radius;
      if (width === '100%') {
        browserPlaceholder.style.maxHeight = 'none';
        browserPlaceholder.style.maxWidth = 'none';
        browserPlaceholder.style.border = 'none';
        browserPlaceholder.style.boxShadow = 'none';
      } else {
        browserPlaceholder.style.maxHeight = '95%';
        browserPlaceholder.style.maxWidth = '95%';
        browserPlaceholder.style.border = '8px solid #0f1015';
        browserPlaceholder.style.boxShadow = '0 20px 40px rgba(0,0,0,0.5)';
      }
    }
    if (previewIframe) {
      previewIframe.style.width = '100%';
      previewIframe.style.height = '100%';
    }
  };

  btnMobile?.addEventListener('click', () => setBrowserSize('390px', '860px', '32px'));
  btnTablet?.addEventListener('click', () => setBrowserSize('768px', '950px', '24px'));
  btnResponsive?.addEventListener('click', () => setBrowserSize('100%', '100%', '0px'));

  // Temporary split view toggle event for layout testing
  const tempSplitToggle = document.getElementById('temp-split-toggle');
  tempSplitToggle?.addEventListener('click', () => {
    const isSplit = agentSplitLayout && agentSplitLayout.style.display === 'flex';
    if (isSplit) {
      if (agentHeroLayout) agentHeroLayout.style.display = 'flex';
      if (agentSplitLayout) agentSplitLayout.style.display = 'none';
      if (agentMain) agentMain.classList.remove('split-active');
    } else {
      if (agentHeroLayout) agentHeroLayout.style.display = 'none';
      if (agentSplitLayout) agentSplitLayout.style.display = 'flex';
      if (agentMain) agentMain.classList.add('split-active');
    }
  });


  // --- Multi-Game Arcade System ---
  let gameLoopInterval: any = null;
  let activeGame: string | null = null;
  let gameRunning = false;
  let gameWaitingToStart = false;
  let gameLevel = 1;

  // Background asset
  const arcadeBgImage = new Image();
  arcadeBgImage.src = arcadeBgUrl;
  
  const waitingState = document.getElementById('preview-waiting-state');
  const gameContainer = document.getElementById('arcade-game-container');
  const canvas = document.getElementById('arcade-canvas') as HTMLCanvasElement;
  const scoreEl = document.getElementById('game-score');
  const highscoreEl = document.getElementById('game-highscore');
  const levelEl = document.getElementById('game-level');
  const gameTitleHeader = document.getElementById('game-title-header');
  const gameInstructionFooter = document.getElementById('game-instruction-footer');

  // Controls Overlay Elements
  const controlsOverlay = document.getElementById('game-controls-overlay');
  const overlayTitle = document.getElementById('overlay-game-title');
  const overlayInstructions = document.getElementById('overlay-game-instructions');
  const closeOverlayBtn = document.getElementById('close-controls-overlay-btn');
  const arcadeBackBtn = document.getElementById('arcade-back-btn');

  // Load Highscores
  const highscores: Record<string, number> = {
    snake: parseInt(localStorage.getItem('arcade_snake_highscore') || '0', 10),
    geometry: parseInt(localStorage.getItem('arcade_geometry_highscore') || '0', 10),
    bricks: parseInt(localStorage.getItem('arcade_bricks_highscore') || '0', 10),
    pong: parseInt(localStorage.getItem('arcade_pong_highscore') || '0', 10)
  };

  // Keyboard controls
  const keys: Record<string, boolean> = {};

  const showArcadeBtn = document.getElementById('show-arcade-btn');
  const hideArcadeBtn = document.getElementById('hide-arcade-btn');
  const generationStatusView = document.getElementById('generation-status-view');
  const arcadeGamesGrid = document.getElementById('arcade-games-grid');
  const dontShowOverlayChk = document.getElementById('dont-show-overlay-chk') as HTMLInputElement;

  showArcadeBtn?.addEventListener('click', () => {
    if (generationStatusView) generationStatusView.style.display = 'none';
    if (arcadeGamesGrid) arcadeGamesGrid.style.display = 'flex';
  });

  hideArcadeBtn?.addEventListener('click', () => {
    if (arcadeGamesGrid) arcadeGamesGrid.style.display = 'none';
    if (generationStatusView) generationStatusView.style.display = 'flex';
  });

  // Setup click listeners for each arcade card
  document.querySelectorAll('.arcade-card').forEach(card => {
    card.addEventListener('click', () => {
      const gameType = card.getAttribute('data-game');
      if (gameType) {
        launchGame(gameType);
      }
    });
  });

  arcadeBackBtn?.addEventListener('click', () => {
    stopSnakeGame();
  });

  function updateHighscoreDisplay(gameType: string) {
    if (highscoreEl) {
      highscoreEl.textContent = (highscores[gameType] || 0).toString();
    }
  }

  function launchGame(gameType: string) {
    activeGame = gameType;
    gameLevel = 1;
    if (levelEl) levelEl.textContent = '1';
    if (waitingState) waitingState.style.display = 'none';
    if (gameContainer) gameContainer.style.display = 'flex';
    
    // Check if user chose to skip overlay
    const skipOverlay = localStorage.getItem('arcade_skip_overlay') === 'true';

    // Show Controls Overlay if not skipped
    if (controlsOverlay) {
      controlsOverlay.style.display = skipOverlay ? 'none' : 'flex';
    }
    
    gameWaitingToStart = !skipOverlay;
    
    // Set instructions depending on game
    if (overlayTitle && overlayInstructions && !skipOverlay) {
      if (gameType === 'snake') {
        overlayTitle.textContent = 'Retro Snake v3.0';
        overlayInstructions.innerHTML = 'Feed the snake with neon food. Avoid colliding with walls or your own tail!<br/><br/><b>CONTROLS:</b><br/>Use <b>Arrow Keys</b> (Up, Down, Left, Right) to change direction.';
      } else if (gameType === 'geometry') {
        overlayTitle.textContent = 'Geometry Dash Lite';
        overlayInstructions.innerHTML = 'Jump over incoming spikes to survive! Try to reach 100% completion in 30 seconds!<br/><br/><b>CONTROLS:</b><br/>Press <b>SPACEBAR</b>, <b>UP arrow</b>, or <b>Click/Tap screen</b> to jump.';
      } else if (gameType === 'bricks') {
        overlayTitle.textContent = 'Cyber Brick Breaker';
        overlayInstructions.innerHTML = 'Bounce the ball to break all the colored bricks at the top!<br/><br/><b>CONTROLS:</b><br/>Use <b>A / D</b> or <b>Arrow Left / Right</b> to slide your paddle.';
      } else if (gameType === 'pong') {
        overlayTitle.textContent = 'Neon Pong Arena';
        overlayInstructions.innerHTML = 'Bounce the ball past the AI opponent to score points!<br/><br/><b>CONTROLS:</b><br/>Use <b>W / S</b> or <b>Arrow Up / Down</b> to move your paddle.';
      }
    }

    // Reset key presses
    for (let k in keys) keys[k] = false;

    updateHighscoreDisplay(gameType);
    if (scoreEl) scoreEl.textContent = '0';

    if (gameLoopInterval) clearInterval(gameLoopInterval);

    if (gameType === 'snake') {
      if (gameTitleHeader) gameTitleHeader.textContent = 'RETRO SNAKE V3.0';
      if (gameInstructionFooter) gameInstructionFooter.textContent = 'ARROW KEYS TO MOVE | ESC TO EXIT';
      initSnake();
      gameLoopInterval = setInterval(stepSnake, 100);
    } else if (gameType === 'geometry') {
      if (gameTitleHeader) gameTitleHeader.textContent = 'GEOMETRY DASH LITE';
      if (gameInstructionFooter) gameInstructionFooter.textContent = 'SPACE / CLICK TO JUMP | ESC TO EXIT';
      initGeometry();
      gameLoopInterval = setInterval(stepGeometry, 1000 / 60); // 60 FPS
    } else if (gameType === 'bricks') {
      if (gameTitleHeader) gameTitleHeader.textContent = 'CYBER BRICK BREAKER';
      if (gameInstructionFooter) gameInstructionFooter.textContent = 'A/D OR ARROWS TO MOVE PADDLE | ESC TO EXIT';
      initBricks();
      gameLoopInterval = setInterval(stepBricks, 1000 / 60); // 60 FPS
    } else if (gameType === 'pong') {
      if (gameTitleHeader) gameTitleHeader.textContent = 'NEON PONG ARENA';
      if (gameInstructionFooter) gameInstructionFooter.textContent = 'W/S OR ARROW UP/DOWN TO MOVE | ESC TO EXIT';
      initPong();
      gameLoopInterval = setInterval(stepPong, 1000 / 60); // 60 FPS
    }

    gameRunning = true;
    
    if (skipOverlay && activeGame === 'geometry') {
      gdStartTime = Date.now();
    }
  }

  // Hook close button on overlay
  closeOverlayBtn?.addEventListener('click', () => {
    if (dontShowOverlayChk && dontShowOverlayChk.checked) {
      localStorage.setItem('arcade_skip_overlay', 'true');
    }
    
    if (controlsOverlay) controlsOverlay.style.display = 'none';
    gameWaitingToStart = false;
    
    // Geometry Dash needs exact start time from when overlay closes
    if (activeGame === 'geometry') {
      gdStartTime = Date.now();
    }
  });

  function stopSnakeGame() {
    gameRunning = false;
    activeGame = null;
    gameWaitingToStart = false;
    if (gameLoopInterval) {
      clearInterval(gameLoopInterval);
      gameLoopInterval = null;
    }
    if (controlsOverlay) controlsOverlay.style.display = 'none';
    if (gameContainer) gameContainer.style.display = 'none';
    if (waitingState) waitingState.style.display = 'flex';
  }

  // Bind stop helper globally
  (window as any).stopSnakeGame = stopSnakeGame;

  // Level transition logic
  function advanceToNextLevel() {
    if (gameLoopInterval) clearInterval(gameLoopInterval);
    gameWaitingToStart = true;
    
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = 'rgba(10, 11, 16, 0.94)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Draw the Award Ribbon
    ctx.fillStyle = '#ff3366';
    ctx.beginPath();
    ctx.moveTo(canvas.width / 2 - 20, canvas.height / 2 + 10);
    ctx.lineTo(canvas.width / 2 - 40, canvas.height / 2 + 60);
    ctx.lineTo(canvas.width / 2 - 20, canvas.height / 2 + 50);
    ctx.lineTo(canvas.width / 2, canvas.height / 2 + 60);
    ctx.lineTo(canvas.width / 2 + 20, canvas.height / 2 + 50);
    ctx.lineTo(canvas.width / 2 + 40, canvas.height / 2 + 60);
    ctx.lineTo(canvas.width / 2 + 20, canvas.height / 2 + 10);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2 - 30, 40, 0, Math.PI * 2);
    ctx.fillStyle = '#ffd700';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#d4af37';
    ctx.stroke();

    ctx.fillStyle = '#fff';
    ctx.beginPath();
    let rot = Math.PI / 2 * 3;
    let cx = canvas.width / 2;
    let cy = canvas.height / 2 - 30;
    let step = Math.PI / 5;
    ctx.moveTo(cx, cy - 20);
    for (let i = 0; i < 5; i++) {
        let x = cx + Math.cos(rot) * 20;
        let y = cy + Math.sin(rot) * 20;
        ctx.lineTo(x, y);
        rot += step;
        x = cx + Math.cos(rot) * 8;
        y = cy + Math.sin(rot) * 8;
        ctx.lineTo(x, y);
        rot += step;
    }
    ctx.lineTo(cx, cy - 20);
    ctx.fill();

    ctx.fillStyle = '#39ff14';
    ctx.font = 'bold 24px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowBlur = 20;
    ctx.shadowColor = '#39ff14';
    ctx.fillText('LEVEL COMPLETED!', canvas.width / 2, canvas.height / 2 - 100);
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '13px monospace';
    ctx.fillText(`Press ENTER or CLICK to proceed to Level ${gameLevel + 1}`, canvas.width / 2, canvas.height / 2 + 100);

    const proceedHandler = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).code !== 'Enter' && (e as KeyboardEvent).code !== 'Space') {
        return;
      }
      e.preventDefault();
      document.removeEventListener('keydown', proceedHandler);
      canvas?.removeEventListener('click', proceedHandler);
      
      gameLevel += 1;
      if (levelEl) levelEl.textContent = gameLevel.toString();
      gameWaitingToStart = false;

      // Re-trigger launch intervals
      if (activeGame === 'snake') {
        initSnake();
        const snakeSpeed = gameLevel === 2 ? 80 : 60;
        gameLoopInterval = setInterval(stepSnake, snakeSpeed);
      } else if (activeGame === 'geometry') {
        initGeometry();
        gameLoopInterval = setInterval(stepGeometry, 1000 / 60);
        gdStartTime = Date.now();
      } else if (activeGame === 'bricks') {
        initBricks();
        gameLoopInterval = setInterval(stepBricks, 1000 / 60);
      } else if (activeGame === 'pong') {
        initPong();
        gameLoopInterval = setInterval(stepPong, 1000 / 60);
      }
    };

    setTimeout(() => {
      document.addEventListener('keydown', proceedHandler);
      canvas?.addEventListener('click', proceedHandler);
    }, 500);
  }

  // --- GAME 1: RETRO SNAKE ---
  const SNAKE_GRID = 24;
  const SNAKE_TILE_COUNT = 20; // 480 / 24
  let snake: {x: number, y: number}[] = [];
  let food = {x: 0, y: 0};
  let snakeDx = 1;
  let snakeDy = 0;
  let nextSnakeDx = 1;
  let nextSnakeDy = 0;
  let snakeScore = 0;
  let snakeObstacles: {x: number, y: number}[] = [];
  let blackHoleActive = false;
  let blackHoleRotation = 0;

  function initSnake() {
    snake = [
      {x: 10, y: 7},
      {x: 9, y: 7},
      {x: 8, y: 7}
    ];
    snakeDx = 1;
    snakeDy = 0;
    nextSnakeDx = 1;
    nextSnakeDy = 0;
    snakeScore = 0;
    blackHoleActive = false;
    
    // Set level boundaries
    if (gameLevel === 1) {
      snakeObstacles = [];
    } else if (gameLevel === 2) {
      snakeObstacles = [
        {x: 5, y: 5}, {x: 14, y: 5},
        {x: 5, y: 14}, {x: 14, y: 14}
      ];
    } else if (gameLevel === 3) {
      snakeObstacles = [
        {x: 5, y: 5}, {x: 14, y: 5},
        {x: 5, y: 14}, {x: 14, y: 14},
        {x: 5, y: 10}, {x: 14, y: 10},
        {x: 10, y: 5}, {x: 10, y: 14}
      ];
    }
    spawnSnakeFood();
  }

  function spawnSnakeFood() {
    food.x = Math.floor(Math.random() * SNAKE_TILE_COUNT);
    food.y = Math.floor(Math.random() * SNAKE_TILE_COUNT);
    
    // Don't spawn on top of black hole trigger
    if (food.x === 10 && food.y === 10) {
      spawnSnakeFood();
      return;
    }
    
    // Don't spawn on snake body
    for (let cell of snake) {
      if (cell.x === food.x && cell.y === food.y) {
        spawnSnakeFood();
        return;
      }
    }
    
    // Don't spawn on obstacles
    for (let obs of snakeObstacles) {
      if (obs.x === food.x && obs.y === food.y) {
        spawnSnakeFood();
        return;
      }
    }
  }

  function stepSnake() {
    if (gameWaitingToStart) {
      drawSnake();
      return;
    }
    if (!gameRunning) return;
    
    snakeDx = nextSnakeDx;
    snakeDy = nextSnakeDy;
    const head = {x: snake[0].x + snakeDx, y: snake[0].y + snakeDy};

    // Walls check
    if (head.x < 0 || head.x >= SNAKE_TILE_COUNT || head.y < 0 || head.y >= SNAKE_TILE_COUNT) {
      triggerGameOver();
      return;
    }

    // Body check
    for (let cell of snake) {
      if (cell.x === head.x && cell.y === head.y) {
        triggerGameOver();
        return;
      }
    }

    // Obstacles check
    for (let obs of snakeObstacles) {
      if (obs.x === head.x && obs.y === head.y) {
        triggerGameOver();
        return;
      }
    }

    // Black Hole Portal Check
    if (blackHoleActive && head.x === 10 && head.y === 10) {
      blackHoleActive = false;
      if (gameLevel < 3) {
        advanceToNextLevel();
      } else {
        triggerGameWin();
      }
      return;
    }

    snake.unshift(head);

    // Food eating check
    if (head.x === food.x && head.y === food.y) {
      snakeScore += 10;
      if (scoreEl) scoreEl.textContent = snakeScore.toString();
      if (snakeScore > highscores.snake) {
        highscores.snake = snakeScore;
        localStorage.setItem('arcade_snake_highscore', snakeScore.toString());
        updateHighscoreDisplay('snake');
      }

      // Check level target goals to unlock black hole portal
      const targetScore = gameLevel === 1 ? 50 : (gameLevel === 2 ? 100 : 150);
      if (snakeScore >= targetScore) {
        blackHoleActive = true;
      } else {
        spawnSnakeFood();
      }
    } else {
      snake.pop();
    }

    drawSnake();
  }

  function drawSnake() {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (arcadeBgImage.complete) {
      ctx.drawImage(arcadeBgImage, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.fillStyle = '#0a0b10';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    // Subtle grid lines overlay
    ctx.strokeStyle = 'rgba(20, 23, 36, 0.4)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= SNAKE_TILE_COUNT; i++) {
      ctx.beginPath();
      ctx.moveTo(i * SNAKE_GRID, 0);
      ctx.lineTo(i * SNAKE_GRID, canvas.height);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * SNAKE_GRID);
      ctx.lineTo(canvas.width, i * SNAKE_GRID);
      ctx.stroke();
    }

    // Draw Obstacles (glowing magenta blocks)
    ctx.fillStyle = '#ff007f';
    ctx.shadowBlur = 8;
    ctx.shadowColor = '#ff007f';
    snakeObstacles.forEach(obs => {
      ctx.fillRect(obs.x * SNAKE_GRID + 2, obs.y * SNAKE_GRID + 2, SNAKE_GRID - 4, SNAKE_GRID - 4);
    });
    ctx.shadowBlur = 0;

    // Draw Black Hole Vortex (Swirling galaxy)
    if (blackHoleActive) {
      blackHoleRotation += 0.12;
      ctx.save();
      ctx.translate(10 * SNAKE_GRID + SNAKE_GRID/2, 10 * SNAKE_GRID + SNAKE_GRID/2);
      ctx.rotate(blackHoleRotation);
      
      // Outer purple portal rings
      ctx.shadowBlur = 20;
      ctx.shadowColor = '#bd00ff';
      ctx.strokeStyle = '#bd00ff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, SNAKE_GRID * 1.6, 0, Math.PI * 2);
      ctx.stroke();
      
      // Swirling arms
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 2.5;
      for (let s = 0; s < 3; s++) {
        ctx.beginPath();
        ctx.arc(0, 0, SNAKE_GRID * 1.2, s * (Math.PI * 2 / 3), s * (Math.PI * 2 / 3) + Math.PI / 2);
        ctx.stroke();
      }
      
      // Black center core
      ctx.fillStyle = '#05060b';
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(0, 0, SNAKE_GRID * 0.7, 0, Math.PI * 2);
      ctx.fill();
      
      ctx.restore();
    }

    // Food (Neon red) - Only show if black hole isn't active
    if (!blackHoleActive) {
      ctx.fillStyle = '#f25c54';
      ctx.shadowBlur = 10;
      ctx.shadowColor = '#f25c54';
      ctx.beginPath();
      ctx.arc(food.x * SNAKE_GRID + SNAKE_GRID/2, food.y * SNAKE_GRID + SNAKE_GRID/2, SNAKE_GRID/2 - 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Snake
    ctx.shadowBlur = 6;
    ctx.shadowColor = '#6d9eeb';
    snake.forEach((cell, idx) => {
      ctx.fillStyle = idx === 0 ? '#82b1ff' : '#448aff';
      ctx.fillRect(cell.x * SNAKE_GRID + 1, cell.y * SNAKE_GRID + 1, SNAKE_GRID - 2, SNAKE_GRID - 2);
    });
    ctx.shadowBlur = 0;
  }

  // --- GAME 2: GEOMETRY DASH LITE ---
  const GD_GROUND_Y = 380;
  const gdPlayerSize = 30;
  const gdPlayerX = 60;
  let gdPlayerY = GD_GROUND_Y - gdPlayerSize;
  let gdPlayerVelocityY = 0;
  let gdIsJumping = false;
  
  type GDObstacle = { x: number, y: number, type: 'spike' | 'block', width: number, height: number, passed?: boolean };
  let gdObstacles: GDObstacle[] = [];
  let gdProgress = 0;
  let gdDistance = 0;
  let gdLevelLength = 0;
  let gdCrashed = false;
  let gdCompleted = false;
  let gdRotation = 0;
  let gdBaseSpeed = 0;

  function initGeometry() {
    gdPlayerY = GD_GROUND_Y - gdPlayerSize;
    gdPlayerVelocityY = 0;
    gdIsJumping = false;
    gdProgress = 0;
    gdDistance = 0;
    gdCrashed = false;
    gdCompleted = false;
    gdRotation = 0;

    // Set Level parameters
    if (gameLevel === 1) {
      gdBaseSpeed = 4.5;
      gdObstacles = [
        {x: 600, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 900, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 1200, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 1220, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 1600, y: GD_GROUND_Y - 40, type: 'block', width: 40, height: 40},
        {x: 1640, y: GD_GROUND_Y - 40, type: 'block', width: 40, height: 40},
        {x: 1680, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 2000, y: GD_GROUND_Y - 40, type: 'block', width: 40, height: 40},
        {x: 2010, y: GD_GROUND_Y - 40 - 20, type: 'spike', width: 20, height: 20},
        {x: 2400, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
      ];
    } else if (gameLevel === 2) {
      gdBaseSpeed = 5.2;
      gdObstacles = [
        {x: 500, y: GD_GROUND_Y - 40, type: 'block', width: 40, height: 40},
        {x: 540, y: GD_GROUND_Y - 80, type: 'block', width: 40, height: 40},
        {x: 580, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 900, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 920, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 940, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 1300, y: GD_GROUND_Y - 40, type: 'block', width: 40, height: 40},
        {x: 1380, y: GD_GROUND_Y - 80, type: 'block', width: 40, height: 40},
        {x: 1460, y: GD_GROUND_Y - 120, type: 'block', width: 40, height: 40},
        {x: 1540, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 1900, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
      ];
    } else if (gameLevel === 3) {
      gdBaseSpeed = 6.0;
      gdObstacles = [
        {x: 500, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 520, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 800, y: GD_GROUND_Y - 40, type: 'block', width: 40, height: 40},
        {x: 840, y: GD_GROUND_Y - 40, type: 'block', width: 40, height: 40},
        {x: 850, y: GD_GROUND_Y - 40 - 20, type: 'spike', width: 20, height: 20},
        {x: 1100, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 1120, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 1140, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
        {x: 1400, y: GD_GROUND_Y - 40, type: 'block', width: 40, height: 40},
        {x: 1480, y: GD_GROUND_Y - 80, type: 'block', width: 40, height: 40},
        {x: 1560, y: GD_GROUND_Y - 120, type: 'block', width: 40, height: 40},
        {x: 1640, y: GD_GROUND_Y - 160, type: 'block', width: 40, height: 40},
        {x: 1650, y: GD_GROUND_Y - 160 - 20, type: 'spike', width: 20, height: 20},
        {x: 1800, y: GD_GROUND_Y - 80, type: 'block', width: 40, height: 40},
        {x: 1950, y: GD_GROUND_Y - 20, type: 'spike', width: 20, height: 20},
      ];
    }
    
    gdLevelLength = gdObstacles.length > 0 ? Math.max(...gdObstacles.map(o => o.x)) + 500 : 1000;
  }

  function stepGeometry() {
    if (gameWaitingToStart) {
      drawGeometry();
      return;
    }
    if (!gameRunning || gdCrashed || gdCompleted) return;

    gdDistance += gdBaseSpeed;
    
    gdProgress = Math.min(100, Math.floor((gdDistance / gdLevelLength) * 100));
    if (scoreEl) scoreEl.textContent = gdProgress + '%';

    if (gdProgress >= 100) {
      gdCompleted = true;
      if (gameLevel < 3) {
        advanceToNextLevel();
      } else {
        if (highscores.geometry < 100) {
          highscores.geometry = 100;
          localStorage.setItem('arcade_geometry_highscore', '100');
          updateHighscoreDisplay('geometry');
        }
        triggerGameWin();
      }
      return;
    }

    if ((keys['Space'] || keys['ArrowUp'] || keys['click']) && !gdIsJumping) {
      gdPlayerVelocityY = -12.5;
      gdIsJumping = true;
    }

    gdPlayerVelocityY += 0.65;
    const prevPlayerY = gdPlayerY;
    gdPlayerY += gdPlayerVelocityY;
    
    let onGround = false;

    gdObstacles.forEach(obs => {
      obs.x -= gdBaseSpeed;
      
      const pRight = gdPlayerX + gdPlayerSize;
      const pLeft = gdPlayerX;
      const pBottom = gdPlayerY + gdPlayerSize;
      const pTop = gdPlayerY;
      
      const oLeft = obs.x;
      const oRight = obs.x + obs.width;
      const oTop = obs.y;
      const oBottom = obs.y + obs.height;

      if (pRight > oLeft && pLeft < oRight && pBottom > oTop && pTop < oBottom) {
        if (obs.type === 'spike') {
          if (pRight - 6 > oLeft && pLeft + 6 < oRight && pBottom > oTop + 6) {
             gdCrashed = true;
          }
        } else if (obs.type === 'block') {
          const prevPBottom = prevPlayerY + gdPlayerSize;
          if (prevPBottom <= oTop + 6 && gdPlayerVelocityY >= 0) {
            gdPlayerY = oTop - gdPlayerSize;
            gdPlayerVelocityY = 0;
            gdIsJumping = false;
            onGround = true;
            gdRotation = Math.round(gdRotation / 90) * 90;
          } else {
            gdCrashed = true;
          }
        }
      }
    });

    if (gdPlayerY >= GD_GROUND_Y - gdPlayerSize) {
      gdPlayerY = GD_GROUND_Y - gdPlayerSize;
      gdPlayerVelocityY = 0;
      gdIsJumping = false;
      onGround = true;
      gdRotation = Math.round(gdRotation / 90) * 90;
    }

    if (!onGround) {
      gdIsJumping = true;
      gdRotation += 5.5;
    }

    if (gdCrashed) {
      if (gdProgress > highscores.geometry) {
        highscores.geometry = gdProgress;
        localStorage.setItem('arcade_geometry_highscore', gdProgress.toString());
        updateHighscoreDisplay('geometry');
      }
      triggerGameOver();
    }

    drawGeometry();
  }

  function drawGeometry() {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (arcadeBgImage.complete) {
      ctx.drawImage(arcadeBgImage, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.fillStyle = '#0a0b10';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    ctx.strokeStyle = 'rgba(20, 23, 36, 0.4)';
    ctx.lineWidth = 1;
    const verticalLinesOffset = gdDistance % 40;
    for (let x = -verticalLinesOffset; x < canvas.width; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, GD_GROUND_Y);
      ctx.stroke();
    }

    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.shadowBlur = 10;
    ctx.shadowColor = '#fff';
    ctx.beginPath();
    ctx.moveTo(0, GD_GROUND_Y);
    ctx.lineTo(canvas.width, GD_GROUND_Y);
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#0b0c16';
    ctx.fillRect(0, GD_GROUND_Y, canvas.width, canvas.height - GD_GROUND_Y);

    gdObstacles.forEach(obs => {
      if (obs.x > canvas.width || obs.x + obs.width < 0) return;

      if (obs.type === 'spike') {
        ctx.fillStyle = '#0a0b10';
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.shadowBlur = 8;
        ctx.shadowColor = '#fff';
        ctx.beginPath();
        ctx.moveTo(obs.x, obs.y + obs.height);
        ctx.lineTo(obs.x + obs.width/2, obs.y);
        ctx.lineTo(obs.x + obs.width, obs.y + obs.height);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else if (obs.type === 'block') {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.shadowBlur = 8;
        ctx.shadowColor = '#fff';
        ctx.fillStyle = 'rgba(0, 50, 200, 0.4)';
        ctx.fillRect(obs.x, obs.y, obs.width, obs.height);
        ctx.strokeRect(obs.x, obs.y, obs.width, obs.height);
        
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(obs.x + obs.width/2, obs.y);
        ctx.lineTo(obs.x + obs.width/2, obs.y + obs.height);
        ctx.moveTo(obs.x, obs.y + obs.height/2);
        ctx.lineTo(obs.x + obs.width, obs.y + obs.height/2);
        ctx.stroke();
      }
    });

    // Draw checkered finish line
    const finishX = (gdLevelLength - gdDistance) + gdPlayerX;
    if (finishX > -100 && finishX < canvas.width + 100) {
      const squareSize = 20;
      for (let y = 0; y < GD_GROUND_Y; y += squareSize) {
        ctx.fillStyle = ((y / squareSize) % 2 === 0) ? '#fff' : '#000';
        ctx.fillRect(finishX, y, squareSize, squareSize);
        ctx.fillStyle = ((y / squareSize) % 2 === 0) ? '#000' : '#fff';
        ctx.fillRect(finishX + squareSize, y, squareSize, squareSize);
      }
    }

    ctx.save();
    ctx.translate(gdPlayerX + gdPlayerSize/2, gdPlayerY + gdPlayerSize/2);
    ctx.rotate((gdRotation * Math.PI) / 180);
    
    ctx.shadowBlur = 10;
    ctx.shadowColor = '#39ff14';
    ctx.fillStyle = '#39ff14';
    ctx.fillRect(-gdPlayerSize/2, -gdPlayerSize/2, gdPlayerSize, gdPlayerSize);
    
    ctx.fillStyle = '#0a0b10';
    ctx.fillRect(-gdPlayerSize/2 + 4, -gdPlayerSize/2 + 4, gdPlayerSize - 8, gdPlayerSize - 8);
    ctx.fillStyle = '#39ff14';
    ctx.fillRect(-gdPlayerSize/2 + 8, -gdPlayerSize/2 + 8, gdPlayerSize - 16, gdPlayerSize - 16);
    
    ctx.fillStyle = '#a8ff00';
    ctx.fillRect(-gdPlayerSize/2 + 12, -gdPlayerSize/2 + 12, gdPlayerSize - 24, gdPlayerSize - 24);
    
    ctx.restore();
    ctx.shadowBlur = 0;
  }

  // --- GAME 3: CYBER BRICK BREAKER ---
  let paddleX = 195;
  let paddleWidth = 90;
  const paddleHeight = 12;
  const paddleY = 440;
  let ballX = 240;
  let ballY = 300;
  let ballDx = 3.2;
  let ballDy = -4;
  const ballRadius = 7;
  let bricksList: {x: number, y: number, active: boolean}[] = [];
  let brickRows = 4;
  const brickCols = 7;
  const brickWidth = 60;
  const brickHeight = 16;
  const brickOffsetLeft = 12;
  const brickOffsetTop = 60;
  const brickPadding = 6;
  let bricksScore = 0;

  function initBricks() {
    paddleX = 195;
    ballX = 240;
    ballY = 300;
    bricksScore = 0;
    bricksList = [];
    
    // Level scaling parameter settings
    if (gameLevel === 1) {
      brickRows = 2;
      ballDx = 2.8 * (Math.random() > 0.5 ? 1 : -1);
      ballDy = -3.4;
      paddleWidth = 100;
    } else if (gameLevel === 2) {
      brickRows = 3;
      ballDx = 3.4 * (Math.random() > 0.5 ? 1 : -1);
      ballDy = -4.0;
      paddleWidth = 85;
    } else if (gameLevel === 3) {
      brickRows = 4;
      ballDx = 4.2 * (Math.random() > 0.5 ? 1 : -1);
      ballDy = -4.6;
      paddleWidth = 70; // Shorter paddle
    }
    
    for (let r = 0; r < brickRows; r++) {
      for (let c = 0; c < brickCols; c++) {
        bricksList.push({
          x: c * (brickWidth + brickPadding) + brickOffsetLeft,
          y: r * (brickHeight + brickPadding) + brickOffsetTop,
          active: true
        });
      }
    }
  }

  function stepBricks() {
    if (gameWaitingToStart) {
      drawBricks();
      return;
    }
    if (!gameRunning) return;

    if (keys['KeyA'] || keys['ArrowLeft']) {
      paddleX = Math.max(0, paddleX - 6.5);
    }
    if (keys['KeyD'] || keys['ArrowRight']) {
      paddleX = Math.min(canvas.width - paddleWidth, paddleX + 6.5);
    }

    ballX += ballDx;
    ballY += ballDy;

    if (ballX - ballRadius < 0 || ballX + ballRadius > canvas.width) {
      ballDx = -ballDx;
    }
    if (ballY - ballRadius < 0) {
      ballDy = -ballDy;
    }

    if (ballY + ballRadius > paddleY && ballY - ballRadius < paddleY + paddleHeight) {
      if (ballX > paddleX && ballX < paddleX + paddleWidth) {
        ballDy = -Math.abs(ballDy);
        const hitOffset = (ballX - (paddleX + paddleWidth / 2)) / (paddleWidth / 2);
        ballDx = hitOffset * 4.5;
      }
    }

    if (ballY + ballRadius > canvas.height) {
      if (bricksScore > highscores.bricks) {
        highscores.bricks = bricksScore;
        localStorage.setItem('arcade_bricks_highscore', bricksScore.toString());
        updateHighscoreDisplay('bricks');
      }
      triggerGameOver();
      return;
    }

    let allBricksCleared = true;
    bricksList.forEach(brick => {
      if (brick.active) {
        allBricksCleared = false;
        if (ballX + ballRadius > brick.x &&
            ballX - ballRadius < brick.x + brickWidth &&
            ballY + ballRadius > brick.y &&
            ballY - ballRadius < brick.y + brickHeight) {
          brick.active = false;
          ballDy = -ballDy;
          bricksScore += 10;
          if (scoreEl) scoreEl.textContent = bricksScore.toString();
          if (bricksScore > highscores.bricks) {
            highscores.bricks = bricksScore;
            localStorage.setItem('arcade_bricks_highscore', bricksScore.toString());
            updateHighscoreDisplay('bricks');
          }
        }
      }
    });

    if (allBricksCleared) {
      if (gameLevel < 3) {
        advanceToNextLevel();
      } else {
        triggerGameWin();
      }
    }

    drawBricks();
  }

  function drawBricks() {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (arcadeBgImage.complete) {
      ctx.drawImage(arcadeBgImage, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.fillStyle = '#0a0b10';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    bricksList.forEach((brick, index) => {
      if (brick.active) {
        const row = Math.floor(index / brickCols);
        let color = '#ff007f';
        if (row === 1) color = '#7f00ff';
        else if (row === 2) color = '#00f0ff';
        else if (row === 3) color = '#39ff14';
        
        ctx.fillStyle = color;
        ctx.fillRect(brick.x, brick.y, brickWidth, brickHeight);
      }
    });

    ctx.fillStyle = '#6d9eeb';
    ctx.shadowBlur = 10;
    ctx.shadowColor = '#6d9eeb';
    ctx.fillRect(paddleX, paddleY, paddleWidth, paddleHeight);

    ctx.fillStyle = '#ffffff';
    ctx.shadowBlur = 8;
    ctx.shadowColor = '#ffffff';
    ctx.beginPath();
    ctx.arc(ballX, ballY, ballRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
  }

  // --- GAME 4: NEON PONG ARENA ---
  let pongPaddleLeftY = 200;
  let pongPaddleRightY = 200;
  const pongPaddleHeight = 80;
  const pongPaddleWidth = 8;
  let pongBallX = 240;
  let pongBallY = 240;
  let pongBallDx = 4.8;
  let pongBallDy = 2.0;
  const pongBallRadius = 7;
  let pongScore = 0;

  function initPong() {
    pongPaddleLeftY = 200;
    pongPaddleRightY = 200;
    pongBallX = 240;
    pongBallY = 240;
    pongBallDx = 4.8 * (Math.random() > 0.5 ? 1 : -1);
    pongBallDy = (Math.random() * 2 - 1) * 2;
    pongScore = 0;
  }

  function stepPong() {
    if (gameWaitingToStart) {
      drawPong();
      return;
    }
    if (!gameRunning) return;

    if (keys['KeyW'] || keys['ArrowUp']) {
      pongPaddleLeftY = Math.max(0, pongPaddleLeftY - 6.5);
    }
    if (keys['KeyS'] || keys['ArrowDown']) {
      pongPaddleLeftY = Math.min(canvas.height - pongPaddleHeight, pongPaddleLeftY + 6.5);
    }

    // AI speed scales by level (Level 1: 3.2, Level 2: 4.3, Level 3: 5.4)
    const paddleSpeedLimit = gameLevel === 1 ? 3.2 : (gameLevel === 2 ? 4.3 : 5.4);
    const aiTarget = pongBallY - pongPaddleHeight / 2;
    const diff = aiTarget - pongPaddleRightY;
    if (Math.abs(diff) > 2) {
      pongPaddleRightY += Math.sign(diff) * Math.min(Math.abs(diff), paddleSpeedLimit);
    }

    pongBallX += pongBallDx;
    pongBallY += pongBallDy;

    if (pongBallY - pongBallRadius < 0 || pongBallY + pongBallRadius > canvas.height) {
      pongBallDy = -pongBallDy;
    }

    // Player left paddle bounce (X boundary is 20)
    if (pongBallX - pongBallRadius < 20 && pongBallX + pongBallRadius > 12) {
      if (pongBallY > pongPaddleLeftY && pongBallY < pongPaddleLeftY + pongPaddleHeight) {
        pongBallDx = Math.abs(pongBallDx) * 1.05;
        const hitOffset = (pongBallY - (pongPaddleLeftY + pongPaddleHeight / 2)) / (pongPaddleHeight / 2);
        pongBallDy = hitOffset * 4.0;
        
        pongScore += 1;
        if (scoreEl) scoreEl.textContent = pongScore.toString();
        if (pongScore > highscores.pong) {
          highscores.pong = pongScore;
          localStorage.setItem('arcade_pong_highscore', pongScore.toString());
          updateHighscoreDisplay('pong');
        }

        // Pong Level progression target checks (Lvl 1: 3 pts, Lvl 2: 4 pts, Lvl 3: 5 pts)
        const targetPoints = gameLevel === 1 ? 3 : (gameLevel === 2 ? 4 : 5);
        if (pongScore >= targetPoints) {
          if (gameLevel < 3) {
            advanceToNextLevel();
          } else {
            triggerGameWin();
          }
          return;
        }
      }
    }

    // CPU right paddle bounce (X boundary is 460)
    if (pongBallX + pongBallRadius > 460 && pongBallX - pongBallRadius < 468) {
      if (pongBallY > pongPaddleRightY && pongBallY < pongPaddleRightY + pongPaddleHeight) {
        pongBallDx = -Math.abs(pongBallDx) * 1.05;
        const hitOffset = (pongBallY - (pongPaddleRightY + pongPaddleHeight / 2)) / (pongPaddleHeight / 2);
        pongBallDy = hitOffset * 4.0;
      }
    }

    if (pongBallX - pongBallRadius < 0) {
      triggerGameOver();
      return;
    }

    if (pongBallX + pongBallRadius > canvas.width) {
      pongBallX = 240;
      pongBallY = 240;
      pongBallDx = -4.0;
      pongBallDy = (Math.random() * 2 - 1) * 2;
    }

    drawPong();
  }

  function drawPong() {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (arcadeBgImage.complete) {
      ctx.drawImage(arcadeBgImage, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.fillStyle = '#0a0b10';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    ctx.strokeStyle = 'rgba(20, 23, 36, 0.4)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(canvas.width / 2, 0);
    ctx.lineTo(canvas.width / 2, canvas.height);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#6d9eeb';
    ctx.shadowBlur = 10;
    ctx.shadowColor = '#6d9eeb';
    ctx.fillRect(12, pongPaddleLeftY, pongPaddleWidth, pongPaddleHeight);

    ctx.fillStyle = '#f25c54';
    ctx.shadowBlur = 10;
    ctx.shadowColor = '#f25c54';
    ctx.fillRect(460, pongPaddleRightY, pongPaddleWidth, pongPaddleHeight);

    ctx.fillStyle = '#ffffff';
    ctx.shadowBlur = 8;
    ctx.shadowColor = '#ffffff';
    ctx.beginPath();
    ctx.arc(pongBallX, pongBallY, pongBallRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
  }

  // --- GENERAL OVERLAYS & CONTROLS ---

  function triggerGameOver() {
    gameRunning = false;
    if (gameLoopInterval) clearInterval(gameLoopInterval);

    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = 'rgba(10, 11, 16, 0.88)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#f25c54';
    ctx.font = 'bold 22px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowBlur = 15;
    ctx.shadowColor = '#f25c54';
    ctx.fillText('GAME OVER', canvas.width / 2, canvas.height / 2 - 20);
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#6d9eeb';
    ctx.font = '11px monospace';
    ctx.fillText('Press SPACE to Restart', canvas.width / 2, canvas.height / 2 + 15);
  }

  function triggerGameWin() {
    gameRunning = false;
    if (gameLoopInterval) clearInterval(gameLoopInterval);

    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = 'rgba(10, 11, 16, 0.94)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Cyber Hologram Reward Badge border
    ctx.strokeStyle = '#39ff14';
    ctx.lineWidth = 3;
    ctx.shadowBlur = 20;
    ctx.shadowColor = '#39ff14';
    ctx.strokeRect(80, 80, canvas.width - 160, canvas.height - 200);

    // Glowing Star Badge graphic box background
    ctx.fillStyle = 'rgba(57, 255, 20, 0.08)';
    ctx.fillRect(80, 80, canvas.width - 160, canvas.height - 200);

    ctx.fillStyle = '#39ff14';
    ctx.font = 'bold 22px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🏆 GAME COMPLETED!', canvas.width / 2, 120);

    ctx.fillStyle = '#82b1ff';
    ctx.font = 'bold 13px monospace';
    ctx.fillText('REWARD UNLOCKED:', canvas.width / 2, 170);

    ctx.fillStyle = '#ffffff';
    ctx.font = '15px monospace';
    ctx.fillText('★ SUPREME CYBER NAVIGATOR ★', canvas.width / 2, 205);

    ctx.fillStyle = '#ff007f';
    ctx.font = 'bold 12px monospace';
    ctx.shadowColor = '#ff007f';
    ctx.fillText("Code 'NEON_GRAVITY' Unlocked!", canvas.width / 2, 245);
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px monospace';
    ctx.fillText('Enter in Terax Terminal for Secret Theme', canvas.width / 2, 270);

    ctx.fillStyle = '#6d9eeb';
    ctx.font = '11px monospace';
    ctx.fillText('Press SPACE to Restart Game', canvas.width / 2, 330);
  }

  // General keyboard listeners
  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;

    if (gameContainer && gameContainer.style.display !== 'none' && !gameRunning) {
      if (e.code === 'Space') {
        e.preventDefault();
        if (activeGame) launchGame(activeGame);
      }
    }

    if (activeGame) {
      if (activeGame === 'snake' && gameRunning) {
        switch (e.key) {
          case 'ArrowUp':
            if (snakeDx !== 0 || snakeDy !== 1) { nextSnakeDx = 0; nextSnakeDy = -1; }
            break;
          case 'ArrowDown':
            if (snakeDx !== 0 || snakeDy !== -1) { nextSnakeDx = 0; nextSnakeDy = 1; }
            break;
          case 'ArrowLeft':
            if (snakeDx !== 1 || snakeDy !== 0) { nextSnakeDx = -1; nextSnakeDy = 0; }
            break;
          case 'ArrowRight':
            if (snakeDx !== -1 || snakeDy !== 0) { nextSnakeDx = 1; nextSnakeDy = 0; }
            break;
        }
      }

      if (e.code === 'Escape') {
        e.preventDefault();
        stopSnakeGame();
      }
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
  });

  canvas?.addEventListener('mousedown', () => {
    keys['click'] = true;
  });
  canvas?.addEventListener('mouseup', () => {
    keys['click'] = false;
  });
  canvas?.addEventListener('touchstart', (e) => {
    keys['click'] = true;
    e.preventDefault();
  }, { passive: false });
  canvas?.addEventListener('touchend', () => {
    keys['click'] = false;
  });

  initAttachments();
});
