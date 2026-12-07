import { NextRequest, NextResponse } from "next/server";
import type { CardanoNetwork } from "../../../../../lib/cardano/types";
import {
  fetchBlockfrostServer,
  getServerBlockfrostCandidates,
  isSameOriginRequest,
} from "../../../../../lib/cardano/blockfrost-server";

const ALLOWED_NETWORKS = new Set<CardanoNetwork>(["mainnet", "preprod", "preview"]);
const ALLOWED_PREFIXES = new Set([
  "accounts",
  "addresses",
  "assets",
  "blocks",
  "epochs",
  "governance",
  "ledger",
  "metadata",
  "network",
  "pools",
  "scripts",
  "tx",
  "txs",
  "utils",
]);

const RATE_WINDOW_MS = 60_000;
const GET_RATE_LIMIT = 180;
const POST_RATE_LIMIT = 15;
const MAX_POST_BODY_BYTES = 256 * 1024;

const rateLimitMap = new Map<string, { count: number; resetTime: number }>();

function getClientIp(req: Request): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

function checkRateLimit(key: string, limit: number): boolean {
  const now = Date.now();

  if (rateLimitMap.size > 500) {
    for (const [k, v] of rateLimitMap.entries()) {
      if (now > v.resetTime) {
        rateLimitMap.delete(k);
      }
    }
  }

  const record = rateLimitMap.get(key);
  if (!record || now > record.resetTime) {
    rateLimitMap.set(key, { count: 1, resetTime: now + RATE_WINDOW_MS });
    return true;
  }

  if (record.count >= limit) {
    return false;
  }

  record.count += 1;
  return true;
}

function validateNetworkAndPath(
  network: string,
  segments: string[] | undefined
): { valid: true; network: CardanoNetwork; subPath: string } | { valid: false; status: number; message: string } {
  if (!ALLOWED_NETWORKS.has(network as CardanoNetwork)) {
    return { valid: false, status: 400, message: "Invalid Cardano network" };
  }

  if (!Array.isArray(segments) || segments.length === 0) {
    return { valid: false, status: 400, message: "Missing Blockfrost endpoint path" };
  }

  for (const seg of segments) {
    if (
      !seg ||
      seg.includes("..") ||
      seg.includes("\\") ||
      seg.includes(":") ||
      seg.includes("@") ||
      /[\s\x00-\x1f\x7f]/.test(seg)
    ) {
      return { valid: false, status: 400, message: "Invalid path segment" };
    }
  }

  if (!ALLOWED_PREFIXES.has(segments[0])) {
    return { valid: false, status: 403, message: "Endpoint prefix not permitted" };
  }

  return {
    valid: true,
    network: network as CardanoNetwork,
    subPath: segments.join("/"),
  };
}

async function handleProxy(
  req: NextRequest | Request,
  context: { params: Promise<{ network: string; path: string[] }> },
  method: "GET" | "POST"
): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json(
      { status_code: 403, error: "Forbidden", message: "Cross-origin access denied" },
      { status: 403 }
    );
  }

  const ip = getClientIp(req);
  const limit = method === "POST" ? POST_RATE_LIMIT : GET_RATE_LIMIT;
  if (!checkRateLimit(`${method}:${ip}`, limit)) {
    return NextResponse.json(
      { status_code: 429, error: "Too Many Requests", message: "Rate limit exceeded" },
      { status: 429 }
    );
  }

  const { network, path } = await context.params;
  const validation = validateNetworkAndPath(network, path);
  if (!validation.valid) {
    return NextResponse.json(
      {
        status_code: validation.status,
        error: validation.status === 403 ? "Forbidden" : "Bad Request",
        message: validation.message,
      },
      { status: validation.status }
    );
  }

  if (method === "POST") {
    if (validation.subPath !== "tx/submit" && validation.subPath !== "utils/txs/evaluate") {
      return NextResponse.json(
        { status_code: 405, error: "Method Not Allowed", message: "POST is only allowed on tx/submit and utils/txs/evaluate" },
        { status: 405 }
      );
    }
  }

  const candidates = getServerBlockfrostCandidates(validation.network);
  if (candidates.length === 0) {
    return NextResponse.json(
      {
        status_code: 503,
        error: "Service Unavailable",
        message: "Blockfrost/Demeter API key not configured on server",
      },
      { status: 503 }
    );
  }

  try {
    let body: ArrayBuffer | null = null;
    let contentType: string | undefined;

    if (method === "POST") {
      body = await req.arrayBuffer();
      if (body.byteLength > MAX_POST_BODY_BYTES) {
        return NextResponse.json(
          { status_code: 413, error: "Payload Too Large", message: "Transaction payload exceeds 256KB limit" },
          { status: 413 }
        );
      }
      contentType = req.headers.get("content-type") || "application/cbor";
    }

    const search =
      "nextUrl" in req && req.nextUrl ? req.nextUrl.search : new URL(req.url).search;

    const upstreamRes = await fetchBlockfrostServer(validation.network, validation.subPath, {
      method,
      search,
      body,
      contentType,
    });

    const resBuffer = await upstreamRes.arrayBuffer();
    const resContentType = upstreamRes.headers.get("content-type") || "application/json";

    return new NextResponse(resBuffer, {
      status: upstreamRes.status,
      headers: {
        "Content-Type": resContentType,
      },
    });
  } catch (error) {
    console.error("[api/blockfrost] Upstream error:", error instanceof Error ? error.message : String(error));
    return NextResponse.json(
      { status_code: 502, error: "Bad Gateway", message: "Failed to reach Cardano API upstream" },
      { status: 502 }
    );
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ network: string; path: string[] }> }
): Promise<NextResponse> {
  return handleProxy(req, context, "GET");
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ network: string; path: string[] }> }
): Promise<NextResponse> {
  return handleProxy(req, context, "POST");
}
