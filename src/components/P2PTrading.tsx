import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Droplets,
  FileSpreadsheet,
  Megaphone,
  Plus,
  Scale,
  ShieldCheck,
  Smartphone,
  Star,
  TrendingUp,
  X,
} from 'lucide-react';
import { FiatCurrency, P2PAd } from '../types/trading';
import { TradingStore } from '../store/useTradingStore';
import { FIAT_REFERENCE_RATES, formatFiat } from '../utils/format';
import {
  estimateMpesaFeeKes,
  loadMpesaRecords,
  loadTrackedAdvertisers,
  saveMpesaRecords,
  saveTrackedAdvertisers,
  type MpesaTransactionRecord,
  type TrackedAdvertiser,
} from '../utils/mpesa';
import { LiveP2PScanResponse, binanceApi } from '../services/binanceClient';
import { LiveP2PIntelligencePanel } from './p2p/LiveP2PIntelligencePanel';
import { P2PAnalyticsDeck, P2PCalcPreset, P2PToolTab } from './p2p/P2PAnalyticsDeck';

interface P2PTradingProps {
  store: TradingStore;
}

const FIATS: Array<{ code: FiatCurrency; short: string }> = [
  { code: 'KES', short: 'KSh' },
  { code: 'USD', short: 'USD' },
  { code: 'NGN', short: 'NGN' },
  { code: 'EUR', short: 'EUR' },
  { code: 'UGX', short: 'UGX' },
];

const PAYMENT_RAILS = [
  'All',
  'M-Pesa',
  'Equity Bank',
  'KCB',
  'Pesalink',
  'NCBA',
  'Airtel Money',
  'Bank Transfer',
];

type MarketSort = 'price' | 'speed' | 'liquidity' | 'completion';

export const P2PTrading: React.FC<P2PTradingProps> = ({ store }) => {
  const {
    p2pAds: storeP2pAds,
    p2pOrders,
    cashUsdt,
    hideBalances,
    createP2POrder,
    publishP2PAd,
    updateMyAd,
  } = store;

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [marketView, setMarketView] = useState<'COMPARE' | 'BUY' | 'SELL'>('COMPARE');
  const [fiat, setFiat] = useState<FiatCurrency>('KES');
  const [paymentFilter, setPaymentFilter] = useState<string>('All');
  const [verifiedOnly, setVerifiedOnly] = useState<boolean>(false);
  const [amountFilter, setAmountFilter] = useState<string>('');
  const [sortBy, setSortBy] = useState<MarketSort>('price');

  // Phase 3 Live Binance P2P Scanner state
  const [liveScan, setLiveScan] = useState<LiveP2PScanResponse | null>(null);
  const [scanLoading, setScanLoading] = useState<boolean>(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [autoScanSec, setAutoScanSec] = useState<0 | 30 | 60>(30);
  const [scanMerchantOnly, setScanMerchantOnly] = useState<boolean>(false);
  const [sampleCapitalFiat, setSampleCapitalFiat] = useState<number>(50_000);
  const [makerFeePct, setMakerFeePct] = useState<number>(0);

  // Reset sensible sample turnaround capital when switching fiat
  useEffect(() => {
    setSampleCapitalFiat(
      fiat === 'KES'
        ? 50_000
        : fiat === 'NGN'
          ? 500_000
          : fiat === 'UGX'
            ? 1_500_000
            : 500
    );
  }, [fiat]);

  const runLiveScan = useCallback(
    async (fresh = false) => {
      setScanLoading(true);
      const res = await binanceApi.scanP2P({
        fiat,
        asset: 'USDT',
        rows: 15,
        merchantOnly: scanMerchantOnly,
        capital: sampleCapitalFiat,
        fresh,
      });
      if (!isMountedRef.current) return;
      setScanLoading(false);
      if (!res.ok) {
        setScanError(res.error);
        return;
      }
      setScanError(null);
      setLiveScan(res.data);
    },
    [fiat, scanMerchantOnly, sampleCapitalFiat]
  );

  useEffect(() => {
    void runLiveScan(false);
  }, [runLiveScan]);

  useEffect(() => {
    if (autoScanSec === 0) return;
    const id = window.setInterval(() => {
      void runLiveScan(true);
    }, autoScanSec * 1_000);
    return () => window.clearInterval(id);
  }, [autoScanSec, runLiveScan]);

  // Merge real live scanned Binance P2P ads with the user's own posted ads (keep other fiats intact)
  const p2pAds = useMemo<P2PAd[]>(() => {
    if (
      !liveScan ||
      liveScan.source !== 'binance-p2p-live' ||
      liveScan.fiat !== fiat ||
      (liveScan.buyAds.length === 0 && liveScan.sellAds.length === 0)
    ) {
      return storeP2pAds;
    }
    const mappedLive: P2PAd[] = [...liveScan.buyAds, ...liveScan.sellAds].map((a) => ({
      id: a.id,
      merchant: a.merchant,
      verified: a.verified,
      tradesCount: a.tradesCount,
      completionRate: a.completionRate,
      avgReleaseMin: a.avgReleaseMin,
      side: a.side,
      asset: a.asset,
      fiat: a.fiat,
      price: a.price,
      available: a.available,
      minLimit: a.minLimit,
      maxLimit: a.maxLimit,
      paymentMethods: a.paymentMethods,
      active: true,
      pricingType: a.pricingType,
      paymentWindowMin: a.paymentWindowMin,
      terms: a.remarks,
    }));
    const preserved = storeP2pAds.filter((a) => a.isMine || a.fiat !== fiat);
    return [...preserved, ...mappedLive];
  }, [liveScan, fiat, storeP2pAds]);

  const adLookup = useMemo(() => {
    const map = new Map<string, P2PAd>();
    for (const a of p2pAds) map.set(a.id, a);
    return map;
  }, [p2pAds]);

  const dynamicPaymentRails = useMemo(() => {
    const set = new Set<string>(PAYMENT_RAILS);
    for (const a of p2pAds) {
      if (a.fiat === fiat) {
        for (const m of a.paymentMethods) set.add(m);
      }
    }
    return ['All', ...Array.from(set).filter((r) => r !== 'All')];
  }, [p2pAds, fiat]);

  const [activeToolTab, setActiveToolTab] = useState<P2PToolTab>('spread');
  const [calcPreset, setCalcPreset] = useState<P2PCalcPreset | null>(null);
  const deckRef = useRef<HTMLDivElement>(null);
  const bookRef = useRef<HTMLDivElement>(null);

  // Persisted M-Pesa transaction ledger & tracked advertisers
  const [mpesaRecords, setMpesaRecords] = useState<MpesaTransactionRecord[]>(() =>
    loadMpesaRecords(p2pOrders)
  );
  const [trackedAdvertisers, setTrackedAdvertisers] = useState<TrackedAdvertiser[]>(() =>
    loadTrackedAdvertisers()
  );

  const handleChangeMpesaRecords = (next: MpesaTransactionRecord[]) => {
    setMpesaRecords(next);
    saveMpesaRecords(next);
  };

  const trackedMerchantSet = useMemo(
    () => new Set(trackedAdvertisers.map((t) => t.merchant)),
    [trackedAdvertisers]
  );

  const handleToggleTrackAdvertiser = (merchant: string) => {
    setTrackedAdvertisers((prev) => {
      const exists = prev.some((t) => t.merchant === merchant);
      let next: TrackedAdvertiser[];
      if (exists) {
        next = prev.filter((t) => t.merchant !== merchant);
      } else {
        const merchantAds = p2pAds.filter(
          (a) => a.active !== false && a.fiat === fiat && a.merchant === merchant
        );
        const mBuys = merchantAds.filter((a) => a.side === 'BUY');
        const mSells = merchantAds.filter((a) => a.side === 'SELL');
        const baselineBuy = mBuys.length > 0 ? Math.min(...mBuys.map((a) => a.price)) : null;
        const baselineSell = mSells.length > 0 ? Math.max(...mSells.map((a) => a.price)) : null;
        next = [
          {
            merchant,
            trackedAt: Date.now(),
            baselineBuy,
            baselineSell,
            fiat,
            tag: merchantAds.some((a) => a.verified) ? 'Verified' : 'Watch',
          },
          ...prev,
        ];
      }
      saveTrackedAdvertisers(next);
      return next;
    });
  };

  const handleUpdateTrackedAdvertiser = (
    merchant: string,
    patch: Partial<Pick<TrackedAdvertiser, 'tag' | 'note'>>
  ) => {
    setTrackedAdvertisers((prev) => {
      const next = prev.map((t) => (t.merchant === merchant ? { ...t, ...patch } : t));
      saveTrackedAdvertisers(next);
      return next;
    });
  };

  // Trade modal state
  const [activeAd, setActiveAd] = useState<P2PAd | null>(null);
  const [tradeInputMode, setTradeInputMode] = useState<'FIAT' | 'USDT'>('FIAT');
  const [tradeFiatAmt, setTradeFiatAmt] = useState<string>('50000');
  const [tradePayment, setTradePayment] = useState<string>('M-Pesa');
  const [tradeRef, setTradeRef] = useState<string>('');

  // Create / Edit Ad modal state
  const [adModalOpen, setAdModalOpen] = useState<boolean>(false);
  const [editingAdId, setEditingAdId] = useState<string | null>(null);
  const [adSide, setAdSide] = useState<'BUY' | 'SELL'>('SELL');
  const [adFiat, setAdFiat] = useState<FiatCurrency>('KES');
  const [adPricingType, setAdPricingType] = useState<'FIXED' | 'FLOATING'>('FIXED');
  const [adPrice, setAdPrice] = useState<string>('130.10');
  const [adAvail, setAdAvail] = useState<string>('5000');
  const [adMin, setAdMin] = useState<string>('5000');
  const [adMax, setAdMax] = useState<string>('500000');
  const [adWindow, setAdWindow] = useState<number>(15);
  const [adPayments, setAdPayments] = useState<string[]>(['M-Pesa', 'Equity Bank']);
  const [adTerms, setAdTerms] = useState<string>('');

  const liveFxRate = liveScan && liveScan.fiat === fiat && liveScan.fxRate > 0 ? liveScan.fxRate : undefined;
  const refRate = liveFxRate ?? FIAT_REFERENCE_RATES[fiat].rate;
  const safeRefRate = refRate > 0 ? refRate : 1;
  const priceDec = fiat === 'USD' || fiat === 'EUR' ? 3 : 2;
  const displayFiatLabel = fiat === 'KES' ? 'KSh' : fiat;
  const activeSide: 'BUY' | 'SELL' = marketView === 'SELL' ? 'SELL' : 'BUY';

  // Spread & liquidity calculations for active fiat
  const spreadStats = useMemo(() => {
    const buys = p2pAds
      .filter((a) => a.fiat === fiat && a.side === 'BUY' && a.active !== false)
      .sort((a, b) => a.price - b.price);
    const sells = p2pAds
      .filter((a) => a.fiat === fiat && a.side === 'SELL' && a.active !== false)
      .sort((a, b) => b.price - a.price);
    const bestBuy = buys.length ? buys[0].price : safeRefRate;
    const bestSell = sells.length ? sells[0].price : safeRefRate;
    const midRate = (bestBuy + bestSell) / 2;
    const grossSpread = bestSell - bestBuy;
    const spreadPct = bestBuy > 0 ? (grossSpread / bestBuy) * 100 : 0;
    const buyLiquidityUsdt = buys.reduce((sum, a) => sum + a.available, 0);
    const sellLiquidityUsdt = sells.reduce((sum, a) => sum + a.available, 0);
    const totalLiquidityUsdt = buyLiquidityUsdt + sellLiquidityUsdt;
    const maxAdAvail = Math.max(1, ...[...buys, ...sells].map((a) => a.available));

    const tb = buys.slice(0, 3);
    const ts = sells.slice(0, 3);
    const top3BuyVol = tb.reduce((s, a) => s + a.available, 0);
    const top3SellVol = ts.reduce((s, a) => s + a.available, 0);
    const top3WeightedBuy =
      tb.length > 0 && top3BuyVol > 0
        ? tb.reduce((s, a) => s + a.price * a.available, 0) / top3BuyVol
        : bestBuy;
    const top3WeightedSell =
      ts.length > 0 && top3SellVol > 0
        ? ts.reduce((s, a) => s + a.price * a.available, 0) / top3SellVol
        : bestSell;
    const top3Spread = top3WeightedSell - top3WeightedBuy;
    const top3SpreadPct = top3WeightedBuy > 0 ? (top3Spread / top3WeightedBuy) * 100 : 0;

    return {
      bestBuy,
      bestSell,
      midRate,
      grossSpread,
      spreadPct,
      buyLiquidityUsdt,
      sellLiquidityUsdt,
      totalLiquidityUsdt,
      adCount: buys.length + sells.length,
      buyCount: buys.length,
      sellCount: sells.length,
      maxAdAvail,
      top3WeightedBuy,
      top3WeightedSell,
      top3Spread,
      top3SpreadPct,
    };
  }, [p2pAds, fiat, safeRefRate]);

  const sortAdList = (list: P2PAd[], dir: 'BUY' | 'SELL') =>
    [...list].sort((a, b) => {
      switch (sortBy) {
        case 'speed':
          return a.avgReleaseMin - b.avgReleaseMin;
        case 'liquidity':
          return b.available - a.available;
        case 'completion':
          return b.completionRate - a.completionRate;
        case 'price':
        default:
          return dir === 'BUY' ? a.price - b.price : b.price - a.price;
      }
    });

  const { filteredBuyAds, filteredSellAds } = useMemo(() => {
    const amt = parseFloat(amountFilter) || 0;
    const matches = (a: P2PAd) => {
      if (a.active === false) return false;
      if (a.fiat !== fiat) return false;
      if (verifiedOnly && !a.verified) return false;
      if (paymentFilter !== 'All' && !a.paymentMethods.includes(paymentFilter)) return false;
      if (amt > 0 && (amt < a.minLimit || amt > a.maxLimit)) return false;
      return true;
    };
    const buys = sortAdList(
      p2pAds.filter((a) => a.side === 'BUY' && matches(a)),
      'BUY'
    );
    const sells = sortAdList(
      p2pAds.filter((a) => a.side === 'SELL' && matches(a)),
      'SELL'
    );
    return { filteredBuyAds: buys, filteredSellAds: sells };
  }, [p2pAds, fiat, verifiedOnly, paymentFilter, amountFilter, sortBy]);

  const filteredAds = activeSide === 'BUY' ? filteredBuyAds : filteredSellAds;

  const comparisonRows = useMemo(() => {
    const count = Math.min(8, Math.max(filteredBuyAds.length, filteredSellAds.length));
    return Array.from({ length: count }, (_, idx) => ({
      idx,
      buyAd: filteredBuyAds[idx] ?? null,
      sellAd: filteredSellAds[idx] ?? null,
    }));
  }, [filteredBuyAds, filteredSellAds]);

  const mpesaSummary = useMemo(() => {
    const inflow = mpesaRecords
      .filter((r) => r.direction === 'INFLOW')
      .reduce((s, r) => s + r.amountKes, 0);
    const outflow = mpesaRecords
      .filter((r) => r.direction === 'OUTFLOW')
      .reduce((s, r) => s + r.amountKes, 0);
    const fees = mpesaRecords.reduce((s, r) => s + r.feeKes, 0);
    return {
      count: mpesaRecords.length,
      netKes: inflow - outflow - fees,
    };
  }, [mpesaRecords]);

  const myAdsCount = useMemo(() => p2pAds.filter((a) => a.isMine).length, [p2pAds]);
  const myOnlineCount = useMemo(() => p2pAds.filter((a) => a.isMine && a.active !== false).length, [p2pAds]);
  const openOrdersCount = useMemo(
    () =>
      p2pOrders.filter(
        (o) => o.status === 'PENDING_PAYMENT' || o.status === 'ESCROW_RELEASE' || o.status === 'DISPUTED'
      ).length,
    [p2pOrders]
  );
  const disputedCount = useMemo(
    () => p2pOrders.filter((o) => o.status === 'DISPUTED').length,
    [p2pOrders]
  );
  const settledSpreadUsdt = useMemo(
    () =>
      p2pOrders
        .filter((o) => o.status === 'COMPLETED')
        .reduce((s, o) => s + o.spreadProfitUsdt, 0),
    [p2pOrders]
  );

  const jumpToDeckTab = (tab: P2PToolTab) => {
    setActiveToolTab(tab);
    window.setTimeout(() => {
      deckRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const handleLoadCalcPair = (buyPrice: number, sellPrice: number, amountUsdt?: number) => {
    setCalcPreset({
      buyPrice,
      sellPrice,
      amountUsdt,
      nonce: Date.now() + Math.random(),
    });
    jumpToDeckTab('spread');
  };

  const openTradeDialog = (ad: P2PAd) => {
    setActiveAd(ad);
    setTradeInputMode('FIAT');
    const defaultAmt = Math.min(
      ad.maxLimit,
      Math.max(ad.minLimit, ad.fiat === 'KES' ? 65000 : ad.minLimit * 2)
    );
    setTradeFiatAmt(String(defaultAmt));
    setTradePayment(ad.paymentMethods[0] ?? 'Bank Transfer');
    setTradeRef('');
  };

  const openNewAdModal = (preset?: { side: 'BUY' | 'SELL'; fiat: FiatCurrency; price: number }) => {
    const targetFiat = preset?.fiat ?? fiat;
    const targetSide = preset?.side ?? 'SELL';
    const dec = targetFiat === 'USD' || targetFiat === 'EUR' ? 3 : 2;
    const defaultPrice =
      preset?.price ??
      FIAT_REFERENCE_RATES[targetFiat].rate * (targetSide === 'SELL' ? 1.005 : 0.998);

    setEditingAdId(null);
    setAdSide(targetSide);
    setAdFiat(targetFiat);
    setAdPricingType('FIXED');
    setAdPrice(defaultPrice.toFixed(dec));
    setAdAvail('5000');
    setAdMin(targetFiat === 'KES' ? '5000' : String(Math.round(50 * FIAT_REFERENCE_RATES[targetFiat].rate)));
    setAdMax(targetFiat === 'KES' ? '500000' : String(Math.round(5000 * FIAT_REFERENCE_RATES[targetFiat].rate)));
    setAdWindow(15);
    setAdPayments(targetFiat === 'KES' ? ['M-Pesa', 'Equity Bank'] : ['Bank Transfer']);
    setAdTerms('Send from verified account matching Binance KYC name. No third-party payments.');
    setAdModalOpen(true);
  };

  const openEditAdModal = (ad: P2PAd) => {
    const dec = ad.fiat === 'USD' || ad.fiat === 'EUR' ? 3 : 2;
    setEditingAdId(ad.id);
    setAdSide(ad.side);
    setAdFiat(ad.fiat);
    setAdPricingType(ad.pricingType ?? 'FIXED');
    setAdPrice(ad.price.toFixed(dec));
    setAdAvail(String(ad.available));
    setAdMin(String(ad.minLimit));
    setAdMax(String(ad.maxLimit));
    setAdWindow(ad.paymentWindowMin ?? 15);
    setAdPayments(ad.paymentMethods);
    setAdTerms(ad.terms ?? '');
    setAdModalOpen(true);
  };

  const handleSaveAd = (e: React.FormEvent) => {
    e.preventDefault();
    if (adPayments.length === 0) return;
    const price = parseFloat(adPrice) || FIAT_REFERENCE_RATES[adFiat].rate;
    const available = Math.max(10, parseFloat(adAvail) || 1000);
    const minLimit = Math.max(1, parseFloat(adMin) || 1000);
    const maxLimit = Math.max(minLimit, parseFloat(adMax) || minLimit * 10);

    if (editingAdId) {
      updateMyAd(editingAdId, {
        price,
        available,
        minLimit,
        maxLimit,
        paymentMethods: adPayments,
        pricingType: adPricingType,
        paymentWindowMin: adWindow,
        terms: adTerms.trim() || undefined,
      });
    } else {
      publishP2PAd({
        side: adSide,
        asset: 'USDT',
        fiat: adFiat,
        price,
        available,
        minLimit,
        maxLimit,
        paymentMethods: adPayments,
        pricingType: adPricingType,
        paymentWindowMin: adWindow,
        terms: adTerms.trim() || undefined,
      });
    }
    setAdModalOpen(false);
    jumpToDeckTab('ads');
  };

  const toggleAdPayment = (method: string) => {
    setAdPayments((prev) =>
      prev.includes(method) ? prev.filter((m) => m !== method) : [...prev, method]
    );
  };

  const applyCompetitivePrice = () => {
    const dec = adFiat === 'USD' || adFiat === 'EUR' ? 3 : 2;
    const step = adFiat === 'KES' ? 0.02 : adFiat === 'USD' || adFiat === 'EUR' ? 0.001 : 1;
    const peers = p2pAds.filter(
      (a) => a.active !== false && a.fiat === adFiat && a.side === adSide && a.id !== editingAdId
    );
    if (peers.length === 0) {
      setAdPrice(FIAT_REFERENCE_RATES[adFiat].rate.toFixed(dec));
      return;
    }
    const target =
      adSide === 'BUY'
        ? Math.min(...peers.map((p) => p.price)) - step
        : Math.max(...peers.map((p) => p.price)) + step;
    setAdPrice(Math.max(0.001, target).toFixed(dec));
  };

  const tradeFiatNumeric = useMemo(() => {
    const v = parseFloat(tradeFiatAmt) || 0;
    if (!activeAd) return 0;
    return tradeInputMode === 'FIAT' ? v : v * activeAd.price;
  }, [tradeFiatAmt, tradeInputMode, activeAd]);

  const tradeCryptoNumeric = activeAd && activeAd.price > 0 ? tradeFiatNumeric / activeAd.price : 0;

  const handleConfirmTrade = (mode: 'PENDING' | 'ESCROW' | 'INSTANT') => {
    if (!activeAd) return;
    const ok = createP2POrder(activeAd, Number(tradeFiatNumeric.toFixed(2)), tradePayment, mode, tradeRef);
    if (ok) {
      setActiveAd(null);
      if (mode !== 'INSTANT') jumpToDeckTab('maintenance');
    }
  };

  return (
    <div className="space-y-4">
      {/* Emerald P2P Command Center Banner */}
      <div className="rounded-xl border border-[#143D2B] bg-[#071A12] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 sm:px-5 py-4 border-b border-white/[0.07]">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-sm border border-[#0ECB81]/40 bg-[#0ECB81]/12 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#0ECB81]">
                Phase 03 · P2P Intelligence
              </span>
              <h2 className="font-display text-lg font-bold text-[#F8FAFC]">
                P2P Management System · {displayFiatLabel} / USDT
              </h2>
              <span className="text-xs text-[#4B5563]" aria-hidden="true">·</span>
              <span className="text-xs font-mono tabular-nums text-[#9DA7B5]">
                {liveScan?.fxSource === 'open-er-api' ? 'Live FX' : 'Ref FX'} 1 USDT = {formatFiat(safeRefRate, fiat)}
              </span>
              <span className="text-xs text-[#4B5563]" aria-hidden="true">·</span>
              <span
                className={`text-[11px] font-mono ${
                  liveScan?.source === 'binance-p2p-live' ? 'text-[#0ECB81]' : 'text-[#F0B90B]'
                }`}
              >
                {liveScan?.source === 'binance-p2p-live'
                  ? 'Live Binance P2P quotes · Paper order desk'
                  : 'Demo desk · Connecting scanner'}
              </span>
            </div>
            <p className="text-xs text-[#9DA7B5]">
              Live KSh/USDT scanner, cross-rail price comparison, spread &amp; estimated net profit calculator, P2P order management, and unified transaction ledger
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Quick Fiat Switcher */}
            <div className="inline-flex p-0.5 rounded-lg bg-[#06070A]/80 border border-white/[0.08]">
              {FIATS.map((f) => (
                <button
                  key={f.code}
                  type="button"
                  onClick={() => {
                    setFiat(f.code);
                    setPaymentFilter('All');
                    setAmountFilter('');
                  }}
                  className={`px-2.5 py-1 text-[11px] font-mono font-medium rounded-md transition-colors cursor-pointer ${
                    fiat === f.code
                      ? 'bg-[#143D2B] text-[#D1FAE5]'
                      : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {f.short}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => openNewAdModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
              Post P2P Ad
            </button>
          </div>
        </div>

        {/* 6-KPI Live Market Monitoring Strip */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 divide-x divide-white/[0.07] font-mono tabular-nums">
          <div className="px-4 py-3">
            <div className="text-[11px] font-sans text-[#848E9C]">Best Buy Quote</div>
            <div className="mt-1 text-sm sm:text-base font-semibold text-[#0ECB81]">
              {formatFiat(spreadStats.bestBuy, fiat)}
            </div>
            <div className="text-[10px] text-[#6E7785]">
              {(((spreadStats.bestBuy - safeRefRate) / safeRefRate) * 100).toFixed(2)}% vs FX
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11px] font-sans text-[#848E9C]">Best Sell Quote</div>
            <div className="mt-1 text-sm sm:text-base font-semibold text-[#F8FAFC]">
              {formatFiat(spreadStats.bestSell, fiat)}
            </div>
            <div className="text-[10px] text-[#6E7785]">
              {spreadStats.bestSell >= safeRefRate ? '+' : ''}
              {(((spreadStats.bestSell - safeRefRate) / safeRefRate) * 100).toFixed(2)}% vs FX
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11px] font-sans text-[#848E9C]">Mid-Market Rate</div>
            <div className="mt-1 text-sm sm:text-base font-semibold text-[#EAECEF]">
              {formatFiat(spreadStats.midRate, fiat)}
            </div>
            <div className="text-[10px] text-[#6E7785]">
              {spreadStats.buyCount}B / {spreadStats.sellCount}S quotes
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11px] font-sans text-[#848E9C]">Gross Spread</div>
            <div className="mt-1 text-sm sm:text-base font-semibold text-[#F0B90B]">
              {spreadStats.spreadPct.toFixed(2)}%
            </div>
            <div className="text-[10px] text-[#6E7785]">
              {spreadStats.grossSpread.toFixed(priceDec)} {displayFiatLabel} · {Math.round(spreadStats.spreadPct * 100)} bps
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11px] font-sans text-[#848E9C]">
              Active Liquidity ({spreadStats.adCount})
            </div>
            <div className="mt-1 text-sm sm:text-base font-semibold text-[#EAECEF]">
              {(spreadStats.totalLiquidityUsdt / 1000).toFixed(1)}K USDT
            </div>
            <div className="text-[10px] text-[#6E7785] truncate">
              {formatFiat(spreadStats.totalLiquidityUsdt * safeRefRate, fiat)}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11px] font-sans text-[#848E9C]">M-Pesa Net / Watch</div>
            <div
              className={`mt-1 text-sm sm:text-base font-semibold truncate ${
                mpesaSummary.netKes >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
              }`}
            >
              {hideBalances
                ? '••••••'
                : `${mpesaSummary.netKes >= 0 ? '+' : ''}KSh ${Math.round(mpesaSummary.netKes).toLocaleString()}`}
            </div>
            <div className="text-[10px] text-[#6E7785]">
              {mpesaSummary.count} slips · {trackedAdvertisers.length} tracked
            </div>
          </div>
        </div>
      </div>

      {/* 6-Pillar P2P Command Center Jump Bar */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        {[
          {
            id: 'spread' as const,
            title: 'Spread & Net Profit',
            subtitle: `${spreadStats.spreadPct.toFixed(2)}% · Fee calc`,
            icon: <TrendingUp className="w-4 h-4 text-[#0ECB81]" />,
          },
          {
            id: 'liquidity' as const,
            title: 'Liquidity & Ads',
            subtitle: `${(spreadStats.totalLiquidityUsdt / 1000).toFixed(1)}K USDT · Depth`,
            icon: <Droplets className="w-4 h-4 text-[#38BDF8]" />,
          },
          {
            id: 'maintenance' as const,
            title: 'Order Management',
            subtitle: `${openOrdersCount} open${disputedCount > 0 ? ` · ${disputedCount} disp` : ` · ${trackedAdvertisers.length} watch`}`,
            icon: <ShieldCheck className="w-4 h-4 text-[#F0B90B]" />,
          },
          {
            id: 'mpesa' as const,
            title: 'Transaction Ledger',
            subtitle: `${p2pOrders.length + mpesaSummary.count} rows · SMS sync`,
            icon: <Smartphone className="w-4 h-4 text-[#0ECB81]" />,
          },
          {
            id: 'reports' as const,
            title: 'Reports & Export',
            subtitle: `${settledSpreadUsdt >= 0 ? '+' : ''}$${settledSpreadUsdt.toFixed(0)} spread PnL`,
            icon: <FileSpreadsheet className="w-4 h-4 text-[#38BDF8]" />,
          },
          {
            id: 'ads' as const,
            title: 'My Ads Manager',
            subtitle: `${myOnlineCount}/${myAdsCount} online`,
            icon: <Megaphone className="w-4 h-4 text-[#9DA7B5]" />,
          },
        ].map((item) => {
          const active = activeToolTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => jumpToDeckTab(item.id)}
              className={`rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer flex items-center gap-2.5 ${
                active
                  ? 'border-[#0ECB81]/50 bg-[#071A12]/90'
                  : 'border-white/[0.07] bg-[#0B0E13] hover:border-white/[0.15]'
              }`}
            >
              <div className="shrink-0">{item.icon}</div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#F8FAFC] truncate">{item.title}</div>
                <div className="text-[10px] font-mono tabular-nums text-[#848E9C] truncate">
                  {item.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Phase 3 Live KSh/USDT Scanner, Rail Price Comparison & Est. Net Profit Panel */}
      <LiveP2PIntelligencePanel
        fiat={fiat}
        scan={liveScan}
        loading={scanLoading}
        error={scanError}
        autoScanSec={autoScanSec}
        onAutoScanSecChange={setAutoScanSec}
        merchantOnly={scanMerchantOnly}
        onMerchantOnlyChange={setScanMerchantOnly}
        sampleCapitalFiat={sampleCapitalFiat}
        onSampleCapitalChange={setSampleCapitalFiat}
        makerFeePct={makerFeePct}
        onMakerFeePctChange={setMakerFeePct}
        onScanNow={() => void runLiveScan(true)}
        onLoadCalcPair={handleLoadCalcPair}
        onFilterRail={(rail) => {
          setPaymentFilter(rail);
          window.setTimeout(() => {
            bookRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 30);
        }}
        onOpenOrderForAd={openTradeDialog}
        adLookup={adLookup}
      />

      {/* Live KSh / USDT Order Marketplace & Side-by-Side Comparison */}
      <div ref={bookRef} className="scroll-mt-20 rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 px-4 sm:px-5 py-3.5 border-b border-white/[0.07]">
          {/* Compare / Buy / Sell switch */}
          <div className="flex items-center p-0.5 rounded-lg bg-[#06070A] border border-white/[0.07]">
            <button
              type="button"
              onClick={() => setMarketView('COMPARE')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                marketView === 'COMPARE'
                  ? 'bg-[#143D2B] text-[#D1FAE5]'
                  : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              <Scale className="w-3.5 h-3.5" />
              Compare
            </button>
            <button
              type="button"
              onClick={() => setMarketView('BUY')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                marketView === 'BUY' ? 'bg-[#0ECB81] text-[#06070A]' : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              Buy USDT
            </button>
            <button
              type="button"
              onClick={() => setMarketView('SELL')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                marketView === 'SELL' ? 'bg-[#F6465D] text-white' : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              Sell USDT
            </button>
          </div>

          {/* Amount filter + quick KSh presets */}
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              value={amountFilter}
              onChange={(e) => setAmountFilter(e.target.value)}
              placeholder={`Amount (${displayFiatLabel})`}
              className="w-36 rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-1.5 text-xs font-mono tabular-nums text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#0ECB81] focus:outline-none"
            />
            {fiat === 'KES' && (
              <div className="hidden md:inline-flex items-center gap-1">
                {[10000, 50000, 100000, 500000].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setAmountFilter(amountFilter === String(v) ? '' : String(v))}
                    className={`px-2 py-1 text-[10px] font-mono rounded cursor-pointer transition-colors ${
                      amountFilter === String(v)
                        ? 'bg-[#143D2B] text-[#D1FAE5]'
                        : 'bg-white/[0.04] hover:bg-white/[0.08] text-[#9DA7B5]'
                    }`}
                  >
                    {v / 1000}K
                  </button>
                ))}
              </div>
            )}
          </div>

          <select
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value)}
            aria-label="Payment method filter"
            className="rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-1.5 text-xs text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none cursor-pointer"
          >
            {dynamicPaymentRails.map((pm) => (
              <option key={pm} value={pm} className="bg-[#0B0E13]">
                {pm === 'All' ? 'All Payment Rails' : pm}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as MarketSort)}
            aria-label="Sort merchant ads"
            className="rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-1.5 text-xs text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none cursor-pointer"
          >
            <option value="price" className="bg-[#0B0E13]">Sort: Best Price</option>
            <option value="speed" className="bg-[#0B0E13]">Sort: Fastest Release</option>
            <option value="liquidity" className="bg-[#0B0E13]">Sort: Deepest Liquidity</option>
            <option value="completion" className="bg-[#0B0E13]">Sort: Completion %</option>
          </select>

          <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer ml-auto">
            <input
              type="checkbox"
              checked={verifiedOnly}
              onChange={(e) => setVerifiedOnly(e.target.checked)}
              className="accent-[#0ECB81] w-3.5 h-3.5"
            />
            Verified only
          </label>
        </div>

        {/* Side-by-Side Buy vs Sell Comparison Board OR Single-Side Ads Table */}
        {marketView === 'COMPARE' ? (
          comparisonRows.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm text-[#848E9C]">
                No active {displayFiatLabel}/USDT quotes match your current filters.
              </p>
              <button
                type="button"
                onClick={() => {
                  setPaymentFilter('All');
                  setAmountFilter('');
                  setVerifiedOnly(false);
                }}
                className="text-xs font-medium text-[#0ECB81] hover:underline cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div>
              {/* Comparison Summary Strip */}
              {(() => {
                const estFee1K =
                  fiat === 'KES'
                    ? estimateMpesaFeeKes(1000 * spreadStats.top3WeightedBuy, 'Send Money', 'OUTFLOW')
                    : 0;
                const estNet1K = spreadStats.top3Spread * 1000 - estFee1K;
                return (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 px-4 sm:px-5 py-2.5 bg-[#080B0F] border-b border-white/[0.06] text-[11px] font-mono tabular-nums">
                    <div>
                      <span className="font-sans text-[#6E7785] block text-[10px]">Top-3 Weighted Buy</span>
                      <span className="text-[#0ECB81] font-semibold">
                        {formatFiat(spreadStats.top3WeightedBuy, fiat)}
                      </span>
                    </div>
                    <div>
                      <span className="font-sans text-[#6E7785] block text-[10px]">Top-3 Weighted Sell</span>
                      <span className="text-[#F8FAFC] font-semibold">
                        {formatFiat(spreadStats.top3WeightedSell, fiat)}
                      </span>
                    </div>
                    <div>
                      <span className="font-sans text-[#6E7785] block text-[10px]">Weighted Spread</span>
                      <span className="text-[#F0B90B] font-semibold">
                        {spreadStats.top3SpreadPct.toFixed(2)}% ({spreadStats.top3Spread.toFixed(priceDec)} {displayFiatLabel})
                      </span>
                    </div>
                    <div>
                      <span className="font-sans text-[#6E7785] block text-[10px]">
                        Est. Net / 1,000 USDT{fiat === 'KES' ? ' (after M-Pesa fee)' : ''}
                      </span>
                      <span className={estNet1K >= 0 ? 'text-[#0ECB81] font-semibold' : 'text-[#F6465D] font-semibold'}>
                        {estNet1K >= 0 ? '+' : ''}
                        {formatFiat(estNet1K, fiat)}
                        {fiat === 'KES' ? (
                          <span className="text-[10px] text-[#6E7785] font-normal"> (-KSh {estFee1K})</span>
                        ) : null}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Desktop column label strip */}
              <div className="hidden lg:grid lg:grid-cols-12 px-5 py-2 border-b border-white/[0.06] text-[10px] uppercase tracking-wider text-[#6E7785] font-medium">
                <div className="col-span-5 text-[#0ECB81]">Buy Side · Acquire USDT ({filteredBuyAds.length})</div>
                <div className="col-span-2 text-center">Paired Spread</div>
                <div className="col-span-5 text-[#F6465D] text-right">Sell Side · Exit USDT ({filteredSellAds.length})</div>
              </div>

              <div className="divide-y divide-white/[0.06]">
                {comparisonRows.map(({ idx, buyAd, sellAd }) => {
                  const pairDelta = buyAd && sellAd ? sellAd.price - buyAd.price : null;
                  const pairPct =
                    pairDelta !== null && buyAd && buyAd.price > 0
                      ? (pairDelta / buyAd.price) * 100
                      : null;
                  const fee1k =
                    buyAd && fiat === 'KES'
                      ? estimateMpesaFeeKes(1000 * buyAd.price, 'Send Money', 'OUTFLOW')
                      : 0;
                  const net1k = pairDelta !== null ? pairDelta * 1000 - fee1k : null;
                  const buyTracked = buyAd ? trackedMerchantSet.has(buyAd.merchant) : false;
                  const sellTracked = sellAd ? trackedMerchantSet.has(sellAd.merchant) : false;

                  return (
                    <div
                      key={`pair-${idx}-${buyAd?.id ?? 'nb'}-${sellAd?.id ?? 'ns'}`}
                      className="grid grid-cols-1 lg:grid-cols-12 items-stretch hover:bg-white/[0.015] transition-colors"
                    >
                      {/* Buy side quote */}
                      <div className="lg:col-span-5 px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
                        {buyAd ? (
                          <>
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#EAECEF]">
                                <button
                                  type="button"
                                  onClick={() => handleToggleTrackAdvertiser(buyAd.merchant)}
                                  title={buyTracked ? 'Untrack advertiser' : 'Track advertiser'}
                                  aria-label={buyTracked ? `Untrack ${buyAd.merchant}` : `Track ${buyAd.merchant}`}
                                  className="cursor-pointer shrink-0 text-[#6E7785] hover:text-[#F0B90B]"
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${
                                      buyTracked ? 'fill-[#F0B90B] text-[#F0B90B]' : ''
                                    }`}
                                  />
                                </button>
                                <span className="truncate">{buyAd.merchant}</span>
                                {buyAd.verified && (
                                  <BadgeCheck className="w-3.5 h-3.5 text-[#F0B90B] shrink-0" />
                                )}
                                {idx === 0 && sortBy === 'price' && (
                                  <span className="text-[10px] font-mono text-[#0ECB81]">#1</span>
                                )}
                              </div>
                              <div className="text-[10px] font-mono tabular-nums text-[#848E9C]">
                                {buyAd.available.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT · {buyAd.completionRate}% · ~{buyAd.avgReleaseMin}m
                              </div>
                              <div className="text-[10px] text-[#6E7785] truncate">
                                {buyAd.paymentMethods.join(' · ')}
                              </div>
                            </div>
                            <div className="text-right shrink-0 space-y-1">
                              <div className="font-mono tabular-nums text-sm font-semibold text-[#0ECB81]">
                                {formatFiat(buyAd.price, buyAd.fiat)}
                              </div>
                              {buyAd.isMine ? (
                                <button
                                  type="button"
                                  onClick={() => openEditAdModal(buyAd)}
                                  className="px-2.5 py-1 rounded-md border border-white/[0.14] hover:bg-white/[0.06] text-[11px] font-medium text-[#EAECEF] cursor-pointer"
                                >
                                  Edit
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openTradeDialog(buyAd)}
                                  className="px-2.5 py-1 rounded-md bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A] text-[11px] font-semibold cursor-pointer"
                                >
                                  Buy
                                </button>
                              )}
                            </div>
                          </>
                        ) : (
                          <div className="text-[11px] text-[#6E7785]">No matching buy quote</div>
                        )}
                      </div>

                      {/* Center Paired Spread Bridge */}
                      <div className="lg:col-span-2 px-4 py-2 lg:py-3 bg-[#080B0F] border-y lg:border-y-0 lg:border-x border-white/[0.06] flex lg:flex-col items-center justify-between lg:justify-center gap-1.5 font-mono tabular-nums text-center">
                        {pairDelta !== null && pairPct !== null && buyAd && sellAd ? (
                          <>
                            <div>
                              <div
                                className={`text-xs font-semibold ${
                                  pairDelta >= 0 ? 'text-[#F0B90B]' : 'text-[#F6465D]'
                                }`}
                              >
                                {pairDelta >= 0 ? '+' : ''}
                                {pairDelta.toFixed(priceDec)} {displayFiatLabel}
                              </div>
                              <div className="text-[10px] text-[#848E9C]">
                                {pairPct.toFixed(2)}% · {Math.round(pairPct * 100)} bps
                              </div>
                            </div>
                            {net1k !== null && (
                              <div className="text-[10px] text-[#6E7785] hidden sm:block">
                                1K net:{' '}
                                <span className={net1k >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                                  {net1k >= 0 ? '+' : ''}
                                  {Math.round(net1k).toLocaleString()}
                                </span>
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => handleLoadCalcPair(buyAd.price, sellAd.price, 1000)}
                              className="px-2 py-0.5 rounded bg-[#143D2B] hover:bg-[#1B513A] text-[#D1FAE5] text-[10px] font-sans font-medium cursor-pointer"
                            >
                              Calc Pair
                            </button>
                          </>
                        ) : (
                          <span className="text-[10px] text-[#6E7785]">One-sided</span>
                        )}
                      </div>

                      {/* Sell side quote */}
                      <div className="lg:col-span-5 px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
                        {sellAd ? (
                          <>
                            <div className="text-left shrink-0 space-y-1">
                              <div className="font-mono tabular-nums text-sm font-semibold text-[#F8FAFC]">
                                {formatFiat(sellAd.price, sellAd.fiat)}
                              </div>
                              {sellAd.isMine ? (
                                <button
                                  type="button"
                                  onClick={() => openEditAdModal(sellAd)}
                                  className="px-2.5 py-1 rounded-md border border-white/[0.14] hover:bg-white/[0.06] text-[11px] font-medium text-[#EAECEF] cursor-pointer"
                                >
                                  Edit
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openTradeDialog(sellAd)}
                                  className="px-2.5 py-1 rounded-md bg-[#F6465D] hover:bg-[#FF586E] text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  Sell
                                </button>
                              )}
                            </div>
                            <div className="min-w-0 text-right space-y-0.5">
                              <div className="flex items-center justify-end gap-1.5 text-xs font-semibold text-[#EAECEF]">
                                {idx === 0 && sortBy === 'price' && (
                                  <span className="text-[10px] font-mono text-[#F0B90B]">#1</span>
                                )}
                                {sellAd.verified && (
                                  <BadgeCheck className="w-3.5 h-3.5 text-[#F0B90B] shrink-0" />
                                )}
                                <span className="truncate">{sellAd.merchant}</span>
                                <button
                                  type="button"
                                  onClick={() => handleToggleTrackAdvertiser(sellAd.merchant)}
                                  title={sellTracked ? 'Untrack advertiser' : 'Track advertiser'}
                                  aria-label={sellTracked ? `Untrack ${sellAd.merchant}` : `Track ${sellAd.merchant}`}
                                  className="cursor-pointer shrink-0 text-[#6E7785] hover:text-[#F0B90B]"
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${
                                      sellTracked ? 'fill-[#F0B90B] text-[#F0B90B]' : ''
                                    }`}
                                  />
                                </button>
                              </div>
                              <div className="text-[10px] font-mono tabular-nums text-[#848E9C]">
                                {sellAd.available.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT · {sellAd.completionRate}% · ~{sellAd.avgReleaseMin}m
                              </div>
                              <div className="text-[10px] text-[#6E7785] truncate">
                                {sellAd.paymentMethods.join(' · ')}
                              </div>
                            </div>
                          </>
                        ) : (
                          <div className="text-[11px] text-[#6E7785] ml-auto">No matching sell quote</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )
        ) : filteredAds.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <p className="text-sm text-[#848E9C]">
              No active {displayFiatLabel}/USDT ads match your current filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setPaymentFilter('All');
                setAmountFilter('');
                setVerifiedOnly(false);
              }}
              className="text-xs font-medium text-[#0ECB81] hover:underline cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                  <th className="py-2.5 px-5 font-medium">Merchant</th>
                  <th className="py-2.5 px-3 font-medium text-right">Price ({displayFiatLabel})</th>
                  <th className="py-2.5 px-3 font-medium text-right min-w-[170px]">Available / Limits</th>
                  <th className="py-2.5 px-4 font-medium">Payment Rails</th>
                  <th className="py-2.5 px-5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredAds.map((ad, idx) => {
                  const diffPct = ((ad.price - safeRefRate) / safeRefRate) * 100;
                  const depthRatio = Math.min(
                    100,
                    Math.max(8, (ad.available / Math.max(1, spreadStats.maxAdAvail)) * 100)
                  );
                  const isTopQuote = idx === 0 && sortBy === 'price';
                  const isTracked = trackedMerchantSet.has(ad.merchant);
                  return (
                    <tr
                      key={ad.id}
                      className={`transition-colors ${
                        ad.isMine ? 'bg-[#071A12]/50' : 'hover:bg-white/[0.02]'
                      }`}
                    >
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-1.5 font-semibold text-[#EAECEF]">
                          <button
                            type="button"
                            onClick={() => handleToggleTrackAdvertiser(ad.merchant)}
                            title={isTracked ? 'Untrack advertiser' : 'Track advertiser'}
                            aria-label={isTracked ? `Untrack ${ad.merchant}` : `Track ${ad.merchant}`}
                            className="cursor-pointer text-[#6E7785] hover:text-[#F0B90B]"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                isTracked ? 'fill-[#F0B90B] text-[#F0B90B]' : ''
                              }`}
                            />
                          </button>
                          <span>{ad.merchant}</span>
                          {ad.verified && <BadgeCheck className="w-3.5 h-3.5 text-[#F0B90B]" />}
                          {isTopQuote && (
                            <>
                              <span className="text-[#4B5563]" aria-hidden="true">·</span>
                              <span className="text-[10px] font-medium text-[#0ECB81]">Best Quote</span>
                            </>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#848E9C] font-mono tabular-nums">
                          {ad.tradesCount.toLocaleString()} orders · {ad.completionRate}% · ~{ad.avgReleaseMin}m release · {ad.paymentWindowMin ?? 15}m window
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums">
                        <div className="text-[15px] font-semibold text-[#F8FAFC]">
                          {formatFiat(ad.price, ad.fiat)}
                        </div>
                        <div
                          className={`text-[10px] ${
                            (activeSide === 'BUY' && diffPct <= 0) || (activeSide === 'SELL' && diffPct >= 0)
                              ? 'text-[#0ECB81]'
                              : 'text-[#848E9C]'
                          }`}
                        >
                          {diffPct >= 0 ? '+' : ''}
                          {diffPct.toFixed(2)}% vs FX
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums">
                        <div className="text-[#EAECEF]">
                          {ad.available.toLocaleString('en-US', { maximumFractionDigits: 2 })} {ad.asset}
                        </div>
                        <div className="text-[10px] text-[#848E9C]">
                          {ad.minLimit.toLocaleString()} – {ad.maxLimit.toLocaleString()} {displayFiatLabel}
                        </div>
                        <div className="mt-1 h-1 w-28 ml-auto rounded-sm bg-white/[0.07] overflow-hidden">
                          <div
                            className={ad.side === 'BUY' ? 'h-full bg-[#0ECB81]/75' : 'h-full bg-[#F6465D]/75'}
                            style={{ width: `${depthRatio}%` }}
                          />
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-[#CBD5E1] text-[11px]">
                        {ad.paymentMethods.join(' · ')}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        {ad.isMine ? (
                          <button
                            type="button"
                            onClick={() => openEditAdModal(ad)}
                            className="px-3.5 py-1.5 rounded-lg border border-white/[0.14] hover:bg-white/[0.06] text-xs font-medium text-[#EAECEF] cursor-pointer whitespace-nowrap"
                          >
                            Edit Ad
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openTradeDialog(ad)}
                            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                              ad.side === 'BUY'
                                ? 'bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A]'
                                : 'bg-[#F6465D] hover:bg-[#FF586E] text-white'
                            }`}
                          >
                            {ad.side === 'BUY' ? `Buy ${ad.asset}` : `Sell ${ad.asset}`}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 6-Pillar P2P Command Center Analytics & Operations Deck */}
      <div ref={deckRef} className="scroll-mt-20">
        <P2PAnalyticsDeck
          store={store}
          fiat={fiat}
          activeTab={activeToolTab}
          onTabChange={setActiveToolTab}
          onOpenNewAd={openNewAdModal}
          onOpenEditAd={openEditAdModal}
          mpesaRecords={mpesaRecords}
          onChangeMpesaRecords={handleChangeMpesaRecords}
          trackedAdvertisers={trackedAdvertisers}
          onToggleTrackAdvertiser={handleToggleTrackAdvertiser}
          onUpdateTrackedAdvertiser={handleUpdateTrackedAdvertiser}
          calcPreset={calcPreset}
          liveAds={p2pAds}
          liveRefRate={safeRefRate}
        />
      </div>

      {/* TRADE EXECUTION MODAL */}
      {activeAd && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0B0E13] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.07]">
              <div>
                <h3 className="font-display text-base font-semibold text-[#F8FAFC]">
                  {activeAd.side === 'BUY' ? 'Buy' : 'Sell'} {activeAd.asset} · {activeAd.merchant}
                </h3>
                <p className="text-xs text-[#848E9C] font-mono tabular-nums">
                  {formatFiat(activeAd.price, activeAd.fiat)} · 0% fee · {activeAd.paymentWindowMin ?? 15}m window
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveAd(null)}
                aria-label="Close modal"
                className="p-1.5 text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[#848E9C]">
                    {activeAd.side === 'BUY' ? 'I want to pay' : 'I will receive'} (
                    {tradeInputMode === 'FIAT'
                      ? activeAd.fiat === 'KES'
                        ? 'KSh'
                        : activeAd.fiat
                      : activeAd.asset}
                    )
                  </span>
                  <div className="inline-flex p-0.5 rounded bg-[#06070A] border border-white/[0.08] text-[10px]">
                    <button
                      type="button"
                      onClick={() => {
                        if (tradeInputMode !== 'FIAT') {
                          setTradeFiatAmt(tradeFiatNumeric.toFixed(0));
                          setTradeInputMode('FIAT');
                        }
                      }}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        tradeInputMode === 'FIAT' ? 'bg-[#143D2B] text-[#D1FAE5]' : 'text-[#848E9C]'
                      }`}
                    >
                      {activeAd.fiat === 'KES' ? 'KSh' : activeAd.fiat}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (tradeInputMode !== 'USDT') {
                          setTradeFiatAmt(tradeCryptoNumeric.toFixed(2));
                          setTradeInputMode('USDT');
                        }
                      }}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        tradeInputMode === 'USDT' ? 'bg-[#143D2B] text-[#D1FAE5]' : 'text-[#848E9C]'
                      }`}
                    >
                      USDT
                    </button>
                  </div>
                </div>
                <input
                  type="number"
                  step="any"
                  value={tradeFiatAmt}
                  onChange={(e) => setTradeFiatAmt(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-3 py-2.5 text-sm font-mono tabular-nums text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
                />
                <div className="flex items-center justify-between text-[10px] font-mono text-[#6E7785] mt-1">
                  <span>
                    Limits: {activeAd.minLimit.toLocaleString()} – {activeAd.maxLimit.toLocaleString()}{' '}
                    {activeAd.fiat === 'KES' ? 'KSh' : activeAd.fiat}
                  </span>
                  {activeAd.side === 'SELL' && (
                    <span>
                      Bal: {hideBalances ? '••••••' : `${cashUsdt.toFixed(0)} USDT`}
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#848E9C] mb-1">Payment Rail</label>
                  <select
                    value={tradePayment}
                    onChange={(e) => setTradePayment(e.target.value)}
                    className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-2.5 py-2 text-xs text-[#EAECEF] focus:outline-none"
                  >
                    {activeAd.paymentMethods.map((pm) => (
                      <option key={pm} value={pm} className="bg-[#0B0E13]">
                        {pm}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[#848E9C] mb-1">Receipt Ref (Optional)</label>
                  <input
                    type="text"
                    value={tradeRef}
                    onChange={(e) => setTradeRef(e.target.value.toUpperCase())}
                    placeholder="e.g. SLK88A12"
                    className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-2.5 py-2 font-mono text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#0ECB81] focus:outline-none"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-white/[0.07] space-y-1.5 font-mono tabular-nums">
                <div className="flex justify-between text-[#848E9C]">
                  <span className="font-sans">Fiat Amount</span>
                  <span className="text-[#EAECEF]">{formatFiat(tradeFiatNumeric, activeAd.fiat)}</span>
                </div>
                <div className="flex justify-between text-[#848E9C]">
                  <span className="font-sans">Crypto Quantity</span>
                  <span className="text-[#F8FAFC] font-semibold">
                    {tradeCryptoNumeric.toFixed(2)} {activeAd.asset}
                  </span>
                </div>
                <div className="flex justify-between text-[#848E9C]">
                  <span className="font-sans">Spread vs Reference FX</span>
                  {(() => {
                    const ref = (FIAT_REFERENCE_RATES[activeAd.fiat] ?? FIAT_REFERENCE_RATES.USD).rate;
                    const safeRef = ref > 0 ? ref : 1;
                    const pnl =
                      activeAd.side === 'BUY'
                        ? ((safeRef - activeAd.price) / safeRef) * tradeCryptoNumeric
                        : ((activeAd.price - safeRef) / safeRef) * tradeCryptoNumeric;
                    return (
                      <span className={pnl >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                        {pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} USDT
                      </span>
                    );
                  })()}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleConfirmTrade('PENDING')}
                  className="py-2 rounded-lg border border-white/[0.12] hover:bg-white/[0.06] text-[11px] font-medium text-[#EAECEF] cursor-pointer"
                >
                  Pending Pay
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmTrade('ESCROW')}
                  className="py-2 rounded-lg border border-[#F0B90B]/40 bg-[#F0B90B]/10 hover:bg-[#F0B90B]/20 text-[11px] font-medium text-[#FCD34D] cursor-pointer"
                >
                  Hold Escrow
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmTrade('INSTANT')}
                  className={`py-2 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    activeAd.side === 'BUY'
                      ? 'bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A]'
                      : 'bg-[#F6465D] hover:bg-[#FF586E] text-white'
                  }`}
                >
                  Instant Settle
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT P2P AD MODAL */}
      {adModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveAd}
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0B0E13] overflow-hidden shadow-2xl max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.07]">
              <h3 className="font-display text-base font-semibold text-[#F8FAFC]">
                {editingAdId ? 'Edit Merchant Ad' : 'Publish P2P Merchant Ad'}
              </h3>
              <button
                type="button"
                onClick={() => setAdModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs">
              {!editingAdId && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAdSide('BUY')}
                    className={`py-2 rounded-lg font-semibold cursor-pointer ${
                      adSide === 'BUY' ? 'bg-[#0ECB81] text-[#06070A]' : 'bg-white/[0.05] text-[#848E9C]'
                    }`}
                  >
                    Buy USDT Ad
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdSide('SELL')}
                    className={`py-2 rounded-lg font-semibold cursor-pointer ${
                      adSide === 'SELL' ? 'bg-[#F6465D] text-white' : 'bg-white/[0.05] text-[#848E9C]'
                    }`}
                  >
                    Sell USDT Ad
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#848E9C] mb-1">Fiat Currency</label>
                  <select
                    value={adFiat}
                    disabled={Boolean(editingAdId)}
                    onChange={(e) => {
                      const f = e.target.value as FiatCurrency;
                      setAdFiat(f);
                      setAdPrice(String(FIAT_REFERENCE_RATES[f].rate));
                    }}
                    className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-2 text-[#EAECEF] disabled:opacity-60"
                  >
                    {FIATS.map((f) => (
                      <option key={f.code} value={f.code} className="bg-[#0B0E13]">
                        {f.short} ({f.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[#848E9C] mb-1">Pricing Mode</label>
                  <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#06070A] border border-white/[0.1]">
                    {(['FIXED', 'FLOATING'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setAdPricingType(mode)}
                        className={`py-1.5 text-[11px] font-medium rounded cursor-pointer ${
                          adPricingType === mode ? 'bg-[#143D2B] text-[#D1FAE5]' : 'text-[#848E9C]'
                        }`}
                      >
                        {mode === 'FIXED' ? 'Fixed' : 'Floating'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between text-[#848E9C] mb-1">
                    <span>Quote ({adFiat === 'KES' ? 'KSh' : adFiat})</span>
                    <button
                      type="button"
                      onClick={applyCompetitivePrice}
                      className="text-[10px] text-[#0ECB81] hover:underline cursor-pointer"
                    >
                      Beat #1
                    </button>
                  </div>
                  <input
                    type="number"
                    step="any"
                    required
                    value={adPrice}
                    onChange={(e) => setAdPrice(e.target.value)}
                    className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-2 font-mono text-[#EAECEF]"
                  />
                </div>
                <div>
                  <label className="block text-[#848E9C] mb-1">Liquidity (USDT)</label>
                  <input
                    type="number"
                    required
                    min={10}
                    value={adAvail}
                    onChange={(e) => setAdAvail(e.target.value)}
                    className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-2 font-mono text-[#EAECEF]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[#848E9C] mb-1">Min ({adFiat === 'KES' ? 'KSh' : adFiat})</label>
                  <input
                    type="number"
                    required
                    value={adMin}
                    onChange={(e) => setAdMin(e.target.value)}
                    className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 font-mono text-[#EAECEF]"
                  />
                </div>
                <div>
                  <label className="block text-[#848E9C] mb-1">Max ({adFiat === 'KES' ? 'KSh' : adFiat})</label>
                  <input
                    type="number"
                    required
                    value={adMax}
                    onChange={(e) => setAdMax(e.target.value)}
                    className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 font-mono text-[#EAECEF]"
                  />
                </div>
                <div>
                  <label className="block text-[#848E9C] mb-1">Window</label>
                  <select
                    value={adWindow}
                    onChange={(e) => setAdWindow(Number(e.target.value))}
                    className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-2.5 py-2 font-mono text-[#EAECEF]"
                  >
                    <option value={15} className="bg-[#0B0E13]">15m</option>
                    <option value={30} className="bg-[#0B0E13]">30m</option>
                    <option value={45} className="bg-[#0B0E13]">45m</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[#848E9C] mb-1.5">Accepted Payment Rails</label>
                <div className="flex flex-wrap gap-1.5">
                  {PAYMENT_RAILS.filter((m) => m !== 'All').map((m) => {
                    const checked = adPayments.includes(m);
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => toggleAdPayment(m)}
                        className={`px-2.5 py-1 rounded-md border text-[11px] transition-colors cursor-pointer ${
                          checked
                            ? 'bg-[#0ECB81]/15 border-[#0ECB81]/50 text-[#0ECB81]'
                            : 'border-white/[0.1] text-[#848E9C] hover:text-[#EAECEF]'
                        }`}
                      >
                        {m}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[#848E9C] mb-1">Counterparty Terms (Optional)</label>
                <textarea
                  rows={2}
                  value={adTerms}
                  onChange={(e) => setAdTerms(e.target.value)}
                  placeholder="KYC name match required. Fast M-Pesa release."
                  className="w-full rounded-lg border border-white/[0.1] bg-[#06070A] px-3 py-2 text-xs text-[#EAECEF] placeholder:text-[#6E7785] resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={adPayments.length === 0}
                className="w-full py-2.5 rounded-lg bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A] font-semibold cursor-pointer disabled:opacity-45"
              >
                {editingAdId ? 'Save Ad Changes' : 'Publish Ad Online'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
