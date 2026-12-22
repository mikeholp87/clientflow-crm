// supabase-js expects Auth under /auth/v1; the standalone Auth server serves it at /. This strips the prefix.
import http from "node:http";

const target = { host: process.env.AUTH_HOST ?? "127.0.0.1", port: Number(process.env.AUTH_PORT ?? 9999) };

http
  .createServer((req, res) => {
    if (!req.url?.startsWith("/auth/v1/")) return res.writeHead(404).end();
    const upstream = http.request(
      { ...target, method: req.method, path: req.url.slice("/auth/v1".length), headers: req.headers },
      (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      },
    );
    upstream.on("error", () => (res.headersSent ? res.end() : res.writeHead(502).end()));
    req.pipe(upstream);
  })
  .listen(Number(process.env.GATEWAY_PORT ?? 8000), process.env.GATEWAY_HOST ?? "127.0.0.1");
