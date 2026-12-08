import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarClock, ChevronDown, Flame, Globe, Loader2 } from 'lucide-react';
import { apiFetch } from '../engine/apiFetch';
import type { EconomicCalendarEvent } from '../engine/economicCalendar';

interface EconomicCalendarCardProps {
  defaultExpanded?: boolean;
}

const CURRENCY_FLAGS: Record<string, string> = {
  USD: '🇺🇸',
  EUR: '🇪🇺',
  GBP: '🇬🇧',
  JPY: '🇯🇵',
  AUD: '🇦🇺',
  CAD: '🇨🇦',
  CHF: '🇨🇭',
  NZD: '🇳🇿',
  CNY: '🇨🇳',
  ALL: '🌐',
};

function formatCountdownThai(ts: number, nowMs: number): string {
  const diffMin = Math.round((ts - nowMs) / 60000);
  if (diffMin <= -15) return 'ประกาศแล้ว';
  if (diffMin <= 0) return 'กำลังประกาศ!';
  if (diffMin < 60) return `อีก ${diffMin} นาที`;
  const hrs = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hrs < 24) return mins > 0 ? `อีก ${hrs} ชม. ${mins} น.` : `อีก ${hrs} ชม.`;
  const days = Math.floor(hrs / 24);
  return `อีก ${days} วัน`;
}

export const EconomicCalendarCard: React.FC<EconomicCalendarCardProps> = ({
  defaultExpanded = false,
}) => {
  const [events, setEvents] = useState<EconomicCalendarEvent[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [impactFilter, setImpactFilter] = useState<'HIGH' | 'ALL'>('HIGH');
  const [ccyFilter, setCcyFilter] = useState<string>('ALL');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    let active = true;
    apiFetch('/api/universe/economic-calendar')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (active && Array.isArray(json?.events)) {
          setEvents(json.events);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    const t = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, []);

  const upcomingHighEvents = useMemo(
    () => events.filter((e) => e.impact === 'HIGH' && e.ts >= nowMs - 30 * 60_000),
    [events, nowMs]
  );

  const nextBigEvent = upcomingHighEvents[0] || events.find((e) => e.ts >= nowMs - 30 * 60_000) || null;

  const filteredEvents = useMemo(() => {
    return events.filter((e) => {
      if (impactFilter === 'HIGH' && e.impact !== 'HIGH') return false;
      if (ccyFilter !== 'ALL' && e.country !== ccyFilter) return false;
      return true;
    });
  }, [events, impactFilter, ccyFilter]);

  if (!loading && events.length === 0) {
    return (
      <section className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs font-bold text-[var(--kairo-ink-muted)]">
          <CalendarClock className="w-4 h-4 text-[#E11D48] shrink-0" />
          <span>ปฏิทินข่าวเศรษฐกิจโหลดไม่สำเร็จชั่วคราว</span>
        </div>
        <button
          onClick={() => {
            setLoading(true);
            apiFetch('/api/universe/economic-calendar')
              .then((r) => (r.ok ? r.json() : null))
              .then((data) => {
                if (data?.events) setEvents(data.events);
              })
              .catch(() => {})
              .finally(() => setLoading(false));
          }}
          className="px-3 py-1.5 rounded-full bg-[var(--kairo-surface-recessed)] hover:bg-[var(--kairo-border)] text-[11px] font-black text-[var(--kairo-ink)] transition-colors cursor-pointer shrink-0"
        >
          โหลดใหม่
        </button>
      </section>
    );
  }

  return (
    <section className="rounded-2xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-4 sm:p-5 space-y-3">
      {/* Header Row — Clickable to Expand/Collapse */}
      <div
        onClick={() => setExpanded((v) => !v)}
        className="flex items-center justify-between gap-3 flex-wrap cursor-pointer select-none"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-[#FFF0F2] text-[#E11D48] flex items-center justify-center shrink-0">
            <CalendarClock className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xs sm:text-sm font-black text-[var(--kairo-ink)]">
                ปฏิทินข่าวเศรษฐกิจโลก (เวลาไทย)
              </h2>
              {upcomingHighEvents.length > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FFF0F2] border border-[#FECDD3] text-[#E11D48] text-[10px] font-black tabular-nums">
                  <Flame className="w-3 h-3" />
                  กล่องแดง {upcomingHighEvents.length}
                </span>
              )}
            </div>
            {nextBigEvent ? (
              <p className="text-[11px] font-semibold text-[var(--kairo-ink-muted)] truncate mt-0.5">
                ถัดไป: {CURRENCY_FLAGS[nextBigEvent.country] || '🌐'} {nextBigEvent.country}{' '}
                <strong className="text-[var(--kairo-ink)]">{nextBigEvent.titleThai}</strong> •{' '}
                {nextBigEvent.dateThai} {nextBigEvent.timeThai} (
                <span className="text-[#E11D48] font-extrabold">
                  {formatCountdownThai(nextBigEvent.ts, nowMs)}
                </span>
                )
              </p>
            ) : (
              <p className="text-[11px] font-semibold text-[var(--kairo-ink-muted)] mt-0.5">
                ติดตามตัวเลข CPI, Non-Farm, FOMC และดอกเบี้ยธนาคารกลางโลก
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin text-[#00B843]" />
          ) : (
            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[11px] font-extrabold text-[var(--kairo-ink)]">
              <span>{expanded ? 'ย่อลง' : 'ดูตารางข่าว'}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  expanded ? 'rotate-180' : ''
                }`}
              />
            </span>
          )}
        </div>
      </div>

      {/* Expandable Full Economic Calendar List */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22 }}
            className="overflow-hidden"
          >
            <div className="pt-2 border-t border-[#F1F4F8] space-y-3">
              {/* Filter Controls */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="inline-flex bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-0.5 rounded-full">
                  <button
                    type="button"
                    onClick={() => setImpactFilter('HIGH')}
                    className={`px-3 py-1 rounded-full text-[11px] font-extrabold transition cursor-pointer ${
                      impactFilter === 'HIGH'
                        ? 'bg-[#EB3B5A] text-white'
                        : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                    }`}
                  >
                    🔴 กล่องแดง (แรงมาก)
                  </button>
                  <button
                    type="button"
                    onClick={() => setImpactFilter('ALL')}
                    className={`px-3 py-1 rounded-full text-[11px] font-extrabold transition cursor-pointer ${
                      impactFilter === 'ALL'
                        ? 'kairo-spring-pill text-white'
                        : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                    }`}
                  >
                    ทั้งหมด ({events.length})
                  </button>
                </div>

                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full">
                  {['ALL', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CNY'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCcyFilter(c)}
                      className={`px-2.5 py-1 rounded-full text-[10.5px] font-extrabold border transition cursor-pointer shrink-0 ${
                        ccyFilter === c
                          ? 'bg-[#5DF591] border-[#5DF591] text-[var(--kairo-ink)]'
                          : 'bg-[var(--kairo-surface-recessed)] border-[var(--kairo-border)] text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                      }`}
                    >
                      {c === 'ALL' ? 'ทั้งหมด' : `${CURRENCY_FLAGS[c] || ''} ${c}`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Event Grid */}
              {filteredEvents.length === 0 ? (
                <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] py-6 text-center text-xs font-bold text-[var(--kairo-ink-muted)]">
                  ไม่พบข่าวเศรษฐกิจตามตัวกรองที่เลือกในสัปดาห์นี้
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[340px] overflow-y-auto pr-0.5">
                  {filteredEvents.slice(0, 24).map((ev) => {
                    const isHigh = ev.impact === 'HIGH';
                    const isMed = ev.impact === 'MEDIUM';
                    const isPast = ev.ts < nowMs - 15 * 60_000;
                    return (
                      <div
                        key={ev.id}
                        className={`rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3 flex items-start justify-between gap-2.5 ${
                          isPast ? 'opacity-65' : ''
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          {/* Impact + Currency Column */}
                          <div className="flex flex-col items-center gap-1 shrink-0 min-w-[46px]">
                            <span className="text-base leading-none">
                              {CURRENCY_FLAGS[ev.country] || <Globe className="w-4 h-4 text-[var(--kairo-ink-muted)]" />}
                            </span>
                            <span className="text-[10px] font-black text-[var(--kairo-ink)]">
                              {ev.country}
                            </span>
                            <span
                              className={`text-[9px] font-black px-1.5 py-0.2 rounded-full ${
                                isHigh
                                  ? 'bg-[#FFF0F2] text-[#E11D48] border border-[#FECDD3]'
                                  : isMed
                                  ? 'bg-[#FFF9EB] text-[#D97706] border border-[#FDE68A]'
                                  : 'bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink-muted)]'
                              }`}
                            >
                              {isHigh ? 'แรงมาก' : isMed ? 'กลาง' : 'เบา'}
                            </span>
                          </div>

                          <div className="min-w-0">
                            <div className="text-xs font-black text-[var(--kairo-ink)] leading-snug">
                              {ev.titleThai}
                            </div>
                            {ev.titleThai !== ev.title && (
                              <div className="text-[10px] font-medium text-[var(--kairo-ink-muted)] truncate mt-0.5">
                                {ev.title}
                              </div>
                            )}
                            <div className="flex items-center gap-2 flex-wrap mt-1 text-[10.5px] font-bold text-[var(--kairo-ink-muted)] tabular-nums">
                              <span>
                                {ev.dateThai} • {ev.timeThai}
                              </span>
                              {(ev.forecast || ev.previous) && (
                                <span className="text-[var(--kairo-ink)]">
                                  {ev.forecast ? `คาด ${ev.forecast}` : ''}
                                  {ev.forecast && ev.previous ? ' / ' : ''}
                                  {ev.previous ? `เดิม ${ev.previous}` : ''}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <span
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full shrink-0 tabular-nums ${
                            isPast
                              ? 'bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink-muted)]'
                              : isHigh
                              ? 'bg-[#FFF0F2] text-[#E11D48]'
                              : 'bg-[#E8FBF0] text-[#009939]'
                          }`}
                        >
                          {formatCountdownThai(ev.ts, nowMs)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};
