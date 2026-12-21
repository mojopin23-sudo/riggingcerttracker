import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { NextResponse, type NextRequest } from "next/server";
import { authorizeApiRequest } from "@/lib/api-auth";
import { apiError } from "@/lib/api-http";
import { getDocument } from "@/lib/db";
import { contentDisposition, resolveStoredUpload, safeMime } from "@/lib/uploads";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function withoutBody(request: NextRequest, response: NextResponse) {
  if (request.method !== "HEAD") return response;
  return new NextResponse(null, { status: response.status, headers: response.headers });
}

async function serve(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const denied = authorizeApiRequest(request);
  if (denied) return withoutBody(request, denied);

  const { id } = await context.params;
  const doc = getDocument(id);
  if (!doc) return withoutBody(request, apiError(404, "Not found"));

  const filePath = resolveStoredUpload(doc.storedName);
  if (!filePath) return withoutBody(request, apiError(404, "Not found"));

  let size = 0;
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return withoutBody(request, apiError(404, "Not found"));
    size = info.size;
  } catch {
    return withoutBody(request, apiError(404, "File missing on disk"));
  }

  const download = new URL(request.url).searchParams.get("download") === "1";
  const headers = {
    "Content-Type": safeMime(doc.mime),
    "Content-Length": String(size),
    "Content-Disposition": contentDisposition(doc.originalName, download),
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  };
  if (request.method === "HEAD") return new NextResponse(null, { status: 200, headers });
  const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
  return new NextResponse(stream, { status: 200, headers });
}

export function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return serve(request, context);
}

export function HEAD(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return serve(request, context);
}
