import { normalizeCardanoNetwork, type CardanoNetwork } from "./types";

export interface UpstreamCandidate {
  provider: "demeter" | "demeter-dmtr-host" | "blockfrost-legacy";
  baseUrl: string;
  apiKey: string;
  headers: Record<string, string>;
}

let warnedPublicEnv = false;

const resolvedLucidCache = new Map<
  CardanoNetwork,
  { url: string; apiKey: string; expiresAt: number }
>();

const LUCID_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Reset internal caches (used in unit tests).
 */
export function _resetServerBlockfrostCache(): void {
  resolvedLucidCache.clear();
  warnedPublicEnv = false;
}

/**
 * Reject cross-site requests to protect server-side proxies and signing routes.
 */
export function isSameOriginRequest(req: Request): boolean {
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") {
    return false;
  }

  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const requestHost = (
        req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
        req.headers.get("host") ||
        new URL(req.url).host
      ).toLowerCase();

      if (originHost && requestHost && originHost !== requestHost) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

function warnIfLegacyPublicKeysPresent(): void {
  if (warnedPublicEnv) return;
  const publicKeys = Object.keys(process.env).filter(
    (k) => k.startsWith("NEXT_PUBLIC_BLOCKFROST_") && k.includes("KEY") && process.env[k]
  );
  if (publicKeys.length > 0) {
    warnedPublicEnv = true;
    console.warn(
      `[Blockfrost Security] Public env vars (${publicKeys.join(", ")}) detected. Move these to server-only BLOCKFROST_* vars.`
    );
  }
}

/**
 * Build ordered upstream candidates for a Cardano network:
 * 1. Demeter primary (configured URL or blockfrost-m1.dmtr.host)
 * 2. Demeter .dmtr.host alternate (only if primary uses .demeter.run and fails at transport/gateway level)
 * 3. Legacy blockfrost.io fallback (if legacy key configured, until Blockfrost shutdown)
 */
export function getServerBlockfrostCandidates(network?: CardanoNetwork): UpstreamCandidate[] {
  warnIfLegacyPublicKeysPresent();

  const resolvedNetwork = normalizeCardanoNetwork(network);
  const net = resolvedNetwork.toUpperCase();

  const cleanEnv = (val?: string): string =>
    (val || "").trim().replace(/^(['"])([\s\S]*)\1$/, "$2").trim();

  const configuredUrl = cleanEnv(
    process.env[`BLOCKFROST_API_URL_${net}`] ||
    process.env[`NEXT_PUBLIC_BLOCKFROST_API_URL_${net}`]
  ).replace(/\/+$/, "");

  const demeterKey = cleanEnv(
    process.env[`BLOCKFROST_DEMETER_KEY_${net}`] ||
    process.env[`DEMETER_API_KEY_${net}`] ||
    process.env[`NEXT_PUBLIC_BLOCKFROST_DEMETER_KEY_${net}`]
  );

  const legacyKey = cleanEnv(
    process.env[`BLOCKFROST_KEY_${net}`] ||
    process.env[`NEXT_PUBLIC_BLOCKFROST_KEY_${net}`] ||
    process.env.BLOCKFROST_PROJECT_ID ||
    process.env.BLOCKFROST_API_KEY ||
    process.env.NEXT_PUBLIC_BLOCKFROST_API_KEY
  );

  const candidates: UpstreamCandidate[] = [];

  if (demeterKey || (configuredUrl && (configuredUrl.includes("demeter.run") || configuredUrl.includes("dmtr.host")))) {
    const primaryUrl = configuredUrl || `https://cardano-${resolvedNetwork}.blockfrost-m1.demeter.run`;
    const effectiveKey = demeterKey || legacyKey;

    if (effectiveKey) {
      candidates.push({
        provider: "demeter",
        baseUrl: primaryUrl,
        apiKey: effectiveKey,
        headers: {
          "dmtr-api-key": effectiveKey,
          project_id: effectiveKey,
        },
      });

      if (primaryUrl.includes(".blockfrost-m1.demeter.run")) {
        candidates.push({
          provider: "demeter-dmtr-host",
          baseUrl: primaryUrl.replace(".blockfrost-m1.demeter.run", ".blockfrost-m1.dmtr.host"),
          apiKey: effectiveKey,
          headers: {
            "dmtr-api-key": effectiveKey,
            project_id: effectiveKey,
          },
        });
      }
    }
  } else if (configuredUrl && legacyKey) {
    candidates.push({
      provider: "blockfrost-legacy",
      baseUrl: configuredUrl,
      apiKey: legacyKey,
      headers: { project_id: legacyKey },
    });
  }

  if (legacyKey) {
    const legacyBaseUrl = `https://cardano-${resolvedNetwork}.blockfrost.io/api/v0`;
    if (!candidates.some((c) => c.baseUrl === legacyBaseUrl)) {
      candidates.push({
        provider: "blockfrost-legacy",
        baseUrl: legacyBaseUrl,
        apiKey: legacyKey,
        headers: { project_id: legacyKey },
      });
    }
  }

  return candidates;
}

function buildTargetUrl(baseUrl: string, subPath: string, search?: string): string {
  let cleanPath = subPath.replace(/^\/+/, "");
  const cleanBase = baseUrl.replace(/\/+$/, "");

  if (cleanBase.endsWith("/api/v0") && cleanPath.startsWith("api/v0/")) {
    cleanPath = cleanPath.slice("api/v0/".length);
  }

  const query = search ? (search.startsWith("?") ? search : `?${search}`) : "";
  return `${cleanBase}/${cleanPath}${query}`;
}

function isJsonResponse(res: Response): boolean {
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  return ct.includes("application/json");
}

function shouldFallback(res: Response): boolean {
  if (res.status === 401 || res.status === 403 || res.status >= 502) {
    return true;
  }
  // Non-JSON 404 typically comes from an ingress/gateway mismatch rather than Blockfrost API itself
  if (res.status === 404 && !isJsonResponse(res)) {
    return true;
  }
  return false;
}

/**
 * Fetch from Demeter/Blockfrost upstream on the server with resilient fallback.
 */
export async function fetchBlockfrostServer(
  network: CardanoNetwork,
  subPath: string,
  init: {
    method?: "GET" | "POST";
    search?: string;
    body?: ArrayBuffer | Uint8Array | string | null;
    contentType?: string;
  } = {}
): Promise<Response> {
  const resolvedNetwork = normalizeCardanoNetwork(network);
  const candidates = getServerBlockfrostCandidates(resolvedNetwork);

  if (candidates.length === 0) {
    throw new Error(`Missing Blockfrost/Demeter API key for network: ${resolvedNetwork}`);
  }

  const method = init.method || "GET";
  let lastResponse: Response | null = null;
  let lastError: unknown = null;
  let skipDmtrHostDuplicate = false;

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (skipDmtrHostDuplicate && candidate.provider === "demeter-dmtr-host") {
      continue;
    }

    const targetUrl = buildTargetUrl(candidate.baseUrl, subPath, init.search);
    const headers: Record<string, string> = {
      ...candidate.headers,
    };
    if (init.contentType) {
      headers["Content-Type"] = init.contentType;
    }

    try {
      const fetchInit: RequestInit = {
        method,
        headers,
        signal: AbortSignal.timeout(20000),
      };

      if (method === "POST" && init.body !== undefined && init.body !== null) {
        fetchInit.body = init.body as BodyInit;
      }

      const res = await fetch(targetUrl, fetchInit);
      lastResponse = res;

      if (!shouldFallback(res)) {
        return res;
      }

      const hasNext = i < candidates.length - 1;
      if (candidate.provider === "demeter" && (res.status === 401 || res.status === 403)) {
        console.warn(
          `[Blockfrost] Demeter returned ${res.status} for ${resolvedNetwork} — verify BLOCKFROST_DEMETER_KEY_${resolvedNetwork.toUpperCase()} is valid in Demeter Console.`
        );
        if (isJsonResponse(res)) {
          // Same key on .dmtr.host would also fail auth; jump to legacy fallback if present
          skipDmtrHostDuplicate = true;
        }
      } else if (hasNext) {
        console.warn(
          `[Blockfrost] Upstream ${candidate.provider} returned ${res.status} for ${resolvedNetwork}, trying fallback.`
        );
      }
    } catch (err) {
      lastError = err;
      const hasNext = i < candidates.length - 1;
      if (hasNext) {
        console.warn(
          `[Blockfrost] Upstream ${candidate.provider} failed for ${resolvedNetwork}, trying fallback:`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  }

  if (lastResponse) {
    return lastResponse;
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`All Blockfrost/Demeter upstreams failed for ${resolvedNetwork}`);
}

/**
 * Resolve a working `{ url, apiKey }` pair for Lucid Evolution's `new Blockfrost(url, apiKey)` on the server.
 * Probes `/blocks/latest` with `project_id` and caches the working candidate for 5 minutes.
 */
export async function resolveWorkingLucidBlockfrost(
  network: CardanoNetwork
): Promise<{ url: string; apiKey: string }> {
  const resolvedNetwork = normalizeCardanoNetwork(network);
  const cached = resolvedLucidCache.get(resolvedNetwork);
  if (cached && Date.now() < cached.expiresAt) {
    return { url: cached.url, apiKey: cached.apiKey };
  }

  const candidates = getServerBlockfrostCandidates(resolvedNetwork);
  if (candidates.length === 0) {
    throw new Error(`Missing Blockfrost/Demeter API key for network: ${resolvedNetwork}`);
  }

  let skipDmtrHostDuplicate = false;

  for (const candidate of candidates) {
    if (skipDmtrHostDuplicate && candidate.provider === "demeter-dmtr-host") {
      continue;
    }

    const probeUrl = buildTargetUrl(candidate.baseUrl, "blocks/latest");
    try {
      const res = await fetch(probeUrl, {
        method: "GET",
        headers: { project_id: candidate.apiKey },
        signal: AbortSignal.timeout(8000),
      });

      if (res.ok) {
        resolvedLucidCache.set(resolvedNetwork, {
          url: candidate.baseUrl,
          apiKey: candidate.apiKey,
          expiresAt: Date.now() + LUCID_CACHE_TTL_MS,
        });
        return { url: candidate.baseUrl, apiKey: candidate.apiKey };
      }

      if (candidate.provider === "demeter" && (res.status === 401 || res.status === 403)) {
        console.warn(
          `[Blockfrost] Demeter probe returned ${res.status} for ${resolvedNetwork} — verify BLOCKFROST_DEMETER_KEY_${resolvedNetwork.toUpperCase()} is valid in Demeter Console.`
        );
        if (isJsonResponse(res)) {
          skipDmtrHostDuplicate = true;
        }
      }
    } catch {
      // Probe failed (offline or transport error); continue to next candidate
    }
  }

  // Fallback to primary candidate if all probes failed (e.g., offline/mocked tests)
  return {
    url: candidates[0].baseUrl,
    apiKey: candidates[0].apiKey,
  };
}
