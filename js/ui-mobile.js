/**
 * Mobile Handheld Touch Controller
 * - Authentic 8-way sliding D-pad (supports diagonal thumb roll!)
 * - Multi-touch ABXY diamond (supports holding B + pressing A simultaneously!)
 * - Tactile L/R shoulders, SELECT/START pills, subtle haptic feedback
 */

import { DS_BTN } from "./emulator-engine.js";

export function bindMobileControls(engine, getHapticsEnabled) {
  const vibrate = (ms = 8) => {
    if (getHapticsEnabled() && navigator.vibrate) {
      try { navigator.vibrate(ms); } catch (e) {}
    }
  };

  // ---------- 8-Way Sliding D-Pad ----------
  const dpadZone = document.getElementById("mob-dpad-zone");
  if (dpadZone) {
    const dirEls = {
      up: dpadZone.querySelector(".dpad-up"),
      down: dpadZone.querySelector(".dpad-down"),
      left: dpadZone.querySelector(".dpad-left"),
      right: dpadZone.querySelector(".dpad-right")
    };
    const activePointers = new Map(); // pointerId -> Set of directions
    const dirPressed = { up: false, down: false, left: false, right: false };

    const getDirsFromPoint = (clientX, clientY) => {
      const rect = dpadZone.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      const dirs = new Set();
      if (dist < rect.width * 0.12) return dirs; // small deadzone at center

      const angle = (Math.atan2(dy, dx) * 180) / Math.PI; // -180..180
      if (angle >= -157.5 && angle <= -22.5) dirs.add("up");
      if (angle >= 22.5 && angle <= 157.5) dirs.add("down");
      if (angle >= 112.5 || angle <= -112.5) dirs.add("left");
      if (angle >= -67.5 && angle <= 67.5) dirs.add("right");
      return dirs;
    };

    const syncDpad = () => {
      const next = { up: false, down: false, left: false, right: false };
      for (const set of activePointers.values()) {
        for (const d of set) next[d] = true;
      }
      const map = { up: DS_BTN.UP, down: DS_BTN.DOWN, left: DS_BTN.LEFT, right: DS_BTN.RIGHT };
      let changed = false;
      for (const key of ["up", "down", "left", "right"]) {
        if (next[key] !== dirPressed[key]) {
          dirPressed[key] = next[key];
          engine.input(map[key], next[key]);
          dirEls[key]?.classList.toggle("pressed", next[key]);
          if (next[key]) changed = true;
        }
      }
      if (changed) vibrate(7);
    };

    dpadZone.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      dpadZone.setPointerCapture(e.pointerId);
      activePointers.set(e.pointerId, getDirsFromPoint(e.clientX, e.clientY));
      syncDpad();
    });

    dpadZone.addEventListener("pointermove", (e) => {
      if (!activePointers.has(e.pointerId)) return;
      e.preventDefault();
      activePointers.set(e.pointerId, getDirsFromPoint(e.clientX, e.clientY));
      syncDpad();
    });

    const releaseDpad = (e) => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.delete(e.pointerId);
      syncDpad();
    };
    dpadZone.addEventListener("pointerup", releaseDpad);
    dpadZone.addEventListener("pointercancel", releaseDpad);
  }

  // ---------- Multi-Touch ABXY Diamond (Thumb Rolling) ----------
  const abxyZone = document.getElementById("mob-abxy-zone");
  if (abxyZone) {
    const faceMap = [
      { key: "x", btnId: DS_BTN.X, el: abxyZone.querySelector(".btn-x") },
      { key: "y", btnId: DS_BTN.Y, el: abxyZone.querySelector(".btn-y") },
      { key: "a", btnId: DS_BTN.A, el: abxyZone.querySelector(".btn-a") },
      { key: "b", btnId: DS_BTN.B, el: abxyZone.querySelector(".btn-b") }
    ];
    const activePointers = new Map();
    const facePressed = { x: false, y: false, a: false, b: false };

    const getFacesFromPoint = (clientX, clientY) => {
      const hits = new Set();
      for (const f of faceMap) {
        if (!f.el) continue;
        const r = f.el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        // Slightly generous hit radius for natural thumb rolling (allows pressing B+A together!)
        if (Math.hypot(clientX - cx, clientY - cy) <= r.width * 0.72) {
          hits.add(f.key);
        }
      }
      return hits;
    };

    const syncFaces = () => {
      const next = { x: false, y: false, a: false, b: false };
      for (const set of activePointers.values()) {
        for (const k of set) next[k] = true;
      }
      let triggered = false;
      for (const f of faceMap) {
        if (next[f.key] !== facePressed[f.key]) {
          facePressed[f.key] = next[f.key];
          engine.input(f.btnId, next[f.key]);
          f.el?.classList.toggle("pressed", next[f.key]);
          if (next[f.key]) triggered = true;
        }
      }
      if (triggered) vibrate(9);
    };

    abxyZone.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      abxyZone.setPointerCapture(e.pointerId);
      activePointers.set(e.pointerId, getFacesFromPoint(e.clientX, e.clientY));
      syncFaces();
    });

    abxyZone.addEventListener("pointermove", (e) => {
      if (!activePointers.has(e.pointerId)) return;
      e.preventDefault();
      activePointers.set(e.pointerId, getFacesFromPoint(e.clientX, e.clientY));
      syncFaces();
    });

    const releaseFaces = (e) => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.delete(e.pointerId);
      syncFaces();
    };
    abxyZone.addEventListener("pointerup", releaseFaces);
    abxyZone.addEventListener("pointercancel", releaseFaces);
  }

  // ---------- Discrete Buttons (L, R, SELECT, START, MIC) ----------
  const simpleBindings = document.querySelectorAll("[data-ds-btn]");
  for (const el of simpleBindings) {
    const key = el.getAttribute("data-ds-btn");
    const btnId = DS_BTN[key];
    if (typeof btnId !== "number") continue;

    let pointerCount = 0;
    const press = (e) => {
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      pointerCount++;
      if (pointerCount === 1) {
        el.classList.add("pressed");
        engine.input(btnId, true);
        vibrate(8);
      }
    };
    const release = (e) => {
      if (pointerCount <= 0) return;
      pointerCount--;
      if (pointerCount === 0) {
        el.classList.remove("pressed");
        engine.input(btnId, false);
      }
    };
    el.addEventListener("pointerdown", press);
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", release);
    el.addEventListener("lostpointercapture", release);
  }
}
