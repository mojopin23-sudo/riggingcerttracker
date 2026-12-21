import fs from "node:fs";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getDocument } from "@/lib/db";
import { contentDisposition, resolveStoredUpload, safeMime } from "@/lib/uploads";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return new NextResponse("Sign in required", { status: 401 });
  const { id } = await context.params;
  const doc = getDocument(id);
  if (!doc) return new NextResponse("Not found", { status: 404 });
  const filePath = resolveStoredUpload(doc.storedName);
  if (!filePath) return new NextResponse("Not found", { status: 404 });
  if (!fs.existsSync(filePath)) return new NextResponse("File missing on disk", { status: 404 });
  const bytes = fs.readFileSync(filePath);
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new NextResponse(bytes, {
    headers: {
      "Content-Type": safeMime(doc.mime),
      "Content-Length": String(bytes.length),
      "Content-Disposition": contentDisposition(doc.originalName, download),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
