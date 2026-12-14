// ============================================================================
// P2P ENGINE
// Preserves all existing KES/M-Pesa Binance P2P data formats & response schemas
// intact until the dedicated P2P blueprint upgrade is introduced.
// ============================================================================

import { scanLiveBinanceP2P, type LiveP2PScanResponse } from './p2pIntelligenceLayer.ts';

export interface P2PEngineTelemetry {
  engineId: 'p2p_engine';
  name: string;
  status: 'FORMAT_LOCKED_LIVE' | 'STANDBY';
  formatsPreserved: true;
  executionMode: 'ASSIST_ONLY';
  fiatSettlementRequiresHuman: true;
  cryptoReleaseRequiresHuman: true;
  lastScanAt: number | null;
  bestSpreadPct: number | null;
  verifiedMerchantCount: number;
  usdKesReference: number | null;
}

let lastSnapshot: LiveP2PScanResponse | null = null;
let lastScanAt: number | null = null;

export async function runP2PEngineScan(options: {
  fiatRaw?: string;
  assetRaw?: string;
  rowsRaw?: number;
  merchantOnly?: boolean;
  transAmountRaw?: number;
  sampleCapitalRaw?: number;
  fresh?: boolean;
}): Promise<
  | { ok: true; data: LiveP2PScanResponse }
  | { ok: false; status: number; error: string }
> {
  const res = await scanLiveBinanceP2P(options);
  if (res.ok) {
    lastSnapshot = res.data;
    lastScanAt = res.data.fetchedAt;
  }
  return res;
}

export function getP2PEngineTelemetry(): P2PEngineTelemetry {
  return {
    engineId: 'p2p_engine',
    name: 'P2P Engine (Format Preserved)',
    status: lastSnapshot ? 'FORMAT_LOCKED_LIVE' : 'STANDBY',
    formatsPreserved: true,
    executionMode: 'ASSIST_ONLY',
    fiatSettlementRequiresHuman: true,
    cryptoReleaseRequiresHuman: true,
    lastScanAt,
    bestSpreadPct: lastSnapshot ? lastSnapshot.summary.grossSpreadPct : null,
    verifiedMerchantCount: lastSnapshot ? lastSnapshot.summary.verifiedMerchantCount : 0,
    usdKesReference: lastSnapshot && lastSnapshot.fiat === 'KES' ? lastSnapshot.fxRate : null,
  };
}
