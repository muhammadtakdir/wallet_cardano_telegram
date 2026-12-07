import { NextResponse } from 'next/server';
import { fetchDexHunterUpstream, getTokenPrice } from '@/lib/dexhunter-server';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const token = searchParams.get('token');
  const type = searchParams.get('type');

  // Get ADA value in USD
  if (type === 'ada') {
    try {
      const res = await fetchDexHunterUpstream('swap/adaValue', { timeoutMs: 8000, retries: 1 });
      if (!res.ok) return NextResponse.json(0);
      const data = await res.json();
      return NextResponse.json(data);
    } catch {
      return NextResponse.json(0);
    }
  }

  // Specific token price
  if (token) {
    if (!/^[0-9a-fA-F]{56,128}$/.test(token)) {
      return NextResponse.json({ error: 'Invalid token parameter' }, { status: 400 });
    }
    const price = await getTokenPrice(token);
    return NextResponse.json({ unit: token, price });
  }

  try {
    // /price endpoint returns token prices (General list)
    const res = await fetchDexHunterUpstream('price', { timeoutMs: 10000, retries: 1 });

    if (!res.ok) {
      return NextResponse.json([], { status: res.status });
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch (error) {
    console.error('[DexHunter /price] Error:', error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
