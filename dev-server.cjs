const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const { URL } = require("node:url");

const root = path.resolve(__dirname, "public");
const apiHandlers = {
  "/api/tool-stats": require("./api/tool-stats.js"),
  "/api/track": require("./api/track.js"),
  "/api/vote": require("./api/vote.js"),
  "/api/report": require("./api/report.js"),
};
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const handler = apiHandlers[url.pathname];
  if (handler) {
    if (["POST", "PUT", "PATCH"].includes(req.method)) {
      try {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 16_384) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end('{"ok":false,"error":"request too large"}');
            return;
          }
          chunks.push(chunk);
        }
        const raw = Buffer.concat(chunks).toString("utf8");
        req.body = raw ? JSON.parse(raw) : {};
      } catch (_) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end('{"ok":false,"error":"invalid json"}');
        return;
      }
    }
    try { await handler(req, res); }
    catch (error) {
      console.error("[Freedom API] Request failed:", error.message);
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
      if (!res.writableEnded) res.end('{"ok":false,"error":"service unavailable"}');
    }
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return;
  }
  const pathname = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const target = path.resolve(root, "." + pathname);
  if (!target.startsWith(root + path.sep) && target !== root) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.stat(target, (error, stat) => {
    if (error || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(target)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Cache-Control": "no-cache",
    });
    if (req.method === "HEAD") { res.end(); return; }
    fs.createReadStream(target).pipe(res);
  });
});

const port = Number(process.env.PORT || 3000);
server.listen(port, "0.0.0.0", () => console.log("Freedom development server listening on " + port));
