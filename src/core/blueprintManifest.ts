import type { ModuleId } from '../types/trading';

export type ArchitectureTierId =
  | 'presentation-shell'
  | 'ui-modules'
  | 'core-engine'
  | 'market-domains'
  | 'data-integration';

export interface BlueprintNode {
  id: string;
  tier: ArchitectureTierId;
  tierNumber: number;
  title: string;
  subtitle: string;
  summary: string;
  layerTag: 'UI LAYER' | 'CORE ENGINE' | 'MARKET DATA' | 'INTEGRATION';
  responsibilities: string[];
  contracts: string[];
  dependsOn: string[];
  consumedBy: string[];
  upgradePath: string;
  targetModule?: ModuleId;
  targetLabel?: string;
}

export const BLUEPRINT_NODES: BlueprintNode[] = [
  {
    id: 'tradesphere-shell',
    tier: 'presentation-shell',
    tierNumber: 1,
    title: 'TRADESPHERE',
    subtitle: 'Web application · Mobile-friendly interface',
    summary:
      'Responsive dark-mode workspace shell isolating every module behind lazy code-splitting, React error boundaries, local-time formatting, and a global DEMO / LIVE mode latch.',
    layerTag: 'UI LAYER',
    responsibilities: [
      'Responsive desktop sidebar, mobile drawer, and single-row command bar',
      'Global DEMO / LIVE trading mode switcher with two-click confirmation',
      'Isolated per-module error boundaries and persistent error log recovery',
      'Automatic browser local-time rendering across clocks, charts, and CSV exports',
    ],
    contracts: ['ModuleId router', 'lazyWithRetry loader', 'ErrorBoundary isolation', 'Toast dispatcher'],
    dependsOn: ['Dashboard', 'AI intelligence', 'Security', 'User accounts'],
    consumedBy: ['End User Browser (Desktop / Mobile)'],
    upgradePath:
      'Redesign layouts, themes, or navigation shells freely without modifying calculations, market-data pollers, or signed Binance endpoints.',
    targetModule: 'overview',
    targetLabel: 'Open Command Centre',
  },
  {
    id: 'ui-dashboard',
    tier: 'ui-modules',
    tierNumber: 2,
    title: 'Dashboard',
    subtitle: 'Command centre & analytics',
    summary:
      'Unified real-time portfolio overview, 24-hour dynamic equity chart, multi-currency switcher (USDT / USD / KES), trading journal, and quantitative PnL analytics.',
    layerTag: 'UI LAYER',
    responsibilities: [
      'Realized & unrealized PnL, total equity, and local-day win/loss tracking',
      '28-day local PnL calendar heatmap and hour-of-day attribution',
      'Trading journal with post-trade reviews, mistake tracking, and CSV export',
    ],
    contracts: ['TradingStore read selectors', 'formatMoney / safeIsoDate', 'Recharts responsive views'],
    dependsOn: ['CORE APPLICATION ENGINE'],
    consumedBy: ['TRADESPHERE shell'],
    upgradePath:
      'Swap chart libraries or add new analytics cards without touching order execution or exchange sync code.',
    targetModule: 'overview',
    targetLabel: 'Open Dashboard',
  },
  {
    id: 'ui-ai',
    tier: 'ui-modules',
    tierNumber: 2,
    title: 'AI intelligence',
    subtitle: 'Pattern scan & calendar',
    summary:
      'Deterministic real-time candlestick and structural pattern recognition paired with the automatic local-time economic calendar and live Binance 8-hour funding countdowns.',
    layerTag: 'UI LAYER',
    responsibilities: [
      'Multi-candle reversal & chart structure detection (Engulfing, Stars, Flags, Double Top/Bottom)',
      'Auto-scanning momentum indicators (EMA 9/21 cross, Bollinger squeeze, RSI divergence)',
      'Rolling local-time macro schedule (US, Kenya CBK/KNBS, EUR, GBP) + live funding windows',
    ],
    contracts: ['detectChartPatterns()', 'buildLocalEconomicCalendar()', 'runMarketScan()'],
    dependsOn: ['CORE APPLICATION ENGINE'],
    consumedBy: ['TRADESPHERE shell'],
    upgradePath:
      'Plug in new technical indicators, ML scoring models, or external economic calendar APIs inside the Core Engine while keeping cards identical.',
    targetModule: 'suite',
    targetLabel: 'Open Pro Tools',
  },
  {
    id: 'ui-security',
    tier: 'ui-modules',
    tierNumber: 2,
    title: 'Security',
    subtitle: 'Permissions & audit logs',
    summary:
      'Dedicated Security Centre evaluating live security posture, verifying Binance API key permissions (flagging withdrawals if enabled), outbound IP whitelisting, kill switch, and unified activity logs.',
    layerTag: 'UI LAYER',
    responsibilities: [
      'Live Security Posture Score (0–100) across server secrets, clock drift, and guardrails',
      'Spot/Futures permission probe verifying withdrawals remain disabled',
      'Two-click Emergency Kill Switch halting automated execution & open orders',
      'Unified server auth + execution + local mode-switch audit log with CSV export',
    ],
    contracts: ['ExchangeExecutionGateway.getSecuritySummary()', 'setKillSwitch()', 'getEgressIp()'],
    dependsOn: ['CORE APPLICATION ENGINE', 'Data and integration layer'],
    consumedBy: ['TRADESPHERE shell'],
    upgradePath:
      'Add hardware-key sign-in, webhook alerts, or multi-operator roles inside the auth layer without changing trading desks.',
    targetModule: 'security',
    targetLabel: 'Open Security Centre',
  },
  {
    id: 'ui-accounts',
    tier: 'ui-modules',
    tierNumber: 2,
    title: 'User accounts',
    subtitle: 'Wallets, modes & Level 3 ops',
    summary:
      'Operator passcode sessions held strictly in memory, live Binance account balance sync, finance manager transfers, and the 3-level Operations pipeline (Monitor → Manage → Automated Execution).',
    layerTag: 'UI LAYER',
    responsibilities: [
      'Scrypt-verified operator sign-in with short-lived in-memory Bearer tokens',
      'Live wallet sync pulling Spot balances, Futures margin, and positionRisk',
      'Isolated DEMO paper ledger vs LIVE Binance automated execution routing',
    ],
    contracts: ['applyBinanceAccountSync()', 'setTradingMode()', 'transferFunds()'],
    dependsOn: ['CORE APPLICATION ENGINE', 'Data and integration layer'],
    consumedBy: ['TRADESPHERE shell'],
    upgradePath:
      'Extend from single operator to multi-user accounts or external database persistence with zero UI desk rewrites.',
    targetModule: 'operations',
    targetLabel: 'Open Operations',
  },
  {
    id: 'core-engine',
    tier: 'core-engine',
    tierNumber: 3,
    title: 'CORE APPLICATION ENGINE',
    subtitle: 'Business logic · Calculations · Alerts · Permissions · Risk controls',
    summary:
      'Pure, framework-free domain engine holding all deterministic trading formulas, tiered MMR liquidation math, pre-trade risk guardrails, dual-gate validation, alert triggers, and security policies.',
    layerTag: 'CORE ENGINE',
    responsibilities: [
      'Calculations: Futures PnL/ROE, tiered MMR liquidation prices, break-even fees, P2P spreads',
      'Alerts: Deterministic price crossing and tracked signal target/stop evaluation',
      'Risk controls: Leverage caps, order/daily notional limits, cooldown timers, daily loss lock',
      'Dual-gate approval: Single-use payload-hashed 120s approval tickets before live orders',
    ],
    contracts: [
      'src/core/calculations.ts',
      'src/core/riskEngine.ts',
      'src/core/alertsEngine.ts',
      'server/layers/riskEngineLayer.ts',
    ],
    dependsOn: ['Crypto markets', 'P2P markets', 'Stocks & ETFs', 'Futures'],
    consumedBy: ['Dashboard', 'AI intelligence', 'Security', 'User accounts'],
    upgradePath:
      'Zero React or HTTP transport dependencies in calculation modules — refine formulas, fees, or risk tiers in one place and every desk updates simultaneously.',
    targetModule: 'operations',
    targetLabel: 'Inspect Risk Gates',
  },
  {
    id: 'mkt-crypto',
    tier: 'market-domains',
    tierNumber: 4,
    title: 'Crypto markets',
    subtitle: '14 Spot pairs & depth',
    summary:
      'Spot market domain tracking 14 live Binance USDT pairs with real-time 24h statistics, OHLCV candlesticks formatted in local time, L2 order book depth, alerts, and portfolio holdings.',
    layerTag: 'MARKET DATA',
    responsibilities: [
      'Live 2.5s cached ticker polling across BTC, ETH, SOL, BNB, XRP, AVAX, LINK, ADA & more',
      'Real Binance Spot OHLCV candles across selectable timeframes',
      'Live L2 bid/ask order book depth and BNB fee-discount execution preview',
    ],
    contracts: ['binanceMarketDataAdapter.fetchTickers()', 'fetchLocalCandles()', 'executeSpotOrder()'],
    dependsOn: ['Data and integration layer'],
    consumedBy: ['CORE APPLICATION ENGINE'],
    upgradePath:
      'Add new quote currencies (FDUSD, USDC, EUR) or more Binance pairs simply by extending the allowlist.',
    targetModule: 'spot',
    targetLabel: 'Open Spot Desk',
  },
  {
    id: 'mkt-p2p',
    tier: 'market-domains',
    tierNumber: 4,
    title: 'P2P markets',
    subtitle: 'KSh flagship & spread scanner',
    summary:
      'Peer-to-peer liquidity domain featuring KSh/USDT (M-Pesa, Equity, KCB, Pesalink, NCBA, Airtel Money) alongside USD, NGN, EUR, and UGX ads, escrow lifecycle, and automated cross-rail spread scanning.',
    layerTag: 'MARKET DATA',
    responsibilities: [
      'Merchant ad management (fixed/floating pricing, limits, active pause)',
      'Order lifecycle (Pending → Paid receipt → Escrow release / Dispute)',
      'Automated KSh cross-rail round-trip arbitrage profit calculation',
    ],
    contracts: ['calculateP2PSpread()', 'createP2POrder()', 'publishP2PAd()'],
    dependsOn: ['Data and integration layer'],
    consumedBy: ['CORE APPLICATION ENGINE'],
    upgradePath:
      'Attach a live P2P merchant feed or mobile-money verification webhook without altering escrow state logic.',
    targetModule: 'p2p',
    targetLabel: 'Open P2P Desk',
  },
  {
    id: 'mkt-stocks',
    tier: 'market-domains',
    tierNumber: 4,
    title: 'Stocks & ETFs',
    subtitle: '10 US equities & 5 ETFs',
    summary:
      'Traditional equities domain covering large-cap NASDAQ/NYSE stocks and index ETFs with analyst targets, valuation metrics, price alerts, watchlist, and pattern detection.',
    layerTag: 'MARKET DATA',
    responsibilities: [
      'Sector classification, beta, dividend yield, 52-week range tracking',
      'Commission-free market & limit equity order simulation',
      'Shared pattern scanner & trading journal integration',
    ],
    contracts: ['executeStockOrder()', 'addStockAlert()', 'StockAsset schema'],
    dependsOn: ['Data and integration layer'],
    consumedBy: ['CORE APPLICATION ENGINE'],
    upgradePath:
      'Swap in a real equities broker adapter (e.g., Alpaca, Polygon, Interactive Brokers) behind the MarketDataFeedAdapter interface.',
    targetModule: 'stocks',
    targetLabel: 'Open Stock Desk',
  },
  {
    id: 'mkt-futures',
    tier: 'market-domains',
    tierNumber: 4,
    title: 'Futures',
    subtitle: 'USDT-M perpetuals & margin',
    summary:
      'Derivatives domain for LONG/SHORT perpetual positions supporting Isolated & Cross margin, 1x–125x leverage sensitivity, live funding rates, mark prices, TP/SL triggers, and reduce-only close.',
    layerTag: 'MARKET DATA',
    responsibilities: [
      'Real Binance Futures premiumIndex mark prices & 8-hour funding settlements',
      'Tiered Maintenance Margin Rate (MMR 0.4% → 12.5%) liquidation calculations',
      'Live positionRisk sync and reduce-only market flattening',
    ],
    contracts: ['calculateTieredLiquidationPrice()', 'openFuturesPosition()', 'closePosition()'],
    dependsOn: ['Data and integration layer'],
    consumedBy: ['CORE APPLICATION ENGINE'],
    upgradePath:
      'Add COIN-M perpetuals or portfolio margin calculations inside the Futures module without affecting Spot or P2P.',
    targetModule: 'futures',
    targetLabel: 'Open Futures Desk',
  },
  {
    id: 'data-integration',
    tier: 'data-integration',
    tierNumber: 5,
    title: 'Data and integration layer',
    subtitle: 'Exchange APIs · Broker APIs · Market data providers · Storage',
    summary:
      'Server-isolated integration boundary enforcing strict HTTPS host allowlists, HMAC-SHA256 request signing, automatic server clock offset calibration, caching, and bounded browser persistence.',
    layerTag: 'INTEGRATION',
    responsibilities: [
      'Hardcoded official Binance HTTPS host allowlist (Spot & Futures, Testnet & Mainnet)',
      'Server-side HMAC-SHA256 signing — API keys & secrets never leave process.env',
      'Automatic clock offset calibration with -1021 drift auto-retry & response caching',
      'Bounded local persistence adapter with schema validation and quota safeguards',
    ],
    contracts: [
      'server/layers/exchangeExecutionLayer.ts',
      'server/layers/marketDataLayer.ts',
      'server/layers/authSecurityLayer.ts',
      'src/integrations/exchangeGateway.ts',
    ],
    dependsOn: ['Binance REST APIs', 'Server process.env secrets', 'Local Persistence'],
    consumedBy: ['Crypto markets', 'P2P markets', 'Stocks & ETFs', 'Futures', 'Security'],
    upgradePath:
      'Add secondary exchanges (Bybit, OKX, Coinbase) or a managed database by implementing new adapters here — zero changes required in UI desks.',
    targetModule: 'security',
    targetLabel: 'Verify Live Connection',
  },
];

export const LAYER_DEPENDENCY_MATRIX = [
  {
    layer: '1. User Interface (React Views)',
    modules: 'Dashboard, Pro Tools, Security Centre, Trading Desks, Operations',
    allowedDeps: 'Core Engine selectors, Store actions, Formatting utilities',
    forbidden: 'Direct Binance HTTP calls, API keys, raw HMAC signing, inline fee formulas',
    upgradeBenefit: 'Restyle or swap charts/components without touching money math or exchange code',
  },
  {
    layer: '2. Trading Calculations & Core Engine',
    modules: 'calculations.ts, riskEngine.ts, alertsEngine.ts, proEngines.ts, indicators.ts',
    allowedDeps: 'Pure TypeScript types only (zero React, DOM, or fetch calls)',
    forbidden: 'Browser globals, direct API requests, UI state mutation',
    upgradeBenefit: 'Update MMR tiers, fees, indicators, or risk rules once across every desk',
  },
  {
    layer: '3. Market-Data Collection',
    modules: 'marketDataProvider.ts, server/layers/marketDataLayer.ts',
    allowedDeps: 'Allowlisted public feed endpoints, local-time candle normalization, TTL caches',
    forbidden: 'Signed account secrets, order execution, React rendering',
    upgradeBenefit: 'Add WebSocket streams or stock/FX brokers without changing calculation engines',
  },
  {
    layer: '4. Exchange & Storage Integrations',
    modules: 'exchangeGateway.ts, storageAdapter.ts, server/layers/exchangeExecutionLayer.ts, authSecurityLayer.ts',
    allowedDeps: 'Server-side process.env secrets, HMAC-SHA256 signing, operator auth middleware',
    forbidden: 'Exposing keys to browser, bypassing dual-gate risk checks, wildcard CORS',
    upgradeBenefit: 'Add extra exchanges or persistent databases behind identical gateway contracts',
  },
];
