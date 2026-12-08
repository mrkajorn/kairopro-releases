import type { EconomicCalendarEvent } from '../engine/economicCalendar';
import type { AssetCategory } from '../types';

export interface NewsRiskAlert {
  eventId: string;
  country: string;
  title: string;
  titleThai: string;
  timeThai: string;
  minutesUntil: number;
  severity: 'IMMINENT' | 'SOON';
}

const WINDOW_BEFORE_MS = 120 * 60 * 1000; // 2 hours ahead
const WINDOW_AFTER_MS = 30 * 60 * 1000;   // 30 mins after release (peak volatility)

function getRelevantCurrencies(category: AssetCategory, symbol: string): Set<string> {
  const sym = String(symbol || '').toUpperCase().replace(/[^A-Z]/g, '');
  const out = new Set<string>();

  if (category === 'FOREX' && sym.length >= 6) {
    out.add(sym.slice(0, 3));
    out.add(sym.slice(3, 6));
    return out;
  }
  if (category === 'GOLD' || category === 'CRYPTO' || category === 'US_STOCK' || category === 'US_ETF') {
    out.add('USD');
    return out;
  }
  if (category === 'TH_STOCK' || category === 'TH_DR') {
    out.add('THB');
    out.add('USD');
    return out;
  }
  out.add('USD');
  return out;
}

/**
 * Evaluates real high-impact macro economic calendar events within [-30m, +120m]
 * matching the asset's primary currency/market exposure.
 */
export function evaluateNewsRiskShield(
  asset: { category: AssetCategory; symbol: string },
  events: EconomicCalendarEvent[] | null | undefined,
  nowMs: number = Date.now()
): NewsRiskAlert | null {
  if (!Array.isArray(events) || events.length === 0) return null;
  const relevant = getRelevantCurrencies(asset.category, asset.symbol);

  let closest: { ev: EconomicCalendarEvent; deltaMs: number } | null = null;
  for (const ev of events) {
    if (!ev || ev.impact !== 'HIGH' || !Number.isFinite(ev.ts)) continue;
    const ccy = String(ev.country || '').toUpperCase();
    if (!relevant.has(ccy)) continue;
    const deltaMs = ev.ts - nowMs;
    if (deltaMs < -WINDOW_AFTER_MS || deltaMs > WINDOW_BEFORE_MS) continue;
    if (!closest || Math.abs(deltaMs) < Math.abs(closest.deltaMs)) {
      closest = { ev, deltaMs };
    }
  }

  if (!closest) return null;
  const minutesUntil = Math.round(closest.deltaMs / 60_000);
  return {
    eventId: closest.ev.id,
    country: String(closest.ev.country || 'USD').toUpperCase(),
    title: closest.ev.title,
    titleThai: closest.ev.titleThai || closest.ev.title,
    timeThai: closest.ev.timeThai,
    minutesUntil,
    severity: minutesUntil <= 30 ? 'IMMINENT' : 'SOON',
  };
}
