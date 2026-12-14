import type { Candle } from '../types/trading';
import {
  type BinanceEnv,
  type BinanceMarket,
  type LiveMarketTicker,
  type LiveOrderBookSnapshot,
  binanceApi,
} from '../services/binanceClient';
import { formatCandleLabel } from '../utils/format';

/**
 * Market-Data Collection Layer.
 * Implements a provider-agnostic adapter contract so upstream feeds (Binance,
 * additional exchanges, or broker data APIs) can be upgraded without changing
 * calculations or React components.
 */

export interface MarketDataFeedAdapter {
  readonly id: string;
  readonly label: string;
  fetchTickers: (symbols: string[]) => Promise<
    | { ok: true; tickers: LiveMarketTicker[]; env: BinanceEnv; fetchedAt: number }
    | { ok: false; error: string }
  >;
  fetchLocalCandles: (params: {
    symbol: string;
    timeframe: string;
    limit?: number;
    market?: BinanceMarket;
  }) => Promise<{ ok: true; candles: Candle[]; env: BinanceEnv; fetchedAt: number } | { ok: false; error: string }>;
  fetchOrderBook: (params: {
    symbol: string;
    limit?: number;
    market?: BinanceMarket;
  }) => Promise<{ ok: true; book: LiveOrderBookSnapshot } | { ok: false; error: string }>;
}

export const binanceMarketDataAdapter: MarketDataFeedAdapter = {
  id: 'binance-rest-proxy',
  label: 'Binance Live REST Feed (Server-Cached)',

  async fetchTickers(symbols: string[]) {
    const res = await binanceApi.getMarkets(symbols);
    if (!res.ok) return { ok: false, error: res.error };
    if (!Array.isArray(res.data?.tickers)) {
      return { ok: false, error: 'Malformed market tickers payload from proxy.' };
    }
    return {
      ok: true,
      tickers: res.data.tickers,
      env: res.data.env === 'mainnet' ? 'mainnet' : res.data.env === 'testnet' ? 'testnet' : 'demo',
      fetchedAt: typeof res.data.fetchedAt === 'number' ? res.data.fetchedAt : Date.now(),
    };
  },

  async fetchLocalCandles({ symbol, timeframe, limit = 64, market = 'SPOT' }) {
    const cleanSym = symbol.trim().toUpperCase();
    const tfLower = timeframe.trim().toLowerCase();
    const res = await binanceApi.getKlines(cleanSym, tfLower, limit, market);
    if (!res.ok) return { ok: false, error: res.error };
    if (!Array.isArray(res.data?.klines)) {
      return { ok: false, error: 'Malformed klines payload from proxy.' };
    }
    const candles: Candle[] = res.data.klines
      .filter(
        (k) =>
          k &&
          typeof k.time === 'number' &&
          Number.isFinite(k.open) &&
          Number.isFinite(k.high) &&
          Number.isFinite(k.low) &&
          Number.isFinite(k.close)
      )
      .map((k) => ({
        time: k.time,
        closeTime: k.closeTime,
        label: formatCandleLabel(k.time, timeframe),
        open: k.open,
        high: k.high,
        low: k.low,
        close: k.close,
        volume: Number.isFinite(k.volume) ? k.volume : 0,
        quoteVolume: Number.isFinite(k.quoteVolume) ? k.quoteVolume : undefined,
        tradesCount: Number.isFinite(k.tradesCount) ? k.tradesCount : undefined,
        takerBuyVolume: Number.isFinite(k.takerBuyVolume) ? k.takerBuyVolume : undefined,
      }));
    return {
      ok: true,
      candles,
      env: res.data.env === 'mainnet' ? 'mainnet' : res.data.env === 'testnet' ? 'testnet' : 'demo',
      fetchedAt: typeof res.data.fetchedAt === 'number' ? res.data.fetchedAt : Date.now(),
    };
  },

  async fetchOrderBook({ symbol, limit = 10, market = 'SPOT' }) {
    const res = await binanceApi.getDepth(symbol.trim().toUpperCase(), limit, market);
    if (!res.ok) return { ok: false, error: res.error };
    if (!Array.isArray(res.data?.bids) || !Array.isArray(res.data?.asks)) {
      return { ok: false, error: 'Malformed order book payload from proxy.' };
    }
    return { ok: true, book: res.data };
  },
};

export async function fetchLiveTerminalFeed(params: {
  symbol: string;
  timeframe: string;
  limit?: number;
  market?: BinanceMarket;
}) {
  const cleanSym = params.symbol.trim().toUpperCase();
  const tfLower = params.timeframe.trim().toLowerCase();
  const res = await binanceApi.getLiveFeed(cleanSym, tfLower, params.limit ?? 60, params.market ?? 'SPOT');
  if (!res.ok) return { ok: false as const, error: res.error };
  const data = res.data;
  if (!data || !data.ticker || !Array.isArray(data.klines)) {
    return { ok: false as const, error: 'Malformed live feed payload.' };
  }
  const candles: Candle[] = data.klines
    .filter(
      (k) =>
        k &&
        typeof k.time === 'number' &&
        Number.isFinite(k.open) &&
        Number.isFinite(k.high) &&
        Number.isFinite(k.low) &&
        Number.isFinite(k.close)
    )
    .map((k) => ({
      time: k.time,
      closeTime: k.closeTime,
      label: formatCandleLabel(k.time, params.timeframe),
      open: k.open,
      high: k.high,
      low: k.low,
      close: k.close,
      volume: Number.isFinite(k.volume) ? k.volume : 0,
      quoteVolume: Number.isFinite(k.quoteVolume) ? k.quoteVolume : undefined,
      tradesCount: Number.isFinite(k.tradesCount) ? k.tradesCount : undefined,
      takerBuyVolume: Number.isFinite(k.takerBuyVolume) ? k.takerBuyVolume : undefined,
    }));
  return {
    ok: true as const,
    snapshot: data,
    candles,
  };
}
