const { sql } = require("drizzle-orm");
const { db, enforceRateLimit, handlePreflight, prepareCors, readBody, send, validateCommon } = require("../lib/db.cjs");

const validTypes = new Set(["dead_link", "paywalled", "incorrect_info"]);

module.exports = async function handler(req, res) {
  if (!prepareCors(req, res)) return send(res, 403, { ok: false, error: "origin not allowed" });
  if (handlePreflight(req, res)) return;
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { ok: false, error: "method not allowed" });
  }
  const body = readBody(req);
  const invalid = validateCommon(body);
  if (invalid) return send(res, 400, { ok: false, error: invalid });
  if (!validTypes.has(body.report_type)) return send(res, 400, { ok: false, error: "invalid report type" });
  try {
    if (await enforceRateLimit(body.session_hash)) return send(res, 429, { ok: false, error: "rate limit exceeded" });
    const result = await db.execute(sql`
      INSERT INTO public.freedom_tool_reports (tool_id, session_hash, report_type)
      VALUES (${body.tool_id.trim()}, ${body.session_hash}, ${body.report_type})
      ON CONFLICT (tool_id, session_hash, report_type)
      DO UPDATE SET created_at = now()
      WHERE public.freedom_tool_reports.created_at < now() - interval '7 days'
      RETURNING id
    `);
    return send(res, 200, { ok: true, counted: result.rows.length > 0 });
  } catch (_) {
    return send(res, 503, { ok: false, error: "community data unavailable" });
  }
};
