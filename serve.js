// Local server: static files from public/ plus the same /api/* handler that runs in the cloud function.
import { join, normalize } from "path";
import { handle } from "./server/api.js";
process.chdir(import.meta.dir);
const root = join(import.meta.dir, "public"), port = +(process.env.PORT ?? 5178);
Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 60,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/api/")) return handle(req, process.env);
    const p = normalize(decodeURIComponent(path));
    const file = Bun.file(join(root, p === "\\" || p === "/" ? "index.html" : p));
    if (!join(root, p).startsWith(root) || !(await file.exists())) return new Response("Not found", { status: 404 });
    return new Response(file, { headers: { "Cache-Control": "no-cache" } });
  },
});
console.log(`http://127.0.0.1:${port}/`);
