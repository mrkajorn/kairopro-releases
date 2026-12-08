import React, { useEffect, useState } from 'react';
import { Activity, Clock, WifiOff } from 'lucide-react';
import type { AssetCategory, MarketPulseItem } from '../types';
import { formatPercent } from '../utils/format';
import { getNextMarketSessionCountdown } from '../utils/marketSessionCountdown';

interface LiveMarketTapeProps {
  pulse: MarketPulseItem[];
  feedLatencyMs: number | null;
  isOnline: boolean;
  activeCategory: 'ALL' | 'WATCHLIST' | AssetCategory;
  onSelectCategory: (cat: 'ALL' | AssetCategory) => void;
}

function mapPulseToCategory(symbol: string): AssetCategory | null {
  const s = symbol.toUpperCase();
  if (/SET|TH/.test(s)) return 'TH_STOCK';
  if (/SPY|QQQ/.test(s)) return 'US_ETF';
  if (/SP|NDX|NAS/.test(s)) return 'US_STOCK';
  if (/XAU|GOLD|OIL|BRENT|WTI/.test(s)) return 'GOLD';
  if (/BTC|ETH|SOL/.test(s)) return 'CRYPTO';
  if (/USD|EUR|GBP|JPY|THB/.test(s)) return 'FOREX';
  return null;
}

export const LiveMarketTape: React.FC<LiveMarketTapeProps> = ({
  pulse,
  feedLatencyMs,
  isOnline,
  activeCategory,
  onSelectCategory,
}) => {
  const [countdown, setCountdown] = useState(() => getNextMarketSessionCountdown());

  useEffect(() => {
    const id = setInterval(() => {
      setCountdown(getNextMarketSessionCountdown());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const latencyColor = !isOnline
    ? 'text-[#C83E56] dark:text-[#EB6B80]'
    : feedLatencyMs === null
    ? 'text-[var(--kairo-ink-muted)]'
    : feedLatencyMs < 400
    ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
    : feedLatencyMs < 1200
    ? 'text-[#965F0E] dark:text-[#E5AF52]'
    : 'text-[#C83E56] dark:text-[#EB6B80]';

  return (
    <div className="w-full kairo-workbench-band">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-9 flex items-center justify-between gap-4">
        {/* Left: Seamless Real Global Benchmarks Tape */}
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0 flex-1">
          {pulse.slice(0, 6).map((item) => {
            const up = item.changePercent >= 0;
            const cat = mapPulseToCategory(item.symbol);
            const active = Boolean(cat && activeCategory === cat);
            return (
              <button
                key={item.symbol}
                type="button"
                onClick={() => {
                  if (cat) onSelectCategory(active ? 'ALL' : cat);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] tabular-nums transition shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[var(--kairo-accent-soft)] text-[var(--kairo-accent)] font-black'
                    : 'hover:bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink-secondary)] font-semibold'
                }`}
                title={cat ? `กรองหมวด ${item.label}` : item.label}
              >
                <span className="font-bold text-[var(--kairo-ink-muted)]">{item.label}</span>
                <span className="font-extrabold text-[var(--kairo-ink)]">{item.price}</span>
                <span
                  className={`font-extrabold text-[10.5px] ${
                    up
                      ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                      : 'text-[#B53149] dark:text-[#F07C8F]'
                  }`}
                >
                  {formatPercent(item.changePercent)}
                </span>
              </button>
            );
          })}
        </div>

        {/* Right: Real Market Session Countdown + Live Feed Latency */}
        <div className="hidden md:flex items-center gap-3 shrink-0 text-[11px] font-bold tabular-nums border-l border-[var(--kairo-border)] pl-3">
          <div className="inline-flex items-center gap-1.5 text-[var(--kairo-ink-secondary)]">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                countdown.isOpen ? 'bg-[#0F9670] dark:bg-[#30C596] animate-pulse' : 'bg-[#B47415] dark:bg-[#E5AF52]'
              }`}
            />
            <Clock className="w-3 h-3 text-[var(--kairo-ink-subtle)]" />
            <span className="text-[var(--kairo-ink-muted)]">{countdown.labelThai}</span>
            <span className="font-black text-[var(--kairo-ink)]">{countdown.countdownStr}</span>
          </div>

          <span className="w-px h-3.5 bg-[var(--kairo-border)]" />

          <div
            className={`inline-flex items-center gap-1 font-extrabold ${latencyColor}`}
            title="ค่าความหน่วงจริงของฟีดราคาเรียลไทม์"
          >
            {isOnline ? <Activity className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            <span>
              {!isOnline
                ? 'ออฟไลน์'
                : feedLatencyMs !== null
                ? `LIVE ${feedLatencyMs}ms`
                : 'LIVE'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
