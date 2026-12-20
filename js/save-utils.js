/**
 * NDS ROM Header Parser + Icon Extractor + Save File (.sav / .srm / .dsv) Utilities
 * Pure client-side binary utilities — reads only the header/banner slice of 256-512MB ROMs!
 */

const DESMUME_FOOTER_MARKER = "|<--Snip above here";
const STANDARD_DS_SAVE_SIZES = [512, 8192, 65536, 262144, 524288, 1048576, 8388608];

/**
 * Decode BGR555 16-bit color to [R, G, B, A]
 */
function bgr555ToRgba(val, isTransparent) {
  if (isTransparent) return [0, 0, 0, 0];
  const r = ((val & 0x1f) << 3) | ((val & 0x1f) >> 2);
  const g = (((val >> 5) & 0x1f) << 3) | (((val >> 5) & 0x1f) >> 2);
  const b = (((val >> 10) & 0x1f) << 3) | (((val >> 10) & 0x1f) >> 2);
  return [r, g, b, 255];
}

/**
 * Parse a .nds File/Blob header quickly without loading the entire 512MB file into RAM!
 */
export async function parseNdsHeader(file) {
  const fallbackName = file.name.replace(/\.(nds|dsi|zip|7z)$/i, "");
  const isZip = /\.(zip|7z)$/i.test(file.name);

  const baseInfo = {
    fileName: file.name,
    displayTitle: fallbackName.replace(/[_]+/g, " ").trim(),
    subTitle: isZip ? "Compressed ROM Archive" : "Nintendo DS Cartridge",
    gameCode: isZip ? "ZIP" : "NDS",
    shortTitle: fallbackName.slice(0, 12).toUpperCase(),
    makerCode: "",
    unitCode: 0,
    isDsiEnhanced: false,
    sizeBytes: file.size,
    iconDataUrl: null,
    romId: makeRomId(file.name, file.size, isZip ? "ZIP" : "NDS"),
    isArchive: isZip
  };

  if (isZip || file.size < 0x200) return baseInfo;

  try {
    const headerBuf = await file.slice(0, 0x200).arrayBuffer();
    const view = new DataView(headerBuf);
    const bytes = new Uint8Array(headerBuf);

    // Offset 0x000: 12-byte ASCII Game Title
    const shortTitle = decodeAscii(bytes, 0x000, 12).trim();
    // Offset 0x00C: 4-byte ASCII Game Code (e.g. IREO for Pokemon Black 2)
    const gameCode = decodeAscii(bytes, 0x00c, 4).replace(/[^A-Z0-9]/g, "") || "NDS";
    // Offset 0x010: 2-byte Maker Code
    const makerCode = decodeAscii(bytes, 0x010, 2).replace(/[^A-Z0-9]/g, "");
    // Offset 0x012: Unit Code (0x00 = NDS, 0x02 = NDS+DSi enhanced, 0x03 = DSi only)
    const unitCode = view.getUint8(0x012);
    // Offset 0x068: Icon/Title banner offset (uint32 LE)
    const bannerOffset = view.getUint32(0x068, true);

    let iconDataUrl = null;
    let bannerTitle = "";
    let bannerSub = "";

    if (bannerOffset > 0 && bannerOffset + 0x840 <= file.size) {
      const bannerBuf = await file.slice(bannerOffset, bannerOffset + 0x840).arrayBuffer();
      const bBytes = new Uint8Array(bannerBuf);
      const bView = new DataView(bannerBuf);

      // Version check (usually 0x0001, 0x0002, 0x0003, or 0x0103)
      const version = bView.getUint16(0x000, true);
      if (version >= 1) {
        iconDataUrl = extractBannerIcon(bBytes, bView);
        // English title at offset 0x340 (256 bytes, UTF-16LE, newline-separated)
        const rawEng = decodeUtf16LE(bBytes, 0x340, 256);
        const lines = rawEng.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length >= 1) bannerTitle = lines[0];
        if (lines.length >= 2) bannerSub = lines.slice(1).join(" · ");
      }
    }

    const displayTitle = bannerTitle || (shortTitle && shortTitle !== "NDS" ? shortTitle : baseInfo.displayTitle);
    // Prefer filename if ROM hack kept vanilla banner (e.g. "Pokemon Boundless Black 2.nds")
    const hackHint = /boundless|blaze|volt|renegade|sacred|storm|drayano|redux|plus|hack|kaizo|platinum|black\s*2|white\s*2/i;
    const finalTitle = hackHint.test(fallbackName) && fallbackName.length > displayTitle.length
      ? fallbackName.replace(/[_]+/g, " ").trim()
      : displayTitle;

    return {
      ...baseInfo,
      shortTitle: shortTitle || baseInfo.shortTitle,
      displayTitle: finalTitle,
      subTitle: bannerSub || (unitCode === 2 ? "DSi-Enhanced Cartridge" : "Nintendo DS Cartridge"),
      gameCode,
      makerCode,
      unitCode,
      isDsiEnhanced: unitCode === 2 || unitCode === 3,
      iconDataUrl,
      romId: makeRomId(file.name, file.size, gameCode)
    };
  } catch (err) {
    console.warn("NDS header parse fallback:", err);
    return baseInfo;
  }
}

function extractBannerIcon(bytes, view) {
  try {
    // 32x32 4bpp tiled bitmap at offset 0x020 (512 bytes)
    // 16-color BGR555 palette at offset 0x220 (32 bytes)
    const palette = [];
    for (let i = 0; i < 16; i++) {
      const col = view.getUint16(0x220 + i * 2, true);
      palette.push(bgr555ToRgba(col, i === 0));
    }

    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(32, 32);

    let src = 0x020;
    for (let ty = 0; ty < 4; ty++) {
      for (let tx = 0; tx < 4; tx++) {
        for (let py = 0; py < 8; py++) {
          for (let px = 0; px < 8; px += 2) {
            const byte = bytes[src++];
            const p0 = byte & 0x0f;
            const p1 = (byte >> 4) & 0x0f;
            const x0 = tx * 8 + px;
            const y0 = ty * 8 + py;
            const idx0 = (y0 * 32 + x0) * 4;
            const idx1 = (y0 * 32 + x0 + 1) * 4;
            const c0 = palette[p0];
            const c1 = palette[p1];
            img.data[idx0] = c0[0]; img.data[idx0 + 1] = c0[1]; img.data[idx0 + 2] = c0[2]; img.data[idx0 + 3] = c0[3];
            img.data[idx1] = c1[0]; img.data[idx1 + 1] = c1[1]; img.data[idx1 + 2] = c1[2]; img.data[idx1 + 3] = c1[3];
          }
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL("image/png");
  } catch (e) {
    return null;
  }
}

function decodeAscii(bytes, start, len) {
  let out = "";
  for (let i = 0; i < len && start + i < bytes.length; i++) {
    const c = bytes[start + i];
    if (c === 0) break;
    if (c >= 32 && c <= 126) out += String.fromCharCode(c);
  }
  return out;
}

function decodeUtf16LE(bytes, start, byteLen) {
  let out = "";
  for (let i = 0; i < byteLen - 1 && start + i + 1 < bytes.length; i += 2) {
    const code = bytes[start + i] | (bytes[start + i + 1] << 8);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

export function makeRomId(fileName, sizeBytes, gameCode) {
  const clean = fileName.replace(/\.(nds|dsi|zip|7z)$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${gameCode.toLowerCase()}-${clean.slice(0, 42)}-${Math.round(sizeBytes / 1024)}`;
}

/**
 * Normalize an uploaded save file (.sav, .srm, .dsv) to raw SRAM/Flash bytes.
 * Automatically strips DeSmuME's proprietary .dsv footer!
 */
export function normalizeSaveToRaw(uint8, fileName = "") {
  if (!uint8 || !uint8.length) return { bytes: new Uint8Array(0), convertedFrom: null };

  // Check for DeSmuME .dsv footer (last ~256 bytes)
  const tailStart = Math.max(0, uint8.length - 300);
  const decoder = new TextDecoder("ascii", { fatal: false });
  const tailText = decoder.decode(uint8.subarray(tailStart));
  const markerIdx = tailText.indexOf(DESMUME_FOOTER_MARKER);

  if (markerIdx !== -1) {
    const cutAt = tailStart + markerIdx;
    // Also snap cleanly to nearest standard DS save size if within a few bytes
    const raw = uint8.slice(0, cutAt);
    return { bytes: raw, convertedFrom: "DeSmuME (.dsv → raw .sav)" };
  }

  // Fallback check if file extension is .dsv and size is slightly larger than a power-of-2 DS save
  if (/\.dsv$/i.test(fileName)) {
    for (const std of STANDARD_DS_SAVE_SIZES) {
      if (uint8.length > std && uint8.length - std <= 512) {
        return { bytes: uint8.slice(0, std), convertedFrom: "DeSmuME (.dsv → raw .sav)" };
      }
    }
  }

  return { bytes: new Uint8Array(uint8), convertedFrom: null };
}

/**
 * Strip extension to get a clean base name for downloaded .sav/.srm/.state files
 */
export function getBaseSaveName(fileName) {
  return (fileName || "ds-game").replace(/\.(nds|dsi|zip|7z|sav|srm|dsv)$/i, "").trim() || "ds-game";
}

/**
 * Trigger a browser file download from Uint8Array or Blob
 */
export function triggerDownload(data, fileName, mime = "application/octet-stream") {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

/**
 * Format file sizes cleanly (e.g. "256.0 MB", "512 KB")
 */
export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatTimeAgo(ts) {
  if (!ts) return "Never";
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 10) return "Just now";
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}
