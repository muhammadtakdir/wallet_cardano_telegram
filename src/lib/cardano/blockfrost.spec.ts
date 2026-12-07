import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  getBlockfrostUrl,
  getBlockfrostApiKey,
  getBlockfrostHeaders,
  normalizeCardanoNetwork,
} from './types';
import {
  getServerBlockfrostCandidates,
  fetchBlockfrostServer,
  _resetServerBlockfrostCache,
} from './blockfrost-server';
import { GET as proxyGET, POST as proxyPOST } from '../../app/api/blockfrost/[network]/[...path]/route';

describe('Demeter / Blockfrost configuration & security', () => {
  const originalEnv = { ...process.env };
  const originalWindow = (globalThis as any).window;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete (globalThis as any).window;
    _resetServerBlockfrostCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    if (originalWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = originalWindow;
    }
    globalThis.fetch = originalFetch;
    _resetServerBlockfrostCache();
  });

  it('normalizes unknown networks safely to preview', () => {
    expect(normalizeCardanoNetwork('mainnet')).toBe('mainnet');
    expect(normalizeCardanoNetwork('preprod')).toBe('preprod');
    expect(normalizeCardanoNetwork('preview')).toBe('preview');
    expect(normalizeCardanoNetwork('testnet')).toBe('preview');
    expect(normalizeCardanoNetwork(undefined)).toBe('preview');
  });

  it('resolves Demeter URL, key, and dual headers on server', () => {
    process.env.BLOCKFROST_API_URL_MAINNET = 'https://cardano-mainnet.blockfrost-m1.demeter.run/';
    process.env.BLOCKFROST_DEMETER_KEY_MAINNET = 'dmtr_blockfrost1testkey';
    process.env.BLOCKFROST_KEY_MAINNET = 'mainnetLegacyKey123';

    expect(getBlockfrostUrl('mainnet')).toBe('https://cardano-mainnet.blockfrost-m1.demeter.run');
    expect(getBlockfrostApiKey('mainnet')).toBe('dmtr_blockfrost1testkey');
    expect(getBlockfrostHeaders('mainnet')).toEqual({
      'dmtr-api-key': 'dmtr_blockfrost1testkey',
      project_id: 'dmtr_blockfrost1testkey',
    });

    const candidates = getServerBlockfrostCandidates('mainnet');
    expect(candidates.map((c) => c.provider)).toEqual([
      'demeter',
      'demeter-dmtr-host',
      'blockfrost-legacy',
    ]);
    expect(candidates[0].baseUrl).toBe('https://cardano-mainnet.blockfrost-m1.demeter.run');
    expect(candidates[1].baseUrl).toBe('https://cardano-mainnet.blockfrost-m1.dmtr.host');
    expect(candidates[2].baseUrl).toBe('https://cardano-mainnet.blockfrost.io/api/v0');
  });

  it('supports backward-compatible NEXT_PUBLIC_BLOCKFROST_* fallback on server', () => {
    delete process.env.BLOCKFROST_API_URL_PREPROD;
    delete process.env.BLOCKFROST_DEMETER_KEY_PREPROD;
    process.env.NEXT_PUBLIC_BLOCKFROST_API_URL_PREPROD = 'https://cardano-preprod.blockfrost-m1.dmtr.host';
    process.env.NEXT_PUBLIC_BLOCKFROST_DEMETER_KEY_PREPROD = 'blockfrost1preprodkey';

    expect(getBlockfrostUrl('preprod')).toBe('https://cardano-preprod.blockfrost-m1.dmtr.host');
    expect(getBlockfrostApiKey('preprod')).toBe('blockfrost1preprodkey');
    expect(getBlockfrostHeaders('preprod')).toEqual({
      'dmtr-api-key': 'blockfrost1preprodkey',
      project_id: 'blockfrost1preprodkey',
    });
  });

  it('never exposes real secrets in browser mode and routes to server proxy', () => {
    process.env.BLOCKFROST_DEMETER_KEY_MAINNET = 'dmtr_secret_key_never_leak';
    process.env.BLOCKFROST_KEY_MAINNET = 'mainnet_secret_never_leak';
    (globalThis as any).window = {
      location: { origin: 'http://localhost:3000' },
    };

    expect(getBlockfrostUrl('mainnet')).toBe('http://localhost:3000/api/blockfrost/mainnet');
    expect(getBlockfrostApiKey('mainnet')).toBe('server-proxy');
    expect(getBlockfrostHeaders('mainnet')).toEqual({ project_id: 'server-proxy' });
  });

  it('fetchBlockfrostServer uses Demeter on 200 and JSON 404 without fallback, and falls back on 401/403/503/non-JSON 404', async () => {
    process.env.BLOCKFROST_API_URL_MAINNET = 'https://cardano-mainnet.blockfrost-m1.demeter.run';
    process.env.BLOCKFROST_DEMETER_KEY_MAINNET = 'dmtr_test';
    process.env.BLOCKFROST_KEY_MAINNET = 'mainnet_legacy';

    // 1. Demeter 200 OK -> no fallback
    const fetchMock200 = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ epoch: 500 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    globalThis.fetch = fetchMock200 as any;
    const res200 = await fetchBlockfrostServer('mainnet', 'epochs/latest');
    expect(res200.status).toBe(200);
    expect(fetchMock200).toHaveBeenCalledTimes(1);
    expect(fetchMock200.mock.calls[0][0]).toBe('https://cardano-mainnet.blockfrost-m1.demeter.run/epochs/latest');

    // 2. Demeter JSON 404 (valid Blockfrost not-found) -> must NOT fallback
    const fetchMockJson404 = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ status_code: 404, error: 'Not Found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      })
    );
    globalThis.fetch = fetchMockJson404 as any;
    const res404 = await fetchBlockfrostServer('mainnet', 'accounts/stake1missing');
    expect(res404.status).toBe(404);
    expect(fetchMockJson404).toHaveBeenCalledTimes(1);

    // 3. Demeter JSON 401 -> skips .dmtr.host duplicate and falls back directly to legacy blockfrost.io
    const fetchMock401 = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ epoch: 501 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    globalThis.fetch = fetchMock401 as any;
    const resFallback = await fetchBlockfrostServer('mainnet', 'epochs/latest');
    expect(resFallback.status).toBe(200);
    expect(fetchMock401).toHaveBeenCalledTimes(2);
    expect(fetchMock401.mock.calls[1][0]).toBe('https://cardano-mainnet.blockfrost.io/api/v0/epochs/latest');

    // 4. Demeter non-JSON 404 -> tries .dmtr.host then succeeds
    const fetchMockHtml404 = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('<html>Not Found</html>', {
          status: 404,
          headers: { 'content-type': 'text/html' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    globalThis.fetch = fetchMockHtml404 as any;
    const resDmtrHost = await fetchBlockfrostServer('mainnet', 'blocks/latest');
    expect(resDmtrHost.status).toBe(200);
    expect(fetchMockHtml404).toHaveBeenCalledTimes(2);
    expect(fetchMockHtml404.mock.calls[1][0]).toBe('https://cardano-mainnet.blockfrost-m1.dmtr.host/blocks/latest');
  });

  it('proxy route validates network, path traversal, prefix whitelist, HTTP method, cross-site, and forwards binary CBOR', async () => {
    process.env.BLOCKFROST_API_URL_MAINNET = 'https://cardano-mainnet.blockfrost-m1.dmtr.host';
    process.env.BLOCKFROST_DEMETER_KEY_MAINNET = 'dmtr_proxy_test';

    // Invalid network -> 400
    const badNet = await proxyGET(
      new Request('http://localhost:3000/api/blockfrost/devnet/blocks/latest') as any,
      { params: Promise.resolve({ network: 'devnet', path: ['blocks', 'latest'] }) }
    );
    expect(badNet.status).toBe(400);

    // Path traversal -> 400
    const badPath = await proxyGET(
      new Request('http://localhost:3000/api/blockfrost/mainnet/blocks/..') as any,
      { params: Promise.resolve({ network: 'mainnet', path: ['blocks', '..'] }) }
    );
    expect(badPath.status).toBe(400);

    // Disallowed prefix -> 403
    const badPrefix = await proxyGET(
      new Request('http://localhost:3000/api/blockfrost/mainnet/ipfs/add') as any,
      { params: Promise.resolve({ network: 'mainnet', path: ['ipfs', 'add'] }) }
    );
    expect(badPrefix.status).toBe(403);

    // Cross-site request -> 403
    const crossSite = await proxyGET(
      new Request('http://localhost:3000/api/blockfrost/mainnet/blocks/latest', {
        headers: { 'sec-fetch-site': 'cross-site' },
      }) as any,
      { params: Promise.resolve({ network: 'mainnet', path: ['blocks', 'latest'] }) }
    );
    expect(crossSite.status).toBe(403);

    // POST to non-submit endpoint -> 405
    const badPost = await proxyPOST(
      new Request('http://localhost:3000/api/blockfrost/mainnet/blocks/latest', {
        method: 'POST',
        body: 'test',
      }) as any,
      { params: Promise.resolve({ network: 'mainnet', path: ['blocks', 'latest'] }) }
    );
    expect(badPost.status).toBe(405);

    // Valid GET -> 200
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ height: 12345 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    globalThis.fetch = fetchMock as any;

    const validGet = await proxyGET(
      new Request('http://localhost:3000/api/blockfrost/mainnet/addresses/addr1test/utxos?page=1') as any,
      { params: Promise.resolve({ network: 'mainnet', path: ['addresses', 'addr1test', 'utxos'] }) }
    );
    expect(validGet.status).toBe(200);
    expect(await validGet.json()).toEqual({ height: 12345 });
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://cardano-mainnet.blockfrost-m1.dmtr.host/addresses/addr1test/utxos?page=1'
    );

    // Valid binary CBOR POST tx/submit -> forwards Uint8Array/ArrayBuffer intact
    const cborBytes = new Uint8Array([0x84, 0xa4, 0x00, 0x81]);
    const fetchSubmitMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify('txhash_abc'), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    globalThis.fetch = fetchSubmitMock as any;

    const validPost = await proxyPOST(
      new Request('http://localhost:3000/api/blockfrost/mainnet/tx/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/cbor' },
        body: cborBytes,
      }) as any,
      { params: Promise.resolve({ network: 'mainnet', path: ['tx', 'submit'] }) }
    );
    expect(validPost.status).toBe(200);
    expect(await validPost.json()).toBe('txhash_abc');
    const forwardedBody = fetchSubmitMock.mock.calls[0][1].body as ArrayBuffer;
    expect(new Uint8Array(forwardedBody)).toEqual(cborBytes);
  });
});
