import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Loader2, WifiOff, ArrowRight } from 'lucide-react';
import { APP_COPYRIGHT, APP_NAME, APP_VERSION } from '../data/appVersion';
import { KAIRO_EASE_CINEMATIC } from '../utils/motion';

export interface StartupChecklistState {
  prefsReady: boolean;
  tradesReady: boolean;
  fxReady: boolean;
  universeReady: boolean;
  fontsReady: boolean;
}

interface StartupSplashScreenProps {
  checks: StartupChecklistState;
  assetCount: number;
  allReady: boolean;
  slowNetwork: boolean;
  onEnterAnyway: () => void;
}

export const StartupSplashScreen: React.FC<StartupSplashScreenProps> = ({
  checks,
  assetCount,
  allReady,
  slowNetwork,
  onEnterAnyway,
}) => {
  const steps = [
    {
      id: 'prefs',
      shortLabel: 'ระบบ & ธีม',
      detail: 'กำลังเตรียมการตั้งค่าส่วนตัวและธีมการแสดงผล...',
      done: checks.prefsReady && checks.fontsReady,
    },
    {
      id: 'trades',
      shortLabel: 'ฐานข้อมูลพอร์ต',
      detail: 'กำลังซิงก์พอร์ตการลงทุนและประวัติต้นทุน...',
      done: checks.tradesReady,
    },
    {
      id: 'fx',
      shortLabel: 'เรทโลก 14 สกุล',
      detail: 'กำลังอัปเดตอัตราแลกเปลี่ยนและนาฬิกาตลาดโลก...',
      done: checks.fxReady,
    },
    {
      id: 'universe',
      shortLabel: assetCount > 0 ? `${assetCount.toLocaleString()}+ สินทรัพย์` : 'ตลาดสด & AI',
      detail: 'กำลังเชื่อมต่อข้อมูลตลาดสดและเตรียม Kairo Core AI...',
      done: checks.universeReady,
    },
  ];

  const weights = [15, 15, 30, 40];
  const progress = Math.min(
    100,
    steps.reduce((acc, s, idx) => acc + (s.done ? weights[idx] : 0), allReady ? 100 : 10)
  );
  const displayProgress = allReady ? 100 : Math.min(96, progress);
  const activeStep = steps.find((s) => !s.done);
  const statusLine = allReady
    ? 'ระบบพร้อมใช้งานแล้ว — กำลังเข้าสู่หน้าหลัก'
    : activeStep?.detail || 'กำลังเตรียมความพร้อม KairoPro...';

  // Precision SVG orbital ring geometry
  const ringSize = 116;
  const stroke = 3.5;
  const radius = (ringSize - stroke * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = circumference - (displayProgress / 100) * circumference;

  return (
    <motion.div
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.025, filter: 'blur(6px)' }}
      transition={{ duration: 0.36, ease: KAIRO_EASE_CINEMATIC }}
      className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-[var(--kairo-bg)] text-[var(--kairo-ink)]"
      role="status"
      aria-live="polite"
      aria-label="กำลังเตรียมความพร้อม KairoPro"
    >
      {/* Subtle Ambient Architectural Glow */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <motion.div
          animate={{ opacity: [0.45, 0.75, 0.45], scale: [0.96, 1.04, 0.96] }}
          transition={{ duration: 4.2, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[460px] h-[460px] rounded-full blur-[96px]"
          style={{
            background:
              'radial-gradient(circle, rgba(39,84,166,0.14) 0%, rgba(42,126,158,0.09) 52%, transparent 100%)',
          }}
        />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42, ease: KAIRO_EASE_CINEMATIC }}
        className="relative z-10 w-full max-w-md flex flex-col items-center text-center space-y-7"
      >
        {/* Minimalist Orbital Emblem + Real-Data Progress Ring */}
        <div className="relative flex items-center justify-center" style={{ width: ringSize, height: ringSize }}>
          <svg
            width={ringSize}
            height={ringSize}
            viewBox={`0 0 ${ringSize} ${ringSize}`}
            className="-rotate-90 block"
          >
            <defs>
              <linearGradient id="kairo-boot-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#2754A6" />
                <stop offset="55%" stopColor="#3B72D2" />
                <stop offset="100%" stopColor="#2B8AA8" />
              </linearGradient>
            </defs>
            <circle
              cx={ringSize / 2}
              cy={ringSize / 2}
              r={radius}
              fill="none"
              stroke="var(--kairo-svg-track)"
              strokeWidth={stroke}
            />
            <motion.circle
              cx={ringSize / 2}
              cy={ringSize / 2}
              r={radius}
              fill="none"
              stroke="url(#kairo-boot-grad)"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={circumference}
              initial={{ strokeDashoffset: circumference * 0.9 }}
              animate={{ strokeDashoffset: strokeOffset }}
              transition={{ duration: 0.48, ease: KAIRO_EASE_CINEMATIC }}
            />
          </svg>

          {/* Centered Kairo Emblem */}
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.4, ease: KAIRO_EASE_CINEMATIC }}
            className="absolute w-[74px] h-[74px] rounded-[24px] kairo-surface flex items-center justify-center shadow-[0_14px_34px_-10px_rgba(37,99,235,0.28)]"
          >
            <span className="font-black text-[34px] tracking-tighter leading-none text-[var(--kairo-ink)]">
              K
            </span>
            <span
              className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-[var(--kairo-surface)] transition-colors duration-300 ${
                allReady ? 'bg-emerald-500' : 'bg-blue-500 animate-pulse'
              }`}
            />
          </motion.div>
        </div>

        {/* Clean Wordmark & Cross-Fading Status Line */}
        <div className="space-y-2">
          <div className="flex items-center justify-center gap-2">
            <h1 className="text-[26px] font-black tracking-tight text-[var(--kairo-ink)]">
              {APP_NAME.slice(0, 5)}
              <span className="text-blue-600 dark:text-blue-400">{APP_NAME.slice(5)}</span>
            </h1>
            <span className="text-[10.5px] font-extrabold px-2 py-0.5 rounded-full kairo-recessed text-[var(--kairo-ink-muted)] tabular-nums">
              v{APP_VERSION}
            </span>
          </div>

          <div className="h-5 flex items-center justify-center">
            <AnimatePresence mode="wait">
              <motion.p
                key={statusLine}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2 }}
                className="text-xs font-semibold text-[var(--kairo-ink-muted)]"
              >
                {statusLine}
              </motion.p>
            </AnimatePresence>
          </div>
        </div>

        {/* Symmetrical 4-Step Compact Readiness Grid */}
        <div className="w-full space-y-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {steps.map((step) => (
              <div
                key={step.id}
                className={`rounded-2xl px-2.5 py-2 border flex items-center justify-center gap-1.5 transition-all duration-300 ${
                  step.done
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'kairo-recessed text-[var(--kairo-ink-muted)]'
                }`}
              >
                {step.done ? (
                  <Check className="w-3 h-3 shrink-0 stroke-[3]" />
                ) : (
                  <Loader2 className="w-3 h-3 shrink-0 animate-spin opacity-70" />
                )}
                <span className="text-[10.5px] font-extrabold truncate">{step.shortLabel}</span>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-center gap-2 text-[11px] font-extrabold text-[var(--kairo-ink-muted)] tabular-nums">
            <span>เตรียมระบบพร้อมใช้งาน</span>
            <span className="text-blue-600 dark:text-blue-400">{displayProgress}%</span>
          </div>
        </div>

        {/* Slow Network Safety Bypass (>5.5s) */}
        {slowNetwork && !allReady && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 text-[11px] font-bold text-amber-700 dark:text-amber-300 text-left min-w-0">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>อินเทอร์เน็ตช้ากว่าปกติ เข้าหน้าแอปได้เลยขณะซิงก์ต่อ</span>
            </div>
            <button
              type="button"
              onClick={onEnterAnyway}
              className="shrink-0 inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-[var(--kairo-ink)] text-[var(--kairo-surface)] text-[11px] font-extrabold cursor-pointer"
            >
              <span>เข้าแอปเลย</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </motion.div>
        )}

        <div className="text-[10px] font-semibold text-[var(--kairo-ink-muted)]/75 tracking-wide">
          Multi-Market Terminal & Kairo Core AI • {APP_COPYRIGHT}
        </div>
      </motion.div>
    </motion.div>
  );
};
