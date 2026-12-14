import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  RefreshCw,
  ScanSearch,
  Search,
  Send,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { ModuleId } from '../../types/trading';
import { TradingStore } from '../../store/useTradingStore';
import {
  DetectedChartPattern,
  PatternBias,
  PatternCategory,
  detectChartPatterns,
} from '../../utils/proEngines';
import { formatPrice, formatTimeWithSeconds } from '../../utils/format';

interface Props {
  store: TradingStore;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

const PatternSparkline: React.FC<{ item: DetectedChartPattern }> = ({ item }) => {
  const pts = item.sparkline;
  if (pts.length < 2) return null;
  const minVal = Math.min(...pts, item.stopLoss * 0.999);
  const maxVal = Math.max(...pts, item.target * 1.001);
  const range = Math.max(maxVal - minVal, 1e-9);
  const w = 220;
  const h = 54;
  const toY = (v: number) => h - 4 - ((v - minVal) / range) * (h - 8);
  const path = pts
    .map((v, i) => {
      const x = (i / (pts.length - 1)) * w;
      const y = toY(v);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const strokeColor =
    item.bias === 'BULLISH' ? '#0ECB81' : item.bias === 'BEARISH' ? '#F6465D' : '#F0B90B';
  const tpY = toY(item.target);
  const slY = toY(item.stopLoss);

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-14 overflow-visible" aria-hidden="true">
      <line x1="0" y1={tpY} x2={w} y2={tpY} stroke="#0ECB81" strokeOpacity="0.45" strokeDasharray="3 3" strokeWidth="1" />
      <line x1="0" y1={slY} x2={w} y2={slY} stroke="#F6465D" strokeOpacity="0.45" strokeDasharray="3 3" strokeWidth="1" />
      <path d={path} fill="none" stroke={strokeColor} strokeWidth="1.75" strokeLinejoin="round" />
      <circle
        cx={w}
        cy={toY(pts[pts.length - 1])}
        r="2.8"
        fill={strokeColor}
      />
    </svg>
  );
};

export const PatternRecognitionTab: React.FC<Props> = ({ store, onJumpToModule }) => {
  const [intervalSec, setIntervalSec] = useState<number>(30);
  const [countdown, setCountdown] = useState<number>(30);
  const [scanTick, setScanTick] = useState<number>(() => Date.now());
  const [isRefreshingKlines, setIsRefreshingKlines] = useState(false);

  const [marketFilter, setMarketFilter] = useState<'ALL' | 'CRYPTO' | 'STOCK'>('ALL');
  const [biasFilter, setBiasFilter] = useState<'ALL' | PatternBias>('ALL');
  const [catFilter, setCatFilter] = useState<'ALL' | PatternCategory>('ALL');
  const [minConf, setMinConf] = useState<number>(60);
  const [query, setQuery] = useState('');
  const [queuedId, setQueuedId] = useState<string | null>(null);

  const runLiveScan = useCallback(
    async (refreshKlines = false) => {
      if (refreshKlines) {
        setIsRefreshingKlines(true);
        await Promise.all(
          store.cryptos.slice(0, 8).map((c) => store.loadBinanceKlines(c.symbol, '15m', 'SPOT', true))
        );
        setIsRefreshingKlines(false);
      }
      setScanTick(Date.now());
      setCountdown(intervalSec > 0 ? intervalSec : 0);
    },
    [intervalSec, store]
  );

  // Auto-scan countdown loop
  useEffect(() => {
    if (intervalSec === 0) return;
    setCountdown(intervalSec);
    const id = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          setScanTick(Date.now());
          return intervalSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [intervalSec]);

  const patterns = useMemo(
    () => detectChartPatterns(store.cryptos, store.stocks, scanTick),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scanTick, store.cryptos.length, store.stocks.length]
  );

  // Sync card spot prices live without reshuffling cards every tick
  const livePatterns = useMemo(() => {
    return patterns.map((p) => {
      const live =
        p.market === 'CRYPTO'
          ? store.cryptoMap.get(p.symbol)?.price
          : store.stockMap.get(p.symbol)?.price;
      return live && live > 0 ? { ...p, price: live } : p;
    });
  }, [patterns, store.cryptoMap, store.stockMap]);

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return livePatterns.filter((p) => {
      if (marketFilter !== 'ALL' && p.market !== marketFilter) return false;
      if (biasFilter !== 'ALL' && p.bias !== biasFilter) return false;
      if (catFilter !== 'ALL' && p.category !== catFilter) return false;
      if (p.confidence < minConf) return false;
      if (q && !p.symbol.includes(q) && !p.pattern.toUpperCase().includes(q) && !p.name.toUpperCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [livePatterns, marketFilter, biasFilter, catFilter, minConf, query]);

  const stats = useMemo(() => {
    const bull = livePatterns.filter((p) => p.bias === 'BULLISH').length;
    const bear = livePatterns.filter((p) => p.bias === 'BEARISH').length;
    const highConv = livePatterns.filter((p) => p.confidence >= 78).length;
    const avgConf =
      livePatterns.length > 0
        ? Math.round(livePatterns.reduce((s, p) => s + p.confidence, 0) / livePatterns.length)
        : 0;
    return { total: livePatterns.length, bull, bear, highConv, avgConf };
  }, [livePatterns]);

  const handleTrackOrQueue = (p: DetectedChartPattern) => {
    if (p.market === 'CRYPTO') {
      store.trackSpotSignal({
        symbol: p.symbol,
        pattern: p.pattern,
        verdict:
          p.bias === 'BULLISH'
            ? p.confidence >= 78
              ? 'Strong Buy'
              : 'Buy'
            : p.confidence >= 78
              ? 'Strong Sell'
              : 'Sell',
        timeframe: p.timeframe,
        entryPrice: p.entry,
        targetPrice: p.target,
        stopLoss: p.stopLoss,
      });
      setQueuedId(p.id);
      window.setTimeout(() => setQueuedId((cur) => (cur === p.id ? null : cur)), 1800);
    } else {
      onJumpToModule('stocks', p.symbol);
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Active Patterns</div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#F8FAFC]">
            {stats.total}
          </div>
          <div className="text-[11px] text-[#6E7785] mt-0.5">
            {store.cryptos.length} crypto + {store.stocks.length} equities
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Bullish Setups</div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#0ECB81]">
            {stats.bull}
          </div>
          <div className="text-[11px] text-[#6E7785] mt-0.5">Long / Buy bias</div>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">Bearish Setups</div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#F6465D]">
            {stats.bear}
          </div>
          <div className="text-[11px] text-[#6E7785] mt-0.5">Short / Exit bias</div>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4">
          <div className="text-[11px] text-[#848E9C]">High Conviction (≥78%)</div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#F0B90B]">
            {stats.highConv}
          </div>
          <div className="text-[11px] text-[#6E7785] mt-0.5">Avg score {stats.avgConf}%</div>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 col-span-2 lg:col-span-1">
          <div className="text-[11px] text-[#848E9C]">Auto-Scan Cycle</div>
          <div className="mt-1.5 font-mono tabular-nums text-xl font-semibold text-[#38BDF8]">
            {intervalSec === 0 ? 'Manual' : `${countdown}s`}
          </div>
          <div className="text-[11px] font-mono text-[#6E7785] mt-0.5">
            Last {formatTimeWithSeconds(scanTick)}
          </div>
        </div>
      </div>

      {/* Controls */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Symbol or pattern…"
              className="pl-8 pr-3 py-1.5 w-44 bg-[#06070A] border border-white/[0.08] rounded-md text-xs text-[#EAECEF] placeholder:text-[#4B5563] focus:outline-none focus:border-[#F0B90B]/60"
            />
          </div>

          {(['ALL', 'CRYPTO', 'STOCK'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMarketFilter(m)}
              className={`px-2.5 py-1.5 rounded-md text-xs cursor-pointer ${
                marketFilter === m
                  ? 'bg-[#F0B90B] text-[#06070A] font-semibold'
                  : 'text-[#848E9C] hover:text-[#EAECEF] bg-[#06070A] border border-white/[0.07]'
              }`}
            >
              {m === 'ALL' ? 'All Assets' : m === 'CRYPTO' ? 'Crypto' : 'Stocks/ETFs'}
            </button>
          ))}

          {(['ALL', 'BULLISH', 'BEARISH'] as const).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBiasFilter(b)}
              className={`px-2 py-1.5 rounded-md text-xs font-mono cursor-pointer ${
                biasFilter === b
                  ? 'bg-white/[0.12] text-[#F8FAFC]'
                  : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              {b}
            </button>
          ))}

          <select
            aria-label="Pattern category"
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value as 'ALL' | PatternCategory)}
            className="bg-[#06070A] border border-white/[0.08] rounded-md px-2.5 py-1.5 text-xs text-[#EAECEF]"
          >
            <option value="ALL">All Categories</option>
            <option value="CANDLE">Candlestick</option>
            <option value="STRUCTURE">Chart Structure</option>
            <option value="MOMENTUM">Momentum / Div</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-[#848E9C] font-mono">
            <span>Min {minConf}%</span>
            <input
              type="range"
              min={55}
              max={88}
              value={minConf}
              onChange={(e) => setMinConf(Number(e.target.value))}
              className="w-20 accent-[#F0B90B]"
            />
          </label>

          <select
            aria-label="Auto scan interval"
            value={intervalSec}
            onChange={(e) => setIntervalSec(Number(e.target.value))}
            className="bg-[#06070A] border border-white/[0.08] rounded-md px-2 py-1.5 text-xs font-mono text-[#EAECEF]"
          >
            <option value={15}>Auto 15s</option>
            <option value={30}>Auto 30s</option>
            <option value={60}>Auto 60s</option>
            <option value={0}>Manual</option>
          </select>

          <button
            type="button"
            disabled={isRefreshingKlines}
            onClick={() => void runLiveScan(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#123B4D] hover:bg-[#174A60] text-[#E0F2FE] text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingKlines ? 'animate-spin' : ''}`} />
            {isRefreshingKlines ? 'Syncing…' : 'Rescan Live'}
          </button>
        </div>
      </div>

      {/* Pattern Cards Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-10 text-center space-y-2">
          <ScanSearch className="w-6 h-6 text-[#6E7785] mx-auto" />
          <div className="text-sm text-[#9DA7B5]">No chart patterns passed your current threshold.</div>
          <div className="text-xs text-[#6E7785]">Lower the confidence slider or switch category filter to All.</div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filtered.map((item) => {
            const isBull = item.bias === 'BULLISH';
            const isBear = item.bias === 'BEARISH';
            const biasColor = isBull ? 'text-[#0ECB81]' : isBear ? 'text-[#F6465D]' : 'text-[#F0B90B]';
            const wasQueued = queuedId === item.id;

            return (
              <article
                key={item.id}
                className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col justify-between gap-3 hover:border-white/[0.14] transition-colors"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-[#F8FAFC]">{item.symbol}</span>
                        <span className="text-[10px] font-mono text-[#6E7785] uppercase">
                          {item.market} · {item.timeframe}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-[#EAECEF] mt-0.5 truncate">
                        {item.pattern}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`inline-flex items-center gap-1 text-xs font-mono font-semibold ${biasColor}`}>
                        {isBull ? (
                          <TrendingUp className="w-3.5 h-3.5" />
                        ) : isBear ? (
                          <TrendingDown className="w-3.5 h-3.5" />
                        ) : null}
                        {item.confidence}%
                      </div>
                      <div className="text-[10px] font-mono text-[#6E7785]">{item.category}</div>
                    </div>
                  </div>

                  {/* Mini SVG Price Path with TP/SL dashed guide lines */}
                  <div className="rounded-lg bg-[#06070A] border border-white/[0.05] px-2.5 py-1.5">
                    <PatternSparkline item={item} />
                  </div>

                  <p className="text-[11px] text-[#9DA7B5] leading-relaxed">{item.reason}</p>

                  {/* Entry / Target / Stop / R:R */}
                  <div className="grid grid-cols-4 gap-1.5 pt-1 border-t border-white/[0.05] text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-[#6E7785]">Live</div>
                      <div className="text-[#F8FAFC]">${formatPrice(item.price, item.decimals)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#6E7785]">Target</div>
                      <div className="text-[#0ECB81]">${formatPrice(item.target, item.decimals)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#6E7785]">Stop</div>
                      <div className="text-[#F6465D]">${formatPrice(item.stopLoss, item.decimals)}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-[#6E7785]">R:R</div>
                      <div className="text-[#F0B90B]">{item.riskReward.toFixed(1)}x</div>
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 pt-2 border-t border-white/[0.06]">
                  {item.market === 'CRYPTO' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onJumpToModule('futures', item.symbol)}
                        className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-[#F8FAFC] cursor-pointer"
                      >
                        Futures <ArrowUpRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onJumpToModule('spot', item.symbol)}
                        className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.09] text-xs text-[#EAECEF] border border-white/[0.07] cursor-pointer"
                      >
                        Spot
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTrackOrQueue(item)}
                        className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md text-xs cursor-pointer border ${
                          wasQueued
                            ? 'border-[#0ECB81]/60 text-[#0ECB81] bg-[#0ECB81]/10'
                            : 'border-[#F0B90B]/40 text-[#F0B90B] hover:bg-[#F0B90B]/10'
                        }`}
                        title="Save to tracked signals"
                      >
                        <Send className="w-3 h-3" />
                        {wasQueued ? 'Tracked' : 'Track'}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onJumpToModule('stocks', item.symbol)}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-[#F8FAFC] cursor-pointer"
                    >
                      Open {item.symbol} in Stock Desk <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
