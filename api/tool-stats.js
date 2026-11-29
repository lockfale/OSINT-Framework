const { and, count, eq, sql } = require("drizzle-orm");
const { db, toolClicks, toolRatings, enforceRateLimit, handlePreflight, prepareCors, send } = require("../lib/db.cjs");

module.exports = async function handler(req, res) {
  if (!prepareCors(req, res)) return send(res, 403, { ok: false, error: "origin not allowed" });
  if (handlePreflight(req, res)) return;
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(res, 405, { ok: false, error: "method not allowed" });
  }
  const url = new URL(req.url, "https://freedom.invalid");
  const toolId = url.searchParams.get("tool_id");
  const sessionHash = url.searchParams.get("session_hash");
  if (!toolId || toolId.length > 200 || (sessionHash && sessionHash.length > 64)) {
    return send(res, 400, { ok: false, error: "invalid request" });
  }
  try {
    if (sessionHash && await enforceRateLimit(sessionHash)) return send(res, 429, { ok: false, error: "rate limit exceeded" });
    const [ratingRow, clickRow] = await Promise.all([
      db.select({ average: sql`COALESCE(ROUND(AVG(${toolRatings.rating}), 1), 0)`, count: count() })
        .from(toolRatings).where(eq(toolRatings.toolId, toolId)),
      db.select({ count: count() }).from(toolClicks).where(eq(toolClicks.toolId, toolId)),
    ]);
    let userRating = null;
    if (sessionHash) {
      const [userRow] = await db.select({ rating: toolRatings.rating }).from(toolRatings)
        .where(and(eq(toolRatings.toolId, toolId), eq(toolRatings.sessionHash, sessionHash))).limit(1);
      if (userRow) userRating = Number(userRow.rating);
    }
    return send(res, 200, {
      ok: true,
      ratings: { average: Number(ratingRow[0].average) || 0, count: Number(ratingRow[0].count) || 0, userRating },
      clicks: Number(clickRow[0].count) || 0,
    });
  } catch (_) {
    return send(res, 503, { ok: false, error: "community data unavailable" });
  }
};
