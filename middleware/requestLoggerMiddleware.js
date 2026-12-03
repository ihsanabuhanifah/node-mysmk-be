// Middleware pencatat HTTP request lambat (>SLOW_MS), error 4xx/5xx,
// atau semua request jika LOG_ALL_HTTP=true di .env.
const appLogger = require("../utils/appLogger");
const { ambilIp } = require("../utils/auditLog");

const SLOW_MS = Number(process.env.LOG_SLOW_MS) || 1000;
const LOG_ALL = process.env.LOG_ALL_HTTP === "true";

const requestLoggerMiddleware = (req, res, next) => {
  const mulai = process.hrtime.bigint();

  res.on("finish", () => {
    const ms = Math.round(Number(process.hrtime.bigint() - mulai) / 1e6);
    const status = res.statusCode;
    const path = (req.originalUrl || req.url || "").split("?")[0];

    // Abaikan endpoint client-error agar tidak dobel log
    if (path === "/client-error") return;

    const meta = {
      method: req.method,
      path,
      status,
      ms,
      userId: req.id || undefined,
      role: req.role || undefined,
      ip: ambilIp(req) || undefined,
    };

    if (status >= 500) {
      appLogger.error("HTTP_5XX", meta);
    } else if (ms >= SLOW_MS) {
      appLogger.warn("HTTP_SLOW", meta);
    } else if (status >= 400 && status !== 401) {
      appLogger.warn("HTTP_4XX", meta);
    } else if (LOG_ALL) {
      appLogger.info("HTTP", meta);
    }
  });

  next();
};

module.exports = requestLoggerMiddleware;
