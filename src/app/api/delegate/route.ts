import { NextRequest, NextResponse } from 'next/server';
import { delegateToPool } from '@/lib/cardano/wallet';
import { isSameOriginRequest } from '@/lib/cardano/blockfrost-server';
import type { CardanoNetwork } from '@/lib/cardano/types';

// For non-sensitive diagnostic logging
import { validateMnemonic, getMnemonicWordCount } from '@/lib/cardano/mnemonic';

const requestCounts = new Map<string, { count: number; resetTime: number }>();
const RATE_LIMIT = 10; // requests per minute
const RATE_WINDOW = 60_000;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  if (requestCounts.size > 500) {
    for (const [k, v] of requestCounts.entries()) {
      if (now > v.resetTime) requestCounts.delete(k);
    }
  }
  const record = requestCounts.get(ip);
  if (!record || now > record.resetTime) {
    requestCounts.set(ip, { count: 1, resetTime: now + RATE_WINDOW });
    return true;
  }
  if (record.count >= RATE_LIMIT) return false;
  record.count++;
  return true;
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ success: false, error: 'Cross-origin access denied' }, { status: 403 });
  }

  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';

  if (!checkRateLimit(ip)) {
    return NextResponse.json({ success: false, error: 'Too many requests. Please wait a moment.' }, { status: 429 });
  }

  try {
    const { mnemonic, poolId, network } = await req.json();
    if (!mnemonic || typeof mnemonic !== 'string' || !poolId || typeof poolId !== 'string' || !network || typeof network !== 'string') {
      return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
    }

    if (!['mainnet', 'preprod', 'preview'].includes(network)) {
      return NextResponse.json({ success: false, error: 'Invalid network' }, { status: 400 });
    }

    if (!/^(pool1[a-z0-9]{45,65}|[0-9a-f]{56})$/i.test(poolId.trim())) {
      return NextResponse.json({ success: false, error: 'Invalid poolId format' }, { status: 400 });
    }

    // Diagnostic: log non-sensitive mnemonic metadata
    let valid = false;
    try {
      const wordCount = getMnemonicWordCount(String(mnemonic));
      valid = validateMnemonic(String(mnemonic));
      // eslint-disable-next-line no-console
      console.info('[api/delegate] incoming', { poolId, network, hasMnemonic: !!mnemonic, wordCount, valid });
    } catch {
      valid = false;
    }

    if (!valid) {
      return NextResponse.json({ success: false, error: 'Invalid mnemonic format' }, { status: 400 });
    }

    // Create wallet instance from mnemonic (server-only)
    const { createWalletFromMnemonic } = await import('@/lib/cardano/wallet');
    const walletInstance = await createWalletFromMnemonic(mnemonic, network as CardanoNetwork);
    const result = await delegateToPool(walletInstance.wallet, poolId.trim(), network as CardanoNetwork);
    return NextResponse.json(result);
  } catch (error) {
    console.error('[api/delegate] Error:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ success: false, error: 'Delegation request failed' }, { status: 500 });
  }
}
