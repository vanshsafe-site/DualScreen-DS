/**
 * Custom Keyboard Mapping Manager
 * Uses event.code for reliable physical key binding and instant live rebinding without rebooting.
 */

import { DS_BTN } from "./emulator-engine.js";

const KEYMAP_STORAGE_KEY = "dualscreen-ds-keymap-v1";

export const DS_ACTION_DEFS = [
  { key: "UP", label: "D-Pad Up", btnId: DS_BTN.UP, group: "ds" },
  { key: "DOWN", label: "D-Pad Down", btnId: DS_BTN.DOWN, group: "ds" },
  { key: "LEFT", label: "D-Pad Left", btnId: DS_BTN.LEFT, group: "ds" },
  { key: "RIGHT", label: "D-Pad Right", btnId: DS_BTN.RIGHT, group: "ds" },
  { key: "A", label: "Button A", btnId: DS_BTN.A, group: "ds" },
  { key: "B", label: "Button B", btnId: DS_BTN.B, group: "ds" },
  { key: "X", label: "Button X", btnId: DS_BTN.X, group: "ds" },
  { key: "Y", label: "Button Y", btnId: DS_BTN.Y, group: "ds" },
  { key: "L", label: "Shoulder L", btnId: DS_BTN.L, group: "ds" },
  { key: "R", label: "Shoulder R", btnId: DS_BTN.R, group: "ds" },
  { key: "START", label: "Start", btnId: DS_BTN.START, group: "ds" },
  { key: "SELECT", label: "Select", btnId: DS_BTN.SELECT, group: "ds" },
  { key: "MIC", label: "Microphone Blow", btnId: DS_BTN.MIC, group: "ds" }
];

export const SHORTCUT_ACTION_DEFS = [
  { key: "FAST_FORWARD", label: "Hold Fast-Forward", group: "shortcut" },
  { key: "QUICK_SAVE", label: "Quick Save State (Slot 1)", group: "shortcut" },
  { key: "QUICK_LOAD", label: "Quick Load State (Slot 1)", group: "shortcut" },
  { key: "PAUSE", label: "Pause / Resume", group: "shortcut" },
  { key: "SCREENSHOT", label: "Screenshot", group: "shortcut" }
];

export const ALL_ACTION_DEFS = [...DS_ACTION_DEFS, ...SHORTCUT_ACTION_DEFS];

export const DEFAULT_KEYMAP = {
  UP: "ArrowUp",
  DOWN: "ArrowDown",
  LEFT: "ArrowLeft",
  RIGHT: "ArrowRight",
  A: "KeyX",
  B: "KeyZ",
  X: "KeyS",
  Y: "KeyA",
  L: "KeyQ",
  R: "KeyE",
  START: "Enter",
  SELECT: "ShiftLeft",
  MIC: "KeyM",
  FAST_FORWARD: "Space",
  QUICK_SAVE: "F5",
  QUICK_LOAD: "F8",
  PAUSE: "KeyP",
  SCREENSHOT: "F12"
};

export const KEYMAP_PRESETS = {
  classic: {
    label: "Classic Arrows",
    map: { ...DEFAULT_KEYMAP }
  },
  wasd: {
    label: "WASD Gamer",
    map: {
      UP: "KeyW",
      DOWN: "KeyS",
      LEFT: "KeyA",
      RIGHT: "KeyD",
      A: "KeyK",
      B: "KeyJ",
      X: "KeyI",
      Y: "KeyU",
      L: "KeyQ",
      R: "KeyE",
      START: "Enter",
      SELECT: "ShiftRight",
      MIC: "KeyM",
      FAST_FORWARD: "Space",
      QUICK_SAVE: "F5",
      QUICK_LOAD: "F8",
      PAUSE: "KeyP",
      SCREENSHOT: "F12"
    }
  },
  compact: {
    label: "One-Hand Arrows",
    map: {
      UP: "ArrowUp",
      DOWN: "ArrowDown",
      LEFT: "ArrowLeft",
      RIGHT: "ArrowRight",
      A: "Slash",
      B: "Period",
      X: "Quote",
      Y: "Semicolon",
      L: "BracketLeft",
      R: "BracketRight",
      START: "Enter",
      SELECT: "Backslash",
      MIC: "KeyM",
      FAST_FORWARD: "Space",
      QUICK_SAVE: "F5",
      QUICK_LOAD: "F8",
      PAUSE: "KeyP",
      SCREENSHOT: "F12"
    }
  }
};

export function loadKeymap() {
  try {
    const raw = localStorage.getItem(KEYMAP_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_KEYMAP };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_KEYMAP, ...parsed };
  } catch (e) {
    return { ...DEFAULT_KEYMAP };
  }
}

export function saveKeymap(map) {
  const clean = { ...DEFAULT_KEYMAP, ...map };
  try {
    localStorage.setItem(KEYMAP_STORAGE_KEY, JSON.stringify(clean));
  } catch (e) {}
  return clean;
}

export function resetKeymap() {
  return saveKeymap(DEFAULT_KEYMAP);
}

/**
 * Convert KeyboardEvent.code into a clean human-readable keycap string
 */
export function formatKeyCode(code) {
  if (!code) return "Unbound";
  const specials = {
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    Space: "Space",
    Enter: "Enter",
    ShiftLeft: "L-Shift",
    ShiftRight: "R-Shift",
    ControlLeft: "L-Ctrl",
    ControlRight: "R-Ctrl",
    AltLeft: "L-Alt",
    AltRight: "R-Alt",
    Backspace: "Backspace",
    Tab: "Tab",
    Escape: "Esc",
    Semicolon: ";",
    Quote: "'",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Backslash: "\\",
    BracketLeft: "[",
    BracketRight: "]",
    Minus: "-",
    Equal: "="
  };
  if (specials[code]) return specials[code];
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Numpad")) return `Num ${code.slice(6)}`;
  return code;
}

/**
 * Build reverse lookup map: event.code -> actionDef[]
 */
export function buildCodeIndex(keymap) {
  const idx = new Map();
  for (const def of ALL_ACTION_DEFS) {
    const code = keymap[def.key];
    if (!code) continue;
    if (!idx.has(code)) idx.set(code, []);
    idx.get(code).push(def);
  }
  return idx;
}

/**
 * Create a live keyboard event handler that can be invoked from BOTH
 * the main window AND the isolated core-frame iframe!
 */
export function createLiveKeyController({
  getKeymap,
  isRunning,
  isCapturing,
  onCaptureKey,
  onDsButton,
  onShortcut
}) {
  const heldCodes = new Set();

  function handleKey(event, isDown) {
    const target = event.target;
    const tag = target && target.tagName ? target.tagName.toUpperCase() : "";
    const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable;

    // Interactive rebinding capture mode
    if (isCapturing()) {
      if (isDown) {
        event.preventDefault();
        event.stopPropagation();
        onCaptureKey(event.code);
      }
      return true;
    }

    if (isTyping || !isRunning()) return false;

    const code = event.code;
    // Allow Ctrl+S / Cmd+S browser shortcut pass-through to our save download handler
    if ((event.ctrlKey || event.metaKey) && code === "KeyS") {
      if (isDown) {
        event.preventDefault();
        event.stopPropagation();
        onShortcut("DOWNLOAD_SAVE", true);
      }
      return true;
    }
    // Don't hijack other Ctrl/Meta combos (e.g. Ctrl+R, Ctrl+Shift+I)
    if (event.ctrlKey || event.metaKey) return false;

    const keymap = getKeymap();
    const matches = ALL_ACTION_DEFS.filter((def) => keymap[def.key] === code);
    if (!matches.length) return false;

    event.preventDefault();
    event.stopPropagation();

    if (isDown) {
      if (heldCodes.has(code)) return true; // ignore key repeat
      heldCodes.add(code);
    } else {
      heldCodes.delete(code);
    }

    for (const def of matches) {
      if (def.group === "ds") {
        onDsButton(def.btnId, isDown);
      } else {
        onShortcut(def.key, isDown);
      }
    }
    return true;
  }

  function releaseAll() {
    if (!heldCodes.size) return;
    const keymap = getKeymap();
    for (const code of heldCodes) {
      for (const def of ALL_ACTION_DEFS) {
        if (keymap[def.key] === code) {
          if (def.group === "ds") onDsButton(def.btnId, false);
          else if (def.key === "FAST_FORWARD") onShortcut("FAST_FORWARD", false);
        }
      }
    }
    heldCodes.clear();
  }

  return { handleKey, releaseAll };
}
