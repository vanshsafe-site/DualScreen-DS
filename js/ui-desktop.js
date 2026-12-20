/**
 * PC Studio Keyboard Shortcuts & Drag-and-Drop Overlay
 */

export function bindDesktopShortcuts(handlers) {
  let spaceHeld = false;

  window.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (!handlers.isDesktopMode() || !handlers.isGameRunning()) return;

    // Hold Space for instant Fast-Forward
    if (e.code === "Space" && !e.repeat) {
      e.preventDefault();
      spaceHeld = true;
      handlers.onHoldFastForward(true);
      return;
    }

    // F5 Quick Save State / F8 Quick Load State
    if (e.code === "F5") {
      e.preventDefault();
      handlers.onQuickSaveState();
      return;
    }
    if (e.code === "F8") {
      e.preventDefault();
      handlers.onQuickLoadState();
      return;
    }

    // Ctrl+S: Download .sav backup immediately
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      handlers.onDownloadSave();
      return;
    }

    // P: Pause / Resume
    if (e.key.toLowerCase() === "p" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      handlers.onTogglePause();
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "Space" && spaceHeld) {
      spaceHeld = false;
      handlers.onHoldFastForward(false);
    }
  });

  window.addEventListener("blur", () => {
    if (spaceHeld) {
      spaceHeld = false;
      handlers.onHoldFastForward(false);
    }
  });
}

export function bindGlobalDropZone(onFileDropped) {
  const overlay = document.getElementById("drop-overlay");
  const pcDropCard = document.getElementById("pc-drop-card");
  let dragDepth = 0;

  const isFileDrag = (e) =>
    e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");

  window.addEventListener("dragenter", (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth++;
    overlay?.classList.remove("hidden");
    pcDropCard?.classList.add("drag-over");
  });

  window.addEventListener("dragover", (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });

  window.addEventListener("dragleave", (e) => {
    if (!isFileDrag(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      overlay?.classList.add("hidden");
      pcDropCard?.classList.remove("drag-over");
    }
  });

  window.addEventListener("drop", (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth = 0;
    overlay?.classList.add("hidden");
    pcDropCard?.classList.remove("drag-over");
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length) onFileDropped(files);
  });
}
