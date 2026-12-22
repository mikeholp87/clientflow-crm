import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getContext } from "@/server/context";
import { zipOne } from "@/server/zip";

export async function GET() {
  if (!(await getContext())?.permissions.includes("marketing.read")) return new Response("Not allowed", { status: 403 });
  const base = new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
  const php = (await readFile(join(process.cwd(), "integrations/wordpress/automojic-forms.php"), "utf8")).replace("__AUTOMOJIC_URL__", base);
  return new Response(new Uint8Array(zipOne("automojic-forms/automojic-forms.php", Buffer.from(php))), { headers: { "content-type": "application/zip", "content-disposition": 'attachment; filename="automojic-forms.zip"', "cache-control": "private, no-store" } });
}
