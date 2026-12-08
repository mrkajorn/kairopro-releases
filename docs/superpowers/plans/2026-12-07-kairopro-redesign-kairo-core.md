# KairoPro Redesign ("Luminous Atelier") & Kairo Core Dual-Engine Hybrid AI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign KairoPro's UX/UI into the symmetrical, colorful, dimensional "Luminous Atelier" interface with 100% real-data graphics and a minimal cinematic startup screen, while removing all Python AI scripts and replacing them with a real Hybrid LLM **Kairo Core Dual-Engine** analyst.

**Architecture:** Replace Python scripts with a TypeScript-native Dual-Engine AI orchestrator (`kairoCoreEngine.ts`) that feeds sanitized OHLCV + quant/SMC telemetry into the verbatim Kairo Core system prompt across Cloud LLMs (Gemini, OpenAI-compatible), Local LLMs (Ollama / LM Studio via hardened Dev/Electron proxies), and a deterministic offline Quant fallback emitting the exact same strict JSON schema. Pair this with a unified CSS-variable design system (`index.css`, `themeTokens.ts`, `motion.ts`) and symmetrical 12-column layouts (`6/6`, `4/4/4`, `8/4`) across all 5 app surfaces.

**Tech Stack:** React 19, TypeScript 5.7, Vite 6, Tailwind CSS v4, Framer Motion 14, TradingView `lightweight-charts` v5, `lucide-react`, Electron 45, Capacitor 8, Node built-in test runner (`node:test`).

**Spec:** `docs/superpowers/specs/2026-12-07-kairopro-redesign-kairo-core-design.md`

## Global Constraints

- Platforms: Must run cleanly on Vite dev (`server/marketApi.ts`), Production Web/PWA & Electron Desktop (`standaloneMarketEngine.ts` + `electron/main.cjs`), and Capacitor iOS/Android (`CapacitorHttp` via `src/engine/httpClient.ts`).
- Zero Python runtime: Zero `python3` spawns or `.py` files remaining in `server/` or `src/`.
- Strict Kairo Core prompt & schema: Verbatim `KAIRO_CORE_SYSTEM_PROMPT`; strict JSON output fields (`analysis_engine`, `market_context`, `conviction_score`, `signal`, `execution_plan.{entry_zone,stop_loss,take_profit_levels,position_sizing.{risk_amount_usd,recommended_size}}`, `beginner_translation`).
- Unified Engine B definition: `FOREX` + `XAUUSD`, `XAGUSD`, `XPTUSD`, `XPDUSD`, `WTI`/`USOIL`, `BRENT`/`UKOIL`; all other assets use Engine A (`Stock`).
- Security: AI endpoint URL validator allows ONLY `https://` for cloud endpoints and ONLY `http://127.0.0.1` / `http://localhost` for local LLMs; API keys stay local on-device and are never logged.
- Backward compatibility: Preserve `geminiApiKey`, `watchlist`, `costNotes`, `assetMemos`, `alerts`, `trades`, and `KAIRO1:` sync/backup compatibility.
- Visual craft: Thai primary UI copy, `tabular-nums` for all numeric figures, `prefers-reduced-motion` support, zero fake/hardcoded data graphics.

## Review Focus

1. **Malformed or fence-wrapped LLM output with missing Forex SL:** An LLM returns ` ```json ... ``` ` with conversational pre/post text, out-of-range conviction score (`150`), or missing/blank `stop_loss` on `EURUSD` — parser must extract valid JSON, clamp score to `1–100`, compute a tight ATR-based fallback SL, and recalculate Lot Size accurately rather than crashing or rendering `NaN`.
2. **Non-CFD commodities routed to wrong engine:** Opening `WHEAT`, `CORN`, `COFFEE`, or `NATGAS` (all stored under `category: 'GOLD'`) must route to Engine A (`Stock` / Spot % allocation), never applying 100-oz Gold lot math.
3. **SSRF / unsafe URL injection in AI settings:** Entering `http://192.168.1.50:11434`, `file:///etc/passwd`, or `http://evil.com/v1` into Local or OpenAI Base URL must be rejected cleanly by `isAllowedAiEndpointUrl()` before any network or IPC call is made.
4. **Live price invalidation of persisted Kairo Core setup:** When a cached `localStorage` Kairo Core plan's `stop_loss` is breached or `TP2` is reached by a live price tick, the UI must flag the setup as invalidated/expired and prompt refresh rather than showing stale active entry advice.
5. **Startup screen & dark-mode parity under slow/offline boot:** On cold load in Dark Mode with slow network (>5.5s), the minimal cinematic splash must render in Dark Obsidian Velvet (zero white flash), reflect real 4-step readiness, and allow immediate entry via "เข้าแอปเลย".

---

## File Structure Map

- **Delete:**
  - `server/python_ai_analyst.py`
  - `server/python_portfolio_health.py`
- **Create:**
  - `src/engine/kairoCoreEngine.ts` — Verbatim prompt, strict JSON parser/validator, Deterministic Math Guard, Hybrid provider router, 5-min memory + `localStorage` plan persistence, offline Quant fallback.
  - `src/utils/aiSecurity.ts` — Shared `isAllowedAiEndpointUrl()` validator used by client, Vite server middleware, and Electron main process.
  - `src/utils/themeTokens.ts` — Luminous Atelier category color map (`getCategoryTheme`), signal palette helpers, engine badges.
  - `src/utils/motion.ts` — Centralized Framer Motion springs, eases, and viewport variants.
  - `src/components/KairoCorePanel.tsx` — Dedicated symmetrical Kairo Core Command Card UI for `StockDetailSheet`.
  - `tests/kairoCoreEngine.test.mjs` — Automated Node tests covering Engine A/B routing, contract math, JSON parsing/guardrails, URL security, invalidation, and offline fallback.
- **Modify:**
  - `src/types.ts` — Add `KairoCoreAnalysis`, `KairoCoreSignal`, `KairoAIProvider`, `KairoAIConfig`, `window.kairoDesktop.invokeAI`.
  - `src/engine/forexAiEngine.ts` — Align `isLeveragedFxInstrument()` with unified Engine B contract list.
  - `src/engine/assetClassQuant.ts` — Extend `computeForexPositionSizing()` with `XPT`, `XPD`, `WTI`/`USOIL`, `BRENT`/`UKOIL` contract sizes.
  - `src/engine/appSettingsStore.ts` — Add persisted `kairoAI: KairoAIConfig` defaults/loader/saver with seamless migration of legacy `geminiApiKey`.
  - `server/marketApi.ts` — Remove all Python spawns; use `runOnDevicePortfolioHealth`; add `POST /api/ai/kairo-core` and `POST /api/ai/test-connection`.
  - `electron/main.cjs` & `electron/preload.cjs` — Add hardened `kairo:invokeAI` IPC bridge with URL allowlist validation.
  - `src/index.css` & `index.html` — Implement Luminous Atelier Light/Dark CSS variables, elevation surfaces, specular borders, and dark-mode startup flash prevention.
  - `src/components/StartupSplashScreen.tsx` — Minimal cinematic orbital progress boot screen.
  - `src/App.tsx` — Symmetrical 3-zone top bar + Kairo Core AI status pill + Floating Glass Bottom Dock (`layoutId`).
  - `src/components/AppSettingsModal.tsx` — Add `AI (Kairo Core)` tab with provider selection, model picker, connection test, and risk/capital defaults.
  - `src/components/SignalScannerView.tsx` — 6/6 symmetrical hero bento, real-data pulse bars (remove fake polyline), color-coded Category Dock, symmetrical 3-zone Asset Cards.
  - `src/components/VisualWidgets.tsx` — Luminous Atelier SVG tokens, animated path entries, interactive hover/tap refinements.
  - `src/components/InteractiveChart.tsx` — Render Kairo Core Entry/SL/TP1/TP2 lines with clear badges alongside SMC bands.
  - `src/components/StockDetailSheet.tsx` — Symmetrical 8/4 hero split integrating `KairoCorePanel` + balanced 6/6 & 4/4/4 analytical bento tabs.
  - `src/components/PortfolioView.tsx`, `src/components/ToolsView.tsx`, `src/components/FXTimingView.tsx` — Unified Luminous Atelier tokens, symmetrical grids, and dimensional motion.

---

### Task 1: Remove Python AI & Unify Engine B Asset-Class Contract Specs

**Files:**
- Delete: `server/python_ai_analyst.py`, `server/python_portfolio_health.py`
- Modify: `server/marketApi.ts:24-27,3747-3825,6435-6470`
- Modify: `src/engine/forexAiEngine.ts:37-47`
- Modify: `src/engine/assetClassQuant.ts:152-180`
- Test: `tests/engineRouting.test.mjs`

**Interfaces:**
- Produces:
  - `isLeveragedFxInstrument(asset?: { category?: string; symbol?: string } | null): boolean` (returns `true` ONLY for `FOREX`, `XAUUSD`, `XAGUSD`, `XPTUSD`, `XPDUSD`, `WTI`, `USOIL`, `BRENT`, `UKOIL` and their `CFD` suffixes)
  - `computeForexPositionSizing(...)` handling contract sizes: FX `100_000`, `XAU` `100`, `XAG` `5_000`, `XPT`/`XPD` `100`, `WTI`/`USOIL`/`BRENT`/`UKOIL` `1_000`.

- [ ] **Step 1: Write failing unit tests in `tests/engineRouting.test.mjs`**
  Assert:
  - `isLeveragedFxInstrument({ category: 'FOREX', symbol: 'EURUSD' }) === true`
  - `isLeveragedFxInstrument({ category: 'GOLD', symbol: 'XAUUSD' }) === true`
  - `isLeveragedFxInstrument({ category: 'GOLD', symbol: 'XPTUSD' }) === true`
  - `isLeveragedFxInstrument({ category: 'GOLD', symbol: 'WTI' }) === true`
  - `isLeveragedFxInstrument({ category: 'GOLD', symbol: 'BRENT' }) === true`
  - `isLeveragedFxInstrument({ category: 'GOLD', symbol: 'WHEAT' }) === false` (Review Focus #2)
  - `isLeveragedFxInstrument({ category: 'GOLD', symbol: 'COFFEE' }) === false` (Review Focus #2)
  - `isLeveragedFxInstrument({ category: 'US_STOCK', symbol: 'NVDA' }) === false`
  - `computeForexPositionSizing` for `WTI` ($70, `pipSize: 0.01`, `slPips: 100` = $1.00 SL, `budgetTHB: 340000`, `usdThbRate: 34` → `$10,000`, `riskPct: 1` → `$100` risk) yields `recommendedLots` ≈ `0.10` (`1,000 bbl * $1.00 = $1,000/lot`, `$100 / $1,000 = 0.10 Lots`).

- [ ] **Step 2: Run test to verify failure**
  Run: `node --experimental-strip-types --test tests/engineRouting.test.mjs`
  Expected: FAIL (`XPTUSD`, `WTI`, `BRENT` currently return `false` and `WTI` lot math uses FX 100k contract).

- [ ] **Step 3: Delete Python files and clean `server/marketApi.ts`**
  Delete `server/python_ai_analyst.py` and `server/python_portfolio_health.py`.
  In `server/marketApi.ts`, remove `spawn` import if unused, `PYTHON_ANALYST_SCRIPT`, `PYTHON_PORTFOLIO_SCRIPT`, `runPythonAIAnalyst`, and replace the `python3` portfolio health spawn with direct `runOnDevicePortfolioHealth(...)`.

- [ ] **Step 4: Update `isLeveragedFxInstrument` and `computeForexPositionSizing`**
  Update `src/engine/forexAiEngine.ts` to match `FOREX` plus `XAUUSD`, `XAGUSD`, `XPTUSD`, `XPDUSD`, `WTI`, `USOIL`, `BRENT`, `UKOIL` (and `CFD` variants).
  Update `src/engine/assetClassQuant.ts` contract size branches for `XPT`/`XPD` (`100` oz/lot) and `WTI`/`USOIL`/`BRENT`/`UKOIL` (`1000` bbl/lot).

- [ ] **Step 5: Run tests and verify zero Python references**
  Run: `node --experimental-strip-types --test tests/engineRouting.test.mjs`
  Expected: PASS.
  Run: `grep -rn "python_ai_analyst\|python_portfolio_health\|python3" server/ src/`
  Expected: 0 matches.

---

### Task 2: Build Kairo Core Dual-Engine Hybrid AI Engine & Security Validator

**Files:**
- Create: `src/utils/aiSecurity.ts`
- Create: `src/engine/kairoCoreEngine.ts`
- Modify: `src/types.ts` (append Kairo Core types + `window.kairoDesktop.invokeAI`)
- Modify: `src/engine/appSettingsStore.ts` (add `kairoAI: KairoAIConfig` persistence)
- Test: `tests/kairoCoreEngine.test.mjs`

**Interfaces:**
- Consumes: `isLeveragedFxInstrument` (Task 1), `computeForexPositionSizing` (Task 1), `httpPostJson` (`src/engine/httpClient.ts`), `isStandaloneMode` (`src/engine/httpClient.ts`).
- Produces:
  - `isAllowedAiEndpointUrl(rawUrl: string, kind: 'CLOUD' | 'LOCAL'): { ok: boolean; normalizedUrl?: string; reason?: string }` in `src/utils/aiSecurity.ts`
  - `KAIRO_CORE_SYSTEM_PROMPT: string` (verbatim from spec Section 5.6.2)
  - `buildKairoCoreInputPayload(params: KairoCoreRequestParams): KairoCoreInputPayload`
  - `parseAndGuardKairoCoreJson(rawText: string, context: KairoCoreGuardContext): KairoCoreAnalysis`
  - `runQuantFallbackKairoCore(params: KairoCoreRequestParams): KairoCoreAnalysis`
  - `evaluateKairoCorePlanStatus(plan: KairoCoreAnalysis, livePrice: number): 'ACTIVE' | 'TP1_HIT' | 'TP2_HIT' | 'SL_BREACHED'`
  - `runKairoCoreAnalysis(params: KairoCoreRequestParams, config: KairoAIConfig, geminiKey?: string): Promise<KairoCoreAnalysis>`
  - `testKairoAIConnection(config: KairoAIConfig, geminiKey?: string): Promise<{ ok: boolean; provider: string; models?: string[]; message: string }>`
  - `loadPersistedKairoCorePlan(assetId: string, timeframe: string)` / `savePersistedKairoCorePlan(...)`

- [ ] **Step 1: Write failing unit tests in `tests/kairoCoreEngine.test.mjs`**
  Cover all core logic + Review Focus #1, #2, #3, #4:
  - `isAllowedAiEndpointUrl`: accepts `https://api.openai.com/v1`, `https://generativelanguage.googleapis.com/...` (`CLOUD`); accepts `http://127.0.0.1:11434`, `http://localhost:1234/v1` (`LOCAL`); rejects `http://192.168.1.50:11434`, `http://evil.com/v1`, `file:///etc/passwd` (Review Focus #3).
  - `parseAndGuardKairoCoreJson`: strips markdown fences + prose around JSON, clamps `conviction_score` `150` → `100`, enforces valid `signal` enum, synthesizes ATR-based tight `stop_loss` and valid Lot Size when Forex LLM output leaves `stop_loss` empty (Review Focus #1).
  - `runQuantFallbackKairoCore`: emits valid `KairoCoreAnalysis` JSON for both `NVDA` (`analysis_engine: 'Stock'`, shares sizing) and `EURUSD` / `XAUUSD` (`analysis_engine: 'Forex'`, exact Lot Size + mandatory SL), and routes `WHEAT` to `Stock` (Review Focus #2).
  - `evaluateKairoCorePlanStatus`: detects `SL_BREACHED` when live price crosses `stop_loss`, `TP2_HIT` when crossing TP2, and `ACTIVE` otherwise (Review Focus #4).

- [ ] **Step 2: Run test to verify failure**
  Run: `node --experimental-strip-types --test tests/kairoCoreEngine.test.mjs`
  Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `src/utils/aiSecurity.ts` and update `src/types.ts` + `src/engine/appSettingsStore.ts`**
  Add `KairoCoreSignal`, `KairoCoreAnalysis`, `KairoAIProvider`, `KairoAIConfig` to `src/types.ts`, and `kairoAI` field with safe defaults (`provider: 'AUTO'`, `geminiModel: 'gemini-2.5-flash'`, `openaiBaseUrl: 'https://api.openai.com/v1'`, `openaiModel: 'gpt-4o-mini'`, `localBaseUrl: 'http://127.0.0.1:11434'`, `localModel: 'qwen2.5:14b'`, `autoAnalyzeOnOpen: false`, `defaultAccountBalanceUsd: 10000`, `defaultStockRiskPct: 3`, `defaultForexRiskPct: 1`, `defaultForexLeverage: 100`) to `src/engine/appSettingsStore.ts`.

- [ ] **Step 4: Implement `src/engine/kairoCoreEngine.ts`**
  Include verbatim `KAIRO_CORE_SYSTEM_PROMPT`, payload builder (last 30 candles + quant/SMC telemetry + preferred Thai explanation hint), strict JSON extractor/validator + Deterministic Math Guard (calculating exact Forex Lot Size via `computeForexPositionSizing` and Stock fractional shares via `(balance * riskPct / 100) / riskPerShare` capped by capital), hybrid provider router (Electron IPC `window.kairoDesktop.invokeAI` → Vite dev `/api/ai/kairo-core` → direct `httpPostJson` on Capacitor/Web), 5-min memory cache + `localStorage` persistence (`kairo_core_plans_v1`), and deterministic Quant fallback.

- [ ] **Step 5: Run unit tests**
  Run: `node --experimental-strip-types --test tests/kairoCoreEngine.test.mjs tests/engineRouting.test.mjs`
  Expected: PASS (all cases green).

---

### Task 3: Cross-Platform Hardened AI Proxies (Vite Dev Server & Electron IPC)

**Files:**
- Modify: `server/marketApi.ts` (add `POST /api/ai/kairo-core` and `POST /api/ai/test-connection`)
- Modify: `electron/main.cjs` (add `kairo:invokeAI` IPC handler with strict URL allowlist)
- Modify: `electron/preload.cjs` (expose `invokeAI`)

**Interfaces:**
- Consumes: `isAllowedAiEndpointUrl` rules (`https://` for cloud; `http://127.0.0.1` / `http://localhost` for local).
- Produces:
  - Vite routes `POST /api/ai/kairo-core` `{ url, method, headers, body, kind }` → `{ ok, status, data, error }`
  - Vite route `POST /api/ai/test-connection` `{ url, method, headers, kind }` → `{ ok, status, data, error }`
  - Electron IPC `window.kairoDesktop.invokeAI({ url, method, headers, body, kind })` → `Promise<{ ok: boolean; status: number; data: any; error?: string }>`.

- [ ] **Step 1: Add `/api/ai/kairo-core` and `/api/ai/test-connection` middleware in `server/marketApi.ts`**
  Validate `body.url` with `isAllowedAiEndpointUrl(url, kind)`. Reject disallowed URLs with HTTP 400 before calling `fetch()`. Enforce 35s timeout via `AbortSignal.timeout(35_000)`. Never log API keys or Authorization headers.

- [ ] **Step 2: Add hardened `kairo:invokeAI` IPC handler in `electron/main.cjs` and expose in `electron/preload.cjs`**
  Validate URL identically in main process (`https:` for `CLOUD`; `http://127.0.0.1` or `http://localhost` for `LOCAL`). Perform request using Node `fetch()` with timeout and return `{ ok, status, data, error }`.

- [ ] **Step 3: Verify TypeScript compilation**
  Run: `npm run build`
  Expected: PASS (0 TypeScript or Vite bundling errors).

---

### Task 4: Luminous Atelier Design Tokens, Category Palette & Motion Grammar

**Files:**
- Create: `src/utils/themeTokens.ts`
- Create: `src/utils/motion.ts`
- Modify: `src/index.css`
- Modify: `index.html`

**Interfaces:**
- Produces:
  - `getCategoryTheme(category: AssetCategory | 'ALL' | 'WATCHLIST')` returning `{ accent, softBg, border, text, darkAccent, labelThai, badgeClass }` for the 7 functional asset-class color worlds (US Stock Cobalt `#2563EB`, ETF Cyan `#0891B2`, TH Stock Emerald `#059669`, TH DR Indigo `#4F46E5`, Gold Amber `#D97706`, Forex Violet `#7C3AED`, Crypto Coral `#EA580C`).
  - `getKairoSignalTheme(signal: KairoCoreSignal)` returning consistent badge/meter/glow styles.
  - `KAIRO_SPRING_SNAPPY`, `KAIRO_SPRING_SMOOTH`, `KAIRO_EASE_CINEMATIC`, `kairoCardVariants`, `kairoStaggerContainer` in `src/utils/motion.ts`.
  - CSS variables in `src/index.css`: `--kairo-bg`, `--kairo-surface`, `--kairo-surface-muted`, `--kairo-border`, `--kairo-glass`, `--kairo-ink`, `--kairo-ink-secondary`, `--kairo-ink-muted`, `--kairo-shadow-card`, `--kairo-shadow-elevated`, plus `.kairo-card`, `.kairo-card-interactive`, `.kairo-glass`, `.kairo-ai-gradient`.

- [ ] **Step 1: Read Impeccable craft floor before writing UI code**
  Read `/Users/kajorn/.gemini/config/plugins/impeccable/skills/impeccable/reference/craft-floor.md` to ensure all visual work clears the craft bar.

- [ ] **Step 2: Create `src/utils/themeTokens.ts` and `src/utils/motion.ts`**
  Define the 7 asset-class color tokens, signal badge helpers, and Framer Motion spring presets.

- [ ] **Step 3: Upgrade `src/index.css` and `index.html`**
  Implement Warm Alabaster (Light) and Obsidian Velvet (Dark) CSS custom properties, subtle ambient depth mesh, crisp multi-layer elevation utilities, specular top edge highlight in Dark Mode, and instant dark-mode `<head>` script background sync (`#090B10` dark / `#F3F5FA` light) to prevent any white flash on boot (Review Focus #5).

- [ ] **Step 4: Verify build**
  Run: `npm run build`
  Expected: PASS.

---

### Task 5: Minimal Cinematic Startup Screen, Symmetrical App Shell & AI Settings Tab

**Files:**
- Modify: `src/components/StartupSplashScreen.tsx`
- Modify: `src/App.tsx`
- Modify: `src/components/AppSettingsModal.tsx`

**Interfaces:**
- Consumes: `themeTokens.ts`, `motion.ts`, `KairoAIConfig` (`appSettingsStore.ts`), `testKairoAIConnection` (`kairoCoreEngine.ts`).
- Produces:
  - Minimal cinematic `StartupSplashScreen` (Dark/Light aware, SVG orbital progress ring synced to real 4 checks, compact 4-pill status strip, 5.5s slow-network bypass intact).
  - Symmetrical 3-zone `App.tsx` top bar (Brand | Centered Omni-Search + Filter | AI Status Pill + Theme + Settings/Alerts) & Floating Glass Bottom Dock with `layoutId="kairo-nav-pill"`.
  - `AppSettingsModal` with 3 tabs: `ทั่วไป` | `AI (Kairo Core)` | `ซิงก์/สำรอง`.

- [ ] **Step 1: Redesign `src/components/StartupSplashScreen.tsx`**
  Build the centered luminous K-emblem inside a precision animated SVG orbital progress ring driven by `displayProgress`, ambient subtle glow respecting Light/Dark CSS tokens, single cross-fading status message, compact 4-step pill indicators, and smooth lift-out exit animation. Keep `slowNetwork` bypass button and ARIA status attributes intact.

- [ ] **Step 2: Redesign `src/App.tsx` Shell (Header + Floating Glass Bottom Dock)**
  Streamline top bar into 3 symmetrical zones; add Kairo Core AI status pill (opens Settings directly to `'AI'` tab) showing active provider dot (`Gemini` / `OpenAI` / `Local AI` / `Quant`); pass `kairoAIConfig` + `onOpenAISettings` down to `StockDetailSheet` and `AppSettingsModal`; upgrade floating bottom nav dock with `layoutId="kairo-nav-pill"` spring capsule.

- [ ] **Step 3: Add `AI (Kairo Core)` tab to `src/components/AppSettingsModal.tsx`**
  Support selecting provider (`AUTO`, `GEMINI`, `OPENAI_COMPAT`, `LOCAL_LLM`, `QUANT_ONLY`), editing Gemini key/model, OpenAI Base URL/key/model, Local Ollama/LM Studio URL/model, running live `testKairoAIConnection` (with auto-detected Ollama model picker chips when available), and configuring default Account Balance ($), Stock Risk %, Forex Risk %, Leverage, and Auto-Analyze toggle.

- [ ] **Step 4: Verify build**
  Run: `npm run build`
  Expected: PASS.

---

### Task 6: Market Scanner Symmetrical Redesign & 100% Real-Data Functional Graphics

**Files:**
- Modify: `src/components/SignalScannerView.tsx`
- Modify: `src/components/VisualWidgets.tsx`

**Interfaces:**
- Consumes: `getCategoryTheme` (`themeTokens.ts`), `motion.ts` springs, live `marketPulse`, `counts`, `items`, `portfolioSummary`.
- Produces:
  - Zero fake graphics: remove static `points="1,10 6,8..."` SVG polyline in `SignalScannerView`; replace with real directional change magnitude bar + signed live indicator derived from actual `changePercent`.
  - Symmetrical `6/6` Hero Bento + Color-Coded Category Dock (`layoutId="kairo-cat-pill"`) + uniform 3-zone Asset Cards (`grid-cols-1 md:grid-cols-2 xl:grid-cols-3`).
  - Upgraded `VisualWidgets.tsx` with Luminous Atelier tokens and animated SVG path reveals.

- [ ] **Step 1: Audit and upgrade `src/components/VisualWidgets.tsx`**
  Update SVG color variables to Luminous Atelier tokens, add smooth spring stroke-dashoffset reveal on `MiniScoreRing` and `RsiGaugeSVG`, enhance hover feedback on `TradeRangeTrackSVG`, `FourPillarRadarSVG`, and `TechnicalMatrixSVG`.

- [ ] **Step 2: Redesign `src/components/SignalScannerView.tsx`**
  - Change Row 1 grid from `7/5` to symmetrical `lg:grid-cols-12` (`lg:col-span-6` + `lg:col-span-6`).
  - Left 6 cols: Market sentiment header + live sync timestamp/refresh button + clickable world session clocks + 6 symmetrical pulse tiles with **real change-magnitude bars** (zero hardcoded polyline).
  - Right 6 cols: Interactive animated SVG Signal Donut + 3 proportional filter bars + integrated colorful Portfolio Strip.
  - Row 2: Symmetrical Color-Coded Category Capsule Dock (`getCategoryTheme`) + Currency/Sort/Calendar controls + Smart Presets + Forex Zones bar.
  - Row 3: Uniform height 3-zone Asset Cards with category accent dot, crisp `tabular-nums` price + animated `PriceFlashSpan`, `MiniScoreRing`, and compact `TradeRangeTrackSVG` with subtle depth hover.

- [ ] **Step 3: Verify build and check zero dummy SVG waves**
  Run: `npm run build`
  Expected: PASS.

---

### Task 7: Asset Detail Symmetrical Redesign, `KairoCorePanel` & Live Chart Integration

**Files:**
- Create: `src/components/KairoCorePanel.tsx`
- Modify: `src/components/StockDetailSheet.tsx`
- Modify: `src/components/InteractiveChart.tsx`

**Interfaces:**
- Consumes: `runKairoCoreAnalysis`, `runQuantFallbackKairoCore`, `evaluateKairoCorePlanStatus`, `loadPersistedKairoCorePlan`, `savePersistedKairoCorePlan` (`kairoCoreEngine.ts`), `getCategoryTheme`, `getKairoSignalTheme` (`themeTokens.ts`).
- Produces:
  - `KairoCorePanel`: renders `analysis_engine` badge (`ENGINE A • SPOT STOCK` vs `ENGINE B • LEVERAGED FX`), provider pill, `signal` pill + animated Conviction Gauge (`1–100`), prominent `beginner_translation` callout, symmetrical 2×2 `execution_plan` grid (`Entry Zone`, `Stop Loss`, `TP1`, `TP2`), interactive inline Account Balance ($) / Risk % / Leverage sizer showing `risk_amount_usd` and `recommended_size`, expandable pro `market_context`, stale/invalidated status banner when SL breached or TP2 hit, 1-click "ตั้งแจ้งเตือนตามแผน" & "คัดลอกแผน" & "วิเคราะห์สดด้วย Kairo Core" buttons.
  - `InteractiveChart`: plots active Kairo Core Entry/SL/TP1/TP2 price lines cleanly alongside existing SMC/Fib overlays.

- [ ] **Step 1: Build `src/components/KairoCorePanel.tsx`**
  Implement the complete symmetrical Kairo Core Command Card with loading shimmer state, error/offline fallback banner with 1-click "ตั้งค่า AI" button, live plan status badge (`ACTIVE` / `TP1_HIT` / `TP2_HIT` / `SL_BREACHED`), and interactive capital/risk/leverage controls.

- [ ] **Step 2: Wire Kairo Core levels into `src/components/InteractiveChart.tsx`**
  Accept optional `kairoCorePlan?: KairoCoreAnalysis | null` (or parsed numeric levels) so when Kairo Core has an active setup, its Entry Zone, Stop Loss, TP1, and TP2 render directly as crisp labeled price lines on the chart while preserving existing SMC/FVG/Fibonacci toggles.

- [ ] **Step 3: Redesign `src/components/StockDetailSheet.tsx`**
  Refactor Hero layout into symmetrical `xl:grid-cols-12` (`xl:col-span-8` Chart + `xl:col-span-4` Right Command Dock with `Kairo Core AI` | `คำนวณไม้ / Lot` toggle), wire Kairo Core auto/manual execution + `localStorage` persistence + live invalidation check, and polish the 3 analytical bento tabs (`สัญญาณ & เทคนิค` | `พื้นฐาน & ปันผล` | `ข่าวสาร & กองทุน`) into balanced `6/6` and `4/4/4` Luminous Atelier cards.

- [ ] **Step 4: Verify build**
  Run: `npm run build`
  Expected: PASS.

---

### Task 8: Portfolio, Compare/DCA & FX Timing Polish + Full Verification

**Files:**
- Modify: `src/components/PortfolioView.tsx`
- Modify: `src/components/ToolsView.tsx`
- Modify: `src/components/FXTimingView.tsx`

**Interfaces:**
- Consumes: Luminous Atelier CSS tokens (`src/index.css`), `getCategoryTheme` (`src/utils/themeTokens.ts`), `motion.ts`.

- [ ] **Step 1: Upgrade `src/components/PortfolioView.tsx`**
  Apply Luminous Atelier elevation cards, symmetrical `6/6` portfolio summary + health score hero, `layoutId` spring sub-tabs, color-coded asset badges, and clean spacing.

- [ ] **Step 2: Upgrade `src/components/ToolsView.tsx` and `src/components/FXTimingView.tsx`**
  Apply Luminous Atelier elevation cards, symmetrical `6/6` & `4/4/4` grids, `layoutId` spring toggles, vivid chart series colors, and consistent card hover depth.

- [ ] **Step 3: Run full automated test suite and production build**
  Run: `node --experimental-strip-types --test tests/*.test.mjs && npm run build`
  Expected: All unit tests PASS, `tsc -b && vite build` succeeds with 0 errors.

- [ ] **Step 4: Visual & functional browser verification**
  Start dev server (`npm run dev`), inspect rendered Desktop & Mobile viewports in both Light and Dark modes using the browser subagent:
  - Verify Minimal Cinematic Startup Screen renders cleanly and transitions smoothly.
  - Verify Market Scanner 6/6 symmetry, color-coded Category Dock, zero fake polylines, and card alignment.
  - Verify Asset Detail 8/4 split, Kairo Core Dual-Engine panel on both a Stock (`NVDA` → Engine A) and Forex/Gold (`EURUSD` / `XAUUSD` → Engine B), and Settings → `AI (Kairo Core)` tab.
  - Verify Portfolio, Compare/DCA, and FX Timing views for symmetry, contrast, and zero horizontal overflow.

---

## Self-Review Checklist (Completed)

- **Spec coverage:** Every requirement in `docs/superpowers/specs/2026-12-07-kairopro-redesign-kairo-core-design.md` maps directly to Tasks 1–8 (Python removal → T1; Verbatim Kairo Core Dual-Engine + Hybrid providers + Math Guard → T2; Electron/Dev security proxies → T3; Luminous Atelier tokens & motion → T4; Cinematic boot + 3-zone shell + AI settings → T5; Scanner symmetry + real-data graphics → T6; Detail 8/4 + KairoCorePanel + Chart lines → T7; Portfolio/Tools/FX polish + visual & build verification → T8).
- **Type consistency:** `KairoCoreAnalysis`, `KairoCoreSignal`, `KairoAIConfig`, `isLeveragedFxInstrument`, `isAllowedAiEndpointUrl`, `getCategoryTheme`, and `window.kairoDesktop.invokeAI` match across all tasks.
- **Review Focus coverage:** All 5 high-risk failure modes are explicitly assigned to unit tests or browser checks in Tasks 1, 2, 4, 5, 7, and 8.
