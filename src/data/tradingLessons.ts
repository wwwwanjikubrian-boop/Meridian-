import { ModuleId } from '../types/trading';

export type LessonLevel = 'Beginner' | 'Intermediate' | 'Advanced';

export type LessonTrack =
  | 'Technical Analysis'
  | 'Risk & Sizing'
  | 'Futures Mastery'
  | 'Stocks & NSE'
  | 'P2P & M-Pesa'
  | 'Macro & Psychology';

export interface LessonQuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface TradingLesson {
  id: string;
  code: string;
  track: LessonTrack;
  level: LessonLevel;
  durationMin: number;
  title: string;
  summary: string;
  fixesMistakes: string[];
  keyTakeaways: string[];
  steps: Array<{ heading: string; body: string }>;
  workedExample: {
    title: string;
    formula: string;
    breakdown: string[];
    verdict: string;
  };
  commonTrap: string;
  checklist: string[];
  practiceModule: ModuleId;
  practiceLabel: string;
  quiz: LessonQuizQuestion[];
}

export interface EducationProgressState {
  completedIds: string[];
  bookmarkedIds: string[];
  quizScores: Record<string, { correct: number; total: number; completedAt: number }>;
}

const AUTO_RECORD_KEY = 'tup_journal_auto_record_v1';
const EDU_PROGRESS_KEY = 'tup_academy_progress_v1';

export const LESSON_TRACKS: LessonTrack[] = [
  'Technical Analysis',
  'Risk & Sizing',
  'Futures Mastery',
  'Stocks & NSE',
  'P2P & M-Pesa',
  'Macro & Psychology',
];

export const RR_BREAKEVEN_MATRIX: Array<{
  rrLabel: string;
  breakevenWrPct: number;
  evAt40Wr: string;
  evAt50Wr: string;
  evAt60Wr: string;
}> = [
  { rrLabel: '1 : 1.0', breakevenWrPct: 50.0, evAt40Wr: '-0.20R', evAt50Wr: '0.00R', evAt60Wr: '+0.20R' },
  { rrLabel: '1 : 1.5', breakevenWrPct: 40.0, evAt40Wr: '0.00R', evAt50Wr: '+0.25R', evAt60Wr: '+0.50R' },
  { rrLabel: '1 : 2.0', breakevenWrPct: 33.3, evAt40Wr: '+0.20R', evAt50Wr: '+0.50R', evAt60Wr: '+0.80R' },
  { rrLabel: '1 : 2.5', breakevenWrPct: 28.6, evAt40Wr: '+0.40R', evAt50Wr: '+0.75R', evAt60Wr: '+1.10R' },
  { rrLabel: '1 : 3.0', breakevenWrPct: 25.0, evAt40Wr: '+0.60R', evAt50Wr: '+1.00R', evAt60Wr: '+1.40R' },
];

export const EAT_SESSION_GUIDE: Array<{
  session: string;
  eatHours: string;
  startHour: number;
  endHour: number;
  color: string;
  bestFor: string;
}> = [
  {
    session: 'Asian Liquidity Window',
    eatHours: '03:00 – 10:00 EAT',
    startHour: 3,
    endHour: 10,
    color: '#38BDF8',
    bestFor: 'Range sweeps, BTC/ETH overnight accumulation & mean-reversion levels',
  },
  {
    session: 'NSE Nairobi Equity Floor',
    eatHours: '09:00 – 15:00 EAT',
    startHour: 9,
    endHour: 15,
    color: '#0ECB81',
    bestFor: 'SCOM, EQTY, KCB, EABL value entries & M-Pesa P2P peak volume',
  },
  {
    session: 'London Open Session',
    eatHours: '10:00 – 16:30 EAT',
    startHour: 10,
    endHour: 16.5,
    color: '#F0B90B',
    bestFor: 'Breakout expansions, USD liquidity sweeps & EUR/GBP cross flows',
  },
  {
    session: 'London / New York Overlap',
    eatHours: '15:30 – 19:00 EAT',
    startHour: 15.5,
    endHour: 19,
    color: '#A78BFA',
    bestFor: 'Highest daily crypto volatility, US cash open & major CPI/NFP macro prints',
  },
  {
    session: 'New York Afternoon Session',
    eatHours: '19:00 – 23:00 EAT',
    startHour: 19,
    endHour: 23,
    color: '#FB923C',
    bestFor: 'US tech/ETF closing momentum (NVDA, SPY, QQQ) & profit-taking reversals',
  },
];

export const TRADING_LESSONS: TradingLesson[] = [
  {
    id: 'ta-entry-timing',
    code: 'TA-01',
    track: 'Technical Analysis',
    level: 'Beginner',
    durationMin: 6,
    title: 'Precision Retest Entries vs Chasing Breakouts',
    summary:
      'Eliminate late entries by waiting for candle closes and pullback retests onto broken support or EMA(9/21) demand zones.',
    fixesMistakes: ['Late Entry', 'Chased Candle'],
    keyTakeaways: [
      'Never market-buy more than 0.5× ATR(14) away from your invalidation level.',
      'A valid breakout retest holds the prior resistance flip with lower pullback volume.',
      'Limit orders at key zones compress stop distance and immediately boost Risk:Reward.',
    ],
    steps: [
      {
        heading: '1. Mark the Structural Level Before Candle Close',
        body: 'Draw the horizontal resistance or range high on your 1H or 4H chart before executing on the 15m chart.',
      },
      {
        heading: '2. Wait for Body Close + Pullback',
        body: 'Allow the impulse candle to close above structure, then stage a limit bid at the 38%–50% wick or EMA(21) confluence.',
      },
      {
        heading: '3. Reject Overextended Signals',
        body: 'If RSI(14) > 74 on entry timeframe or price is stretched > 1.2× ATR from EMA(21), skip the trade and wait for the next setup.',
      },
    ],
    workedExample: {
      title: 'SOLUSDT 15m Breakout Retest',
      formula: 'Max Chase Distance = Entry Anchor + 0.5 × ATR(14)',
      breakdown: [
        'Breakout level = $218.00 | ATR(14) = $2.40 -> Max acceptable buy = $219.20',
        'Chased market entry at $221.50 forces a $4.50 stop ($217.00) -> 1:1.1 R:R',
        'Limit retest entry at $218.30 tightens stop to $217.00 ($1.30 risk) -> 1:3.2 R:R',
      ],
      verdict: 'Waiting for the retest multiplies reward efficiency by nearly 3× for identical thesis risk.',
    },
    commonTrap:
      'Clicking market buy mid-candle because the green bar looks unstoppable — almost always results in buying the local wick high right before a pullback.',
    checklist: [
      '15m/1H breakout candle has already closed cleanly.',
      'Entry is within 0.5× ATR(14) of structural support or EMA(21).',
      'Planned Risk:Reward is at least 1:1.8 after fees.',
    ],
    practiceModule: 'terminal',
    practiceLabel: 'Practice in Pro Terminal',
    quiz: [
      {
        id: 'q1',
        question: 'When is a breakout entry considered dangerously overextended?',
        options: [
          'When entry is > 0.5× ATR(14) past the structural trigger without a retest',
          'When volume increases on the breakout candle',
          'When the higher timeframe trend agrees',
          'When Stop-Loss is placed cleanly below structure',
        ],
        correctIndex: 0,
        explanation:
          'Entering far past the structural anchor inflates stop distance, shrinks R:R, and leaves you exposed to normal retest pullbacks.',
      },
      {
        id: 'q2',
        question: 'What confirms a healthy resistance-turned-support retest?',
        options: [
          'Massive panic selling volume breaking straight through the zone',
          'Price holds the zone on lighter pullback volume followed by rejection wicks',
          'Removing your Stop-Loss to give the trade room',
          'Doubling leverage during the dip',
        ],
        correctIndex: 1,
        explanation: 'Orderly, lower-volume pullbacks that respect broken resistance indicate genuine buyer absorption.',
      },
    ],
  },
  {
    id: 'ta-trend-structure',
    code: 'TA-02',
    track: 'Technical Analysis',
    level: 'Intermediate',
    durationMin: 7,
    title: 'Multi-Timeframe Trend Alignment & ADX Filtering',
    summary:
      'Align lower-timeframe execution triggers with higher-timeframe EMA(20/50) direction and ADX trend strength to stop fighting momentum.',
    fixesMistakes: ['Against Trend'],
    keyTakeaways: [
      'A 15m setup carries far higher expectancy when 1H and 4H EMA trends point the same direction.',
      'ADX below 15 signals choppy range conditions where breakout strategies suffer whipsaws.',
      'Never short strong higher-high/higher-low trends purely because RSI looks overbought.',
    ],
    steps: [
      {
        heading: '1. Top-Down Hierarchy (4H -> 1H -> 15m)',
        body: 'Check 4H swing structure and EMA(21)/EMA(50) slope first. Trade only in the direction of at least 2 of 3 timeframes.',
      },
      {
        heading: '2. Read ADX & DI+/DI- Separation',
        body: 'Look for ADX rising above 18 before deploying trend-continuation size; treat ADX < 15 as mean-reversion or stand-aside territory.',
      },
      {
        heading: '3. Require Structural Shift for Reversals',
        body: 'Wait for a confirmed Lower-High or Higher-Low break of market structure before taking counter-trend positions.',
      },
    ],
    workedExample: {
      title: 'BTCUSDT 3-Timeframe Consensus Filter',
      formula: 'MTF Score = Sign(15m EMA) + Sign(1H EMA) + Sign(4H EMA)',
      breakdown: [
        '4H Bullish (+1), 1H Bullish (+1), 15m Pullback Turning Up (+1) -> 3/3 Bullish Alignment',
        'ADX(14) = 26.4 -> Active trending regime confirmed',
        'Counter-trend short rejected by Confirmation Engine -> Avoids squeeze loss',
      ],
      verdict: 'Filtering out counter-trend noise raises win rate and eliminates emotional squeeze stops.',
    },
    commonTrap:
      'Shorting a roaring uptrend simply because RSI touched 72; strong trends can stay overbought for days while shaking out early counter-trend shorts.',
    checklist: [
      'Checked 4H and 1H market structure before looking at 5m/15m.',
      'Confirmed ADX trend strength supports your strategy type.',
      'Trade direction agrees with primary institutional flow.',
    ],
    practiceModule: 'autopilot',
    practiceLabel: 'Inspect MTF Engine Signals',
    quiz: [
      {
        id: 'q1',
        question: 'What does an ADX reading below 15 typically indicate?',
        options: [
          'An explosive parabolic breakout',
          'Weak trend / choppy sideways range prone to breakout fakeouts',
          'Guaranteed bullish reversal',
          'Zero market liquidity',
        ],
        correctIndex: 1,
        explanation: 'Low ADX indicates weak directional momentum where breakout trades frequently get chopped.',
      },
    ],
  },
  {
    id: 'risk-position-sizing',
    code: 'RS-01',
    track: 'Risk & Sizing',
    level: 'Beginner',
    durationMin: 6,
    title: 'Exact Risk-Based Position Sizing Formula',
    summary:
      'Calculate exact contract or share quantity from your stop distance so no single trade ever risks more than 1%–2% of equity.',
    fixesMistakes: ['Sized Too Big', 'Over-Leveraged'],
    keyTakeaways: [
      'Position size depends on Stop-Loss distance — NOT a fixed dollar margin per trade.',
      'Wider stops require smaller quantity; tighter stops allow larger quantity with identical dollar risk.',
      'Capping single-trade risk at 1%–2% allows you to survive a 10-loss streak intact.',
    ],
    steps: [
      {
        heading: '1. Define Dollar Risk Budget First',
        body: 'Multiply total trading equity by your chosen risk percent (e.g. $5,000 × 1.5% = $75 maximum loss).',
      },
      {
        heading: '2. Measure Invalidation Distance',
        body: 'Compute exact dollar risk per unit: |Entry Price − Stop-Loss Price|.',
      },
      {
        heading: '3. Solve Position Quantity',
        body: 'Divide Dollar Risk Budget by per-unit stop distance. Only then choose leverage sufficient to cover margin.',
      },
    ],
    workedExample: {
      title: 'ETHUSDT Long Sizing on a $4,000 Account',
      formula: 'Qty = (Equity × Risk%) ÷ |Entry − StopLoss|',
      breakdown: [
        'Account = $4,000 | Max Risk = 1.5% ($60.00)',
        'Entry = $3,400 | Structural Stop = $3,320 -> Stop distance = $80',
        'Correct Qty = $60 ÷ $80 = 0.75 ETH ($2,550 notional)',
      ],
      verdict: 'Even if stopped out at $3,320, account drawdown is strictly capped at $60 (-1.5%).',
    },
    commonTrap:
      'Picking random margin ($500 × 10× leverage) without measuring stop distance first — one volatile candle can wipe 10%+ of the account.',
    checklist: [
      'Calculated Dollar Risk = Equity × Risk% (≤ 2%).',
      'Measured exact |Entry − Stop-Loss| distance.',
      'Reduced size if high volatility widens stop distance.',
    ],
    practiceModule: 'journal',
    practiceLabel: 'Open Risk Calculator',
    quiz: [
      {
        id: 'q1',
        question: 'Account is $2,000, risk is 1% ($20), entry is $100, and stop-loss is $95. What is the correct quantity?',
        options: ['2 units', '4 units', '10 units', '20 units'],
        correctIndex: 1,
        explanation: 'Risk per unit is $5 ($100 − $95). $20 ÷ $5 = 4 units.',
      },
    ],
  },
  {
    id: 'risk-stop-loss',
    code: 'RS-02',
    track: 'Risk & Sizing',
    level: 'Beginner',
    durationMin: 5,
    title: 'Mandatory Hard Stop-Loss & Capital Protection Rules',
    summary:
      'Protect your balance from catastrophic tail events by attaching server-side Stop-Loss brackets and never widening invalidation.',
    fixesMistakes: ['No Stop-Loss', 'Moved Stop-Loss'],
    keyTakeaways: [
      'A trade without a hard exchange Stop-Loss exposes 100% of cross margin to black-swan wicks.',
      'Place stops beyond structural liquidity + 0.3×–0.5× ATR buffer to avoid routine noise.',
      'Only move stops toward breakeven or profit — never widen a losing stop.',
    ],
    steps: [
      {
        heading: '1. Define Objective Invalidation',
        body: 'Ask: at what exact price is my trade thesis mathematically wrong? Place your Stop-Loss just beyond that swing point.',
      },
      {
        heading: '2. Attach Bracket Orders Immediately',
        body: 'Verify Binance/broker Stop-Loss & Take-Profit orders are active immediately after execution (verified by the Protection Engine).',
      },
      {
        heading: '3. Auto-Cancel Reversed / Hopeless Trades',
        body: 'If structure breaks sharply against your direction with low probability of recovery before TP, cut losses early rather than hoping.',
      },
    ],
    workedExample: {
      title: 'Why Widening a Stop Destroys Expectancy',
      formula: 'Drawdown Recovery Required = Loss% ÷ (1 − Loss%)',
      breakdown: [
        'Respecting -2% Stop-Loss requires only +2.04% to recover back to peak',
        'Removing SL and suffering -25% drawdown requires +33.3% gain just to break even',
        'Suffering -50% drawdown requires +100% gain to recover',
      ],
      verdict: 'Small automated losses protect compounding; one unprotected loss can erase weeks of gains.',
    },
    commonTrap:
      'Using "mental stops" because you fear getting wicked out — when price drops fast, hesitation turns a -1R loss into -6R.',
    checklist: [
      'Hard exchange Stop-Loss attached at order creation.',
      'Stop placed beyond logical swing high/low + ATR buffer.',
      'Committed to zero manual stop widening.',
    ],
    practiceModule: 'autopilot',
    practiceLabel: 'Inspect Capital Protection Engine',
    quiz: [
      {
        id: 'q1',
        question: 'If you lose 50% of your trading account, how much gain is required just to get back to breakeven?',
        options: ['50%', '75%', '100%', '125%'],
        correctIndex: 2,
        explanation: 'Turning $500 back into $1,000 requires a +100% return.',
      },
    ],
  },
  {
    id: 'risk-rr-expectancy',
    code: 'RS-03',
    track: 'Risk & Sizing',
    level: 'Intermediate',
    durationMin: 6,
    title: 'Positive Expectancy, R-Multiples & Scaling Winners',
    summary:
      'Master Risk:Reward math and partial profit-taking so you can remain consistently profitable even with a 40%–45% win rate.',
    fixesMistakes: ['Early Exit'],
    keyTakeaways: [
      'Expectancy (R) = (Win% × Avg Win R) − (Loss% × 1R).',
      'At 1:2 R:R, you only need a 33.4% win rate to be profitable before fees.',
      'Taking 40%–50% off at +1.2R and moving SL to breakeven removes anxiety while letting runners reach +2.5R.',
    ],
    steps: [
      {
        heading: '1. Reject Sub-1.5 R:R Setups',
        body: 'If nearby resistance caps upside before 1.5× your stop distance, skip the entry or wait for a deeper pullback.',
      },
      {
        heading: '2. Grade Performance in R-Multiples',
        body: 'Evaluate trades by R earned (+2.1R vs -1.0R) rather than raw dollars so position size differences stay normalized.',
      },
      {
        heading: '3. Rule-Based Partial Scaling',
        body: 'Pre-plan partial TP1 (+1R to +1.5R) and trail remaining size behind higher lows or EMA(21) rather than panic-closing.',
      },
    ],
    workedExample: {
      title: '100-Trade Expectancy Comparison',
      formula: 'EV = (WR × R_win) − ((1 − WR) × 1R)',
      breakdown: [
        'System A (70% WR, 1:0.5 R:R): (0.70 × 0.5) − (0.30 × 1.0) = +0.05R/trade (fragile)',
        'System B (45% WR, 1:2.2 R:R): (0.45 × 2.2) − (0.55 × 1.0) = +0.44R/trade (+44R over 100 trades)',
      ],
      verdict: 'Letting winning trades reach planned Take-Profit matters far more than chasing a high win rate.',
    },
    commonTrap:
      'Closing winners at +0.4R out of fear while letting losers run all the way to -1.0R — flips positive-edge setups negative.',
    checklist: [
      'Minimum 1:1.5 (ideally 1:2+) Risk:Reward to clean target.',
      'Predefined partial TP / trailing stop plan written before entry.',
      'No manual panic exits while structure remains intact.',
    ],
    practiceModule: 'journal',
    practiceLabel: 'View Expectancy Analytics',
    quiz: [
      {
        id: 'q1',
        question: 'With an average win of +2.0R and average loss of -1.0R, what is your breakeven win rate?',
        options: ['50.0%', '40.0%', '33.3%', '25.0%'],
        correctIndex: 2,
        explanation: '1 ÷ (1 + 2.0) = 33.3% breakeven win rate.',
      },
    ],
  },
  {
    id: 'fut-leverage-liq',
    code: 'FUT-01',
    track: 'Futures Mastery',
    level: 'Intermediate',
    durationMin: 7,
    title: 'Perpetual Futures Leverage, Isolated Margin & Funding Rates',
    summary:
      'Separate account leverage from actual trade risk, protect liquidation buffers using Isolated margin, and track 8-hour funding costs.',
    fixesMistakes: ['Over-Leveraged'],
    keyTakeaways: [
      'Use Isolated margin on tactical trades so one liquidation cannot drain your entire Futures wallet.',
      'Liquidation price must ALWAYS sit well outside your Stop-Loss price.',
      'High positive funding (> +0.05% per 8h) warns of crowded longs and squeeze vulnerability.',
    ],
    steps: [
      {
        heading: '1. Isolated vs Cross Margin Discipline',
        body: 'Default to Isolated margin for directional intraday trades; reserve Cross only for hedged low-leverage portfolios.',
      },
      {
        heading: '2. Keep Liquidation 2× Beyond Stop-Loss',
        body: 'Never raise leverage so high that maintenance margin triggers before your planned technical invalidation.',
      },
      {
        heading: '3. Factor Funding & Maker/Taker Fees',
        body: 'On Binance USDⓈ-M Futures, maker limit orders (0.02%) cut fee drag vs taker market orders (0.05%).',
      },
    ],
    workedExample: {
      title: 'Isolated 3× vs 25× Liquidation Buffer on BTCUSDT',
      formula: 'Approx Long Liq Distance ≈ (1 ÷ Leverage) − Maintenance Margin Rate',
      breakdown: [
        'At 25× leverage: ~3.5% move triggers liquidation (extremely fragile to 15m wicks)',
        'At 3× leverage: ~32.8% buffer — structural 2% Stop-Loss triggers cleanly with zero liquidation risk',
      ],
      verdict: 'Low effective leverage (2×–5×) preserves margin integrity through volatility spikes.',
    },
    commonTrap:
      'Setting 20×–50× leverage thinking it increases profits without realizing it shrinks your survival distance to routine market noise.',
    checklist: [
      'Isolated margin mode confirmed for single-position risk containment.',
      'Effective leverage matches stop distance (typically 2×–5×).',
      'Checked 8h funding rate direction before holding overnight.',
    ],
    practiceModule: 'futures',
    practiceLabel: 'Open Futures Desk',
    quiz: [
      {
        id: 'q1',
        question: 'Why should your Stop-Loss always sit closer to entry than your liquidation price?',
        options: [
          'So you pay higher liquidation fees',
          'So you exit controlled at planned risk instead of losing full margin + liquidation penalty',
          'Because Binance forbids stops closer than liquidation',
          'So funding fees double',
        ],
        correctIndex: 1,
        explanation: 'Exits via Stop-Loss avoid liquidation penalties and preserve remaining wallet capital.',
      },
    ],
  },
  {
    id: 'spot-alerts-dca',
    code: 'SPT-01',
    track: 'Technical Analysis',
    level: 'Beginner',
    durationMin: 5,
    title: 'Spot Market Buy/Sell Zones & Asymmetric Accumulation',
    summary:
      'Identify high-conviction Spot accumulation bands and profit-distribution targets using key support levels, RSI, and price alerts.',
    fixesMistakes: ['Late Entry', 'Chased Candle'],
    keyTakeaways: [
      'Spot trading avoids liquidation risk — making higher-timeframe support zones ideal for patient accumulation.',
      'Set Buy Alerts near EMA(50)/lower Bollinger zones and Sell Alerts near prior cycle resistance.',
      'Ladder buys in 2–3 tranches (40% / 35% / 25%) instead of deploying 100% at one price.',
    ],
    steps: [
      {
        heading: '1. Map Weekly & Daily Value Zones',
        body: 'Use Pivot S1/S2 and 4H/1D support zones inside the Spot Analytics Deck to mark exact Buy Zone prices.',
      },
      {
        heading: '2. Stage Price Alerts Instead of Screen-Watching',
        body: 'Create automated Spot Price Alerts so the desk notifies you immediately when price hits your zone.',
      },
      {
        heading: '3. Scale Out Into Strength',
        body: 'Pre-define Sell Zone targets (R1/R2) to trim Spot inventory into euphoric vertical spikes.',
      },
    ],
    workedExample: {
      title: '3-Tranche BTC Spot Accumulation Plan',
      formula: 'Blended Avg Entry = Σ(Tranche Value) ÷ Total Coin Qty',
      breakdown: [
        'Tranche 1 (40%) at $94,000 support | Tranche 2 (35%) at $91,500 | Tranche 3 (25%) at $88,800',
        'If all fill, blended entry = $91,825 vs $94,000 all-in top buy',
      ],
      verdict: 'Laddered Spot limit bids turn normal volatility into an average-price advantage.',
    },
    commonTrap:
      'Treating Spot like 10× Futures by buying green breakouts all-in and panic-selling on normal -5% crypto dips.',
    checklist: [
      'Spot automation remains advisory/indicator mode as configured.',
      'Buy Zone & Sell Zone alerts configured for top watchlist coins.',
      'Allocation split into staggered limit tranches.',
    ],
    practiceModule: 'spot',
    practiceLabel: 'Open Spot Advisory Desk',
    quiz: [
      {
        id: 'q1',
        question: 'What is the main benefit of laddering Spot limit buys across 2–3 support levels?',
        options: [
          'It adds leverage to Spot holdings',
          'It lowers your average cost basis during dips without needing to predict the exact bottom tick',
          'It removes trading fees',
          'It forces automated shorting',
        ],
        correctIndex: 1,
        explanation: 'Laddering reduces timing risk and improves blended cost basis during pullbacks.',
      },
    ],
  },
  {
    id: 'stocks-nse-value',
    code: 'EQ-01',
    track: 'Stocks & NSE',
    level: 'Intermediate',
    durationMin: 6,
    title: 'US Equities, ETFs & NSE Kenya Fundamental + Technical Blending',
    summary:
      'Combine valuation scorecards (P/E, ROE, dividend yield, revenue growth) with technical timing across NVDA/SPY and Nairobi Securities Exchange stocks.',
    fixesMistakes: ['Against Trend', 'Ignored News'],
    keyTakeaways: [
      'Use US ETFs (SPY, QQQ, VOO, SMH) for diversified macro beta and individual stocks for earnings growth.',
      'NSE leaders (SCOM, EQTY, KCB, EABL, BAT) offer strong KES dividend yields anchored around Nairobi session liquidity (09:00–15:00 EAT).',
      'Always convert KES equity performance back into USD/USDT terms when measuring global purchasing power.',
    ],
    steps: [
      {
        heading: '1. Screen Fundamental Grade First',
        body: 'Check Forward P/E, ROE%, Net Margin, and Revenue Growth YoY inside the Stocks & NSE Fundamentals tab.',
      },
      {
        heading: '2. Avoid Holding Full Size Into Binary Earnings',
        body: 'Check the upcoming earnings date before holding unhedged tactical positions overnight.',
      },
      {
        heading: '3. Align Technical Entry With Institutional Liquidity',
        body: 'Execute US equities near NY open/close (16:30–23:00 EAT) and NSE equities during core Nairobi market hours (09:00–15:00 EAT).',
      },
    ],
    workedExample: {
      title: 'Blended US Tech & NSE Dividend Allocation',
      formula: 'KES Real Return ≈ Stock Capital Gain% + Dividend Yield% − KES/USD Depreciation%',
      breakdown: [
        'EQTY / KCB / SCOM deliver 7%–11% KES dividend income + banking/telecom growth',
        'Pairing with USD assets (QQQ, NVDA, USDT yield) balances local shilling cashflow and USD growth',
      ],
      verdict: 'Dual US + NSE allocation builds currency-diversified compounding.',
    },
    commonTrap:
      'Chasing illiquid equity spikes outside primary exchange hours when spreads are widest.',
    checklist: [
      'Reviewed Fundamental Scorecard grade (A/B preferred).',
      'Verified next earnings or CBK dividend book-closure date.',
      'Matched position size to FX & beta risk.',
    ],
    practiceModule: 'stocks',
    practiceLabel: 'Open Stocks & NSE Desk',
    quiz: [
      {
        id: 'q1',
        question: 'When is the primary Nairobi Securities Exchange (NSE) trading window in E.A.T?',
        options: ['00:00 – 04:00 EAT', '09:00 – 15:00 EAT', '16:30 – 23:00 EAT', 'Weekends only'],
        correctIndex: 1,
        explanation: 'The NSE cash equities session runs weekdays during morning through 15:00 EAT.',
      },
    ],
  },
  {
    id: 'p2p-mpesa-arbitrage',
    code: 'P2P-01',
    track: 'P2P & M-Pesa',
    level: 'Intermediate',
    durationMin: 6,
    title: 'M-Pesa / Bank P2P Spread Mechanics & Escrow Safety',
    summary:
      'Capture net KSh/USDT spreads safely by accounting for M-Pesa/Paybill fees, counterparty verification, and strict escrow release discipline.',
    fixesMistakes: ['Sized Too Big', 'No Stop-Loss'],
    keyTakeaways: [
      'Always calculate NET spread after M-Pesa withdrawal/transfer charges and exchange maker fees.',
      'Only trade with verified counterparties (>97% completion rate, >100 orders) and verified legal names matching M-Pesa SMS.',
      'NEVER release crypto escrow based on a screenshot alone — confirm settled M-Pesa/bank balance directly.',
    ],
    steps: [
      {
        heading: '1. Compute Net Arbitrage Margin',
        body: 'Net Profit = (Sell KES − Buy KES) × Qty − M-Pesa/Bank Transfer Charges − Platform Fee.',
      },
      {
        heading: '2. Verify Counterparty Name & Payment Reference',
        body: 'Ensure the sender name on the M-Pesa confirmation SMS matches the verified exchange KYC profile name.',
      },
      {
        heading: '3. Enforce Strict Escrow Timers',
        body: 'Keep payment windows tight (15–30 min) so inventory is not locked up during rapid USDT/KES swings.',
      },
    ],
    workedExample: {
      title: '1,000 USDT M-Pesa Spread Turn',
      formula: 'Net % = (Spread KES − Fee KES) ÷ Capital KES',
      breakdown: [
        'Acquire 1,000 USDT @ 128.40 KSh = 128,400 KSh',
        'Sell 1,000 USDT @ 130.10 KSh = 130,100 KSh (Gross +1,700 KSh)',
        'Less M-Pesa/platform fees (~280 KSh) = +1,420 KSh net (+1.11% per turn)',
      ],
      verdict: 'Consistent >0.8% net spreads compound cleanly only when zero fake-receipt losses occur.',
    },
    commonTrap:
      'Releasing USDT after receiving an edited M-Pesa confirmation SMS or payment from a third-party account.',
    checklist: [
      'Counterparty KYC name matches M-Pesa sender name 100%.',
      'Confirmed funds directly inside M-Pesa/bank app balance (not SMS/screenshot).',
      'Net spread exceeds 0.6% after all transfer fees.',
    ],
    practiceModule: 'p2p',
    practiceLabel: 'Open P2P Desk',
    quiz: [
      {
        id: 'q1',
        question: 'Before releasing P2P crypto escrow, what is the golden rule?',
        options: [
          'Trust a WhatsApp screenshot of the M-Pesa message',
          'Confirm cleared funds directly in your M-Pesa/bank balance and verify sender KYC name match',
          'Release immediately if the buyer promises to pay later',
          'Ignore third-party sender mismatches',
        ],
        correctIndex: 1,
        explanation: 'Edited screenshots and third-party transfers are top P2P fraud vectors; always verify direct settled balance & matching KYC name.',
      },
    ],
  },
  {
    id: 'macro-calendar-risk',
    code: 'MAC-01',
    track: 'Macro & Psychology',
    level: 'Intermediate',
    durationMin: 5,
    title: 'Trading Around CPI, NFP, FOMC & CBK Macro Releases (E.A.T)',
    summary:
      'Navigate high-impact East Africa Time economic prints without getting whipsawed by liquidity sweeps and spread expansion.',
    fixesMistakes: ['Ignored News'],
    keyTakeaways: [
      'Major US prints (CPI, NFP, PPI) drop at 15:30 or 16:30 EAT; FOMC decisions hit at 21:00 or 22:00 EAT.',
      'Bid/ask spreads widen 3×–10× in the 60 seconds surrounding red-folder prints, causing severe slippage.',
      'Wait 10–15 minutes after the initial spike settles before committing fresh leverage.',
    ],
    steps: [
      {
        heading: '1. Check the E.A.T Macro Calendar Every Morning',
        body: 'Review high-impact red events and mega-cap earnings scheduled for the next 24 hours.',
      },
      {
        heading: '2. De-Risk 20 Minutes Before High-Impact Releases',
        body: 'Trim leveraged Futures exposure or trail stops tightly before 15:30 / 21:00 EAT announcements.',
      },
      {
        heading: '3. Trade the Post-News Structure, Not the Coin-Flip',
        body: 'Let the initial liquidity wick sweep both sides, then enter on the real post-release trend confirmation.',
      },
    ],
    workedExample: {
      title: 'US CPI Print @ 15:30 EAT Protocol',
      formula: 'Pre-Print Exposure Rule = Max 0.5× Normal Risk or Flat',
      breakdown: [
        '15:10 EAT: Reduce open leveraged Futures by 50% or move profitable SL to +0.5R',
        '15:30 EAT: Observe spike direction & spread normalization',
        '15:45 EAT: Enter confirmed 15m retest if macro reaction aligns with HTF trend',
      ],
      verdict: 'Avoids random double-sided stop hunts while capturing the sustained post-news trend.',
    },
    commonTrap:
      'Holding 10× leveraged trades right into CPI/FOMC hoping to gamble on the announcement candle.',
    checklist: [
      'Checked Economic Calendar tab for today’s red-impact E.A.T times.',
      'No oversized unhedged Futures held within 15 min of CPI/FOMC/NFP.',
      'Accounted for major NVDA/AAPL/MSFT earnings after-hours volatility.',
    ],
    practiceModule: 'calendar',
    practiceLabel: 'Open E.A.T Economic Calendar',
    quiz: [
      {
        id: 'q1',
        question: 'Why is entering new leveraged Futures 1 minute before US CPI or FOMC hazardous?',
        options: [
          'Spreads widen dramatically and whipsaw wicks frequently trigger both long and short stops',
          'Binance cancels maker fees during news',
          'Markets freeze for 24 hours',
          'Candles always move cleanly in one direction without pullbacks',
        ],
        correctIndex: 0,
        explanation: 'Initial macro release seconds trigger wide spreads and stop-hunting spikes in both directions.',
      },
    ],
  },
  {
    id: 'psych-fomo-revenge',
    code: 'PSY-01',
    track: 'Macro & Psychology',
    level: 'Beginner',
    durationMin: 6,
    title: 'Breaking FOMO, Tilt & Revenge-Trading Loops',
    summary:
      'Install mechanical cool-down rules and daily loss circuit-breakers to stop emotional tilt from turning a routine red day into a blow-up.',
    fixesMistakes: ['Revenge Trade', 'Chased Candle'],
    keyTakeaways: [
      'Revenge trades have the lowest win rate and highest average loss size in trading analytics.',
      'Enforce a mandatory 30-minute screen break after any 2 consecutive losses.',
      'Hard daily drawdown limits automatically protect your best judgment when adrenaline spikes.',
    ],
    steps: [
      {
        heading: '1. Tag Emotional State Before Every Trade',
        body: 'Be honest in your journal: if you feel "FOMO" or "Revenge", halve size or step away immediately.',
      },
      {
        heading: '2. Activate the 2-Strike Cooldown Rule',
        body: 'Two full Stop-Loss hits in one session automatically trigger a 30-minute reset away from charts.',
      },
      {
        heading: '3. Respect the Daily Loss Ceiling',
        body: 'Once daily realized loss reaches your Risk Guardrail cap, stop trading until the next UTC/EAT session.',
      },
    ],
    workedExample: {
      title: 'Tilt Damage Audit',
      formula: 'Tilt Cost = Post-Loss Unplanned Trades Sum',
      breakdown: [
        'Planned morning session: 1 loss (-$45) followed by discipline -> Day ends -$45',
        'Tilt session: 3 rapid revenge entries at 2× size -> Day ends -$380 (-8.4× normal loss)',
      ],
      verdict: 'Stopping after loss #1 or #2 keeps small red days trivial inside monthly profitability.',
    },
    commonTrap:
      'Trying to "make back today’s loss before bedtime" by doubling leverage on low-conviction setups.',
    checklist: [
      'Current emotional state is Calm or Disciplined.',
      'Fewer than 2 consecutive stop-outs in this session.',
      'Daily loss guardrail limit still has healthy headroom.',
    ],
    practiceModule: 'journal',
    practiceLabel: 'Audit Mistake Cost in Journal',
    quiz: [
      {
        id: 'q1',
        question: 'What is the most effective immediate rule after suffering 2 consecutive stop-losses?',
        options: [
          'Double position size to recover faster',
          'Step away for a mandatory 30-minute cooldown before scanning again',
          'Switch to 50× leverage',
          'Turn off Stop-Losses for the next trade',
        ],
        correctIndex: 1,
        explanation: 'A mandatory cooldown breaks the emotional tilt cycle before larger damage occurs.',
      },
    ],
  },
  {
    id: 'psych-journal-loop',
    code: 'PSY-02',
    track: 'Macro & Psychology',
    level: 'Intermediate',
    durationMin: 5,
    title: 'The High-Accuracy Daily Journal & Mistake Elimination Loop',
    summary:
      'Turn raw execution history into measurable edge by ranking recurring mistakes by dollar cost and pruning low-expectancy setups.',
    fixesMistakes: ['Over-Trading'],
    keyTakeaways: [
      'Most traders lose 80% of their money from just 1–2 repeatable behavioral mistakes.',
      'Reviewing entry/exit reasons reveals which strategies & E.A.T sessions actually pay you.',
      'Cap active manual trades to 3–5 A-grade setups per day; boredom trading destroys Sharpe ratio.',
    ],
    steps: [
      {
        heading: '1. Enable Auto-Record for Instant Trade Capture',
        body: 'Keep Auto-Record active so every Futures, Stock, or P2P fill immediately enters your Needs Review queue.',
      },
      {
        heading: '2. Grade Execution Separate From Outcome',
        body: 'A disciplined loss that followed every rule earns 4–5 stars; a lucky win with no stop-loss earns 1 star.',
      },
      {
        heading: '3. Prune Your Top Dollar Leak Weekly',
        body: 'Sort Mistake Detector by Total Cost and pick ONE mistake to eliminate completely next week.',
      },
    ],
    workedExample: {
      title: 'Weekly Leak Elimination Impact',
      formula: 'Adjusted Expectancy = Current P&L − Eliminated Mistake Tag Cost',
      breakdown: [
        'Gross trading P&L across 40 trades: +$310',
        'Eliminating "Over-Trading" (7 C-grade trades costing -$420) lifts net P&L to +$730',
      ],
      verdict: 'Subtraction (removing bad setups) increases profitability faster than hunting new indicators.',
    },
    commonTrap:
      'Only logging winning trades and skipping review of painful losses — hides the exact leak draining the account.',
    checklist: [
      'Cleared all "Needs Review" entries at end of session.',
      'Tagged honest mistakes without ego.',
      'Identified #1 session & strategy edge from analytics.',
    ],
    practiceModule: 'journal',
    practiceLabel: 'Open Trading Journal',
    quiz: [
      {
        id: 'q1',
        question: 'If a trade hits your Stop-Loss even though you followed sizing, trend, and checklist rules 100%, how should you rate execution?',
        options: [
          '1/5 stars because it lost money',
          '4–5/5 stars for disciplined process execution',
          'Delete it from the journal',
          'Tag it as a Mistake anyway',
        ],
        correctIndex: 1,
        explanation: 'Process quality and outcome randomness are separate; disciplined losses are part of positive expectancy.',
      },
    ],
  },
];

export function loadAutoRecordPref(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(AUTO_RECORD_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function saveAutoRecordPref(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUTO_RECORD_KEY, String(Boolean(enabled)));
  } catch {
    // ignore
  }
}

export function loadEducationProgress(): EducationProgressState {
  if (typeof window === 'undefined') {
    return { completedIds: [], bookmarkedIds: [], quizScores: {} };
  }
  try {
    const raw = window.localStorage.getItem(EDU_PROGRESS_KEY);
    if (!raw) return { completedIds: [], bookmarkedIds: [], quizScores: {} };
    const parsed = JSON.parse(raw) as Partial<EducationProgressState>;
    const completedIds = Array.isArray(parsed.completedIds)
      ? parsed.completedIds.filter((x): x is string => typeof x === 'string')
      : [];
    const bookmarkedIds = Array.isArray(parsed.bookmarkedIds)
      ? parsed.bookmarkedIds.filter((x): x is string => typeof x === 'string')
      : [];
    const quizScores: EducationProgressState['quizScores'] = {};
    if (parsed.quizScores && typeof parsed.quizScores === 'object') {
      for (const [k, v] of Object.entries(parsed.quizScores)) {
        if (
          v &&
          typeof v === 'object' &&
          typeof v.correct === 'number' &&
          typeof v.total === 'number'
        ) {
          quizScores[k] = {
            correct: v.correct,
            total: v.total,
            completedAt: typeof v.completedAt === 'number' ? v.completedAt : Date.now(),
          };
        }
      }
    }
    return { completedIds, bookmarkedIds, quizScores };
  } catch {
    return { completedIds: [], bookmarkedIds: [], quizScores: {} };
  }
}

export function saveEducationProgress(state: EducationProgressState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(EDU_PROGRESS_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}
