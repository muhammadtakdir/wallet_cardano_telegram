/**
 * Strip accidental surrounding quotes and whitespace/newlines from environment variables.
 */
export const sanitizeEnvValue = (val?: string): string => {
  return (val || "").trim().replace(/^(['"])([\s\S]*)\1$/, "$2").trim();
};

export const getDexHunterApiKey = (): string | undefined => {
  const cleaned = sanitizeEnvValue(process.env.DEXHUNTER_API_HEADER);
  return cleaned || undefined;
};

export const getDexHunterPartnerName = (): string | undefined => {
  const cleaned = sanitizeEnvValue(process.env.DEXHUNTER_PARTNER_NAME);
  return cleaned || undefined;
};

export const getDexHunterBaseUrl = (): string => {
  const raw = sanitizeEnvValue(process.env.DEXHUNTER_API_URL).replace(/\/+$/, "");
  return /^https?:\/\//i.test(raw) ? raw : "https://api-us.dexhunterv3.app";
};

export const DEXHUNTER_API_URL = getDexHunterBaseUrl();

export const isValidDexHunterPartnerKey = (key?: string): key is string => {
  return (
    !!key &&
    key.length > 10 &&
    !key.includes("YOUR_") &&
    !key.includes("PLACEHOLDER")
  );
};

export interface DexHunterFetchOptions {
  method?: "GET" | "POST";
  body?: string;
  includePartnerHeader?: boolean;
  timeoutMs?: number;
  retries?: number;
  next?: { revalidate?: number };
}

/**
 * Fetch from DexHunter upstream with sanitized env URL/key, timeout, and transient retry.
 */
export async function fetchDexHunterUpstream(
  subPath: string,
  init: DexHunterFetchOptions = {}
): Promise<Response> {
  const baseUrl = getDexHunterBaseUrl();
  const targetUrl = /^https?:\/\//i.test(subPath)
    ? subPath
    : `${baseUrl}/${subPath.replace(/^\/+/, "")}`;

  const method = init.method || "GET";
  const timeoutMs = init.timeoutMs ?? 15000;
  const maxRetries = init.retries ?? 1;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  const apiKey = getDexHunterApiKey();
  if (init.includePartnerHeader !== false && isValidDexHunterPartnerKey(apiKey)) {
    headers["X-Partner-Id"] = apiKey;
  }

  let lastResponse: Response | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const fetchInit: RequestInit & { next?: { revalidate?: number } } = {
        method,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      };

      if (method === "POST" && init.body !== undefined) {
        fetchInit.body = init.body;
      }
      if (init.next) {
        fetchInit.next = init.next;
      }

      const res = await fetch(targetUrl, fetchInit);
      lastResponse = res;

      if (res.status !== 502 && res.status !== 503 && res.status !== 504) {
        return res;
      }

      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 400));
      }
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }

  if (lastResponse) {
    return lastResponse;
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("DexHunter upstream request failed");
}

/**
 * Fetch token price in ADA
 * Endpoint: GET /swap/averagePrice/ADA/{token_id}
 */
export const getTokenPrice = async (tokenId: string): Promise<number> => {
  if (!tokenId || !/^[0-9a-fA-F]{56,128}$/.test(tokenId)) return 0;

  try {
    const res = await fetchDexHunterUpstream(`swap/averagePrice/ADA/${tokenId}`, {
      timeoutMs: 8000,
      retries: 1,
    });
    if (!res.ok) return 0;
    const data = await res.json();
    // Return price_ba (Price in ADA)
    return data.price_ba || 0;
  } catch {
    return 0;
  }
};
