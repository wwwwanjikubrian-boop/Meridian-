import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ClipboardPaste,
  Download,
  Flag,
  Link2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { TradingStore } from '../../store/useTradingStore';
import {
  MPESA_CHANNELS,
  MpesaChannel,
  MpesaDirection,
  MpesaStatus,
  MpesaTransactionRecord,
  estimateMpesaFeeKes,
  parseMpesaSms,
} from '../../utils/mpesa';
import { downloadCsv, formatDateTime } from '../../utils/format';

interface MpesaLedgerPanelProps {
  store: TradingStore;
  records: MpesaTransactionRecord[];
  onChangeRecords: (next: MpesaTransactionRecord[]) => void;
}

const SAMPLE_SMS =
  'SLK89D41TX Confirmed. You have received Ksh129,280.00 from AMINA HASSAN 0712485910 on 6/12/26 at 2:18 PM. New M-PESA balance is Ksh1,971,590.00. Transaction cost, Ksh0.00.';

function formatKes(amount: number, hide = false, signed = false): string {
  if (hide) return '••••••';
  const safe = Number.isFinite(amount) ? amount : 0;
  const prefix = signed ? (safe > 0 ? '+' : safe < 0 ? '-' : '') : safe < 0 ? '-' : '';
  return `${prefix}KSh ${Math.abs(safe).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

export const MpesaLedgerPanel: React.FC<MpesaLedgerPanelProps> = ({
  store,
  records,
  onChangeRecords,
}) => {
  const { p2pOrders, hideBalances, updateP2POrderDetails } = store;

  // Smart SMS parser
  const [smsText, setSmsText] = useState('');
  const [smsOpen, setSmsOpen] = useState(false);
  const [formNotice, setFormNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Manual entry / parsed draft form
  const [receiptCode, setReceiptCode] = useState('');
  const [direction, setDirection] = useState<MpesaDirection>('INFLOW');
  const [channel, setChannel] = useState<MpesaChannel>('Send Money');
  const [amountInput, setAmountInput] = useState('');
  const [feeInput, setFeeInput] = useState('0');
  const [autoFee, setAutoFee] = useState(true);
  const [counterpartyName, setCounterpartyName] = useState('');
  const [counterpartyPhone, setCounterpartyPhone] = useState('');
  const [linkedOrderId, setLinkedOrderId] = useState('');
  const [noteInput, setNoteInput] = useState('');

  // Ledger filters
  const [search, setSearch] = useState('');
  const [dirFilter, setDirFilter] = useState<'ALL' | MpesaDirection>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | MpesaStatus>('ALL');

  const mpesaOrders = useMemo(
    () =>
      p2pOrders.filter(
        (o) =>
          o.fiat === 'KES' &&
          (o.paymentMethod.toLowerCase().includes('m-pesa') ||
            o.paymentMethod.toLowerCase().includes('mpesa'))
      ),
    [p2pOrders]
  );

  // Orders on M-Pesa rail that don't yet have a matching receipt in the M-Pesa ledger
  const unloggedMpesaOrders = useMemo(() => {
    const linkedIds = new Set(records.map((r) => r.linkedOrderId).filter(Boolean));
    const codes = new Set(records.map((r) => r.receiptCode.toUpperCase()));
    return mpesaOrders.filter(
      (o) =>
        o.status !== 'CANCELLED' &&
        !linkedIds.has(o.id) &&
        !(o.paymentRef && codes.has(o.paymentRef.toUpperCase()))
    );
  }, [mpesaOrders, records]);

  const orderMap = useMemo(() => new Map(p2pOrders.map((o) => [o.id, o])), [p2pOrders]);

  const stats = useMemo(() => {
    let inflow = 0;
    let outflow = 0;
    let fees = 0;
    let verified = 0;
    let pending = 0;
    let flagged = 0;
    let matched = 0;
    for (const r of records) {
      if (r.direction === 'INFLOW') inflow += r.amountKes;
      else outflow += r.amountKes;
      fees += r.feeKes;
      if (r.status === 'VERIFIED') verified++;
      else if (r.status === 'PENDING') pending++;
      else flagged++;
      if (r.linkedOrderId && orderMap.has(r.linkedOrderId)) matched++;
    }
    return {
      inflow,
      outflow,
      netFlow: inflow - outflow - fees,
      fees,
      verified,
      pending,
      flagged,
      matched,
    };
  }, [records, orderMap]);

  const duplicateCode = useMemo(() => {
    const c = receiptCode.trim().toUpperCase();
    if (!c) return false;
    return records.some((r) => r.receiptCode.toUpperCase() === c);
  }, [receiptCode, records]);

  const handleParseSms = (textToParse?: string) => {
    const src = (textToParse ?? smsText).trim();
    if (!src) return;
    const parsed = parseMpesaSms(src);
    if (parsed.receiptCode) setReceiptCode(parsed.receiptCode);
    setDirection(parsed.direction);
    setChannel(parsed.channel);
    if (parsed.amountKes !== null) {
      setAmountInput(String(parsed.amountKes));
      const computedFee =
        parsed.feeKes !== null
          ? parsed.feeKes
          : estimateMpesaFeeKes(parsed.amountKes, parsed.channel, parsed.direction);
      setFeeInput(String(computedFee));
    }
    if (parsed.counterpartyName) setCounterpartyName(parsed.counterpartyName);
    if (parsed.counterpartyPhone) setCounterpartyPhone(parsed.counterpartyPhone);

    // Auto-suggest matching unlogged P2P order by amount (+/- KSh 5)
    if (parsed.amountKes !== null) {
      const match = mpesaOrders.find(
        (o) =>
          Math.abs(o.fiatAmount - parsed.amountKes!) <= 5 &&
          ((parsed.direction === 'INFLOW' && o.side === 'SELL') ||
            (parsed.direction === 'OUTFLOW' && o.side === 'BUY'))
      );
      if (match) setLinkedOrderId(match.id);
    }

    setFormNotice({
      ok: parsed.parsedFields >= 2,
      text:
        parsed.parsedFields >= 2
          ? `Extracted ${parsed.parsedFields} fields from M-Pesa SMS. Review and click Log Transaction.`
          : 'Could not detect a full M-Pesa SMS format — verify receipt code and amount manually.',
    });
  };

  const handleAmountOrRailChange = (
    nextAmt: string,
    nextDir: MpesaDirection,
    nextCh: MpesaChannel
  ) => {
    setAmountInput(nextAmt);
    setDirection(nextDir);
    setChannel(nextCh);
    if (autoFee) {
      const n = Number.parseFloat(nextAmt) || 0;
      setFeeInput(String(estimateMpesaFeeKes(n, nextCh, nextDir)));
    }
  };

  const handleAddRecord = (e: React.FormEvent) => {
    e.preventDefault();
    setFormNotice(null);
    const code = receiptCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    const amt = Number.parseFloat(amountInput);
    const fee = Math.max(0, Number.parseFloat(feeInput) || 0);
    if (code.length < 6) {
      setFormNotice({ ok: false, text: 'Enter a valid M-Pesa receipt code (min 6 characters).' });
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setFormNotice({ ok: false, text: 'Enter a valid KSh transaction amount.' });
      return;
    }
    if (duplicateCode) {
      setFormNotice({
        ok: false,
        text: `Receipt code ${code} is already recorded. Duplicate logging blocked to prevent double counting.`,
      });
      return;
    }

    const newRec: MpesaTransactionRecord = {
      id: `MP-${Date.now().toString().slice(-6)}`,
      receiptCode: code,
      timestamp: Date.now(),
      direction,
      channel,
      amountKes: Number(amt.toFixed(2)),
      feeKes: Number(fee.toFixed(2)),
      counterpartyName: counterpartyName.trim() || 'Counterparty',
      counterpartyPhone: counterpartyPhone.trim() || undefined,
      linkedOrderId: linkedOrderId || undefined,
      status: linkedOrderId ? 'VERIFIED' : 'PENDING',
      rawSms: smsText.trim() || undefined,
      note: noteInput.trim() || undefined,
    };

    onChangeRecords([newRec, ...records]);

    if (linkedOrderId) {
      updateP2POrderDetails(linkedOrderId, { paymentRef: code });
    }

    setReceiptCode('');
    setAmountInput('');
    setFeeInput('0');
    setCounterpartyName('');
    setCounterpartyPhone('');
    setLinkedOrderId('');
    setNoteInput('');
    setSmsText('');
    setFormNotice({
      ok: true,
      text: `Logged ${code} (${formatKes(amt)})${newRec.linkedOrderId ? ` and synced receipt to ${newRec.linkedOrderId}` : ''}.`,
    });
  };

  const handleQuickImportOrder = (orderId: string) => {
    const ord = orderMap.get(orderId);
    if (!ord) return;
    const dir: MpesaDirection = ord.side === 'SELL' ? 'INFLOW' : 'OUTFLOW';
    const code = (ord.paymentRef || `MP${ord.id.replace(/[^0-9]/g, '')}KE`).toUpperCase();
    const fee = estimateMpesaFeeKes(ord.fiatAmount, 'Send Money', dir);
    const rec: MpesaTransactionRecord = {
      id: `MP-${Date.now().toString().slice(-6)}`,
      receiptCode: code,
      timestamp: ord.buyerPaidAt ?? ord.settledAt ?? ord.createdAt,
      direction: dir,
      channel: 'Send Money',
      amountKes: ord.fiatAmount,
      feeKes: fee,
      counterpartyName: ord.merchant,
      linkedOrderId: ord.id,
      status: ord.status === 'COMPLETED' ? 'VERIFIED' : ord.status === 'DISPUTED' ? 'FLAGGED' : 'PENDING',
      note: `Imported from ${ord.id} (${ord.side} ${ord.cryptoAmount} USDT @ KSh ${ord.price.toFixed(2)})`,
    };
    onChangeRecords([rec, ...records]);
    if (!ord.paymentRef) {
      updateP2POrderDetails(ord.id, { paymentRef: code });
    }
    setFormNotice({ ok: true, text: `Imported ${ord.id} into M-Pesa ledger as ${code}.` });
  };

  const handleSetStatus = (id: string, status: MpesaStatus) => {
    onChangeRecords(records.map((r) => (r.id === id ? { ...r, status } : r)));
  };

  const handleLinkOrder = (recId: string, nextOrderId: string) => {
    const target = records.find((r) => r.id === recId);
    if (!target) return;
    onChangeRecords(
      records.map((r) =>
        r.id === recId
          ? {
              ...r,
              linkedOrderId: nextOrderId || undefined,
              status: nextOrderId && r.status === 'PENDING' ? 'VERIFIED' : r.status,
            }
          : r
      )
    );
    if (nextOrderId) {
      updateP2POrderDetails(nextOrderId, { paymentRef: target.receiptCode });
    }
  };

  const handleDelete = (id: string) => {
    onChangeRecords(records.filter((r) => r.id !== id));
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (dirFilter !== 'ALL' && r.direction !== dirFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.receiptCode.toLowerCase().includes(q) ||
        r.counterpartyName.toLowerCase().includes(q) ||
        (r.counterpartyPhone?.toLowerCase().includes(q) ?? false) ||
        (r.linkedOrderId?.toLowerCase().includes(q) ?? false) ||
        r.channel.toLowerCase().includes(q) ||
        (r.note?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [records, dirFilter, statusFilter, search]);

  const handleExportCsv = () => {
    downloadCsv(
      'p2p-mpesa-transaction-record.csv',
      [
        'Receipt Code',
        'Date / Time',
        'Direction',
        'Channel',
        'Amount (KSh)',
        'M-Pesa Fee (KSh)',
        'Counterparty',
        'Phone / Account',
        'Linked P2P Order',
        'Status',
        'Note',
      ],
      filtered.map((r) => [
        r.receiptCode,
        formatDateTime(r.timestamp),
        r.direction,
        r.channel,
        r.amountKes,
        r.feeKes,
        r.counterpartyName,
        r.counterpartyPhone ?? '',
        r.linkedOrderId ?? '',
        r.status,
        r.note ?? '',
      ])
    );
  };

  return (
    <div className="p-4 sm:p-5 space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-white/[0.07] border border-white/[0.07] rounded-lg bg-[#06070A] font-mono tabular-nums">
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">M-Pesa Inflows</div>
          <div className="text-sm font-semibold text-[#0ECB81] mt-1">
            {formatKes(stats.inflow, hideBalances, true)}
          </div>
          <div className="text-[10px] text-[#6E7785]">USDT Sell receipts</div>
        </div>
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">M-Pesa Outflows</div>
          <div className="text-sm font-semibold text-[#F6465D] mt-1">
            {formatKes(-stats.outflow, hideBalances)}
          </div>
          <div className="text-[10px] text-[#6E7785]">USDT Buy payouts</div>
        </div>
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Net Float Flow</div>
          <div
            className={`text-sm font-semibold mt-1 ${
              stats.netFlow >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {formatKes(stats.netFlow, hideBalances, true)}
          </div>
          <div className="text-[10px] text-[#6E7785]">After M-Pesa fees</div>
        </div>
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Tariff Fees Paid</div>
          <div className="text-sm font-semibold text-[#F0B90B] mt-1">
            {formatKes(stats.fees, hideBalances)}
          </div>
          <div className="text-[10px] text-[#6E7785]">Safaricom rail cost</div>
        </div>
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Reconciled Orders</div>
          <div className="text-sm font-semibold text-[#38BDF8] mt-1">
            {stats.matched} <span className="text-[11px] text-[#6E7785] font-normal">/ {records.length}</span>
          </div>
          <div className="text-[10px] text-[#6E7785]">{stats.verified} verified</div>
        </div>
        <div className="p-3.5">
          <div className="font-sans text-[11px] text-[#848E9C]">Attention Queue</div>
          <div
            className={`text-sm font-semibold mt-1 ${
              stats.flagged > 0
                ? 'text-[#F6465D]'
                : stats.pending + unloggedMpesaOrders.length > 0
                  ? 'text-[#F0B90B]'
                  : 'text-[#0ECB81]'
            }`}
          >
            {stats.pending} pend · {stats.flagged} flag
          </div>
          <div className="text-[10px] text-[#6E7785]">
            {unloggedMpesaOrders.length} unlogged order{unloggedMpesaOrders.length === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {/* Unlogged M-Pesa P2P Orders Sync Strip */}
      {unloggedMpesaOrders.length > 0 && (
        <div className="rounded-lg border border-[#F0B90B]/30 bg-[#F0B90B]/[0.06] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-[#FCD34D]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              <strong>{unloggedMpesaOrders.length}</strong> M-Pesa P2P order
              {unloggedMpesaOrders.length === 1 ? ' is' : 's are'} not yet logged in your M-Pesa ledger:
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {unloggedMpesaOrders.slice(0, 3).map((ord) => (
              <button
                key={ord.id}
                type="button"
                onClick={() => handleQuickImportOrder(ord.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#06070A] border border-[#F0B90B]/40 hover:bg-[#F0B90B]/15 text-[#FCD34D] font-mono text-[11px] cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                {ord.id} ({formatKes(ord.fiatAmount)})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Entry Form + Ledger Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Log / Paste M-Pesa SMS Form */}
        <form
          onSubmit={handleAddRecord}
          className="xl:col-span-4 border border-white/[0.07] rounded-lg bg-[#06070A] p-4 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.07]">
            <div>
              <h3 className="font-semibold text-[#F8FAFC]">Record M-Pesa Receipt</h3>
              <p className="text-[10.5px] text-[#6E7785]">Manual log or paste Safaricom SMS</p>
            </div>
            <button
              type="button"
              onClick={() => setSmsOpen((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[10.5px] font-medium cursor-pointer ${
                smsOpen
                  ? 'border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]'
                  : 'border-white/[0.1] text-[#CBD5E1] hover:bg-white/[0.05]'
              }`}
            >
              <ClipboardPaste className="w-3 h-3" />
              SMS Parser
            </button>
          </div>

          {smsOpen && (
            <div className="rounded-md border border-[#143D2B] bg-[#071A12]/60 p-2.5 space-y-2">
              <div className="flex items-center justify-between text-[10.5px] text-[#6EE7B7]">
                <span>Paste M-Pesa Confirmation SMS</span>
                <button
                  type="button"
                  onClick={() => {
                    setSmsText(SAMPLE_SMS);
                    handleParseSms(SAMPLE_SMS);
                  }}
                  className="text-[#F0B90B] hover:underline cursor-pointer"
                >
                  Try Sample
                </button>
              </div>
              <textarea
                rows={3}
                value={smsText}
                onChange={(e) => setSmsText(e.target.value)}
                placeholder="SLK89D41TX Confirmed. You have received Ksh65,000.00 from..."
                className="w-full rounded border border-white/[0.1] bg-[#06070A] px-2.5 py-1.5 text-[11px] font-mono text-[#EAECEF] placeholder:text-[#6E7785] resize-none focus:border-[#0ECB81] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleParseSms()}
                className="w-full py-1.5 rounded bg-[#143D2B] hover:bg-[#1B523A] text-[#D1FAE5] text-[11px] font-medium cursor-pointer"
              >
                Extract Fields from SMS
              </button>
            </div>
          )}

          {/* Direction toggle */}
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded bg-[#0B0E13] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => handleAmountOrRailChange(amountInput, 'INFLOW', channel)}
              className={`py-1.5 rounded text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer ${
                direction === 'INFLOW'
                  ? 'bg-[#0ECB81] text-[#06070A]'
                  : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              <ArrowDownLeft className="w-3.5 h-3.5" />
              Received (In)
            </button>
            <button
              type="button"
              onClick={() => handleAmountOrRailChange(amountInput, 'OUTFLOW', channel)}
              className={`py-1.5 rounded text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer ${
                direction === 'OUTFLOW'
                  ? 'bg-[#F6465D] text-white'
                  : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              Sent (Out)
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] text-[#848E9C] mb-1">Receipt Code *</label>
              <input
                type="text"
                required
                value={receiptCode}
                onChange={(e) => setReceiptCode(e.target.value.toUpperCase())}
                placeholder="SLK89D41TX"
                className={`w-full rounded-md border bg-[#0B0E13] px-2.5 py-1.5 font-mono text-xs text-[#EAECEF] focus:outline-none ${
                  duplicateCode
                    ? 'border-[#F6465D]'
                    : 'border-white/[0.1] focus:border-[#0ECB81]'
                }`}
              />
              {duplicateCode && (
                <div className="text-[9.5px] text-[#F6465D] mt-0.5">Duplicate code exists</div>
              )}
            </div>
            <div>
              <label className="block text-[10px] text-[#848E9C] mb-1">Channel</label>
              <select
                value={channel}
                onChange={(e) =>
                  handleAmountOrRailChange(amountInput, direction, e.target.value as MpesaChannel)
                }
                className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2 py-1.5 text-xs text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none cursor-pointer"
              >
                {MPESA_CHANNELS.map((ch) => (
                  <option key={ch} value={ch} className="bg-[#0B0E13]">
                    {ch}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] text-[#848E9C] mb-1">Amount (KSh) *</label>
              <input
                type="number"
                min={1}
                step="any"
                required
                value={amountInput}
                onChange={(e) => handleAmountOrRailChange(e.target.value, direction, channel)}
                placeholder="65000"
                className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono tabular-nums text-xs text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
              />
            </div>
            <div>
              <div className="flex items-center justify-between text-[10px] text-[#848E9C] mb-1">
                <span>Fee (KSh)</span>
                <button
                  type="button"
                  onClick={() => {
                    setAutoFee(true);
                    const n = Number.parseFloat(amountInput) || 0;
                    setFeeInput(String(estimateMpesaFeeKes(n, channel, direction)));
                  }}
                  className="text-[#0ECB81] hover:underline cursor-pointer"
                >
                  Auto
                </button>
              </div>
              <input
                type="number"
                min={0}
                step="any"
                value={feeInput}
                onChange={(e) => {
                  setAutoFee(false);
                  setFeeInput(e.target.value);
                }}
                className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono tabular-nums text-xs text-[#F0B90B] focus:border-[#0ECB81] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] text-[#848E9C] mb-1">Counterparty Name</label>
              <input
                type="text"
                value={counterpartyName}
                onChange={(e) => setCounterpartyName(e.target.value)}
                placeholder="e.g. Amina Hassan"
                className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-xs text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] text-[#848E9C] mb-1">Phone / Till / Paybill</label>
              <input
                type="text"
                value={counterpartyPhone}
                onChange={(e) => setCounterpartyPhone(e.target.value)}
                placeholder="0712345678"
                className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 font-mono text-xs text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[10px] text-[#848E9C] mb-1">
              Link to P2P Order (auto-syncs receipt)
            </label>
            <select
              value={linkedOrderId}
              onChange={(e) => setLinkedOrderId(e.target.value)}
              className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-xs font-mono text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none cursor-pointer"
            >
              <option value="" className="bg-[#0B0E13]">
                None — Unlinked float transaction
              </option>
              {p2pOrders.map((o) => (
                <option key={o.id} value={o.id} className="bg-[#0B0E13]">
                  {o.id} · {o.side} · {o.merchant} · KSh {o.fiatAmount.toLocaleString()}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] text-[#848E9C] mb-1">Note (Optional)</label>
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="KYC name match, float sweep..."
              className="w-full rounded-md border border-white/[0.1] bg-[#0B0E13] px-2.5 py-1.5 text-xs text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
            />
          </div>

          {formNotice && (
            <div
              className={`rounded-md border px-2.5 py-2 text-[11px] leading-snug ${
                formNotice.ok
                  ? 'border-[#0ECB81]/35 bg-[#0ECB81]/10 text-[#0ECB81]'
                  : 'border-[#F6465D]/35 bg-[#F6465D]/10 text-[#F6465D]'
              }`}
            >
              {formNotice.text}
            </div>
          )}

          <button
            type="submit"
            disabled={duplicateCode}
            className="w-full py-2 rounded-md bg-[#0ECB81] hover:bg-[#11DF8E] text-[#06070A] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            <Plus className="w-3.5 h-3.5" />
            Log M-Pesa Transaction
          </button>
        </form>

        {/* M-Pesa Transaction Ledger Table */}
        <div className="xl:col-span-8 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex p-0.5 rounded-md bg-[#06070A] border border-white/[0.07] text-[11px]">
                {(['ALL', 'INFLOW', 'OUTFLOW'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDirFilter(d)}
                    className={`px-2.5 py-1 rounded cursor-pointer ${
                      dirFilter === d
                        ? 'bg-[#143D2B] text-[#D1FAE5]'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {d === 'ALL' ? 'All' : d === 'INFLOW' ? 'Inflow' : 'Outflow'}
                  </button>
                ))}
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | MpesaStatus)}
                aria-label="Filter M-Pesa status"
                className="rounded-md border border-white/[0.08] bg-[#06070A] px-2.5 py-1.5 text-xs text-[#EAECEF] cursor-pointer"
              >
                <option value="ALL" className="bg-[#0B0E13]">All Statuses</option>
                <option value="VERIFIED" className="bg-[#0B0E13]">Verified</option>
                <option value="PENDING" className="bg-[#0B0E13]">Pending</option>
                <option value="FLAGGED" className="bg-[#0B0E13]">Flagged</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-44">
                <Search className="w-3.5 h-3.5 text-[#6E7785] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Code, phone, order..."
                  className="w-full rounded-md border border-white/[0.08] bg-[#06070A] pl-8 pr-2.5 py-1.5 text-xs text-[#EAECEF] placeholder:text-[#6E7785] focus:border-[#0ECB81] focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-[#06070A] hover:bg-white/[0.05] text-xs text-[#CBD5E1] cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
          </div>

          <div className="border border-white/[0.07] rounded-lg bg-[#06070A] overflow-hidden">
            {filtered.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#848E9C]">
                No M-Pesa transaction records match your current filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[#6E7785] text-left">
                      <th className="py-2.5 px-3.5 font-medium">Receipt / Time</th>
                      <th className="py-2.5 px-3 font-medium">Counterparty / Channel</th>
                      <th className="py-2.5 px-3 font-medium text-right">Amount / Fee</th>
                      <th className="py-2.5 px-3 font-medium">Order Link</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 px-3.5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                    {filtered.map((rec) => {
                      const linked = rec.linkedOrderId ? orderMap.get(rec.linkedOrderId) : undefined;
                      const amtMismatch =
                        linked && Math.abs(linked.fiatAmount - rec.amountKes) > 5;
                      return (
                        <tr key={rec.id} className="hover:bg-white/[0.02]">
                          <td className="py-3 px-3.5">
                            <div className="font-semibold text-[#F8FAFC] flex items-center gap-1.5">
                              {rec.direction === 'INFLOW' ? (
                                <ArrowDownLeft className="w-3.5 h-3.5 text-[#0ECB81] shrink-0" />
                              ) : (
                                <ArrowUpRight className="w-3.5 h-3.5 text-[#F6465D] shrink-0" />
                              )}
                              <span>{rec.receiptCode}</span>
                            </div>
                            <div className="text-[10px] text-[#6E7785] mt-0.5">
                              {formatDateTime(rec.timestamp)}
                            </div>
                          </td>
                          <td className="py-3 px-3 font-sans">
                            <div className="text-[#EAECEF] font-medium truncate max-w-[160px]">
                              {rec.counterpartyName}
                            </div>
                            <div className="text-[10px] text-[#848E9C] font-mono">
                              {rec.channel}
                              {rec.counterpartyPhone ? ` · ${rec.counterpartyPhone}` : ''}
                            </div>
                            {rec.note && (
                              <div className="text-[10px] text-[#6E7785] truncate max-w-[180px] mt-0.5">
                                {rec.note}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right">
                            <div
                              className={`font-semibold ${
                                rec.direction === 'INFLOW' ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                              }`}
                            >
                              {formatKes(
                                rec.direction === 'INFLOW' ? rec.amountKes : -rec.amountKes,
                                hideBalances,
                                true
                              )}
                            </div>
                            <div className="text-[10px] text-[#848E9C]">
                              Fee: {rec.feeKes > 0 ? formatKes(rec.feeKes, hideBalances) : 'KSh 0'}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1">
                              <Link2 className="w-3 h-3 text-[#6E7785] shrink-0" />
                              <select
                                value={rec.linkedOrderId ?? ''}
                                onChange={(e) => handleLinkOrder(rec.id, e.target.value)}
                                aria-label={`Link order for ${rec.receiptCode}`}
                                className="rounded border border-white/[0.08] bg-[#0B0E13] px-1.5 py-0.5 text-[10.5px] font-mono text-[#CBD5E1] max-w-[105px] cursor-pointer"
                              >
                                <option value="" className="bg-[#0B0E13]">Unlinked</option>
                                {p2pOrders.map((o) => (
                                  <option key={o.id} value={o.id} className="bg-[#0B0E13]">
                                    {o.id}
                                  </option>
                                ))}
                              </select>
                            </div>
                            {amtMismatch && (
                              <div className="font-sans text-[9.5px] text-[#F6465D] mt-0.5">
                                Diff vs order
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 font-sans">
                            <span
                              className={`text-[11px] font-medium ${
                                rec.status === 'VERIFIED'
                                  ? 'text-[#0ECB81]'
                                  : rec.status === 'FLAGGED'
                                    ? 'text-[#F6465D]'
                                    : 'text-[#F0B90B]'
                              }`}
                            >
                              {rec.status === 'VERIFIED'
                                ? 'Verified'
                                : rec.status === 'FLAGGED'
                                  ? 'Flagged'
                                  : 'Pending'}
                            </span>
                          </td>
                          <td className="py-3 px-3.5 text-right font-sans whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {rec.status !== 'VERIFIED' && (
                                <button
                                  type="button"
                                  onClick={() => handleSetStatus(rec.id, 'VERIFIED')}
                                  title="Mark Verified"
                                  className="p-1 rounded bg-[#0ECB81]/15 hover:bg-[#0ECB81]/25 text-[#0ECB81] cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {rec.status !== 'FLAGGED' && (
                                <button
                                  type="button"
                                  onClick={() => handleSetStatus(rec.id, 'FLAGGED')}
                                  title="Flag discrepancy"
                                  className="p-1 rounded bg-white/[0.05] hover:bg-[#F6465D]/20 text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                                >
                                  <Flag className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDelete(rec.id)}
                                title="Delete receipt"
                                className="p-1 rounded bg-white/[0.04] hover:bg-[#F6465D]/20 text-[#848E9C] hover:text-[#F6465D] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
