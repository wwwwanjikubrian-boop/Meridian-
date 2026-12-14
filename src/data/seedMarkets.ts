import {
  Candle,
  CryptoPair,
  FuturesPosition,
  P2PAd,
  P2POrder,
  PerfPoint,
  SpotHolding,
  StockAsset,
  StockHolding,
  TradeRecord,
} from '../types/trading';

function buildDeterministicCandles(
  anchorPrice: number,
  volatility: number,
  decimals: number,
  seedOffset: number,
  count = 72
): Candle[] {
  const now = Date.now();
  const candles: Candle[] = [];
  let prevClose = anchorPrice * (1 - volatility * 1.4);

  for (let i = 0; i < count; i++) {
    const t = now - (count - 1 - i) * 3600_000;
    const wave =
      Math.sin((i + seedOffset) * 0.42) * volatility * 0.55 +
      Math.cos((i + seedOffset * 2) * 0.19) * volatility * 0.35;
    const trend = (i / Math.max(1, count - 1)) * volatility * 1.35;
    const rawTarget = i === count - 1 ? anchorPrice : anchorPrice * (1 - volatility * 1.2 + trend + wave);
    const open = prevClose;
    const close = Math.max(anchorPrice * 0.25, rawTarget);
    const wick = Math.abs(close - open) * 0.45 + close * volatility * 0.22;
    const high = Math.max(open, close) + wick;
    const low = Math.max(anchorPrice * 0.1, Math.min(open, close) - wick * 0.9);
    const volume = Math.max(100, Math.round(1200 + Math.abs(Math.sin(i + seedOffset)) * 4800));
    const d = new Date(t);
    const label = d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    candles.push({
      time: t,
      closeTime: t + 3599_000,
      label,
      open: Number(open.toFixed(decimals)),
      high: Number(high.toFixed(decimals)),
      low: Number(low.toFixed(decimals)),
      close: Number(close.toFixed(decimals)),
      volume,
    });
    prevClose = close;
  }

  return candles;
}

export function createInitialCryptoPairs(): CryptoPair[] {
  const specs: Array<{
    symbol: string;
    base: string;
    name: string;
    price: number;
    open24h: number;
    high24h: number;
    low24h: number;
    volume24h: number;
    fundingRate: number;
    openInterest: number;
    decimals: number;
    volatility: number;
  }> = [
    { symbol: 'BTCUSDT', base: 'BTC', name: 'Bitcoin', price: 95420, open24h: 93800, high24h: 96350, low24h: 93100, volume24h: 2_840_000_000, fundingRate: 0.00011, openInterest: 8_420_000_000, decimals: 2, volatility: 0.016 },
    { symbol: 'ETHUSDT', base: 'ETH', name: 'Ethereum', price: 3485, open24h: 3410, high24h: 3542, low24h: 3375, volume24h: 1_510_000_000, fundingRate: 0.0001, openInterest: 3_650_000_000, decimals: 2, volatility: 0.02 },
    { symbol: 'SOLUSDT', base: 'SOL', name: 'Solana', price: 224.8, open24h: 218.2, high24h: 229.4, low24h: 215.5, volume24h: 980_000_000, fundingRate: 0.00014, openInterest: 1_480_000_000, decimals: 2, volatility: 0.028 },
    { symbol: 'BNBUSDT', base: 'BNB', name: 'BNB', price: 692.4, open24h: 681.0, high24h: 704.0, low24h: 676.2, volume24h: 410_000_000, fundingRate: 0.00008, openInterest: 780_000_000, decimals: 2, volatility: 0.018 },
    { symbol: 'XRPUSDT', base: 'XRP', name: 'Ripple XRP', price: 2.42, open24h: 2.34, high24h: 2.49, low24h: 2.29, volume24h: 640_000_000, fundingRate: 0.00012, openInterest: 920_000_000, decimals: 4, volatility: 0.026 },
    { symbol: 'AVAXUSDT', base: 'AVAX', name: 'Avalanche', price: 46.8, open24h: 45.2, high24h: 48.1, low24h: 44.4, volume24h: 245_000_000, fundingRate: 0.0001, openInterest: 390_000_000, decimals: 2, volatility: 0.027 },
    { symbol: 'LINKUSDT', base: 'LINK', name: 'Chainlink', price: 25.15, open24h: 24.4, high24h: 25.9, low24h: 24.05, volume24h: 295_000_000, fundingRate: 0.0001, openInterest: 425_000_000, decimals: 3, volatility: 0.025 },
    { symbol: 'DOGEUSDT', base: 'DOGE', name: 'Dogecoin', price: 0.394, open24h: 0.381, high24h: 0.408, low24h: 0.376, volume24h: 510_000_000, fundingRate: 0.00013, openInterest: 680_000_000, decimals: 5, volatility: 0.032 },
    { symbol: 'ADAUSDT', base: 'ADA', name: 'Cardano', price: 1.08, open24h: 1.04, high24h: 1.12, low24h: 1.02, volume24h: 280_000_000, fundingRate: 0.0001, openInterest: 410_000_000, decimals: 4, volatility: 0.025 },
    { symbol: 'SUIUSDT', base: 'SUI', name: 'Sui Network', price: 3.62, open24h: 3.44, high24h: 3.74, low24h: 3.39, volume24h: 360_000_000, fundingRate: 0.00015, openInterest: 520_000_000, decimals: 4, volatility: 0.031 },
    { symbol: 'NEARUSDT', base: 'NEAR', name: 'NEAR Protocol', price: 6.48, open24h: 6.26, high24h: 6.69, low24h: 6.15, volume24h: 175_000_000, fundingRate: 0.0001, openInterest: 240_000_000, decimals: 3, volatility: 0.028 },
    { symbol: 'DOTUSDT', base: 'DOT', name: 'Polkadot', price: 8.75, open24h: 8.51, high24h: 9.02, low24h: 8.38, volume24h: 145_000_000, fundingRate: 0.00009, openInterest: 215_000_000, decimals: 3, volatility: 0.024 },
    { symbol: 'ATOMUSDT', base: 'ATOM', name: 'Cosmos', price: 8.42, open24h: 8.21, high24h: 8.68, low24h: 8.08, volume24h: 98_000_000, fundingRate: 0.00008, openInterest: 155_000_000, decimals: 3, volatility: 0.024 },
    { symbol: 'ARBUSDT', base: 'ARB', name: 'Arbitrum', price: 1.04, open24h: 1.0, high24h: 1.08, low24h: 0.98, volume24h: 190_000_000, fundingRate: 0.0001, openInterest: 270_000_000, decimals: 4, volatility: 0.029 },
    { symbol: 'OPUSDT', base: 'OP', name: 'Optimism', price: 2.38, open24h: 2.29, high24h: 2.46, low24h: 2.24, volume24h: 135_000_000, fundingRate: 0.0001, openInterest: 195_000_000, decimals: 4, volatility: 0.028 },
    { symbol: 'POLUSDT', base: 'POL', name: 'Polygon', price: 0.612, open24h: 0.594, high24h: 0.631, low24h: 0.585, volume24h: 120_000_000, fundingRate: 0.00009, openInterest: 165_000_000, decimals: 4, volatility: 0.027 },
  ];

  return specs.map((item, idx) => ({
    symbol: item.symbol,
    base: item.base,
    quote: 'USDT',
    name: item.name,
    price: item.price,
    open24h: item.open24h,
    high24h: item.high24h,
    low24h: item.low24h,
    volume24h: item.volume24h,
    fundingRate: item.fundingRate,
    openInterest: item.openInterest,
    decimals: item.decimals,
    volatility: item.volatility,
    candles: buildDeterministicCandles(item.price, item.volatility, item.decimals, idx + 1),
    binanceSymbol: item.symbol,
  }));
}

export function createInitialStocks(): StockAsset[] {
  const specs: Array<Omit<StockAsset, 'candles'>> = [
    // US Equities
    { symbol: 'NVDA', name: 'NVIDIA Corp.', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'Semiconductors', price: 138.4, open24h: 135.8, high24h: 140.2, low24h: 134.9, volume24h: 48_200_000, marketCap: '$3.39T', peRatio: '46.2', dividendYield: 0.03, beta: 1.68, analystRating: 'Strong Buy', analystTarget: 165.0, high52w: 152.89, low52w: 66.25, volatility: 0.022 },
    { symbol: 'AAPL', name: 'Apple Inc.', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'Technology', price: 242.5, open24h: 240.1, high24h: 244.0, low24h: 239.2, volume24h: 36_400_000, marketCap: '$3.66T', peRatio: '32.4', dividendYield: 0.42, beta: 1.18, analystRating: 'Buy', analystTarget: 262.0, high52w: 250.0, low52w: 164.08, volatility: 0.013 },
    { symbol: 'MSFT', name: 'Microsoft Corp.', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'Technology', price: 446.2, open24h: 442.8, high24h: 448.5, low24h: 440.9, volume24h: 21_500_000, marketCap: '$3.31T', peRatio: '34.1', dividendYield: 0.74, beta: 0.96, analystRating: 'Strong Buy', analystTarget: 495.0, high52w: 468.35, low52w: 366.5, volatility: 0.012 },
    { symbol: 'GOOGL', name: 'Alphabet Inc.', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'Technology', price: 192.8, open24h: 190.4, high24h: 194.2, low24h: 189.6, volume24h: 24_800_000, marketCap: '$2.36T', peRatio: '22.8', dividendYield: 0.41, beta: 1.05, analystRating: 'Strong Buy', analystTarget: 220.0, high52w: 201.42, low52w: 130.67, volatility: 0.015 },
    { symbol: 'AMZN', name: 'Amazon.com Inc.', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'Consumer', price: 224.6, open24h: 221.3, high24h: 226.4, low24h: 220.1, volume24h: 34_100_000, marketCap: '$2.35T', peRatio: '38.6', dividendYield: 0.0, beta: 1.24, analystRating: 'Strong Buy', analystTarget: 255.0, high52w: 233.0, low52w: 144.05, volatility: 0.016 },
    { symbol: 'META', name: 'Meta Platforms', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'Technology', price: 618.4, open24h: 610.2, high24h: 622.5, low24h: 608.0, volume24h: 14_200_000, marketCap: '$1.56T', peRatio: '26.5', dividendYield: 0.32, beta: 1.32, analystRating: 'Strong Buy', analystTarget: 675.0, high52w: 638.4, low52w: 334.0, volatility: 0.018 },
    { symbol: 'TSLA', name: 'Tesla Inc.', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'Consumer', price: 388.5, open24h: 379.0, high24h: 394.2, low24h: 375.6, volume24h: 64_900_000, marketCap: '$1.24T', peRatio: '92.4', dividendYield: 0.0, beta: 2.05, analystRating: 'Hold', analystTarget: 360.0, high52w: 425.0, low52w: 138.8, volatility: 0.029 },
    { symbol: 'AMD', name: 'Advanced Micro Devices', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'Semiconductors', price: 132.6, open24h: 130.1, high24h: 134.8, low24h: 129.0, volume24h: 41_300_000, marketCap: '$215B', peRatio: '31.8', dividendYield: 0.0, beta: 1.72, analystRating: 'Buy', analystTarget: 168.0, high52w: 227.3, low52w: 120.5, volatility: 0.024 },
    { symbol: 'COIN', name: 'Coinbase Global', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'Fintech', price: 298.4, open24h: 289.5, high24h: 304.8, low24h: 286.1, volume24h: 12_900_000, marketCap: '$74B', peRatio: '39.2', dividendYield: 0.0, beta: 2.38, analystRating: 'Buy', analystTarget: 335.0, high52w: 349.75, low52w: 114.51, volatility: 0.032 },
    { symbol: 'LLY', name: 'Eli Lilly & Co.', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NYSE', sector: 'Healthcare', price: 794.2, open24h: 786.0, high24h: 799.5, low24h: 782.4, volume24h: 3_400_000, marketCap: '$754B', peRatio: '48.1', dividendYield: 0.65, beta: 0.62, analystRating: 'Strong Buy', analystTarget: 920.0, high52w: 972.53, low52w: 564.15, volatility: 0.016 },
    { symbol: 'JPM', name: 'JPMorgan Chase', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NYSE', sector: 'Banking', price: 244.8, open24h: 242.5, high24h: 246.2, low24h: 241.7, volume24h: 8_100_000, marketCap: '$689B', peRatio: '13.6', dividendYield: 2.05, beta: 1.08, analystRating: 'Buy', analystTarget: 265.0, high52w: 254.31, low52w: 158.12, volatility: 0.012 },
    { symbol: 'AVGO', name: 'Broadcom Inc.', assetType: 'STOCK', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'Semiconductors', price: 184.2, open24h: 180.6, high24h: 186.4, low24h: 179.4, volume24h: 26_700_000, marketCap: '$860B', peRatio: '31.4', dividendYield: 1.28, beta: 1.38, analystRating: 'Strong Buy', analystTarget: 225.0, high52w: 196.4, low52w: 103.5, volatility: 0.02 },
    // US ETFs
    { symbol: 'SPY', name: 'SPDR S&P 500 ETF', assetType: 'ETF', market: 'US', currency: 'USD', exchange: 'NYSE Arca', sector: 'ETF', price: 604.5, open24h: 601.2, high24h: 606.1, low24h: 599.8, volume24h: 52_000_000, marketCap: '$632B', peRatio: '24.8', dividendYield: 1.18, beta: 1.0, expenseRatio: '0.09%', analystRating: 'Strong Buy', analystTarget: 645.0, high52w: 609.07, low52w: 465.8, volatility: 0.008 },
    { symbol: 'QQQ', name: 'Invesco QQQ Trust', assetType: 'ETF', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'ETF', price: 522.4, open24h: 518.1, high24h: 524.8, low24h: 516.9, volume24h: 39_500_000, marketCap: '$318B', peRatio: '31.2', dividendYield: 0.56, beta: 1.19, expenseRatio: '0.20%', analystRating: 'Strong Buy', analystTarget: 565.0, high52w: 530.4, low52w: 394.2, volatility: 0.011 },
    { symbol: 'VOO', name: 'Vanguard S&P 500 ETF', assetType: 'ETF', market: 'US', currency: 'USD', exchange: 'NYSE Arca', sector: 'ETF', price: 555.8, open24h: 552.9, high24h: 557.4, low24h: 551.6, volume24h: 6_800_000, marketCap: '$580B', peRatio: '24.8', dividendYield: 1.24, beta: 1.0, expenseRatio: '0.03%', analystRating: 'Strong Buy', analystTarget: 595.0, high52w: 560.1, low52w: 427.4, volatility: 0.008 },
    { symbol: 'IWM', name: 'iShares Russell 2000 ETF', assetType: 'ETF', market: 'US', currency: 'USD', exchange: 'NYSE Arca', sector: 'ETF', price: 236.4, open24h: 234.1, high24h: 238.2, low24h: 233.0, volume24h: 27_400_000, marketCap: '$76B', peRatio: '18.4', dividendYield: 1.32, beta: 1.26, expenseRatio: '0.19%', analystRating: 'Buy', analystTarget: 258.0, high52w: 244.98, low52w: 185.1, volatility: 0.014 },
    { symbol: 'IBIT', name: 'iShares Bitcoin Trust', assetType: 'ETF', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'ETF', price: 54.6, open24h: 53.2, high24h: 55.4, low24h: 52.8, volume24h: 41_000_000, marketCap: '$52B', peRatio: 'N/A', dividendYield: 0.0, beta: 1.92, expenseRatio: '0.25%', analystRating: 'Strong Buy', analystTarget: 68.0, high52w: 58.9, low52w: 22.02, volatility: 0.025 },
    { symbol: 'SCHD', name: 'Schwab US Dividend Equity', assetType: 'ETF', market: 'US', currency: 'USD', exchange: 'NYSE Arca', sector: 'ETF', price: 28.45, open24h: 28.25, high24h: 28.62, low24h: 28.18, volume24h: 11_200_000, marketCap: '$66B', peRatio: '16.1', dividendYield: 3.54, beta: 0.78, expenseRatio: '0.06%', analystRating: 'Buy', analystTarget: 31.5, high52w: 29.72, low52w: 24.1, volatility: 0.008 },
    { symbol: 'GLD', name: 'SPDR Gold Shares', assetType: 'ETF', market: 'US', currency: 'USD', exchange: 'NYSE Arca', sector: 'ETF', price: 246.2, open24h: 244.8, high24h: 247.4, low24h: 244.0, volume24h: 7_900_000, marketCap: '$74B', peRatio: 'N/A', dividendYield: 0.0, beta: 0.14, expenseRatio: '0.40%', analystRating: 'Buy', analystTarget: 268.0, high52w: 257.7, low52w: 184.2, volatility: 0.009 },
    { symbol: 'SMH', name: 'VanEck Semiconductor ETF', assetType: 'ETF', market: 'US', currency: 'USD', exchange: 'NASDAQ', sector: 'ETF', price: 248.6, open24h: 244.2, high24h: 251.0, low24h: 243.1, volume24h: 7_400_000, marketCap: '$25B', peRatio: '32.7', dividendYield: 0.44, beta: 1.56, expenseRatio: '0.35%', analystRating: 'Strong Buy', analystTarget: 285.0, high52w: 283.07, low52w: 170.4, volatility: 0.018 },
    // NSE Kenya Equities (priced in KES)
    { symbol: 'SCOM', name: 'Safaricom PLC', assetType: 'STOCK', market: 'NSE', currency: 'KES', exchange: 'NSE', sector: 'Telecom', price: 17.85, open24h: 17.55, high24h: 18.05, low24h: 17.45, volume24h: 12_400_000, marketCap: 'KSh 715B', peRatio: '11.4', dividendYield: 6.72, beta: 0.88, analystRating: 'Strong Buy', analystTarget: 22.5, high52w: 19.25, low52w: 12.9, volatility: 0.014 },
    { symbol: 'EQTY', name: 'Equity Group Holdings', assetType: 'STOCK', market: 'NSE', currency: 'KES', exchange: 'NSE', sector: 'Banking', price: 47.2, open24h: 46.5, high24h: 47.8, low24h: 46.2, volume24h: 1_850_000, marketCap: 'KSh 178B', peRatio: '4.1', dividendYield: 8.47, beta: 0.94, analystRating: 'Strong Buy', analystTarget: 58.0, high52w: 50.5, low52w: 35.1, volatility: 0.013 },
    { symbol: 'KCB', name: 'KCB Group PLC', assetType: 'STOCK', market: 'NSE', currency: 'KES', exchange: 'NSE', sector: 'Banking', price: 41.6, open24h: 40.9, high24h: 42.1, low24h: 40.6, volume24h: 2_140_000, marketCap: 'KSh 134B', peRatio: '3.6', dividendYield: 7.21, beta: 1.02, analystRating: 'Strong Buy', analystTarget: 51.0, high52w: 44.0, low52w: 20.1, volatility: 0.015 },
    { symbol: 'COOP', name: 'Co-operative Bank Kenya', assetType: 'STOCK', market: 'NSE', currency: 'KES', exchange: 'NSE', sector: 'Banking', price: 16.4, open24h: 16.15, high24h: 16.6, low24h: 16.05, volume24h: 1_420_000, marketCap: 'KSh 96B', peRatio: '4.2', dividendYield: 9.15, beta: 0.78, analystRating: 'Buy', analystTarget: 19.5, high52w: 17.5, low52w: 11.2, volatility: 0.012 },
    { symbol: 'EABL', name: 'East African Breweries', assetType: 'STOCK', market: 'NSE', currency: 'KES', exchange: 'NSE', sector: 'Consumer', price: 182.5, open24h: 179.5, high24h: 184.0, low24h: 178.5, volume24h: 245_000, marketCap: 'KSh 144B', peRatio: '12.6', dividendYield: 5.48, beta: 0.85, analystRating: 'Buy', analystTarget: 215.0, high52w: 198.0, low52w: 110.0, volatility: 0.014 },
    { symbol: 'ABSA', name: 'Absa Bank Kenya', assetType: 'STOCK', market: 'NSE', currency: 'KES', exchange: 'NSE', sector: 'Banking', price: 17.1, open24h: 16.85, high24h: 17.25, low24h: 16.75, volume24h: 980_000, marketCap: 'KSh 93B', peRatio: '5.1', dividendYield: 9.06, beta: 0.72, analystRating: 'Buy', analystTarget: 20.0, high52w: 18.0, low52w: 11.5, volatility: 0.011 },
    { symbol: 'SCBK', name: 'Standard Chartered Kenya', assetType: 'STOCK', market: 'NSE', currency: 'KES', exchange: 'NSE', sector: 'Banking', price: 274.0, open24h: 271.5, high24h: 276.0, low24h: 270.0, volume24h: 165_000, marketCap: 'KSh 103B', peRatio: '6.2', dividendYield: 10.58, beta: 0.61, analystRating: 'Buy', analystTarget: 310.0, high52w: 288.0, low52w: 158.0, volatility: 0.01 },
    { symbol: 'NCBA', name: 'NCBA Group PLC', assetType: 'STOCK', market: 'NSE', currency: 'KES', exchange: 'NSE', sector: 'Banking', price: 48.5, open24h: 47.9, high24h: 49.0, low24h: 47.6, volume24h: 510_000, marketCap: 'KSh 80B', peRatio: '3.9', dividendYield: 9.79, beta: 0.76, analystRating: 'Buy', analystTarget: 56.0, high52w: 51.0, low52w: 36.2, volatility: 0.012 },
    { symbol: 'BAT', name: 'BAT Kenya PLC', assetType: 'STOCK', market: 'NSE', currency: 'KES', exchange: 'NSE', sector: 'Consumer', price: 365.0, open24h: 362.0, high24h: 368.5, low24h: 360.5, volume24h: 82_000, marketCap: 'KSh 36.5B', peRatio: '7.4', dividendYield: 12.33, beta: 0.45, analystRating: 'Hold', analystTarget: 390.0, high52w: 445.0, low52w: 332.0, volatility: 0.009 },
    { symbol: 'KEGN', name: 'KenGen PLC', assetType: 'STOCK', market: 'NSE', currency: 'KES', exchange: 'NSE', sector: 'Energy', price: 3.92, open24h: 3.85, high24h: 3.98, low24h: 3.82, volume24h: 3_650_000, marketCap: 'KSh 25.8B', peRatio: '3.8', dividendYield: 16.58, beta: 0.68, analystRating: 'Buy', analystTarget: 4.9, high52w: 4.3, low52w: 2.02, volatility: 0.016 },
  ];

  return specs.map((item, idx) => ({
    ...item,
    candles: buildDeterministicCandles(item.price, item.volatility, item.price < 20 ? 2 : 2, idx + 25),
  }));
}

export function createInitialFuturesPositions(): FuturesPosition[] {
  return [];
}

export function createInitialSpotHoldings(): SpotHolding[] {
  return [];
}

export function createInitialStockHoldings(): StockHolding[] {
  return [];
}

export function createInitialP2PAds(): P2PAd[] {
  return [
    {
      id: 'p2p-kes-buy-1',
      merchant: 'NairobiVaultFX',
      verified: true,
      tradesCount: 1480,
      completionRate: 99.4,
      avgReleaseMin: 4,
      side: 'BUY',
      asset: 'USDT',
      fiat: 'KES',
      price: 129.15,
      available: 18500,
      minLimit: 1500,
      maxLimit: 350000,
      paymentMethods: ['M-Pesa Express', 'M-Pesa Paybill', 'Equity Bank'],
      active: true,
      marginPct: -0.19,
      pricingType: 'FIXED',
      paymentWindowMin: 15,
      terms: 'Verified KYC name must match M-Pesa sender. No third-party payments.',
    },
    {
      id: 'p2p-kes-buy-2',
      merchant: 'KilimaniLiquidity',
      verified: true,
      tradesCount: 920,
      completionRate: 98.9,
      avgReleaseMin: 6,
      side: 'BUY',
      asset: 'USDT',
      fiat: 'KES',
      price: 129.45,
      available: 12400,
      minLimit: 3000,
      maxLimit: 250000,
      paymentMethods: ['M-Pesa Express', 'KCB Bank'],
      active: true,
      marginPct: 0.04,
      pricingType: 'FIXED',
      paymentWindowMin: 15,
      terms: 'Fast release upon M-Pesa confirmation.',
    },
    {
      id: 'p2p-kes-sell-1',
      merchant: 'SavannahDeskKE',
      verified: true,
      tradesCount: 2150,
      completionRate: 99.6,
      avgReleaseMin: 3,
      side: 'SELL',
      asset: 'USDT',
      fiat: 'KES',
      price: 130.65,
      available: 24000,
      minLimit: 2000,
      maxLimit: 500000,
      paymentMethods: ['M-Pesa Express', 'PesaLink', 'Equity Bank'],
      active: true,
      marginPct: 0.97,
      pricingType: 'FIXED',
      paymentWindowMin: 15,
      terms: 'Instant M-Pesa / PesaLink payout once USDT escrow is confirmed.',
    },
    {
      id: 'p2p-kes-sell-2',
      merchant: 'MombasaOTC',
      verified: true,
      tradesCount: 615,
      completionRate: 98.3,
      avgReleaseMin: 7,
      side: 'SELL',
      asset: 'USDT',
      fiat: 'KES',
      price: 130.25,
      available: 9800,
      minLimit: 5000,
      maxLimit: 300000,
      paymentMethods: ['M-Pesa Paybill', 'NCBA Bank'],
      active: true,
      marginPct: 0.66,
      pricingType: 'FIXED',
      paymentWindowMin: 20,
      terms: 'Direct bank or Paybill settlement only.',
    },
    {
      id: 'p2p-kes-btc-1',
      merchant: 'EastAfricaBit',
      verified: true,
      tradesCount: 540,
      completionRate: 98.7,
      avgReleaseMin: 8,
      side: 'BUY',
      asset: 'BTC',
      fiat: 'KES',
      price: 12_365_000,
      available: 1.45,
      minLimit: 10000,
      maxLimit: 1200000,
      paymentMethods: ['M-Pesa Express', 'KCB Bank', 'Equity Bank'],
      active: true,
      marginPct: 0.15,
      pricingType: 'FLOATING',
      paymentWindowMin: 20,
    },
    {
      id: 'p2p-usd-buy-1',
      merchant: 'GlobalEscrowPrime',
      verified: true,
      tradesCount: 3120,
      completionRate: 99.5,
      avgReleaseMin: 5,
      side: 'BUY',
      asset: 'USDT',
      fiat: 'USD',
      price: 1.002,
      available: 65000,
      minLimit: 50,
      maxLimit: 15000,
      paymentMethods: ['Wise', 'Bank Transfer', 'Zelle'],
      active: true,
      marginPct: 0.2,
      pricingType: 'FIXED',
      paymentWindowMin: 15,
    },
    {
      id: 'p2p-usd-sell-1',
      merchant: 'AtlasDollarDesk',
      verified: true,
      tradesCount: 1890,
      completionRate: 99.2,
      avgReleaseMin: 4,
      side: 'SELL',
      asset: 'USDT',
      fiat: 'USD',
      price: 1.011,
      available: 48000,
      minLimit: 100,
      maxLimit: 20000,
      paymentMethods: ['Wise', 'Revolut', 'Bank Transfer'],
      active: true,
      marginPct: 1.1,
      pricingType: 'FIXED',
      paymentWindowMin: 15,
    },
    {
      id: 'p2p-ngn-buy-1',
      merchant: 'LagosFlowOTC',
      verified: true,
      tradesCount: 1120,
      completionRate: 98.8,
      avgReleaseMin: 6,
      side: 'BUY',
      asset: 'USDT',
      fiat: 'NGN',
      price: 1628.5,
      available: 22000,
      minLimit: 25000,
      maxLimit: 8000000,
      paymentMethods: ['Bank Transfer', 'OPay'],
      active: true,
      marginPct: 0.22,
      pricingType: 'FIXED',
      paymentWindowMin: 15,
    },
    {
      id: 'p2p-ugx-sell-1',
      merchant: 'KampalaBridge',
      verified: true,
      tradesCount: 475,
      completionRate: 98.4,
      avgReleaseMin: 7,
      side: 'SELL',
      asset: 'USDT',
      fiat: 'UGX',
      price: 3728.0,
      available: 11500,
      minLimit: 50000,
      maxLimit: 15000000,
      paymentMethods: ['MTN Mobile Money', 'Airtel Money'],
      active: true,
      marginPct: 0.89,
      pricingType: 'FIXED',
      paymentWindowMin: 20,
    },
  ];
}

export function createInitialP2POrders(): P2POrder[] {
  return [];
}

export function createInitialTradeHistory(): TradeRecord[] {
  return [];
}

export function createInitialPerfSeries(
  totalEquity: number,
  realizedPnlToday: number,
  unrealizedPnl: number
): PerfPoint[] {
  const safeEq = Number.isFinite(totalEquity) ? totalEquity : 0;
  const safeRealized = Number.isFinite(realizedPnlToday) ? realizedPnlToday : 0;
  const safeUnreal = Number.isFinite(unrealizedPnl) ? unrealizedPnl : 0;
  const netToday = safeRealized + safeUnreal;
  const baseEq = Math.max(0, safeEq - netToday);
  const now = Date.now();

  return Array.from({ length: 24 }, (_, i) => {
    const ts = now - (23 - i) * 3600_000;
    const d = new Date(ts);
    const label = d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const progress = i / 23;
    const equity = Number((i === 23 ? safeEq : baseEq + netToday * progress).toFixed(2));
    const realizedCum = Number((safeRealized * progress).toFixed(2));
    const unrealized = Number((safeUnreal * progress).toFixed(2));
    const netPnl = Number((i === 23 ? netToday : realizedCum + unrealized).toFixed(2));
    const hourlyPnl = i === 0 ? 0 : Number(((netToday / 23)).toFixed(2));

    return {
      time: ts,
      label,
      equity,
      realizedCum,
      unrealized,
      netPnl,
      hourlyPnl,
      trades: 0,
    };
  });
}
