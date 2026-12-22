import "server-only";
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function key(): Buffer {
  const k = Buffer.from(process.env.ENCRYPTION_KEY ?? "", "base64");
  if (k.length !== 32) throw new Error("ENCRYPTION_KEY must be 32 bytes, base64 encoded");
  return k;
}
/** AES-256-GCM. `bind` is the owning record's id, so a ciphertext copied to another record does not decrypt. */
export function seal(text: string, bind: string): string {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(bind));
  return ["v1", iv.toString("base64"), Buffer.concat([c.update(text, "utf8"), c.final()]).toString("base64"), c.getAuthTag().toString("base64")].join(".");
}
export function open(sealed: string, bind: string): string {
  const [v, iv, data, tag] = sealed.split(".");
  if (v !== "v1") throw new Error("Unknown secret format");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"), { authTagLength: 16 }).setAAD(Buffer.from(bind)).setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
}
export function validSignature(body: string, secret: string, given: string | null): boolean {
  const want = createHmac("sha256", secret).update(body).digest(), got = Buffer.from((given ?? "").replace(/^sha256=/, ""), "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}
