import React, { useState } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import { TradingStore } from '../store/useTradingStore';
import { formatMoney, formatPrice } from '../utils/format';

interface QuickTradeModalProps {
  store: TradingStore;
  onClose: () => void;
}

export const QuickTradeModal: React.FC<QuickTradeModalProps> = ({ store, onClose }) => {
  const {
    cryptos,
    cashUsdt,
    binanceAccount,
    binanceEnv,
    isOperatorUnlocked,
    executionMode,
    openFuturesPosition,
    executeSpotOrder,
  } = store;

  const [market, setMarket] = useState<'FUTURES' | 'SPOT'>('FUTURES');
  const [symbol, setSymbol] = useState<string>('BTCUSDT');
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [leverage, setLeverage] = useState<number>(5);
  const [amount, setAmount] = useState<string>('25');
  const [tpInput, setTpInput] = useState<string>('');
  const [slInput, setSlInput] = useState<string>('');

  const handleMarketChange = (m: 'FUTURES' | 'SPOT') => {
    setMarket(m);
    setTpInput('');
    setSlInput('');
  };

  const crypto = cryptos.find((c) => c.symbol === symbol);
  const livePrice = crypto?.price ?? 0;
  const decimals = crypto?.decimals ?? 2;

  const isLong = side === 'BUY';
  const needsBracket = market === 'FUTURES' || side === 'BUY';
  const defaultTp =
    livePrice > 0 ? Number((livePrice * (isLong ? 1.04 : 0.96)).toFixed(decimals)) : 0;
  const defaultSl =
    livePrice > 0 ? Number((livePrice * (isLong ? 0.98 : 1.02)).toFixed(decimals)) : 0;

  const availableUsdt =
    market === 'FUTURES' && binanceAccount?.futuresReachable
      ? binanceAccount.futuresAvailableUsdt
      : market === 'SPOT' && binanceAccount?.spotReachable
        ? binanceAccount.spotUsdtFree
        : cashUsdt;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(amount) || 0;
    const parsedTp = parseFloat(tpInput);
    const parsedSl = parseFloat(slInput);
    const takeProfit =
      needsBracket && Number.isFinite(parsedTp) && parsedTp > 0 ? parsedTp : defaultTp || undefined;
    const stopLoss =
      needsBracket && Number.isFinite(parsedSl) && parsedSl > 0 ? parsedSl : defaultSl || undefined;

    let ok = false;
    if (market === 'FUTURES') {
      ok = openFuturesPosition({
        symbol,
        side: isLong ? 'LONG' : 'SHORT',
        marginMode: 'ISOLATED',
        leverage,
        marginUsdt: val,
        takeProfit,
        stopLoss,
        sourceLabel: 'Quick Trade Ticket',
      });
    } else {
      ok = executeSpotOrder({
        symbol,
        side,
        usdtAmount: side === 'BUY' ? val : undefined,
        baseQty: side === 'SELL' ? val / Math.max(0.0001, livePrice) : undefined,
        takeProfit,
        stopLoss,
        sourceLabel: 'Quick Trade Ticket',
      });
    }
    if (ok) onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-xl border border-white/[0.12] bg-[#0B0E13] overflow-hidden shadow-2xl"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.07] bg-[#080A0F]">
          <div className="flex items-center gap-2">
            <h3 className="font-display text-base font-semibold text-[#F8FAFC]">Binance Trade Ticket</h3>
            <span className="px-1.5 py-0.5 rounded border border-white/[0.12] bg-[#06070A] font-mono text-[10px] text-[#F0B90B]">
              {binanceEnv.toUpperCase()}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {!isOperatorUnlocked && (
            <div className="rounded-lg border border-[#F0B90B]/40 bg-[#1B1506] px-3 py-2.5 flex items-start gap-2 text-[11px] text-[#FDE68A]">
              <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#F0B90B]" />
              <span>
                Unlock your Binance session from the top header first. Fake local execution is disabled.
              </span>
            </div>
          )}

          {/* Market selector (Binance Futures | Binance Spot) */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/[0.06]">
            {(['FUTURES', 'SPOT'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => handleMarketChange(m)}
                className={`py-1.5 font-medium rounded-md transition-colors cursor-pointer ${
                  market === m ? 'bg-white/[0.12] text-[#EAECEF]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {m === 'FUTURES' ? 'Binance Futures' : 'Binance Spot'}
              </button>
            ))}
          </div>

          {/* Instrument */}
          <div>
            <div className="flex justify-between text-[#848E9C] mb-1">
              <span>Instrument</span>
              <span className="font-mono tabular-nums text-[#EAECEF]">
                Live ${formatPrice(livePrice, decimals)}
              </span>
            </div>
            <select
              value={symbol}
              onChange={(e) => {
                setSymbol(e.target.value);
                setTpInput('');
                setSlInput('');
              }}
              className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-3 py-2 text-xs text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
            >
              {cryptos.map((c) => (
                <option key={c.symbol} value={c.symbol} className="bg-[#0B0E13]">
                  {c.symbol} — {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Direction */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setSide('BUY');
                setTpInput('');
                setSlInput('');
              }}
              className={`py-2 rounded-lg font-semibold cursor-pointer ${
                side === 'BUY' ? 'bg-[#0ECB81] text-[#06070A]' : 'bg-white/[0.05] text-[#848E9C]'
              }`}
            >
              {market === 'FUTURES' ? 'Long' : 'Buy'}
            </button>
            <button
              type="button"
              onClick={() => {
                setSide('SELL');
                setTpInput('');
                setSlInput('');
              }}
              className={`py-2 rounded-lg font-semibold cursor-pointer ${
                side === 'SELL' ? 'bg-[#F6465D] text-white' : 'bg-white/[0.05] text-[#848E9C]'
              }`}
            >
              {market === 'FUTURES' ? 'Short' : 'Sell'}
            </button>
          </div>

          {/* Leverage if Futures */}
          {market === 'FUTURES' && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-[#848E9C]">
                <span>Leverage (Isolated)</span>
                <span className="font-mono font-semibold text-[#F0B90B]">{leverage}x</span>
              </div>
              <input
                type="range"
                min={1}
                max={20}
                value={leverage}
                onChange={(e) => setLeverage(Number(e.target.value))}
                className="w-full pro-slider"
              />
            </div>
          )}

          {/* Amount */}
          <div>
            <div className="flex justify-between text-[#848E9C] mb-1">
              <span>{market === 'FUTURES' ? 'Margin (USDT)' : 'Order Value (USDT)'}</span>
              <span className="font-mono tabular-nums">
                Avail {formatMoney(availableUsdt, 'USDT')}
              </span>
            </div>
            <input
              type="number"
              min={1}
              step="any"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-lg border border-white/[0.12] bg-[#06070A] px-3 py-2.5 text-sm font-mono tabular-nums text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
            />
            {market === 'FUTURES' && (
              <div className="mt-1 text-[10.5px] font-mono tabular-nums text-[#848E9C]">
                Notional: ${((parseFloat(amount) || 0) * leverage).toLocaleString('en-US', { maximumFractionDigits: 2 })} USDT
              </div>
            )}
          </div>

          {/* Mandatory TP & SL Bracket */}
          {needsBracket && (
            <div className="rounded-lg border border-white/[0.08] bg-[#080A0F] p-3 space-y-2">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="inline-flex items-center gap-1 text-[#CBD5E1] font-medium">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#0ECB81]" />
                  Real Binance {market === 'SPOT' ? 'OCO ' : ''}TP / SL
                </span>
                <span className="font-mono text-[10px] text-[#848E9C]">Blank = Auto 4% / 2%</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-mono text-[#0ECB81] mb-1">Take-Profit</label>
                  <input
                    type="number"
                    step="any"
                    value={tpInput}
                    onChange={(e) => setTpInput(e.target.value)}
                    placeholder={defaultTp > 0 ? formatPrice(defaultTp, decimals) : 'Auto 4%'}
                    className="w-full rounded-lg border border-[#0ECB81]/25 bg-[#06070A] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#EAECEF] focus:border-[#0ECB81] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono text-[#F6465D] mb-1">Stop-Loss</label>
                  <input
                    type="number"
                    step="any"
                    value={slInput}
                    onChange={(e) => setSlInput(e.target.value)}
                    placeholder={defaultSl > 0 ? formatPrice(defaultSl, decimals) : 'Auto 2%'}
                    className="w-full rounded-lg border border-[#F6465D]/25 bg-[#06070A] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#EAECEF] focus:border-[#F6465D] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={!isOperatorUnlocked}
            className="w-full py-2.5 rounded-lg bg-[#F0B90B] hover:bg-[#F8D12F] disabled:opacity-45 text-[#06070A] font-semibold cursor-pointer"
          >
            {!isOperatorUnlocked
              ? 'Unlock Binance to Execute'
              : executionMode === 'APPROVED'
                ? `Queue ${market === 'FUTURES' ? (isLong ? 'Long' : 'Short') : isLong ? 'Buy' : 'Sell'} for Approval`
                : `Send ${market === 'FUTURES' ? (isLong ? 'Long' : 'Short') : isLong ? 'Buy' : 'Sell'} to Binance${needsBracket ? ' + TP/SL' : ''}`}
          </button>
        </div>
      </form>
    </div>
  );
};
