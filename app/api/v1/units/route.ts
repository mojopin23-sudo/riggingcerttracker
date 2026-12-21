import type { NextRequest } from "next/server";
import { listUnitsPayload } from "@/lib/api-catalog";
import { apiError, apiJson, publicOrigin, readOnly } from "@/lib/api-http";
import { parseUnitListQuery } from "@/lib/api-query";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: NextRequest) {
  return readOnly(request, (req) => {
    const parsed = parseUnitListQuery(req.nextUrl.searchParams);
    if (!parsed.ok) return apiError(400, parsed.error);
    return apiJson(listUnitsPayload(parsed.value, publicOrigin(req)));
  });
}

export function HEAD(request: NextRequest) {
  return GET(request);
}
