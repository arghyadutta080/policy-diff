import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const STATIC_ROUTES: Record<string, string[]> = {
  "auth/google": ["POST"],
  "auth/me": ["GET", "PATCH"],
  "auth/logout": ["POST"],
  "workspaces/me": ["GET"],
  files: ["GET"],
  "files/uploads": ["POST"],
  jobs: ["GET"],
  "semantic/library": ["GET"],
};

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const fileItem = new RegExp(`^files/${uuid}$`, "i");
const fileRead = new RegExp(`^files/${uuid}/(?:read-url|extraction|pages/(?:[1-9]|[1-9][0-9]|1[0-9]{2}|200))$`, "i");
const fileAction = new RegExp(`^files/${uuid}/(?:finalize|process|retry|reextract|cancel)$`, "i");
const jobItem = new RegExp(`^jobs/${uuid}$`, "i");
const semanticItem = `semantic/documents/${uuid}`;
const semanticRead = new RegExp(`^${semanticItem}(?:/runs/${uuid}/units(?:/[1-9][0-9]{0,4})?)?$`, "i");
const semanticAction = new RegExp(`^${semanticItem}/runs(?:/${uuid}/(?:cancel|approve))?$`, "i");
const semanticDraft = new RegExp(`^${semanticItem}/runs/${uuid}/draft$`, "i");

const MAX_BODY_BYTES = 32 * 1024;
const UPSTREAM_TIMEOUT_MS = 45_000;

async function boundedBody(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function isRouteAllowed(route: string, method: string): boolean {
  if (STATIC_ROUTES[route]?.includes(method)) {
    return true;
  }
  if (method === "GET") return fileItem.test(route) || fileRead.test(route) || jobItem.test(route) || semanticRead.test(route);
  if (method === "DELETE") return fileItem.test(route);
  if (method === "PATCH") return semanticDraft.test(route);
  return method === "POST" && (fileAction.test(route) || semanticAction.test(route));
}

async function proxy(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const route = path.join("/");
  const requestId = crypto.randomUUID();

  const fail = (status: number, code: string, message: string) =>
    NextResponse.json(
      { error: { code, message, requestId } },
      { status, headers: { "Cache-Control": "no-store" } },
    );

  if (!isRouteAllowed(route, request.method)) {
    return fail(404, "NOT_FOUND", "Route not found.");
  }

  const baseUrl = process.env.API_INTERNAL_URL?.replace(/\/+$/, "");
  if (!baseUrl) {
    return fail(503, "NOT_CONFIGURED", "Service unavailable.");
  }

  const headers = new Headers();
  for (const name of [
    "cookie",
    "origin",
    "content-type",
    "x-policydiff-request",
    "x-policydiff-expected-user",
  ]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  let body: string | undefined;
  if (!["GET", "HEAD"].includes(request.method)) {
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
      return fail(413, "TOO_LARGE", "Request is too large.");
    }
    const bounded = await boundedBody(request);
    if (bounded === null) {
      return fail(413, "TOO_LARGE", "Request is too large.");
    }
    body = bounded;
  }

  try {
    const targetUrl = new URL(`/api/${route}`, baseUrl);
    targetUrl.search = request.nextUrl.search;

    const response = await fetch(targetUrl, {
      method: request.method,
      headers,
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    const outgoing = new Headers({ "Cache-Control": "no-store" });
    for (const name of ["content-type", "x-request-id"]) {
      const value = response.headers.get(name);
      if (value) outgoing.set(name, value);
    }
    for (const cookie of response.headers.getSetCookie()) {
      outgoing.append("Set-Cookie", cookie);
    }

    if (response.status === 204 || response.status === 205) {
      return new NextResponse(null, {
        status: response.status,
        headers: outgoing,
      });
    }

    return new NextResponse(response.body, {
      status: response.status,
      headers: outgoing,
    });
  } catch {
    return fail(
      503,
      "SERVICE_UNAVAILABLE",
      "Service unavailable. Please try again.",
    );
  }
}

export {
  proxy as GET,
  proxy as POST,
  proxy as PATCH,
  proxy as DELETE,
};
