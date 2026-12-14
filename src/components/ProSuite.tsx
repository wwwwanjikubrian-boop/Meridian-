import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Calculator,
  CalendarClock,
  ScanSearch,
  ShieldCheck,
} from 'lucide-react';
import { ModuleId } from '../types/trading';
import { TradingStore } from '../store/useTradingStore';
import { EconomicCalendarController } from '../hooks/useEconomicCalendar';
import { formatTimeWithSeconds, getLocalTimeZoneInfo } from '../utils/format';
import { EconomicCalendarTab } from './suite/EconomicCalendarTab';
import { PatternRecognitionTab } from './suite/PatternRecognitionTab';
import { KshSpreadScannerTab } from './suite/KshSpreadScannerTab';
import { LiquidationCalculatorTab } from './suite/LiquidationCalculatorTab';
import { TradingJournalTab } from './suite/TradingJournalTab';
import { PnlAnalyticsTab } from './suite/PnlAnalyticsTab';

export type ProSuiteTabId =
  | 'calendar'
  | 'patterns'
  | 'p2p-scanner'
  | 'calculator'
  | 'journal'
  | 'analytics';

interface Props {
  store: TradingStore;
  calendar?: EconomicCalendarController;
  initialTab?: ProSuiteTabId;
  onJumpToModule: (mod: ModuleId, symbol?: string) => void;
}

const SUITE_TABS: Array<{
  id: ProSuiteTabId;
  label: string;
  sub: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'calendar',
    label: 'Economic Calendar',
    sub: 'Local time & funding',
    icon: <CalendarClock className="w-4 h-4" />,
  },
  {
    id: 'patterns',
    label: 'AI Pattern Scan',
    sub: 'Auto OHLCV detection',
    icon: <ScanSearch className="w-4 h-4" />,
  },
  {
    id: 'p2p-scanner',
    label: 'KSh P2P Scanner',
    sub: 'M-Pesa & bank spreads',
    icon: <ArrowLeftRight className="w-4 h-4" />,
  },
  {
    id: 'calculator',
    label: 'Liq & Leverage',
    sub: 'Tiered MMR & payoff',
    icon: <Calculator className="w-4 h-4" />,
  },
  {
    id: 'journal',
    label: 'Trading Journal',
    sub: 'Reviews & mistakes',
    icon: <BookOpen className="w-4 h-4" />,
  },
  {
    id: 'analytics',
    label: 'PnL Analytics',
    sub: 'Drawdown & heatmap',
    icon: <BarChart3 className="w-4 h-4" />,
  },
];

export const ProSuite: React.FC<Props> = ({ store, calendar, initialTab = 'calendar', onJumpToModule }) => {
  const [activeTab, setActiveTab] = useState<ProSuiteTabId>(initialTab);
  const [clockMs, setClockMs] = useState<number>(() => Date.now());
  const tz = getLocalTimeZoneInfo();

  useEffect(() => {
    const id = window.setInterval(() => setClockMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F8FAFC]">
            Pro Trading Tools
          </h1>
          <p className="text-xs text-[#848E9C] mt-1">
            Automated local-time calendar, pattern scanner, KSh P2P arbitrage finder, futures calculator, journal, and quantitative PnL analytics.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
          <span className="text-[#9DA7B5]">
            {formatTimeWithSeconds(clockMs)} {tz.shortName} ({tz.offsetLabel})
          </span>
          <span className="text-white/15" aria-hidden="true">·</span>
          <span className={store.tradingMode === 'LIVE' ? 'text-[#0ECB81] font-semibold' : 'text-[#F0B90B] font-semibold'}>
            {store.tradingMode} MODE
          </span>
          <span className="text-white/15" aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onJumpToModule('security')}
            className="inline-flex items-center gap-1.5 text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Security Centre
          </button>
        </div>
      </div>

      {/* 6-Tile Tab Bar */}
      <div
        role="tablist"
        aria-label="Pro Trading Tools"
        className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5"
      >
        {SUITE_TABS.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={active}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded-xl border px-3.5 py-3 text-left transition-colors cursor-pointer ${
                active
                  ? 'border-[#F0B90B]/60 bg-[#F0B90B]/[0.08] text-[#F8FAFC]'
                  : 'border-white/[0.07] bg-[#0B0E13] text-[#848E9C] hover:text-[#EAECEF] hover:border-white/[0.14]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className={active ? 'text-[#F0B90B]' : 'text-[#6E7785]'}>{t.icon}</span>
                {t.id === 'journal' && (
                  <span className="text-[10px] font-mono tabular-nums text-[#6E7785]">
                    {store.journalEntries.length}
                  </span>
                )}
              </div>
              <div className="text-xs font-semibold mt-2 truncate">{t.label}</div>
              <div className="text-[10px] text-[#6E7785] truncate mt-0.5">{t.sub}</div>
            </button>
          );
        })}
      </div>

      {/* Active Tab Content */}
      {activeTab === 'calendar' && (
        <EconomicCalendarTab store={store} calendar={calendar} onJumpToModule={onJumpToModule} />
      )}
      {activeTab === 'patterns' && (
        <PatternRecognitionTab store={store} onJumpToModule={onJumpToModule} />
      )}
      {activeTab === 'p2p-scanner' && (
        <KshSpreadScannerTab store={store} onJumpToModule={onJumpToModule} />
      )}
      {activeTab === 'calculator' && (
        <LiquidationCalculatorTab store={store} onJumpToModule={onJumpToModule} />
      )}
      {activeTab === 'journal' && (
        <TradingJournalTab store={store} onJumpToModule={onJumpToModule} />
      )}
      {activeTab === 'analytics' && <PnlAnalyticsTab store={store} />}
    </div>
  );
};
