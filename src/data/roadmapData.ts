import { ModuleId } from '../types/trading';

export type RoadmapTaskStatus = 'completed' | 'in_progress' | 'planned';

export interface LocalRoadmapOverride {
  status: RoadmapTaskStatus;
  ownerNote?: string;
  updatedAt: number;
}

export interface RoadmapTask {
  key: string;
  order: number;
  title: string;
  detail: string;
  defaultStatus: RoadmapTaskStatus;
  jumpModule?: ModuleId;
  jumpLabel?: string;
}

export interface RoadmapPhase {
  phase: number;
  code: string;
  title: string;
  subtitle: string;
  deliverable: string;
  accentHex: string;
  tasks: RoadmapTask[];
}

const ROADMAP_OVERRIDES_KEY = 'tup_roadmap_overrides_v1';

export const DEVELOPMENT_ROADMAP: RoadmapPhase[] = [
  {
    phase: 1,
    code: 'PHASE 1',
    title: 'Core Infrastructure & Security Cell',
    subtitle: 'Modular shell, Firebase RBAC & private PII isolation, Express API proxy, and real-time market feed foundation.',
    deliverable: 'Working Application Cell',
    accentHex: '#0ECB81',
    tasks: [
      {
        key: 'p1_dashboard_shell',
        order: 1,
        title: 'Institutional Multi-Module Dashboard Shell',
        detail: '19 workspace views with responsive drawer, E.A.T clock, currency toggle (USDT/USD/KES), and lazy chunk recovery.',
        defaultStatus: 'completed',
        jumpModule: 'overview',
        jumpLabel: 'Command Centre',
      },
      {
        key: 'p1_auth_onboarding',
        order: 2,
        title: 'Google Authentication & Trader Onboarding',
        detail: 'Firebase Auth sign-in with atomic first-time profile provisioning, private PII subcollection, and session verification.',
        defaultStatus: 'completed',
        jumpModule: 'roadmap',
        jumpLabel: 'Account Tab',
      },
      {
        key: 'p1_firestore_rbac',
        order: 3,
        title: 'Hardened Cloud Firestore & 4-Tier RBAC',
        detail: '9 security-isolated collections with default-deny rules, daily quota enforcement, and append-only audit logging.',
        defaultStatus: 'completed',
        jumpModule: 'security',
        jumpLabel: 'Security Centre',
      },
      {
        key: 'p1_express_proxy',
        order: 4,
        title: 'Express API Proxy & Operator Auth Gate',
        detail: 'Server-side Binance HMAC signer, rate limiting, security headers, error scrubbing, and timing-safe operator tokens.',
        defaultStatus: 'completed',
        jumpModule: 'architecture',
        jumpLabel: 'Architecture',
      },
    ],
  },
  {
    phase: 2,
    code: 'PHASE 2',
    title: 'Sub-Second Market Data & High-Speed Feeds',
    subtitle: 'WebSocket + multiplexed ticker ingestion, multi-timeframe OHLCV hydration, and macro news/earnings calendars.',
    deliverable: 'Sub-Second Feed Pipeline',
    accentHex: '#38BDF8',
    tasks: [
      {
        key: 'p2_hs_collection',
        order: 1,
        title: 'High-Speed Collection Engine (<1s)',
        detail: 'Server-side Binance Futures & Spot ticker multiplexers paired with Yahoo Finance & Nasdaq equity polling and SSE push.',
        defaultStatus: 'completed',
        jumpModule: 'autopilot',
        jumpLabel: 'Pipeline',
      },
      {
        key: 'p2_candle_indicators',
        order: 2,
        title: 'Multi-Timeframe OHLCV & Technical Confluence',
        detail: 'Real-time EMA(9/21/50/200), RSI(14), MACD, Bollinger Bands, ATR, and ADX scoring across 1m–1D candles.',
        defaultStatus: 'completed',
        jumpModule: 'terminal',
        jumpLabel: 'Pro Terminal',
      },
      {
        key: 'p2_macro_calendar',
        order: 3,
        title: 'E.A.T Macro Calendar & Multi-Source News',
        detail: 'FairEconomy macro prints, Nasdaq earnings, and aggregated crypto/equity headlines with 429 cache backoff.',
        defaultStatus: 'completed',
        jumpModule: 'calendar',
        jumpLabel: 'Calendar',
      },
    ],
  },
  {
    phase: 3,
    code: 'PHASE 3',
    title: 'Multi-Asset Execution & Spot Advisory',
    subtitle: 'USDⓈ-M / COIN-M Futures, US Stocks/ETFs/NSE Equities, M-Pesa P2P arbitrage, and Spot buy/sell zone indicators.',
    deliverable: 'Multi-Asset Trading Suite',
    accentHex: '#F0B90B',
    tasks: [
      {
        key: 'p3_futures_desk',
        order: 1,
        title: 'Binance USDⓈ-M & COIN-M Futures Desk',
        detail: 'Server-signed order routing with mandatory pre-attached Stop-Loss & Take-Profit protection brackets.',
        defaultStatus: 'completed',
        jumpModule: 'futures',
        jumpLabel: 'Futures Desk',
      },
      {
        key: 'p3_stocks_nse',
        order: 2,
        title: 'US Equities, ETFs & NSE Kenya Automation',
        detail: 'Full institutional automation and fundamental scorecards across US mega-caps, ETFs, and 10 Nairobi Securities Exchange leaders.',
        defaultStatus: 'completed',
        jumpModule: 'stocks',
        jumpLabel: 'Stocks & NSE',
      },
      {
        key: 'p3_spot_signals',
        order: 3,
        title: 'Spot Buy/Sell Advisory Desk (Manual Mode)',
        detail: 'Spot automated execution suspended per operator policy; surfaces precision Buy/Sell zone indicators and price alerts.',
        defaultStatus: 'completed',
        jumpModule: 'spot',
        jumpLabel: 'Spot Desk',
      },
      {
        key: 'p3_p2p_mpesa',
        order: 4,
        title: 'P2P M-Pesa & East Africa Arbitrage Desk',
        detail: 'Real-time KES/USDT/NGN/UGX spread scanner and merchant ad/order workflow (awaiting final blueprint spec).',
        defaultStatus: 'in_progress',
        jumpModule: 'p2p',
        jumpLabel: 'P2P Desk',
      },
    ],
  },
  {
    phase: 4,
    code: 'PHASE 4',
    title: '9-Engine Decoupled Autonomous Architecture',
    subtitle: 'Independent scanning, confirmation, automated routing, capital protection, and reporting engines running 24/7.',
    deliverable: 'Autonomous Engine Mesh',
    accentHex: '#A78BFA',
    tasks: [
      {
        key: 'p4_market_engines',
        order: 1,
        title: 'Futures, Stock, Spot & P2P Scanning Engines',
        detail: 'Two-stage scanning followed by pro indicator confluence and multi-timeframe consensus checks.',
        defaultStatus: 'completed',
        jumpModule: 'autopilot',
        jumpLabel: '24/7 Autopilot',
      },
      {
        key: 'p4_confirm_route',
        order: 2,
        title: 'Confirmation & Automated Placement Engines',
        detail: 'Pre-trade risk gate verifies R:R, spread, margin, and regime alignment before intelligent order placement.',
        defaultStatus: 'completed',
        jumpModule: 'autopilot',
        jumpLabel: 'Approvals',
      },
      {
        key: 'p4_capital_shield',
        order: 3,
        title: '24/7 Executed-Order Protection Engine',
        detail: 'Continuously audits open trades for missing SL/TP, structural reversals, or low-probability TP stalls and auto-cancels/hedges.',
        defaultStatus: 'completed',
        jumpModule: 'autopilot',
        jumpLabel: 'Capital Shield',
      },
      {
        key: 'p4_reporter_engine',
        order: 4,
        title: 'Reporter Engine & Account Telemetry',
        detail: 'Gathers equity, margin utilization, realized/unrealized movement, and protected risk into unified reports.',
        defaultStatus: 'completed',
        jumpModule: 'operations',
        jumpLabel: 'Operations',
      },
    ],
  },
  {
    phase: 5,
    code: 'PHASE 5',
    title: 'AI Intelligence, Journal & Mastery Academy',
    subtitle: 'Pattern detection, mistake cost diagnostics, interactive trading curriculum, and Telegram mission control.',
    deliverable: 'Trader Edge Feedback Loop',
    accentHex: '#FB923C',
    tasks: [
      {
        key: 'p5_journal_mistakes',
        order: 1,
        title: 'Structured Trade Journal & Mistake Detector',
        detail: 'Auto-links trades to entry/exit theses, R-multiples, E.A.T sessions, and cost-ranked behavioral mistake tags.',
        defaultStatus: 'completed',
        jumpModule: 'journal',
        jumpLabel: 'Journal',
      },
      {
        key: 'p5_academy_curriculum',
        order: 2,
        title: '12-Lesson Pro Trading Academy',
        detail: 'Interactive tutorials, R:R expectancy calculator, E.A.T liquidity guide, and graded quizzes tied to journal mistakes.',
        defaultStatus: 'completed',
        jumpModule: 'journal',
        jumpLabel: 'Academy',
      },
      {
        key: 'p5_telegram_command',
        order: 3,
        title: 'Live-Aware Telegram Operator Assistant',
        detail: 'Context-aware Telegram command bridge reporting live positions, autopilot decisions, equity, and protection alerts.',
        defaultStatus: 'completed',
        jumpModule: 'autopilot',
        jumpLabel: 'Telegram Link',
      },
    ],
  },
  {
    phase: 6,
    code: 'PHASE 6',
    title: 'Production Hardening, Audits & Source Portability',
    subtitle: 'Encrypted local vaults, operator source ZIP exports, continuous error recovery, and mainnet readiness controls.',
    deliverable: 'Production Deployment Readiness',
    accentHex: '#F472B6',
    tasks: [
      {
        key: 'p6_encrypted_vaults',
        order: 1,
        title: 'AES-256-GCM Encrypted Runtime Persistence',
        detail: 'Disk-backed state preservation across browser reloads and server restarts for positions, autopilot state, and Telegram links.',
        defaultStatus: 'completed',
        jumpModule: 'security',
        jumpLabel: 'Vault Status',
      },
      {
        key: 'p6_source_export',
        order: 2,
        title: 'Sanitized Full-App Source ZIP Exporter',
        detail: 'Zero-secret PKZIP archive download gated by operator authentication for full code inspection and auditing.',
        defaultStatus: 'completed',
        jumpModule: 'security',
        jumpLabel: 'Export ZIP',
      },
      {
        key: 'p6_live_launch_gate',
        order: 3,
        title: 'Mainnet Launch Governance & Quota Guardrails',
        detail: 'Admin-controlled global launch switches, Tier usage limits, and live mainnet arming safeguards.',
        defaultStatus: 'in_progress',
        jumpModule: 'launch',
        jumpLabel: 'Launch Readiness',
      },
    ],
  },
];

export function loadLocalRoadmapOverrides(): Record<string, LocalRoadmapOverride> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ROADMAP_OVERRIDES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, LocalRoadmapOverride> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue;
      const obj = v as Record<string, unknown>;
      const status = obj.status;
      if (status !== 'completed' && status !== 'in_progress' && status !== 'planned') continue;
      clean[k] = {
        status,
        ownerNote: typeof obj.ownerNote === 'string' ? obj.ownerNote.slice(0, 500) : '',
        updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
      };
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveLocalRoadmapOverrides(overrides: Record<string, LocalRoadmapOverride>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ROADMAP_OVERRIDES_KEY, JSON.stringify(overrides));
  } catch {
    // ignore storage quota failures
  }
}
