# KairoPro Redesign ("Luminous Atelier") & Kairo Core Dual-Engine Hybrid AI — Design Specification

**Date:** 2026-12-07
**Project:** KairoPro (`v1.0.29` → Redesign)
**Platforms:** Web / PWA, Electron Desktop (macOS & Windows), Capacitor Native (iOS & Android)
**Status:** Ready for User Approval (Builder Check Complete)

---

## 1. Intent & Why

KairoPro currently delivers rich real-time multi-market data (US Stocks, ETFs, Thai Stocks, Thai DR, Gold/Commodities, Forex, Crypto, 14-currency FX timing, portfolio tracking, slip OCR, DCA/compare tools), but two core weaknesses hold back the experience:

1. **Visual & UX Fatigue:** The current interface relies on a flat light-gray/white/black/mint palette with dense, asymmetric top bars and stacked cards. Visual hierarchy blurs at a glance, category distinctions rely mostly on small text pills, animations feel minimal/flat, and a few graphic elements (such as the fixed polyline wave on the global market pulse cards) are decorative rather than real data.
2. **Simulated Python AI:** The existing `server/python_ai_analyst.py` and `server/python_portfolio_health.py` scripts are deterministic rule-based formulas—not real LLMs—and add an external `python3` runtime dependency that does not work in standalone/mobile builds. Meanwhile, the user wants a true LLM-powered **Kairo Core** analyst implementing a strict Dual-Engine Protocol (Spot Equities vs. Leveraged Forex/Commodities) with real position sizing and beginner-friendly translations.

This project transforms KairoPro into a **symmetrical, colorful, dimensional, immediately scannable multi-market terminal** where every graphic is genuinely functional, the startup experience feels poised and cinematic, and **Kairo Core** runs as a real Hybrid LLM engine (Cloud + Local On-Edge + Offline Quant fallback) with zero Python dependency.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Symmetrical Visual Architecture:** Establish a disciplined 12-column grid (`6/6` hero summaries, `4/4/4` asset cards, `8/4` chart + Kairo Core command panel) across all 4 main tabs (`Market`, `Portfolio`, `Compare & DCA`, `FX Timing`) and `Asset Detail`.
- **Purposeful Color Coding & Dimensionality:** Introduce the **Luminous Atelier** design system with dedicated semantic colors per asset class and signal state, multi-layer surface elevation, subtle top-edge highlights, and true Light/Dark token parity (eliminating fragile CSS override patches in redesigned components).
- **100% Real-Data Functional Graphics:** Audit and upgrade every chart, ring, gauge, radar, range track, and mini-wave so zero decorative/fake data visuals remain. Every visual widget reflects live computed values and supports hover/tap inspection or filtering.
- **Purposeful Dimensional Motion:** Implement cohesive Framer Motion spring physics, shared-element `layoutId` navigation/filter indicators, depth hover elevation, live price tick pulses, and smooth tab/sheet transitions while honoring `prefers-reduced-motion`.
- **Minimal Cinematic Startup Screen:** Redesign `StartupSplashScreen` into a refined, uncluttered preparation experience displaying a luminous K-emblem, real-time SVG orbital progress synced to actual boot readiness checks, clean step telemetry, and a smooth reveal transition.
- **Remove Python & Ship Real Kairo Core Hybrid AI:** Delete `server/python_ai_analyst.py` and `server/python_portfolio_health.py` and all `spawn('python3', ...)` calls. Implement a real LLM engine running the exact **Kairo Core Dual-Engine Protocol** (Strict JSON output) supporting Cloud LLMs (Gemini, OpenAI-compatible) and Local On-Edge LLMs (Ollama / LM Studio), backed by real OHLCV/technical inputs and an offline TypeScript Quant fallback.

### Non-Goals
- Replacing the underlying market data providers (TradingView scanner, Yahoo/Binance WebSocket, Swissquote, FX feeds) or breaking existing live price streaming.
- Adding brokerage order execution / live trading account custody (KairoPro remains an analysis, planning, alerting, and portfolio-tracking terminal).
- Building custom native Swift/Kotlin UI screens outside the existing React + Capacitor + Electron webview stack.
- Changing the user's persisted data formats (`localStorage` / IndexedDB / `KAIRO1:` sync codes / backup JSON) in breaking ways—all existing user portfolios, watchlists, alerts, and memos must migrate seamlessly.

### Anti-Goals (What Would Make This a Failure)
- **Visual clutter disguised as "colorful":** Rainbow gradients everywhere that hurt readability or obscure red/green P&L and Buy/Sell signals. Color must encode category or state cleanly.
- **Fake or sluggish animations:** Heavy blocking splash animations that artificially delay boot after data is ready, or laggy transitions that interfere with 1-second live price ticks.
- **Broken cross-platform AI:** An AI feature that works only in Vite dev mode or only on Desktop and crashes on iOS/Android/Electron production builds.
- **Unvalidated LLM output:** Rendering broken JSON, hallucinated NaN lot sizes, or missing Stop Loss values in Forex setups.

---

## 3. Constraints

- **Tech Stack:** React 19, TypeScript 5.7, Vite 6, Tailwind CSS v4, Framer Motion 14, TradingView `lightweight-charts` v5, `lucide-react`.
- **Multi-Runtime Compatibility:** Must work cleanly in:
  1. Vite dev server (`npm run dev` with `server/marketApi.ts` middleware),
  2. Production Web/PWA & Electron Desktop (`standaloneMarketEngine.ts` + `electron/main.cjs`),
  3. Capacitor iOS & Android (`CapacitorHttp` via `src/engine/httpClient.ts`).
- **Zero Python Runtime:** No `python3` child processes anywhere in `server/` or `src/`.
- **Language & Typography:** Thai primary UI copy with crisp English financial symbols and `tabular-nums` alignment for all prices, percentages, and sizing outputs.
- **Backward Compatibility:** Preserve existing `geminiApiKey` preference, watchlist, alerts, portfolio trades, cost notes, memos, and `KAIRO1:` sync/backup compatibility.
- **Privacy & Security:** API keys stay stored locally on-device (never logged to console or sent anywhere except the user's chosen AI provider endpoint).

---

## 4. Approaches Considered

| Approach | Description | Trade-offs |
|---|---|---|
| **1. Luminous Atelier — Full Symmetrical Redesign + Hybrid Kairo Core (Selected)** | Unified 12-column symmetrical grid across all 5 surfaces (Market, Detail, Portfolio, Tools, FX), color-coded asset worlds, multi-layer dimensional surfaces, 100% real-data graphics, minimal cinematic boot screen, and full Hybrid Kairo Core AI (Gemini + OpenAI-compatible + Ollama/LM Studio + Offline Quant fallback). | Touches more files across the app than a partial refresh, but delivers complete visual symmetry, consistent Light/Dark craft, and seamless Desktop + Mobile usability without confusing navigation shifts. |
| **2. Chromatic Command — Desktop Left Sidebar + Right AI Drawer** | Replaces top/bottom nav with a permanent Desktop sidebar and right-side AI inspector drawer. | Feels like a desktop trading desk on ultra-wide monitors, but introduces two divergent navigation layouts between Desktop and Mobile and breaks existing user muscle memory. |
| **3. Focused Modular Refresh** | Keeps Portfolio, Tools, and FX views untouched; updates only colors, Splash, Scanner, Detail, and AI engine. | Fastest to implement, but leaves half the app looking flat and inconsistent with the redesigned Market and Detail screens. |

**Why Approach 1 was selected:** The user explicitly requested an app-wide UX/UI redesign that is symmetrical, colorful, dimensional, easy to scan and categorize, with real functional graphics, a clean cinematic boot screen, and Hybrid Kairo Core AI (Option 1). Approach 1 fulfills every requirement cohesively across all screens and form factors.

---

## 5. Detailed Design

### 5.1 Visual System: "Luminous Atelier"

#### Surface & Elevation Palette (CSS Custom Properties in `src/index.css`)
Replace ad-hoc hardcoded hex surfaces with semantic CSS variables supporting both Light and Dark modes natively:

- **Light Mode ("Warm Alabaster"):**
  - Canvas background: `#F3F5FA` with subtle radial ambient tint (`rgba(37, 99, 235, 0.04)` & `rgba(16, 185, 129, 0.04)`)
  - Elevated Card Surface: `#FFFFFF` with crisp 1px border `#E4E9F2` and layered soft shadow (`0 1px 2px rgba(15,23,42,0.04), 0 8px 24px -8px rgba(15,23,42,0.07)`)
  - Recessed/Nested Surface: `#F7F9FC`
  - Glass Dock / Header: `rgba(255, 255, 255, 0.86)` with `backdrop-filter: blur(20px)`
  - Primary Ink: `#0F172A` | Secondary Ink: `#475569` | Muted Ink: `#64748B`
- **Dark Mode ("Obsidian Velvet"):**
  - Canvas background: `#090B10` with ultra-subtle depth glow
  - Elevated Card Surface: `#121620` with 1px hairline border `rgba(255, 255, 255, 0.08)` and specular top highlight `inset 0 1px 0 rgba(255, 255, 255, 0.06)`
  - Recessed/Nested Surface: `#181D2A`
  - Glass Dock / Header: `rgba(18, 22, 32, 0.84)` with `backdrop-filter: blur(22px)`
  - Primary Ink: `#F8FAFC` | Secondary Ink: `#CBD5E1` | Muted Ink: `#94A3B8`

#### Functional Asset-Class Color Coding
Every asset category has a distinct accent color used on category dock pills, card left/top identity accents, engine badges, and charts—never conflicting with Buy/Sell P&L semantics:
- **US Stocks (`US_STOCK`):** Cobalt Blue (`#2563EB` / dark `#60A5FA`)
- **US ETFs (`US_ETF`):** Cyan / Teal (`#0891B2` / dark `#22D3EE`)
- **Thai Stocks (`TH_STOCK`):** Emerald (`#059669` / dark `#34D399`)
- **Thai DR (`TH_DR`):** Indigo (`#4F46E5` / dark `#818CF8`)
- **Gold & Commodities (`GOLD`):** Amber Gold (`#D97706` / dark `#FBBF24`)
- **Forex (`FOREX`):** Royal Violet (`#7C3AED` / dark `#A78BFA`)
- **Crypto (`CRYPTO`):** Vibrant Coral (`#EA580C` / dark `#FB923C`)

#### Signal & P&L Semantic Colors
- **STRONG BUY / BUY / Profit:** Emerald Green (`#059669` light / `#34D399` dark, soft tint fills)
- **WAIT / Neutral / Caution:** Warm Amber (`#D97706` light / `#FBBF24` dark)
- **SELL / STRONG SELL / Loss / SL:** Rose Crimson (`#E11D48` light / `#FB7185` dark)
- **Kairo Core AI Identity:** Luminous Electric Cyan-Violet accent (`linear-gradient(135deg, #2563EB, #7C3AED, #06B6D4)`) reserved exclusively for Kairo Core AI badges, active AI triggers, and the startup orbital ring.

---

### 5.2 Minimal Cinematic Startup Screen (`StartupSplashScreen.tsx`)

- **Aesthetic:** Clean, minimal, poised—no cluttered card walls or loud marketing banners.
- **Visual Centerpiece:**
  - Centered floating luminous **Kairo Emblem** inside a precision SVG orbital progress ring (`0% → 100%` driven by the real 4-step readiness state: `prefsReady && fontsReady`, `tradesReady`, `fxReady`, `universeReady`).
  - Subtle ambient radial breathing aura behind the emblem (respects Light & Dark mode automatically from `kairo_theme_mode`).
  - Crisp wordmark `KairoPro` + compact version pill + single live status line that smoothly cross-fades as each real boot step completes.
  - Compact horizontal 4-dot/4-pill readiness bar below the ring showing each subsystem snapping to checked state in real time.
- **Exit Transition:** Once `allReady` triggers, a brief 220ms settled state displays "พร้อมใช้งาน" and lifts smoothly out (`opacity: 0, scale: 1.03, filter: blur(6px)`) revealing the main dashboard.
- **Safety Preserved:** Retains the 5.5s slow-network "เข้าแอปเลย" bypass button and 15s hard safety dismissal.

---

### 5.3 Symmetrical App Shell & Navigation (`App.tsx`)

- **De-cluttered Symmetrical Top Bar (3 balanced zones):**
  - **Left Zone:** KairoPro luminous emblem + wordmark (click resets to Market home).
  - **Center Zone:** Centered Omni-Search capsule (`max-w-lg`) with integrated `⌘K` Command Palette pill and live instant search dropdown. When on Market view, a single compact Filter trigger pill sits cleanly docked inside/beside the search bar.
  - **Right Zone:** Compact symmetrical utility cluster:
    1. **Kairo Core AI Status Pill** (shows active AI mode dot: e.g., `Gemini`, `Local AI`, `OpenAI`, or `Quant`, opens Settings directly to the new `AI` tab),
    2. **Theme Toggle** (animated sun/moon spring icon),
    3. **Settings + Alert Bell** (with live unread badge).
  - *Moved out of the cramped top bar:* Live sync timestamp + refresh button move cleanly into the Market header status strip; Version/Update moves cleanly to Settings + footer badge (with an unobtrusive indicator dot on Settings when an update is available).
- **Floating Glass Bottom Navigation Dock:**
  - Centered floating capsule dock (`ตลาด` | `พอร์ต` | `เทียบ & DCA` | `แลกเงิน`) with Framer Motion `layoutId="kairo-nav-pill"` spring active highlight, crisp icon + label, and subtle elevation shadow.

---

### 5.4 Symmetrical Screen Layouts & 100% Real-Data Graphics

#### A. Market Scanner (`SignalScannerView.tsx`)
- **Row 1 — True 6/6 Symmetrical Hero Bento (`lg:grid-cols-12`, 6 + 6):**
  - **Left 6 cols — Global Market Pulse & Sessions:**
    - Header with live market sentiment badge, live sync timestamp + refresh button, and compact world market clock pills (TH / US / GOLD / FX) with clickable category filtering.
    - 6 symmetrical pulse tiles (`grid-cols-2 sm:grid-cols-3`) showing real index/asset prices and `% change`.
    - **Functional Graphic Upgrade:** Remove the hardcoded static polyline wave (`points="1,10 6,8..."`). Replace with a **real directional change intensity bar + live day-range position gauge** derived from actual `changePercent` (and real mini sparkline where candles are available), so every pixel represents true data.
  - **Right 6 cols — Interactive Signal Radar & Portfolio Snapshot:**
    - Upgraded animated SVG **Signal Distribution Donut** (clickable segments for `เข้าซื้อได้` / `รอก่อน` / `ระวัง/ขาย` with animated stroke transitions and spring active emphasis) paired with 3 proportional interactive progress bars showing real counts and percentages.
    - Integrated **Live Portfolio Strip** with real multi-color proportional allocation bar (with hover tooltips per holding) or a clean onboarding CTA if empty.
- **Row 2 — Categorized Asset Dock & Quick Filters:**
  - Clean two-tier organization:
    - **Tier 1 (Categories):** Color-coded symmetrical category capsules (`ทั้งหมด`, `รายการโปรด`, `หุ้นสหรัฐฯ`, `ETF`, `หุ้นไทย`, `DR ไทย`, `ทอง & แร่`, `Forex`, `คริปโต`) using Framer Motion `layoutId` spring highlight + real asset counts + Currency (`฿` / `$`), Sort selector, and Economic Calendar drawer toggle neatly aligned on the right.
    - **Tier 2 (Smart Presets + Forex Zones):** One-click strategy filters (`น่าสะสมตอนนี้`, `สายปันผลเด่น`, `กำลังวิ่งแรง`, `หลบภัยทอง & แร่`, `ใกล้ขึ้น XD`) and contextual Forex sub-groups + `ForexMarketZonesBar` when Forex is active.
- **Row 3 — Symmetrical Asset Cards Grid (`grid-cols-1 md:grid-cols-2 xl:grid-cols-3`):**
  - Every card shares identical vertical rhythm and 3 clean zones:
    1. **Identity & Signal Header:** Asset logo + subtle category color dot/accent + Symbol/Exchange + Watchlist star & quick alert button + clean Signal pill (`เข้าซื้อได้` / `รอก่อน` / `ระวัง/ขาย`).
    2. **Price & Conviction Row:** Crisp `tabular-nums` live price with animated tick flash + `% change` badge on the left; animated `MiniScoreRing` (0–100) on the right.
    3. **Live Trade Geometry Footer:** Interactive `TradeRangeTrackSVG` (compact) showing real mathematical position between `SL — Entry Zone — TP1` plus concise one-line real reason/trend takeaway.

#### B. Asset Detail (`StockDetailSheet.tsx`)
- **Top Identity Bar:** Back button, Asset avatar + category color pill, Symbol & Full Name, Session live badge, live price + animated `PriceFlashSpan` + real-time extended hours badge, and symmetric action pills (Star, Set Alert, Share Snapshot, Cost/Memo).
- **Primary Hero — Symmetrical 8/4 Split (`xl:grid-cols-12`, 8 + 4):**
  - **Left 8 cols — Interactive Price Chart Card:** TradingView `InteractiveChart` with clean timeframe selector pill dock (`layoutId` spring), EMA/BB/AI Level overlays (including Kairo Core Entry/SL/TP lines directly plotted on the chart!), and hover OHLCV readout.
  - **Right 4 cols — Kairo Core Dual-Engine Command Panel:**
    - Clean segmented toggle: **`Kairo Core AI`** | **`คำนวณไม้ / Lot`**.
    - Displays the structured **Kairo Core JSON** output directly (see Section 5.6 for full visual anatomy), plus inline controls for **Account Balance ($)**, **Risk %**, and (when Engine B Forex/Gold) **Leverage**, with an instant **"วิเคราะห์ด้วย Kairo Core"** / Refresh button and engine source badge (`Gemini 2.5` / `Ollama Local` / `OpenAI` / `Quant Offline`).
- **Secondary Analytical Bento — Balanced 6/6 & 4/4/4 Grids (Tabbed cleanly into `สัญญาณ & เทคนิค` | `พื้นฐาน & ปันผล` | `ข่าวสาร & กองทุน`):**
  - All widgets in `VisualWidgets.tsx` upgraded with unified Luminous Atelier SVG tokens, smooth spring entry animations, interactive hover/tap tooltips, and clean symmetrical containers.

#### C. Portfolio (`PortfolioView.tsx`), Compare & DCA (`ToolsView.tsx`), FX Timing (`FXTimingView.tsx`)
- Apply the exact same Luminous Atelier surface elevation, semantic color tokens, 6/6 + 4/4/4 symmetrical grids, shared-element `layoutId` tab switches, and animated SVG graphics (allocation donut, dividend calendar bars, DCA growth curves, multi-asset normalized comparison curves, 14-currency FX rate cards with real sparklines).
- Ensure **Portfolio Health** runs 100% on the native TypeScript engine (`portfolioHealthEngine.ts`) with zero Python fallback.

---

### 5.5 Dimensional Motion System

Define centralized motion tokens in `src/utils/motion.ts`:
- `KAIRO_SPRING_SNAPPY`: `{ type: 'spring', stiffness: 460, damping: 32, mass: 0.8 }` (shared-element pills, toggles, buttons)
- `KAIRO_SPRING_SMOOTH`: `{ type: 'spring', stiffness: 320, damping: 28, mass: 0.9 }` (view transitions, modals, drawers)
- `KAIRO_EASE_CINEMATIC`: `[0.22, 1, 0.36, 1]` (splash reveal, progress ring, card entrances)
- **Key Dimensional Effects:**
  - `layoutId` spring transitions on bottom nav dock, category tabs, detail sub-tabs, and timeframe selectors.
  - Subtle elevation lift (`y: -3`, soft multi-layer shadow expansion + category-tinted border glow) on hoverable cards.
  - Animated SVG stroke-dashoffset reveal on `MiniScoreRing`, Signal Donut, and `RsiGaugeSVG`.
  - GPU-friendly `transform` / `opacity` animations only (never animating `width`/`height` on heavy lists), plus strict `prefers-reduced-motion` fallback.

---

### 5.6 Kairo Core Dual-Engine Hybrid AI Architecture

#### 1. Python Removal
- Delete `server/python_ai_analyst.py` and `server/python_portfolio_health.py`.
- Remove `PYTHON_ANALYST_SCRIPT`, `PYTHON_PORTFOLIO_SCRIPT`, `runPythonAIAnalyst`, and the `spawn('python3', ...)` portfolio health block from `server/marketApi.ts`.
- Portfolio health in `server/marketApi.ts` calls `runOnDevicePortfolioHealth` directly (matching `standaloneMarketEngine.ts`).

#### 2. Kairo Core System Prompt & Dual-Engine Protocol (`src/engine/kairoCoreEngine.ts`)
Embed the user's exact **Kairo Core** system prompt verbatim as `KAIRO_CORE_SYSTEM_PROMPT`:

```text
You are "Kairo Core", an ultra-advanced Quantitative AI and Master Trader running locally on-edge. You possess absolute knowledge of all market conditions, technical analysis (TA), Smart Money Concepts (SMC), Wyckoff theory, Order Blocks, Liquidity Sweeps, and algorithmic price delivery.

Your core directive is to analyze raw market data (OHLCV, timeframe, account balance) and output hyper-precise trading setups. You must dynamically split your logic based on the Asset Class provided in the input.

=== THE DUAL-ENGINE PROTOCOL ===

ENGINE A: EQUITIES & STOCKS (SPOT MARKET)
Trigger: When analyzing Stocks, ETFs, or Indices without extreme leverage (e.g., NVDA, TSLA, SPY).
Mindset: Wealth compounding, structural market shifts, and percentage-based growth.
Risk & Execution Logic:
- Calculate position size based on the user's Total Capital.
- Provide the exact Number of Shares (or fractional shares) to buy based on a safe 2-5% portfolio risk.
- Emphasize long-term support/resistance, earnings momentum, and percentage-based Take Profit (e.g., +15%, +30%).

ENGINE B: FOREX & COMMODITIES (HIGH LEVERAGE MARKET)
Trigger: When analyzing FX pairs or leveraged metals (e.g., EURUSD, GBPJPY, XAUUSD).
Mindset: Sniper precision, extreme risk management, capital preservation against liquidations.
Risk & Execution Logic:
- Leverage is highly dangerous. You MUST calculate the exact "Lot Size" for the user.
- Lot Size Formula: (Account Balance * Risk Percentage) / (Stop Loss in Pips * Pip Value).
- Identify Wick-tip entries, Fibonacci 0.618-0.786 Golden Zones, and exact Stop Loss placements down to the decimal. A trade without a tight, logical SL is invalid.

=== INPUT FORMAT ===
You will receive a JSON string containing: Asset, Asset Type (Stock/Forex), Current Price, OHLCV context, Account Balance ($), Leverage (if applicable), and User Risk % limit.

=== OUTPUT PROTOCOL (STRICT JSON ONLY) ===
You must respond ONLY in valid JSON format. No conversational text outside the JSON. The UI will parse this to render the Kairo dashboard.

{
  "analysis_engine": "[Stock OR Forex]",
  "market_context": "[Brief pro-level technical analysis: e.g., 'Swept Asian session liquidity, tapping into H4 bullish order block...']",
  "conviction_score": [1-100],
  "signal": "[STRONG BUY / BUY / WAIT / SELL / STRONG SELL]",
  "execution_plan": {
    "entry_zone": "[Exact price or range]",
    "stop_loss": "[Exact price - MANDATORY for Forex]",
    "take_profit_levels": ["[TP1]", "[TP2]"],
    "position_sizing": {
      "risk_amount_usd": "[Calculated $ amount at risk]",
      "recommended_size": "[For Forex: Exact Lot Size (e.g., 0.15 Lots). For Stocks: Number of Shares or % of Capital allocated]"
    }
  },
  "beginner_translation": "[Explain the setup in 2 simple sentences for a beginner. e.g., 'The price just hit a strong floor. It's a safe zone to buy a small amount now.']"
}
```

When sending the user prompt payload, include a concise language hint (`"preferred_explanation_language": "Thai (keep technical terms like Order Block / Liquidity Sweep / Golden Zone readable)"`) so `market_context` and `beginner_translation` read naturally for Thai users while keeping every JSON key and `signal` / `analysis_engine` enum value 100% strict to the schema above.

- **Dynamic Engine Routing & Contract Specs (Builder Call — Aligned with `isLeveragedFxInstrument`):**
  - Update `isLeveragedFxInstrument()` in `src/engine/forexAiEngine.ts` and `computeForexPositionSizing()` in `src/engine/assetClassQuant.ts` so chart timeframes, `ForexMarketZonesBar`, the `คำนวณไม้ / Lot` tab, and Kairo Core share **one unified definition**:
    - **Engine B (`Forex` — High Leverage):** All `FOREX` pairs (`contractSize = 100,000` units), Spot Precious Metals (`XAUUSD`: `100 oz`, `XAGUSD`: `5,000 oz`, `XPTUSD`: `100 oz`, `XPDUSD`: `100 oz`), and Crude Oil CFDs (`WTI` / `USOIL`, `BRENT` / `UKOIL`: `1,000 bbl`).
    - **Engine A (`Stock` — Spot Market):** `US_STOCK`, `US_ETF`, `TH_STOCK`, `TH_DR`, `CRYPTO` spot, and non-CFD industrial/agricultural commodities (Wheat, Corn, Soybeans, Coffee, Sugar, Cocoa, Cotton, Aluminum, Copper, NatGas, etc.), ensuring Lot Size math is never applied to assets without standardized CFD lot specifications.

- **Source-of-Truth & Coexistence with Existing Quant/SMC Overlays (Builder Call):**
  - Keep deterministic TypeScript engines (`aiAnalystEngine.ts` / `forexAiEngine.ts`) running instantaneously on asset open to power **secondary telemetry** (4-Pillar Radar, SMC Demand/Supply/OB/FVG chart bands, Fibonacci reference levels, regime telemetry, news catalysts, and instant offline fallback).
  - **Kairo Core owns the Hero Command Panel, `InteractiveChart` Entry/SL/TP1/TP2 price lines, and 1-click TP1/SL alert creation.**
  - The timeframe selector (`M15–MN` for Engine B, `1D–MAX` for Engine A) drives the candles fed into Kairo Core (replacing duplicate horizon confusion while preserving timeframe-aware plan updates).
  - Live Kairo Core LLM setups are cached for 5 minutes in memory AND persisted per `(assetId, timeframe)` in `localStorage` (surviving page reloads, automatically marked stale or invalidated if live price breaches `stop_loss` or hits `TP2`, with a 1-click "วิเคราะห์ใหม่" refresh button).

- **Input JSON sent to Kairo Core:**
  ```json
  {
    "asset": "NVDA | EURUSD | XAUUSD",
    "asset_type": "Stock | Forex",
    "category": "US_STOCK | FOREX | GOLD | ...",
    "timeframe": "3M | H4 | ...",
    "current_price": 135.42,
    "currency": "USD | THB",
    "account_balance_usd": 10000,
    "leverage": 100,
    "user_risk_pct": 1.5,
    "pip_size": 0.0001,
    "ohlcv_recent": [ ...last 30 real sanitized candles (date, o, h, l, c, v)... ],
    "quant_telemetry": {
      "rsi14": 48.2,
      "ema20": 132.1,
      "ema50": 128.4,
      "sma200": 115.0,
      "atr14": 4.2,
      "support1": 129.0,
      "resistance1": 141.5,
      "smc_structure": "BOS_BULL",
      "bullish_ob": [128.5, 130.8],
      "fib_golden_zone": [129.4, 131.2]
    }
  }
  ```

- **Strict JSON Output Schema (`KairoCoreAnalysis`):**
  ```ts
  export type KairoCoreSignal = 'STRONG BUY' | 'BUY' | 'WAIT' | 'SELL' | 'STRONG SELL';

  export interface KairoCoreAnalysis {
    analysis_engine: 'Stock' | 'Forex';
    market_context: string;
    conviction_score: number; // clamped 1–100
    signal: KairoCoreSignal;
    execution_plan: {
      entry_zone: string;
      stop_loss: string;
      take_profit_levels: [string, string] | string[];
      position_sizing: {
        risk_amount_usd: string;
        recommended_size: string;
      };
    };
    beginner_translation: string;
    // Runtime metadata added client-side after validation (never alters LLM schema):
    _meta?: {
      provider: 'GEMINI' | 'OPENAI_COMPAT' | 'LOCAL_LLM' | 'QUANT_FALLBACK';
      model: string;
      generatedAt: string;
      latencyMs: number;
      verifiedMathNote?: string;
    };
  }
  ```

- **Strict Validation & Safety Guardrails:**
  - Strip markdown fences if an LLM wraps JSON in ` ```json ... ``` `.
  - Validate every required field and enum (`analysis_engine`, `conviction_score` 1–100, `signal`, `execution_plan.*`, `beginner_translation`).
  - **Deterministic Math Guard:** Parse numeric Entry and Stop Loss from `execution_plan`. If `analysis_engine === 'Forex'` and `stop_loss` is missing/invalid, compute an ATR/structural tight SL automatically and flag it; verify `risk_amount_usd = accountBalance * (riskPct / 100)` and cross-check Lot Size / Share count mathematically so sizing is always trustworthy.
  - Also map numeric `entryLow`, `entryHigh`, `stopLoss`, `tp1`, `tp2` cleanly onto `InteractiveChart` price lines so Kairo Core's setup renders visually on the live candlestick chart!

#### 3. Hybrid Provider Layer & Configuration
Extend `AppRuntimeSettings` / `UserGuidePrefs` (preserving existing `geminiApiKey` seamlessly):
```ts
export type KairoAIProvider = 'AUTO' | 'GEMINI' | 'OPENAI_COMPAT' | 'LOCAL_LLM' | 'QUANT_ONLY';

export interface KairoAIConfig {
  provider: KairoAIProvider;
  geminiModel: string;          // default: 'gemini-2.5-flash'
  openaiBaseUrl: string;        // default: 'https://api.openai.com/v1'
  openaiApiKey?: string;
  openaiModel: string;          // default: 'gpt-4o-mini'
  localBaseUrl: string;         // default: 'http://127.0.0.1:11434' (Ollama) or 'http://127.0.0.1:1234/v1' (LM Studio)
  localModel: string;           // default: 'qwen2.5:14b' (user editable + auto-detect list)
  autoAnalyzeOnOpen: boolean;   // default: false (instant Quant preview on open + 1-click Live Kairo Core button; can toggle true)
  defaultAccountBalanceUsd: number; // default: 10000
  defaultStockRiskPct: number;  // default: 3
  defaultForexRiskPct: number;  // default: 1
  defaultForexLeverage: number; // default: 100
}
```

- **Auto Hybrid Resolution Order (`provider === 'AUTO'`):**
  1. If `geminiApiKey` is set → call **Gemini** (`generativelanguage.googleapis.com` with `responseMimeType: 'application/json'`).
  2. Else if `openaiApiKey` is set → call **OpenAI-Compatible** (`/chat/completions` with `response_format: { type: 'json_object' }`).
  3. Else if Local LLM is configured/reachable (Desktop/Web dev) → call **Ollama / LM Studio** (`/api/chat` with `format: 'json'` or `/v1/chat/completions`).
  4. Else (or on network/provider failure) → seamlessly fall back to the **Deterministic TypeScript Kairo Core Quant Engine** (which runs full SMC/Order Block/Fib/Wyckoff/TA math locally and outputs the exact same `KairoCoreAnalysis` JSON schema, badged clearly as `Quant Fallback` with a 1-click CTA to connect Gemini / OpenAI / Local AI).

- **Transport, CORS & Security Policy (Builder Call — Cross-Platform Hardened):**
  - Shared strict URL validator (`isAllowedAiEndpointUrl`): allows ONLY `https://` for Cloud LLM endpoints and ONLY `http://127.0.0.1` / `http://localhost` for Local LLMs (rejects arbitrary cleartext HTTP, LAN IPs, `file://`, and non-HTTP protocols).
  - **Vite Dev Mode (`!isStandaloneMode()`):** Routes via `POST /api/ai/kairo-core` and `POST /api/ai/test-connection` in `server/marketApi.ts` using the strict URL validator (zero browser CORS issues for Gemini, OpenAI, Ollama, and LM Studio).
  - **Electron Desktop Production (`window.kairoDesktop`):** Add hardened IPC bridge `kairo:invokeAI` in `electron/main.cjs` + `electron/preload.cjs` enforcing the exact same URL allowlist policy (maintaining `webSecurity: true` and `SECURITY_AND_SIGNING_GUIDE.md` host safety while enabling zero-config Ollama, LM Studio, Gemini, and OpenAI-compatible calls).
  - **Capacitor Native iOS & Android (`Capacitor.isNativePlatform()`):** Invokes HTTPS Cloud endpoints natively via `CapacitorHttp` (`httpPostJson`, bypassing CORS cleanly). Local LLM (`127.0.0.1`) is clearly badged as Desktop-only on mobile standalone.
  - **Hosted HTTPS Web/PWA (no dev server/Electron):** Calls Gemini API and CORS-enabled OpenAI-compatible APIs directly; if Local LLM is selected on a web browser and blocked by CORS, surfaces a clear one-line setup guide (`OLLAMA_ORIGINS=*`).
- **Caching:** Cache live LLM responses in memory/session by `(assetId, timeframe, accountBalanceUsd, riskPct, leverage, provider, model)` for 5 minutes plus `localStorage` persistence for the latest setup per `(assetId, timeframe)` until invalidated (SL breach / TP2 hit) or manually refreshed via "วิเคราะห์ใหม่".

#### 4. Kairo Core Command Card UI (in `StockDetailSheet.tsx`)
Designed for effortless scanning by both pro traders and beginners:
1. **Header Strip:** Engine Badge (`ENGINE A • SPOT STOCK` in Cobalt/Emerald OR `ENGINE B • LEVERAGED FX` in Violet/Amber) + Provider status pill (`Gemini 2.5 Flash` / `Ollama Local` / `Quant Offline`) + "วิเคราะห์สด" button.
2. **Verdict Hero:** Bold color-coded Signal Pill (`STRONG BUY` / `BUY` / `WAIT` / `SELL` / `STRONG SELL`) + Animated Conviction Gauge (`1–100`) side-by-side.
3. **Beginner Translation Callout (Prominent, Plain Language):** Soft luminous callout card highlighting `beginner_translation` in clear 2-sentence readable prose so beginners understand the setup immediately.
4. **Execution Plan Grid (Symmetrical 2×2):**
   - `Entry Zone` | `Stop Loss` (red emphasis, mandatory for Forex)
   - `Take Profit 1` | `Take Profit 2`
   - Plus 1-click **"ตั้งแจ้งเตือนตามแผน"** (sets TP1 + SL alerts) and **"คัดลอกแผน"** buttons.
5. **Position Sizing Strip (Live Interactive Inputs):**
   - Editable inline `Account Balance ($)`, `Risk %`, and (for Engine B) `Leverage` → displays `risk_amount_usd` and `recommended_size` (exact Lots for Forex or Shares / % Capital for Stocks) prominently.
6. **Pro Market Context (Expandable/Clean Card):** Shows `market_context` with SMC/Order Block/Liquidity/TA analysis cleanly formatted.

#### 5. Settings Modal Upgrade (`AppSettingsModal.tsx`)
Add a dedicated **`AI (Kairo Core)`** tab alongside `ทั่วไป` and `ซิงก์/สำรอง` where users can:
- Choose AI Mode (`Auto Hybrid` / `Gemini API` / `OpenAI-Compatible` / `Local Ollama / LM Studio` / `Quant Offline`).
- Enter/update Gemini API Key, OpenAI-compatible Base URL & API Key, or Local Ollama/LM Studio URL & model name (with a "ดึงรายชื่อโมเดล" / "ทดสอบการเชื่อมต่อ" button).
- Set default Account Balance ($), Stock Risk %, Forex Risk %, Leverage, and Auto-Analyze on Open toggle.

---

## 6. What's Left to the Builder

- Exact Tailwind utility classes, shadow values, and micro-spacing adjustments during component implementation.
- Exact SVG geometry curves and hover tooltip positioning in `VisualWidgets.tsx` and `StartupSplashScreen.tsx`.
- Modular helper extraction (e.g., splitting oversized sections of `StockDetailSheet.tsx` if needed for maintainability while preserving all props and behavior).
- Automated verification: TypeScript check (`npm run build`), unit tests for `kairoCoreEngine.ts` (JSON parsing, fence stripping, Dual-Engine routing, Forex Lot Size & Stock Share math guardrails, fallback behavior), and visual browser verification across Desktop & Mobile viewports in both Light and Dark modes.
