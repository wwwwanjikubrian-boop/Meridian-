import React, { useMemo, useRef, useState, useEffect } from 'react';
import { Candle, Timeframe } from '../types/trading';
import { computeBollinger, computeEMA, computeSMA } from '../utils/indicators';
import { formatPrice } from '../utils/format';

export interface PriceLineOverlay {
  price: number;
  label: string;
  color: string;
  dashed?: boolean;
}

interface CandlestickChartProps {
  candles: Candle[];
  decimals?: number;
  height?: number;
  timeframe: Timeframe;
  timeframes?: Timeframe[];
  onTimeframeChange?: (tf: Timeframe) => void;
  priceLines?: PriceLineOverlay[];
  defaultShowBB?: boolean;
  defaultShowEMA?: boolean;
  defaultShowSMA?: boolean;
  defaultShowVwap?: boolean;
  compact?: boolean;
  clockOffsetMs?: number;
  liveCountdown?: boolean;
}

const DEFAULT_TIMEFRAMES: Timeframe[] = ['1m', '3m', '5m', '15m', '30m', '1H', '4H', '1D'];

const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '3m': 3 * 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '30m': 30 * 60_000,
  '1H': 60 * 60_000,
  '4H': 4 * 60 * 60_000,
  '1D': 24 * 60 * 60_000,
};

function formatCountdownMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const CandlestickChart: React.FC<CandlestickChartProps> = React.memo(({
  candles,
  decimals = 2,
  height = 340,
  timeframe,
  timeframes = DEFAULT_TIMEFRAMES,
  onTimeframeChange,
  priceLines = [],
  defaultShowBB = false,
  defaultShowEMA = true,
  defaultShowSMA = false,
  defaultShowVwap = false,
  compact = false,
  clockOffsetMs = 0,
  liveCountdown = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [showEMA, setShowEMA] = useState(defaultShowEMA);
  const [showSMA, setShowSMA] = useState(defaultShowSMA);
  const [showBB, setShowBB] = useState(defaultShowBB);
  const [showVwap, setShowVwap] = useState(defaultShowVwap);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    if (!liveCountdown) return;
    const t = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [liveCountdown]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setWidth(el.clientWidth || 720);
    if (typeof ResizeObserver === 'undefined') return;
    try {
      const ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = Math.floor(entry.contentRect.width);
          if (w > 100) setWidth(w);
        }
      });
      ro.observe(el);
      return () => ro.disconnect();
    } catch {
      return undefined;
    }
  }, []);

  // Render exact OHLCV candle prices verbatim (zero synthetic distortion) so readings match Binance
  const displayCandles = useMemo(() => {
    if (!Array.isArray(candles)) return [];
    const valid = candles.filter(
      (c) =>
        c &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.close > 0
    );
    if (valid.length === 0) return [];
    const maxVisible = compact ? 42 : 72;
    return valid.slice(-maxVisible);
  }, [candles, compact]);

  const closes = useMemo(() => displayCandles.map((c) => c.close), [displayCandles]);
  const ema9 = useMemo(() => computeEMA(closes, 9), [closes]);
  const ema21 = useMemo(() => computeEMA(closes, 21), [closes]);
  const sma20 = useMemo(() => computeSMA(closes, 20), [closes]);
  const sma50 = useMemo(() => computeSMA(closes, 50), [closes]);
  const bb = useMemo(() => computeBollinger(closes, 20, 2), [closes]);
  const vwap = useMemo(() => {
    let cumPv = 0;
    let cumVol = 0;
    return displayCandles.map((c) => {
      const typical = (c.high + c.low + c.close) / 3;
      const vol = c.volume > 0 ? c.volume : 1;
      cumPv += typical * vol;
      cumVol += vol;
      return cumVol > 0 ? cumPv / cumVol : c.close;
    });
  }, [displayCandles]);

  const padLeft = 10;
  const padRight = compact ? 62 : 76;
  const padTop = 14;
  const padBottom = 26;
  const volHeight = compact ? 28 : 48;
  const plotW = Math.max(120, width - padLeft - padRight);
  const plotH = Math.max(100, height - padTop - padBottom - volHeight - 8);
  const volTop = padTop + plotH + 8;

  const { minP, maxP, maxVol } = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    let mv = 1;
    for (let i = 0; i < displayCandles.length; i++) {
      const c = displayCandles[i];
      if (c.low < min) min = c.low;
      if (c.high > max) max = c.high;
      if (c.volume > mv) mv = c.volume;
      if (showBB && bb.lower[i] < min) min = bb.lower[i];
      if (showBB && bb.upper[i] > max) max = bb.upper[i];
    }
    for (const pl of priceLines) {
      if (!pl || !Number.isFinite(pl.price)) continue;
      if (pl.price > min * 0.72 && pl.price < max * 1.28) {
        if (pl.price < min) min = pl.price;
        if (pl.price > max) max = pl.price;
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) {
      min = 0;
      max = 100;
    }
    const pad = (max - min) * 0.08;
    return { minP: min - pad, maxP: max + pad, maxVol: mv };
  }, [displayCandles, priceLines, showBB, bb]);

  const priceToY = (p: number) => padTop + ((maxP - p) / Math.max(0.000001, maxP - minP)) * plotH;
  const stepX = plotW / Math.max(1, displayCandles.length);
  const candleW = Math.max(2, Math.min(12, stepX * 0.66));

  const buildPath = (arr: number[]) =>
    arr
      .map((val, i) => {
        const x = padLeft + i * stepX + stepX / 2;
        const y = priceToY(val);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const bbFillPath = useMemo(() => {
    if (!showBB || displayCandles.length === 0) return '';
    const top = bb.upper
      .map((val, i) => `${i === 0 ? 'M' : 'L'}${(padLeft + i * stepX + stepX / 2).toFixed(1)},${priceToY(val).toFixed(1)}`)
      .join(' ');
    const bot = bb.lower
      .map((val, i) => `L${(padLeft + i * stepX + stepX / 2).toFixed(1)},${priceToY(val).toFixed(1)}`)
      .reverse()
      .join(' ');
    return `${top} ${bot} Z`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBB, bb, displayCandles.length, stepX, minP, maxP, plotH]);

  const activeCandle =
    hoverIdx !== null && displayCandles[hoverIdx]
      ? displayCandles[hoverIdx]
      : displayCandles[displayCandles.length - 1];

  const yTicks = useMemo(() => {
    const count = compact ? 4 : 5;
    const ticks: number[] = [];
    for (let i = 0; i <= count; i++) {
      ticks.push(maxP - ((maxP - minP) * i) / count);
    }
    return ticks;
  }, [minP, maxP, compact]);

  const lastCandle = displayCandles[displayCandles.length - 1];
  const lastPrice = lastCandle?.close ?? 0;
  const lastIsUp = lastCandle ? lastCandle.close >= lastCandle.open : true;

  const updateHoverFromClientX = (clientX: number, rect: DOMRect) => {
    const x = clientX - rect.left - padLeft;
    if (x < 0 || x > plotW || displayCandles.length === 0) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.min(displayCandles.length - 1, Math.max(0, Math.floor(x / stepX)));
    setHoverIdx(idx);
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    updateHoverFromClientX(e.clientX, e.currentTarget.getBoundingClientRect());
  };

  const handleTouch = (e: React.TouchEvent<SVGSVGElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    updateHoverFromClientX(touch.clientX, e.currentTarget.getBoundingClientRect());
  };

  return (
    <div className="w-full select-none">
      {/* Toolbar */}
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 border-b border-white/[0.07]">
          <div className="flex flex-wrap items-center gap-1">
            {timeframes.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onTimeframeChange?.(tf)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  timeframe === tf
                    ? 'bg-white/[0.12] text-[#F8FAFC]'
                    : 'text-[#848E9C] hover:text-[#EAECEF] hover:bg-white/[0.04]'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setShowEMA((v) => !v)}
              className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                showEMA ? 'text-[#F0B90B] bg-[#F0B90B]/10' : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              EMA 9/21
            </button>
            <button
              type="button"
              onClick={() => setShowSMA((v) => !v)}
              className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                showSMA ? 'text-[#FB923C] bg-[#FB923C]/10' : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              SMA 20/50
            </button>
            <button
              type="button"
              onClick={() => setShowVwap((v) => !v)}
              className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                showVwap ? 'text-[#22D3EE] bg-[#22D3EE]/10' : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              VWAP
            </button>
            <button
              type="button"
              onClick={() => setShowBB((v) => !v)}
              className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                showBB ? 'text-[#38BDF8] bg-[#38BDF8]/10' : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              Bollinger
            </button>
            {liveCountdown && lastCandle && (
              <span className="ml-1 pl-2 border-l border-white/[0.08] font-mono text-[11px] tabular-nums text-[#9DA7B5] whitespace-nowrap">
                Bar close{' '}
                <span className="text-[#F8FAFC]">
                  {formatCountdownMs(
                    (lastCandle.closeTime ?? lastCandle.time + (TIMEFRAME_MS[timeframe] ?? 60_000)) -
                      (nowTick + clockOffsetMs)
                  )}
                </span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Active OHLCV strip */}
      {activeCandle && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pt-2 pb-1 text-[11px] font-mono tabular-nums text-[#848E9C]">
          <span>{activeCandle.label}</span>
          <span>
            O <span className="text-[#EAECEF]">{formatPrice(activeCandle.open, decimals)}</span>
          </span>
          <span>
            H <span className="text-[#0ECB81]">{formatPrice(activeCandle.high, decimals)}</span>
          </span>
          <span>
            L <span className="text-[#F6465D]">{formatPrice(activeCandle.low, decimals)}</span>
          </span>
          <span>
            C{' '}
            <span className={activeCandle.close >= activeCandle.open ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
              {formatPrice(activeCandle.close, decimals)}
            </span>
          </span>
          {!compact && (
            <span>
              V <span className="text-[#CBD5E1]">{activeCandle.volume.toLocaleString('en-US', { maximumFractionDigits: 2 })}</span>
            </span>
          )}
          {showEMA && !compact && (
            <>
              <span className="text-[#F0B90B]">
                EMA9 {formatPrice(ema9[hoverIdx ?? displayCandles.length - 1] ?? 0, decimals)}
              </span>
              <span className="text-[#A78BFA]">
                EMA21 {formatPrice(ema21[hoverIdx ?? displayCandles.length - 1] ?? 0, decimals)}
              </span>
            </>
          )}
          {showSMA && !compact && (
            <>
              <span className="text-[#FB923C]">
                SMA20 {formatPrice(sma20[hoverIdx ?? displayCandles.length - 1] ?? 0, decimals)}
              </span>
              <span className="text-[#CBD5E1]">
                SMA50 {formatPrice(sma50[hoverIdx ?? displayCandles.length - 1] ?? 0, decimals)}
              </span>
            </>
          )}
          {showBB && !compact && (
            <span className="text-[#38BDF8]">
              BB {formatPrice(bb.upper[hoverIdx ?? displayCandles.length - 1] ?? 0, decimals)} /{' '}
              {formatPrice(bb.lower[hoverIdx ?? displayCandles.length - 1] ?? 0, decimals)}
            </span>
          )}
          {showVwap && !compact && (
            <span className="text-[#22D3EE]">
              VWAP {formatPrice(vwap[hoverIdx ?? displayCandles.length - 1] ?? 0, decimals)}
            </span>
          )}
        </div>
      )}

      {/* SVG Canvas */}
      <div ref={containerRef} className="w-full overflow-hidden">
        <svg
          width={width}
          height={height}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
          onTouchStart={handleTouch}
          onTouchMove={handleTouch}
          onTouchEnd={() => setHoverIdx(null)}
          className="block cursor-crosshair touch-pan-y"
        >
          {/* Horizontal grid lines */}
          {yTicks.map((tick, i) => {
            const y = priceToY(tick);
            return (
              <g key={i}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={padLeft + plotW}
                  y2={y}
                  stroke="rgba(255,255,255,0.05)"
                  strokeWidth={1}
                />
                <text
                  x={padLeft + plotW + 6}
                  y={y + 3.5}
                  fill="#6E7785"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {formatPrice(tick, decimals)}
                </text>
              </g>
            );
          })}

          {/* Volume separator */}
          <line
            x1={padLeft}
            y1={volTop - 4}
            x2={padLeft + plotW}
            y2={volTop - 4}
            stroke="rgba(255,255,255,0.05)"
          />

          {/* Bollinger Bands */}
          {showBB && bbFillPath && (
            <g>
              <path d={bbFillPath} fill="rgba(56, 189, 248, 0.06)" />
              <path d={buildPath(bb.upper)} fill="none" stroke="rgba(56, 189, 248, 0.45)" strokeWidth={1} />
              <path d={buildPath(bb.lower)} fill="none" stroke="rgba(56, 189, 248, 0.45)" strokeWidth={1} />
              <path
                d={buildPath(bb.middle)}
                fill="none"
                stroke="rgba(56, 189, 248, 0.25)"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
            </g>
          )}

          {/* Candles + volume bars */}
          {displayCandles.map((c, i) => {
            const xCenter = padLeft + i * stepX + stepX / 2;
            const isUp = c.close >= c.open;
            const color = isUp ? '#0ECB81' : '#F6465D';
            const yHigh = priceToY(c.high);
            const yLow = priceToY(c.low);
            const yOpen = priceToY(c.open);
            const yClose = priceToY(c.close);
            const bodyTop = Math.min(yOpen, yClose);
            const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
            const vH = (c.volume / maxVol) * volHeight;
            const isHovered = hoverIdx === i;

            return (
              <g key={i}>
                {isHovered && (
                  <rect
                    x={padLeft + i * stepX}
                    y={padTop}
                    width={stepX}
                    height={plotH + volHeight + 8}
                    fill="rgba(255,255,255,0.04)"
                  />
                )}
                {/* Wick */}
                <line x1={xCenter} y1={yHigh} x2={xCenter} y2={yLow} stroke={color} strokeWidth={1.1} />
                {/* Body */}
                <rect
                  x={xCenter - candleW / 2}
                  y={bodyTop}
                  width={candleW}
                  height={bodyH}
                  fill={color}
                  rx={0.5}
                />
                {/* Volume */}
                <rect
                  x={xCenter - candleW / 2}
                  y={volTop + volHeight - vH}
                  width={candleW}
                  height={Math.max(1, vH)}
                  fill={isUp ? 'rgba(14, 203, 129, 0.28)' : 'rgba(246, 70, 93, 0.28)'}
                />
              </g>
            );
          })}

          {/* EMA, SMA & VWAP Lines */}
          {showEMA && displayCandles.length > 2 && (
            <g>
              <path d={buildPath(ema9)} fill="none" stroke="#F0B90B" strokeWidth={1.4} />
              <path d={buildPath(ema21)} fill="none" stroke="#A78BFA" strokeWidth={1.3} opacity={0.85} />
            </g>
          )}
          {showSMA && displayCandles.length > 2 && (
            <g>
              <path d={buildPath(sma20)} fill="none" stroke="#FB923C" strokeWidth={1.25} opacity={0.9} />
              <path
                d={buildPath(sma50)}
                fill="none"
                stroke="#E2E8F0"
                strokeWidth={1.15}
                strokeDasharray="5 3"
                opacity={0.75}
              />
            </g>
          )}
          {showVwap && displayCandles.length > 2 && (
            <path
              d={buildPath(vwap)}
              fill="none"
              stroke="#22D3EE"
              strokeWidth={1.35}
              strokeDasharray="4 2"
              opacity={0.9}
            />
          )}

          {/* Custom horizontal price lines (Entry / Liq / TP / SL) */}
          {priceLines.map((pl, idx) => {
            if (pl.price < minP || pl.price > maxP) return null;
            const y = priceToY(pl.price);
            return (
              <g key={`${pl.label}-${idx}`}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={padLeft + plotW}
                  y2={y}
                  stroke={pl.color}
                  strokeWidth={1.1}
                  strokeDasharray={pl.dashed === false ? undefined : '4 3'}
                />
                <rect x={padLeft + 4} y={y - 14} width={Math.max(66, pl.label.length * 6.5)} height={14} rx={2} fill="#0B0E13" fillOpacity={0.9} stroke={pl.color} strokeWidth={0.6} />
                <text
                  x={padLeft + 8}
                  y={y - 4}
                  fill={pl.color}
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight={500}
                >
                  {pl.label}
                </text>
              </g>
            );
          })}

          {/* Live price dashed reference line & axis tag */}
          {lastCandle && (
            <g>
              <line
                x1={padLeft}
                y1={priceToY(lastPrice)}
                x2={padLeft + plotW}
                y2={priceToY(lastPrice)}
                stroke={lastIsUp ? '#0ECB81' : '#F6465D'}
                strokeWidth={0.9}
                strokeDasharray="2 3"
              />
              <rect
                x={padLeft + plotW + 1}
                y={priceToY(lastPrice) - 8.5}
                width={padRight - 3}
                height={17}
                rx={2}
                fill={lastIsUp ? '#0ECB81' : '#F6465D'}
              />
              <text
                x={padLeft + plotW + 5}
                y={priceToY(lastPrice) + 3}
                fill="#06070A"
                fontSize="9.5"
                fontWeight={600}
                fontFamily="JetBrains Mono, monospace"
              >
                {formatPrice(lastPrice, decimals)}
              </text>
            </g>
          )}

          {/* Hover crosshair */}
          {hoverIdx !== null && displayCandles[hoverIdx] && (
            <g pointerEvents="none">
              <line
                x1={padLeft + hoverIdx * stepX + stepX / 2}
                y1={padTop}
                x2={padLeft + hoverIdx * stepX + stepX / 2}
                y2={volTop + volHeight}
                stroke="rgba(255,255,255,0.22)"
                strokeDasharray="3 3"
              />
              <line
                x1={padLeft}
                y1={priceToY(displayCandles[hoverIdx].close)}
                x2={padLeft + plotW}
                y2={priceToY(displayCandles[hoverIdx].close)}
                stroke="rgba(255,255,255,0.18)"
                strokeDasharray="3 3"
              />
            </g>
          )}

          {/* X-axis timestamps */}
          {displayCandles.map((c, i) => {
            const stride = Math.max(6, Math.floor(displayCandles.length / (compact ? 4 : 7)));
            if (i % stride !== 0 && i !== displayCandles.length - 1) return null;
            const x = padLeft + i * stepX + stepX / 2;
            return (
              <text
                key={`t-${i}`}
                x={x}
                y={height - 7}
                textAnchor="middle"
                fill="#6E7785"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {c.label}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
});
CandlestickChart.displayName = 'CandlestickChart';
