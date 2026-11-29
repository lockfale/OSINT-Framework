const { db, toolClicks, enforceRateLimit, handlePreflight, prepareCors, readBody, send, validateCommon } = require("../lib/db.cjs");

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
  try {
    if (await enforceRateLimit(body.session_hash)) return send(res, 429, { ok: false, error: "rate limit exceeded" });
    const clickDate = new Date().toISOString().slice(0, 10);
    const inserted = await db.insert(toolClicks).values({
      toolId: body.tool_id.trim(),
      sessionHash: body.session_hash,
      clickDate,
    }).onConflictDoNothing({ target: [toolClicks.toolId, toolClicks.sessionHash, toolClicks.clickDate] }).returning({ toolId: toolClicks.toolId });
    return send(res, 200, { ok: true, counted: inserted.length > 0 });
  } catch (_) {
    return send(res, 503, { ok: false, error: "community data unavailable" });
  }
};
