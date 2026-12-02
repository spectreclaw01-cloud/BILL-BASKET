import { retailerProductByBarcode } from "../../../../../public/retailer-products.mjs";
import { getHouseholdUser } from "../../../../account-auth";

export const dynamic = "force-dynamic";

const BARCODE_PATTERN = /^\d{8,14}$/;
const USER_AGENT = "BillBasket/1.0 (https://github.com/spectreclaw01-cloud/BILL-BASKET)";
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

async function readLimited(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_IMAGE_BYTES) {
      await reader.cancel();
      throw new Error("Image too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function GET(_request: Request, context: { params: Promise<{ barcode: string }> }) {
  if (!await getHouseholdUser()) return new Response("Household access required.", { status: 401 });
  const { barcode } = await context.params;
  if (!BARCODE_PATTERN.test(barcode)) return new Response("Not found.", { status: 404 });

  const retailProduct = retailerProductByBarcode(barcode);
  if (retailProduct) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/assets/products/" + retailProduct.barcode + ".png",
        "Cache-Control": "private, max-age=86400",
      },
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const catalogResponse = await fetch(
      "https://world.openfoodfacts.org/api/v2/product/" + encodeURIComponent(barcode) + ".json?fields=image_front_url",
      { headers: { Accept: "application/json", "User-Agent": USER_AGENT }, signal: controller.signal }
    );
    if (!catalogResponse.ok) return new Response("Not found.", { status: 404 });
    const payload = await catalogResponse.json() as { status?: number; product?: { image_front_url?: string } };
    const imageUrl = payload.status === 1 ? String(payload.product?.image_front_url || "") : "";
    let parsedUrl: URL;
    try { parsedUrl = new URL(imageUrl); } catch { return new Response("Not found.", { status: 404 }); }
    if (parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "images.openfoodfacts.org") {
      return new Response("Not found.", { status: 404 });
    }

    const imageResponse = await fetch(parsedUrl, {
      headers: { Accept: "image/avif,image/webp,image/png,image/jpeg", "User-Agent": USER_AGENT },
      redirect: "error",
      signal: controller.signal,
    });
    if (!imageResponse.ok) return new Response("Not found.", { status: 404 });
    const contentType = imageResponse.headers.get("content-type")?.split(";")[0].toLowerCase() || "";
    if (!ALLOWED_IMAGE_TYPES.has(contentType)) return new Response("Not found.", { status: 404 });
    const declaredLength = Number(imageResponse.headers.get("content-length")) || 0;
    if (declaredLength > MAX_IMAGE_BYTES) return new Response("Image too large.", { status: 413 });
    const bytes = await readLimited(imageResponse);
    if (!bytes.byteLength) return new Response("Not found.", { status: 404 });
    return new Response(bytes, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=86400",
        "Content-Security-Policy": "default-src 'none'",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Product image unavailable.", { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
}
