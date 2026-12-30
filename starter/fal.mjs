// Everything that talks to fal. Docs: https://fal.ai/docs
const QUEUE = process.env.FAL_QUEUE_URL || "https://queue.fal.run";
const REST = process.env.FAL_REST_URL || "https://rest.fal.ai";
const API = process.env.FAL_API_URL || "https://api.fal.ai";

export class FalError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** Turns fal's error formats into one readable sentence. */
export function explain(status, body) {
  if (status === 401) return "fal didn't accept your API key. Add a new one from fal.ai/dashboard/keys.";
  let detail = body?.detail ?? body?.error?.message ?? body?.error ?? body?.message;
  if (Array.isArray(detail)) detail = detail.map((item) => item?.msg).filter(Boolean).join(" ");
  if (typeof detail !== "string") detail = "";
  if (/balance|exhausted|locked/i.test(detail)) return "Your fal balance has run out. Add credit at fal.ai/dashboard/billing.";
  if (status === 429) return "fal is limiting how fast you can send requests. Wait a minute and try again.";
  return detail ? `fal said: ${detail.slice(0, 400)}` : `fal returned an error (${status}).`;
}

async function call(url, key, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { Authorization: `Key ${key}`, "Content-Type": "application/json", ...options.headers },
    signal: AbortSignal.timeout(options.timeout ?? 60_000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new FalError(explain(response.status, body), response.status);
  return body;
}

/** Free check that a key works. Nothing is generated. */
export const checkKey = (key) =>
  call(`${API}/v1/models/pricing?endpoint_id=fal-ai/nano-banana-2`, key, { timeout: 20_000 });

/** Puts a local picture where fal's models can read it, and returns its link. */
export async function upload(key, bytes, type, name) {
  const slot = await call(`${REST}/storage/upload/initiate?storage_type=fal-cdn-v3`, key, {
    method: "POST",
    body: JSON.stringify({ content_type: type, file_name: name }),
  });
  const sent = await fetch(slot.upload_url, {
    method: "PUT",
    headers: { "Content-Type": type },
    body: bytes,
    signal: AbortSignal.timeout(120_000),
  });
  if (!sent.ok) throw new FalError(`fal couldn't take that picture (${sent.status}).`, sent.status);
  return slot.file_url;
}

/** Starts a paid generation. Called once per result, and never repeated automatically. */
export const submit = (key, endpoint, input) =>
  call(`${QUEUE}/${endpoint}`, key, { method: "POST", body: JSON.stringify(input) });

export const status = (key, statusUrl) => call(statusUrl, key, { timeout: 30_000 });
export const result = (key, responseUrl) => call(responseUrl, key);

/** Pulls the file link out of a finished result. */
export function outputFile(body) {
  const file = body?.video ?? body?.images?.[0];
  if (!file?.url) throw new FalError("fal finished but sent no file back.", 502);
  return { url: file.url, cost: typeof body.usage?.cost === "number" ? body.usage.cost : null };
}
