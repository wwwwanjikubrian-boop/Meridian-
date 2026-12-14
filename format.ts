import { DisplayCurrency, FiatCurrency } from '../types/trading';
import { captureError } from './errorCollector';

export const KES_PER_USDT = 129.4;

export const FIAT_REFERENCE_RATES: Record<FiatCurrency, { rate: number; symbol: string; name: string }> = {
  KES: { rate: 129.4, symbol: 'KSh', name: 'Kenyan Shilling' },
  USD: { rate: 1.0, symbol: '$', name: 'US Dollar' },
  NGN: { rate: 1625.0, symbol: '₦', name: 'Nigerian Naira' },
  EUR: { rate: 0.945, symbol: '€', name: 'Euro' },
  UGX: { rate: 3695.0, symbol: 'USh', name: 'Ugandan Shilling' },
};

export function getFiatMeta(fiat: string | undefined): { rate: number; symbol: string; name: string } {
  if (fiat && fiat in FIAT_REFERENCE_RATES) {
    return FIAT_REFERENCE_RATES[fiat as FiatCurrency];
  }
  return FIAT_REFERENCE_RATES.USD;
}

function clampDecimals(dec: number, fallback = 2): number {
  if (!Number.isFinite(dec)) return fallback;
  return Math.max(0, Math.min(8, Math.trunc(dec)));
}

export function formatMoney(
  valueUsdt: number,
  currency: DisplayCurrency = 'USDT',
  options?: { signed?: boolean; decimals?: number; hide?: boolean; compact?: boolean }
): string {
  if (options?.hide) return '••••••';

  const safeVal = Number.isFinite(valueUsdt) ? valueUsdt : 0;
  const converted = currency === 'KES' ? safeVal * KES_PER_USDT : safeVal;
  const abs = Math.abs(converted);
  const sign = options?.signed ? (converted > 0 ? '+' : converted < 0 ? '-' : '') : converted < 0 ? '-' : '';
  const decimals = clampDecimals(options?.decimals ?? (currency === 'KES' ? 0 : 2), currency === 'KES' ? 0 : 2);

  let formatted: string;
  if (options?.compact) {
    if (abs >= 1_000_000_000) formatted = `${(abs / 1_000_000_000).toFixed(2)}B`;
    else if (abs >= 1_000_000) formatted = `${(abs / 1_000_000).toFixed(2)}M`;
    else if (abs >= 1_000) formatted = `${(abs / 1_000).toFixed(1)}K`;
    else formatted = abs.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  } else {
    formatted = abs.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  if (currency === 'KES') return `${sign}KES ${formatted}`;
  if (currency === 'USD') return `${sign}$${formatted}`;
  return `${sign}$${formatted}`;
}

export function formatCurrencySuffix(currency: DisplayCurrency): string {
  return currency === 'USDT' ? 'USDT' : currency === 'KES' ? 'KES' : 'USD';
}

export function formatPrice(price: number, decimals = 2): string {
  const safeDec = clampDecimals(decimals, 2);
  if (!Number.isFinite(price)) return (0).toFixed(safeDec);
  return price.toLocaleString('en-US', {
    minimumFractionDigits: safeDec,
    maximumFractionDigits: safeDec,
  });
}

export function formatCompactNumber(val: number): string {
  if (!Number.isFinite(val)) return '0';
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return val.toFixed(0);
}

export function formatPct(pct: number, signed = true): string {
  if (!Number.isFinite(pct)) return '0.00%';
  const prefix = signed && pct > 0 ? '+' : '';
  return `${prefix}${pct.toFixed(2)}%`;
}

export function getLocalTimeZoneInfo(): { iana: string; shortName: string; offsetLabel: string } {
  try {
    const d = new Date();
    const iana = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
    const parts = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(d);
    const shortName = parts.find((p) => p.type === 'timeZoneName')?.value || iana;
    const offsetMin = -d.getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const absMin = Math.abs(offsetMin);
    const hh = Math.floor(absMin / 60);
    const mm = absMin % 60;
    const offsetLabel = mm === 0 ? `UTC${sign}${hh}` : `UTC${sign}${hh}:${String(mm).padStart(2, '0')}`;
    return { iana, shortName, offsetLabel };
  } catch {
    return { iana: 'Local', shortName: 'LOCAL', offsetLabel: 'UTC' };
  }
}

export function isSameLocalDay(ts: number, refTs = Date.now()): boolean {
  if (!Number.isFinite(ts) || !Number.isFinite(refTs)) return false;
  const a = new Date(ts);
  const b = new Date(refTs);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return false;
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function formatLocalDateKey(ts = Date.now()): string {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatTimeShort(ts: number): string {
  if (!Number.isFinite(ts)) return '--:--';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function formatTimeWithSeconds(ts: number): string {
  if (!Number.isFinite(ts)) return '--:--:--';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatCandleLabel(ts: number, timeframe: string = '15m'): string {
  if (!Number.isFinite(ts)) return '--:--';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '--:--';
  const tf = timeframe.toLowerCase();
  if (tf === '1d') {
    return d.toLocaleDateString(undefined, { month: 'short', day: '2-digit' });
  }
  if (tf === '4h') {
    return d.toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function formatDateTime(ts: number): string {
  if (!Number.isFinite(ts)) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function safeIsoDate(ts: number): string {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  // Format with local offset (e.g. 2026-12-05T14:44:10+03:00) so CSV exports reflect user's local time
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const oh = String(Math.floor(absMin / 60)).padStart(2, '0');
  const om = String(absMin % 60).padStart(2, '0');
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${oh}:${om}`;
}

export function formatFiat(amount: number, fiat: FiatCurrency): string {
  const meta = getFiatMeta(fiat);
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const dec = fiat === 'USD' || fiat === 'EUR' ? 2 : fiat === 'KES' ? 2 : 0;
  return `${meta.symbol} ${safeAmount.toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  })}`;
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number | undefined)[][]): void {
  try {
    const escapeCell = (cell: string | number | undefined): string => {
      const str = cell === undefined || cell === null ? '' : String(cell);
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };
    const csvContent = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    captureError({ error: err, source: 'action', module: 'csv-export', message: `CSV export failed for ${filename}` });
  }
}
