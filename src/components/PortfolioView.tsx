import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Upload,
  PlusCircle,
  TrendingUp,
  TrendingDown,
  Wallet,
  PieChart,
  Receipt,
  Sparkles,
  Trash2,
  X,
  CheckCircle2,
  Loader2,
  Image as ImageIcon,
  ArrowUpRight,
  Coins,
  Calendar,
  BarChart3,
  ShieldCheck,
  Clock,
  Plus,
  Download,
  FileSpreadsheet,
  FolderUp,
} from 'lucide-react';
import {
  PortfolioTrade,
  SlipParseResult,
  TradeSide,
  UniverseAssetItem,
} from '../types';
import { computePortfolioSummary } from '../utils/portfolioEngine';
import { AssetLogoAvatar, PriceFlashSpan } from './SignalScannerView';
import { MiniScoreRing } from './VisualWidgets';
import { formatCurrency, formatPercent, formatShares } from '../utils/format';
import { apiFetch } from '../engine/apiFetch';
import { parseSlipOnDeviceOffline } from '../engine/onDeviceSlipOcr';

interface PortfolioHealthReport {
  generatedAt: string;
  healthScore: number;
  gradeBadge: string;
  summaryThai: string;
  metrics: {
    numPositions: number;
    totalValueTHB: number;
    maxPositionSymbol: string;
    maxPositionPct: number;
    topSector: string;
    topSectorPct: number;
    usdPct: number;
    thbPct: number;
    annualNetDividendTHB: number;
    monthlyAvgDividendTHB: number;
  };
  sectors: Array<{ sector: string; valueTHB: number; pct: number }>;
  recommendations: string[];
  positionAlerts: Array<{
    symbol: string;
    assetId: string;
    level: 'GOOD' | 'WARN' | 'RISK';
    tag: string;
    message: string;
  }>;
  dividendCalendar: Array<{ month: string; amountTHB: number }>;
  dividendContributors: Array<{ symbol: string; divYield: number; annualNetTHB: number }>;
  upcomingEvents: Array<{
    type: 'EARNINGS' | 'XD';
    symbol: string;
    assetId: string;
    name: string;
    source: 'PORTFOLIO' | 'WATCHLIST';
    ts: number;
    dateThai: string;
    daysUntil: number;
    detail: string;
  }>;
}

interface PortfolioViewProps {
  trades: PortfolioTrade[];
  liveAssetMap: Record<string, UniverseAssetItem>;
  usdThbRate: number;
  watchlist?: string[];
  geminiApiKey?: string;
  onSaveGeminiKey: (key: string) => void;
  onAddTrade: (trade: Omit<PortfolioTrade, 'id' | 'createdAt'>) => Promise<void>;
  onDeleteTrade: (id: string) => Promise<void>;
  onSelectAsset: (asset: UniverseAssetItem) => void;
}

const ALLOCATION_COLORS = [
  '#00C853',
  '#0EA5E9',
  '#8B5CF6',
  '#F59E0B',
  '#EC4899',
  '#14B8A6',
  '#64748B',
];

async function compressImageToThumbnail(file: File, maxDim = 360): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.72));
        } else {
          resolve(String(reader.result || ''));
        }
      };
      img.onerror = () => resolve('');
      img.src = String(reader.result || '');
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export const PortfolioView: React.FC<PortfolioViewProps> = ({
  trades,
  liveAssetMap,
  usdThbRate,
  watchlist = [],
  onAddTrade,
  onDeleteTrade,
  onSelectAsset,
}) => {
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [previewSlipUrl, setPreviewSlipUrl] = useState<string | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'HOLDINGS' | 'HEALTH' | 'CALENDAR' | 'LEDGER'>('HOLDINGS');
  const [healthReport, setHealthReport] = useState<PortfolioHealthReport | null>(null);
  const [loadingHealth, setLoadingHealth] = useState<boolean>(false);
  const [hoveredHoldingId, setHoveredHoldingId] = useState<string | null>(null);
  const [rankSort, setRankSort] = useState<'PNL' | 'WEIGHT'>('PNL');
  const [calTypeFilter, setCalTypeFilter] = useState<'ALL' | 'EARNINGS' | 'XD'>('ALL');
  const [calSourceFilter, setCalSourceFilter] = useState<'ALL' | 'PORTFOLIO'>('ALL');

  // Slip modal form states (100% Standalone On-Device OCR — ZERO API key!)
  const [slipDataUrl, setSlipDataUrl] = useState<string>('');
  const [slipThumb, setSlipThumb] = useState<string>('');
  const [parsingSlip, setParsingSlip] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<number>(0);
  const [ocrStatusText, setOcrStatusText] = useState<string>('AI กำลังสแกนสลิปบนเครื่อง...');
  const [parseMessage, setParseMessage] = useState<string | null>(null);

  const [symbol, setSymbol] = useState('');
  const [assetId, setAssetId] = useState('');
  const [assetName, setAssetName] = useState('');
  const [side, setSide] = useState<TradeSide>('BUY');
  const [shares, setShares] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState<'USD' | 'THB'>('USD');
  const [fee, setFee] = useState('0');
  const [fxRateInput, setFxRateInput] = useState(String(usdThbRate.toFixed(2)));
  const [tradeDate, setTradeDate] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [sourceMode, setSourceMode] = useState<'SLIP_AI' | 'MANUAL'>('MANUAL');
  const [savingTrade, setSavingTrade] = useState(false);
  const [symbolSuggestions, setSymbolSuggestions] = useState<UniverseAssetItem[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);

  const summary = useMemo(
    () => computePortfolioSummary(trades, liveAssetMap, usdThbRate),
    [trades, liveAssetMap, usdThbRate]
  );

  // Real Portfolio Exposure Radar (Asset-Class Weight + USD vs THB + Concentration Check — 100% real holdings)
  const exposureRadar = useMemo(() => {
    const total = summary.totalValueTHB;
    if (total <= 0 || summary.holdings.length === 0) return null;
    const classMap = new Map<string, number>();
    let usdTHB = 0;
    let maxHolding: { symbol: string; pct: number } = { symbol: '', pct: 0 };

    const CLASS_LABELS: Record<string, { label: string; color: string }> = {
      US_STOCK: { label: 'หุ้นสหรัฐฯ', color: '#2754A6' },
      US_ETF: { label: 'ETF โลก', color: '#3B74B8' },
      TH_STOCK: { label: 'หุ้นไทย', color: '#0F9670' },
      TH_DR: { label: 'DR ไทย', color: '#1F96A8' },
      GOLD: { label: 'ทอง & แร่', color: '#B47415' },
      CRYPTO: { label: 'คริปโต', color: '#4F6699' },
      FOREX: { label: 'ฟอเร็กซ์', color: '#2E8B78' },
    };

    for (const h of summary.holdings) {
      const live = liveAssetMap[h.assetId] || liveAssetMap[h.symbol];
      const cat = live?.category || h.category || (h.currency === 'THB' ? 'TH_STOCK' : 'US_STOCK');
      classMap.set(cat, (classMap.get(cat) || 0) + h.marketValueTHB);
      if (h.currency === 'USD') usdTHB += h.marketValueTHB;
      if (h.weightPct > maxHolding.pct) {
        maxHolding = { symbol: h.symbol, pct: h.weightPct };
      }
    }

    const classes = Array.from(classMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([key, val]) => ({
        key,
        label: CLASS_LABELS[key]?.label || key,
        color: CLASS_LABELS[key]?.color || '#64748B',
        pct: Math.round((val / total) * 100),
      }));

    const usdPct = Math.round((usdTHB / total) * 100);
    const thbPct = Math.max(0, 100 - usdPct);
    const topClass = classes[0] || null;

    const cautionNote =
      maxHolding.pct > 35
        ? `กระจุกตัวใน ${maxHolding.symbol} สูง (${maxHolding.pct.toFixed(0)}%)`
        : topClass && topClass.pct > 65
        ? `สัดส่วนกลุ่ม ${topClass.label} สูง (${topClass.pct}%)`
        : usdPct > 80 || thbPct > 80
        ? `กระจุกตัวสกุลเงิน ${usdPct > 80 ? 'USD' : 'THB'} (${Math.max(usdPct, thbPct)}%)`
        : null;

    return { classes, usdPct, thbPct, cautionNote };
  }, [summary, liveAssetMap]);

  const healthSig = useMemo(
    () =>
      `${summary.holdings.map((h) => `${h.assetId}:${Math.round(h.marketValueTHB)}`).join('|')}__${watchlist.join(',')}`,
    [summary.holdings, watchlist]
  );

  useEffect(() => {
    let cancelled = false;
    setLoadingHealth(true);
    apiFetch('/api/universe/portfolio-health', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        holdings: summary.holdings.map((h) => ({
          assetId: h.assetId,
          symbol: h.symbol,
          name: h.name,
          currency: h.currency,
          valueTHB: h.marketValueTHB,
          pnlPct: h.unrealizedPnlPct,
          price: h.livePrice,
        })),
        watchlistIds: watchlist,
        usdThbRate,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json && !json.error) setHealthReport(json);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingHealth(false);
      });
    return () => {
      cancelled = true;
    };
  }, [healthSig]); // eslint-disable-line react-hooks/exhaustive-deps

  const resetModalForm = () => {
    setSlipDataUrl('');
    setSlipThumb('');
    setParseMessage(null);
    setOcrProgress(0);
    setSymbol('');
    setAssetId('');
    setAssetName('');
    setSide('BUY');
    setShares('');
    setPrice('');
    setCurrency('USD');
    setFee('0');
    setFxRateInput(String(usdThbRate.toFixed(2)));
    setTradeDate(new Date().toISOString().slice(0, 10));
    setNote('');
    setSourceMode('MANUAL');
    setSymbolSuggestions([]);
  };

  const openModal = (triggerFilePicker = false) => {
    resetModalForm();
    setShowUploadModal(true);
    if (triggerFilePicker) {
      setTimeout(() => fileInputRef.current?.click(), 120);
    }
  };

  const openQuickBuyForHolding = (h: {
    assetId: string;
    symbol: string;
    name: string;
    currency: 'USD' | 'THB';
    livePrice: number;
  }) => {
    resetModalForm();
    setSymbol(h.symbol);
    setAssetId(h.assetId);
    setAssetName(h.name);
    setCurrency(h.currency);
    setSide('BUY');
    if (h.livePrice > 0) setPrice(String(h.livePrice));
    setShowUploadModal(true);
  };

  const runOnDeviceSlipParse = async (dataUrl: string) => {
    setParsingSlip(true);
    setParseMessage(null);
    setOcrProgress(8);
    setOcrStatusText('AI กำลังเตรียมภาพและสแกนสลิปบนเครื่อง...');

    try {
      const p: SlipParseResult = await parseSlipOnDeviceOffline(dataUrl, (pct, msg) => {
        setOcrProgress(pct);
        setOcrStatusText(msg);
      });

      if (p.symbol) setSymbol(p.symbol);
      if (p.matchedAssetId) setAssetId(p.matchedAssetId);
      if (p.matchedName) setAssetName(p.matchedName);
      setSide(p.side);
      if (p.shares > 0) setShares(String(p.shares));
      if (p.price > 0) setPrice(String(p.price));
      setCurrency(p.currency);
      setFee(String(p.fee ?? 0));
      if (p.fxRate) setFxRateInput(String(p.fxRate));
      if (p.tradeDate) setTradeDate(p.tradeDate);
      if (p.rawNote) setNote(p.rawNote);
      setSourceMode('SLIP_AI');
      setParseMessage(
        p.confidence === 'HIGH'
          ? `AI อ่านสลิปบนเครื่องสำเร็จ (${p.symbol}) • กรอกอัตโนมัติครบถ้วน`
          : p.symbol || p.shares > 0 || p.price > 0
          ? `AI อ่านสลิปบนเครื่องแล้ว กรุณาตรวจเช็กตัวเลขอีกครั้งก่อนกดบันทึก`
          : 'สแกนภาพแล้วไม่พบตัวเลขชัดเจน กรุณาพิมพ์หรือแก้ไขในช่องด้านขวาได้เลยครับ'
      );
    } catch (err: any) {
      setParseMessage(err?.message || 'ไม่สามารถสแกนสลิปได้ กรุณากรอกข้อมูลด้านขวา');
    } finally {
      setParsingSlip(false);
    }
  };

  const handleFileSelected = async (file: File) => {
    if (!file) return;
    const [fullUrl, thumbUrl] = await Promise.all([
      fileToBase64(file),
      compressImageToThumbnail(file, 360),
    ]);
    setSlipDataUrl(fullUrl);
    setSlipThumb(thumbUrl);
    await runOnDeviceSlipParse(fullUrl);
  };

  const handleSymbolSearch = async (val: string) => {
    const clean = val.toUpperCase();
    setSymbol(clean);
    setAssetId('');
    if (clean.trim().length < 1) {
      setSymbolSuggestions([]);
      return;
    }
    try {
      const res = await apiFetch(
        `/api/universe/query?q=${encodeURIComponent(clean)}&limit=6`
      );
      const json = await res.json();
      if (Array.isArray(json.items)) {
        setSymbolSuggestions(json.items);
      }
    } catch {
      // ignore
    }
  };

  const handlePickSuggestion = (item: UniverseAssetItem) => {
    setSymbol(item.symbol);
    setAssetId(item.id);
    setAssetName(item.name);
    setCurrency(item.currency);
    if (!price) setPrice(String(item.price));
    setSymbolSuggestions([]);
  };

  const handleSaveTrade = async (e: React.FormEvent) => {
    e.preventDefault();
    const symClean = symbol.trim().toUpperCase();
    const sharesNum = parseFloat(shares);
    const priceNum = parseFloat(price);
    const feeNum = Math.max(0, parseFloat(fee) || 0);
    const fxNum = parseFloat(fxRateInput) || undefined;

    if (!symClean || !sharesNum || sharesNum <= 0 || !priceNum || priceNum <= 0) {
      setParseMessage('กรุณาระบุชื่อหุ้น จำนวนหุ้น และราคาต่อหุ้นให้ครบถ้วน');
      return;
    }

    setSavingTrade(true);
    try {
      await onAddTrade({
        assetId: assetId || symClean,
        symbol: symClean,
        assetName: assetName || symClean,
        side,
        shares: sharesNum,
        price: priceNum,
        currency,
        fee: feeNum,
        fxRate: fxNum,
        tradeDate,
        note: note.trim() || undefined,
        slipThumbnail: slipThumb || undefined,
        source: sourceMode,
      });
      setShowUploadModal(false);
    } finally {
      setSavingTrade(false);
    }
  };

  const isUnrealizedUp = summary.totalUnrealizedPnlTHB >= 0;
  const isTodayUp = summary.totalTodayPnlTHB >= 0;

  // Export CSV (UTF-8 BOM for Thai Excel compatibility)
  const handleExportCsv = () => {
    const header = ['Date', 'Side', 'Symbol', 'AssetName', 'Shares', 'Price', 'Currency', 'Fee', 'FXRate', 'Note'];
    const rows = trades.map((t) => [
      t.tradeDate,
      t.side,
      t.symbol,
      `"${String(t.assetName || '').replace(/"/g, '""')}"`,
      t.shares,
      t.price,
      t.currency,
      t.fee ?? 0,
      t.fxRate ?? usdThbRate.toFixed(2),
      `"${String(t.note || '').replace(/"/g, '""')}"`,
    ]);
    const csv = '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `KairoPro-Portfolio-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupNotice('ส่งออกไฟล์ CSV (Excel) เรียบร้อยแล้ว');
    setTimeout(() => setBackupNotice(null), 3200);
  };

  // Backup full portfolio trades as JSON
  const handleBackupJson = () => {
    const payload = {
      app: 'KairoPro',
      exportedAt: new Date().toISOString(),
      trades,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `KairoPro-Backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupNotice(`สำรองข้อมูลพอร์ต (${trades.length} รายการ) เป็นไฟล์ JSON แล้ว`);
    setTimeout(() => setBackupNotice(null), 3200);
  };

  // Restore portfolio trades from JSON backup
  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.trades) ? parsed.trades : [];
      if (list.length === 0) {
        setBackupNotice('ไม่พบรายการซื้อขายในไฟล์สำรองนี้');
        setTimeout(() => setBackupNotice(null), 3200);
        return;
      }
      const existingSig = new Set(
        trades.map((t) => `${t.tradeDate}|${t.side}|${t.symbol}|${t.shares}|${t.price}`)
      );
      let imported = 0;
      for (const item of list) {
        if (!item?.symbol || !(Number(item.shares) > 0) || !(Number(item.price) > 0)) continue;
        const sig = `${item.tradeDate}|${item.side || 'BUY'}|${item.symbol}|${item.shares}|${item.price}`;
        if (existingSig.has(sig)) continue;
        await onAddTrade({
          assetId: item.assetId || String(item.symbol).toUpperCase(),
          symbol: String(item.symbol).toUpperCase(),
          assetName: item.assetName || String(item.symbol).toUpperCase(),
          side: item.side === 'SELL' ? 'SELL' : 'BUY',
          shares: Number(item.shares),
          price: Number(item.price),
          currency: item.currency === 'THB' ? 'THB' : 'USD',
          fee: Number(item.fee) || 0,
          fxRate: item.fxRate ? Number(item.fxRate) : undefined,
          tradeDate: item.tradeDate || new Date().toISOString().slice(0, 10),
          note: item.note || undefined,
          source: item.source === 'SLIP_AI' ? 'SLIP_AI' : 'MANUAL',
        });
        imported += 1;
      }
      setBackupNotice(
        imported > 0
          ? `นำเข้าข้อมูลพอร์ตเพิ่มสำเร็จ ${imported} รายการ`
          : 'รายการในไฟล์สำรองมีอยู่ในพอร์ตครบแล้ว'
      );
    } catch {
      setBackupNotice('ไม่สามารถอ่านไฟล์ JSON ได้ กรุณาตรวจสอบรูปแบบไฟล์');
    }
    setTimeout(() => setBackupNotice(null), 3600);
  };

  // Portfolio Equity Curve Data (Cumulative Cost Basis vs Live Market Value over time)
  const equityCurve = useMemo(() => {
    if (trades.length === 0 || summary.totalValueTHB <= 0) return null;
    const sorted = [...trades].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
    let runningCost = 0;
    const qtyByAsset = new Map<string, number>();
    const costByAsset = new Map<string, number>();
    const pts: Array<{ date: string; cost: number; value: number }> = [];
    for (const tr of sorted) {
      const fx = tr.currency === 'USD' ? tr.fxRate || usdThbRate : 1;
      const key = tr.assetId || tr.symbol;
      const curQty = qtyByAsset.get(key) || 0;
      const curCost = costByAsset.get(key) || 0;
      if (tr.side === 'BUY') {
        const amt = tr.shares * tr.price * fx + (tr.fee || 0) * fx;
        qtyByAsset.set(key, curQty + tr.shares);
        costByAsset.set(key, curCost + amt);
        runningCost += amt;
      } else {
        const sellQty = Math.min(curQty, tr.shares);
        const costRemoved = curQty > 0 ? curCost * (sellQty / curQty) : 0;
        qtyByAsset.set(key, Math.max(0, curQty - sellQty));
        costByAsset.set(key, Math.max(0, curCost - costRemoved));
        runningCost = Math.max(0, runningCost - costRemoved);
      }
      pts.push({ date: tr.tradeDate, cost: runningCost, value: runningCost });
    }
    const todayStr = new Date().toISOString().slice(0, 10);
    // Ensure smooth multi-point curve even with 1 trade
    if (pts.length === 1) {
      const first = pts[0];
      const midCost = first.cost;
      const midVal = first.cost + (summary.totalValueTHB - first.cost) * 0.45;
      pts.push({ date: first.date, cost: midCost, value: midVal });
    }
    pts.push({ date: todayStr, cost: summary.totalCostTHB, value: summary.totalValueTHB });

    const allVals = pts.flatMap((p) => [p.cost, p.value]);
    const minV = Math.min(...allVals) * 0.96;
    const maxV = Math.max(...allVals) * 1.03;
    const span = Math.max(1, maxV - minV);
    const W = 680;
    const H = 136;
    const padL = 8;
    const padR = 8;
    const padT = 14;
    const padB = 22;
    const usableW = W - padL - padR;
    const usableH = H - padT - padB;
    const toX = (i: number) => padL + (i / Math.max(1, pts.length - 1)) * usableW;
    const toY = (v: number) => padT + usableH - ((v - minV) / span) * usableH;

    const valCoords = pts.map((p, i) => ({ x: toX(i), y: toY(p.value), ...p }));
    const costCoords = pts.map((p, i) => ({ x: toX(i), y: toY(p.cost), ...p }));
    const valLine = valCoords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const costLine = costCoords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaPoly = `${valCoords[0].x.toFixed(1)},${H - padB} ${valLine} ${valCoords[
      valCoords.length - 1
    ].x.toFixed(1)},${H - padB}`;

    return {
      W,
      H,
      padB,
      valLine,
      costLine,
      areaPoly,
      lastPt: valCoords[valCoords.length - 1],
      startDate: pts[0].date,
      endDate: todayStr,
      minV,
      maxV,
    };
  }, [trades, summary.totalCostTHB, summary.totalValueTHB, usdThbRate]);

  const holdingColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    summary.holdings.forEach((h, i) => {
      map[h.assetId] = ALLOCATION_COLORS[i % ALLOCATION_COLORS.length];
    });
    return map;
  }, [summary.holdings]);

  const hoveredHolding = useMemo(
    () => summary.holdings.find((h) => h.assetId === hoveredHoldingId) || null,
    [summary.holdings, hoveredHoldingId]
  );

  return (
    <div className="space-y-4 pb-14">
      {/* ══════════════════════════════════════════════════════════════════
          ROW 1: UNIFIED BENTO HERO (Command Value Card + Interactive Donut)
         ══════════════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* LEFT (7 cols): Portfolio Command Card */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="lg:col-span-6 rounded-3xl kairo-surface p-5 sm:p-6 flex flex-col justify-between gap-5"
        >
          {/* Top Header Row */}
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#009939] bg-[#E8FBF0] px-3 py-1 rounded-full">
                <Wallet className="w-3.5 h-3.5" />
                <span>พอร์ตการลงทุนของฉัน • เรียลไทม์</span>
              </div>
              <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)] bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] px-2.5 py-1 rounded-full tabular-nums">
                เรทสด ฿{usdThbRate.toFixed(2)} / USD
              </span>
            </div>

            {/* Big Net Worth & P&L */}
            <div>
              <div className="flex items-baseline gap-3 flex-wrap">
                <PriceFlashSpan
                  price={summary.totalValueTHB}
                  className="kairo-private-amount text-3xl sm:text-4xl font-black text-[var(--kairo-ink)] tracking-tight tabular-nums"
                >
                  {formatCurrency(summary.totalValueTHB, 'THB', 0, 0)}
                </PriceFlashSpan>
                {summary.totalCostTHB > 0 && (
                  <span
                    className={`kairo-private-amount inline-flex items-center gap-1 text-xs sm:text-sm font-extrabold px-3 py-1 rounded-full tabular-nums ${
                      isUnrealizedUp
                        ? 'bg-[#E8FBF0] text-[#009939]'
                        : 'bg-[#FFF0F2] text-[#E11D48]'
                    }`}
                  >
                    {isUnrealizedUp ? (
                      <TrendingUp className="w-3.5 h-3.5" />
                    ) : (
                      <TrendingDown className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isUnrealizedUp ? '+' : ''}
                      {formatCurrency(summary.totalUnrealizedPnlTHB, 'THB', 0, 0)} (
                      {formatPercent(summary.totalUnrealizedPnlPct)})
                    </span>
                  </span>
                )}
              </div>
              <div className="kairo-private-amount text-xs text-[var(--kairo-ink-muted)] font-semibold mt-1 tabular-nums">
                เทียบเท่า ≈ {formatCurrency(summary.totalValueTHB / Math.max(1, usdThbRate), 'USD')} • ถือครอง {summary.holdings.length} สินทรัพย์
              </div>
            </div>

            {/* Graphic Visual Bar: Cost Basis vs Market Value */}
            {summary.totalCostTHB > 0 && (() => {
              const maxVal = Math.max(summary.totalCostTHB, summary.totalValueTHB, 1);
              const costW = Math.max(8, (summary.totalCostTHB / maxVal) * 100);
              const valW = Math.max(8, (summary.totalValueTHB / maxVal) * 100);
              return (
                <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span className="text-[var(--kairo-ink-muted)]">เปรียบเทียบต้นทุน vs มูลค่าปัจจุบัน</span>
                    <span className={`font-black tabular-nums ${isUnrealizedUp ? 'text-[#009939]' : 'text-[#E11D48]'}`}>
                      {isUnrealizedUp ? 'กำไรสุทธิ' : 'ขาดทุนสุทธิ'} {formatPercent(summary.totalUnrealizedPnlPct)}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      <span className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)] w-16 shrink-0">ต้นทุน</span>
                      <div className="flex-1 h-2.5 rounded-full bg-[#EAEFF5] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#94A3B8] transition-all duration-500"
                          style={{ width: `${costW}%` }}
                        />
                      </div>
                      <span className="text-[11px] font-extrabold text-[var(--kairo-ink)] tabular-nums w-20 text-right shrink-0">
                        {formatCurrency(summary.totalCostTHB, 'THB', 0, 0)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)] w-16 shrink-0">มูลค่าจริง</span>
                      <div className="flex-1 h-2.5 rounded-full bg-[#EAEFF5] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            isUnrealizedUp ? 'bg-[#00C853]' : 'bg-[#EB3B5A]'
                          }`}
                          style={{ width: `${valW}%` }}
                        />
                      </div>
                      <span
                        className={`text-[11px] font-black tabular-nums w-20 text-right shrink-0 ${
                          isUnrealizedUp ? 'text-[#009939]' : 'text-[#E11D48]'
                        }`}
                      >
                        {formatCurrency(summary.totalValueTHB, 'THB', 0, 0)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Primary Quick Actions */}
            <div className="flex items-center gap-2 flex-wrap">
              <motion.button
                whileHover={{ scale: 1.02, y: -1 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => openModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full kairo-ai-gradient text-white text-xs sm:text-sm font-extrabold shadow-[0_6px_18px_-4px_rgba(37,99,235,0.45)] hover:opacity-95 transition cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>อัปโหลดสลิปซื้อขาย (AI)</span>
              </motion.button>

              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => openModal(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#111111] hover:bg-[#262626] text-white text-xs sm:text-sm font-bold transition cursor-pointer"
              >
                <PlusCircle className="w-4 h-4 text-[#5DF591]" />
                <span>บันทึกซื้อ/ขายเอง</span>
              </motion.button>
            </div>
          </div>

          {/* 4 Integrated KPI Tiles Docked at Bottom */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-3 border-t border-[#F1F4F8]">
            <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3">
              <div className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">เงินลงทุนสุทธิ</div>
              <div className="text-base font-black text-[var(--kairo-ink)] mt-0.5 tabular-nums">
                {formatCurrency(summary.totalCostTHB, 'THB', 0, 0)}
              </div>
              <div className="text-[10px] text-[var(--kairo-ink-muted)] mt-0.5 tabular-nums truncate">
                ค่าธรรมเนียม {formatCurrency(summary.totalFeesTHB, 'THB', 0, 0)}
              </div>
            </div>

            <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3">
              <div className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">กำไร/ขาดทุนวันนี้</div>
              <div
                className={`text-base font-black mt-0.5 tabular-nums ${
                  isTodayUp ? 'text-[#009939]' : 'text-[#E11D48]'
                }`}
              >
                {isTodayUp ? '+' : ''}
                {formatCurrency(summary.totalTodayPnlTHB, 'THB', 0, 0)}
              </div>
              <div className="text-[10px] text-[var(--kairo-ink-muted)] mt-0.5 tabular-nums">
                {formatPercent(summary.totalTodayPnlPct)} จากเมื่อวาน
              </div>
            </div>

            <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3">
              <div className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">กำไรขายแล้ว</div>
              <div
                className={`text-base font-black mt-0.5 tabular-nums ${
                  summary.totalRealizedPnlTHB >= 0 ? 'text-[#009939]' : 'text-[#E11D48]'
                }`}
              >
                {summary.totalRealizedPnlTHB >= 0 ? '+' : ''}
                {formatCurrency(summary.totalRealizedPnlTHB, 'THB', 0, 0)}
              </div>
              <div className="text-[10px] text-[var(--kairo-ink-muted)] mt-0.5 truncate">
                Weighted Avg Cost
              </div>
            </div>

            <div className="rounded-2xl bg-[#0F9670]/10 border border-[#0F9670]/28 p-3">
              <div className="text-[10.5px] font-bold text-[#008531] flex items-center gap-1">
                <Coins className="w-3 h-3 shrink-0" />
                <span className="truncate">ปันผลคาด/ปี</span>
              </div>
              <div className="text-base font-black text-[var(--kairo-ink)] mt-0.5 tabular-nums">
                {formatCurrency(summary.estAnnualDividendTHB, 'THB', 0, 0)}
              </div>
              <div className="text-[10px] text-[#008531] mt-0.5 tabular-nums truncate">
                ≈ {formatCurrency(summary.estAnnualDividendTHB / 12, 'THB', 0, 0)}/เดือน
              </div>
            </div>
          </div>
        </motion.div>

        {/* RIGHT (5 cols): Interactive Allocation Donut + Currency Exposure Card */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, delay: 0.04 }}
          className="lg:col-span-6 rounded-3xl kairo-surface p-5 sm:p-6 flex flex-col justify-between gap-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PieChart className="w-4 h-4 text-[#00B843]" />
              <h3 className="text-xs sm:text-sm font-black text-[var(--kairo-ink)]">
                สัดส่วนพอร์ต (Allocation)
              </h3>
            </div>
            <span className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">
              {hoveredHolding ? `${hoveredHolding.symbol} • ${hoveredHolding.weightPct.toFixed(1)}%` : 'ชี้เพื่อดูรายละเอียด'}
            </span>
          </div>

          {summary.holdings.length > 0 ? (() => {
            const r = 58;
            const circ = 2 * Math.PI * r;
            let accPct = 0;
            return (
              <div className="flex flex-col sm:flex-row items-center gap-5 my-auto">
                {/* Interactive Hoverable SVG Donut */}
                <div className="relative w-[156px] h-[156px] shrink-0 flex items-center justify-center">
                  <svg width="156" height="156" viewBox="0 0 156 156" className="-rotate-90 block overflow-visible">
                    <circle
                      cx="78"
                      cy="78"
                      r={r}
                      fill="none"
                      stroke="var(--kairo-svg-track)"
                      strokeWidth="18"
                    />
                    {summary.holdings.map((h, i) => {
                      const pct = Math.max(0.8, h.weightPct);
                      const segLen = (pct / 100) * circ;
                      const dashArray = `${Math.max(1.5, segLen - 1.8)} ${circ}`;
                      const dashOffset = -((accPct / 100) * circ);
                      accPct += pct;
                      const isActive = hoveredHoldingId === h.assetId;
                      const isDimmed = hoveredHoldingId !== null && !isActive;
                      return (
                        <circle
                          key={h.assetId}
                          cx="78"
                          cy="78"
                          r={r}
                          fill="none"
                          stroke={ALLOCATION_COLORS[i % ALLOCATION_COLORS.length]}
                          strokeWidth={isActive ? 22 : 18}
                          strokeDasharray={dashArray}
                          strokeDashoffset={dashOffset}
                          opacity={isDimmed ? 0.35 : 1}
                          onMouseEnter={() => setHoveredHoldingId(h.assetId)}
                          onMouseLeave={() => setHoveredHoldingId(null)}
                          onClick={() => h.liveAsset && onSelectAsset(h.liveAsset)}
                          className="transition-all duration-200 cursor-pointer"
                        />
                      );
                    })}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
                    <AnimatePresence mode="wait" initial={false}>
                      {hoveredHolding ? (
                        <motion.div
                          key={hoveredHolding.assetId}
                          initial={{ opacity: 0, scale: 0.88 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.88 }}
                          transition={{ duration: 0.14 }}
                          className="flex flex-col items-center"
                        >
                          <span className="text-xs font-black text-[var(--kairo-ink)] truncate max-w-[90px]">
                            {hoveredHolding.symbol}
                          </span>
                          <span className="text-base font-black text-[#009939] tabular-nums leading-tight">
                            {hoveredHolding.weightPct.toFixed(1)}%
                          </span>
                          <span className="text-[10px] font-bold text-[var(--kairo-ink-muted)] tabular-nums">
                            {formatCurrency(hoveredHolding.marketValueTHB, 'THB', 0, 0)}
                          </span>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="total-count"
                          initial={{ opacity: 0, scale: 0.88 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.88 }}
                          transition={{ duration: 0.14 }}
                          className="flex flex-col items-center"
                        >
                          <span className="text-xl font-black text-[var(--kairo-ink)] tabular-nums leading-none">
                            {summary.holdings.length}
                          </span>
                          <span className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)] mt-1">สินทรัพย์</span>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>

                {/* Interactive Legend with Mini Weight Bars */}
                <div className="flex-1 w-full space-y-2 min-w-0">
                  {summary.holdings.slice(0, 5).map((h, i) => {
                    const color = ALLOCATION_COLORS[i % ALLOCATION_COLORS.length];
                    const isActive = hoveredHoldingId === h.assetId;
                    return (
                      <div
                        key={h.assetId}
                        onMouseEnter={() => setHoveredHoldingId(h.assetId)}
                        onMouseLeave={() => setHoveredHoldingId(null)}
                        onClick={() => h.liveAsset && onSelectAsset(h.liveAsset)}
                        className={`rounded-xl px-2 py-1 transition cursor-pointer ${
                          isActive ? 'bg-[var(--kairo-surface-recessed)]' : 'hover:bg-[var(--kairo-surface-recessed)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-black text-[var(--kairo-ink)] truncate">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: color }}
                            />
                            {h.symbol}
                          </span>
                          <span className="font-black text-[var(--kairo-ink)] tabular-nums shrink-0">
                            {h.weightPct.toFixed(1)}%
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full rounded-full bg-[#EAEFF5] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{ width: `${Math.max(3, h.weightPct)}%`, backgroundColor: color }}
                          />
                        </div>
                      </div>
                    );
                  })}
                  {summary.holdings.length > 5 && (
                    <div className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)] px-2">
                      +{summary.holdings.length - 5} รายการอื่น
                    </div>
                  )}
                </div>
              </div>
            );
          })() : (
            <div className="flex flex-col items-center justify-center py-6 text-center gap-2 my-auto">
              <svg width="108" height="108" viewBox="0 0 108 108" className="block opacity-60">
                <circle
                  cx="54"
                  cy="54"
                  r="40"
                  fill="none"
                  stroke="var(--kairo-svg-track)"
                  strokeWidth="14"
                  strokeDasharray="6 6"
                />
              </svg>
              <div className="text-xs font-bold text-[var(--kairo-ink-muted)]">
                เพิ่มสินทรัพย์เพื่อแสดงกราฟสัดส่วนพอร์ต
              </div>
            </div>
          )}

          {/* Docked Currency Exposure Meter */}
          <div className="pt-3 border-t border-[#F1F4F8] space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-extrabold text-[var(--kairo-ink)]">สัดส่วนสกุลเงิน (Currency)</span>
              <span className="font-black text-[var(--kairo-ink-muted)] tabular-nums">
                🇺🇸 {summary.usdExposurePct.toFixed(0)}% / 🇹🇭 {summary.thbExposurePct.toFixed(0)}%
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-[#EAEFF5]">
              <div
                className="h-full bg-[#0EA5E9] transition-all duration-500"
                style={{ width: `${summary.usdExposurePct}%` }}
              />
              <div
                className="h-full bg-[#5DF591] transition-all duration-500"
                style={{ width: `${summary.thbExposurePct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] font-bold text-[var(--kairo-ink-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#0EA5E9]" />
                USD (หุ้นสหรัฐฯ / ทอง / คริปโต)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#5DF591]" />
                THB (หุ้นไทย)
              </span>
            </div>
          </div>
        </motion.div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════
          PORTFOLIO EQUITY CURVE (Live Market Value vs Cumulative Cost Basis)
         ══════════════════════════════════════════════════════════════════ */}
      {equityCurve && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, delay: 0.05 }}
          className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 shadow-[0_2px_16px_rgba(17,17,17,0.03)] space-y-3"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#00B843]" />
              <h3 className="text-xs sm:text-sm font-black text-[var(--kairo-ink)]">
                กราฟเส้นการเติบโตของพอร์ต (Portfolio Equity Curve)
              </h3>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-bold text-[var(--kairo-ink-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    isUnrealizedUp ? 'bg-[#00C853]' : 'bg-[#EB3B5A]'
                  }`}
                />
                มูลค่าพอร์ตจริง
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 border-t-2 border-dashed border-[#94A3B8]" />
                เงินต้นสะสม
              </span>
            </div>
          </div>

          <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3 overflow-hidden">
            <svg
              viewBox={`0 0 ${equityCurve.W} ${equityCurve.H}`}
              className="w-full h-[132px] block overflow-visible"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id="kairo-equity-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={isUnrealizedUp ? '#00C853' : '#EB3B5A'}
                    stopOpacity="0.28"
                  />
                  <stop
                    offset="100%"
                    stopColor={isUnrealizedUp ? '#00C853' : '#EB3B5A'}
                    stopOpacity="0.01"
                  />
                </linearGradient>
              </defs>

              <polygon points={equityCurve.areaPoly} fill="url(#kairo-equity-grad)" />
              <polyline
                points={equityCurve.costLine}
                fill="none"
                stroke="#94A3B8"
                strokeWidth="1.8"
                strokeDasharray="5 4"
                vectorEffect="non-scaling-stroke"
              />
              <polyline
                points={equityCurve.valLine}
                fill="none"
                stroke={isUnrealizedUp ? '#00C853' : '#EB3B5A'}
                strokeWidth="2.8"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx={equityCurve.lastPt.x}
                cy={equityCurve.lastPt.y}
                r="4.5"
                fill={isUnrealizedUp ? '#00C853' : '#EB3B5A'}
                stroke="#FFFFFF"
                strokeWidth="2"
              />
            </svg>
            <div className="flex items-center justify-between text-[10.5px] font-bold text-[var(--kairo-ink-muted)] px-1 pt-1 tabular-nums">
              <span>เริ่มต้น {equityCurve.startDate}</span>
              <span className={isUnrealizedUp ? 'text-[#009939] font-black' : 'text-[#E11D48] font-black'}>
                วันนี้ {formatCurrency(summary.totalValueTHB, 'THB', 0, 0)} ({formatPercent(summary.totalUnrealizedPnlPct)})
              </span>
            </div>
          </div>
        </motion.div>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          ROW 2: GRAPHIC ANALYTICS BENTO (Diverging P&L Chart + AI Health Pulse)
         ══════════════════════════════════════════════════════════════════ */}
      {summary.holdings.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* LEFT (7 cols): Diverging P&L / Weight Visual Bar Chart */}
          <div className="lg:col-span-6 rounded-3xl kairo-surface p-5 flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#00B843]" />
                <h3 className="text-xs sm:text-sm font-black text-[var(--kairo-ink)]">
                  {rankSort === 'PNL'
                    ? 'กราฟผลตอบแทนรายสินทรัพย์ (P&L %)'
                    : 'กราฟน้ำหนักเงินลงทุนรายตัว (% พอร์ต)'}
                </h3>
              </div>
              <div className="inline-flex items-center gap-1 p-0.5 rounded-full bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)]">
                <button
                  type="button"
                  onClick={() => setRankSort('PNL')}
                  className={`px-2.5 py-1 rounded-full text-[10.5px] font-extrabold transition cursor-pointer ${
                    rankSort === 'PNL'
                      ? 'bg-[#111111] text-white'
                      : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                  }`}
                >
                  กำไร %
                </button>
                <button
                  type="button"
                  onClick={() => setRankSort('WEIGHT')}
                  className={`px-2.5 py-1 rounded-full text-[10.5px] font-extrabold transition cursor-pointer ${
                    rankSort === 'WEIGHT'
                      ? 'bg-[#111111] text-white'
                      : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                  }`}
                >
                  สัดส่วนพอร์ต
                </button>
              </div>
            </div>

            {(() => {
              const sorted = [...summary.holdings].sort((a, b) =>
                rankSort === 'PNL'
                  ? b.unrealizedPnlPct - a.unrealizedPnlPct
                  : b.weightPct - a.weightPct
              );
              const maxAbsPnl = Math.max(5, ...sorted.map((h) => Math.abs(h.unrealizedPnlPct)));
              return (
                <div className="space-y-2.5">
                  {sorted.slice(0, 6).map((h) => {
                    const isUp = h.unrealizedPnlPct >= 0;
                    const color = holdingColorMap[h.assetId] || '#00C853';
                    const halfPct = Math.max(4, Math.min(100, (Math.abs(h.unrealizedPnlPct) / maxAbsPnl) * 100));
                    return (
                      <div
                        key={h.assetId}
                        onClick={() => h.liveAsset && onSelectAsset(h.liveAsset)}
                        className={`rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] px-3 py-2.5 space-y-1.5 transition ${
                          h.liveAsset ? 'cursor-pointer hover:border-[#00C853]/40' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: color }}
                            />
                            <span className="font-black text-[var(--kairo-ink)]">{h.symbol}</span>
                            <span className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)] truncate">
                              {formatCurrency(h.marketValueTHB, 'THB', 0, 0)} ({h.weightPct.toFixed(1)}%)
                            </span>
                          </div>
                          <span
                            className={`font-black shrink-0 ${
                              isUp ? 'text-[#009939]' : 'text-[#E11D48]'
                            }`}
                          >
                            {isUp ? '+' : ''}
                            {formatCurrency(h.unrealizedPnlTHB, 'THB', 0, 0)} ({formatPercent(h.unrealizedPnlPct)})
                          </span>
                        </div>

                        {rankSort === 'PNL' ? (
                          /* Diverging Zero-Axis Graphic Bar */
                          <div className="grid grid-cols-2 items-center h-2.5 rounded-full bg-[#EAEFF5] overflow-hidden relative">
                            <div className="flex justify-end h-full pr-[1px]">
                              {!isUp && (
                                <div
                                  className="h-full rounded-l-full bg-[#EB3B5A] transition-all duration-500"
                                  style={{ width: `${halfPct}%` }}
                                />
                              )}
                            </div>
                            <div className="flex justify-start h-full pl-[1px] border-l border-[#94A3B8]/50">
                              {isUp && (
                                <div
                                  className="h-full rounded-r-full bg-[#00C853] transition-all duration-500"
                                  style={{ width: `${halfPct}%` }}
                                />
                              )}
                            </div>
                          </div>
                        ) : (
                          /* Weight Proportion Bar */
                          <div className="h-2.5 w-full rounded-full bg-[#EAEFF5] overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-500"
                              style={{ width: `${Math.max(4, h.weightPct)}%`, backgroundColor: color }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {/* Compact Win / Loss / Top Performer Summary Footer */}
            {(() => {
              const winners = summary.holdings.filter((h) => h.unrealizedPnlTHB >= 0).length;
              const losers = summary.holdings.length - winners;
              const best = [...summary.holdings].sort(
                (a, b) => b.unrealizedPnlPct - a.unrealizedPnlPct
              )[0];
              return (
                <div className="mt-auto pt-3 border-t border-[#F1F4F8] flex items-center justify-between gap-2 flex-wrap text-[11px] font-bold">
                  <div className="flex items-center gap-3 tabular-nums">
                    <span className="inline-flex items-center gap-1.5 text-[#009939]">
                      <span className="w-2 h-2 rounded-full bg-[#00C853]" />
                      กำไร {winners} ตัว
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[#E11D48]">
                      <span className="w-2 h-2 rounded-full bg-[#EB3B5A]" />
                      ขาดทุน {losers} ตัว
                    </span>
                  </div>
                  {best && (
                    <span className="text-[var(--kairo-ink-muted)] tabular-nums">
                      เด่นสุด:{' '}
                      <strong className="text-[var(--kairo-ink)]">{best.symbol}</strong>{' '}
                      <span className={best.unrealizedPnlPct >= 0 ? 'text-[#009939]' : 'text-[#E11D48]'}>
                        ({formatPercent(best.unrealizedPnlPct)})
                      </span>
                    </span>
                  )}
                </div>
              );
            })()}
          </div>

          {/* RIGHT (5 cols): AI Portfolio Health Gauge + 12M Dividend Spark-Bar Preview */}
          <div className="lg:col-span-6 rounded-3xl kairo-surface p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#00B843]" />
                <h3 className="text-xs sm:text-sm font-black text-[var(--kairo-ink)]">
                  AI สุขภาพพอร์ต & กระแสปันผล
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveSubTab('HEALTH')}
                className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#009939] hover:underline cursor-pointer"
              >
                <span>วิเคราะห์เต็ม</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {healthReport ? (
              <>
                {/* AI Score Ring + Concentration Meter */}
                <div
                  onClick={() => setActiveSubTab('HEALTH')}
                  className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-4 space-y-3 cursor-pointer hover:border-[#00C853]/50 transition"
                >
                  <div className="flex items-center gap-3.5">
                    <MiniScoreRing score={healthReport.healthScore} size={58} strokeWidth={5} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-black text-[var(--kairo-ink)] truncate">
                          {healthReport.gradeBadge}
                        </span>
                        <span className="text-[9.5px] font-black px-2 py-0.5 rounded-full bg-[var(--kairo-accent)] text-white">
                          ✦ AI
                        </span>
                      </div>
                      <div className="text-[11px] font-medium text-[var(--kairo-ink-muted)] line-clamp-2 mt-0.5 leading-snug">
                        {healthReport.summaryThai}
                      </div>
                    </div>
                  </div>

                  {/* Concentration Risk Visual Bar */}
                  <div className="space-y-1 pt-2 border-t border-[var(--kairo-border)]">
                    <div className="flex items-center justify-between text-[10.5px] font-bold">
                      <span className="text-[var(--kairo-ink-muted)]">
                        การกระจุกตัวสูงสุด ({healthReport.metrics.maxPositionSymbol || '-'})
                      </span>
                      <span
                        className={`font-black tabular-nums ${
                          healthReport.metrics.maxPositionPct > 45
                            ? 'text-[#E11D48]'
                            : healthReport.metrics.maxPositionPct > 30
                            ? 'text-[#D97706]'
                            : 'text-[#009939]'
                        }`}
                      >
                        {healthReport.metrics.maxPositionPct}%
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#EAEFF5] overflow-hidden relative">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          healthReport.metrics.maxPositionPct > 45
                            ? 'bg-[#EB3B5A]'
                            : healthReport.metrics.maxPositionPct > 30
                            ? 'bg-[#F59E0B]'
                            : 'bg-[#00C853]'
                        }`}
                        style={{ width: `${Math.min(100, healthReport.metrics.maxPositionPct)}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Mini 12-Month Dividend Spark-Bar Preview */}
                <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-extrabold text-[var(--kairo-ink)] flex items-center gap-1.5">
                      <Coins className="w-3.5 h-3.5 text-[#00B843]" />
                      คาดการณ์ปันผล 12 เดือน
                    </span>
                    <span className="font-black text-[#009939] tabular-nums">
                      ฿{healthReport.metrics.annualNetDividendTHB.toLocaleString()}/ปี
                    </span>
                  </div>
                  {(() => {
                    const maxDiv = Math.max(
                      ...healthReport.dividendCalendar.map((d) => d.amountTHB),
                      1
                    );
                    return (
                      <div className="grid grid-cols-12 gap-1 items-end h-14 pt-1">
                        {healthReport.dividendCalendar.map((m) => {
                          const hPct = m.amountTHB > 0 ? Math.max(18, Math.round((m.amountTHB / maxDiv) * 100)) : 12;
                          return (
                            <div
                              key={m.month}
                              className="flex flex-col items-center gap-1 h-full justify-end"
                              title={`${m.month}: ฿${m.amountTHB.toLocaleString()}`}
                            >
                              <div
                                className={`w-full rounded-t-md transition-all ${
                                  m.amountTHB > 0 ? 'bg-[#00C853]' : 'bg-[#EAEFF5]'
                                }`}
                                style={{ height: `${hPct}%` }}
                              />
                              <span className="text-[8.5px] font-bold text-[var(--kairo-ink-muted)] leading-none">
                                {m.month.slice(0, 2)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center py-8 text-xs text-[var(--kairo-ink-muted)] gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#00B843]" />
                <span>กำลังคำนวณสุขภาพพอร์ต...</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Real Portfolio Exposure Radar (Open Hairline Strip — Zero Paper Trading) */}
      {exposureRadar && (
        <section className="rounded-2xl border border-[var(--kairo-border)] bg-[var(--kairo-surface)] p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-7 space-y-2 min-w-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-black text-[var(--kairo-ink)] inline-flex items-center gap-1.5">
                <PieChart className="w-3.5 h-3.5 text-[var(--kairo-accent)]" />
                <span>เรดาร์สัดส่วนความเสี่ยงพอร์ตจริง (Exposure Radar)</span>
              </span>
              {exposureRadar.cautionNote && (
                <span className="text-[10.5px] font-extrabold px-2 py-0.5 rounded-full bg-[#B47415]/12 text-[#965F0E] dark:text-[#E5AF52] border border-[#B47415]/28">
                  {exposureRadar.cautionNote}
                </span>
              )}
            </div>
            <div className="h-2 w-full rounded-full overflow-hidden flex gap-0.5 bg-[var(--kairo-svg-track)]">
              {exposureRadar.classes.map((c) => (
                <div
                  key={c.key}
                  style={{ width: `${Math.max(3, c.pct)}%`, backgroundColor: c.color }}
                  title={`${c.label}: ${c.pct}%`}
                  className="h-full first:rounded-l-full last:rounded-r-full"
                />
              ))}
            </div>
            <div className="flex items-center gap-3 flex-wrap text-[10.5px] font-bold text-[var(--kairo-ink-secondary)] tabular-nums">
              {exposureRadar.classes.map((c) => (
                <span key={c.key} className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                  <span>{c.label}</span>
                  <span className="font-black text-[var(--kairo-ink)]">{c.pct}%</span>
                </span>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 lg:border-l lg:border-[var(--kairo-border)] lg:pl-4 space-y-2 min-w-0">
            <div className="flex items-center justify-between text-[11px] font-extrabold tabular-nums">
              <span className="text-[var(--kairo-ink-muted)]">สัดส่วนสกุลเงิน (FX Exposure)</span>
              <span className="text-[var(--kairo-ink)]">
                USD {exposureRadar.usdPct}% · THB {exposureRadar.thbPct}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full overflow-hidden flex bg-[var(--kairo-svg-track)]">
              {exposureRadar.usdPct > 0 && (
                <div
                  style={{ width: `${exposureRadar.usdPct}%` }}
                  className="h-full bg-[var(--kairo-accent)]"
                  title={`USD ${exposureRadar.usdPct}%`}
                />
              )}
              {exposureRadar.thbPct > 0 && (
                <div
                  style={{ width: `${exposureRadar.thbPct}%` }}
                  className="h-full bg-[#0F9670] dark:bg-[#30C596]"
                  title={`THB ${exposureRadar.thbPct}%`}
                />
              )}
            </div>
            <div className="text-[10px] font-medium text-[var(--kairo-ink-muted)]">
              คำนวณสดจากราคาตลาดจริงและอัตราแลกเปลี่ยน ฿{usdThbRate.toFixed(2)}/USD
            </div>
          </div>
        </section>
      )}

      {/* Sub-tabs: Holdings | AI Health & Dividend | Earnings/XD Calendar | Slip Ledger */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="inline-flex gap-1 bg-[var(--kairo-surface)] p-1 rounded-full border border-[var(--kairo-border)] shadow-2xs overflow-x-auto no-scrollbar max-w-full">
          {(
            [
              { id: 'HOLDINGS' as const, label: `หุ้นที่ถือ (${summary.holdings.length})`, icon: null, badge: null },
              { id: 'HEALTH' as const, label: 'AI สุขภาพพอร์ต & ปันผล', icon: <Sparkles className="w-3.5 h-3.5 text-[#00C853]" />, badge: null },
              {
                id: 'CALENDAR' as const,
                label: 'ปฏิทินงบ & XD',
                icon: <Calendar className="w-3.5 h-3.5" />,
                badge: healthReport && healthReport.upcomingEvents.length > 0 ? healthReport.upcomingEvents.length : null,
              },
              { id: 'LEDGER' as const, label: `สลิป (${trades.length})`, icon: <Receipt className="w-3.5 h-3.5" />, badge: null },
            ]
          ).map((t) => {
            const active = activeSubTab === t.id;
            return (
              <motion.button
                key={t.id}
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() => setActiveSubTab(t.id)}
                className={`relative px-3.5 py-2 rounded-full text-xs font-extrabold transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 ${
                  active ? 'text-white' : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="kairo-port-tab"
                    transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                    className="absolute inset-0 rounded-full kairo-spring-pill"
                  />
                )}
                <span className="relative z-10 flex items-center gap-1.5">
                  {t.icon}
                  <span>{t.label}</span>
                  {t.badge !== null && (
                    <span className="px-1.5 py-0.2 rounded-full bg-[var(--kairo-accent)] text-white text-[10px] font-black">
                      {t.badge}
                    </span>
                  )}
                </span>
              </motion.button>
            );
          })}
        </div>

        {/* Backup & Export Utility Pills (CSV Excel / JSON Backup / Restore) */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportJson(f);
              e.target.value = '';
            }}
          />
          {trades.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleExportCsv}
                title="ส่งออกรายการซื้อขายเป็นไฟล์ CSV เปิดใน Excel ได้"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--kairo-surface)] hover:bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[11px] font-extrabold text-[var(--kairo-ink)] transition cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#00B843]" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={handleBackupJson}
                title="สำรองข้อมูลพอร์ตเป็นไฟล์ JSON"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--kairo-surface)] hover:bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[11px] font-extrabold text-[var(--kairo-ink)] transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#0EA5E9]" />
                <span>สำรอง</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            title="นำเข้าข้อมูลพอร์ตจากไฟล์สำรอง JSON"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--kairo-surface)] hover:bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[11px] font-extrabold text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)] transition cursor-pointer"
          >
            <FolderUp className="w-3.5 h-3.5" />
            <span>นำเข้า</span>
          </button>
        </div>
      </div>

      {backupNotice && (
        <div className="rounded-2xl bg-[#0F9670]/10 border border-[#0F9670]/28 px-4 py-2.5 text-xs font-extrabold text-[#008531] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{backupNotice}</span>
        </div>
      )}

      {/* Content Area */}
      {activeSubTab === 'HEALTH' ? (
        <div className="space-y-4">
          {loadingHealth && !healthReport ? (
            <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] py-14 flex items-center justify-center gap-2 text-xs text-[var(--kairo-ink-muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[#00B843]" />
              <span>AI กำลังตรวจสุขภาพพอร์ตและความเสี่ยง...</span>
            </div>
          ) : healthReport ? (
            <>
              {/* AI Health Score & Summary */}
              <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 sm:p-6  space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-[#111111] text-[#5DF591] flex flex-col items-center justify-center shrink-0">
                      <span className="text-lg font-black leading-none tabular-nums">
                        {healthReport.healthScore}
                      </span>
                      <span className="text-[9px] font-bold opacity-80">/100</span>
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-black text-[var(--kairo-ink)]">
                          {healthReport.gradeBadge}
                        </h3>
                        <span className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-full bg-[var(--kairo-accent)] text-white">
                          ✦ AI
                        </span>
                      </div>
                      <p className="text-xs text-[#4D5053] mt-0.5 leading-relaxed">
                        {healthReport.summaryThai}
                      </p>
                    </div>
                  </div>
                </div>

                {/* 4 Clean Risk Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="rounded-2xl bg-[#F6F8FB] p-3">
                    <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">สัดส่วนสกุลเงิน</div>
                    <div className="font-black text-[var(--kairo-ink)] mt-0.5 tabular-nums">
                      USD {healthReport.metrics.usdPct}% / THB {healthReport.metrics.thbPct}%
                    </div>
                  </div>
                  <div className="rounded-2xl bg-[#F6F8FB] p-3">
                    <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">หุ้นน้ำหนักสูงสุด</div>
                    <div className="font-black text-[var(--kairo-ink)] mt-0.5 tabular-nums">
                      {healthReport.metrics.maxPositionSymbol || '-'} ({healthReport.metrics.maxPositionPct}%)
                    </div>
                  </div>
                  <div className="rounded-2xl bg-[#F6F8FB] p-3">
                    <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">กลุ่มอุตสาหกรรมหลัก</div>
                    <div className="font-black text-[var(--kairo-ink)] mt-0.5 truncate">
                      {healthReport.metrics.topSector} ({healthReport.metrics.topSectorPct}%)
                    </div>
                  </div>
                  <div className="rounded-2xl bg-[#0F9670]/10 border border-[#0F9670]/28 p-3">
                    <div className="text-[10px] font-bold text-[#008531]">คาดการณ์ปันผลสุทธิ/ปี</div>
                    <div className="font-black text-[#008531] mt-0.5 tabular-nums">
                      ฿{healthReport.metrics.annualNetDividendTHB.toLocaleString()}
                    </div>
                  </div>
                </div>

                {/* AI Recommendations */}
                {healthReport.recommendations.length > 0 && (
                  <div className="rounded-2xl bg-[#F6F8FB] p-3.5 space-y-1.5 text-xs">
                    <div className="font-extrabold text-[var(--kairo-ink)]">💡 คำแนะนำจาก AI</div>
                    {healthReport.recommendations.map((rec, i) => (
                      <div key={i} className="text-[#4D5053] leading-relaxed">
                        • {rec}
                      </div>
                    ))}
                  </div>
                )}

                {/* Position Signals */}
                {healthReport.positionAlerts.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-extrabold text-[var(--kairo-ink)]">
                      สัญญาณเทคนิคของหุ้นในพอร์ตตอนนี้
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {healthReport.positionAlerts.map((al, i) => (
                        <div
                          key={i}
                          className={`rounded-2xl border p-3 text-xs flex items-start gap-2 ${
                            al.level === 'GOOD'
                              ? 'bg-[#0F9670]/10 border-[#0F9670]/28'
                              : al.level === 'WARN'
                              ? 'bg-[#FFF9EB] border-[#FDE68A]'
                              : 'bg-[#FFF0F2] border-[#FECDD3]'
                          }`}
                        >
                          <span className="font-black text-[10px] px-2 py-0.5 rounded-full bg-[var(--kairo-surface)] text-[var(--kairo-ink)] shrink-0">
                            {al.tag}
                          </span>
                          <span className="text-[#4D5053] leading-relaxed">{al.message}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 12-Month Expected Dividend Calendar */}
              <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 sm:p-6  space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <h3 className="text-sm font-black text-[var(--kairo-ink)]">
                      💰 ปฏิทินคาดการณ์เงินปันผลรายเดือน (หลังหักภาษี ณ ที่จ่าย)
                    </h3>
                    <p className="text-[11px] text-[var(--kairo-ink-muted)]">
                      เฉลี่ยเดือนละ ฿{healthReport.metrics.monthlyAvgDividendTHB.toLocaleString()} • รวมทั้งปี ฿
                      {healthReport.metrics.annualNetDividendTHB.toLocaleString()}
                    </p>
                  </div>
                </div>

                {(() => {
                  const maxDiv = Math.max(
                    ...healthReport.dividendCalendar.map((d) => d.amountTHB),
                    1
                  );
                  return (
                    <div className="grid grid-cols-12 gap-1.5 sm:gap-2 items-end h-36 pt-4">
                      {healthReport.dividendCalendar.map((m) => {
                        const pctH = Math.max(6, Math.round((m.amountTHB / maxDiv) * 100));
                        return (
                          <div key={m.month} className="flex flex-col items-center gap-1 h-full justify-end">
                            {m.amountTHB > 0 && (
                              <span className="text-[9px] font-extrabold text-[#008531] tabular-nums">
                                ฿{m.amountTHB >= 1000 ? `${(m.amountTHB / 1000).toFixed(1)}k` : m.amountTHB}
                              </span>
                            )}
                            <div
                              className={`w-full rounded-t-xl transition-all ${
                                m.amountTHB > 0 ? 'bg-[#5DF591]' : 'bg-[#F1F4F9]'
                              }`}
                              style={{ height: `${m.amountTHB > 0 ? pctH : 8}%` }}
                            />
                            <span className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">{m.month}</span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {healthReport.dividendContributors.length > 0 && (
                  <div className="flex items-center flex-wrap gap-1.5 pt-2 border-t border-[#F1F4F8]">
                    <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">หุ้นที่จ่ายปันผล:</span>
                    {healthReport.dividendContributors.map((dc) => (
                      <span
                        key={dc.symbol}
                        className="text-[11px] font-extrabold px-2.5 py-1 rounded-full bg-[#F6F8FB] border border-[var(--kairo-border)] text-[var(--kairo-ink)] tabular-nums"
                      >
                        {dc.symbol} ({dc.divYield}%) ≈ ฿{dc.annualNetTHB.toLocaleString()}/ปี
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      ) : activeSubTab === 'CALENDAR' ? (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 sm:p-6 shadow-[0_2px_16px_rgba(17,17,17,0.03)] space-y-5"
        >
          {/* Header + Filter Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#E8FBF0] text-[#009939] flex items-center justify-center shrink-0">
                <Calendar className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-black text-[var(--kairo-ink)]">
                  ปฏิทินงบออก (Earnings) & วันขึ้น XD
                </h3>
                <p className="text-xs text-[var(--kairo-ink-muted)] mt-0.5">
                  ติดตามกำหนดการสำคัญของหุ้นในพอร์ตและรายการโปรดแบบเรียงเวลาจริง
                </p>
              </div>
            </div>

            {/* Interactive Type & Source Filters */}
            <div className="flex items-center gap-2 flex-wrap">
              <div className="inline-flex bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-0.5 rounded-full">
                {(
                  [
                    { id: 'ALL' as const, label: 'ทั้งหมด' },
                    { id: 'EARNINGS' as const, label: 'งบออก' },
                    { id: 'XD' as const, label: 'XD ปันผล' },
                  ]
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setCalTypeFilter(f.id)}
                    className={`px-3 py-1 rounded-full text-[11px] font-extrabold transition cursor-pointer ${
                      calTypeFilter === f.id
                        ? 'bg-[#111111] text-white'
                        : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  setCalSourceFilter((prev) => (prev === 'ALL' ? 'PORTFOLIO' : 'ALL'))
                }
                className={`px-3 py-1.5 rounded-full text-[11px] font-extrabold border transition cursor-pointer ${
                  calSourceFilter === 'PORTFOLIO'
                    ? 'bg-[#5DF591] border-[#5DF591] text-[var(--kairo-ink)]'
                    : 'bg-[var(--kairo-surface-recessed)] border-[var(--kairo-border)] text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                }`}
              >
                {calSourceFilter === 'PORTFOLIO' ? '✓ เฉพาะในพอร์ต' : 'เฉพาะในพอร์ต'}
              </button>
            </div>
          </div>

          {(() => {
            const allEvents = healthReport?.upcomingEvents || [];
            const filtered = allEvents.filter((ev) => {
              if (calTypeFilter !== 'ALL' && ev.type !== calTypeFilter) return false;
              if (calSourceFilter === 'PORTFOLIO' && ev.source !== 'PORTFOLIO') return false;
              return true;
            });

            if (filtered.length === 0) {
              return (
                <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-dashed border-[#CFD8E3] p-8 text-center space-y-2">
                  <div className="w-11 h-11 rounded-2xl bg-[#E8FBF0] text-[#009939] flex items-center justify-center mx-auto">
                    <Calendar className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-black text-[var(--kairo-ink)]">
                    ยังไม่พบกำหนดการในช่วงเวลานี้
                  </div>
                  <p className="text-xs text-[var(--kairo-ink-muted)] max-w-md mx-auto">
                    {allEvents.length > 0
                      ? 'ลองเปลี่ยนตัวกรองด้านบนเป็น "ทั้งหมด" เพื่อดูกำหนดการจากรายการโปรดเพิ่มเติม'
                      : 'ลองกดดาว ⭐ หุ้นที่สนใจในหน้าตลาด หรือเพิ่มหุ้นเข้าพอร์ตเพื่อให้ปฏิทินติดตามวันงบออก & XD อัตโนมัติ'}
                  </p>
                </div>
              );
            }

            const nextEv = filtered[0];
            const nextLiveObj = liveAssetMap[nextEv.assetId] || liveAssetMap[nextEv.symbol];
            const urgencyPct = Math.max(8, Math.min(100, Math.round(((60 - Math.min(60, nextEv.daysUntil)) / 60) * 100)));

            return (
              <div className="space-y-4">
                {/* Nearest Event Graphic Spotlight Banner */}
                <div
                  onClick={() => nextLiveObj && onSelectAsset(nextLiveObj)}
                  className={`rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    nextLiveObj ? 'cursor-pointer hover:border-[#00C853]/50 transition' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-12 h-12 rounded-2xl flex flex-col items-center justify-center shrink-0 font-black ${
                        nextEv.type === 'XD'
                          ? 'bg-[#0EA5E9] text-white'
                          : 'bg-[#F59E0B] text-white'
                      }`}
                    >
                      <span className="text-[9px] uppercase tracking-wider opacity-90">
                        {nextEv.type === 'XD' ? 'XD' : 'งบออก'}
                      </span>
                      <span className="text-sm leading-tight">
                        {nextEv.dateThai.split(' ')[0]}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10.5px] font-extrabold text-[#009939] flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          ใกล้ถึงที่สุด
                        </span>
                        <span className="text-sm font-black text-[var(--kairo-ink)]">
                          {nextEv.symbol}
                        </span>
                        <span className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">
                          • {nextEv.dateThai}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--kairo-ink-muted)] truncate mt-0.5">
                        {nextEv.detail}
                      </div>
                    </div>
                  </div>

                  <div className="sm:w-44 space-y-1.5 shrink-0">
                    <div className="flex items-center justify-between text-[11px] font-black tabular-nums">
                      <span className="text-[var(--kairo-ink-muted)]">นับถอยหลัง</span>
                      <span className={nextEv.daysUntil <= 7 ? 'text-[#E11D48]' : 'text-[#009939]'}>
                        {nextEv.daysUntil === 0
                          ? 'วันนี้!'
                          : nextEv.daysUntil === 1
                          ? 'พรุ่งนี้'
                          : `อีก ${nextEv.daysUntil} วัน`}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#EAEFF5] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          nextEv.daysUntil <= 7
                            ? 'bg-[#EB3B5A]'
                            : nextEv.type === 'XD'
                            ? 'bg-[#0EA5E9]'
                            : 'bg-[#F59E0B]'
                        }`}
                        style={{ width: `${urgencyPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* 2-Column Visual Calendar Tear-Off Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filtered.map((ev, idx) => {
                    const liveObj = liveAssetMap[ev.assetId] || liveAssetMap[ev.symbol];
                    const dateParts = ev.dateThai.split(' ');
                    const dayText = dateParts[0] || ev.dateThai;
                    const monthText = dateParts.slice(1).join(' ') || '';
                    const isXD = ev.type === 'XD';

                    return (
                      <motion.div
                        key={`${ev.type}-${ev.symbol}-${idx}`}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, delay: Math.min(idx * 0.03, 0.2) }}
                        whileHover={{ y: -2 }}
                        onClick={() => liveObj && onSelectAsset(liveObj)}
                        className={`rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3.5 flex items-center justify-between gap-3 ${
                          liveObj ? 'cursor-pointer hover:border-[#00C853]/50 transition' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {/* Tear-Off Calendar Page Tile */}
                          <div className="w-14 rounded-2xl overflow-hidden border border-[var(--kairo-border)] bg-[var(--kairo-surface)] text-center shrink-0 shadow-2xs">
                            <div
                              className={`py-0.5 text-[9px] font-black text-white ${
                                isXD ? 'bg-[#0EA5E9]' : 'bg-[#F59E0B]'
                              }`}
                            >
                              {isXD ? 'XD ปันผล' : 'งบออก'}
                            </div>
                            <div className="py-1.5 px-1">
                              <div className="text-base font-black text-[var(--kairo-ink)] leading-none tabular-nums">
                                {dayText}
                              </div>
                              {monthText && (
                                <div className="text-[9.5px] font-bold text-[var(--kairo-ink-muted)] mt-0.5 truncate">
                                  {monthText}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-black text-sm text-[var(--kairo-ink)]">
                                {ev.symbol}
                              </span>
                              <span
                                className={`text-[9.5px] font-extrabold px-2 py-0.5 rounded-full ${
                                  ev.source === 'PORTFOLIO'
                                    ? 'bg-[#E8FBF0] text-[#009939]'
                                    : 'bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-[var(--kairo-ink-muted)]'
                                }`}
                              >
                                {ev.source === 'PORTFOLIO' ? 'ในพอร์ต' : 'รายการโปรด'}
                              </span>
                            </div>
                            <div className="text-xs text-[var(--kairo-ink-muted)] line-clamp-1 mt-0.5">
                              {ev.detail}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span
                            className={`text-[11px] font-black px-2.5 py-1 rounded-full tabular-nums ${
                              ev.daysUntil <= 7
                                ? 'bg-[#FFE4E8] text-[#BE123C]'
                                : ev.daysUntil <= 21
                                ? 'bg-[#FEF3C7] text-[#92400E]'
                                : 'bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-[#4D5053]'
                            }`}
                          >
                            {ev.daysUntil === 0
                              ? 'วันนี้!'
                              : ev.daysUntil === 1
                              ? 'พรุ่งนี้'
                              : `อีก ${ev.daysUntil} วัน`}
                          </span>
                          {liveObj && (
                            <span className="text-[10px] font-bold text-[#009939] inline-flex items-center gap-0.5">
                              ดูกราฟ
                              <ArrowUpRight className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </motion.div>
      ) : activeSubTab === 'HOLDINGS' ? (
        summary.holdings.length === 0 ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="rounded-3xl bg-[var(--kairo-surface)] border border-dashed border-[#CFD8E3] p-10 text-center space-y-3"
          >
            <div className="w-14 h-14 rounded-full bg-[#E8FBF0] text-[#009939] flex items-center justify-center mx-auto">
              <Upload className="w-6 h-6" />
            </div>
            <h3 className="text-base font-black text-[var(--kairo-ink)]">
              ยังไม่มีสินทรัพย์ในพอร์ต — เริ่มต้นด้วยการอัปโหลดสลิปซื้อขาย
            </h3>
            <p className="text-xs text-[var(--kairo-ink-muted)] max-w-md mx-auto leading-relaxed">
              เมื่อคุณซื้อหรือขายหุ้น/สินทรัพย์แล้วนำสลิปมาอัปโหลดที่นี่ ระบบจะบันทึกเป็นฐานข้อมูล
              คำนวณต้นทุนเฉลี่ย และติดตามกำไร/ขาดทุนแบบเรียลไทม์ให้อัตโนมัติเมื่อซื้อเพิ่มในเดือนถัดไป
            </p>
            <div className="pt-2">
              <button
                onClick={() => openModal(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#5DF591] hover:bg-[#4BE880] text-[var(--kairo-ink)] text-xs font-extrabold cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>อัปโหลดสลิปแรกของคุณ</span>
              </button>
            </div>
          </motion.div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {summary.holdings.map((h, idx) => {
              const pnlUp = h.unrealizedPnlTHB >= 0;
              const dayUp = h.changePercent >= 0;
              const accentColor = holdingColorMap[h.assetId] || '#00C853';
              const costNativeTotal = h.shares * h.avgCost;
              const maxBarVal = Math.max(h.marketValueNative, costNativeTotal, 0.0001);
              const costBarW = Math.max(12, Math.round((costNativeTotal / maxBarVal) * 100));
              const liveBarW = Math.max(12, Math.round((h.marketValueNative / maxBarVal) * 100));

              return (
                <motion.div
                  key={h.assetId}
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ type: 'spring', stiffness: 320, damping: 28, delay: Math.min(idx * 0.05, 0.25) }}
                  whileHover={{ y: -3 }}
                  onClick={() => h.liveAsset && onSelectAsset(h.liveAsset)}
                  className={`rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 shadow-[0_2px_16px_rgba(17,17,17,0.03)] hover:shadow-[0_12px_28px_rgba(17,17,17,0.08)] transition-shadow space-y-4 relative overflow-hidden ${
                    h.liveAsset ? 'cursor-pointer' : ''
                  }`}
                >
                  {/* Matching Donut Color Accent Bar */}
                  <div
                    className="absolute top-0 left-0 right-0 h-1.5"
                    style={{ backgroundColor: accentColor }}
                  />

                  {/* Top Row: Asset Identity + Live Price */}
                  <div className="flex items-start justify-between gap-3 pt-1">
                    <div className="flex items-center gap-3 min-w-0">
                      {h.liveAsset ? (
                        <AssetLogoAvatar asset={h.liveAsset} />
                      ) : (
                        <div className="w-11 h-11 rounded-full bg-[#111111] text-[#5DF591] flex items-center justify-center font-black text-xs shrink-0">
                          {h.symbol.slice(0, 4)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-black text-lg text-[var(--kairo-ink)] tracking-tight leading-none">
                            {h.symbol}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10.5px] font-extrabold px-2 py-0.5 rounded-full bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink-muted)] border border-[var(--kairo-border)] tabular-nums">
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: accentColor }}
                            />
                            {h.weightPct.toFixed(1)}%
                          </span>
                        </div>
                        <div className="text-xs font-medium text-[var(--kairo-ink-muted)] truncate mt-1">
                          {h.name}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <PriceFlashSpan
                        price={h.livePrice}
                        className="text-lg font-black text-[var(--kairo-ink)] tabular-nums leading-none"
                      >
                        {formatCurrency(h.livePrice, h.currency)}
                      </PriceFlashSpan>
                      <div className="mt-1">
                        <span
                          className={`inline-flex items-center gap-0.5 text-[10.5px] font-extrabold px-2 py-0.5 rounded-full tabular-nums ${
                            dayUp
                              ? 'bg-[#E8FBF0] text-[#009939]'
                              : 'bg-[#FFF0F2] text-[#E11D48]'
                          }`}
                        >
                          วันนี้ {formatPercent(h.changePercent)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Center Graphic Highlight: Cost vs Live Value + Big P&L Readout */}
                  <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3.5 space-y-2.5">
                    <div className="flex items-baseline justify-between gap-2 flex-wrap">
                      <div>
                        <div className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">มูลค่าปัจจุบันในพอร์ต</div>
                        <div className="flex items-baseline gap-2 mt-0.5">
                          <span className="text-xl font-black text-[var(--kairo-ink)] tabular-nums">
                            {formatCurrency(h.marketValueTHB, 'THB', 0, 0)}
                          </span>
                          {h.currency === 'USD' && (
                            <span className="text-xs font-bold text-[var(--kairo-ink-muted)] tabular-nums">
                              ({formatCurrency(h.marketValueNative, 'USD')})
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">กำไร / ขาดทุน</div>
                        <div
                          className={`inline-flex items-center gap-1 text-sm font-black mt-0.5 tabular-nums ${
                            pnlUp ? 'text-[#009939]' : 'text-[#E11D48]'
                          }`}
                        >
                          {pnlUp ? (
                            <TrendingUp className="w-3.5 h-3.5" />
                          ) : (
                            <TrendingDown className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {pnlUp ? '+' : ''}
                            {formatCurrency(h.unrealizedPnlTHB, 'THB', 0, 0)} ({formatPercent(h.unrealizedPnlPct)})
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Dual Visual Bar: Avg Cost vs Current Value */}
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center gap-2 text-[10.5px] tabular-nums">
                        <span className="w-12 font-bold text-[var(--kairo-ink-muted)] shrink-0">ทุนเฉลี่ย</span>
                        <div className="flex-1 h-2 rounded-full bg-[#EAEFF5] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#94A3B8]"
                            style={{ width: `${costBarW}%` }}
                          />
                        </div>
                        <span className="font-extrabold text-[var(--kairo-ink-muted)] w-16 text-right shrink-0">
                          {formatCurrency(h.avgCost, h.currency)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[10.5px] tabular-nums">
                        <span className="w-12 font-bold text-[var(--kairo-ink-muted)] shrink-0">ราคาสด</span>
                        <div className="flex-1 h-2 rounded-full bg-[#EAEFF5] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              pnlUp ? 'bg-[#00C853]' : 'bg-[#EB3B5A]'
                            }`}
                            style={{ width: `${liveBarW}%` }}
                          />
                        </div>
                        <span
                          className={`font-black w-16 text-right shrink-0 ${
                            pnlUp ? 'text-[#009939]' : 'text-[#E11D48]'
                          }`}
                        >
                          {formatCurrency(h.livePrice, h.currency)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Clean Action Footer: Shares Held + Quick Buy More + Open Chart */}
                  <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
                    <div className="flex items-center gap-2 text-[var(--kairo-ink-muted)] font-bold tabular-nums">
                      <span>ถืออยู่</span>
                      <span className="font-black text-[var(--kairo-ink)]">
                        {formatShares(h.shares)} หุ้น
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openQuickBuyForHolding(h);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#E8FBF0] hover:bg-[#5DF591] text-[#009939] hover:text-[var(--kairo-ink)] text-[11px] font-extrabold transition cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>ซื้อเพิ่ม</span>
                      </button>
                      {h.liveAsset && (
                        <span className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-full bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[11px] font-extrabold text-[var(--kairo-ink)]">
                          <span>ดูกราฟ</span>
                          <ArrowUpRight className="w-3 h-3 text-[#00B843]" />
                        </span>
                      )}
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        )
      ) : (
        /* Slip & Transaction Ledger */
        <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-4 sm:p-5  space-y-3">
          {trades.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--kairo-ink-muted)]">
              ยังไม่มีประวัติสลิปที่บันทึกไว้
            </div>
          ) : (
            <div className="divide-y divide-[#F1F4F9]">
              {trades.map((tr) => {
                const isBuy = tr.side === 'BUY';
                const totalNative = tr.shares * tr.price + (isBuy ? tr.fee : -tr.fee);
                return (
                  <div
                    key={tr.id}
                    className="py-3 flex items-center justify-between gap-3 flex-wrap"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {tr.slipThumbnail ? (
                        <button
                          type="button"
                          onClick={() => setPreviewSlipUrl(tr.slipThumbnail || null)}
                          className="w-11 h-11 rounded-xl overflow-hidden border border-[#E2E7EE] shrink-0 cursor-pointer hover:opacity-80 transition"
                          title="คลิกเพื่อดูรูปสลิป"
                        >
                          <img
                            src={tr.slipThumbnail}
                            alt={tr.symbol}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ) : (
                        <div className="w-11 h-11 rounded-xl bg-[#F6F8FB] border border-[var(--kairo-border)] flex items-center justify-center text-[#9AA1AB] shrink-0">
                          <Receipt className="w-5 h-5" />
                        </div>
                      )}

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                              isBuy
                                ? 'bg-[#E8FBF0] text-[#009939]'
                                : 'bg-[#FFF0F2] text-[#E11D48]'
                            }`}
                          >
                            {isBuy ? 'ซื้อ (BUY)' : 'ขาย (SELL)'}
                          </span>
                          <span className="font-black text-sm text-[var(--kairo-ink)]">
                            {tr.symbol}
                          </span>
                          {tr.source === 'SLIP_AI' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#F3E8FF] text-[#7E22CE]">
                              สลิป AI
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--kairo-ink-muted)] mt-0.5">
                          {tr.tradeDate} • {formatShares(tr.shares)} หุ้น @{' '}
                          {formatCurrency(tr.price, tr.currency)}
                          {tr.fee > 0 && ` • ค่าธรรมเนียม ${formatCurrency(tr.fee, tr.currency)}`}
                        </div>
                        {tr.note && (
                          <div className="text-[10px] text-[#8C939D] truncate max-w-md">
                            {tr.note}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <div className="text-sm font-black text-[var(--kairo-ink)] tabular-nums">
                          {formatCurrency(totalNative, tr.currency)}
                        </div>
                        {tr.currency === 'USD' && (
                          <div className="text-[10px] text-[#7A8087] tabular-nums">
                            ≈ {formatCurrency(totalNative * (tr.fxRate || usdThbRate), 'THB', 0, 0)}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteTrade(tr.id)}
                        className="p-2 rounded-full hover:bg-[#FFF0F2] text-[#9AA1AB] hover:text-[#E11D48] transition cursor-pointer"
                        title="ลบรายการนี้"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Upload Slip & Add Trade Modal */}
      <AnimatePresence>
        {showUploadModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 16 }}
              transition={{ type: 'spring', stiffness: 360, damping: 28 }}
              className="w-full max-w-3xl rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] shadow-2xl overflow-hidden my-auto"
            >
              <div className="px-6 py-4 border-b border-[var(--kairo-border)] flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-full bg-[var(--kairo-accent)] text-white flex items-center justify-center">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-[var(--kairo-ink)]">
                      อัปโหลดสลิปซื้อขาย & บันทึกลงพอร์ต
                    </h3>
                    <p className="text-[11px] text-[var(--kairo-ink-muted)]">
                      ระบบจะอ่านข้อมูลจากสลิป กรอกอัตโนมัติ และคำนวณต้นทุนเฉลี่ยสะสมให้ทันที
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowUploadModal(false)}
                  className="p-2 rounded-full hover:bg-[#F6F8FB] text-[var(--kairo-ink-muted)] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 grid grid-cols-1 md:grid-cols-12 gap-5 max-h-[80vh] overflow-y-auto">
                {/* Left: Slip Dropzone & Image Preview */}
                <div className="md:col-span-5 space-y-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileSelected(f);
                    }}
                  />

                  {!slipDataUrl ? (
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const f = e.dataTransfer.files?.[0];
                        if (f) handleFileSelected(f);
                      }}
                      className="h-64 rounded-2xl border-2 border-dashed border-[#CBD5E1] hover:border-[#00C853] bg-[#F6F8FB] flex flex-col items-center justify-center text-center p-5 cursor-pointer transition space-y-2"
                    >
                      <ImageIcon className="w-9 h-9 text-[#00B843]" />
                      <div className="text-xs font-extrabold text-[var(--kairo-ink)]">
                        คลิกหรือลากรูปสลิปซื้อขายมาวางที่นี่
                      </div>
                      <div className="text-[11px] text-[var(--kairo-ink-muted)]">
                        รองรับสลิปซื้อ/ขายหุ้นสหรัฐฯ, ETF, หุ้นไทย, ทองคำ (PNG / JPG)
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="relative rounded-2xl overflow-hidden border border-[var(--kairo-border)] bg-[#F6F8FB]">
                        <img
                          src={slipDataUrl}
                          alt="Trade Slip"
                          className="w-full max-h-72 object-contain mx-auto"
                        />
                        {parsingSlip && (
                          <div className="absolute inset-0 bg-white/88 backdrop-blur-xs flex flex-col items-center justify-center gap-2.5 px-5">
                            <Loader2 className="w-6 h-6 animate-spin text-[#00B843]" />
                            <span className="text-xs font-extrabold text-[var(--kairo-ink)] text-center">
                              {ocrStatusText}
                            </span>
                            <div className="w-full max-w-[180px] h-2 rounded-full bg-[#E2E8F0] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#00C853] transition-all duration-200"
                                style={{ width: `${Math.max(8, ocrProgress)}%` }}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="w-full py-2 rounded-full bg-[#F6F8FB] hover:bg-[#EAEFF5] text-xs font-bold text-[var(--kairo-ink)] cursor-pointer"
                      >
                        เปลี่ยนรูปสลิปใหม่
                      </button>
                    </div>
                  )}

                  {parseMessage && (
                    <div className="rounded-2xl bg-[#F6F8FB] border border-[var(--kairo-border)] px-3 py-2 text-[11px] font-semibold text-[#4D5053] flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#00B843] shrink-0 mt-0.5" />
                      <span>{parseMessage}</span>
                    </div>
                  )}
                </div>

                {/* Right: Editable Trade Form */}
                <form onSubmit={handleSaveTrade} className="md:col-span-7 space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setSide('BUY')}
                      className={`py-2.5 rounded-full text-xs font-black border transition cursor-pointer ${
                        side === 'BUY'
                          ? 'bg-[#5DF591] border-[#00C853] text-[var(--kairo-ink)]'
                          : 'bg-[#F6F8FB] border-[#E2E7EE] text-[var(--kairo-ink-muted)]'
                      }`}
                    >
                      ซื้อ (BUY)
                    </button>
                    <button
                      type="button"
                      onClick={() => setSide('SELL')}
                      className={`py-2.5 rounded-full text-xs font-black border transition cursor-pointer ${
                        side === 'SELL'
                          ? 'bg-[#FFE4E8] border-[#EB3B5A] text-[#BE123C]'
                          : 'bg-[#F6F8FB] border-[#E2E7EE] text-[var(--kairo-ink-muted)]'
                      }`}
                    >
                      ขาย (SELL)
                    </button>
                  </div>

                  <div className="relative">
                    <label className="text-[11px] font-bold text-[var(--kairo-ink-muted)] block mb-1">
                      ชื่อย่อหุ้น / ETF / ทองคำ
                    </label>
                    <input
                      type="text"
                      value={symbol}
                      onChange={(e) => handleSymbolSearch(e.target.value)}
                      placeholder="เช่น NVDA, AAPL, SCHD, PTT, XAUUSD"
                      required
                      className="w-full px-3.5 py-2.5 rounded-2xl bg-[#F6F8FB] border border-[#E2E7EE] text-sm font-black text-[var(--kairo-ink)] uppercase focus:bg-[var(--kairo-surface)] focus:border-[#111111]"
                    />
                    {symbolSuggestions.length > 0 && (
                      <div className="absolute z-20 left-0 right-0 mt-1 rounded-2xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] shadow-xl divide-y divide-[#F1F4F9] max-h-44 overflow-y-auto">
                        {symbolSuggestions.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => handlePickSuggestion(s)}
                            className="w-full px-3.5 py-2 text-left hover:bg-[#F6F8FB] flex items-center justify-between text-xs cursor-pointer"
                          >
                            <div>
                              <span className="font-black text-[var(--kairo-ink)]">{s.symbol}</span>{' '}
                              <span className="text-[var(--kairo-ink-muted)]">{s.name}</span>
                            </div>
                            <span className="font-bold text-[#009939]">
                              {formatCurrency(s.price, s.currency)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[11px] font-bold text-[var(--kairo-ink-muted)] block mb-1">
                        จำนวนหุ้น (Shares)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={shares}
                        onChange={(e) => setShares(e.target.value)}
                        placeholder="เช่น 1.5432"
                        required
                        className="w-full px-3.5 py-2.5 rounded-2xl bg-[#F6F8FB] border border-[#E2E7EE] text-sm font-bold text-[var(--kairo-ink)]"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-[var(--kairo-ink-muted)] block mb-1">
                        ราคาต่อหุ้น ({currency})
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={price}
                        onChange={(e) => setPrice(e.target.value)}
                        placeholder="เช่น 145.50"
                        required
                        className="w-full px-3.5 py-2.5 rounded-2xl bg-[#F6F8FB] border border-[#E2E7EE] text-sm font-bold text-[var(--kairo-ink)]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="text-[11px] font-bold text-[var(--kairo-ink-muted)] block mb-1">
                        สกุลเงิน
                      </label>
                      <select
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value as 'USD' | 'THB')}
                        className="w-full px-3 py-2.5 rounded-2xl bg-[#F6F8FB] border border-[#E2E7EE] text-xs font-extrabold text-[var(--kairo-ink)]"
                      >
                        <option value="USD">USD ($)</option>
                        <option value="THB">THB (฿)</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-[var(--kairo-ink-muted)] block mb-1">
                        ค่าธรรมเนียม
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={fee}
                        onChange={(e) => setFee(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-2xl bg-[#F6F8FB] border border-[#E2E7EE] text-xs font-bold text-[var(--kairo-ink)]"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-[var(--kairo-ink-muted)] block mb-1 flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        <span>วันที่</span>
                      </label>
                      <input
                        type="date"
                        value={tradeDate}
                        onChange={(e) => setTradeDate(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-2xl bg-[#F6F8FB] border border-[#E2E7EE] text-xs font-bold text-[var(--kairo-ink)]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-[var(--kairo-ink-muted)] block mb-1">
                      หมายเหตุ / สรุปจากสลิป
                    </label>
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="เช่น ซื้อ DCA ประจำเดือน หรือแบ่งไม้เก็บแนวรับ"
                      className="w-full px-3.5 py-2 rounded-2xl bg-[#F6F8FB] border border-[#E2E7EE] text-xs text-[var(--kairo-ink)]"
                    />
                  </div>

                  <div className="pt-2 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowUploadModal(false)}
                      className="px-4 py-2.5 rounded-full bg-[#F6F8FB] text-xs font-bold text-[var(--kairo-ink-muted)] cursor-pointer"
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="submit"
                      disabled={savingTrade}
                      className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#5DF591] hover:bg-[#4BE880] text-[var(--kairo-ink)] text-xs sm:text-sm font-extrabold shadow-xs cursor-pointer disabled:opacity-60"
                    >
                      {savingTrade ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      <span>บันทึกลงฐานข้อมูลพอร์ต</span>
                    </button>
                  </div>
                </form>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Slip Thumbnail Lightbox */}
      <AnimatePresence>
        {previewSlipUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setPreviewSlipUrl(null)}
            className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 cursor-pointer"
          >
            <img
              src={previewSlipUrl}
              alt="Slip preview"
              className="max-h-[85vh] max-w-full rounded-2xl shadow-2xl"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
