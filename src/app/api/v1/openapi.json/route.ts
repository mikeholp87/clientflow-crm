import { openapi } from "@/server/api/call";
// The server address comes from the environment the app runs in, not the one it was built in.
export const dynamic = "force-dynamic";
/** Public on purpose: it describes the API and holds no data. */
export const GET = () => Response.json(openapi(process.env.APP_URL ?? "http://localhost:3000"));
