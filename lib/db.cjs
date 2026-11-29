const { drizzle } = require("drizzle-orm/node-postgres");
const { sql } = require("drizzle-orm");
const { pgTable, text, numeric, bigint, integer, date, timestamp, primaryKey } = require("drizzle-orm/pg-core");
const { Pool } = require("pg");

const toolRatings = pgTable("freedom_tool_ratings", {
  toolId: text("tool_id").notNull(),
  sessionHash: text("session_hash").notNull(),
  rating: numeric("rating", { precision: 2, scale: 1, mode: "number" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
}, (table) => [primaryKey({ columns: [table.toolId, table.sessionHash] })]);

const toolReports = pgTable("freedom_tool_reports", {
  id: bigint("id", { mode: "number" }).primaryKey(),
  toolId: text("tool_id").notNull(),
  sessionHash: text("session_hash").notNull(),
  reportType: text("report_type").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

const toolClicks = pgTable("freedom_tool_clicks", {
  toolId: text("tool_id").notNull(),
  sessionHash: text("session_hash").notNull(),
  clickDate: date("click_date", { mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
}, (table) => [primaryKey({ columns: [table.toolId, table.sessionHash, table.clickDate] })]);

const requestLimits = pgTable("freedom_request_limits", {
  sessionHash: text("session_hash").notNull(),
  windowMinute: bigint("window_minute", { mode: "number" }).notNull(),
  requestCount: integer("request_count").notNull(),
}, (table) => [primaryKey({ columns: [table.sessionHash, table.windowMinute] })]);

const connectionString = process.env.DATABASE_URL && process.env.DATABASE_URL.replace(
  /([?&])sslmode=(?:prefer|require|verify-ca)(?=&|$)/g,
  "$1sslmode=verify-full",
);

const pool = new Pool({
  connectionString,
  max: 5,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 5000,
});

const schema = { toolRatings, toolReports, toolClicks, requestLimits };
const db = drizzle(pool, { schema });

async function enforceRateLimit(sessionHash) {
  const windowMinute = Math.floor(Date.now() / 60000);
  const result = await db.execute(sql`
    INSERT INTO public.freedom_request_limits (session_hash, window_minute, request_count)
    VALUES (${sessionHash}, ${windowMinute}, 1)
    ON CONFLICT (session_hash, window_minute)
    DO UPDATE SET request_count = public.freedom_request_limits.request_count + 1
    WHERE public.freedom_request_limits.request_count < 60
    RETURNING request_count
  `);
  if (windowMinute % 60 === 0) {
    await db.execute(sql`DELETE FROM public.freedom_request_limits WHERE window_minute < ${windowMinute - 1440}`);
  }
  return result.rows.length === 0;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(body));
}

function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body); } catch (_) { return null; }
  }
  return null;
}

function validateCommon(body) {
  if (!body || typeof body.tool_id !== "string" || body.tool_id.trim().length < 1 || body.tool_id.trim().length > 200) {
    return "invalid tool_id";
  }
  if (typeof body.session_hash !== "string" || body.session_hash.length < 1 || body.session_hash.length > 64) {
    return "invalid session_hash";
  }
  return null;
}

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (["https://localhost", "capacitor://localhost", "http://localhost", "http://localhost:3000"].includes(origin)) return true;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const forwardedProto = (req.headers["x-forwarded-proto"] || (req.socket && req.socket.encrypted ? "https" : "http")).split(",")[0].trim();
  if (!host) return false;
  try { return new URL(origin).origin === forwardedProto + "://" + host; } catch (_) { return false; }
}

function prepareCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (!originAllowed(req)) return false;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Accept, Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");
  res.setHeader("Vary", "Origin");
  return true;
}

function handlePreflight(req, res) {
  if (req.method !== "OPTIONS") return false;
  res.statusCode = 204;
  res.end();
  return true;
}

module.exports = { db, pool, sql, toolRatings, toolReports, toolClicks, requestLimits, enforceRateLimit, send, readBody, validateCommon, originAllowed, prepareCors, handlePreflight };
