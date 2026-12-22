// Saves a new coin's image and its metadata file, and returns the metadata
// link that goes on-chain. Runs as a Vercel function; needs a Blob store
// connected to the project (BLOB_READ_WRITE_TOKEN).
import { put } from "@vercel/blob";

const TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const MAX_IMAGE_BYTES = 1_000_000;

export const config = { api: { bodyParser: { sizeLimit: "2mb" } } };

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body ?? {};
    const name = String(body.name ?? "").trim();
    const symbol = String(body.symbol ?? "").trim();
    const description = String(body.description ?? "").trim().slice(0, 500);
    const len = (s: string) => new TextEncoder().encode(s).length;
    if (!name || len(name) > 32) return res.status(400).json({ error: "Name must be 1 to 32 characters." });
    if (!symbol || len(symbol) > 10) return res.status(400).json({ error: "Ticker must be 1 to 10 characters." });
    const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image ?? ""));
    if (!match) return res.status(400).json({ error: "Image must be a PNG, JPG, WebP or GIF." });
    const bytes = Buffer.from(match[2], "base64");
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return res.status(400).json({ error: "Image must be under 1 MB." });

    const image = await put(`coins/image.${TYPES[match[1]]}`, bytes, { access: "public", contentType: match[1], addRandomSuffix: true });
    const meta = await put(`coins/meta.json`, JSON.stringify({ name, symbol, description, image: image.url }), {
      access: "public",
      contentType: "application/json",
      addRandomSuffix: true,
    });
    if (meta.url.length > 200) return res.status(500).json({ error: "Metadata link is too long." });
    return res.status(200).json({ uri: meta.url, image: image.url });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "Could not save the image. Try again." });
  }
}
