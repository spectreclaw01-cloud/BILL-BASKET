import { retailerProductByBarcode } from "../../../../public/retailer-products.mjs";
import { getHouseholdUser } from "../../../account-auth";

export const dynamic = "force-dynamic";

const BARCODE_PATTERN = /^\d{8,14}$/;
const USER_AGENT = "BillBasket/1.0 (https://github.com/spectreclaw01-cloud/BILL-BASKET)";
const JSON_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function categoryFor(tags: unknown) {
  const source = Array.isArray(tags) ? tags.join(" ").toLowerCase() : "";
  if (/vegetable|fruit|produce|salad/.test(source)) return "produce";
  if (/milk|cheese|yogurt|dairy|egg/.test(source)) return "dairy";
  if (/bread|bakery|pastr/.test(source)) return "bakery";
  if (/meat|fish|seafood|poultry|chicken|beef|pork/.test(source)) return "meat";
  if (/coffee|tea|beverage/.test(source)) return "coffee";
  if (/snack|chip|cracker|chocolate|candy/.test(source)) return "snacks";
  return "pantry";
}

export async function GET(_request: Request, context: { params: Promise<{ barcode: string }> }) {
  if (!await getHouseholdUser()) return json({ error: "Household access required." }, 401);
  const { barcode } = await context.params;
  if (!BARCODE_PATTERN.test(barcode)) return json({ error: "Enter an 8–14 digit barcode." }, 400);

  const retailProduct = retailerProductByBarcode(barcode);
  if (retailProduct) return json({
    found: true,
    barcode,
    productName: retailProduct.name,
    category: retailProduct.category,
    image: `/api/products/${barcode}/image`,
    source: "Sprouts Farmers Market",
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const fields = "code,product_name,product_name_en,brands,quantity,categories_tags,image_front_url";
    const response = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=${fields}`, {
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
      signal: controller.signal,
    });
    if (!response.ok) return json({ error: "Product catalog is temporarily unavailable." }, 502);
    const payload = await response.json() as {
      status?: number;
      product?: Record<string, unknown>;
    };
    if (payload.status !== 1 || !payload.product) return json({ found: false, barcode });
    const product = payload.product;
    const productName = String(product.product_name_en || product.product_name || "").trim().slice(0, 120);
    const brand = String(product.brands || "").split(",")[0].trim().slice(0, 80);
    const quantity = String(product.quantity || "").trim().slice(0, 40);
    if (!productName) return json({ found: false, barcode });
    return json({
      found: true,
      barcode,
      productName,
      brand,
      quantity,
      category: categoryFor(product.categories_tags),
      image: product.image_front_url ? `/api/products/${barcode}/image` : "",
      source: "Open Food Facts",
    });
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError"
      ? "Product lookup timed out."
      : "Product lookup failed.";
    return json({ error: message }, 502);
  } finally {
    clearTimeout(timeout);
  }
}
