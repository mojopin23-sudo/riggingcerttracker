import type { NextRequest } from "next/server";
import { exportSnapshot } from "@/lib/api-catalog";
import { apiJson, publicOrigin, readOnly } from "@/lib/api-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: NextRequest) {
  return readOnly(request, (req) => apiJson(exportSnapshot(publicOrigin(req))));
}

export function HEAD(request: NextRequest) {
  return GET(request);
}
