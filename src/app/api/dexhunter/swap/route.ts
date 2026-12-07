import { NextResponse } from 'next/server';
import {
  fetchDexHunterUpstream,
  getDexHunterApiKey,
  getDexHunterPartnerName,
  isValidDexHunterPartnerKey,
} from '../../../../lib/dexhunter-server';

function formatBuildError(errorText: string, status: number): string {
  let userMessage = errorText || `DexHunter API error (${status})`;
  try {
    const parsed = JSON.parse(errorText);
    if (parsed?.error || parsed?.message) {
      userMessage = parsed.error || parsed.message;
    }
  } catch {
    // Plain-text error from DexHunter
  }

  if (String(userMessage).toLowerCase().includes('not enough funds') || String(userMessage).toLowerCase().includes('insufficient funds')) {
    userMessage =
      'Insufficient funds. DexHunter requires extra ADA for: (1) transaction fees (~0.2 ADA), (2) minimum UTxO deposit (~2 ADA for output with tokens), and (3) possible protocol deposits. Try swapping a smaller amount or ensure you have at least 5 ADA more than the swap amount.';
  }

  return String(userMessage);
}

export async function POST(request: Request) {
  try {
    const rawBody = await request.json();
    const apiKey = getDexHunterApiKey();
    const partnerName = getDexHunterPartnerName();

    const isValidPartnerKey = isValidDexHunterPartnerKey(apiKey);
    const bodyWithPartner: Record<string, unknown> = { ...rawBody };

    if (isValidPartnerKey) {
      bodyWithPartner.partnerCode = apiKey;
      if (partnerName) {
        bodyWithPartner.partnerName = partnerName;
      }
    }

    console.log(
      '[DexHunter /swap/build] Request:',
      JSON.stringify(
        {
          ...bodyWithPartner,
          partnerCode: bodyWithPartner.partnerCode ? '***' : undefined,
        },
        null,
        2
      )
    );

    let res = await fetchDexHunterUpstream('swap/build', {
      method: 'POST',
      body: JSON.stringify(bodyWithPartner),
      includePartnerHeader: isValidPartnerKey,
    });

    if (!res.ok) {
      let errorText = await res.text();

      if (
        isValidPartnerKey &&
        (res.status === 400 || res.status === 401 || res.status === 403) &&
        errorText.toLowerCase().includes('invalid partner')
      ) {
        console.warn('[DexHunter /swap/build] Partner credentials rejected; retrying without partner info');
        const fallbackBody: Record<string, unknown> = { ...rawBody };
        delete fallbackBody.partnerCode;
        delete fallbackBody.partnerName;

        res = await fetchDexHunterUpstream('swap/build', {
          method: 'POST',
          body: JSON.stringify(fallbackBody),
          includePartnerHeader: false,
        });

        if (!res.ok) {
          errorText = await res.text();
          console.error('[DexHunter /swap/build] Error:', res.status, errorText);
          return NextResponse.json({ error: formatBuildError(errorText, res.status) }, { status: res.status });
        }
      } else {
        console.error('[DexHunter /swap/build] Error:', res.status, errorText);
        return NextResponse.json({ error: formatBuildError(errorText, res.status) }, { status: res.status });
      }
    }

    const data = await res.json();
    console.log('[DexHunter /swap/build] Response OK');
    return NextResponse.json(data);
  } catch (error) {
    console.error('[DexHunter /swap/build] Server error:', error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
