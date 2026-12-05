import "server-only";
import { publicError, TutorError } from "./tutor-service";
const MAX_BODY_BYTES = 73_728;
const headers = { "Cache-Control": "no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
export function json(body: unknown, status = 200) { return Response.json(body, { status, headers }); }
export function errorResponse(error: unknown) {
  const safe = publicError(error);
  return json({ error: { code: safe.code, message: safe.message, retryable: safe.retryable, attemptConsumed: false } }, safe.status);
}
export async function readJson(request: Request): Promise<unknown> {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) throw new TutorError("origin_rejected", 403, false, "Use this application's own origin.");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && !["same-origin", "none"].includes(fetchSite.toLowerCase())) {
    throw new TutorError("origin_rejected", 403, false, "Use this application's own origin.");
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    throw new TutorError("content_type", 415, false, "Send application/json.");
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) throw new TutorError("too_large", 413, false, "Request body is too large.");
  const reader = request.body?.getReader();
  if (!reader) throw new TutorError("invalid_json", 400, false, "Send a JSON body.");
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BODY_BYTES) { await reader.cancel(); throw new TutorError("too_large", 413, false, "Request body is too large."); }
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw new TutorError("invalid_json", 400, false, "Send a valid JSON body."); }
  } finally { reader.releaseLock(); }
}
