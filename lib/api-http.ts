import { NextResponse, type NextRequest } from "next/server";
import { authorizeApiRequest } from "@/lib/api-auth";

export function apiJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export function apiError(status: number, error: string) {
  return apiJson({ error }, status);
}

/** Origin used for absolute file URLs. Honors https behind Fly without trusting a forwarded host. */
export function publicOrigin(request: Request) {
  const url = new URL(request.url);
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwarded === "http" || forwarded === "https" ? forwarded : url.protocol.replace(/:$/, "");
  return `${proto}://${url.host}`;
}

export async function readOnly(
  request: NextRequest,
  respond: (request: NextRequest) => Promise<NextResponse> | NextResponse,
) {
  const denied = authorizeApiRequest(request);
  const response = denied ?? (await respond(request));
  if (request.method === "HEAD") {
    return new NextResponse(null, { status: response.status, headers: response.headers });
  }
  return response;
}
