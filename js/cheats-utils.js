/**
 * DS Cheat Code Utilities
 * Supports Action Replay DS multi-line codes, RetroArch '+' format, and .cht import/export.
 */

/**
 * Normalize user-pasted DS cheat codes (Action Replay / GameShark / RetroArch)
 * into RetroArch's expected format: "XXXXXXXX YYYYYYYY+XXXXXXXX YYYYYYYY".
 */
export function normalizeCheatCode(raw) {
  if (!raw) return "";
  const cleaned = String(raw)
    .replace(/\r/g, "\n")
    .split(/[\n,+;]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      // Collapse internal whitespace
      const compact = line.replace(/\s+/g, " ").toUpperCase();
      // If a user pasted 16 continuous hex digits with no space, split into 8 + 8
      if (/^[0-9A-F]{16}$/.test(compact)) {
        return `${compact.slice(0, 8)} ${compact.slice(8)}`;
      }
      // If user pasted multiple pairs on one line separated by spaces, split every 2 words
      const parts = compact.split(" ");
      if (parts.length > 2 && parts.length % 2 === 0 && parts.every((p) => /^[0-9A-F]+$/.test(p))) {
        const pairs = [];
        for (let i = 0; i < parts.length; i += 2) {
          pairs.push(`${parts[i]} ${parts[i + 1]}`);
        }
        return pairs.join("+");
      }
      return compact;
    })
    .filter(Boolean);

  return cleaned.join("+");
}

/**
 * Format normalized code for readable multi-line preview
 */
export function formatCheatPreview(code) {
  const parts = String(code || "").split("+").filter(Boolean);
  if (parts.length <= 1) return parts[0] || "";
  return `${parts[0]} (+${parts.length - 1} line${parts.length - 1 > 1 ? "s" : ""})`;
}

/**
 * Parse a RetroArch .cht file (or simple "Name: CODE" text lines)
 */
export function parseCheatFile(text) {
  if (!text) return [];
  const entries = {};
  let foundRetroArch = false;

  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^cheat(\d+)_(desc|code|enable)\s*=\s*"?([^"]*)"?$/i);
    if (m) {
      foundRetroArch = true;
      const idx = m[1];
      const field = m[2].toLowerCase();
      const val = m[3].trim();
      if (!entries[idx]) entries[idx] = { desc: "", code: "", enabled: false };
      if (field === "desc") entries[idx].desc = val;
      if (field === "code") entries[idx].code = normalizeCheatCode(val);
      if (field === "enable") entries[idx].enabled = val.toLowerCase() === "true" || val === "1";
    }
  }

  if (foundRetroArch) {
    return Object.keys(entries)
      .sort((a, b) => Number(a) - Number(b))
      .map((k, i) => ({
        id: `cht-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        name: entries[k].desc || `Cheat ${i + 1}`,
        code: entries[k].code,
        enabled: !!entries[k].enabled
      }))
      .filter((c) => c.code);
  }

  // Fallback: treat entire text as a single pasted cheat code if it looks like hex
  const single = normalizeCheatCode(text);
  if (single && /[0-9A-F]{4,}/i.test(single)) {
    return [
      {
        id: `cht-${Date.now()}-0`,
        name: "Imported Cheat",
        code: single,
        enabled: false
      }
    ];
  }
  return [];
}

/**
 * Export cheats to standard RetroArch .cht format
 */
export function exportCheatsToCht(cheats) {
  const list = Array.isArray(cheats) ? cheats : [];
  const lines = [`cheats = ${list.length}`, ""];
  list.forEach((c, i) => {
    const safeDesc = String(c.name || `Cheat ${i + 1}`).replace(/"/g, "'");
    const safeCode = normalizeCheatCode(c.code);
    lines.push(`cheat${i}_desc = "${safeDesc}"`);
    lines.push(`cheat${i}_code = "${safeCode}"`);
    lines.push(`cheat${i}_enable = ${c.enabled ? "true" : "false"}`);
    lines.push("");
  });
  return lines.join("\n");
}
