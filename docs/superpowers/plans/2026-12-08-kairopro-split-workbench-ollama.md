# KairoPro v2.1 — Institutional Split-Workbench, Precision Graphics & 1-Click Ollama Hub Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (Native execution previously selected by user) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild KairoPro's frontend and backend into an open-canvas **Institutional Split-Workbench** (zero nested card-in-card clutter) with Precision Vernier SVG graphics, Pro Screener Table + Open Grid + Desktop Split Quick-Inspector, Live Market Tape with real Session Countdown & Feed Latency, Full-Universe Pro Quant Screener filters, News Risk Shield, Real Portfolio Exposure Radar, and a real 1-Click Ollama Installer/Manager + 3-Tier AI Hub.

**Architecture:** Clean open-canvas hairline surfaces (`Nordic Porcelain` Light + `Midnight Slate` Dark) replace nested boxes across all views. Pure, unit-tested domain modules (`quantScreener.ts`, `newsRiskShield.ts`, `ollamaManager.ts`, `marketSessionCountdown.ts`) power both the Vite/Node backend (`server/marketApi.ts`), packaged Electron (`electron/main.cjs`), and standalone PWA engine (`src/engine/standaloneMarketEngine.ts`) in lockstep.

**Tech Stack:** React 19, TypeScript 5.8, Tailwind CSS v4, Framer Motion, Lightweight Charts v5, Vite 6, Electron 34, `@mlc-ai/web-llm`, native Node `test` runner + `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-08-kairopro-split-workbench-ollama-design.md`

## Global Constraints

- **STRICT ZERO Paper Trading / Simulated Trading**: 100% real market data and real user portfolio holdings only.
- **Kairo Core Dual-Engine AI Only**: No legacy `Quant MTF`, no `AI Magic Map`, no Fibonacci lines on AI chart overlays.
- **Impeccable Craft Floor**: No eyebrow kickers above headings, no gradient text, no one-sided accent bars on rounded boxes, no emoji icons standing in for icon systems, WCAG AA contrast (`>=4.5:1`), `tabular-nums` for all numeric figures.
- **Security Hardening**: Ollama install uses strict HTTPS from `https://ollama.com/download/...` with magic-byte verification (`PK` zip / `MZ` exe), fixed-argv `spawn` (zero shell interpolation), strict model-name allowlist regex (`/^[a-z0-9._:-]{2,64}$/i`), and `LOCAL_LLM` timeout extended to `90_000` ms.
- **Version Bump**: Ship as `v2.1.0` (`package.json`, `src/data/appVersion.ts`, `public/version.json`).

## Review Focus

1. **Rapid row clicking in Desktop Quick-Inspector (`xl+`)** — clicking 5 rows in 1 second must cancel stale `/api/universe/detail` fetches via `AbortController` + 150ms debounce and MUST NOT fire background Ollama/Cloud LLM calls.
2. **Packaged Electron macOS Ollama detection & install** — must probe `/Applications/Ollama.app`, `~/Applications/Ollama.app`, `/opt/homebrew/bin/ollama`, `/usr/local/bin/ollama` explicitly (not just `PATH`) and extract into `~/Applications/Ollama.app` (never running from `/tmp` App Translocation).
3. **Full-universe Pro Quant Screener parity** — `quantFilters=inEntry,rsiOversold,volSurge,highRR,nearLow52` must produce identical filtering and accurate `filteredTotal`/`hasMore` in both `server/marketApi.ts` and `src/engine/standaloneMarketEngine.ts`.
4. **News Risk Shield timezone & currency matching** — must match imminent `HIGH` impact events within ±120 minutes only to relevant asset currencies (e.g., `USD` for US Stocks/Gold/Crypto/USD FX pairs; `EUR`/`GBP`/`JPY` for matching FX crosses) without false alarms on unrelated currencies or malformed timestamps.
5. **Vernier Scale precision on SHORT plans & extreme tick spikes** — `TradeRangeTrackSVG` must invert its profit-signed axis cleanly for `SHORT` setups (SL right-of-entry price mapped to left risk zone, TP1 lower price mapped to right profit zone) and guard against zero/NaN levels.

---

### Task 1: Pure Real-Data Utilities — Quant Screener, News Risk Shield, Session Countdown & Ollama Validation (TDD)

**Files:**
- Create: `src/utils/quantScreener.ts`
- Create: `src/utils/newsRiskShield.ts`
- Create: `src/utils/marketSessionCountdown.ts`
- Create: `src/utils/ollamaUtils.ts`
- Test: `tests/quantScreener.test.mjs`
- Test: `tests/newsRiskShield.test.mjs`
- Test: `tests/ollamaSecurity.test.mjs`

**Interfaces:**
- Produces:
  - `QuantScreenerFilterId = 'inEntry' | 'rsiOversold' | 'volSurge' | 'highRR' | 'nearLow52'`
  - `parseQuantFilterParam(raw: string | null): QuantScreenerFilterId[]`
  - `matchesQuantScreenerFilters(asset: UniverseAssetItem, filters: QuantScreenerFilterId[]): boolean`
  - `evaluateNewsRiskShield(asset: Pick<UniverseAssetItem, 'category' | 'symbol'>, events: EconomicCalendarEvent[], nowMs?: number): NewsRiskAlert | null`
  - `getNextMarketSessionCountdown(now?: Date): { labelThai: string; countdownStr: string; isOpen: boolean; market: 'US' | 'TH' | 'FX' }`
  - `isValidOllamaModelName(model: string): boolean`
  - `hasValidInstallerMagicBytes(buf: Uint8Array, platform: 'darwin' | 'win32'): boolean`
  - `OLLAMA_RECOMMENDED_MODELS` (`qwen2.5:3b`, `qwen2.5:7b`, `llama3.2:3b`)

- [ ] **Step 1: Write failing unit tests in `tests/quantScreener.test.mjs`, `tests/newsRiskShield.test.mjs`, and `tests/ollamaSecurity.test.mjs`**
  - Assert composable AND filtering across all 5 `QuantScreenerFilterId` predicates (including null `volume`/`avgVolume30d`, `SHORT` entry bounds, and `pct52 <= 20`).
  - Assert `evaluateNewsRiskShield` triggers on `HIGH` USD CPI/FOMC within ±120m for `US_STOCK`/`GOLD`/`CRYPTO`/`EURUSD`, ignores `LOW`/`MEDIUM`, ignores unrelated currencies (e.g., `AUD` event on `NVDA`), and ignores events >120m away.
  - Assert `isValidOllamaModelName` accepts `qwen2.5:7b`, `llama3.2:3b`, rejects shell metacharacters (`; rm -rf`, `$(...)`, whitespace, empty) and `hasValidInstallerMagicBytes` validates `PK` (`0x50 0x4B`) for macOS zip and `MZ` (`0x4D 0x5A`) for Windows exe.
- [ ] **Step 2: Run `npm test` and verify new tests fail**
- [ ] **Step 3: Implement `quantScreener.ts`, `newsRiskShield.ts`, `marketSessionCountdown.ts`, and `ollamaUtils.ts`**
- [ ] **Step 4: Run `npm test` and confirm all unit tests pass**

---

### Task 2: Backend & Electron — 1-Click Ollama Lifecycle, 90s Local LLM Timeout, AUTO Priority & Full-Universe Quant Filters

**Files:**
- Modify: `server/marketApi.ts`
- Modify: `src/engine/standaloneMarketEngine.ts`
- Modify: `src/engine/kairoCoreEngine.ts`
- Modify: `electron/main.cjs`
- Modify: `electron/preload.cjs`
- Modify: `src/types.ts`

**Interfaces:**
- Consumes: `parseQuantFilterParam`, `matchesQuantScreenerFilters`, `isValidOllamaModelName`, `hasValidInstallerMagicBytes` from Task 1.
- Produces:
  - Server endpoints: `GET /api/ai/ollama/status`, `POST /api/ai/ollama/install`, `POST /api/ai/ollama/start`, `POST /api/ai/ollama/pull`, `GET /api/ai/ollama/pull-status`
  - Electron IPC (`window.kairoDesktop`): `ollamaStatus()`, `ollamaInstall()`, `ollamaStart()`, `ollamaPull(model)`, `ollamaPullStatus()`
  - Query param `quantFilters` on `/api/universe/query` in both `server/marketApi.ts` and `src/engine/standaloneMarketEngine.ts`
  - `AUTO` priority in `kairoCoreEngine.ts`: Ollama Local (when reachable/configured) → Built-in WebGPU → Gemini → OpenAI-Compatible → Quant Fallback
  - `LOCAL_LLM` inference timeout raised to `90_000` ms in `server/marketApi.ts` and `electron/main.cjs`

- [ ] **Step 1: Wire `quantFilters` into `/api/universe/query` in both `server/marketApi.ts` and `src/engine/standaloneMarketEngine.ts`**
- [ ] **Step 2: Implement Ollama status probe, HTTPS + magic-byte official installer (`~/Applications/Ollama.app` on macOS, `OllamaSetup.exe` on Windows), detached `start`, and streaming `/api/pull` tracker in `server/marketApi.ts` and `electron/main.cjs` + `electron/preload.cjs`**
- [ ] **Step 3: Update `kairoCoreEngine.ts` `AUTO` fallback order (Ollama Local first when active) + extend `LOCAL_LLM` timeout to 90s in `server/marketApi.ts` & `electron/main.cjs`**
- [ ] **Step 4: Run `npm test` and verify all tests pass**

---

### Task 3: Precision Instrument SVG Graphics (`VisualWidgets.tsx`) & Live Market Tape (`LiveMarketTape.tsx`)

**Files:**
- Modify: `src/components/VisualWidgets.tsx`
- Create: `src/components/LiveMarketTape.tsx`
- Modify: `src/index.css` (add hairline open-canvas utility `.kairo-hairline-panel`, `.kairo-row-hover`, precision ruler tokens)

**Interfaces:**
- Consumes: `getNextMarketSessionCountdown` from Task 1.
- Produces:
  - Redesigned Vernier Scale `TradeRangeTrackSVG` (`compact` inline table/grid mode + full interactive scrubber mode, zero nested boxes, engraved tick graduations, translucent Entry bracket, spring live needle + tick-ripple ring, direct inline SL/Entry/TP1 readouts with `% / pips`)
  - `MiniPriceTrajectorySVG({ candles, isUp, height })` — real-data mini trajectory line + soft area wash + live pulse endpoint
  - `LiveMarketTape({ pulse, clocks, feedLatencyMs, isOnline, activeCategory, onSelectCategory })` — seamless top edge-to-edge live ticker ribbon + real session countdown + real feed latency `ms` indicator

- [ ] **Step 1: Add open-canvas hairline tokens & surface rules in `src/index.css`**
- [ ] **Step 2: Redesign `TradeRangeTrackSVG` into Precision Vernier Scale SVG and add `MiniPriceTrajectorySVG` in `src/components/VisualWidgets.tsx`**
- [ ] **Step 3: Create `src/components/LiveMarketTape.tsx` with clickable real pulse tickers, live countdown, and feed latency pill**

---

### Task 4: Institutional Split-Workbench — Open-Canvas Scanner (Pro Table + Open Grid) & Desktop Quick-Inspector

**Files:**
- Create: `src/components/AssetQuickInspector.tsx`
- Modify: `src/components/SignalScannerView.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `TradeRangeTrackSVG`, `MiniPriceTrajectorySVG`, `LiveMarketTape`, `QuantScreenerFilterId`, `evaluateNewsRiskShield`, `KairoCorePanel`.
- Produces:
  - Dual View Modes (`TABLE` default on desktop `lg+`, `GRID` default on mobile, persisted in `kairo_scanner_view_v1`)
  - Full-universe composable Pro Quant Screener bar wired to `App.tsx` fetch state (`quantFilters`) + compact beginner Smart Presets
  - `AssetQuickInspector` 420px sticky right pane on `xl+` with 150ms debounced/abortable `/api/universe/detail` fetch, `News Risk Shield`, `MiniPriceTrajectorySVG`, interactive Vernier `TradeRangeTrackSVG`, instant persisted/Quant `KairoCorePanel` (manual live LLM trigger button, never auto-spamming on fast clicks), and 1-click **ขยายเต็มจอ**
  - Measured `feedLatencyMs` in `App.tsx` from real `/api/universe/live-batch` round-trip timing

- [ ] **Step 1: Build `src/components/AssetQuickInspector.tsx`**
- [ ] **Step 2: Rebuild `src/components/SignalScannerView.tsx` into an open-canvas hairline Market Header Strip + Pro Quant Screener bar + Pro Screener Table + Open-Canvas Grid (zero nested inner boxes!) + Desktop Split-Pane host**
- [ ] **Step 3: Wire `LiveMarketTape`, `feedLatencyMs`, `quantFilters`, `inspectedAsset`, and `economicEvents` into `src/App.tsx`**

---

### Task 5: Unified 3-Tier AI Hub UI (with 1-Click Ollama Installer) & Full-App Open-Canvas Visual Migration

**Files:**
- Modify: `src/components/AppSettingsModal.tsx`
- Modify: `src/components/KairoCorePanel.tsx`
- Modify: `src/components/PortfolioView.tsx`
- Modify: `src/components/StockDetailSheet.tsx`
- Modify: `src/components/ToolsView.tsx`
- Modify: `src/components/FXTimingView.tsx`
- Modify: `src/components/EconomicCalendarCard.tsx`

**Interfaces:**
- Consumes: `/api/ai/ollama/*` & `window.kairoDesktop.ollama*`, `OLLAMA_RECOMMENDED_MODELS`, `evaluateNewsRiskShield`.

- [ ] **Step 1: Upgrade Settings → `Kairo Core AI` in `AppSettingsModal.tsx` into the 3-Tier AI Hub (**Ollama Local 1-Click Install/Start/Pull** • **Built-in WebGPU** • **Cloud API**) while preserving `AUTO` / `QUANT_ONLY` / custom LM Studio URL**
- [ ] **Step 2: Add 1-click "ติดตั้ง Ollama / Edge AI" banner + News Risk Shield inside `KairoCorePanel.tsx`**
- [ ] **Step 3: Add **Real Portfolio Exposure Radar** (category + USD/THB concentration bar & caution badge) to `PortfolioView.tsx` and migrate `PortfolioView`, `StockDetailSheet`, `ToolsView`, `FXTimingView`, and `EconomicCalendarCard` off legacy nested `bg-white`/`bg-[#FAFBFD]`/`text-[#111111]` boxes onto unified open-canvas hairline `--kairo-*` surfaces**

---

### Task 6: Version Bump (`v2.1.0`), Full Test Suite, Production Build, Fresh Whole-Project Review & Live Browser QA

**Files:**
- Modify: `package.json`, `src/data/appVersion.ts`, `public/version.json` (via `npm run release:bump`)

- [ ] **Step 1: Bump version to `2.1.0` via `npm run release:bump -- 2.1.0 "..."`**
- [ ] **Step 2: Run `npm test && npm run build` and verify 0 errors and all tests green**
- [ ] **Step 3: Restart dev server cleanly and run full Live Browser Visual QA across Light & Dark modes, Desktop (`1366x860`) & Mobile (`390x844`), Pro Table ↔ Open Grid, Quick-Inspector ↔ Fullscreen Detail, Ollama AI Hub UI, Portfolio Exposure Radar, and all 7 asset classes (0 console errors)**
- [ ] **Step 4: Dispatch fresh whole-project code reviewer subagent (`research`), fix any Critical/Important findings, and re-verify `npm test && npm run build`**
