import { getHouseholdUser } from "../../../account-auth";
import { env } from "cloudflare:workers";

export const dynamic = "force-dynamic";

const MAX_MEDIA_BYTES = 6 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const KEY_PATTERN = /^(?:image|product)-[A-Za-z0-9-]{8,100}$/;

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

function bucket() {
  if (!env.BUCKET) throw new Error('Media storage unavailable.');
  return env.BUCKET;
}

function objectKey(householdId: string, key: string) {
  return `household/${householdId}/media/${key}`;
}

export async function GET(_request: Request, context: { params: Promise<{ key: string }> }) {
  const user = await getHouseholdUser();
  if (!user) return new Response("Household access required.", { status: 401 });
  const { key } = await context.params;
  if (!KEY_PATTERN.test(key)) return new Response("Not found.", { status: 404 });
  const object = await bucket().get(objectKey(user.householdId, key));
  if (!object) return new Response("Not found.", { status: 404 });
  const contentType = object.httpMetadata?.contentType || "application/octet-stream";
  return new Response(object.body, {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, no-store, max-age=0",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function PUT(request: Request, context: { params: Promise<{ key: string }> }) {
  const user = await getHouseholdUser();
  if (!user) return new Response("Household access required.", { status: 401 });
  if (!sameOrigin(request)) return new Response("Invalid request origin.", { status: 403 });
  const { key } = await context.params;
  if (!KEY_PATTERN.test(key)) return new Response("Invalid media key.", { status: 400 });
  const contentType = request.headers.get("content-type")?.split(";")[0].toLowerCase() || "";
  if (!ALLOWED_TYPES.has(contentType)) return new Response("Unsupported image type.", { status: 415 });
  const length = Number(request.headers.get("content-length")) || 0;
  if (length > MAX_MEDIA_BYTES) return new Response("Image is too large.", { status: 413 });
  const bytes = await request.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > MAX_MEDIA_BYTES) return new Response("Image is too large.", { status: 413 });
  await bucket().put(objectKey(user.householdId, key), bytes, {
    httpMetadata: { contentType },
    customMetadata: { sensitivity: "private-household" },
  });
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
