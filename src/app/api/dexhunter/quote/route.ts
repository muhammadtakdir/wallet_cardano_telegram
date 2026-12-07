import { NextResponse } from 'next/server';
import {
  fetchDexHunterUpstream,
  getDexHunterApiKey,
  getDexHunterPartnerName,
  isValidDexHunterPartnerKey,
} from '../../../../lib/dexhunter-server';

function parseErrorPayload(errorText: string, status: number): Record<string, unknown> {
  if (!errorText) {
    return { error: `DexHunter API error: ${status}` };
  }
  try {
    return JSON.parse(errorText);
  } catch {
    return { error: errorText };
  }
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

    let res = await fetchDexHunterUpstream('swap/estimate', {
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
        console.warn('[DexHunter /swap/estimate] Partner credentials rejected; retrying without partner info');
        const fallbackBody: Record<string, unknown> = { ...rawBody };
        delete fallbackBody.partnerCode;
        delete fallbackBody.partnerName;

        res = await fetchDexHunterUpstream('swap/estimate', {
          method: 'POST',
          body: JSON.stringify(fallbackBody),
          includePartnerHeader: false,
        });

        if (!res.ok) {
          errorText = await res.text();
          return NextResponse.json(parseErrorPayload(errorText, res.status), { status: res.status });
        }
      } else {
        return NextResponse.json(parseErrorPayload(errorText, res.status), { status: res.status });
      }
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch (error) {
    console.error('[DexHunter /swap/estimate] Error:', error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
