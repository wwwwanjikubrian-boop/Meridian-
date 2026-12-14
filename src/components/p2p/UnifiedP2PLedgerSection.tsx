import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookText,
  Download,
  Search,
  Smartphone,
} from 'lucide-react';
import { P2POrder } from '../../types/trading';
import { downloadCsv, formatFiat, formatLocalDateKey } from '../../utils/format';
import { MpesaTransactionRecord, estimateMpesaFeeKes } from '../../utils/mpesa';

interface UnifiedLedgerRow {
  id: string;
  timestamp: number;
  kind: 'P2P_ORDER' | 'MPESA_SLIP';
  direction: 'INFLOW' | 'OUTFLOW';
  refCode: string;
  counterparty: string;
  rail: string;
  fiat: string;
  fiatAmount: number;
  cryptoAmount: number | null;
  unitPrice: number | null;
  feeFiat: number;
  spreadPnlUsdt: number | null;
  status: string;
  note: string;
}

interface UnifiedP2PLedgerSectionProps {
  orders: P2POrder[];
  mpesaRecords: MpesaTransactionRecord[];
  liveKesRate: number;
  hideBalances: boolean;
}

function formatEatDateTime(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Nairobi',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(5, 16).replace('T', ' ');
  }
}

export const UnifiedP2PLedgerSection: React.FC<UnifiedP2PLedgerSectionProps> = ({
  orders,
  mpesaRecords,
  liveKesRate,
  hideBalances,
}) => {
  const [kindFilter, setKindFilter] = useState<'ALL' | 'P2P_ORDER' | 'MPESA_SLIP'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'SETTLED' | 'OPEN'>('ALL');
  const [search, setSearch] = useState('');

  const allRows = useMemo<UnifiedLedgerRow[]>(() => {
    const orderRows: UnifiedLedgerRow[] = orders.map((o) => {
      const estFee =
        o.fiat === 'KES' && o.side === 'BUY' && o.paymentMethod.toLowerCase().includes('m-pesa')
          ? estimateMpesaFeeKes(o.fiatAmount, 'Send Money', 'OUTFLOW')
          : 0;
      return {
        id: `ord-${o.id}`,
        timestamp: o.settledAt ?? o.buyerPaidAt ?? o.createdAt,
        kind: 'P2P_ORDER',
        // When user SELLS USDT, user receives fiat (INFLOW); when user BUYS USDT, user sends fiat (OUTFLOW)
        direction: o.side === 'SELL' ? 'INFLOW' : 'OUTFLOW',
        refCode: o.paymentRef ? `${o.id} · ${o.paymentRef}` : o.id,
        counterparty: o.merchant,
        rail: o.paymentMethod,
        fiat: o.fiat,
        fiatAmount: o.fiatAmount,
        cryptoAmount: o.cryptoAmount,
        unitPrice: o.price,
        feeFiat: estFee,
        spreadPnlUsdt: o.spreadProfitUsdt,
        status: o.status,
        note: `${o.side} ${o.cryptoAmount.toFixed(2)} ${o.asset} @ ${o.price.toFixed(2)} ${o.fiat}`,
      };
    });

    const slipRows: UnifiedLedgerRow[] = mpesaRecords.map((m) => ({
      id: `mp-${m.id}`,
      timestamp: m.timestamp,
      kind: 'MPESA_SLIP',
      direction: m.direction,
      refCode: m.linkedOrderId ? `${m.receiptCode} · ${m.linkedOrderId}` : m.receiptCode,
      counterparty: m.counterpartyName,
      rail: `M-Pesa · ${m.channel}`,
      fiat: 'KES',
      fiatAmount: m.amountKes,
      cryptoAmount: null,
      unitPrice: null,
      feeFiat: m.feeKes,
      spreadPnlUsdt: null,
      status: m.status,
      note: m.note || m.channel,
    }));

    return [...orderRows, ...slipRows].sort((a, b) => b.timestamp - a.timestamp);
  }, [orders, mpesaRecords]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows.filter((r) => {
      if (kindFilter !== 'ALL' && r.kind !== kindFilter) return false;
      if (statusFilter === 'SETTLED') {
        if (r.status !== 'COMPLETED' && r.status !== 'VERIFIED') return false;
      } else if (statusFilter === 'OPEN') {
        if (
          r.status !== 'PENDING_PAYMENT' &&
          r.status !== 'ESCROW_RELEASE' &&
          r.status !== 'PENDING' &&
          r.status !== 'DISPUTED' &&
          r.status !== 'FLAGGED'
        ) {
          return false;
        }
      }
      if (q) {
        const hay = `${r.refCode} ${r.counterparty} ${r.rail} ${r.status} ${r.note}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, kindFilter, statusFilter, search]);

  const totals = useMemo(() => {
    const completedOrders = orders.filter((o) => o.status === 'COMPLETED');
    const buyVolUsdt = completedOrders
      .filter((o) => o.side === 'BUY')
      .reduce((s, o) => s + o.cryptoAmount, 0);
    const sellVolUsdt = completedOrders
      .filter((o) => o.side === 'SELL')
      .reduce((s, o) => s + o.cryptoAmount, 0);
    const realizedSpreadUsdt = completedOrders.reduce((s, o) => s + o.spreadProfitUsdt, 0);
    const totalMpesaFeesKes = mpesaRecords.reduce((s, m) => s + m.feeKes, 0);
    const realizedNetKes = realizedSpreadUsdt * liveKesRate - totalMpesaFeesKes;
    const realizedNetUsdt = liveKesRate > 0 ? realizedNetKes / liveKesRate : realizedSpreadUsdt;
    return {
      totalEntries: allRows.length,
      completedCount: completedOrders.length,
      buyVolUsdt,
      sellVolUsdt,
      totalMpesaFeesKes,
      realizedSpreadUsdt,
      realizedNetKes,
      realizedNetUsdt,
    };
  }, [orders, mpesaRecords, liveKesRate, allRows.length]);

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    downloadCsv(
      `p2p-unified-transaction-ledger-${formatLocalDateKey(Date.now())}.csv`,
      [
        'Time (EAT)',
        'Type',
        'Direction',
        'Ref / Order / Receipt',
        'Counterparty',
        'Rail',
        'Fiat',
        'Fiat Amount',
        'Crypto (USDT)',
        'Rate',
        'Fee (Fiat)',
        'Spread PnL (USDT)',
        'Status',
        'Note',
      ],
      filtered.map((r) => [
        formatEatDateTime(r.timestamp),
        r.kind,
        r.direction,
        r.refCode,
        r.counterparty,
        r.rail,
        r.fiat,
        r.fiatAmount.toFixed(2),
        r.cryptoAmount !== null ? r.cryptoAmount.toFixed(2) : '',
        r.unitPrice !== null ? r.unitPrice.toFixed(2) : '',
        r.feeFiat.toFixed(2),
        r.spreadPnlUsdt !== null ? r.spreadPnlUsdt.toFixed(2) : '',
        r.status,
        r.note,
      ])
    );
  };

  return (
    <div className="rounded-xl border border-white/[0.07] bg-[#080A0F] overflow-hidden space-y-0">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BookText className="w-4 h-4 text-[#F0B90B]" />
          <h4 className="text-sm font-semibold text-[#F8FAFC]">
            Unified P2P Transaction Ledger
          </h4>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-sm bg-white/[0.06] text-[#9DA7B5]">
            {filtered.length} / {totals.totalEntries} entries
          </span>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          disabled={filtered.length === 0}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/[0.1] bg-[#0B0E13] hover:bg-white/[0.05] text-xs font-mono text-[#EAECEF] cursor-pointer disabled:opacity-50"
        >
          <Download className="w-3.5 h-3.5 text-[#0ECB81]" />
          <span>Export Full Ledger CSV</span>
        </button>
      </div>

      {/* 4-KPI Realized Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-white/[0.06] border-b border-white/[0.06] font-mono tabular-nums">
        <div className="px-4 py-2.5">
          <div className="font-sans text-[10px] text-[#6E7785]">Settled Buy / Sell Vol</div>
          <div className="mt-0.5 text-xs sm:text-sm font-semibold text-[#F8FAFC]">
            {hideBalances
              ? '••••'
              : `${Math.round(totals.buyVolUsdt).toLocaleString()}B / ${Math.round(totals.sellVolUsdt).toLocaleString()}S`}
          </div>
          <div className="text-[10px] text-[#6E7785]">{totals.completedCount} completed orders</div>
        </div>
        <div className="px-4 py-2.5">
          <div className="font-sans text-[10px] text-[#6E7785]">Gross Spread P/L</div>
          <div
            className={`mt-0.5 text-xs sm:text-sm font-semibold ${
              totals.realizedSpreadUsdt >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {hideBalances
              ? '••••'
              : `${totals.realizedSpreadUsdt >= 0 ? '+' : ''}$${totals.realizedSpreadUsdt.toFixed(2)}`}
          </div>
          <div className="text-[10px] text-[#6E7785]">
            {hideBalances ? '••••' : formatFiat(totals.realizedSpreadUsdt * liveKesRate, 'KES')}
          </div>
        </div>
        <div className="px-4 py-2.5">
          <div className="font-sans text-[10px] text-[#6E7785]">Logged M-Pesa Tariffs</div>
          <div className="mt-0.5 text-xs sm:text-sm font-semibold text-[#F0B90B]">
            {hideBalances ? '••••' : `KSh ${Math.round(totals.totalMpesaFeesKes).toLocaleString()}`}
          </div>
          <div className="text-[10px] text-[#6E7785]">{mpesaRecords.length} M-Pesa slips</div>
        </div>
        <div className="px-4 py-2.5">
          <div className="font-sans text-[10px] text-[#6E7785]">Net Realized Profit</div>
          <div
            className={`mt-0.5 text-xs sm:text-sm font-semibold ${
              totals.realizedNetKes >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {hideBalances
              ? '••••'
              : `${totals.realizedNetKes >= 0 ? '+' : ''}KSh ${Math.round(totals.realizedNetKes).toLocaleString()}`}
          </div>
          <div className="text-[10px] text-[#6E7785]">
            {hideBalances
              ? '••••'
              : `${totals.realizedNetUsdt >= 0 ? '+' : ''}$${totals.realizedNetUsdt.toFixed(2)} after fees`}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="px-4 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2 bg-[#0B0E13]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-white/[0.09] bg-[#080A0F] p-0.5 text-[11px]">
            {(
              [
                { id: 'ALL', label: 'All Entries' },
                { id: 'P2P_ORDER', label: 'P2P Orders' },
                { id: 'MPESA_SLIP', label: 'M-Pesa Slips' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKindFilter(opt.id)}
                className={`px-2 py-0.5 rounded-sm cursor-pointer ${
                  kindFilter === opt.id
                    ? 'bg-[#143D2B] text-[#D1FAE5] font-medium'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-md border border-white/[0.09] bg-[#080A0F] p-0.5 text-[11px]">
            {(
              [
                { id: 'ALL', label: 'Any Status' },
                { id: 'SETTLED', label: 'Settled' },
                { id: 'OPEN', label: 'Open / Flagged' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`px-2 py-0.5 rounded-sm cursor-pointer ${
                  statusFilter === opt.id
                    ? 'bg-white/[0.12] text-[#F0B90B] font-medium'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ref, merchant, rail…"
            className="pl-8 pr-3 py-1 rounded-md border border-white/[0.1] bg-[#080A0F] text-xs text-[#F8FAFC] placeholder:text-[#6E7785] focus:outline-none focus:border-[#0ECB81]/60"
          />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
        <table className="w-full text-left border-collapse font-mono text-[11px] tabular-nums">
          <thead className="sticky top-0 bg-[#080A0F] z-10">
            <tr className="border-b border-white/[0.07] font-sans text-[10px] text-[#6E7785] uppercase">
              <th className="px-3 py-2 font-medium">Time (EAT)</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium">Reference</th>
              <th className="px-3 py-2 font-medium">Counterparty &amp; Rail</th>
              <th className="px-3 py-2 font-medium text-right">Fiat Amount</th>
              <th className="px-3 py-2 font-medium text-right">Crypto / Rate</th>
              <th className="px-3 py-2 font-medium text-right">Fee</th>
              <th className="px-3 py-2 font-medium text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.04]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center font-sans text-xs text-[#6E7785]">
                  No matching ledger transactions.
                </td>
              </tr>
            ) : (
              filtered.map((r) => {
                const isInflow = r.direction === 'INFLOW';
                const statusColor =
                  r.status === 'COMPLETED' || r.status === 'VERIFIED'
                    ? 'text-[#0ECB81] bg-[#0ECB81]/12 border-[#0ECB81]/30'
                    : r.status === 'DISPUTED' || r.status === 'FLAGGED'
                      ? 'text-[#F6465D] bg-[#F6465D]/12 border-[#F6465D]/30'
                      : r.status === 'CANCELLED'
                        ? 'text-[#848E9C] bg-white/[0.05] border-white/[0.08]'
                        : 'text-[#F0B90B] bg-[#F0B90B]/12 border-[#F0B90B]/30';
                return (
                  <tr key={r.id} className="hover:bg-white/[0.03]">
                    <td className="px-3 py-2 text-[#848E9C] whitespace-nowrap">
                      {formatEatDateTime(r.timestamp)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-[9px] font-semibold border ${
                          r.kind === 'P2P_ORDER'
                            ? 'border-[#38BDF8]/35 bg-[#38BDF8]/10 text-[#38BDF8]'
                            : 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#0ECB81]'
                        }`}
                      >
                        {r.kind === 'MPESA_SLIP' && <Smartphone className="w-2.5 h-2.5" />}
                        {r.kind === 'P2P_ORDER' ? 'ORDER' : 'M-PESA'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-[#EAECEF] whitespace-nowrap">{r.refCode}</td>
                    <td className="px-3 py-2 font-sans">
                      <div className="text-[#F8FAFC] font-medium text-xs">{r.counterparty}</div>
                      <div className="text-[10px] text-[#6E7785]">{r.rail}</div>
                    </td>
                    <td
                      className={`px-3 py-2 text-right whitespace-nowrap font-semibold ${
                        isInflow ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                      }`}
                    >
                      <span className="inline-flex items-center justify-end gap-0.5">
                        {isInflow ? (
                          <ArrowDownLeft className="w-3 h-3" />
                        ) : (
                          <ArrowUpRight className="w-3 h-3" />
                        )}
                        {hideBalances
                          ? '••••'
                          : `${isInflow ? '+' : '-'}${r.fiat === 'KES' ? 'KSh' : r.fiat} ${Math.round(r.fiatAmount).toLocaleString()}`}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap text-[#9DA7B5]">
                      {r.cryptoAmount !== null ? (
                        <div>
                          <div className="text-[#EAECEF]">
                            {hideBalances ? '••••' : `${r.cryptoAmount.toFixed(2)} USDT`}
                          </div>
                          {r.unitPrice !== null && (
                            <div className="text-[10px] text-[#6E7785]">
                              @ {r.unitPrice.toFixed(2)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[#4B5563]">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap text-[#848E9C]">
                      {r.feeFiat > 0 ? `${Math.round(r.feeFiat)}` : '0'}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded-sm border text-[9px] font-semibold uppercase ${statusColor}`}
                      >
                        {r.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
