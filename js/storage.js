/**
 * IndexedDB Persistence Layer for DualScreen DS Emulator
 * Stores:
 *   - romMeta: recent cartridge metadata (title, gameCode, extracted icon, lastPlayed, saveSize)
 *   - romFiles: optional cached ROM blobs (for <= 600MB quick resume if user opts in)
 *   - saves: auto-saved & imported battery saves (.sav raw bytes)
 *   - states: save state snapshots per ROM + slot (1..3)
 *   - bios: optional bios7.bin / bios9.bin / firmware.bin for melonDS
 */

const DB_NAME = "dualscreen-ds-db";
const DB_VERSION = 2;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains("romMeta")) {
        db.createObjectStore("romMeta", { keyPath: "romId" });
      }
      if (!db.objectStoreNames.contains("romFiles")) {
        db.createObjectStore("romFiles", { keyPath: "romId" });
      }
      if (!db.objectStoreNames.contains("saves")) {
        db.createObjectStore("saves", { keyPath: "romId" });
      }
      if (!db.objectStoreNames.contains("states")) {
        db.createObjectStore("states", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("bios")) {
        db.createObjectStore("bios", { keyPath: "name" });
      }
      if (!db.objectStoreNames.contains("cheats")) {
        db.createObjectStore("cheats", { keyPath: "romId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function idbGet(store, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(store, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const req = tx.objectStore(store).put(value);
    req.onsuccess = () => resolve(value);
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(store, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const req = tx.objectStore(store).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbGetAll(store) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

// ---------- ROM Library ----------

export async function saveRomMeta(meta) {
  return idbPut("romMeta", { ...meta, lastPlayed: Date.now() });
}

export async function listRomMeta() {
  const all = await idbGetAll("romMeta");
  return all.sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
}

export async function deleteRomEntry(romId) {
  await idbDelete("romMeta", romId);
  await idbDelete("romFiles", romId);
  await idbDelete("saves", romId);
  for (let slot = 1; slot <= 3; slot++) {
    await idbDelete("states", `${romId}:slot:${slot}`);
  }
}

export async function cacheRomFile(romId, file) {
  try {
    await idbPut("romFiles", { romId, blob: file, name: file.name, cachedAt: Date.now() });
    return true;
  } catch (err) {
    console.warn("Could not cache ROM (likely quota limit):", err);
    return false;
  }
}

export async function getCachedRomFile(romId) {
  const rec = await idbGet("romFiles", romId);
  if (!rec || !rec.blob) return null;
  try {
    return new File([rec.blob], rec.name || "game.nds", { type: "application/octet-stream" });
  } catch (e) {
    return rec.blob;
  }
}

// ---------- Battery Saves (.sav) ----------

export async function saveBatterySave(romId, bytes, fileName, source = "autosave") {
  const copy = new Uint8Array(bytes);
  const record = {
    romId,
    fileName,
    bytes: copy,
    sizeBytes: copy.length,
    updatedAt: Date.now(),
    source
  };
  await idbPut("saves", record);
  const meta = await idbGet("romMeta", romId);
  if (meta) {
    meta.lastSaveAt = record.updatedAt;
    meta.saveSizeBytes = copy.length;
    await idbPut("romMeta", meta);
  }
  return record;
}

export async function getBatterySave(romId) {
  return idbGet("saves", romId);
}

export async function listAllSaves() {
  const all = await idbGetAll("saves");
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

// ---------- Save States (.state) ----------

export async function saveStateSlot(romId, slot, bytes) {
  const copy = new Uint8Array(bytes);
  const record = {
    id: `${romId}:slot:${slot}`,
    romId,
    slot,
    bytes: copy,
    sizeBytes: copy.length,
    updatedAt: Date.now()
  };
  await idbPut("states", record);
  return record;
}

export async function getStateSlot(romId, slot) {
  return idbGet("states", `${romId}:slot:${slot}`);
}

export async function listStateSlots(romId) {
  const results = [];
  for (let slot = 1; slot <= 3; slot++) {
    const rec = await getStateSlot(romId, slot);
    results.push({ slot, record: rec });
  }
  return results;
}

// ---------- BIOS Files ----------

export async function saveBiosFile(name, bytes) {
  const copy = new Uint8Array(bytes);
  return idbPut("bios", { name, bytes: copy, sizeBytes: copy.length, updatedAt: Date.now() });
}

export async function listBiosFiles() {
  return idbGetAll("bios");
}

export async function getBiosMap() {
  const all = await listBiosFiles();
  const map = {};
  for (const rec of all) {
    map[rec.name] = new Blob([rec.bytes], { type: "application/octet-stream" });
  }
  return map;
}

export async function deleteBiosFile(name) {
  return idbDelete("bios", name);
}

// ---------- Cheats (per ROM) ----------

export async function getCheats(romId) {
  if (!romId) return [];
  const rec = await idbGet("cheats", romId);
  return rec && Array.isArray(rec.items) ? rec.items : [];
}

export async function saveCheats(romId, items) {
  if (!romId) return [];
  const clean = Array.isArray(items) ? items : [];
  await idbPut("cheats", { romId, items: clean, updatedAt: Date.now() });
  return clean;
}

// ---------- Lightweight Preferences (localStorage) ----------

const PREFS_KEY = "dualscreen-ds-prefs-v1";

const DEFAULT_PREFS = {
  uiMode: "auto",         // "auto" | "desktop" | "mobile"
  core: "desmume2015",    // "desmume2015" | "desmume" | "melonds"
  layout: "top/bottom",   // top/bottom | bottom/top | left/right | right/left | hybrid/top | hybrid/bottom | hybrid/top-both | hybrid/bottom-both | top only | bottom only | quick switch
  hybridRatio: "2:1",     // "2:1" | "3:1"
  screenGap: "0",         // "0" | "16" | "32" | "64" | "90"
  rotation: 0,            // 0 | 90 | 180 | 270
  fastForwardRatio: 2.0,  // 1.5 | 2.0 | 3.0 | 4.0
  volume: 0.7,
  muted: false,
  smoothVideo: false,
  frameskip: "0",         // "0" | "1" | "2" | "3"
  haptics: true,
  cacheRoms: true,
  inspectorOpen: true
};

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch (e) {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(partial) {
  const next = { ...loadPrefs(), ...partial };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch (e) {}
  return next;
}
