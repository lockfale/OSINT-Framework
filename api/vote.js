const { and, count, eq, sql } = require("drizzle-orm");
const { db, toolRatings, enforceRateLimit, handlePreflight, prepareCors, readBody, send, validateCommon } = require("../lib/db.cjs");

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
  const rating = body.rating;
  if (rating !== null && (typeof rating !== "number" || !Number.isFinite(rating) || rating < 0.5 || rating > 5 || rating * 2 !== Math.round(rating * 2))) {
    return send(res, 400, { ok: false, error: "rating must be between 0.5 and 5 in half-star steps" });
  }
  try {
    if (await enforceRateLimit(body.session_hash)) return send(res, 429, { ok: false, error: "rate limit exceeded" });
    const toolId = body.tool_id.trim();
    const sessionHash = body.session_hash;
    if (rating === null) {
      await db.delete(toolRatings).where(and(eq(toolRatings.toolId, toolId), eq(toolRatings.sessionHash, sessionHash)));
    } else {
      await db.insert(toolRatings).values({ toolId, sessionHash, rating })
        .onConflictDoUpdate({
          target: [toolRatings.toolId, toolRatings.sessionHash],
          set: { rating, updatedAt: new Date() },
        });
    }
    const [aggregate] = await db.select({ average: sql`COALESCE(ROUND(AVG(${toolRatings.rating}), 1), 0)`, count: count() })
      .from(toolRatings).where(eq(toolRatings.toolId, toolId));
    let userRating = null;
    if (rating !== null) userRating = rating;
    return send(res, 200, {
      ok: true,
      average: Number(aggregate.average) || 0,
      count: Number(aggregate.count) || 0,
      userRating,
    });
  } catch (_) {
    return send(res, 503, { ok: false, error: "community data unavailable" });
  }
};
