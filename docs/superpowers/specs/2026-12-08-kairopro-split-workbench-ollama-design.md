# KairoPro v2.1 — "Institutional Split-Workbench" Full Redesign, Precision Graphics & 1-Click Ollama Hub

**Date:** 2026-12-08  
**Status:** Draft (Pending User Approval)  
**Target Version:** `2.1.0`

---

## 1. Intent & Why

The user diagnosed the exact aesthetic and functional ceiling of the current v2.0.1 app:
1. **Box-in-box "AI-generated" feel**: Heavy nested `rounded-3xl` → `rounded-2xl` → `rounded-xl` containers create 4 layers of visual frames that compete with market data instead of letting prices, trends, and trade levels breathe.
2. **Missing real trading-desk ergonomics**: Every asset currently requires navigating away from the scanner into a full-page sheet just to glance at a chart or Kairo Core plan, and there is no high-density pro screener table for scanning 10–15 instruments at once.
3. **Missing 1-Click Ollama Installation & Management**: Users who want full-power local LLMs (`qwen2.5:7b`, `qwen2.5:3b`, `llama3.2:3b`) via Ollama need a native in-app button to detect, install, start, and pull models without touching a terminal.
4. **Graphics & Motion Upgrade**: Status tracks (SL ↔ Entry ↔ TP1), gauges, and transitions need to move from chunky boxed progress bars to Swiss/Nordic **Precision Instrument SVG graphics** with meaningful spring physics.

### Goals
- Replace nested card-in-card clutter with an **Institutional Split-Workbench** (inspired by Linear, Apple Stocks macOS, and TradingView): open-canvas hairline dividers, cohesive **Nordic Slate & Deep Ocean** tonal depth (`Nordic Porcelain` Light + `Midnight Slate` Dark), zero rainbow clutter.
- Introduce **Dual View Modes** on the Market Scanner: **Pro Screener Table** (dense hairline rows with inline Vernier SL–Entry–TP ruler + real metrics) AND **Open-Canvas Editorial Grid** (flat hairline grid with zero nested inner boxes).
- Introduce a **Desktop Slide-In Split Quick-Inspector** (right-side drawer/pane on `xl+` viewports) so clicking any asset previews its live price, Vernier scale, mini chart / Kairo Core AI plan, and 1-click **ขยายเต็มจอ** without losing scanner scroll position.
- Ship a real **1-Click Ollama Installer, Daemon Starter & Model Puller** (backend API + Electron IPC + Settings UI) alongside Built-in WebGPU Edge AI and Cloud API in a unified **3-Tier Kairo Core AI Hub**.
- Redesign `TradeRangeTrackSVG` and telemetry gauges into **Precision Instrument SVG Vernier Scales** with spring-animated live price needles and directional tick ripples.
- Add real-data pro controls: **Live Market Tape + Session Countdown + Feed Latency (`ms`)**, **Pro Quant Screener Filters** (In Entry Zone, RSI < 30, Vol Surge ≥ 1.4x, R:R ≥ 2.0x, Near 52W Low), **News Risk Shield** (high-impact CPI/FOMC/NFP warning within 2h), and **Real Portfolio Exposure Radar** (category & USD/THB concentration).
- Full bug & accuracy audit across all 7 asset classes (`US_STOCK`, `US_ETF`, `TH_STOCK`, `TH_DR`, `GOLD`, `FOREX`, `CRYPTO`).

### Non-Goals & Strict Anti-Goals
- **STRICT ZERO Paper Trading / Simulated Trading**: No virtual balance, no mock orders, no fake fills. 100% real market data and real user portfolio holdings only.
- **No Legacy AI Re-Introduction**: Kairo Core Dual-Engine (`Engine A: Spot` vs `Engine B: Leveraged FX`) remains the single AI engine; no `Quant MTF`, no `AI Magic Map`, no Fibonacci lines on AI chart overlays.
- **No Unsolicited Remote Writes or Destructive Installs**: Ollama installation must use official Ollama installers / Homebrew with explicit user click, clear status streaming, and zero silent system mutations.

---

## 2. Approaches Considered

1. **Approach 1 (SELECTED): Institutional Split-Workbench**
   - Seamless Live Market Tape at top → hairline toolbar with Dual View (`ตารางโปร` | `การ์ดเปิด`) + Pro Quant Screener filters → main canvas with Desktop Split Quick-Inspector (right pane) + 1-click Fullscreen Detail.
   - *Trade-off*: Requires careful responsive breakpoint handling (`xl+` split-pane, `<xl` opens full detail directly). Delivers the sharpest leap from "boxed dashboard" to genuine pro trading software.
2. **Approach 2: Swiss Precision Atelier (Editorial Full-Bleed)**
   - Wide editorial whitespace with oversized typography and full-width strips.
   - *Trade-off*: Lower information density; fewer assets scannable per screen.
3. **Approach 3: Pro 3-Pane Command Deck**
   - Permanently locked 3-pane terminal (list | chart | AI).
   - *Trade-off*: High density on smaller laptop screens (1280–1366px); less inviting for casual/beginner users checking their watchlist.

---

## 3. Architecture & Component Design

### A. Seamless Shell & Live Market Tape (`src/App.tsx`, `src/components/LiveMarketTape.tsx`)
- **Live Market Tape Ribbon** (edge-to-edge hairline strip directly under the top bar, zero card box):
  - Displays real live global pulse benchmarks (`SET`, `S&P 500`, `NASDAQ`, `XAUUSD`, `BTC/USD`, `USD/THB`) as clean clickable inline tickers with directional tick flash.
  - Right edge shows **Real Market Session Countdown** (exact live countdown to next US/TH market open or close computed in `Asia/Bangkok` / `America/New_York` timezones) + **Real Feed Latency pill** (`LIVE • 48ms` measured from actual `/api/universe/live-batch` RTT, color-coded emerald `<400ms`, amber `<1200ms`, rose `>=1200ms` or offline).
- **Top Navigation Bar**: Clean, symmetrical 3-zone hairline header (`KairoPro` brand | `⌘K` search + filter trigger + single-line sort select | AI Hub live status pill + Theme + Settings + Alerts).

### B. Open-Canvas Market Scanner & Full-App Visual Unification (`src/components/SignalScannerView.tsx`, `StockDetailSheet.tsx`, `PortfolioView.tsx`, `ToolsView.tsx`, `FXTimingView.tsx`, `EconomicCalendarCard.tsx`)
- **Full-App Open-Canvas Commitment (Builder Call #1)**:
  - Migrate NOT ONLY Shell + Scanner + VisualWidgets + AI Hub, but ALSO `StockDetailSheet`, `PortfolioView`, `ToolsView`, `FXTimingView`, and `EconomicCalendarCard` onto the same open-canvas hairline Nordic Slate token system (removing nested `rounded-3xl` → `rounded-2xl` card-in-card wrappers and hardcoded light-only `bg-white`/`bg-[#FAFBFD]`/`text-[#111111]` classes) so switching tabs or clicking "ขยายเต็มจอ" never drops back into an older boxed aesthetic.
- **Eliminate 4-Layer Nested Boxes**:
  - Replace the top 6/6 rounded Bento boxes + Category box with a **unified, open hairline Market Header Strip**:
    - Compact Market Sentiment Meter + Clickable Signal Breadth Bar (`เข้าซื้อได้` / `รอก่อน` / `ระวัง`) + Compact Portfolio Summary inline strip — separated by `1px var(--kairo-border)` hairlines instead of nested card shells.
    - Clean scrollable Category Tabs + **Full-Universe Composable Pro Quant Screener Filters (Builder Call #4)**:
      - Implemented as synchronized full-universe AND query parameters (`quantFilters=inEntry,rsiOversold,volSurge,highRR,nearLow52`) in **BOTH** `server/marketApi.ts` and `src/engine/standaloneMarketEngine.ts` (never client-side 36-item-only filtering, so `filteredTotal` and `hasMore` remain 100% accurate across all 12,000+ assets):
        - `อยู่ในโซนเข้า` (live price inside `[idealEntryLow, idealEntryHigh]`)
        - `RSI < 30` (oversold)
        - `วอลุ่มพุ่ง` (`volume >= avgVolume30d * 1.4`)
        - `R:R ≥ 2x` (`signal.riskReward >= 2`)
        - `ใกล้ฐาน 52W` (`pct52 <= 20`)
      - Existing 5 beginner-friendly Smart Presets (`น่าสะสมตอนนี้`, `สายปันผลเด่น`, `กำลังวิ่งแรงวันนี้`, `หลบภัยทอง & แร่`, `ใกล้ขึ้น XD`) coexist neatly in a compact secondary preset row/popover without crowding the toolbar.
    - **View Mode Toggle** (persisted in `localStorage` under `kairo_scanner_view_v1`):
      1. **`ตารางโปร` (Pro Screener Table — Default on Desktop `lg+`)**: Crisp hairline rows (`divide-y divide-[var(--kairo-border)]`) with columns: Asset (Real Logo + Symbol + Full Name + Live dot) | Live Price & `% Change` (with directional flash) | **Inline Vernier SL–Entry–TP Scale** (interactive hover readout) | `52W` + `RSI` | `R:R` & Score | Quick Actions (`Pin`, `Copy`, `Alert`, `Star`).
      2. **`การ์ดเปิด` (Open-Canvas Grid — Default on Mobile, toggleable on Desktop)**: Flat hairline-separated cells (NO nested pod box, NO 3 boxed level tiles — just clean typography, a `1px` horizontal divider, and the full-width Precision Vernier SVG directly on the card surface!).
- **Desktop Split Quick-Inspector (`src/components/AssetQuickInspector.tsx`) (Builder Call #5)**:
  - On `xl+` viewports (`>=1280px`), clicking a row/card opens a smooth spring-animated **420px Sticky Right Inspector Pane** (separated by a clean `1px` hairline) showing:
    - Real Logo + Symbol + Live Price + Pin / Copy / Alert / Star + **ขยายเต็มจอ (`Expand`)** button & Close (`×`).
    - **News Risk Shield Banner** (checks real `/api/economic-calendar` high-impact events within 2 hours for USD/FX/Gold/Crypto/US Stocks).
    - **Lightweight Real-Data Mini Price Trajectory Chart** (clean SVG area/line rendered from abortable, 150ms-debounced `/api/universe/detail` daily candles so rapid row clicking never causes request races or lag).
    - **Full Interactive Vernier Scale** (`TradeRangeTrackSVG`) with `ภาพรวม / วิ่งสด Tick` + live hover R:R scrubber.
    - **Live Kairo Core AI Card**: displays persisted Kairo Core plan or instant deterministic Quant Fallback on row select (**never** fires automatic slow/costly Ollama or Cloud LLM calls while rapidly browsing rows); user clicks **"วิเคราะห์สดด้วย Kairo Core"** inside the inspector or expands to fullscreen to invoke live LLM inference.
  - Clicking **ขยายเต็มจอ** (or double-clicking any row, or single-clicking on `<xl` screens) opens the full `StockDetailSheet` with the TradingView chart and full fundamentals/news!

### C. Precision Instrument SVG Graphics (`src/components/VisualWidgets.tsx`)
- **Vernier Scale `TradeRangeTrackSVG`** (complete redesign):
  - **Compact / Inline mode** (for Pro Table rows & Open Grid):
    - Pure precision SVG/CSS hairline rail (`h-1.5` track with engraved micro tick graduations at 10% intervals, zero chunky glowing cartoon pills!).
    - Crisp translucent **Entry Zone Bracket** (`[===]`) in warm metallic sand (`#B47415` / `#E5AF52`).
    - Subtle directional fill hairline from Entry Anchor to Live Price (`#0F9670` sage-emerald toward TP, `#C83E56` muted-rose toward SL).
    - **Precision Needle Pin**: thin vertical cursor bar + micro top pointer diamond gliding with smooth spring easing, plus a single subtle radial ripple ring ONLY when a real price tick arrives.
    - Directly below the scale (no inner boxes!): clean typographic alignment `SL 3,827 (-0.9%)` · `Entry 3,860` · `TP1 3,965 (+2.7%)` in `tabular-nums`.
  - **Full Interactive mode** (in Quick Inspector & Kairo Core Panel):
    - Interactive crosshair scrubber computing real-time simulated `R:R` at any cursor coordinate, crisp `ภาพรวม / วิ่งสด Tick` segmented switch, and live distance in `%` and `pips` (for Engine B).
- **Mini 52W Range Hairline** & upgraded `RsiGaugeSVG` / `MiniScoreRing` / `TechnicalMatrixSVG` aligned to the same Swiss precision instrument aesthetic (thin strokes, engraved ticks, crisp `tabular-nums`, zero heavy box shadows).

### D. 1-Click Ollama Installer & Unified 3-Tier AI Hub (Builder Calls #2 & #3)
- **Backend Endpoints (`server/marketApi.ts`)** + **Electron IPC (`electron/main.cjs` & `electron/preload.cjs`)**:
  1. `GET /api/ai/ollama/status` (`kairo:ollamaStatus`):
     - Checks known install paths explicitly without relying solely on packaged Electron's minimal `PATH` (macOS: `/Applications/Ollama.app`, `~/Applications/Ollama.app`, `/opt/homebrew/bin/ollama`, `/usr/local/bin/ollama`; Windows: `%LOCALAPPDATA%\Programs\Ollama\ollama.exe`; plus `which ollama`).
     - Probes `http://127.0.0.1:11434/api/tags` (1.5s timeout) to report `{ installed, running, endpoint, models: string[], platform: 'darwin' | 'win32' | 'linux' }`.
  2. `POST /api/ai/ollama/install` (`kairo:ollamaInstall`):
     - **Explicitly user-triggered only; zero silent `sudo` or interactive TTY `brew` hangs**.
     - Strict HTTPS-only download from `https://ollama.com/download/...` with magic-byte verification (`PK` zip header on macOS / `MZ` PE header on Windows) before extraction/launch.
     - On **macOS**: downloads official `https://ollama.com/download/Ollama-darwin.zip` to user temp/Downloads, safely unzips `Ollama.app` into `~/Applications/Ollama.app` (user-owned, zero admin password needed, avoids `/tmp` App Translocation), and opens it.
     - On **Windows**: downloads official `https://ollama.com/download/OllamaSetup.exe` into user Downloads and opens the official installer GUI via `shell.openPath`.
     - In pure web browser mode (no Electron/local server): opens `https://ollama.com/download` + shows copyable install command.
  3. `POST /api/ai/ollama/start` (`kairo:ollamaStart`):
     - Launches `/Applications/Ollama.app` / `~/Applications/Ollama.app` (macOS) or spawns detached `ollama serve` using resolved binary path (strictly fixed argv, zero shell interpolation), and polls `http://127.0.0.1:11434/api/tags` up to 8 seconds until live.
  4. `POST /api/ai/ollama/pull` + `GET /api/ai/ollama/pull-status` (`kairo:ollamaPull`):
     - Validates `model` against a strict allowlist regex (`/^[a-z0-9._:-]{2,64}$/i`) and tracks NDJSON progress from `http://127.0.0.1:11434/api/pull` for recommended Kairo Core models (`qwen2.5:3b`, `qwen2.5:7b`, `llama3.2:3b`). Automatically sets `localBaseUrl = 'http://127.0.0.1:11434/v1'` & `localModel` on completion.
  5. **Local LLM Timeout**: Extend `LOCAL_LLM` inference timeout in both `server/marketApi.ts` and `electron/main.cjs` (`kairo:invokeAI`) from 35s to **90s** so cold-loading `qwen2.5:7b` into RAM/VRAM succeeds reliably.
- **Unified 3-Tier AI Hub + Preserved Power-User Modes (`src/components/AppSettingsModal.tsx`, `src/engine/kairoCoreEngine.ts`)**:
  - Preserves all 6 `KairoAIProvider` types (`AUTO`, `LOCAL_LLM`, `EMBEDDED_EDGE`, `GEMINI`, `OPENAI_COMPAT`, `QUANT_ONLY`) and existing `kairo_app_settings_v1` user settings (including custom LM Studio base URL).
  - Visual UI organized cleanly into **3 Primary Tiers** (**Ollama Local AI** • **Built-in WebGPU Edge AI** • **Cloud API**) plus compact `โหมดอัตโนมัติ (AUTO)` and `Quant Offline` pills.
  - Updated `AUTO` priority in `kairoCoreEngine.ts`: when a local Ollama endpoint is active/configured (`localBaseUrl` reachable), try **Ollama Local** first → **Built-in WebGPU** → **Gemini** → **OpenAI-Compatible** → **Quant Fallback**.
  - Compact 1-click **"ติดตั้ง Ollama / Built-in AI"** banner inside `KairoCorePanel.tsx` when running in Quant Fallback mode.

### E. Real Portfolio Exposure Radar & News Risk Shield
- **`PortfolioView.tsx` — Real Portfolio Exposure Radar**:
  - Adds a clean hairline **Exposure & Concentration Strip** computed 100% from real `portfolioSummary.holdings`:
    - Asset-Class Weight Bar (US Stocks, Thai Stocks, ETF, Gold, Forex, Crypto)
    - Currency Exposure Bar (`USD` vs `THB` %)
    - Automatic calm caution badge when any single holding `> 35%` or any single currency/class `> 65%`.
- **`src/utils/newsRiskShield.ts`** (pure, unit-tested helper):
  - Evaluates real upcoming `/api/economic-calendar` events (`impact === 'HIGH'`) within ±120 minutes for the asset's currency/market (`USD` for US Stocks/Crypto/Gold/USD pairs, `EUR`/`GBP`/`JPY` for FX pairs) and returns a crisp, actionable caution pill when high-volatility macro news is imminent.

### F. App-Wide Bug & Accuracy Audit
- Fix any remaining real-time data edge cases, verify ALL 7 asset classes (`US_STOCK`, `US_ETF`, `TH_STOCK`, `TH_DR`, `GOLD`, `FOREX`, `CRYPTO`) have authentic logos, accurate prices, accurate Engine A / Engine B routing, accurate Lot/Share math, zero console errors, and clean TypeScript + Vite build (`v2.1.0`).

---

## 4. Verification Plan
1. **Unit Tests (`npm test`)**:
   - Keep all 17 existing tests green + add new tests for:
     - `tests/newsRiskShield.test.mjs` (imminent high-impact macro event detection per asset class/currency)
     - `tests/ollamaSecurity.test.mjs` (strict model name allowlist validation, loopback-only Ollama endpoints)
     - `tests/quantScreener.test.mjs` (real-data screener filter predicates: In Entry Zone, RSI < 30, Vol Surge, R:R >= 2x, Near 52W Low)
2. **Production Build (`npm run build`)**: `tsc -b && vite build` with 0 errors.
3. **Live Browser Visual QA**:
   - Inspect both Light (`Nordic Porcelain`) & Dark (`Midnight Slate`) modes at desktop (`1366x860`) and mobile (`390x844`).
   - Verify **Pro Screener Table** ↔ **Open-Canvas Grid** switching, **Split Quick-Inspector** slide-in + 1-click Expand Fullscreen, **Live Market Tape + Session Countdown + Feed Latency `ms`**, **Precision Vernier SVG scale**, **Ollama 1-Click Hub UI** in Settings, **Portfolio Exposure Radar**, real Crypto logos, and **0 console errors**.
