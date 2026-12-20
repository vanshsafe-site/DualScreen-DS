# DualScreen DS — Browser Nintendo DS Emulator

A zero-build, privacy-first browser-based Nintendo DS emulator built around real WebAssembly emulator cores (`DeSmuME 2015`, `DeSmuME`, and `melonDS` via EmulatorJS 4.2.3), with **two genuinely separate interfaces**:

- **PC Studio UI** — dark obsidian workstation layout with a theater dual-screen viewport, drag-and-drop ROM/save loading, collapsible right inspector sidebar (Saves, Controls, Engine & BIOS), keyboard shortcuts, and live FPS telemetry.
- **Mobile Handheld UI** — tactile Nintendo DS/DSi-inspired console deck with a portrait vertical clamshell AND an automatic landscape side-by-side handheld layout, 8-way sliding D-pad, multi-touch thumb-rolling ABXY buttons, L/R shoulders, SELECT/START, haptic vibration, hinge quick bar, and slide-up bottom sheets.

You can switch between **Auto**, **PC**, and **Mobile** UI modes anytime without reloading your running game!

## Features

- **Upload your own ROMs** (`.nds`, `.dsi`, `.zip`, `.7z`) — parses the real NDS header & extracts the 32×32 cartridge pixel icon directly in the browser (without reading an entire 512 MB ROM into RAM first).
- **Portable Save Files (`.sav`, `.srm`, `.dsv`)**:
  - Auto-saves your battery save locally into IndexedDB every 25 seconds, on tab switch, and on exit.
  - **Download `.sav`** produces standard raw DS save files (e.g. 512 KB for *Pokémon Black 2*) compatible with melonDS, DeSmuME, DraStic, and Delta.
  - **Import `.sav` / `.srm` / `.dsv`** automatically strips DeSmuME's `.dsv` footer and converts it to raw `.sav` before loading.
- **3 Save State Slots** stored per ROM in IndexedDB, plus `.state` file export/import.
- **Cheats (Action Replay DS & `.cht`)**: Add multi-line Action Replay DS codes (auto-normalized for RetroArch cores), toggle ON/OFF live mid-game, edit/delete, persist per ROM in IndexedDB, and import/export standard `.cht` files (also drag-and-drop!). Available in both PC Inspector (**Cheats** tab) and Mobile Handheld (**Menu → Cheats**).
- **Custom Key Settings**: Click-to-rebind every DS button (`D-Pad`, `A/B/X/Y`, `L/R`, `Start/Select`, `Mic`) and studio shortcut (`Fast-Forward`, `Quick Save/Load`, `Pause`, `Screenshot`) live mid-game with conflict swapping, `Esc` to cancel, and presets (`Classic Arrows`, `WASD Gamer`, `One-Hand Arrows`).
- **Core Switcher**:
  - `DeSmuME 2015` (default) — fast, **no BIOS files needed**.
  - `DeSmuME` — higher accuracy, no BIOS needed.
  - `melonDS` — recommended for newer DSi-enhanced hacks (like *Pokémon Boundless Black 2* / *Blaze Black 2*); supports optional `bios7.bin`, `bios9.bin`, and `firmware.bin` uploads stored locally.
- **100% Client-Side** — ROMs and saves never leave your device.

## Running Locally on Windows

No Node.js or Python required! Simply run the included PowerShell server:

```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```

This starts a local server at `http://localhost:8080/` and opens your browser.

To open on your phone on the same Wi-Fi, you can host the folder on any static HTTPS host (GitHub Pages, Netlify, Cloudflare Pages, Vercel) or install it as a PWA via **Add to Home Screen**.

## Playing *Pokémon Black 2* / *Pokémon Boundless Black 2*

1. Load your `.nds` ROM (256–512 MB hacks take ~10–25 seconds to unpack into WebAssembly memory on first boot).
2. If you experience graphical glitches or freezes on a newer ROM hack, switch the core to **melonDS** in the **Engine** tab (PC) or **Menu → Core** (Mobile).
3. Save **inside the game** (Start → Save), then click **Download .sav** (or press `Ctrl+S` on PC) to keep a portable backup you can upload on any other device.

## PC Keyboard Controls

| DS Control | Key |
|---|---|
| D-Pad | Arrow Keys |
| A / B / X / Y | `X` / `Z` / `S` / `A` |
| L / R | `Q` / `E` |
| Start / Select | `Enter` / `Shift` |
| Touch Stylus | Mouse Click / Drag |
| Microphone | `M` |
| Fast-Forward (Hold) | `Space` |
| Quick Save / Load State | `F5` / `F8` |
| Download `.sav` | `Ctrl + S` |
| Pause / Resume | `P` |

## Legal Note

This project does not include any copyrighted games, ROMs, or Nintendo BIOS/firmware files. Only use ROMs and BIOS files you legally own or homebrew titles.
