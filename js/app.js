/**
 * DualScreen DS Emulator — Main Application Controller
 * Manages:
 *   - Distinct PC Studio UI & Mobile Handheld UI (with live zero-reload viewport tracking!)
 *   - ROM upload (.nds / .dsi / .zip), NDS header + 32x32 icon parsing, IndexedDB library
 *   - Auto-synced battery saves, portable .sav/.srm download, .sav/.srm/.dsv import
 *   - 3 Save State slots + .state file export/import
 *   - Core switching (desmume2015, desmume, melonds) & optional BIOS file management
 */

import { EmulatorEngine } from "./emulator-engine.js";
import {
  parseNdsHeader,
  normalizeSaveToRaw,
  getBaseSaveName,
  triggerDownload,
  formatBytes,
  formatTimeAgo
} from "./save-utils.js";
import {
  saveRomMeta,
  listRomMeta,
  deleteRomEntry,
  cacheRomFile,
  getCachedRomFile,
  saveBatterySave,
  getBatterySave,
  saveStateSlot,
  getStateSlot,
  listStateSlots,
  saveBiosFile,
  listBiosFiles,
  getBiosMap,
  deleteBiosFile,
  getCheats,
  saveCheats,
  loadPrefs,
  savePrefs
} from "./storage.js";
import {
  normalizeCheatCode,
  formatCheatPreview,
  parseCheatFile,
  exportCheatsToCht
} from "./cheats-utils.js";
import {
  DS_ACTION_DEFS,
  SHORTCUT_ACTION_DEFS,
  KEYMAP_PRESETS,
  loadKeymap,
  saveKeymap,
  resetKeymap,
  formatKeyCode,
  createLiveKeyController
} from "./keymap.js";
import { bindMobileControls } from "./ui-mobile.js";
import { bindGlobalDropZone } from "./ui-desktop.js";

// ---------- App State ----------
const state = {
  prefs: loadPrefs(),
  activeMode: "desktop", // resolved: "desktop" | "mobile"
  currentRom: null,      // parsed header metadata
  currentRomFile: null,  // File / Blob reference
  pendingImportSave: null, // raw Uint8Array to pre-load before ROM boot
  isRunning: false,
  isPaused: false,
  isFastForward: false,
  lastSaveAt: null,
  lastSaveSize: 0,
  fps: 0,
  library: [],
  slots: [],
  biosList: [],
  cheats: [],
  editingCheatId: null,
  keymap: loadKeymap(),
  capturingActionKey: null,
  pendingStateImportSlot: null,
  pendingBiosTargetName: null,
  pendingResumeRomId: null
};

const GLOBAL_CHEATS_KEY = "__global__";

const SCREEN_LAYOUT_DEFS = [
  {
    id: "top/bottom",
    label: "Top / Bottom",
    diagram: `<div class="layout-diagram col"><div class="scr scr-t" style="width:26px;height:13px">T</div><div class="scr scr-b" style="width:26px;height:13px">B</div></div>`
  },
  {
    id: "bottom/top",
    label: "Bottom / Top",
    diagram: `<div class="layout-diagram col"><div class="scr scr-b" style="width:26px;height:13px">B</div><div class="scr scr-t" style="width:26px;height:13px">T</div></div>`
  },
  {
    id: "left/right",
    label: "Left / Right",
    diagram: `<div class="layout-diagram"><div class="scr scr-t" style="width:24px;height:18px">T</div><div class="scr scr-b" style="width:24px;height:18px">B</div></div>`
  },
  {
    id: "right/left",
    label: "Right / Left",
    diagram: `<div class="layout-diagram"><div class="scr scr-b" style="width:24px;height:18px">B</div><div class="scr scr-t" style="width:24px;height:18px">T</div></div>`
  },
  {
    id: "hybrid/top",
    label: "Big Top L + Bot R",
    diagram: `<div class="layout-diagram"><div class="scr scr-t" style="width:33px;height:25px">T</div><div class="scr scr-b" style="width:16px;height:12px;align-self:flex-end">B</div></div>`
  },
  {
    id: "hybrid/bottom",
    label: "Big Bot L + Top R",
    diagram: `<div class="layout-diagram"><div class="scr scr-b" style="width:33px;height:25px">B</div><div class="scr scr-t" style="width:16px;height:12px;align-self:flex-start">T</div></div>`
  },
  {
    id: "hybrid/top-both",
    label: "Hybrid Top (Both)",
    diagram: `<div class="layout-diagram"><div class="scr scr-t" style="width:33px;height:25px">T</div><div class="layout-mini-col"><div class="scr scr-t" style="width:16px;height:12px">t</div><div class="scr scr-b" style="width:16px;height:12px">b</div></div></div>`
  },
  {
    id: "hybrid/bottom-both",
    label: "Hybrid Bot (Both)",
    diagram: `<div class="layout-diagram"><div class="scr scr-b" style="width:33px;height:25px">B</div><div class="layout-mini-col"><div class="scr scr-t" style="width:16px;height:12px">t</div><div class="scr scr-b" style="width:16px;height:12px">b</div></div></div>`
  },
  {
    id: "top only",
    label: "Top Only",
    diagram: `<div class="layout-diagram"><div class="scr scr-t" style="width:38px;height:26px">T</div></div>`
  },
  {
    id: "bottom only",
    label: "Bottom Only",
    diagram: `<div class="layout-diagram"><div class="scr scr-b" style="width:38px;height:26px">B</div></div>`
  },
  {
    id: "quick switch",
    label: "Quick Switch",
    diagram: `<div class="layout-diagram"><div class="scr scr-t" style="width:36px;height:25px">T⇄B</div></div>`
  }
];

// Persistent single iframe host positioned over whichever shell's screen mount is active!
// That way switching PC ↔ Mobile UI or rotating phone NEVER restarts your running game.
const emuHost = document.getElementById("emulator-host");
const engine = new EmulatorEngine(emuHost, {
  onCoreReady: () => toast(`Loading ${coreLabel(state.prefs.core)} core…`, "info"),
  onStarted: () => {
    state.isRunning = true;
    state.isPaused = false;
    updateRunningChrome();
    syncHostBounds();
    refreshStateSlots();
    if (state.cheats.length > 0) {
      engine.applyCheats(state.cheats);
    }
    toast(`${state.currentRom?.displayTitle || "Game"} booted!`, "success");
  },
  onSaveLoadedOnBoot: () => {
    toast("Your saved journey was loaded automatically!", "success");
  },
  onAutoSave: async (bytes) => {
    if (!state.currentRom || !bytes || !bytes.length) return;
    const rec = await saveBatterySave(
      state.currentRom.romId,
      bytes,
      `${getBaseSaveName(state.currentRom.fileName)}.sav`,
      "autosave"
    );
    state.lastSaveAt = rec.updatedAt;
    state.lastSaveSize = rec.sizeBytes;
    updateSaveStatusUI();
  },
  onTelemetry: (t) => {
    state.fps = t.fps || 0;
    const fpsText = state.isPaused ? "PAUSED" : `${state.fps} FPS${state.isFastForward ? " · FF" : ""}`;
    setText("pc-fps-label", fpsText);
    setText("mob-fps-label", state.isPaused ? "II" : `${state.fps} FPS`);
  },
  onPauseState: (paused) => {
    state.isPaused = paused;
    updatePauseUI();
  },
  onError: (msg) => {
    toast(msg || "Emulator error", "error", 5500);
  }
});

// ---------- Helpers ----------
function $(id) { return document.getElementById(id); }
function setText(id, val) { const el = $(id); if (el) el.textContent = val; }

function coreLabel(core) {
  if (core === "melonds") return "melonDS";
  if (core === "desmume") return "DeSmuME";
  return "DeSmuME 2015";
}

function toast(message, kind = "info", duration = 3000) {
  const wrap = $("toast-container");
  if (!wrap) return;
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = message;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.2s ease";
    setTimeout(() => el.remove(), 220);
  }, duration);
}

function detectIsMobileDevice() {
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const narrow = window.innerWidth <= 860;
  const uaMobile = /Android|iPhone|iPad|iPod|Mobile|Silk/i.test(navigator.userAgent);
  return narrow || (coarse && uaMobile);
}

function resolveUiMode() {
  if (state.prefs.uiMode === "desktop") return "desktop";
  if (state.prefs.uiMode === "mobile") return "mobile";
  return detectIsMobileDevice() ? "mobile" : "desktop";
}

function applyUiMode() {
  const mode = resolveUiMode();
  state.activeMode = mode;
  document.body.classList.toggle("mode-desktop", mode === "desktop");
  document.body.classList.toggle("mode-mobile", mode === "mobile");

  // Sync segmented mode buttons
  document.querySelectorAll("[data-ui-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-ui-mode") === state.prefs.uiMode);
  });

  // Ensure inspector visibility state on desktop
  $("pc-inspector")?.classList.toggle("collapsed", !state.prefs.inspectorOpen);
  $("pc-btn-inspector")?.classList.toggle("active", !!state.prefs.inspectorOpen);

  syncHostBounds();
}

// Rotates the whole emulator frame with CSS (so touch/stylus coords stay correct,
// since the browser maps pointer events through the transform into the iframe).
function applyHostRotation(w, h, left, top) {
  const deg = Number(state.prefs.rotation) || 0;
  const turned = deg === 90 || deg === 270;
  const bw = turned ? h : w; // pre-rotation box is swapped for 90/270
  const bh = turned ? w : h;
  emuHost.style.width = `${bw}px`;
  emuHost.style.height = `${bh}px`;
  emuHost.style.left = `${left + (w - bw) / 2}px`;
  emuHost.style.top = `${top + (h - bh) / 2}px`;
  emuHost.style.transformOrigin = "50% 50%";
  emuHost.style.transform = deg ? `rotate(${deg}deg)` : "";
}

function syncHostBounds() {
  if (!emuHost) return;
  if (!state.currentRom) {
    emuHost.classList.add("hidden");
    return;
  }
  const target = state.activeMode === "mobile" ? $("mob-screen-mount") : $("pc-screen-mount");
  if (!target) return;
  const rect = target.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) {
    emuHost.classList.add("hidden");
    return;
  }
  emuHost.classList.remove("hidden");
  if (document.fullscreenElement && state.activeMode === "desktop") {
    // Desktop fullscreen: game fills the whole screen
    emuHost.style.position = "fixed";
    emuHost.style.borderRadius = "0px";
    emuHost.style.zIndex = "9000";
    applyHostRotation(window.innerWidth, window.innerHeight, 0, 0);
    return;
  }
  emuHost.style.position = "fixed";
  applyHostRotation(rect.width, rect.height, rect.left, rect.top);
  emuHost.style.borderRadius = state.activeMode === "desktop" ? "10px" : "0px";
  emuHost.style.zIndex = state.activeMode === "mobile" ? "10" : "12";
}

function renderIconHtml(iconDataUrl, gameCode) {
  if (iconDataUrl) {
    return `<img class="cart-icon" src="${iconDataUrl}" alt="" />`;
  }
  const label = (gameCode || "DS").slice(0, 3).toUpperCase();
  return `<div class="cart-icon cart-icon-fallback">${escapeHtml(label)}</div>`;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ---------- ROM Launching & Lifecycle ----------
async function handleRomSelected(file, preloadSave = null) {
  if (!file) return;
  if (!/\.(nds|dsi|zip|7z)$/i.test(file.name)) {
    toast("Please choose a .nds, .dsi, or .zip DS ROM file.", "warn");
    return;
  }

  toast(`Reading ${file.name}…`, "info");
  const meta = await parseNdsHeader(file);

  // Check if there is an existing auto-saved battery save in IndexedDB
  const existingSave = await getBatterySave(meta.romId);
  let initialSaveBytes = preloadSave || state.pendingImportSave || null;
  state.pendingImportSave = null;

  if (!initialSaveBytes && existingSave && existingSave.bytes && existingSave.bytes.length) {
    initialSaveBytes = new Uint8Array(existingSave.bytes);
    state.lastSaveAt = existingSave.updatedAt;
    state.lastSaveSize = existingSave.sizeBytes;
  } else if (initialSaveBytes) {
    state.lastSaveAt = Date.now();
    state.lastSaveSize = initialSaveBytes.length;
    await saveBatterySave(meta.romId, initialSaveBytes, `${getBaseSaveName(meta.fileName)}.sav`, "import");
  } else {
    state.lastSaveAt = null;
    state.lastSaveSize = 0;
  }

  // Persist metadata & optional cached ROM blob for instant resume
  let isCached = false;
  if (state.prefs.cacheRoms && file.size <= 620 * 1024 * 1024) {
    isCached = await cacheRomFile(meta.romId, file);
  }
  await saveRomMeta({ ...meta, cached: isCached });

  state.currentRom = meta;
  state.currentRomFile = file;
  state.isRunning = false;
  state.isPaused = false;
  state.isFastForward = false;

  // Toggle Home -> Active Console in both shells
  updateRunningChrome();
  await refreshLibrary();
  await refreshStateSlots();
  await refreshCheats();

  // Boot isolated emulator core
  const biosFiles = await getBiosMap();
  syncHostBounds();
  requestAnimationFrame(syncHostBounds);
  setTimeout(syncHostBounds, 120);

  engine.boot({
    romFile: file,
    romName: meta.fileName,
    gameId: meta.romId,
    core: state.prefs.core,
    layout: state.prefs.layout,
    hybridRatio: state.prefs.hybridRatio,
    screenGap: state.prefs.screenGap,
    rotation: 0,
    volume: state.prefs.volume,
    muted: state.prefs.muted,
    fastForwardRatio: state.prefs.fastForwardRatio,
    smoothVideo: state.prefs.smoothVideo,
    frameskip: state.prefs.frameskip,
    initialSaveBytes,
    initialCheats: state.cheats,
    biosFiles
  });
}

async function resumeFromLibrary(romId) {
  const cached = await getCachedRomFile(romId);
  if (cached) {
    await handleRomSelected(cached);
    return;
  }
  // If ROM wasn't cached (too large or caching disabled), prompt user to re-select it
  state.pendingResumeRomId = romId;
  toast("Select the .nds file to resume with your saved progress!", "info", 3800);
  $("rom-file-input")?.click();
}

async function exitCurrentGame() {
  if (!state.currentRom) return;
  await persistCurrentSaveNow("exit-autosave");
  engine.destroy();
  state.currentRom = null;
  state.currentRomFile = null;
  state.isRunning = false;
  state.isPaused = false;
  state.isFastForward = false;
  updateRunningChrome();
  syncHostBounds();
  await refreshLibrary();
  await refreshCheats();
}

async function restartWithCore(newCore) {
  state.prefs = savePrefs({ core: newCore });
  syncPrefsUI();
  if (!state.currentRom || !state.currentRomFile) {
    toast(`Default core set to ${coreLabel(newCore)}`, "success");
    return;
  }
  toast(`Switching to ${coreLabel(newCore)}…`, "info");
  const liveSave = await persistCurrentSaveNow("core-switch");
  const biosFiles = await getBiosMap();
  engine.boot({
    romFile: state.currentRomFile,
    romName: state.currentRom.fileName,
    gameId: state.currentRom.romId,
    core: newCore,
    layout: state.prefs.layout,
    hybridRatio: state.prefs.hybridRatio,
    screenGap: state.prefs.screenGap,
    rotation: 0,
    volume: state.prefs.volume,
    muted: state.prefs.muted,
    fastForwardRatio: state.prefs.fastForwardRatio,
    smoothVideo: state.prefs.smoothVideo,
    frameskip: state.prefs.frameskip,
    initialSaveBytes: liveSave || (await getBatterySave(state.currentRom.romId))?.bytes || null,
    initialCheats: state.cheats,
    biosFiles
  });
}

// ---------- Save File Export / Import (.sav / .srm / .dsv) ----------
async function persistCurrentSaveNow(source = "manual") {
  if (!state.currentRom) return null;
  const bytes = engine.getSaveBytes();
  if (!bytes || !bytes.length) return null;
  const rec = await saveBatterySave(
    state.currentRom.romId,
    bytes,
    `${getBaseSaveName(state.currentRom.fileName)}.sav`,
    source
  );
  state.lastSaveAt = rec.updatedAt;
  state.lastSaveSize = rec.sizeBytes;
  updateSaveStatusUI();
  return bytes;
}

async function downloadSaveFile(ext = "sav") {
  if (!state.currentRom) {
    toast("Load a game first (or download a backup from Recent Library).", "warn");
    return;
  }
  let bytes = engine.getSaveBytes();
  if (!bytes || !bytes.length) {
    const stored = await getBatterySave(state.currentRom.romId);
    bytes = stored?.bytes || null;
  }
  if (!bytes || !bytes.length) {
    toast("No in-game save yet! Save inside the game (e.g. Pokémon Menu → Save) first.", "warn", 4200);
    return;
  }
  await saveBatterySave(
    state.currentRom.romId,
    bytes,
    `${getBaseSaveName(state.currentRom.fileName)}.sav`,
    "download-backup"
  );
  state.lastSaveAt = Date.now();
  state.lastSaveSize = bytes.length;
  updateSaveStatusUI();

  const fileName = `${getBaseSaveName(state.currentRom.fileName)}.${ext}`;
  triggerDownload(bytes, fileName);
  toast(`Downloaded ${fileName} (${formatBytes(bytes.length)})`, "success");
}

async function downloadLibrarySave(romId, fileName) {
  const rec = await getBatterySave(romId);
  if (!rec || !rec.bytes || !rec.bytes.length) {
    toast("No battery save stored for this ROM yet.", "warn");
    return;
  }
  const outName = `${getBaseSaveName(fileName)}.sav`;
  triggerDownload(rec.bytes, outName);
  toast(`Downloaded ${outName} (${formatBytes(rec.bytes.length)})`, "success");
}

async function handleSaveFileImport(file) {
  if (!file) return;
  const buf = await file.arrayBuffer();
  const { bytes, convertedFrom } = normalizeSaveToRaw(new Uint8Array(buf), file.name);
  if (!bytes.length) {
    toast("Selected save file is empty.", "error");
    return;
  }

  if (!state.currentRom) {
    state.pendingImportSave = bytes;
    toast(
      `Staged ${file.name} (${formatBytes(bytes.length)})${convertedFrom ? " · converted from .dsv" : ""}. Now load your ROM!`,
      "success",
      4500
    );
    return;
  }

  await saveBatterySave(
    state.currentRom.romId,
    bytes,
    `${getBaseSaveName(state.currentRom.fileName)}.sav`,
    "import"
  );
  state.lastSaveAt = Date.now();
  state.lastSaveSize = bytes.length;
  updateSaveStatusUI();

  if (state.isRunning) {
    const ok = engine.injectSaveBytes(bytes, true);
    if (ok) {
      toast(
        `Imported ${file.name}${convertedFrom ? ` (${convertedFrom})` : ""} — rebooted game to load your save!`,
        "success",
        4200
      );
    } else {
      toast("Save stored in browser; press Reset to load it.", "warn");
    }
  }
}

// ---------- Save States (Slots 1–3 + .state files) ----------
async function refreshStateSlots() {
  if (!state.currentRom) {
    state.slots = [];
  } else {
    state.slots = await listStateSlots(state.currentRom.romId);
  }
  renderStateSlots();
}

async function quickSaveToSlot(slot) {
  if (!state.currentRom || !state.isRunning) {
    toast("Start a game before saving a state.", "warn");
    return;
  }
  const bytes = engine.getStateBytes();
  if (!bytes || !bytes.length) {
    toast("Could not capture save state right now.", "error");
    return;
  }
  await saveStateSlot(state.currentRom.romId, slot, bytes);
  await refreshStateSlots();
  toast(`Saved state to Slot ${slot} (${formatBytes(bytes.length)})`, "success");
}

async function quickLoadFromSlot(slot) {
  if (!state.currentRom || !state.isRunning) {
    toast("Start a game before loading a state.", "warn");
    return;
  }
  const rec = await getStateSlot(state.currentRom.romId, slot);
  if (!rec || !rec.bytes) {
    toast(`Slot ${slot} is empty.`, "warn");
    return;
  }
  const ok = engine.loadStateBytes(rec.bytes);
  toast(ok ? `Loaded state from Slot ${slot}` : `Failed to load Slot ${slot}`, ok ? "success" : "error");
}

async function exportStateSlot(slot) {
  if (!state.currentRom) return;
  const rec = await getStateSlot(state.currentRom.romId, slot);
  if (!rec || !rec.bytes) {
    toast(`Slot ${slot} is empty.`, "warn");
    return;
  }
  const name = `${getBaseSaveName(state.currentRom.fileName)}-slot${slot}.state`;
  triggerDownload(rec.bytes, name);
  toast(`Exported ${name}`, "success");
}

async function handleStateFileImport(file) {
  if (!file || !state.currentRom) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const slot = state.pendingStateImportSlot || 1;
  state.pendingStateImportSlot = null;
  await saveStateSlot(state.currentRom.romId, slot, bytes);
  await refreshStateSlots();
  if (state.isRunning) {
    engine.loadStateBytes(bytes);
    toast(`Imported & loaded save state into Slot ${slot}!`, "success");
  }
}

// ---------- BIOS Management (Optional for melonDS) ----------
async function refreshBiosList() {
  state.biosList = await listBiosFiles();
  renderBiosList();
}

async function handleBiosUpload(files) {
  const expected = ["bios7.bin", "bios9.bin", "firmware.bin"];
  let savedCount = 0;
  for (const file of files) {
    const lower = file.name.toLowerCase();
    let target = state.pendingBiosTargetName;
    if (!target) {
      target = expected.find((n) => lower.includes(n.replace(".bin", ""))) || file.name;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    await saveBiosFile(target, bytes);
    savedCount++;
    state.pendingBiosTargetName = null;
  }
  await refreshBiosList();
  if (savedCount) {
    toast(`Saved ${savedCount} BIOS file${savedCount > 1 ? "s" : ""} locally! Re-boot melonDS to apply.`, "success", 3800);
  }
}

// ---------- Cheats Manager (per ROM, or global staging when no ROM is loaded) ----------
function currentCheatsKey() {
  return state.currentRom ? state.currentRom.romId : GLOBAL_CHEATS_KEY;
}

async function refreshCheats() {
  const key = currentCheatsKey();
  state.cheats = await getCheats(key);
  renderCheats();
}

async function persistAndSyncCheats(nextList, message) {
  state.cheats = await saveCheats(currentCheatsKey(), nextList);
  renderCheats();
  if (state.isRunning) {
    engine.applyCheats(state.cheats);
  }
  if (message) toast(message, "success", 2200);
}

async function addOrUpdateCheat(nameInput, codeRaw, enableImmediately = true) {
  const normalized = normalizeCheatCode(codeRaw);
  if (!normalized) {
    toast("Please paste a valid cheat code first.", "warn");
    return false;
  }
  const name = (nameInput || "").trim() || `Cheat ${state.cheats.length + 1}`;
  let next = [...state.cheats];

  if (state.editingCheatId) {
    const idx = next.findIndex((c) => c.id === state.editingCheatId);
    if (idx !== -1) {
      next[idx] = { ...next[idx], name, code: normalized };
      state.editingCheatId = null;
      const addBtn = $("pc-btn-add-cheat");
      if (addBtn) addBtn.textContent = "Add Cheat";
      await persistAndSyncCheats(next, `Updated "${name}"`);
      return true;
    }
    state.editingCheatId = null;
  }

  next.push({
    id: `cht-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    code: normalized,
    enabled: !!enableImmediately
  });
  await persistAndSyncCheats(
    next,
    state.isRunning ? `Added & applied "${name}"` : `Saved "${name}"`
  );
  return true;
}

async function toggleCheat(id) {
  const next = state.cheats.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c));
  const target = next.find((c) => c.id === id);
  await persistAndSyncCheats(
    next,
    target ? `${target.name}: ${target.enabled ? "ON" : "OFF"}` : null
  );
}

async function deleteCheat(id) {
  const next = state.cheats.filter((c) => c.id !== id);
  if (state.editingCheatId === id) {
    state.editingCheatId = null;
    const addBtn = $("pc-btn-add-cheat");
    if (addBtn) addBtn.textContent = "Add Cheat";
  }
  await persistAndSyncCheats(next, "Cheat removed.");
}

function startEditCheat(id) {
  const item = state.cheats.find((c) => c.id === id);
  if (!item) return;
  state.editingCheatId = id;
  if ($("pc-cheat-name")) $("pc-cheat-name").value = item.name;
  if ($("pc-cheat-code")) $("pc-cheat-code").value = item.code.split("+").join("\n");
  const addBtn = $("pc-btn-add-cheat");
  if (addBtn) addBtn.textContent = "Save Edit";
  $("pc-cheat-name")?.focus();
}

async function handleChtImport(file) {
  if (!file) return;
  const text = await file.text();
  const imported = parseCheatFile(text);
  if (!imported.length) {
    toast("No valid cheats found in that file.", "warn");
    return;
  }
  await persistAndSyncCheats(
    [...state.cheats, ...imported],
    `Imported ${imported.length} cheat${imported.length > 1 ? "s" : ""}!`
  );
}

function exportCurrentCheats() {
  if (!state.cheats.length) {
    toast("No cheats to export yet.", "warn");
    return;
  }
  const base = state.currentRom ? getBaseSaveName(state.currentRom.fileName) : "dualscreen-cheats";
  const content = exportCheatsToCht(state.cheats);
  triggerDownload(new Blob([content], { type: "text/plain;charset=utf-8" }), `${base}.cht`, "text/plain");
  toast(`Exported ${base}.cht`, "success");
}

function renderCheats() {
  const activeCount = state.cheats.filter((c) => c.enabled).length;
  setText("pc-cheat-count", `${activeCount}/${state.cheats.length} on`);
  const scopeNote = $("pc-cheat-scope-note");
  if (scopeNote) {
    scopeNote.textContent = state.currentRom
      ? `Stored for "${state.currentRom.displayTitle}". Toggle switches apply live!`
      : "No ROM loaded — cheats added here are stored globally until you load a game.";
  }

  const emptyHtml = `<div class="pc-info-note" style="text-align:center;padding:10px 4px">No cheats added yet. Paste any Action Replay DS code above or import a <code>.cht</code> file.</div>`;
  const listHtml = state.cheats.length
    ? state.cheats
        .map(
          (c) => `
      <div class="cheat-item ${c.enabled ? "active" : ""}">
        <div class="cheat-item-top">
          <span class="cheat-item-name" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</span>
          <button class="toggle toggle-sm ${c.enabled ? "on" : ""}" data-cheat-toggle="${escapeHtml(c.id)}" aria-pressed="${c.enabled ? "true" : "false"}" aria-label="Toggle ${escapeHtml(c.name)}"></button>
        </div>
        <div class="cheat-item-bottom">
          <span class="cheat-code-pill" title="${escapeHtml(c.code)}">${escapeHtml(formatCheatPreview(c.code))}</span>
          <div class="cheat-item-actions">
            <button class="cheat-mini-btn" data-cheat-edit="${escapeHtml(c.id)}">Edit</button>
            <button class="cheat-mini-btn danger" data-cheat-del="${escapeHtml(c.id)}">✕</button>
          </div>
        </div>
      </div>`
        )
        .join("")
    : emptyHtml;

  const pcBox = $("pc-cheat-list");
  const mobBox = $("mob-cheat-list");
  if (pcBox) pcBox.innerHTML = listHtml;
  if (mobBox) mobBox.innerHTML = listHtml;

  document.querySelectorAll("[data-cheat-toggle]").forEach((b) =>
    b.addEventListener("click", () => toggleCheat(b.getAttribute("data-cheat-toggle")))
  );
  document.querySelectorAll("[data-cheat-del]").forEach((b) =>
    b.addEventListener("click", () => deleteCheat(b.getAttribute("data-cheat-del")))
  );
  document.querySelectorAll("[data-cheat-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      closeMobileSheet();
      startEditCheat(b.getAttribute("data-cheat-edit"));
    })
  );
}

// ---------- Live Custom Keybindings ----------
const keyController = createLiveKeyController({
  getKeymap: () => state.keymap,
  isRunning: () => state.isRunning,
  isCapturing: () => !!state.capturingActionKey,
  onCaptureKey: (code) => {
    const actionKey = state.capturingActionKey;
    state.capturingActionKey = null;
    if (code === "Escape") {
      renderKeymap();
      toast("Key rebind cancelled.", "info", 1400);
      return;
    }
    const next = { ...state.keymap };
    const prevCode = next[actionKey];
    const conflictKey = Object.keys(next).find((k) => k !== actionKey && next[k] === code);
    if (conflictKey) {
      next[conflictKey] = prevCode; // swap cleanly!
    }
    next[actionKey] = code;
    state.keymap = saveKeymap(next);
    renderKeymap();
    toast(
      conflictKey
        ? `Bound ${formatKeyCode(code)} (swapped with ${conflictKey})`
        : `Bound ${actionKey} → ${formatKeyCode(code)}`,
      "success",
      2000
    );
  },
  onDsButton: (btnId, pressed) => engine.input(btnId, pressed),
  onShortcut: (action, pressed) => {
    if (action === "FAST_FORWARD") {
      toggleFastForward(pressed);
    } else if (!pressed) {
      return;
    } else if (action === "QUICK_SAVE") {
      quickSaveToSlot(1);
    } else if (action === "QUICK_LOAD") {
      quickLoadFromSlot(1);
    } else if (action === "PAUSE") {
      togglePause();
    } else if (action === "SCREENSHOT") {
      captureScreenshot();
    } else if (action === "DOWNLOAD_SAVE") {
      downloadSaveFile("sav");
    }
  }
});

// Expose live keyboard handlers so core-frame.html forwards key events seamlessly
window.DSKeyEvent = (e, isDown) => keyController.handleKey(e, isDown);
window.DSKeyReleaseAll = () => keyController.releaseAll();

function detectKeymapPreset(map) {
  for (const [id, preset] of Object.entries(KEYMAP_PRESETS)) {
    const matches = Object.keys(preset.map).every((k) => map[k] === preset.map[k]);
    if (matches) return id;
  }
  return "custom";
}

function renderKeymap() {
  const renderRows = (defs) =>
    defs
      .map((def) => {
        const listening = state.capturingActionKey === def.key;
        const label = listening ? "Press key…" : formatKeyCode(state.keymap[def.key]);
        return `
      <div class="key-row">
        <span>${escapeHtml(def.label)}</span>
        <button class="keybind-btn ${listening ? "listening" : ""}" data-rebind="${escapeHtml(def.key)}" title="Click to rebind ${escapeHtml(def.label)}">${escapeHtml(label)}</button>
      </div>`;
      })
      .join("");

  const dsBox = $("pc-keymap-ds");
  const scBox = $("pc-keymap-shortcuts");
  if (dsBox) dsBox.innerHTML = renderRows(DS_ACTION_DEFS);
  if (scBox) scBox.innerHTML = renderRows(SHORTCUT_ACTION_DEFS);

  const presetSel = $("pc-keymap-preset");
  if (presetSel) presetSel.value = detectKeymapPreset(state.keymap);

  document.querySelectorAll("[data-rebind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.getAttribute("data-rebind");
      state.capturingActionKey = state.capturingActionKey === k ? null : k;
      renderKeymap();
    });
  });
}

// ---------- UI Rendering ----------
function updateRunningChrome() {
  const hasRom = !!state.currentRom;
  // Desktop toggles
  $("pc-home")?.classList.toggle("hidden", hasRom);
  $("pc-theater")?.classList.toggle("hidden", !hasRom);
  $("pc-cart-chip")?.classList.toggle("hidden", !hasRom);

  // Mobile toggles
  $("mob-home")?.classList.toggle("hidden", hasRom);
  $("mob-console")?.classList.toggle("hidden", !hasRom);

  // Enable/disable action buttons
  document.querySelectorAll("[data-requires-rom]").forEach((el) => {
    el.disabled = !hasRom;
  });

  if (hasRom) {
    const iconBox = $("pc-cart-icon");
    if (iconBox) iconBox.innerHTML = renderIconHtml(state.currentRom.iconDataUrl, state.currentRom.gameCode);
    setText("pc-cart-title", state.currentRom.displayTitle);
    setText("pc-cart-code", `${state.currentRom.gameCode} · ${formatBytes(state.currentRom.sizeBytes)}`);
    setText("pc-cart-core", coreLabel(state.prefs.core));
    setText("mob-game-label", state.currentRom.displayTitle);
    $("pc-live-dot")?.classList.toggle("live", state.isRunning && !state.isPaused);
    $("pc-live-dot")?.classList.toggle("paused", state.isPaused);
    $("mob-power-led")?.classList.toggle("paused", state.isPaused);
  }

  updatePauseUI();
  updateSaveStatusUI();
}

function updatePauseUI() {
  const paused = state.isPaused;
  $("pc-btn-pause")?.classList.toggle("active", paused);
  const pauseText = $("pc-btn-pause-label");
  if (pauseText) pauseText.textContent = paused ? "Resume" : "Pause";
  $("pc-live-dot")?.classList.toggle("paused", paused);
  $("pc-live-dot")?.classList.toggle("live", state.isRunning && !paused);
  $("mob-power-led")?.classList.toggle("paused", paused);
}

function updateSaveStatusUI() {
  const txt = state.lastSaveAt
    ? `Saved ${formatTimeAgo(state.lastSaveAt)} · ${formatBytes(state.lastSaveSize)}`
    : state.pendingImportSave
      ? `Staged import (${formatBytes(state.pendingImportSave.length)})`
      : "No save recorded yet";
  setText("pc-save-status", txt);
  setText("mob-save-status", txt);
}

function syncPrefsUI() {
  // Core dropdowns
  if ($("pc-core-select")) $("pc-core-select").value = state.prefs.core;
  if ($("mob-core-select")) $("mob-core-select").value = state.prefs.core;
  setText("pc-cart-core", coreLabel(state.prefs.core));

  // Layout dropdowns & sub-options
  if ($("pc-layout-select")) $("pc-layout-select").value = state.prefs.layout;
  if ($("mob-layout-select")) $("mob-layout-select").value = state.prefs.layout;
  if ($("pc-hybrid-ratio")) $("pc-hybrid-ratio").value = state.prefs.hybridRatio;
  if ($("mob-hybrid-ratio")) $("mob-hybrid-ratio").value = state.prefs.hybridRatio;
  if ($("pc-screen-gap")) $("pc-screen-gap").value = String(state.prefs.screenGap);
  if ($("mob-screen-gap")) $("mob-screen-gap").value = String(state.prefs.screenGap);
  if ($("pc-frameskip")) $("pc-frameskip").value = String(state.prefs.frameskip);
  if ($("mob-frameskip")) $("mob-frameskip").value = String(state.prefs.frameskip);
  if ($("pc-rotation-select")) $("pc-rotation-select").value = String(state.prefs.rotation);
  if ($("mob-rotation-select")) $("mob-rotation-select").value = String(state.prefs.rotation);

  document.querySelectorAll("[data-layout-pick]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-layout-pick") === state.prefs.layout);
  });

  // FF ratio
  if ($("pc-ff-select")) $("pc-ff-select").value = String(state.prefs.fastForwardRatio);

  // Volume & Mute
  if ($("pc-volume-slider")) $("pc-volume-slider").value = String(Math.round(state.prefs.volume * 100));
  $("pc-btn-mute")?.classList.toggle("active", !!state.prefs.muted);

  // Toggles
  const setToggle = (id, val) => {
    const el = $(id);
    if (!el) return;
    el.classList.toggle("on", !!val);
    el.setAttribute("aria-pressed", val ? "true" : "false");
  };
  setToggle("pc-toggle-smooth", state.prefs.smoothVideo);
  setToggle("mob-toggle-smooth", state.prefs.smoothVideo);
  setToggle("pc-toggle-cache", state.prefs.cacheRoms);
  setToggle("mob-toggle-haptics", state.prefs.haptics);

  document.querySelectorAll("[data-ui-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-ui-mode") === state.prefs.uiMode);
  });
}

async function refreshLibrary() {
  state.library = await listRomMeta();
  renderLibrary();
}

function renderLibrary() {
  const pcList = $("pc-rom-list");
  const mobList = $("mob-rom-list");
  const countBadge = $("pc-library-count");
  if (countBadge) countBadge.textContent = `${state.library.length}`;

  if (!state.library.length) {
    if (pcList) {
      pcList.innerHTML = `
        <div class="pc-empty-state">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9h10M7 13h6"/></svg>
          <div><strong>Your cartridge shelf is empty</strong></div>
          <div>Upload any <code>.nds</code> or <code>.zip</code> ROM (like Pokémon Black 2 / Boundless Black 2). Saves auto-persist locally!</div>
        </div>`;
    }
    if (mobList) {
      mobList.innerHTML = `<div class="pc-empty-state" style="padding:20px"><div>No saved games yet. Tap <strong>Load DS ROM</strong> above to begin!</div></div>`;
    }
    return;
  }

  if (pcList) {
    pcList.innerHTML = state.library.map((item) => `
      <div class="pc-rom-item">
        ${renderIconHtml(item.iconDataUrl, item.gameCode)}
        <div class="pc-rom-info">
          <div class="pc-rom-name" title="${escapeHtml(item.fileName)}">${escapeHtml(item.displayTitle)}</div>
          <div class="pc-rom-meta">
            <span>${escapeHtml(item.gameCode)}</span>
            <span>${formatBytes(item.sizeBytes)}</span>
            ${item.isDsiEnhanced ? `<span style="color:#38bdf8">DSi+</span>` : ""}
            ${item.lastSaveAt ? `<span style="color:#34d399">Save ${formatTimeAgo(item.lastSaveAt)}</span>` : ""}
          </div>
        </div>
        <div class="pc-rom-actions">
          ${item.lastSaveAt ? `<button class="pc-btn" data-dl-save="${escapeHtml(item.romId)}" data-dl-name="${escapeHtml(item.fileName)}" title="Download .sav">↓ .sav</button>` : ""}
          <button class="pc-btn pc-btn-primary" data-resume="${escapeHtml(item.romId)}">${item.cached ? "Play" : "Load"}</button>
          <button class="pc-btn pc-btn-icon" data-del-rom="${escapeHtml(item.romId)}" title="Remove from library">✕</button>
        </div>
      </div>`).join("");
  }

  if (mobList) {
    mobList.innerHTML = state.library.map((item) => `
      <div class="mob-rom-card">
        ${renderIconHtml(item.iconDataUrl, item.gameCode)}
        <div class="mob-rom-card-meta">
          <div class="mob-rom-card-title">${escapeHtml(item.displayTitle)}</div>
          <div class="mob-rom-card-sub">${escapeHtml(item.gameCode)} · ${formatBytes(item.sizeBytes)}${item.lastSaveAt ? ` · Saved ${formatTimeAgo(item.lastSaveAt)}` : ""}</div>
        </div>
        <button class="mob-play-pill" data-resume="${escapeHtml(item.romId)}">${item.cached ? "Play" : "Load"}</button>
      </div>`).join("");
  }

  // Bind library buttons
  document.querySelectorAll("[data-resume]").forEach((btn) => {
    btn.addEventListener("click", () => resumeFromLibrary(btn.getAttribute("data-resume")));
  });
  document.querySelectorAll("[data-dl-save]").forEach((btn) => {
    btn.addEventListener("click", () => downloadLibrarySave(btn.getAttribute("data-dl-save"), btn.getAttribute("data-dl-name")));
  });
  document.querySelectorAll("[data-del-rom]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del-rom");
      await deleteRomEntry(id);
      await refreshLibrary();
      toast("Removed from local library.", "info");
    });
  });
}

function renderStateSlots() {
  const container = $("pc-state-slots");
  const mobContainer = $("mob-state-slots");
  const slots = state.slots.length ? state.slots : [1, 2, 3].map((s) => ({ slot: s, record: null }));

  const html = slots.map(({ slot, record }) => `
    <div class="state-slot">
      <div class="state-slot-meta">
        <strong>Slot ${slot}</strong>
        <span>${record ? `${formatTimeAgo(record.updatedAt)} · ${formatBytes(record.sizeBytes)}` : "Empty"}</span>
      </div>
      <div class="state-slot-btns">
        <button class="pc-btn" data-slot-save="${slot}" ${state.isRunning ? "" : "disabled"}>Save</button>
        <button class="pc-btn" data-slot-load="${slot}" ${record && state.isRunning ? "" : "disabled"}>Load</button>
        <button class="pc-btn" data-slot-exp="${slot}" title="Export .state" ${record ? "" : "disabled"}>↓</button>
      </div>
    </div>`).join("");

  if (container) container.innerHTML = html;
  if (mobContainer) mobContainer.innerHTML = html;

  document.querySelectorAll("[data-slot-save]").forEach((b) =>
    b.addEventListener("click", () => quickSaveToSlot(Number(b.getAttribute("data-slot-save"))))
  );
  document.querySelectorAll("[data-slot-load]").forEach((b) =>
    b.addEventListener("click", () => quickLoadFromSlot(Number(b.getAttribute("data-slot-load"))))
  );
  document.querySelectorAll("[data-slot-exp]").forEach((b) =>
    b.addEventListener("click", () => exportStateSlot(Number(b.getAttribute("data-slot-exp"))))
  );
}

function renderBiosList() {
  const map = new Map(state.biosList.map((b) => [b.name, b]));
  const targets = ["bios7.bin", "bios9.bin", "firmware.bin"];
  const box = $("pc-bios-list");
  if (!box) return;
  box.innerHTML = targets.map((name) => {
    const rec = map.get(name);
    return `
      <div class="bios-item">
        <div>
          <code>${name}</code>
          <div style="font-size:10px;color:${rec ? "#34d399" : "#64748b"}">${rec ? `Loaded (${formatBytes(rec.sizeBytes)})` : "Optional"}</div>
        </div>
        <div style="display:flex;gap:4px">
          <button class="pc-btn" style="height:26px;padding:0 8px;font-size:11px" data-bios-up="${name}">${rec ? "Replace" : "Upload"}</button>
          ${rec ? `<button class="pc-btn" style="height:26px;padding:0 6px;font-size:11px" data-bios-del="${name}">✕</button>` : ""}
        </div>
      </div>`;
  }).join("");

  box.querySelectorAll("[data-bios-up]").forEach((b) => {
    b.addEventListener("click", () => {
      state.pendingBiosTargetName = b.getAttribute("data-bios-up");
      $("bios-file-input")?.click();
    });
  });
  box.querySelectorAll("[data-bios-del]").forEach((b) => {
    b.addEventListener("click", async () => {
      await deleteBiosFile(b.getAttribute("data-bios-del"));
      await refreshBiosList();
      toast("BIOS file removed.", "info");
    });
  });
}

// ---------- Actions ----------
function toggleFastForward(forceVal) {
  const next = typeof forceVal === "boolean" ? forceVal : !state.isFastForward;
  state.isFastForward = next;
  engine.setFastForward(next, state.prefs.fastForwardRatio);
  $("pc-btn-ff")?.classList.toggle("active", next);
  $("mob-hinge-ff")?.classList.toggle("active", next);
  toast(next ? `Fast-Forward ON (${state.prefs.fastForwardRatio}x)` : "Normal speed (1x)", "info", 1400);
}

function togglePause() {
  if (!state.isRunning) return;
  engine.setPaused(!state.isPaused);
}

function toggleMute() {
  const next = !state.prefs.muted;
  state.prefs = savePrefs({ muted: next });
  engine.setMuted(next);
  syncPrefsUI();
  toast(next ? "Audio muted" : "Audio unmuted", "info", 1300);
}

function renderLayoutGrids() {
  const html = SCREEN_LAYOUT_DEFS.map((def) => `
    <button type="button" class="layout-tile ${state.prefs.layout === def.id ? "active" : ""}" data-layout-pick="${def.id}" title="${escapeHtml(def.label)}">
      ${def.diagram}
      <span>${escapeHtml(def.label)}</span>
    </button>
  `).join("");
  if ($("pc-layout-grid")) $("pc-layout-grid").innerHTML = html;
  if ($("mob-layout-grid")) $("mob-layout-grid").innerHTML = html;
  document.querySelectorAll("[data-layout-pick]").forEach((btn) => {
    btn.addEventListener("click", () => applyScreenLayout(btn.getAttribute("data-layout-pick")));
  });
}

function applyScreenLayout(val) {
  if (!val) return;
  state.prefs = savePrefs({ layout: val });
  engine.setLayout(val);
  syncPrefsUI();
  const def = SCREEN_LAYOUT_DEFS.find((d) => d.id === val);
  toast(`Layout: ${def ? def.label : val}`, "info", 1600);
}

function cycleMobileLayout() {
  const order = ["top/bottom", "left/right", "hybrid/top", "hybrid/bottom", "top only", "bottom only"];
  const idx = order.indexOf(state.prefs.layout);
  const next = order[(idx + 1) % order.length];
  applyScreenLayout(next);
}

async function captureScreenshot() {
  if (!state.isRunning) return;
  const png = await engine.takeScreenshot();
  if (!png) {
    toast("Screenshot unavailable right now.", "warn");
    return;
  }
  const name = `${getBaseSaveName(state.currentRom?.fileName)}-${Date.now()}.png`;
  triggerDownload(png, name, "image/png");
  toast("Screenshot saved!", "success", 1800);
}

function toggleFullscreen() {
  // Always fullscreen the whole document: the emulator iframe host lives outside the bezel,
  // so fullscreening the bezel alone hides it (black screen).
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.();
  } else {
    document.exitFullscreen?.();
  }
}

// ---------- Wire All Event Listeners ----------
function wireEvents() {
  // File inputs
  $("rom-file-input")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) handleRomSelected(file);
  });

  $("sav-file-input")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) handleSaveFileImport(file);
  });

  $("state-file-input")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) handleStateFileImport(file);
  });

  $("bios-file-input")?.addEventListener("change", (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length) handleBiosUpload(files);
  });

  $("cht-file-input")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) handleChtImport(file);
  });

  // Cheats controls (PC & Mobile)
  $("pc-btn-add-cheat")?.addEventListener("click", async () => {
    const ok = await addOrUpdateCheat($("pc-cheat-name")?.value, $("pc-cheat-code")?.value, true);
    if (ok) {
      if ($("pc-cheat-name")) $("pc-cheat-name").value = "";
      if ($("pc-cheat-code")) $("pc-cheat-code").value = "";
    }
  });
  $("mob-btn-add-cheat")?.addEventListener("click", async () => {
    const ok = await addOrUpdateCheat($("mob-cheat-name")?.value, $("mob-cheat-code")?.value, true);
    if (ok) {
      if ($("mob-cheat-name")) $("mob-cheat-name").value = "";
      if ($("mob-cheat-code")) $("mob-cheat-code").value = "";
    }
  });
  ["pc-btn-import-cht", "mob-btn-import-cht"].forEach((id) => {
    $(id)?.addEventListener("click", () => $("cht-file-input")?.click());
  });
  $("pc-btn-export-cht")?.addEventListener("click", exportCurrentCheats);
  $("pc-btn-disable-cheats")?.addEventListener("click", async () => {
    if (!state.cheats.length) return;
    await persistAndSyncCheats(
      state.cheats.map((c) => ({ ...c, enabled: false })),
      "All cheats disabled."
    );
  });

  // Custom keymap controls
  $("pc-keymap-preset")?.addEventListener("change", (e) => {
    const preset = KEYMAP_PRESETS[e.target.value];
    if (!preset) return;
    state.keymap = saveKeymap(preset.map);
    state.capturingActionKey = null;
    renderKeymap();
    toast(`Keymap preset: ${preset.label}`, "success", 1800);
  });
  $("pc-btn-reset-keys")?.addEventListener("click", () => {
    state.keymap = resetKeymap();
    state.capturingActionKey = null;
    renderKeymap();
    toast("Keybindings reset to defaults.", "info", 1800);
  });

  // Open ROM triggers
  ["pc-btn-open-rom", "pc-home-open-rom", "mob-home-open-rom", "mob-sheet-open-rom"].forEach((id) => {
    $(id)?.addEventListener("click", () => {
      closeMobileSheet();
      $("rom-file-input")?.click();
    });
  });

  // Import .sav triggers
  ["pc-btn-import-sav", "pc-home-import-sav", "pc-ins-import-sav", "mob-home-import-sav", "mob-sheet-import-sav"].forEach((id) => {
    $(id)?.addEventListener("click", () => {
      closeMobileSheet();
      $("sav-file-input")?.click();
    });
  });

  // Download .sav triggers
  ["pc-btn-dl-sav", "pc-ins-dl-sav", "mob-sheet-dl-sav"].forEach((id) => {
    $(id)?.addEventListener("click", () => {
      closeMobileSheet();
      downloadSaveFile("sav");
    });
  });

  $("pc-ins-dl-srm")?.addEventListener("click", () => downloadSaveFile("srm"));
  $("pc-ins-import-state")?.addEventListener("click", () => {
    state.pendingStateImportSlot = 1;
    $("state-file-input")?.click();
  });

  // Desktop toolbar actions
  $("pc-btn-pause")?.addEventListener("click", togglePause);
  $("pc-btn-ff")?.addEventListener("click", () => toggleFastForward());
  $("pc-btn-reset")?.addEventListener("click", () => {
    if (!state.isRunning) return;
    engine.restart();
    toast("Console restarted.", "info", 1500);
  });
  $("pc-btn-mute")?.addEventListener("click", toggleMute);
  $("pc-btn-shot")?.addEventListener("click", captureScreenshot);
  $("pc-btn-fullscreen")?.addEventListener("click", toggleFullscreen);
  $("pc-btn-exit")?.addEventListener("click", exitCurrentGame);

  // Microphone button (hold on PC stage bar)
  const pcMic = $("pc-btn-mic");
  if (pcMic) {
    pcMic.addEventListener("pointerdown", () => { engine.input(14, true); pcMic.classList.add("active"); });
    const up = () => { engine.input(14, false); pcMic.classList.remove("active"); };
    pcMic.addEventListener("pointerup", up);
    pcMic.addEventListener("pointerleave", up);
  }

  // Inspector collapse
  $("pc-btn-inspector")?.addEventListener("click", () => {
    const next = !state.prefs.inspectorOpen;
    state.prefs = savePrefs({ inspectorOpen: next });
    $("pc-inspector")?.classList.toggle("collapsed", !next);
    $("pc-btn-inspector")?.classList.toggle("active", next);
    setTimeout(syncHostBounds, 220);
    requestAnimationFrame(syncHostBounds);
  });

  // Inspector Tabs
  document.querySelectorAll(".pc-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.getAttribute("data-tab");
      document.querySelectorAll(".pc-tab").forEach((t) => t.classList.toggle("active", t === tab));
      document.querySelectorAll("[data-tab-panel]").forEach((p) => {
        p.classList.toggle("hidden", p.getAttribute("data-tab-panel") !== target);
      });
    });
  });

  // Core switcher
  ["pc-core-select", "mob-core-select"].forEach((id) => {
    $(id)?.addEventListener("change", (e) => restartWithCore(e.target.value));
  });

  // Screen layout switcher
  ["pc-layout-select", "mob-layout-select"].forEach((id) => {
    $(id)?.addEventListener("change", (e) => applyScreenLayout(e.target.value));
  });

  // Hybrid Ratio
  ["pc-hybrid-ratio", "mob-hybrid-ratio"].forEach((id) => {
    $(id)?.addEventListener("change", (e) => {
      const ratio = e.target.value;
      state.prefs = savePrefs({ hybridRatio: ratio });
      engine.setHybridRatio(ratio);
      syncPrefsUI();
      toast(`Hybrid ratio: ${ratio}`, "info", 1400);
    });
  });

  // Frameskip
  ["pc-frameskip", "mob-frameskip"].forEach((id) => {
    $(id)?.addEventListener("change", (e) => {
      const n = e.target.value;
      state.prefs = savePrefs({ frameskip: n });
      const ok = engine.setFrameskip(n);
      syncPrefsUI();
      toast(ok || !state.currentRom ? `Frameskip: ${n}` : "Saved, but this core has no frameskip option (use DeSmuME)", ok ? "info" : "warn", 2600);
    });
  });

  // Screen Gap
  ["pc-screen-gap", "mob-screen-gap"].forEach((id) => {
    $(id)?.addEventListener("change", (e) => {
      const gap = e.target.value;
      state.prefs = savePrefs({ screenGap: gap });
      engine.setScreenGap(gap);
      syncPrefsUI();
      toast(`Screen gap: ${gap}px`, "info", 1400);
    });
  });

  // Book Mode Rotation
  ["pc-rotation-select", "mob-rotation-select"].forEach((id) => {
    $(id)?.addEventListener("change", (e) => {
      const deg = Number(e.target.value) || 0;
      state.prefs = savePrefs({ rotation: deg });
      syncHostBounds();
      syncPrefsUI();
      toast(`Screen rotation: ${deg}°`, "info", 1400);
    });
  });

  // FF speed ratio
  $("pc-ff-select")?.addEventListener("change", (e) => {
    const ratio = parseFloat(e.target.value) || 2.0;
    state.prefs = savePrefs({ fastForwardRatio: ratio });
    if (state.isFastForward) engine.setFastForward(true, ratio);
  });

  // Volume slider
  $("pc-volume-slider")?.addEventListener("input", (e) => {
    const vol = Math.max(0, Math.min(1, Number(e.target.value) / 100));
    state.prefs = savePrefs({ volume: vol, muted: vol === 0 });
    engine.setVolume(vol);
    engine.setMuted(vol === 0);
    $("pc-btn-mute")?.classList.toggle("active", vol === 0);
  });

  // Toggles
  ["pc-toggle-smooth", "mob-toggle-smooth"].forEach((id) => {
    $(id)?.addEventListener("click", () => {
      const next = !state.prefs.smoothVideo;
      state.prefs = savePrefs({ smoothVideo: next });
      engine.setSmoothVideo(next);
      syncPrefsUI();
    });
  });

  $("pc-toggle-cache")?.addEventListener("click", () => {
    state.prefs = savePrefs({ cacheRoms: !state.prefs.cacheRoms });
    syncPrefsUI();
    toast(state.prefs.cacheRoms ? "ROM caching enabled for instant resume" : "ROM caching disabled (saves still stored)", "info");
  });

  $("mob-toggle-haptics")?.addEventListener("click", () => {
    state.prefs = savePrefs({ haptics: !state.prefs.haptics });
    syncPrefsUI();
  });

  // UI Mode switcher (Auto / PC Studio / Mobile Handheld)
  document.querySelectorAll("[data-ui-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-ui-mode");
      state.prefs = savePrefs({ uiMode: next });
      applyUiMode();
      closeMobileSheet();
      toast(`UI Mode: ${next === "auto" ? "Auto-Detect" : next === "desktop" ? "PC Studio" : "Mobile Handheld"}`, "info", 1800);
    });
  });

  // Mobile Hinge Bar quick controls
  $("mob-hinge-save")?.addEventListener("click", () => quickSaveToSlot(1));
  $("mob-hinge-load")?.addEventListener("click", () => quickLoadFromSlot(1));
  $("mob-hinge-ff")?.addEventListener("click", () => toggleFastForward());
  $("mob-hinge-layout")?.addEventListener("click", cycleMobileLayout);
  $("mob-hinge-menu")?.addEventListener("click", openMobileSheet);
  $("mob-top-menu")?.addEventListener("click", openMobileSheet);
  $("mob-home-settings")?.addEventListener("click", openMobileSheet);
  $("mob-sheet-close")?.addEventListener("click", closeMobileSheet);
  $("mob-sheet-backdrop")?.addEventListener("click", (e) => {
    if (e.target === $("mob-sheet-backdrop")) closeMobileSheet();
  });
  $("mob-sheet-reset")?.addEventListener("click", () => {
    closeMobileSheet();
    engine.restart();
  });
  $("mob-sheet-exit")?.addEventListener("click", () => {
    closeMobileSheet();
    exitCurrentGame();
  });
  $("mob-sheet-mute")?.addEventListener("click", () => toggleMute());

  // Bind tactile Mobile touch deck & unified live custom keyboard controller
  bindMobileControls(engine, () => state.prefs.haptics);
  window.addEventListener("keydown", (e) => keyController.handleKey(e, true), true);
  window.addEventListener("keyup", (e) => keyController.handleKey(e, false), true);
  window.addEventListener("blur", () => keyController.releaseAll());

  bindGlobalDropZone((files) => {
    const rom = files.find((f) => /\.(nds|dsi|zip|7z)$/i.test(f.name));
    const sav = files.find((f) => /\.(sav|srm|dsv)$/i.test(f.name));
    const cht = files.find((f) => /\.(cht)$/i.test(f.name));
    if (cht) {
      handleChtImport(cht);
      if (!rom && !sav) return;
    }
    if (sav && rom) {
      sav.arrayBuffer().then((buf) => {
        const { bytes } = normalizeSaveToRaw(new Uint8Array(buf), sav.name);
        handleRomSelected(rom, bytes);
      });
    } else if (rom) {
      handleRomSelected(rom);
    } else if (sav) {
      handleSaveFileImport(sav);
    } else {
      toast("Drop a .nds / .zip ROM or .sav / .dsv save file.", "warn");
    }
  });

  // Resize & Orientation tracking for seamless live iframe positioning
  // Keep the emulator frame glued to its mount live (sidebar toggles, layout changes,
  // panel animations, etc.): ResizeObserver for size + rAF check for position moves.
  ["pc-screen-mount", "mob-screen-mount", "pc-screen-bezel"].forEach((id) => {
    const el = $(id);
    if (el && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => syncHostBounds()).observe(el);
    }
  });
  (function watchHostBounds() {
    if (state.currentRom) {
      const t = state.activeMode === "mobile" ? $("mob-screen-mount") : $("pc-screen-mount");
      if (t) {
        const r = t.getBoundingClientRect();
        const key = `${state.activeMode}|${Math.round(r.left)}|${Math.round(r.top)}|${Math.round(r.width)}|${Math.round(r.height)}|${state.prefs.rotation}|${!!document.fullscreenElement}|${innerWidth}x${innerHeight}`;
        if (key !== watchHostBounds._k) {
          watchHostBounds._k = key;
          syncHostBounds();
        }
      }
    }
    requestAnimationFrame(watchHostBounds);
  })();

  window.addEventListener("resize", () => {
    applyUiMode();
    syncHostBounds();
  });
  window.addEventListener("orientationchange", () => {
    setTimeout(() => { applyUiMode(); syncHostBounds(); }, 180);
  });
  document.addEventListener("fullscreenchange", () => setTimeout(syncHostBounds, 100));

  // Save before tab close / mobile backgrounding
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && state.isRunning) {
      persistCurrentSaveNow("background-autosave");
    }
  });
  window.addEventListener("pagehide", () => {
    if (state.isRunning) persistCurrentSaveNow("pagehide-autosave");
  });

  // Periodically refresh relative "Saved Xm ago" timestamps
  setInterval(() => {
    if (state.currentRom && state.lastSaveAt) updateSaveStatusUI();
  }, 15000);
}

function openMobileSheet() {
  $("mob-sheet-backdrop")?.classList.remove("hidden");
  renderStateSlots();
}

function closeMobileSheet() {
  $("mob-sheet-backdrop")?.classList.add("hidden");
}

// ---------- Init ----------
async function init() {
  renderLayoutGrids();
  syncPrefsUI();
  applyUiMode();
  wireEvents();
  await refreshLibrary();
  await refreshBiosList();
  await refreshCheats();
  renderStateSlots();
  renderKeymap();
  updateRunningChrome();
}

init();
