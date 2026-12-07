import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  sanitizeEnvValue,
  getDexHunterBaseUrl,
  getDexHunterApiKey,
  getDexHunterPartnerName,
  fetchDexHunterUpstream,
} from './dexhunter-server';
import { POST as quotePOST } from '../app/api/dexhunter/quote/route';

describe('DexHunter server helper & quote resilience', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
  });

  it('strips surrounding quotes, whitespace, and trailing slashes from env vars', () => {
    expect(sanitizeEnvValue('  "https://api-us.dexhunterv3.app/"  ')).toBe('https://api-us.dexhunterv3.app/');
    expect(sanitizeEnvValue("  'secret_key_123'\n")).toBe('secret_key_123');

    process.env.DEXHUNTER_API_URL = ' "https://api-us.dexhunterv3.app/" \n';
    process.env.DEXHUNTER_API_HEADER = ' "walleteduchainmag1234567890" ';
    process.env.DEXHUNTER_PARTNER_NAME = " 'WalletEduchainmag' ";

    expect(getDexHunterBaseUrl()).toBe('https://api-us.dexhunterv3.app');
    expect(getDexHunterApiKey()).toBe('walleteduchainmag1234567890');
    expect(getDexHunterPartnerName()).toBe('WalletEduchainmag');

    process.env.DEXHUNTER_API_URL = 'not-a-valid-url';
    expect(getDexHunterBaseUrl()).toBe('https://api-us.dexhunterv3.app');
  });

  it('retries on transient 503 or network error and succeeds', async () => {
    process.env.DEXHUNTER_API_URL = 'https://api-us.dexhunterv3.app';
    process.env.DEXHUNTER_API_HEADER = 'walleteduchainmag1234567890';

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ splits: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    globalThis.fetch = fetchMock as any;

    const res503Recovery = await fetchDexHunterUpstream('swap/estimate', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(res503Recovery.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const fetchNetMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('network reset'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    globalThis.fetch = fetchNetMock as any;

    const resNetRecovery = await fetchDexHunterUpstream('price');
    expect(resNetRecovery.status).toBe(200);
    expect(fetchNetMock).toHaveBeenCalledTimes(2);
  });

  it('/api/dexhunter/quote sanitizes quoted env vars and falls back if DexHunter rejects partner credentials', async () => {
    process.env.DEXHUNTER_API_URL = '"https://api-us.dexhunterv3.app/"';
    process.env.DEXHUNTER_API_HEADER = '"walleteduchainmag_invalid_key"';
    process.env.DEXHUNTER_PARTNER_NAME = '"WalletEduchainmag"';

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Invalid partner', { status: 400 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ total_output: 123, splits: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    globalThis.fetch = fetchMock as any;

    const req = new Request('http://localhost:3000/api/dexhunter/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token_in: '',
        token_out: '29d222ce763455e3d7a09a665ce554f00ac89d2e99a1a83d267170c64d494e',
        amount_in: 10,
        slippage: 2,
      }),
    });

    const res = await quotePOST(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ total_output: 123, splits: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // First call sent sanitized partner info; second call stripped partner info after "Invalid partner"
    expect(fetchMock.mock.calls[0][0]).toBe('https://api-us.dexhunterv3.app/swap/estimate');
    expect(fetchMock.mock.calls[0][1].headers['X-Partner-Id']).toBe('walleteduchainmag_invalid_key');
    const firstBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(firstBody.partnerCode).toBe('walleteduchainmag_invalid_key');
    expect(firstBody.partnerName).toBe('WalletEduchainmag');

    expect(fetchMock.mock.calls[1][1].headers['X-Partner-Id']).toBeUndefined();
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(secondBody.partnerCode).toBeUndefined();
    expect(secondBody.partnerName).toBeUndefined();
  });
});
