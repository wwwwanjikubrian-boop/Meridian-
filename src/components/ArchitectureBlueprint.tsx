import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUpRight,
  Bitcoin,
  Brain,
  CandlestickChart,
  CheckCircle2,
  Cpu,
  Database,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  MonitorSmartphone,
  Shield,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { ModuleId } from '../types/trading';
import type { TradingStore } from '../store/useTradingStore';
import {
  BLUEPRINT_NODES,
  LAYER_DEPENDENCY_MATRIX,
  type BlueprintNode,
} from '../core/blueprintManifest';

interface Props {
  store: TradingStore;
  onJumpToModule: (mod: ModuleId) => void;
}

interface ServerBlueprintSnapshot {
  version: string;
  blueprint: string;
  env: 'demo' | 'testnet' | 'mainnet';
  keysConfigured: boolean;
  authMode: 'env' | 'claimed' | 'unclaimed';
  clockSynced: boolean;
  spotOffsetMs: number;
  orderExecutionMode: 'TEST_ENDPOINT' | 'LIVE';
  killSwitchActive: boolean;
  allowlistedPairsCount: number;
  layers: Array<{ id: string; name: string; status: string; isolated: boolean }>;
  serverTime: number;
}

const NODE_ICONS: Record<string, React.ReactNode> = {
  'tradesphere-shell': <MonitorSmartphone className="w-6 h-6" strokeWidth={1.6} />,
  'ui-dashboard': <LayoutGrid className="w-5 h-5" strokeWidth={1.7} />,
  'ui-ai': <Brain className="w-5 h-5" strokeWidth={1.7} />,
  'ui-security': <Shield className="w-5 h-5" strokeWidth={1.7} />,
  'ui-accounts': <Users className="w-5 h-5" strokeWidth={1.7} />,
  'core-engine': <Cpu className="w-5 h-5" strokeWidth={1.7} />,
  'mkt-crypto': <Bitcoin className="w-5 h-5" strokeWidth={1.7} />,
  'mkt-p2p': <ArrowLeftRight className="w-5 h-5" strokeWidth={1.7} />,
  'mkt-stocks': <TrendingUp className="w-5 h-5" strokeWidth={1.7} />,
  'mkt-futures': <CandlestickChart className="w-5 h-5" strokeWidth={1.7} />,
  'data-integration': <Database className="w-5 h-5" strokeWidth={1.7} />,
};

const REFERENCE_IMAGE_SRC = '/assets/aistudio/Screenshot_20261205_145912_ChatGPT_06101322.jpg';

export const ArchitectureBlueprint: React.FC<Props> = ({ store, onJumpToModule }) => {
  const [selectedId, setSelectedId] = useState<string>('core-engine');
  const [viewMode, setViewMode] = useState<'diagram' | 'matrix' | 'reference'>('diagram');
  const [serverMeta, setServerMeta] = useState<ServerBlueprintSnapshot | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/architecture/blueprint', { headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data && typeof data === 'object') {
          setServerMeta(data as ServerBlueprintSnapshot);
        }
      })
      .catch(() => {
        // Keep blueprint interactive even if backend restarts momentarily
      });
    return () => {
      active = false;
    };
  }, []);

  const nodeMap = useMemo(
    () => new Map(BLUEPRINT_NODES.map((n) => [n.id, n])),
    []
  );

  const selected: BlueprintNode = nodeMap.get(selectedId) ?? BLUEPRINT_NODES[0];
  const shellNode = nodeMap.get('tradesphere-shell')!;
  const uiNodes = BLUEPRINT_NODES.filter((n) => n.tier === 'ui-modules');
  const coreNode = nodeMap.get('core-engine')!;
  const marketNodes = BLUEPRINT_NODES.filter((n) => n.tier === 'market-domains');
  const dataNode = nodeMap.get('data-integration')!;

  const tagColor = (tag: BlueprintNode['layerTag']) => {
    switch (tag) {
      case 'UI LAYER':
        return 'text-[#E0F2FE]';
      case 'CORE ENGINE':
        return 'text-[#38BDF8]';
      case 'MARKET DATA':
        return 'text-[#F0B90B]';
      case 'INTEGRATION':
        return 'text-[#0ECB81]';
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F8FAFC]">
            System Architecture Blueprint
          </h1>
          <p className="text-xs text-[#848E9C] mt-1 max-w-2xl">
            Clean 5-tier separation between user interface, pure trading calculations, market-data collection, and server-side exchange integrations so any layer can be upgraded independently without breaking the platform.
          </p>
        </div>

        {/* View Switcher */}
        <div
          role="tablist"
          aria-label="Blueprint view mode"
          className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#0B0E13] p-0.5 text-xs"
        >
          <button
            role="tab"
            aria-selected={viewMode === 'diagram'}
            type="button"
            onClick={() => setViewMode('diagram')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
              viewMode === 'diagram'
                ? 'bg-[#F0B90B] text-[#06070A] font-semibold'
                : 'text-[#848E9C] hover:text-[#EAECEF]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Blueprint
          </button>
          <button
            role="tab"
            aria-selected={viewMode === 'matrix'}
            type="button"
            onClick={() => setViewMode('matrix')}
            className={`px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
              viewMode === 'matrix'
                ? 'bg-[#F0B90B] text-[#06070A] font-semibold'
                : 'text-[#848E9C] hover:text-[#EAECEF]'
            }`}
          >
            Boundaries Matrix
          </button>
          <button
            role="tab"
            aria-selected={viewMode === 'reference'}
            type="button"
            onClick={() => setViewMode('reference')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
              viewMode === 'reference'
                ? 'bg-[#F0B90B] text-[#06070A] font-semibold'
                : 'text-[#848E9C] hover:text-[#EAECEF]'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            Reference
          </button>
        </div>
      </div>

      {/* Live Layer Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="text-[11px] text-[#848E9C]">1. UI Layer</div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#F8FAFC]">
            4 Core Views · 10 Modules
          </div>
          <div className="text-[11px] text-[#6E7785] mt-0.5">
            Lazy-loaded + ErrorBoundary isolated
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="text-[11px] text-[#848E9C]">2. Trading Calculations</div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#38BDF8]">
            Pure Core Engine
          </div>
          <div className="text-[11px] text-[#6E7785] mt-0.5">
            Zero React/DOM/HTTP dependencies
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="text-[11px] text-[#848E9C]">3. Market-Data Collection</div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#F0B90B]">
            {store.cryptos.length} Crypto · {store.stocks.length} Stocks · {store.p2pAds.length} P2P
          </div>
          <div className="text-[11px] text-[#6E7785] mt-0.5">
            {store.binanceFeedStatus === 'live'
              ? `Live Binance ${(serverMeta?.env ?? store.binanceEnv).toUpperCase()} adapter`
              : 'Adapter polling standby'}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-3.5">
          <div className="text-[11px] text-[#848E9C]">4. Exchange Integration</div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#0ECB81]">
            {serverMeta?.keysConfigured ? 'Server HMAC Ready' : 'Standby'}
          </div>
          <div className="text-[11px] font-mono text-[#6E7785] mt-0.5">
            {serverMeta
              ? `${serverMeta.allowlistedPairsCount} pairs · offset ${serverMeta.spotOffsetMs}ms`
              : 'Keys isolated in server secrets'}
          </div>
        </div>
      </div>

      {/* Mode 1: Interactive 5-Tier TradeSphere Blueprint Diagram */}
      {viewMode === 'diagram' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Vertical 5-Tier Flow (faithful to screenshot) */}
          <div className="xl:col-span-7 rounded-2xl border border-white/[0.08] bg-[#07090D] p-5 sm:p-6">
            <div className="max-w-xl mx-auto flex flex-col items-stretch">
              {/* TIER 1: TRADESPHERE SHELL */}
              <button
                type="button"
                onClick={() => setSelectedId(shellNode.id)}
                className={`rounded-2xl border px-6 py-5 text-center transition-colors cursor-pointer ${
                  selectedId === shellNode.id
                    ? 'border-[#F0B90B]/70 bg-[#141820]'
                    : 'border-white/[0.1] bg-[#11141B] hover:border-white/[0.2]'
                }`}
              >
                <div className="flex justify-center text-[#9DA7B5] mb-2">
                  {NODE_ICONS[shellNode.id]}
                </div>
                <div className="font-display text-lg font-bold tracking-[0.06em] text-[#F8FAFC]">
                  {shellNode.title}
                </div>
                <div className="text-xs text-[#9DA7B5] mt-1">{shellNode.subtitle}</div>
              </button>

              {/* Flow Arrow 1 → 2 */}
              <div className="flex justify-center py-3 text-[#6E7785]" aria-hidden="true">
                <ArrowDown className="w-4 h-4" />
              </div>

              {/* TIER 2: 2×2 User Modules Grid */}
              <div className="grid grid-cols-2 gap-3">
                {uiNodes.map((node) => {
                  const active = selectedId === node.id;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => setSelectedId(node.id)}
                      className={`rounded-xl border px-4 py-4 text-center transition-colors cursor-pointer ${
                        active
                          ? 'border-[#F0B90B]/70 bg-[#131823]'
                          : 'border-white/[0.09] bg-[#090C11] hover:border-white/[0.2] hover:bg-[#0E121A]'
                      }`}
                    >
                      <div className={`flex justify-center mb-2 ${active ? 'text-[#F0B90B]' : 'text-[#EAECEF]'}`}>
                        {NODE_ICONS[node.id]}
                      </div>
                      <div className="text-sm font-semibold text-[#F8FAFC]">{node.title}</div>
                      <div className="text-[11px] text-[#6E7785] mt-0.5">{node.subtitle}</div>
                    </button>
                  );
                })}
              </div>

              {/* Flow Arrow 2 → 3 */}
              <div className="flex justify-center py-3 text-[#6E7785]" aria-hidden="true">
                <ArrowDown className="w-4 h-4" />
              </div>

              {/* TIER 3: CORE APPLICATION ENGINE */}
              <button
                type="button"
                onClick={() => setSelectedId(coreNode.id)}
                className={`rounded-2xl border px-6 py-5 text-center transition-colors cursor-pointer ${
                  selectedId === coreNode.id
                    ? 'border-[#38BDF8]/80 bg-[#0B1726]'
                    : 'border-[#38BDF8]/25 bg-[#09121E] hover:border-[#38BDF8]/50'
                }`}
              >
                <div className="font-display text-base sm:text-lg font-bold tracking-[0.04em] text-[#F8FAFC]">
                  {coreNode.title}
                </div>
                <div className="text-xs text-[#9DB4CC] mt-1.5 leading-relaxed">
                  {coreNode.subtitle}
                </div>
              </button>

              {/* Flow Arrow 3 → 4 */}
              <div className="flex justify-center py-3 text-[#6E7785]" aria-hidden="true">
                <ArrowDown className="w-4 h-4" />
              </div>

              {/* TIER 4: 2×2 Market Domains Grid */}
              <div className="grid grid-cols-2 gap-3">
                {marketNodes.map((node) => {
                  const active = selectedId === node.id;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => setSelectedId(node.id)}
                      className={`rounded-xl border px-4 py-4 text-center transition-colors cursor-pointer ${
                        active
                          ? 'border-[#F0B90B]/70 bg-[#14171F]'
                          : 'border-white/[0.09] bg-[#090C11] hover:border-white/[0.2] hover:bg-[#0E121A]'
                      }`}
                    >
                      <div className={`flex justify-center mb-2 ${active ? 'text-[#F0B90B]' : 'text-[#EAECEF]'}`}>
                        {NODE_ICONS[node.id]}
                      </div>
                      <div className="text-sm font-semibold text-[#F8FAFC]">{node.title}</div>
                      <div className="text-[11px] text-[#6E7785] mt-0.5">{node.subtitle}</div>
                    </button>
                  );
                })}
              </div>

              {/* Flow Arrow 4 → 5 */}
              <div className="flex justify-center py-3 text-[#6E7785]" aria-hidden="true">
                <ArrowDown className="w-4 h-4" />
              </div>

              {/* TIER 5: Data and integration layer */}
              <button
                type="button"
                onClick={() => setSelectedId(dataNode.id)}
                className={`rounded-2xl border px-6 py-5 text-center transition-colors cursor-pointer ${
                  selectedId === dataNode.id
                    ? 'border-[#0ECB81]/75 bg-[#0A1914]'
                    : 'border-white/[0.1] bg-[#0B0E13] hover:border-[#0ECB81]/40'
                }`}
              >
                <div className="flex justify-center text-[#0ECB81] mb-2">
                  {NODE_ICONS[dataNode.id]}
                </div>
                <div className="font-display text-base font-bold text-[#F8FAFC]">
                  {dataNode.title}
                </div>
                <div className="text-xs text-[#9DA7B5] mt-1">{dataNode.subtitle}</div>
              </button>
            </div>
          </div>

          {/* Right-Side Layer & Contract Inspector */}
          <aside className="xl:col-span-5 rounded-2xl border border-white/[0.08] bg-[#0B0E13] p-5 space-y-5 xl:sticky xl:top-20">
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.07] pb-4">
              <div className="min-w-0">
                <div className={`text-[11px] font-mono uppercase tracking-wider font-semibold ${tagColor(selected.layerTag)}`}>
                  Tier {selected.tierNumber} · {selected.layerTag}
                </div>
                <h2 className="font-display text-xl font-bold text-[#F8FAFC] mt-1">
                  {selected.title}
                </h2>
                <div className="text-xs text-[#848E9C] mt-0.5">{selected.subtitle}</div>
              </div>
              <div className="p-2.5 rounded-xl border border-white/[0.08] bg-[#06070A] text-[#F0B90B] shrink-0">
                {NODE_ICONS[selected.id]}
              </div>
            </div>

            <p className="text-xs text-[#CBD5E1] leading-relaxed">{selected.summary}</p>

            {/* Responsibilities */}
            <div className="space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-wider text-[#6E7785]">
                Core Responsibilities
              </div>
              <ul className="space-y-1.5 text-xs text-[#EAECEF]">
                {selected.responsibilities.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#0ECB81] shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Active Contracts */}
            <div className="space-y-2">
              <div className="text-[11px] font-mono uppercase tracking-wider text-[#6E7785]">
                Module Interfaces & Contracts
              </div>
              <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                {selected.contracts.map((c) => (
                  <span
                    key={c}
                    className="px-2 py-1 rounded-md border border-white/[0.08] bg-[#06070A] text-[#9DB4CC]"
                  >
                    {c}
                  </span>
                ))}
              </div>
            </div>

            {/* Upstream / Downstream */}
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/[0.06] text-xs">
              <div>
                <div className="text-[10px] font-mono uppercase text-[#6E7785]">Consumed By</div>
                <div className="text-[#EAECEF] mt-1 space-y-0.5">
                  {selected.consumedBy.map((d) => (
                    <div key={d} className="truncate">{d}</div>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase text-[#6E7785]">Depends On</div>
                <div className="text-[#EAECEF] mt-1 space-y-0.5">
                  {selected.dependsOn.map((d) => (
                    <div key={d} className="truncate">{d}</div>
                  ))}
                </div>
              </div>
            </div>

            {/* Upgrade Isolation Note */}
            <div className="rounded-xl border border-[#38BDF8]/25 bg-[#09121E] p-3.5 text-xs">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#38BDF8] font-semibold">
                Upgrade Isolation Benefit
              </div>
              <p className="text-[#CBD5E1] mt-1 leading-relaxed">{selected.upgradePath}</p>
            </div>

            {selected.targetModule && (
              <button
                type="button"
                onClick={() => onJumpToModule(selected.targetModule!)}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] text-[#06070A] text-xs font-semibold cursor-pointer transition-colors"
              >
                {selected.targetLabel ?? 'Open Module'}
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </aside>
        </div>
      )}

      {/* Mode 2: 4-Layer Dependency & Isolation Matrix */}
      {viewMode === 'matrix' && (
        <div className="rounded-xl border border-white/[0.08] bg-[#0B0E13] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.07]">
            <h2 className="text-xs font-semibold text-[#F8FAFC] uppercase tracking-wider">
              Strict Separation Rules & Upgrade Contracts
            </h2>
            <p className="text-[11px] text-[#6E7785] mt-0.5">
              One-way dependency flow ensures UI changes never alter math formulas, and exchange upgrades never break trading screens.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[820px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] font-mono text-[#6E7785]">
                  <th className="py-3 px-4 font-medium w-52">Layer</th>
                  <th className="py-3 px-3 font-medium">Primary Modules</th>
                  <th className="py-3 px-3 font-medium">Allowed Dependencies</th>
                  <th className="py-3 px-3 font-medium">Forbidden Shortcuts</th>
                  <th className="py-3 px-4 font-medium">Upgrade Benefit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs">
                {LAYER_DEPENDENCY_MATRIX.map((row) => (
                  <tr key={row.layer} className="hover:bg-white/[0.02] align-top">
                    <td className="py-3.5 px-4 font-semibold text-[#F8FAFC]">{row.layer}</td>
                    <td className="py-3.5 px-3 font-mono text-[11px] text-[#9DB4CC]">{row.modules}</td>
                    <td className="py-3.5 px-3 text-[#0ECB81]">{row.allowedDeps}</td>
                    <td className="py-3.5 px-3 text-[#FCA5A5]">{row.forbidden}</td>
                    <td className="py-3.5 px-4 text-[#CBD5E1]">{row.upgradeBenefit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Mode 3: Uploaded Reference Blueprint Image */}
      {viewMode === 'reference' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 rounded-2xl border border-white/[0.08] bg-[#0B0E13] p-4">
            <div className="text-xs font-semibold text-[#F8FAFC] mb-2">
              Uploaded Blueprint Reference
            </div>
            <img
              src={REFERENCE_IMAGE_SRC}
              alt="TradeSphere 5-tier architecture blueprint reference screenshot"
              className="w-full max-w-sm mx-auto rounded-xl border border-white/[0.08] object-contain"
            />
          </div>
          <div className="lg:col-span-7 rounded-2xl border border-white/[0.08] bg-[#0B0E13] p-5 space-y-4">
            <h2 className="font-display text-lg font-bold text-[#F8FAFC]">
              1-to-1 Implementation Mapping
            </h2>
            <p className="text-xs text-[#9DA7B5] leading-relaxed">
              Every block in your blueprint screenshot is implemented as a decoupled, independently upgradeable boundary across both the browser application and the local Express execution server.
            </p>
            <div className="divide-y divide-white/[0.06] text-xs">
              {[
                ['TRADESPHERE Shell', 'Responsive web & mobile drawer shell with lazy code-splitting, ErrorBoundary isolation, local timezone clock, and DEMO / LIVE switch.'],
                ['Dashboard · AI intelligence · Security · User accounts', 'Dedicated presentation modules for portfolio overview/analytics, pattern scanner & economic calendar, Security Centre API permission probe, and operator session/Operations 3-level control.'],
                ['CORE APPLICATION ENGINE', 'Pure framework-free trading math (PnL, tiered MMR liquidation, break-even, P2P spread), alert evaluator, client guardrails, and server dual-gate approval validator.'],
                ['Crypto · P2P · Stocks & ETFs · Futures', 'Domain-isolated trading desks connected via typed store actions and provider adapters (14 live Binance Spot pairs, KSh P2P rails, 15 US equities/ETFs, USDT-M perpetuals).'],
                ['Data and integration layer', 'Server-isolated HMAC-SHA256 Binance gateway, allowlisted HTTPS public market-data collector with TTL caches, clock offset calibrator, auth/audit trail, and bounded browser persistence.'],
              ].map(([block, desc]) => (
                <div key={block} className="py-3">
                  <div className="font-semibold text-[#F0B90B]">{block}</div>
                  <div className="text-[#CBD5E1] mt-0.5 leading-relaxed">{desc}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
