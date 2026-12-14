import { StockAsset } from '../types/trading';
import { KES_PER_USDT } from './format';

export interface QuarterlyFinancial {
  quarter: string;
  revenue: number; // USD billions for US, KSh billions for NSE
  netIncome: number;
}

export interface EtfTopHolding {
  symbol: string;
  name: string;
  weightPct: number;
}

export interface AnalystBreakdown {
  strongBuy: number;
  buy: number;
  hold: number;
  sell: number;
}

export interface EquityFundamentalProfile {
  symbol: string;
  summary: string;
  // Equity fundamentals
  forwardPe?: number;
  pbRatio?: number;
  psRatio?: number;
  epsTtm?: number;
  roePct?: number;
  grossMarginPct?: number;
  netMarginPct?: number;
  revGrowthYoYPct?: number;
  debtToEquity?: number;
  fcfYieldPct?: number;
  payoutRatioPct?: number;
  nextEventLabel: string;
  nextEventDate: string;
  dividendFrequency: 'Quarterly' | 'Semi-Annual' | 'Annual' | 'Monthly' | 'None';
  revenueUnitLabel?: string; // e.g. '$B' or 'KSh B'
  quarterly?: QuarterlyFinancial[];
  // ETF-specific metadata
  trackingIndex?: string;
  holdingsCount?: number;
  return1YPct?: number;
  return3YPct?: number;
  return5YPct?: number;
  topHoldings?: EtfTopHolding[];
  // Analyst consensus votes
  analystVotes: AnalystBreakdown;
  // Qualitative checkpoints
  bullDrivers: string[];
  riskFactors: string[];
}

export interface FundamentalScorecard {
  total: number; // 0-100
  grade: 'A+' | 'A' | 'B+' | 'B' | 'C+' | 'C' | 'D';
  pillars: Array<{ label: string; score: number; detail: string }>;
  verdict: 'High Quality' | 'Attractive' | 'Balanced' | 'Richly Valued' | 'Speculative';
}

export interface WatchlistEquityNote {
  symbol: string;
  targetEntry?: number;
  thesis: string;
  updatedAt: number;
}

const WATCHLIST_NOTES_KEY = 'tup_equity_watchlist_notes_v1';
const NSE_ENABLED_KEY = 'tup_equity_nse_enabled_v1';

export function isNseAsset(asset: Pick<StockAsset, 'market' | 'currency' | 'exchange'> | undefined): boolean {
  if (!asset) return false;
  return asset.market === 'NSE' || asset.currency === 'KES' || asset.exchange === 'NSE';
}

export function getEquityMarket(asset: Pick<StockAsset, 'market' | 'currency' | 'exchange'> | undefined): 'US' | 'NSE' {
  return isNseAsset(asset) ? 'NSE' : 'US';
}

export function equityFxToUsd(asset: Pick<StockAsset, 'market' | 'currency' | 'exchange'> | undefined): number {
  return isNseAsset(asset) ? 1 / KES_PER_USDT : 1;
}

export function formatEquityPrice(
  price: number,
  asset: Pick<StockAsset, 'market' | 'currency' | 'exchange'> | undefined,
  decimals = 2
): string {
  const safe = Number.isFinite(price) ? price : 0;
  if (isNseAsset(asset)) {
    return `KSh ${safe.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`;
  }
  return `$${safe.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatEquityShortPrice(
  price: number,
  asset: Pick<StockAsset, 'market' | 'currency' | 'exchange'> | undefined
): string {
  const safe = Number.isFinite(price) ? price : 0;
  const dec = safe < 20 ? 2 : 0;
  return formatEquityPrice(safe, asset, dec);
}

export function loadNseEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(NSE_ENABLED_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function saveNseEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NSE_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function loadWatchlistNotes(): Record<string, WatchlistEquityNote> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(WATCHLIST_NOTES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, WatchlistEquityNote> = {};
    for (const [sym, val] of Object.entries(parsed)) {
      if (!val || typeof val !== 'object') continue;
      const rec = val as Partial<WatchlistEquityNote>;
      const thesis = typeof rec.thesis === 'string' ? rec.thesis.slice(0, 180) : '';
      const targetEntry =
        typeof rec.targetEntry === 'number' && Number.isFinite(rec.targetEntry) && rec.targetEntry > 0
          ? rec.targetEntry
          : undefined;
      out[sym] = {
        symbol: sym,
        thesis,
        targetEntry,
        updatedAt: typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : Date.now(),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveWatchlistNotes(notes: Record<string, WatchlistEquityNote>): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.entries(notes).slice(0, 80);
    window.localStorage.setItem(WATCHLIST_NOTES_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage failures
  }
}

export const EQUITY_FUNDAMENTALS: Record<string, EquityFundamentalProfile> = {
  // === US STOCKS ===
  NVDA: {
    symbol: 'NVDA',
    summary: 'Accelerated data-center compute, GPU platforms, and CUDA networking software leader.',
    forwardPe: 34.2,
    pbRatio: 52.8,
    psRatio: 28.4,
    epsTtm: 2.8,
    roePct: 118.4,
    grossMarginPct: 75.1,
    netMarginPct: 55.6,
    revGrowthYoYPct: 93.6,
    debtToEquity: 0.17,
    fcfYieldPct: 1.9,
    payoutRatioPct: 1.4,
    nextEventLabel: 'Next Earnings',
    nextEventDate: 'Feb 25',
    dividendFrequency: 'Quarterly',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 26.0, netIncome: 14.9 },
      { quarter: 'Q2', revenue: 30.0, netIncome: 16.6 },
      { quarter: 'Q3', revenue: 35.1, netIncome: 19.3 },
      { quarter: 'Q4E', revenue: 38.4, netIncome: 21.1 },
    ],
    analystVotes: { strongBuy: 38, buy: 19, hold: 5, sell: 1 },
    bullDrivers: ['Hyperscaler data-center capex momentum', '75% gross margin with CUDA ecosystem lock-in'],
    riskFactors: ['High multiple sensitive to capex slowdown', 'Export restrictions on advanced silicon'],
  },
  AAPL: {
    symbol: 'AAPL',
    summary: 'Global consumer hardware ecosystem reinforced by recurring high-margin Services revenue.',
    forwardPe: 30.4,
    pbRatio: 58.1,
    psRatio: 9.2,
    epsTtm: 6.48,
    roePct: 152.0,
    grossMarginPct: 46.2,
    netMarginPct: 24.0,
    revGrowthYoYPct: 6.1,
    debtToEquity: 1.87,
    fcfYieldPct: 3.1,
    payoutRatioPct: 15.6,
    nextEventLabel: 'Next Earnings',
    nextEventDate: 'Jan 30',
    dividendFrequency: 'Quarterly',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 90.8, netIncome: 23.6 },
      { quarter: 'Q2', revenue: 85.8, netIncome: 21.4 },
      { quarter: 'Q3', revenue: 94.9, netIncome: 24.9 },
      { quarter: 'Q4E', revenue: 124.2, netIncome: 35.8 },
    ],
    analystVotes: { strongBuy: 18, buy: 14, hold: 11, sell: 3 },
    bullDrivers: ['Services gross margin >73% growing double digits', 'Consistent buyback & dividend support'],
    riskFactors: ['Hardware upgrade cycle elasticity', 'Greater China competitive pressure'],
  },
  MSFT: {
    symbol: 'MSFT',
    summary: 'Enterprise cloud (Azure), productivity SaaS (M365), and enterprise infrastructure titan.',
    forwardPe: 29.8,
    pbRatio: 11.4,
    psRatio: 12.6,
    epsTtm: 12.5,
    roePct: 35.6,
    grossMarginPct: 69.8,
    netMarginPct: 35.9,
    revGrowthYoYPct: 16.0,
    debtToEquity: 0.34,
    fcfYieldPct: 2.4,
    payoutRatioPct: 24.8,
    nextEventLabel: 'Ex-Dividend',
    nextEventDate: 'Feb 19',
    dividendFrequency: 'Quarterly',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 61.9, netIncome: 21.9 },
      { quarter: 'Q2', revenue: 64.7, netIncome: 22.0 },
      { quarter: 'Q3', revenue: 65.6, netIncome: 24.7 },
      { quarter: 'Q4E', revenue: 68.9, netIncome: 25.4 },
    ],
    analystVotes: { strongBuy: 34, buy: 16, hold: 4, sell: 0 },
    bullDrivers: ['Azure cloud backlog and enterprise seat expansion', 'AAA balance sheet with low leverage'],
    riskFactors: ['Elevated data-center depreciation spend', 'Enterprise IT budget scrutiny'],
  },
  GOOGL: {
    symbol: 'GOOGL',
    summary: 'Digital search, YouTube media, Android ecosystem, and rapidly scaling Google Cloud.',
    forwardPe: 20.1,
    pbRatio: 7.2,
    psRatio: 6.7,
    epsTtm: 7.89,
    roePct: 32.1,
    grossMarginPct: 58.2,
    netMarginPct: 27.8,
    revGrowthYoYPct: 15.1,
    debtToEquity: 0.09,
    fcfYieldPct: 3.4,
    payoutRatioPct: 9.8,
    nextEventLabel: 'Next Earnings',
    nextEventDate: 'Feb 04',
    dividendFrequency: 'Quarterly',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 80.5, netIncome: 23.7 },
      { quarter: 'Q2', revenue: 84.7, netIncome: 23.6 },
      { quarter: 'Q3', revenue: 88.3, netIncome: 26.3 },
      { quarter: 'Q4E', revenue: 96.4, netIncome: 27.9 },
    ],
    analystVotes: { strongBuy: 30, buy: 18, hold: 7, sell: 0 },
    bullDrivers: ['Most reasonable P/E among mega-cap tech peers', 'Google Cloud operating margin inflection'],
    riskFactors: ['Antitrust regulatory overhang', 'Digital ad cyclicality during slowdowns'],
  },
  AMZN: {
    symbol: 'AMZN',
    summary: 'Global e-commerce logistics network paired with AWS cloud & high-margin advertising.',
    forwardPe: 35.6,
    pbRatio: 8.8,
    psRatio: 3.7,
    epsTtm: 4.72,
    roePct: 22.9,
    grossMarginPct: 48.4,
    netMarginPct: 8.1,
    revGrowthYoYPct: 11.2,
    debtToEquity: 0.56,
    fcfYieldPct: 2.3,
    payoutRatioPct: 0,
    nextEventLabel: 'Next Earnings',
    nextEventDate: 'Feb 06',
    dividendFrequency: 'None',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 143.3, netIncome: 10.4 },
      { quarter: 'Q2', revenue: 148.0, netIncome: 13.5 },
      { quarter: 'Q3', revenue: 158.9, netIncome: 15.3 },
      { quarter: 'Q4E', revenue: 186.5, netIncome: 17.9 },
    ],
    analystVotes: { strongBuy: 41, buy: 14, hold: 2, sell: 0 },
    bullDrivers: ['AWS acceleration and regional fulfillment leverage', 'Fast-growing high-margin ad business'],
    riskFactors: ['Heavy multi-year capital expenditure cycle', 'Consumer discretionary demand shifts'],
  },
  META: {
    symbol: 'META',
    summary: 'Global social platforms (Instagram, WhatsApp, Facebook) monetized via targeted digital ads.',
    forwardPe: 24.4,
    pbRatio: 9.4,
    psRatio: 9.8,
    epsTtm: 21.19,
    roePct: 36.1,
    grossMarginPct: 81.5,
    netMarginPct: 35.6,
    revGrowthYoYPct: 18.9,
    debtToEquity: 0.23,
    fcfYieldPct: 3.3,
    payoutRatioPct: 9.4,
    nextEventLabel: 'Next Earnings',
    nextEventDate: 'Jan 29',
    dividendFrequency: 'Quarterly',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 36.5, netIncome: 12.4 },
      { quarter: 'Q2', revenue: 39.1, netIncome: 13.5 },
      { quarter: 'Q3', revenue: 40.6, netIncome: 15.7 },
      { quarter: 'Q4E', revenue: 46.8, netIncome: 17.4 },
    ],
    analystVotes: { strongBuy: 35, buy: 14, hold: 5, sell: 2 },
    bullDrivers: ['81% gross margin with rising ad conversion yield', '3.29B daily active users across apps'],
    riskFactors: ['Reality Labs operating losses', 'Rising infrastructure capex outlook'],
  },
  TSLA: {
    symbol: 'TSLA',
    summary: 'Electric vehicles, utility-scale Megapack energy storage, and autonomous driving software.',
    forwardPe: 82.0,
    pbRatio: 16.2,
    psRatio: 11.7,
    epsTtm: 3.78,
    roePct: 18.4,
    grossMarginPct: 18.2,
    netMarginPct: 13.1,
    revGrowthYoYPct: 7.8,
    debtToEquity: 0.18,
    fcfYieldPct: 0.5,
    payoutRatioPct: 0,
    nextEventLabel: 'Deliveries / Q4',
    nextEventDate: 'Jan 28',
    dividendFrequency: 'None',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 21.3, netIncome: 1.1 },
      { quarter: 'Q2', revenue: 25.5, netIncome: 1.5 },
      { quarter: 'Q3', revenue: 25.2, netIncome: 2.2 },
      { quarter: 'Q4E', revenue: 27.1, netIncome: 2.4 },
    ],
    analystVotes: { strongBuy: 10, buy: 9, hold: 15, sell: 12 },
    bullDrivers: ['Energy storage margins >30% expanding rapidly', 'Global charging & autonomous optionality'],
    riskFactors: ['Auto price competition compressing margins', 'High valuation sensitivity (beta >2.0)'],
  },
  AMD: {
    symbol: 'AMD',
    summary: 'High-performance EPYC server CPUs, Instinct accelerators, and client Ryzen processors.',
    forwardPe: 27.8,
    pbRatio: 4.1,
    psRatio: 9.4,
    epsTtm: 3.45,
    roePct: 10.2,
    grossMarginPct: 53.6,
    netMarginPct: 14.5,
    revGrowthYoYPct: 17.6,
    debtToEquity: 0.04,
    fcfYieldPct: 1.4,
    payoutRatioPct: 0,
    nextEventLabel: 'Next Earnings',
    nextEventDate: 'Feb 03',
    dividendFrequency: 'None',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 5.5, netIncome: 0.8 },
      { quarter: 'Q2', revenue: 5.8, netIncome: 0.9 },
      { quarter: 'Q3', revenue: 6.8, netIncome: 1.2 },
      { quarter: 'Q4E', revenue: 7.5, netIncome: 1.5 },
    ],
    analystVotes: { strongBuy: 22, buy: 15, hold: 8, sell: 1 },
    bullDrivers: ['Server CPU market share gains vs legacy peers', 'Nearly debt-free balance sheet'],
    riskFactors: ['Embedded & gaming cyclicality', 'Intense data-center GPU competition'],
  },
  COIN: {
    symbol: 'COIN',
    summary: 'Regulated US crypto exchange, institutional custodian, and Base Layer-2 ecosystem operator.',
    forwardPe: 36.4,
    pbRatio: 8.6,
    psRatio: 13.5,
    epsTtm: 7.91,
    roePct: 24.8,
    grossMarginPct: 86.2,
    netMarginPct: 26.4,
    revGrowthYoYPct: 78.5,
    debtToEquity: 0.49,
    fcfYieldPct: 2.9,
    payoutRatioPct: 0,
    nextEventLabel: 'Next Earnings',
    nextEventDate: 'Feb 13',
    dividendFrequency: 'None',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 1.64, netIncome: 0.48 },
      { quarter: 'Q2', revenue: 1.45, netIncome: 0.36 },
      { quarter: 'Q3', revenue: 1.21, netIncome: 0.28 },
      { quarter: 'Q4E', revenue: 1.88, netIncome: 0.61 },
    ],
    analystVotes: { strongBuy: 9, buy: 7, hold: 9, sell: 3 },
    bullDrivers: ['Stablecoin & custody fee diversification', 'Direct beneficiary of crypto spot volume'],
    riskFactors: ['High beta tied to digital asset cycles', 'Fee compression from competing venues'],
  },
  LLY: {
    symbol: 'LLY',
    summary: 'Global pharmaceutical innovator leading metabolic, oncology, and immunology therapies.',
    forwardPe: 36.8,
    pbRatio: 54.0,
    psRatio: 18.9,
    epsTtm: 12.72,
    roePct: 71.5,
    grossMarginPct: 81.1,
    netMarginPct: 24.8,
    revGrowthYoYPct: 36.0,
    debtToEquity: 1.98,
    fcfYieldPct: 0.9,
    payoutRatioPct: 38.2,
    nextEventLabel: 'Ex-Dividend',
    nextEventDate: 'Feb 14',
    dividendFrequency: 'Quarterly',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 8.8, netIncome: 2.2 },
      { quarter: 'Q2', revenue: 11.3, netIncome: 3.0 },
      { quarter: 'Q3', revenue: 11.4, netIncome: 2.7 },
      { quarter: 'Q4E', revenue: 13.8, netIncome: 3.8 },
    ],
    analystVotes: { strongBuy: 19, buy: 7, hold: 3, sell: 1 },
    bullDrivers: ['Multi-year GLP-1 metabolic franchise runway', 'Defensive low-beta healthcare earnings'],
    riskFactors: ['Supply expansion execution & pricing pressure', 'Premium valuation multiple'],
  },
  JPM: {
    symbol: 'JPM',
    summary: 'Largest US money-center bank spanning retail banking, CIB, and global asset management.',
    forwardPe: 13.8,
    pbRatio: 2.1,
    psRatio: 3.9,
    epsTtm: 18.22,
    roePct: 17.4,
    grossMarginPct: 62.0,
    netMarginPct: 32.8,
    revGrowthYoYPct: 9.4,
    debtToEquity: 1.24,
    fcfYieldPct: 6.2,
    payoutRatioPct: 26.8,
    nextEventLabel: 'Next Earnings',
    nextEventDate: 'Jan 15',
    dividendFrequency: 'Quarterly',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 41.9, netIncome: 13.4 },
      { quarter: 'Q2', revenue: 50.2, netIncome: 18.1 },
      { quarter: 'Q3', revenue: 42.7, netIncome: 12.9 },
      { quarter: 'Q4E', revenue: 41.6, netIncome: 12.1 },
    ],
    analystVotes: { strongBuy: 14, buy: 10, hold: 7, sell: 0 },
    bullDrivers: ['Best-in-class 17%+ ROTCE & fortress CET1 capital', 'Reliable dividend growth & buybacks'],
    riskFactors: ['Net interest income sensitivity to rate cuts', 'Credit card & CRE cycle normalization'],
  },
  AVGO: {
    symbol: 'AVGO',
    summary: 'Custom silicon ASICs, high-speed optical networking, and VMware enterprise software.',
    forwardPe: 29.4,
    pbRatio: 13.2,
    psRatio: 15.8,
    epsTtm: 4.87,
    roePct: 38.4,
    grossMarginPct: 76.4,
    netMarginPct: 31.2,
    revGrowthYoYPct: 44.2,
    debtToEquity: 1.08,
    fcfYieldPct: 2.7,
    payoutRatioPct: 43.0,
    nextEventLabel: 'Ex-Dividend',
    nextEventDate: 'Dec 23',
    dividendFrequency: 'Quarterly',
    revenueUnitLabel: '$B',
    quarterly: [
      { quarter: 'Q1', revenue: 12.0, netIncome: 3.6 },
      { quarter: 'Q2', revenue: 12.5, netIncome: 3.8 },
      { quarter: 'Q3', revenue: 13.1, netIncome: 4.1 },
      { quarter: 'Q4E', revenue: 14.1, netIncome: 4.5 },
    ],
    analystVotes: { strongBuy: 26, buy: 9, hold: 3, sell: 0 },
    bullDrivers: ['Custom accelerator contracts + VMware recurring FCF', 'Strong 14-year dividend growth streak'],
    riskFactors: ['Customer concentration in top cloud buyers', 'Post-acquisition leverage integration'],
  },

  // === US ETFs ===
  SPY: {
    symbol: 'SPY',
    summary: 'Flagship S&P 500 index ETF with the deepest intraday equity & options liquidity globally.',
    trackingIndex: 'S&P 500 Index',
    holdingsCount: 503,
    return1YPct: 26.8,
    return3YPct: 10.9,
    return5YPct: 15.6,
    nextEventLabel: 'Quarterly Dist.',
    nextEventDate: 'Dec 20',
    dividendFrequency: 'Quarterly',
    topHoldings: [
      { symbol: 'AAPL', name: 'Apple Inc.', weightPct: 7.1 },
      { symbol: 'NVDA', name: 'NVIDIA Corp.', weightPct: 6.8 },
      { symbol: 'MSFT', name: 'Microsoft Corp.', weightPct: 6.3 },
      { symbol: 'AMZN', name: 'Amazon.com', weightPct: 3.9 },
      { symbol: 'META', name: 'Meta Platforms', weightPct: 2.6 },
    ],
    analystVotes: { strongBuy: 16, buy: 14, hold: 8, sell: 1 },
    bullDrivers: ['Broad 500-company US large-cap diversification', 'Tightest bid-ask spread in global ETFs'],
    riskFactors: ['Top-10 mega-cap weight >34%', 'Higher 0.09% ER vs VOO 0.03% for buy-and-hold'],
  },
  QQQ: {
    symbol: 'QQQ',
    summary: 'Tracks the 100 largest non-financial companies listed on NASDAQ, tilted to tech & innovation.',
    trackingIndex: 'Nasdaq-100 Index',
    holdingsCount: 101,
    return1YPct: 29.4,
    return3YPct: 12.1,
    return5YPct: 20.4,
    nextEventLabel: 'Quarterly Dist.',
    nextEventDate: 'Dec 23',
    dividendFrequency: 'Quarterly',
    topHoldings: [
      { symbol: 'AAPL', name: 'Apple Inc.', weightPct: 8.9 },
      { symbol: 'NVDA', name: 'NVIDIA Corp.', weightPct: 8.4 },
      { symbol: 'MSFT', name: 'Microsoft Corp.', weightPct: 7.9 },
      { symbol: 'AVGO', name: 'Broadcom Inc.', weightPct: 4.9 },
      { symbol: 'AMZN', name: 'Amazon.com', weightPct: 5.4 },
    ],
    analystVotes: { strongBuy: 21, buy: 12, hold: 5, sell: 1 },
    bullDrivers: ['Outsized secular earnings growth vs S&P 500', 'High liquidity for swing & core allocations'],
    riskFactors: ['51% technology sector concentration', 'Higher drawdown profile during rate spikes'],
  },
  VOO: {
    symbol: 'VOO',
    summary: 'Ultra-low-cost Vanguard S&P 500 tracker engineered for long-term compounding portfolios.',
    trackingIndex: 'S&P 500 Index',
    holdingsCount: 504,
    return1YPct: 27.0,
    return3YPct: 11.0,
    return5YPct: 15.7,
    nextEventLabel: 'Quarterly Dist.',
    nextEventDate: 'Dec 24',
    dividendFrequency: 'Quarterly',
    topHoldings: [
      { symbol: 'AAPL', name: 'Apple Inc.', weightPct: 7.1 },
      { symbol: 'NVDA', name: 'NVIDIA Corp.', weightPct: 6.8 },
      { symbol: 'MSFT', name: 'Microsoft Corp.', weightPct: 6.3 },
      { symbol: 'AMZN', name: 'Amazon.com', weightPct: 3.9 },
      { symbol: 'GOOGL', name: 'Alphabet Inc.', weightPct: 2.1 },
    ],
    analystVotes: { strongBuy: 24, buy: 10, hold: 3, sell: 0 },
    bullDrivers: ['Industry-low 0.03% expense ratio', 'Tax-efficient Vanguard index structure'],
    riskFactors: ['Full equity market beta (1.00)', 'Large-cap US valuation multiple above 10Y avg'],
  },
  IWM: {
    symbol: 'IWM',
    summary: 'Broad US small-cap benchmark capturing domestic cyclical, industrial, and regional bank names.',
    trackingIndex: 'Russell 2000 Index',
    holdingsCount: 1978,
    return1YPct: 19.2,
    return3YPct: 4.1,
    return5YPct: 9.2,
    nextEventLabel: 'Quarterly Dist.',
    nextEventDate: 'Dec 20',
    dividendFrequency: 'Quarterly',
    topHoldings: [
      { symbol: 'FTAI', name: 'FTAI Aviation', weightPct: 0.6 },
      { symbol: 'INSM', name: 'Insmed Inc.', weightPct: 0.5 },
      { symbol: 'SPRO', name: 'Sprouts Farmers', weightPct: 0.5 },
      { symbol: 'FN', name: 'Fabrinet', weightPct: 0.4 },
      { symbol: 'MLI', name: 'Mueller Industries', weightPct: 0.4 },
    ],
    analystVotes: { strongBuy: 7, buy: 10, hold: 12, sell: 3 },
    bullDrivers: ['Discounted P/E vs mega-cap S&P 500', 'Historically strong during rate-easing cycles'],
    riskFactors: ['Higher floating-rate debt sensitivity', 'Lower aggregate profitability than S&P 500'],
  },
  IBIT: {
    symbol: 'IBIT',
    summary: 'BlackRock spot Bitcoin ETF providing regulated brokerage exposure to BTC held in custody.',
    trackingIndex: 'CME CF Bitcoin Reference Rate',
    holdingsCount: 1,
    return1YPct: 112.4,
    return3YPct: 0,
    return5YPct: 0,
    nextEventLabel: 'Daily NAV Fix',
    nextEventDate: '16:00 ET',
    dividendFrequency: 'None',
    topHoldings: [{ symbol: 'BTC', name: 'Spot Bitcoin (Cold Custody)', weightPct: 100.0 }],
    analystVotes: { strongBuy: 14, buy: 8, hold: 4, sell: 2 },
    bullDrivers: ['Fastest-growing institutional ETF inflows', 'Seamless integration with brokerage accounts'],
    riskFactors: ['High underlying crypto volatility', 'No yield or dividend distribution'],
  },
  SCHD: {
    symbol: 'SCHD',
    summary: 'Quality US dividend-equity ETF screening 100 high-ROE, free-cash-flow dividend growers.',
    trackingIndex: 'Dow Jones U.S. Dividend 100',
    holdingsCount: 103,
    return1YPct: 16.4,
    return3YPct: 7.8,
    return5YPct: 12.1,
    nextEventLabel: 'Quarterly Dist.',
    nextEventDate: 'Dec 18',
    dividendFrequency: 'Quarterly',
    topHoldings: [
      { symbol: 'BMY', name: 'Bristol-Myers Squibb', weightPct: 4.5 },
      { symbol: 'BLK', name: 'BlackRock Inc.', weightPct: 4.3 },
      { symbol: 'HD', name: 'Home Depot', weightPct: 4.2 },
      { symbol: 'CSCO', name: 'Cisco Systems', weightPct: 4.1 },
      { symbol: 'CVX', name: 'Chevron Corp.', weightPct: 4.0 },
    ],
    analystVotes: { strongBuy: 18, buy: 11, hold: 4, sell: 0 },
    bullDrivers: ['3.5%+ yield with 10Y dividend CAGR >10%', 'Ultra-low 0.06% expense ratio & low beta'],
    riskFactors: ['Underweight high-growth tech leaders', 'Yield-sensitive vs Treasury moves'],
  },
  GLD: {
    symbol: 'GLD',
    summary: 'Physically backed gold bullion trust serving as an inflation, FX, and geopolitical hedge.',
    trackingIndex: 'LBMA Gold Price PM',
    holdingsCount: 1,
    return1YPct: 28.6,
    return3YPct: 14.2,
    return5YPct: 11.8,
    nextEventLabel: 'Bullion Audit',
    nextEventDate: 'Monthly',
    dividendFrequency: 'None',
    topHoldings: [{ symbol: 'XAU', name: 'Allocated Gold Bullion', weightPct: 100.0 }],
    analystVotes: { strongBuy: 12, buy: 11, hold: 6, sell: 1 },
    bullDrivers: ['Low equity correlation & central-bank demand', 'Strong currency debasement & macro hedge'],
    riskFactors: ['Zero cashflow yield; 0.40% annual fee', 'Sensitive to rising real USD yields'],
  },
  SMH: {
    symbol: 'SMH',
    summary: 'Concentrated global semiconductor ETF capturing foundry, GPU, memory, and EDA leaders.',
    trackingIndex: 'MVIS US Listed Semiconductor 25',
    holdingsCount: 26,
    return1YPct: 42.1,
    return3YPct: 18.6,
    return5YPct: 29.4,
    nextEventLabel: 'Annual Dist.',
    nextEventDate: 'Dec 26',
    dividendFrequency: 'Annual',
    topHoldings: [
      { symbol: 'NVDA', name: 'NVIDIA Corp.', weightPct: 20.4 },
      { symbol: 'TSM', name: 'Taiwan Semiconductor', weightPct: 12.8 },
      { symbol: 'AVGO', name: 'Broadcom Inc.', weightPct: 8.6 },
      { symbol: 'AMD', name: 'AMD Inc.', weightPct: 4.9 },
      { symbol: 'ASML', name: 'ASML Holding', weightPct: 4.7 },
    ],
    analystVotes: { strongBuy: 17, buy: 9, hold: 4, sell: 1 },
    bullDrivers: ['Secular compute & foundry bottleneck exposure', 'Strong trailing 5Y compound return'],
    riskFactors: ['Cyclical inventory swings & high beta', 'Top-3 names >41% of fund weight'],
  },

  // === NSE KENYA SHARES (OPTIONAL ADDITIONAL MARKET) ===
  SCOM: {
    symbol: 'SCOM',
    summary: 'East Africa’s largest telecom & mobile-money platform powered by M-Pesa fintech rails.',
    forwardPe: 10.6,
    pbRatio: 3.1,
    psRatio: 2.0,
    epsTtm: 1.57,
    roePct: 28.4,
    grossMarginPct: 71.2,
    netMarginPct: 18.9,
    revGrowthYoYPct: 13.1,
    debtToEquity: 0.72,
    fcfYieldPct: 7.4,
    payoutRatioPct: 76.4,
    nextEventLabel: 'Interim Div Ex',
    nextEventDate: 'Feb 28',
    dividendFrequency: 'Semi-Annual',
    revenueUnitLabel: 'KSh B',
    quarterly: [
      { quarter: 'H2-23', revenue: 162.4, netIncome: 31.2 },
      { quarter: 'H1-24', revenue: 174.1, netIncome: 34.8 },
      { quarter: 'H2-24', revenue: 186.9, netIncome: 36.1 },
      { quarter: 'H1-25', revenue: 197.4, netIncome: 38.4 },
    ],
    analystVotes: { strongBuy: 8, buy: 5, hold: 2, sell: 0 },
    bullDrivers: ['M-Pesa revenue >42% of mix with strong data growth', 'Dominant NSE liquidity & 6.7% KSh dividend yield'],
    riskFactors: ['Ethiopia startup FX & inflation drag', 'Regulatory tariff scrutiny in Kenya'],
  },
  EQTY: {
    symbol: 'EQTY',
    summary: 'Pan-East African banking group operating in Kenya, DRC, Uganda, Rwanda, Tanzania & South Sudan.',
    forwardPe: 3.5,
    pbRatio: 0.81,
    psRatio: 1.0,
    epsTtm: 12.75,
    roePct: 22.8,
    grossMarginPct: 64.5,
    netMarginPct: 26.2,
    revGrowthYoYPct: 11.8,
    debtToEquity: 0.58,
    fcfYieldPct: 11.2,
    payoutRatioPct: 31.4,
    nextEventLabel: 'FY Final Div',
    nextEventDate: 'May 18',
    dividendFrequency: 'Annual',
    revenueUnitLabel: 'KSh B',
    quarterly: [
      { quarter: 'Q1', revenue: 44.2, netIncome: 15.4 },
      { quarter: 'Q2', revenue: 46.8, netIncome: 14.2 },
      { quarter: 'Q3', revenue: 48.1, netIncome: 11.3 },
      { quarter: 'Q4E', revenue: 50.4, netIncome: 12.8 },
    ],
    analystVotes: { strongBuy: 7, buy: 4, hold: 1, sell: 0 },
    bullDrivers: ['Regional subsidiaries generate >45% of profits', 'Deep value ~3.8x P/E & 8.3% cash dividend'],
    riskFactors: ['Kenya & regional NPL provisioning trends', 'Sovereign bond mark-to-market volatility'],
  },
  KCB: {
    symbol: 'KCB',
    summary: 'Premier East African Tier-1 lender with leading corporate, retail, and mobile lending scale.',
    forwardPe: 2.9,
    pbRatio: 0.54,
    psRatio: 0.7,
    epsTtm: 14.6,
    roePct: 21.6,
    grossMarginPct: 61.2,
    netMarginPct: 24.5,
    revGrowthYoYPct: 18.4,
    debtToEquity: 0.64,
    fcfYieldPct: 12.8,
    payoutRatioPct: 20.5,
    nextEventLabel: 'FY Results',
    nextEventDate: 'Mar 19',
    dividendFrequency: 'Semi-Annual',
    revenueUnitLabel: 'KSh B',
    quarterly: [
      { quarter: 'Q1', revenue: 48.5, netIncome: 16.5 },
      { quarter: 'Q2', revenue: 46.1, netIncome: 13.4 },
      { quarter: 'Q3', revenue: 49.4, netIncome: 15.9 },
      { quarter: 'Q4E', revenue: 51.2, netIncome: 14.8 },
    ],
    analystVotes: { strongBuy: 6, buy: 4, hold: 2, sell: 0 },
    bullDrivers: ['Trades at ~0.54x book value after dividend resumption', 'Rapid DRC & Rwanda earnings contribution'],
    riskFactors: ['Elevated sector NPL ratio requires discipline', 'Cost-of-funding sensitivity in KSh market'],
  },
  COOP: {
    symbol: 'COOP',
    summary: 'Tier-1 Kenyan bank anchored by the Sacco movement, retail deposits, and high ROE stability.',
    forwardPe: 3.6,
    pbRatio: 0.72,
    psRatio: 1.1,
    epsTtm: 4.18,
    roePct: 21.1,
    grossMarginPct: 66.8,
    netMarginPct: 31.4,
    revGrowthYoYPct: 9.2,
    debtToEquity: 0.42,
    fcfYieldPct: 10.6,
    payoutRatioPct: 35.9,
    nextEventLabel: 'Final Div Ex',
    nextEventDate: 'Apr 24',
    dividendFrequency: 'Annual',
    revenueUnitLabel: 'KSh B',
    quarterly: [
      { quarter: 'Q1', revenue: 18.8, netIncome: 6.6 },
      { quarter: 'Q2', revenue: 20.4, netIncome: 6.4 },
      { quarter: 'Q3', revenue: 19.9, netIncome: 6.2 },
      { quarter: 'Q4E', revenue: 21.2, netIncome: 6.5 },
    ],
    analystVotes: { strongBuy: 5, buy: 4, hold: 2, sell: 0 },
    bullDrivers: ['Sticky low-cost Sacco & retail deposit base', 'Consistent KSh 1.50/sh dividend (~9.6% yield)'],
    riskFactors: ['Domestic Kenyan macro concentration', 'SME credit stress if rates stay elevated'],
  },
  EABL: {
    symbol: 'EABL',
    summary: 'East Africa’s flagship brewer and spirits maker (Tusker, Guinness, Chrome, Johnnie Walker).',
    forwardPe: 11.4,
    pbRatio: 4.2,
    psRatio: 1.1,
    epsTtm: 14.2,
    roePct: 32.5,
    grossMarginPct: 43.8,
    netMarginPct: 9.6,
    revGrowthYoYPct: 12.4,
    debtToEquity: 1.48,
    fcfYieldPct: 6.1,
    payoutRatioPct: 49.3,
    nextEventLabel: 'Interim Div',
    nextEventDate: 'Feb 14',
    dividendFrequency: 'Semi-Annual',
    revenueUnitLabel: 'KSh B',
    quarterly: [
      { quarter: 'H2-23', revenue: 54.8, netIncome: 4.8 },
      { quarter: 'H1-24', revenue: 66.5, netIncome: 6.8 },
      { quarter: 'H2-24', revenue: 57.6, netIncome: 4.1 },
      { quarter: 'H1-25', revenue: 69.2, netIncome: 7.4 },
    ],
    analystVotes: { strongBuy: 4, buy: 5, hold: 2, sell: 1 },
    bullDrivers: ['Pricing power across flagship regional brands', 'Stronger KSh lowers imported input & FX costs'],
    riskFactors: ['Excise tax hikes squeezing consumer demand', 'Higher finance costs on term debt'],
  },
  ABSA: {
    symbol: 'ABSA',
    summary: 'High-efficiency Tier-1 Kenyan bank delivering consistent double-digit dividend returns.',
    forwardPe: 4.2,
    pbRatio: 1.12,
    psRatio: 1.4,
    epsTtm: 3.72,
    roePct: 26.4,
    grossMarginPct: 68.4,
    netMarginPct: 32.1,
    revGrowthYoYPct: 14.1,
    debtToEquity: 0.36,
    fcfYieldPct: 11.4,
    payoutRatioPct: 41.7,
    nextEventLabel: 'Final Div Ex',
    nextEventDate: 'Apr 28',
    dividendFrequency: 'Semi-Annual',
    revenueUnitLabel: 'KSh B',
    quarterly: [
      { quarter: 'Q1', revenue: 15.6, netIncome: 5.9 },
      { quarter: 'Q2', revenue: 16.2, netIncome: 4.8 },
      { quarter: 'Q3', revenue: 15.9, netIncome: 4.7 },
      { quarter: 'Q4E', revenue: 16.8, netIncome: 5.1 },
    ],
    analystVotes: { strongBuy: 6, buy: 3, hold: 1, sell: 0 },
    bullDrivers: ['Industry-leading 26% ROE & lean cost-to-income', 'Predictable interim + final dividend stream'],
    riskFactors: ['Lower T-bill yields could trim interest income', 'Slowing private-sector loan growth'],
  },
  SCBK: {
    symbol: 'SCBK',
    summary: 'Wealth-management & corporate Tier-1 lender famous on NSE for generous cash dividends.',
    forwardPe: 4.8,
    pbRatio: 1.38,
    psRatio: 1.9,
    epsTtm: 46.8,
    roePct: 27.9,
    grossMarginPct: 72.0,
    netMarginPct: 38.4,
    revGrowthYoYPct: 16.8,
    debtToEquity: 0.21,
    fcfYieldPct: 13.5,
    payoutRatioPct: 62.0,
    nextEventLabel: 'Final Div Ex',
    nextEventDate: 'Apr 29',
    dividendFrequency: 'Semi-Annual',
    revenueUnitLabel: 'KSh B',
    quarterly: [
      { quarter: 'Q1', revenue: 13.2, netIncome: 5.6 },
      { quarter: 'Q2', revenue: 12.9, netIncome: 4.7 },
      { quarter: 'Q3', revenue: 14.1, netIncome: 5.5 },
      { quarter: 'Q4E', revenue: 13.6, netIncome: 4.9 },
    ],
    analystVotes: { strongBuy: 5, buy: 4, hold: 2, sell: 0 },
    bullDrivers: ['12%+ cash dividend yield backed by strong capital', 'Affluent wealth fees diversify revenue'],
    riskFactors: ['Lower free-float intraday share liquidity', 'FX trading income normalization'],
  },
  NCBA: {
    symbol: 'NCBA',
    summary: 'East Africa’s asset-finance leader with digital micro-lending partnerships (M-Shwari, Fuliza).',
    forwardPe: 3.4,
    pbRatio: 0.74,
    psRatio: 1.1,
    epsTtm: 13.1,
    roePct: 22.3,
    grossMarginPct: 63.1,
    netMarginPct: 31.8,
    revGrowthYoYPct: 7.4,
    debtToEquity: 0.48,
    fcfYieldPct: 10.9,
    payoutRatioPct: 36.3,
    nextEventLabel: 'Final Div Ex',
    nextEventDate: 'May 08',
    dividendFrequency: 'Semi-Annual',
    revenueUnitLabel: 'KSh B',
    quarterly: [
      { quarter: 'Q1', revenue: 16.0, netIncome: 5.3 },
      { quarter: 'Q2', revenue: 15.4, netIncome: 4.5 },
      { quarter: 'Q3', revenue: 15.8, netIncome: 5.3 },
      { quarter: 'Q4E', revenue: 16.4, netIncome: 5.7 },
    ],
    analystVotes: { strongBuy: 4, buy: 4, hold: 2, sell: 0 },
    bullDrivers: ['Market leader in vehicle & equipment asset finance', 'High 10.6%+ KSh dividend yield'],
    riskFactors: ['Digital lending default sensitivity', 'Net interest margin compression risk'],
  },
  BAT: {
    symbol: 'BAT',
    summary: 'Defensive Kenyan consumer staples exporter returning virtually all free cash flow as dividends.',
    forwardPe: 7.1,
    pbRatio: 2.3,
    psRatio: 1.4,
    epsTtm: 48.2,
    roePct: 34.1,
    grossMarginPct: 56.4,
    netMarginPct: 19.8,
    revGrowthYoYPct: -3.2,
    debtToEquity: 0.14,
    fcfYieldPct: 14.2,
    payoutRatioPct: 92.0,
    nextEventLabel: 'Final Div Ex',
    nextEventDate: 'May 22',
    dividendFrequency: 'Semi-Annual',
    revenueUnitLabel: 'KSh B',
    quarterly: [
      { quarter: 'H2-23', revenue: 13.6, netIncome: 2.7 },
      { quarter: 'H1-24', revenue: 12.1, netIncome: 2.1 },
      { quarter: 'H2-24', revenue: 13.2, netIncome: 2.6 },
      { quarter: 'H1-25', revenue: 12.4, netIncome: 2.3 },
    ],
    analystVotes: { strongBuy: 2, buy: 3, hold: 5, sell: 1 },
    bullDrivers: ['~13.8% dividend yield with low balance-sheet debt', 'Hard-currency export revenues across region'],
    riskFactors: ['Illicit trade & excise tax headwinds', 'High payout ratio limits growth reinvestment'],
  },
  KEGN: {
    symbol: 'KEGN',
    summary: 'Kenya’s dominant renewable power generator led by Olkaria geothermal and hydro baseload plants.',
    forwardPe: 3.7,
    pbRatio: 0.09,
    psRatio: 0.45,
    epsTtm: 1.03,
    roePct: 2.5,
    grossMarginPct: 41.2,
    netMarginPct: 12.1,
    revGrowthYoYPct: 6.4,
    debtToEquity: 0.44,
    fcfYieldPct: 9.8,
    payoutRatioPct: 63.1,
    nextEventLabel: 'Annual Div Ex',
    nextEventDate: 'Nov 28',
    dividendFrequency: 'Annual',
    revenueUnitLabel: 'KSh B',
    quarterly: [
      { quarter: 'H2-23', revenue: 26.8, netIncome: 2.9 },
      { quarter: 'H1-24', revenue: 28.4, netIncome: 3.0 },
      { quarter: 'H2-24', revenue: 27.9, netIncome: 3.8 },
      { quarter: 'H1-25', revenue: 29.6, netIncome: 3.5 },
    ],
    analystVotes: { strongBuy: 3, buy: 4, hold: 3, sell: 0 },
    bullDrivers: ['>85% green renewable baseload capacity', 'Trades under 0.10x book value with rising dividend'],
    riskFactors: ['Single-offtaker receivables exposure (KPLC)', 'Capital-intensive geothermal expansion'],
  },
};

export function getFundamentalProfile(stock: StockAsset): EquityFundamentalProfile {
  const existing = EQUITY_FUNDAMENTALS[stock.symbol];
  if (existing) return existing;
  return {
    symbol: stock.symbol,
    summary: `${stock.name} listed on ${stock.exchange} (${stock.sector}).`,
    nextEventLabel: 'Next Review',
    nextEventDate: 'Upcoming',
    dividendFrequency: stock.dividendYield > 0 ? 'Quarterly' : 'None',
    analystVotes: { strongBuy: 4, buy: 4, hold: 3, sell: 1 },
    bullDrivers: ['Active institutional coverage', `Listed on ${stock.exchange}`],
    riskFactors: ['Market & macro rate sensitivity'],
  };
}

function clampScore(n: number): number {
  if (!Number.isFinite(n)) return 50;
  return Math.max(10, Math.min(98, Math.round(n)));
}

export function computeFundamentalScore(
  stock: StockAsset,
  profile: EquityFundamentalProfile
): FundamentalScorecard {
  const upsidePct =
    stock.price > 0 ? ((stock.analystTarget - stock.price) / stock.price) * 100 : 0;

  if (stock.assetType === 'ETF') {
    const er = parseFloat((stock.expenseRatio ?? '0.20').replace('%', '')) || 0.2;
    const costScore = clampScore(100 - er * 140);
    const divScore = clampScore(stock.dividendYield > 0 ? 45 + stock.dividendYield * 15 : 30);
    const diversScore = clampScore(
      (profile.holdingsCount ?? 1) >= 400
        ? 95
        : (profile.holdingsCount ?? 1) >= 80
          ? 84
          : (profile.holdingsCount ?? 1) >= 20
            ? 64
            : 32
    );
    const perfScore = clampScore(50 + (profile.return1YPct ?? 12) * 1.1);
    const stabScore = clampScore(95 - Math.abs(stock.beta - 0.85) * 38);

    const pillars = [
      { label: 'Cost Efficiency', score: costScore, detail: `ER ${stock.expenseRatio ?? '—'}` },
      { label: 'Diversification', score: diversScore, detail: `${profile.holdingsCount ?? 1} holdings` },
      { label: '1Y Momentum', score: perfScore, detail: `${(profile.return1YPct ?? 0).toFixed(1)}% 1Y` },
      { label: 'Income Yield', score: divScore, detail: `${stock.dividendYield.toFixed(2)}% yield` },
      { label: 'Risk Stability', score: stabScore, detail: `Beta ${stock.beta.toFixed(2)}` },
    ];
    const total = Math.round(pillars.reduce((s, p) => s + p.score, 0) / pillars.length);
    const grade = scoreToGrade(total);
    const verdict = scoreToVerdict(total);
    return { total, grade, pillars, verdict };
  }

  const parsedPe = parseFloat(stock.peRatio);
  const valScore = Number.isFinite(parsedPe) && parsedPe > 0
    ? clampScore(isNseAsset(stock) ? 98 - parsedPe * 3.8 : 96 - parsedPe * 1.15 + upsidePct * 0.4)
    : clampScore(55 + upsidePct);
  const growthScore = clampScore(45 + (profile.revGrowthYoYPct ?? 8) * 1.35);
  const profScore = clampScore(
    35 + (profile.roePct ?? 15) * 0.8 + (profile.netMarginPct ?? 12) * 0.9
  );
  const incomeScore = clampScore(
    stock.dividendYield > 0
      ? isNseAsset(stock)
        ? 45 + stock.dividendYield * 3.6
        : 40 + stock.dividendYield * 16
      : 28
  );
  const dte = profile.debtToEquity ?? 0.6;
  const healthScore = clampScore(92 - dte * 24 + (profile.fcfYieldPct ?? 2) * 2.2);

  const pillars = [
    {
      label: 'Valuation',
      score: valScore,
      detail: `P/E ${stock.peRatio} · ${upsidePct >= 0 ? '+' : ''}${upsidePct.toFixed(0)}% PT`,
    },
    {
      label: 'Growth',
      score: growthScore,
      detail: `${(profile.revGrowthYoYPct ?? 0) >= 0 ? '+' : ''}${(profile.revGrowthYoYPct ?? 0).toFixed(1)}% YoY`,
    },
    {
      label: 'Profitability',
      score: profScore,
      detail: `ROE ${(profile.roePct ?? 0).toFixed(1)}% · NM ${(profile.netMarginPct ?? 0).toFixed(1)}%`,
    },
    {
      label: 'Income / Div',
      score: incomeScore,
      detail: stock.dividendYield > 0 ? `${stock.dividendYield.toFixed(2)}% yield` : 'Reinvested',
    },
    {
      label: 'Balance Sheet',
      score: healthScore,
      detail: `D/E ${dte.toFixed(2)}x · FCF ${(profile.fcfYieldPct ?? 0).toFixed(1)}%`,
    },
  ];
  const total = Math.round(pillars.reduce((s, p) => s + p.score, 0) / pillars.length);
  return {
    total,
    grade: scoreToGrade(total),
    pillars,
    verdict: scoreToVerdict(total),
  };
}

function scoreToGrade(score: number): FundamentalScorecard['grade'] {
  if (score >= 86) return 'A+';
  if (score >= 78) return 'A';
  if (score >= 70) return 'B+';
  if (score >= 62) return 'B';
  if (score >= 54) return 'C+';
  if (score >= 45) return 'C';
  return 'D';
}

function scoreToVerdict(score: number): FundamentalScorecard['verdict'] {
  if (score >= 80) return 'High Quality';
  if (score >= 68) return 'Attractive';
  if (score >= 56) return 'Balanced';
  if (score >= 46) return 'Richly Valued';
  return 'Speculative';
}
