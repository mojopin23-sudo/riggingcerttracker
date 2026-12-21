import type { NextRequest } from "next/server";
import { listCertificationsPayload } from "@/lib/api-catalog";
import { apiError, apiJson, publicOrigin, readOnly } from "@/lib/api-http";
import { parseCertListQuery } from "@/lib/api-query";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: NextRequest) {
  return readOnly(request, (req) => {
    const parsed = parseCertListQuery(req.nextUrl.searchParams);
    if (!parsed.ok) return apiError(400, parsed.error);
    return apiJson(listCertificationsPayload(parsed.value, publicOrigin(req)));
  });
}

export function HEAD(request: NextRequest) {
  return GET(request);
}
