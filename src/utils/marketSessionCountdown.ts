export interface MarketSessionCountdown {
  market: 'US' | 'TH' | 'FX' | 'CRYPTO';
  labelThai: string;
  countdownStr: string;
  secondsRemaining: number;
  isOpen: boolean;
}

function getZoneParts(now: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(now);
  const weekday = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const hour = Number.isFinite(rawHour) ? rawHour % 24 : 0;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  const second = Number(parts.find((p) => p.type === 'second')?.value || 0);
  return { weekday, secOfDay: hour * 3600 + minute * 60 + second };
}

function formatHms(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/**
 * Computes real wall-clock countdown to the next primary market event (TH SET / US NYSE-NASDAQ)
 * strictly from current UTC time projected into Asia/Bangkok & America/New_York.
 */
export function getNextMarketSessionCountdown(now: Date = new Date()): MarketSessionCountdown {
  const ny = getZoneParts(now, 'America/New_York');
  const bkk = getZoneParts(now, 'Asia/Bangkok');

  const isNyWeekend = ny.weekday === 'Sat' || ny.weekday === 'Sun';
  const isBkkWeekend = bkk.weekday === 'Sat' || bkk.weekday === 'Sun';

  const usOpen = 9 * 3600 + 30 * 60;  // 09:30 ET
  const usClose = 16 * 3600;          // 16:00 ET
  const thAmOpen = 10 * 3600;         // 10:00 BKK
  const thAmClose = 12 * 3600 + 30 * 60;
  const thPmOpen = 14 * 3600 + 30 * 60;
  const thPmClose = 16 * 3600 + 30 * 60;

  // 1. If US regular session is live right now
  if (!isNyWeekend && ny.secOfDay >= usOpen && ny.secOfDay < usClose) {
    const rem = usClose - ny.secOfDay;
    return {
      market: 'US',
      labelThai: 'ตลาดสหรัฐฯ ปิดใน',
      countdownStr: formatHms(rem),
      secondsRemaining: rem,
      isOpen: true,
    };
  }

  // 2. If TH SET is live or in lunch break right now
  if (!isBkkWeekend && bkk.secOfDay >= thAmOpen && bkk.secOfDay < thAmClose) {
    const rem = thAmClose - bkk.secOfDay;
    return {
      market: 'TH',
      labelThai: 'SET พักเที่ยงใน',
      countdownStr: formatHms(rem),
      secondsRemaining: rem,
      isOpen: true,
    };
  }
  if (!isBkkWeekend && bkk.secOfDay >= thPmOpen && bkk.secOfDay < thPmClose) {
    const rem = thPmClose - bkk.secOfDay;
    return {
      market: 'TH',
      labelThai: 'SET ปิดตลาดใน',
      countdownStr: formatHms(rem),
      secondsRemaining: rem,
      isOpen: true,
    };
  }
  if (!isBkkWeekend && bkk.secOfDay >= thAmClose && bkk.secOfDay < thPmOpen) {
    const rem = thPmOpen - bkk.secOfDay;
    return {
      market: 'TH',
      labelThai: 'SET เปิดบ่ายใน',
      countdownStr: formatHms(rem),
      secondsRemaining: rem,
      isOpen: false,
    };
  }

  // 3. Before TH open on a TH weekday (e.g. 00:00–09:59 BKK after US close)
  if (!isBkkWeekend && bkk.secOfDay < thAmOpen) {
    const rem = thAmOpen - bkk.secOfDay;
    return {
      market: 'TH',
      labelThai: 'SET เปิดเช้าใน',
      countdownStr: formatHms(rem),
      secondsRemaining: rem,
      isOpen: false,
    };
  }

  // 4. Before US open on a US weekday
  if (!isNyWeekend && ny.secOfDay < usOpen) {
    const rem = usOpen - ny.secOfDay;
    return {
      market: 'US',
      labelThai: 'ตลาดสหรัฐฯ เปิดใน',
      countdownStr: formatHms(rem),
      secondsRemaining: rem,
      isOpen: false,
    };
  }

  // 5. Weekend -> Crypto 24/7 (FX is closed on weekends); late weekday -> FX/Asia live
  if (isNyWeekend) {
    return {
      market: 'CRYPTO',
      labelThai: 'คริปโตเปิดสด 24 ชม.',
      countdownStr: '24/7',
      secondsRemaining: 0,
      isOpen: true,
    };
  }
  return {
    market: 'FX',
    labelThai: 'ตลาดเอเชีย/FX สด',
    countdownStr: '24/7',
    secondsRemaining: 0,
    isOpen: true,
  };
}
