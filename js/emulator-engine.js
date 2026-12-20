/**
 * EmulatorEngine: clean controller wrapping the isolated core-frame.html iframe.
 * Allows instant teardown when switching ROMs/cores AND zero-latency same-origin input calls.
 */

export const DS_BTN = {
  B: 0,
  Y: 1,
  SELECT: 2,
  START: 3,
  UP: 4,
  DOWN: 5,
  LEFT: 6,
  RIGHT: 7,
  A: 8,
  X: 9,
  L: 10,
  R: 11,
  MIC: 14
};

export class EmulatorEngine {
  constructor(mountEl, callbacks = {}) {
    this.mountEl = mountEl;
    this.callbacks = callbacks;
    this.iframe = null;
    this.ready = false;
    this.started = false;
    this.pendingBootConfig = null;
    this.boundOnMessage = this.onMessage.bind(this);
    window.addEventListener("message", this.boundOnMessage);
  }

  get bridge() {
    try {
      return this.iframe && this.iframe.contentWindow ? this.iframe.contentWindow.DSBridge : null;
    } catch (e) {
      return null;
    }
  }

  onMessage(event) {
    const data = event.data;
    if (!data || data.source !== "dualscreen-core") return;
    if (this.iframe && event.source !== this.iframe.contentWindow) return;

    const { type, payload } = data;
    if (type === "bridgeReady") {
      this.ready = true;
      if (this.pendingBootConfig && this.bridge) {
        const cfg = this.pendingBootConfig;
        this.pendingBootConfig = null;
        this.bridge.boot(cfg);
      }
      this.callbacks.onBridgeReady?.();
    } else if (type === "ready") {
      this.callbacks.onCoreReady?.(payload);
    } else if (type === "started") {
      this.started = true;
      this.callbacks.onStarted?.(payload);
    } else if (type === "autoSave") {
      this.callbacks.onAutoSave?.(payload.bytes);
    } else if (type === "telemetry") {
      this.callbacks.onTelemetry?.(payload);
    } else if (type === "pauseState") {
      this.callbacks.onPauseState?.(payload.paused);
    } else if (type === "saveLoadedOnBoot") {
      this.callbacks.onSaveLoadedOnBoot?.(payload);
    } else if (type === "error") {
      this.callbacks.onError?.(payload.message);
    }
  }

  boot(config) {
    this.destroy();
    this.ready = false;
    this.started = false;
    this.pendingBootConfig = config;

    const iframe = document.createElement("iframe");
    iframe.src = "core-frame.html?v=" + Date.now();
    iframe.allow = "autoplay; fullscreen; gamepad; microphone";
    iframe.setAttribute("aria-label", "Nintendo DS Emulator Screen");
    iframe.className = "ds-core-iframe";
    this.mountEl.innerHTML = "";
    this.mountEl.appendChild(iframe);
    this.iframe = iframe;
  }

  destroy() {
    if (this.bridge) {
      try {
        this.bridge.stop();
      } catch (e) {}
    }
    if (this.iframe) {
      this.iframe.remove();
      this.iframe = null;
    }
    this.ready = false;
    this.started = false;
    this.pendingBootConfig = null;
  }

  input(buttonId, pressed) {
    if (!this.bridge || !this.started) return;
    this.bridge.input(buttonId, pressed ? 1 : 0);
  }

  setLayout(layout) {
    return this.bridge ? this.bridge.setLayout(layout) : false;
  }

  setHybridRatio(ratio) {
    return this.bridge ? this.bridge.setHybridRatio(ratio) : false;
  }

  setScreenGap(gap) {
    return this.bridge ? this.bridge.setScreenGap(gap) : false;
  }

  setFrameskip(n) {
    return this.bridge ? this.bridge.setFrameskip(n) : false;
  }

  setRotation(deg) {
    return this.bridge ? this.bridge.setRotation(deg) : false;
  }

  setFastForward(active, ratio) {
    this.bridge?.setFastForward(active, ratio);
  }

  setPaused(paused) {
    this.bridge?.setPaused(paused);
  }

  restart() {
    this.bridge?.restart();
  }

  setMuted(muted) {
    this.bridge?.setMuted(muted);
  }

  setVolume(vol) {
    this.bridge?.setVolume(vol);
  }

  setSmoothVideo(smooth) {
    this.bridge?.setSmoothVideo(smooth);
  }

  applyCheats(cheats) {
    return this.bridge ? this.bridge.applyCheats(cheats) : false;
  }

  getSaveBytes() {
    return this.bridge ? this.bridge.getSaveBytes() : null;
  }

  injectSaveBytes(bytes, restart = false) {
    return this.bridge ? this.bridge.injectSaveBytes(bytes, restart) : false;
  }

  getStateBytes() {
    return this.bridge ? this.bridge.getStateBytes() : null;
  }

  loadStateBytes(bytes) {
    return this.bridge ? this.bridge.loadStateBytes(bytes) : false;
  }

  async takeScreenshot() {
    return this.bridge ? this.bridge.takeScreenshot() : null;
  }

  dispose() {
    this.destroy();
    window.removeEventListener("message", this.boundOnMessage);
  }
}
