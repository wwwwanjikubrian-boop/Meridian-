import React, { useEffect, useMemo, useState } from 'react';
import {
  BinanceMarket,
  LiveOrderBookSnapshot,
  SseSymbolTickPayload,
  binanceApi,
} from '../services/binanceClient';
import { formatPrice } from '../utils/format';

interface OrderBookProps {
  price: number;
  baseSymbol: string;
  decimals: number;
  rows?: number;
  binanceSymbol?: string;
  market?: BinanceMarket;
  onSelectPrice?: (price: number) => void;
}

export const OrderBook: React.FC<OrderBookProps> = ({
  price,
  baseSymbol,
  decimals,
  rows = 8,
  binanceSymbol,
  market = 'SPOT',
  onSelectPrice,
}) => {
  const [liveBook, setLiveBook] = useState<LiveOrderBookSnapshot | null>(null);

  useEffect(() => {
    if (!binanceSymbol) {
      setLiveBook(null);
      return;
    }
    let cancelled = false;
    let sseOpen = false;
    const limit = rows <= 5 ? 5 : rows <= 10 ? 10 : 20;

    const pull = async () => {
      try {
        if (typeof document !== 'undefined' && document.hidden) return;
        const res = await binanceApi.getDepth(binanceSymbol, limit, market);
        if (
          !cancelled &&
          res.ok &&
          Array.isArray(res.data?.bids) &&
          Array.isArray(res.data?.asks) &&
          res.data.bids.length > 0 &&
          res.data.asks.length > 0
        ) {
          setLiveBook(res.data);
        }
      } catch {
        // Transient restart/network hiccup: keep previous order book snapshot until next tick
      }
    };

    // Instant initial snapshot hydration
    void pull();

    // Real-time 250ms L2 depth stream via server WebSocket -> SSE relay (for top-10 rows)
    let es: EventSource | null = null;
    if (rows <= 10 && typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      try {
        const q = new URLSearchParams({
          symbol: binanceSymbol,
          market,
          interval: '1m',
        });
        es = new EventSource(`/api/binance/stream/symbol?${q.toString()}`);

        const handleFrame = (event: Event) => {
          if (cancelled) return;
          if (typeof document !== 'undefined' && document.hidden) return;
          const msg = event as MessageEvent<string>;
          if (!msg.data) return;
          try {
            const payload = JSON.parse(msg.data) as SseSymbolTickPayload;
            sseOpen = true;
            if (
              payload.book &&
              Array.isArray(payload.book.bids) &&
              Array.isArray(payload.book.asks) &&
              payload.book.bids.length > 0 &&
              payload.book.asks.length > 0
            ) {
              setLiveBook({
                symbol: payload.symbol,
                market: payload.market,
                env: payload.env,
                fetchedAt: payload.fetchedAt,
                bids: payload.book.bids,
                asks: payload.book.asks,
              });
            }
          } catch {
            // ignore malformed frame
          }
        };

        es.onopen = () => {
          sseOpen = true;
        };
        es.addEventListener('init', handleFrame);
        es.addEventListener('tick', handleFrame);
        es.onerror = () => {
          sseOpen = false;
        };
      } catch {
        sseOpen = false;
      }
    }

    // Automatic sub-second (750ms) REST fallback only while SSE is unavailable (or when >10 rows requested)
    const timer = window.setInterval(() => {
      if (!sseOpen || rows > 10) {
        void pull();
      }
    }, 750);

    return () => {
      cancelled = true;
      sseOpen = false;
      window.clearInterval(timer);
      if (es) {
        try {
          es.close();
        } catch {
          // ignore
        }
      }
    };
  }, [binanceSymbol, market, rows]);

  const isLive = Boolean(liveBook && liveBook.symbol === binanceSymbol);

  const { asks, bids, spread, spreadPct, maxTotal } = useMemo(() => {
    if (liveBook && liveBook.symbol === binanceSymbol && liveBook.asks.length > 0 && liveBook.bids.length > 0) {
      const qtyDec = price > 1000 ? 4 : price > 50 ? 2 : 1;
      const asksList: Array<{ price: number; qty: number; total: number }> = [];
      const bidsList: Array<{ price: number; qty: number; total: number }> = [];
      let cumAsk = 0;
      let cumBid = 0;

      for (const a of liveBook.asks.slice(0, rows)) {
        cumAsk += a.qty;
        asksList.push({
          price: a.price,
          qty: Number(a.qty.toFixed(qtyDec)),
          total: Number(cumAsk.toFixed(qtyDec)),
        });
      }
      for (const b of liveBook.bids.slice(0, rows)) {
        cumBid += b.qty;
        bidsList.push({
          price: b.price,
          qty: Number(b.qty.toFixed(qtyDec)),
          total: Number(cumBid.toFixed(qtyDec)),
        });
      }

      const bestAsk = asksList[0]?.price ?? price;
      const bestBid = bidsList[0]?.price ?? price;
      const sp = Math.max(0, bestAsk - bestBid);
      const mid = (bestAsk + bestBid) / 2 || price;
      return {
        asks: asksList.reverse(),
        bids: bidsList,
        spread: sp,
        spreadPct: mid > 0 ? (sp / mid) * 100 : 0,
        maxTotal: Math.max(cumAsk, cumBid, 0.0001),
      };
    }

    const step = Math.max(10 ** -decimals, price * 0.00018);
    const seedBase = Math.floor(price * 10) % 97;

    const asksList: Array<{ price: number; qty: number; total: number }> = [];
    const bidsList: Array<{ price: number; qty: number; total: number }> = [];

    let cumAsk = 0;
    let cumBid = 0;
    const baseScale = price > 10000 ? 0.45 : price > 500 ? 4.2 : price > 20 ? 68 : 2400;

    for (let i = 1; i <= rows; i++) {
      const aQty = Number(
        (baseScale * (0.28 + (((seedBase + i * 17) % 19) / 19) * 1.45)).toFixed(price > 1000 ? 3 : 2)
      );
      cumAsk += aQty;
      asksList.push({
        price: Number((price + step * i).toFixed(decimals)),
        qty: aQty,
        total: Number(cumAsk.toFixed(price > 1000 ? 3 : 1)),
      });

      const bQty = Number(
        (baseScale * (0.3 + (((seedBase + i * 23) % 17) / 17) * 1.5)).toFixed(price > 1000 ? 3 : 2)
      );
      cumBid += bQty;
      bidsList.push({
        price: Number(Math.max(step, price - step * i).toFixed(decimals)),
        qty: bQty,
        total: Number(cumBid.toFixed(price > 1000 ? 3 : 1)),
      });
    }

    const bestAsk = asksList[0]?.price ?? price;
    const bestBid = bidsList[0]?.price ?? price;
    const sp = bestAsk - bestBid;
    return {
      asks: asksList.reverse(),
      bids: bidsList,
      spread: sp,
      spreadPct: price > 0 ? (sp / price) * 100 : 0,
      maxTotal: Math.max(cumAsk, cumBid, 1),
    };
  }, [liveBook, binanceSymbol, price, decimals, rows]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.07]">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[#EAECEF]">Order Book</span>
          {isLive && (
            <span className="text-[10px] font-mono text-[#0ECB81]">Binance L2</span>
          )}
        </div>
        <span className="text-[11px] font-mono tabular-nums text-[#848E9C]">
          Spread {spreadPct.toFixed(3)}%
        </span>
      </div>

      <div className="grid grid-cols-3 px-3.5 py-1.5 text-[11px] text-[#6E7785] border-b border-white/[0.05]">
        <span>Price (USDT)</span>
        <span className="text-right">Size ({baseSymbol})</span>
        <span className="text-right">Total</span>
      </div>

      {/* Asks */}
      <div className="flex-1 flex flex-col justify-end py-1">
        {asks.map((row, idx) => {
          const depthPct = Math.min(100, (row.total / maxTotal) * 100);
          return (
            <button
              key={`a-${idx}`}
              type="button"
              onClick={() => onSelectPrice?.(row.price)}
              className="relative grid grid-cols-3 px-3.5 py-[3px] text-[11px] font-mono tabular-nums hover:bg-white/[0.05] text-left cursor-pointer"
            >
              <span
                className="absolute right-0 top-0 bottom-0 bg-[#F6465D]/[0.12] pointer-events-none"
                style={{ width: `${depthPct}%` }}
              />
              <span className="relative text-[#F6465D]">{formatPrice(row.price, decimals)}</span>
              <span className="relative text-right text-[#EAECEF]">{row.qty}</span>
              <span className="relative text-right text-[#848E9C]">{row.total}</span>
            </button>
          );
        })}
      </div>

      {/* Mid price */}
      <div className="flex items-center justify-between px-3.5 py-2 border-y border-white/[0.07] bg-white/[0.02]">
        <span className="text-sm font-mono font-semibold tabular-nums text-[#0ECB81]">
          {formatPrice(price, decimals)}
        </span>
        <span className="text-[11px] font-mono tabular-nums text-[#848E9C]">
          Δ {formatPrice(spread, decimals)}
        </span>
      </div>

      {/* Bids */}
      <div className="flex-1 py-1">
        {bids.map((row, idx) => {
          const depthPct = Math.min(100, (row.total / maxTotal) * 100);
          return (
            <button
              key={`b-${idx}`}
              type="button"
              onClick={() => onSelectPrice?.(row.price)}
              className="relative grid grid-cols-3 px-3.5 py-[3px] text-[11px] font-mono tabular-nums hover:bg-white/[0.05] text-left cursor-pointer"
            >
              <span
                className="absolute right-0 top-0 bottom-0 bg-[#0ECB81]/[0.12] pointer-events-none"
                style={{ width: `${depthPct}%` }}
              />
              <span className="relative text-[#0ECB81]">{formatPrice(row.price, decimals)}</span>
              <span className="relative text-right text-[#EAECEF]">{row.qty}</span>
              <span className="relative text-right text-[#848E9C]">{row.total}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
