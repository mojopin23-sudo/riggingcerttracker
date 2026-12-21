import type { NextRequest } from "next/server";
import { unitPayload } from "@/lib/api-catalog";
import { apiError, apiJson, publicOrigin, readOnly } from "@/lib/api-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function readUnit(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const payload = unitPayload(id, publicOrigin(request));
  if (!payload) return apiError(404, "Not found");
  return apiJson(payload);
}

export function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return readOnly(request, (req) => readUnit(req, context));
}

export function HEAD(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return GET(request, context);
}
