import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Calculator,
  Check,
  Download,
  Globe,
  ShieldCheck,
} from 'lucide-react';
import {
  AllocationSlice,
  FxRateMode,
  LiveKesRates,
  formatKesVal,
  formatUsdtVal,
} from '../../utils/portfolioEngine';
import { estimateMpesaFeeKes } from '../../utils/mpesa';
import { downloadCsv } from '../../utils/format';

interface CurrencyConverterPanelProps {
  rates: LiveKesRates;
  fxMode: FxRateMode;
  activeKesRate: number;
  onChangeFxMode: (mode: FxRateMode) => void;
  onChangeCustomRate: (rate: number) => void;
  allocations: AllocationSlice[];
  totalEquityUsdt: number;
  cashUsdt: number;
  realizedPnlUsdt: number;
  unrealizedPnlUsdt: number;
  totalFeesUsdt: number;
  usdExposedUsdt: number;
  kesNativeUsdt: number;
  hideBalances: boolean;
}

const FX_SHIFTS = [-10, -5, -2, 0, 2, 5, 10];

export const CurrencyConverterPanel: React.FC<CurrencyConverterPanelProps> = ({
  rates,
  fxMode,
  activeKesRate,
  onChangeFxMode,
  onChangeCustomRate,
  allocations,
  totalEquityUsdt,
  cashUsdt,
  realizedPnlUsdt,
  unrealizedPnlUsdt,
  totalFeesUsdt,
  usdExposedUsdt,
  kesNativeUsdt,
  hideBalances,
}) => {
  const [direction, setDirection] = useState<'USDT_TO_KES' | 'KES_TO_USDT'>('USDT_TO_KES');
  const [amountStr, setAmountStr] = useState<string>('1000');
  const [includeMpesaFee, setIncludeMpesaFee] = useState<boolean>(true);
  const [customInput, setCustomInput] = useState<string>(rates.custom.toFixed(2));

  const parsedAmt = Math.max(0, parseFloat(amountStr) || 0);

  const tierCards: Array<{
    mode: FxRateMode;
    label: string;
    rate: number;
    desc: string;
    accent: string;
  }> = [
    {
      mode: 'reference',
      label: 'Reference CBK/FX',
      rate: rates.reference,
      desc: 'Standard app benchmark',
      accent: 'text-[#CBD5E1]',
    },
    {
      mode: 'p2p_mid',
      label: 'P2P Live Mid',
      rate: rates.p2pMid,
      desc: `Spread KSh ${rates.p2pSpreadKes.toFixed(2)} (${rates.p2pSpreadPct.toFixed(2)}%)`,
      accent: 'text-[#38BDF8]',
    },
    {
      mode: 'p2p_buy',
      label: 'P2P Buy USDT',
      rate: rates.p2pBuy,
      desc: 'Cost to buy USDT via M-Pesa',
      accent: 'text-[#F0B90B]',
    },
    {
      mode: 'p2p_sell',
      label: 'P2P Cash-Out Sell',
      rate: rates.p2pSell,
      desc: 'Net rate selling USDT to KSh',
      accent: 'text-[#0ECB81]',
    },
  ];

  // Conversion preview for active rate + all 4 rate tiers
  const conversionSummary = useMemo(() => {
    if (direction === 'USDT_TO_KES') {
      const grossKes = parsedAmt * activeKesRate;
      const mpesaFee = includeMpesaFee ? estimateMpesaFeeKes(grossKes, 'Send Money', 'OUTFLOW') : 0;
      const netKes = Math.max(0, grossKes - mpesaFee);
      return {
        inputLabel: `${parsedAmt.toLocaleString('en-US', { maximumFractionDigits: 4 })} USDT`,
        grossLabel: `KSh ${grossKes.toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
        netLabel: `KSh ${netKes.toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
        mpesaFeeKes: mpesaFee,
        effectiveRate: parsedAmt > 0 ? netKes / parsedAmt : activeKesRate,
      };
    }
    const mpesaFee = includeMpesaFee ? estimateMpesaFeeKes(parsedAmt, 'Send Money', 'OUTFLOW') : 0;
    const netKesSent = Math.max(0, parsedAmt - mpesaFee);
    const grossUsdt = activeKesRate > 0 ? parsedAmt / activeKesRate : 0;
    const netUsdt = activeKesRate > 0 ? netKesSent / activeKesRate : 0;
    return {
      inputLabel: `KSh ${parsedAmt.toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
      grossLabel: `${grossUsdt.toLocaleString('en-US', { maximumFractionDigits: 2 })} USDT`,
      netLabel: `${netUsdt.toLocaleString('en-US', { maximumFractionDigits: 2 })} USDT`,
      mpesaFeeKes: mpesaFee,
      effectiveRate: netUsdt > 0 ? parsedAmt / netUsdt : activeKesRate,
    };
  }, [direction, parsedAmt, activeKesRate, includeMpesaFee]);

  // Full Portfolio Valuation Lines
  const valuationRows = useMemo(() => {
    const base: Array<{ label: string; valueUsdt: number; bold?: boolean; signed?: boolean }> = [
      { label: 'Total Portfolio Equity', valueUsdt: totalEquityUsdt, bold: true },
      ...allocations.map((a) => ({ label: `↳ ${a.name}`, valueUsdt: a.valueUsdt })),
      { label: 'Realized P/L (Scope)', valueUsdt: realizedPnlUsdt, signed: true },
      { label: 'Live Unrealized P/L', valueUsdt: unrealizedPnlUsdt, signed: true },
      { label: 'All-In Fees & Commissions', valueUsdt: -totalFeesUsdt, signed: true },
    ];
    return base;
  }, [totalEquityUsdt, allocations, realizedPnlUsdt, unrealizedPnlUsdt, totalFeesUsdt]);

  const handleApplyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseFloat(customInput);
    if (Number.isFinite(num) && num >= 10 && num <= 500) {
      onChangeCustomRate(num);
      onChangeFxMode('custom');
    }
  };

  const handleExportValuation = () => {
    downloadCsv(
      `portfolio-ksh-usdt-valuation-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Line Item',
        'Value (USDT)',
        `Ref KSh (${rates.reference.toFixed(2)})`,
        `P2P Buy KSh (${rates.p2pBuy.toFixed(2)})`,
        `P2P Cash-Out KSh (${rates.p2pSell.toFixed(2)})`,
        `Active Rate KSh (${activeKesRate.toFixed(2)})`,
        'Cash-Out vs Ref Delta (KSh)',
      ],
      valuationRows.map((r) => [
        r.label.replace('↳ ', ''),
        r.valueUsdt.toFixed(2),
        (r.valueUsdt * rates.reference).toFixed(2),
        (r.valueUsdt * rates.p2pBuy).toFixed(2),
        (r.valueUsdt * rates.p2pSell).toFixed(2),
        (r.valueUsdt * activeKesRate).toFixed(2),
        (r.valueUsdt * (rates.p2pSell - rates.reference)).toFixed(2),
      ])
    );
  };

  // Native KSh value of NSE shares stays fixed in KSh when USD/KES moves (natural FX hedge!)
  const nseFixedKes = kesNativeUsdt * rates.reference;

  return (
    <div className="space-y-4">
      {/* Active FX Rate Selector (controls KSh conversions across the entire Finance Manager!) */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#0ECB81]" />
              Active USDT / KSh Conversion Rate Source
            </h3>
            <p className="text-[11px] text-[#9DA7B5] mt-0.5">
              Selecting a rate updates every KSh valuation across Holdings, P/L Analytics, and Fees in real time.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-md bg-[#0ECB81]/12 border border-[#0ECB81]/30 text-xs font-mono font-bold text-[#0ECB81] tabular-nums">
            1 USDT = KSh {activeKesRate.toFixed(2)}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {tierCards.map((c) => {
            const active = fxMode === c.mode;
            return (
              <button
                key={c.mode}
                type="button"
                onClick={() => onChangeFxMode(c.mode)}
                className={`text-left rounded-lg p-3 border transition-colors ${
                  active
                    ? 'bg-[#121B17] border-[#0ECB81]/50'
                    : 'bg-[#06070A] border-white/[0.07] hover:border-white/[0.16]'
                }`}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-[#CBD5E1]">{c.label}</span>
                  {active && <Check className="w-3.5 h-3.5 text-[#0ECB81]" />}
                </div>
                <div className={`text-base font-bold font-mono tabular-nums mt-1 ${c.accent}`}>
                  KSh {c.rate.toFixed(2)}
                </div>
                <div className="text-[10px] text-[#64748B] mt-0.5">{c.desc}</div>
              </button>
            );
          })}

          <form
            onSubmit={handleApplyCustom}
            className={`rounded-lg p-3 border space-y-1.5 ${
              fxMode === 'custom'
                ? 'bg-[#1B1006] border-[#F0B90B]/50'
                : 'bg-[#06070A] border-white/[0.07]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#CBD5E1]">Custom Rate</span>
              {fxMode === 'custom' && <Check className="w-3.5 h-3.5 text-[#F0B90B]" />}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={10}
                max={500}
                step="0.05"
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                className="w-full px-2 py-1 rounded bg-[#0B0E13] border border-white/[0.12] text-xs font-mono text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]"
              />
              <button
                type="submit"
                className="px-2 py-1 rounded bg-[#F0B90B] text-[#06070A] text-[10px] font-bold hover:bg-[#F8D12F] shrink-0"
              >
                Use
              </button>
            </div>
            <div className="text-[10px] text-[#64748B]">Override KSh per 1 USDT</div>
          </form>
        </div>
      </div>

      {/* Instant Bi-Directional USDT <-> KSh Calculator */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-6 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[#F0B90B]" />
              Bi-Directional USDT ↔ KSh Converter
            </h4>
            <button
              type="button"
              onClick={() =>
                setDirection((d) => (d === 'USDT_TO_KES' ? 'KES_TO_USDT' : 'USDT_TO_KES'))
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.06] border border-white/[0.1] text-[11px] font-medium text-[#F8FAFC] hover:border-[#F0B90B]/40 transition-colors"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#F0B90B]" />
              Swap Direction
            </button>
          </div>

          <div className="space-y-2">
            <label className="text-[11px] text-[#9DA7B5] block">
              {direction === 'USDT_TO_KES'
                ? 'Amount to Convert (USDT / USD)'
                : 'Amount to Convert (Kenyan Shillings · KSh)'}
            </label>
            <div className="flex items-center gap-2">
              <span className="px-3 py-2.5 rounded-lg bg-[#06070A] border border-white/[0.1] text-xs font-mono font-bold text-[#F0B90B]">
                {direction === 'USDT_TO_KES' ? 'USDT' : 'KSh'}
              </span>
              <input
                type="number"
                min={0}
                step="any"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className="flex-1 px-3 py-2.5 rounded-lg bg-[#06070A] border border-white/[0.12] text-base font-mono font-bold tabular-nums text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]"
              />
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {(direction === 'USDT_TO_KES'
                ? [
                    { label: '$100', val: 100 },
                    { label: '$500', val: 500 },
                    { label: '$1,000', val: 1000 },
                    { label: 'Free Cash', val: Number(cashUsdt.toFixed(2)) },
                    { label: 'Full Equity', val: Number(totalEquityUsdt.toFixed(2)) },
                  ]
                : [
                    { label: 'KSh 10k', val: 10_000 },
                    { label: 'KSh 50k', val: 50_000 },
                    { label: 'KSh 150k', val: 150_000 },
                    { label: 'KSh 500k', val: 500_000 },
                    { label: 'Full Equity', val: Math.round(totalEquityUsdt * activeKesRate) },
                  ]
              ).map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setAmountStr(String(p.val))}
                  className="px-2 py-1 rounded bg-[#06070A] border border-white/[0.08] text-[10px] font-mono text-[#CBD5E1] hover:border-[#F0B90B]/40 hover:text-[#F8FAFC]"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
            <input
              type="checkbox"
              checked={includeMpesaFee}
              onChange={(e) => setIncludeMpesaFee(e.target.checked)}
              className="accent-[#0ECB81]"
            />
            Deduct estimated Safaricom M-Pesa transfer tariff
          </label>

          {/* Converted Result Box */}
          <div className="rounded-xl border border-[#0ECB81]/30 bg-[#071913] p-4 space-y-2 font-mono tabular-nums">
            <div className="flex items-center justify-between text-[11px] font-sans text-[#9DA7B5]">
              <span>Estimated Net Output</span>
              <span className="font-mono text-[#0ECB81]">
                Eff. KSh {conversionSummary.effectiveRate.toFixed(2)} / USDT
              </span>
            </div>
            <div className="text-2xl font-bold text-[#F8FAFC]">{conversionSummary.netLabel}</div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9DA7B5] pt-1 border-t border-white/[0.08]">
              <span>Gross: {conversionSummary.grossLabel}</span>
              <span>
                M-Pesa fee: KSh {conversionSummary.mpesaFeeKes.toLocaleString('en-US')}
              </span>
            </div>
          </div>
        </div>

        {/* Side-by-Side Rate Tier Comparison for Input Amount */}
        <div className="xl:col-span-6 rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 flex flex-col justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-[#F8FAFC]">
              Rate Tier Comparison ({conversionSummary.inputLabel})
            </h4>
            <p className="text-[11px] text-[#9DA7B5] mt-0.5">
              Compare how much you receive or pay across CBK reference vs live P2P merchant desks.
            </p>
          </div>

          <div className="divide-y divide-white/[0.06] text-xs font-mono tabular-nums">
            {tierCards.map((tier) => {
              const out =
                direction === 'USDT_TO_KES'
                  ? parsedAmt * tier.rate
                  : tier.rate > 0
                    ? parsedAmt / tier.rate
                    : 0;
              const refOut =
                direction === 'USDT_TO_KES'
                  ? parsedAmt * rates.reference
                  : rates.reference > 0
                    ? parsedAmt / rates.reference
                    : 0;
              const diff = out - refOut;
              return (
                <div key={tier.mode} className="py-3 flex items-center justify-between gap-3">
                  <div className="font-sans">
                    <div className="font-semibold text-[#F8FAFC]">{tier.label}</div>
                    <div className="text-[10px] font-mono text-[#64748B]">
                      @ KSh {tier.rate.toFixed(2)} / USDT
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-bold text-[#F8FAFC]">
                      {direction === 'USDT_TO_KES'
                        ? `KSh ${out.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
                        : `${out.toLocaleString('en-US', { maximumFractionDigits: 2 })} USDT`}
                    </div>
                    <div
                      className={`text-[10px] ${
                        Math.abs(diff) < 0.01
                          ? 'text-[#64748B]'
                          : diff > 0
                            ? 'text-[#0ECB81]'
                            : 'text-[#F6465D]'
                      }`}
                    >
                      {Math.abs(diff) < 0.01
                        ? 'Benchmark'
                        : direction === 'USDT_TO_KES'
                          ? `${diff > 0 ? '+' : ''}KSh ${diff.toLocaleString('en-US', {
                              maximumFractionDigits: 0,
                            })} vs Ref`
                          : `${diff > 0 ? '+' : ''}${diff.toFixed(2)} USDT vs Ref`}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="rounded-lg border border-white/[0.07] bg-[#06070A] p-3 text-[11px] text-[#9DA7B5] flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-[#0ECB81] shrink-0 mt-0.5" />
            <span>
              <strong className="text-[#F8FAFC]">Natural KSh Hedge:</strong> Your NSE Kenya shares (
              {hideBalances ? '••••' : formatKesVal(kesNativeUsdt, rates.reference)}) are priced
              natively in KSh and remain shielded from USD/KES exchange-rate fluctuations.
            </span>
          </div>
        </div>
      </div>

      {/* Full Portfolio Dual-Currency Valuation Table */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] overflow-hidden">
        <div className="p-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
              Full Portfolio Valuation Matrix (USDT vs KSh)
            </h4>
            <p className="text-[11px] text-[#9DA7B5]">
              Every wallet bucket translated across Reference, P2P Buy, and P2P Cash-Out rates.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportValuation}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#06070A] border border-white/[0.08] text-xs text-[#CBD5E1] hover:text-[#F8FAFC]"
          >
            <Download className="w-3.5 h-3.5 text-[#F0B90B]" />
            Export Valuation CSV
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[820px]">
            <thead>
              <tr className="border-b border-white/[0.07] bg-[#06070A] text-[11px] font-medium text-[#9DA7B5] uppercase tracking-wider">
                <th className="py-2.5 px-4">Portfolio Line Item</th>
                <th className="py-2.5 px-3 text-right">USDT Value</th>
                <th className="py-2.5 px-3 text-right">Ref ({rates.reference.toFixed(2)})</th>
                <th className="py-2.5 px-3 text-right">P2P Buy ({rates.p2pBuy.toFixed(2)})</th>
                <th className="py-2.5 px-3 text-right">Cash-Out ({rates.p2pSell.toFixed(2)})</th>
                <th className="py-2.5 px-4 text-right">Cash-Out vs Ref</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
              {valuationRows.map((r) => {
                const spreadDeltaKes = r.valueUsdt * (rates.p2pSell - rates.reference);
                const valColor = r.signed
                  ? r.valueUsdt >= 0
                    ? 'text-[#0ECB81]'
                    : 'text-[#F6465D]'
                  : 'text-[#F8FAFC]';
                return (
                  <tr
                    key={r.label}
                    className={r.bold ? 'bg-white/[0.03] font-semibold' : 'hover:bg-white/[0.02]'}
                  >
                    <td className="py-2.5 px-4 font-sans text-[#E2E8F0]">{r.label}</td>
                    <td className={`py-2.5 px-3 text-right ${valColor}`}>
                      {formatUsdtVal(r.valueUsdt, { signed: r.signed, hide: hideBalances })}
                    </td>
                    <td className={`py-2.5 px-3 text-right ${valColor}`}>
                      {formatKesVal(r.valueUsdt, rates.reference, {
                        signed: r.signed,
                        hide: hideBalances,
                      })}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#CBD5E1]">
                      {formatKesVal(r.valueUsdt, rates.p2pBuy, {
                        signed: r.signed,
                        hide: hideBalances,
                      })}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#0ECB81]">
                      {formatKesVal(r.valueUsdt, rates.p2pSell, {
                        signed: r.signed,
                        hide: hideBalances,
                      })}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right ${
                        spreadDeltaKes >= 0 ? 'text-[#0ECB81]' : 'text-[#F0B90B]'
                      }`}
                    >
                      {hideBalances
                        ? '••••'
                        : `${spreadDeltaKes >= 0 ? '+' : '-'}KSh ${Math.abs(
                            spreadDeltaKes
                          ).toLocaleString('en-US', { maximumFractionDigits: 0 })}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* USD/KES FX Sensitivity Matrix */}
      <div className="rounded-xl border border-white/[0.07] bg-[#0B0E13] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#F8FAFC]">
              USD/KES Exchange-Rate Sensitivity Stress Test
            </h4>
            <p className="text-[11px] text-[#9DA7B5]">
              Projected total KSh portfolio value across ±KSh 10 rate moves (USD assets:{' '}
              {hideBalances ? '••••' : formatUsdtVal(usdExposedUsdt, { compact: true })} · NSE KSh
              fixed: {hideBalances ? '••••' : formatKesVal(kesNativeUsdt, rates.reference, { compact: true })}
              ).
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 font-mono tabular-nums">
          {FX_SHIFTS.map((shift) => {
            const simRate = Math.max(10, activeKesRate + shift);
            const totalSimKes = usdExposedUsdt * simRate + nseFixedKes;
            const baseKes = usdExposedUsdt * activeKesRate + nseFixedKes;
            const deltaKes = totalSimKes - baseKes;
            const isBase = shift === 0;
            return (
              <div
                key={shift}
                className={`rounded-lg border p-2.5 text-center ${
                  isBase
                    ? 'bg-[#1B1006] border-[#F0B90B]/45'
                    : 'bg-[#06070A] border-white/[0.06]'
                }`}
              >
                <div className="text-[10px] text-[#9DA7B5]">
                  {isBase ? 'Current' : `${shift > 0 ? '+' : ''}${shift} KSh`}
                </div>
                <div className="text-xs font-bold text-[#F0B90B] mt-0.5">
                  {simRate.toFixed(2)}
                </div>
                <div className="text-[11px] font-semibold text-[#F8FAFC] mt-1">
                  {hideBalances
                    ? '••••'
                    : `KSh ${(totalSimKes / 1_000_000 >= 1
                        ? `${(totalSimKes / 1_000_000).toFixed(2)}M`
                        : `${(totalSimKes / 1_000).toFixed(0)}K`)}`}
                </div>
                <div
                  className={`text-[10px] mt-0.5 ${
                    isBase
                      ? 'text-[#64748B]'
                      : deltaKes >= 0
                        ? 'text-[#0ECB81]'
                        : 'text-[#F6465D]'
                  }`}
                >
                  {isBase
                    ? 'Baseline'
                    : hideBalances
                      ? '••'
                      : `${deltaKes > 0 ? '+' : '-'}${Math.abs(deltaKes / 1000).toFixed(1)}K`}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
