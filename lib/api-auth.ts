import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

const JSON_HEADERS = { "Cache-Control": "private, no-store" };

/** Constant-time comparison of two API keys. Length differences do not throw. */
export function apiKeysMatch(provided: string, expected: string) {
  const left = createHash("sha256").update(provided).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

export function presentedApiKey(request: Request) {
  const authorization = request.headers.get("authorization");
  if (authorization) {
    const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization.trim());
    if (match?.[1]) return match[1];
  }
  const header = request.headers.get("x-api-key");
  if (header == null) return null;
  const trimmed = header.trim();
  return trimmed === "" ? null : trimmed;
}

/** Null when the request may proceed. 503 if API_KEY is unset, 401 if the key is missing or wrong. */
export function authorizeApiRequest(request: Request) {
  const expected = process.env.API_KEY;
  if (expected == null || expected === "") {
    return NextResponse.json({ error: "API key is not configured" }, { status: 503, headers: JSON_HEADERS });
  }
  const presented = presentedApiKey(request) ?? "";
  if (!apiKeysMatch(presented, expected)) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { ...JSON_HEADERS, "WWW-Authenticate": 'Bearer realm="rigging-certs"' } },
    );
  }
  return null;
}
