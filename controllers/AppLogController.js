// Endpoint pelaporan crash frontend (ErrorBoundary) & pembacaan log aplikasi (khusus Admin/Super Admin).
const appLogger = require("../utils/appLogger");
const { ambilIp } = require("../utils/auditLog");

const ADMIN_ROLES = ["Super Administrator", "Admin"];
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_PER_IP = 20;
const rateBucket = new Map();

function bolehLapor(ip) {
  const key = ip || "unknown";
  const now = Date.now();
  const entry = rateBucket.get(key);
  if (!entry || now - entry.start > RATE_WINDOW_MS) {
    rateBucket.set(key, { start: now, count: 1 });
    // cegah kebocoran map bila banyak IP unik
    if (rateBucket.size > 1000) rateBucket.clear();
    return true;
  }
  if (entry.count >= RATE_MAX_PER_IP) return false;
  entry.count += 1;
  return true;
}

const reportClientError = (req, res) => {
  const ip = ambilIp(req);
  if (!bolehLapor(ip)) {
    return res.status(429).json({ status: "Fail", msg: "Terlalu banyak laporan error" });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const message = String(body.message || "Unknown frontend error").slice(0, 1000);

  appLogger.error("FE_CRASH", {
    source: String(body.source || "ErrorBoundary").slice(0, 50),
    page: String(body.page || "").slice(0, 300),
    message,
    stack: body.stack ? String(body.stack).slice(0, 2000) : undefined,
    componentStack: body.componentStack ? String(body.componentStack).slice(0, 1500) : undefined,
    appVersion: body.appVersion ? String(body.appVersion).slice(0, 60) : undefined,
    user: body.user && typeof body.user === "object"
      ? {
          id: body.user.id,
          name: body.user.name ? String(body.user.name).slice(0, 100) : undefined,
          role: body.user.role ? String(body.user.role).slice(0, 50) : undefined,
        }
      : undefined,
    userAgent: req.headers?.["user-agent"] ? String(req.headers["user-agent"]).slice(0, 255) : undefined,
    ip,
  });

  return res.status(200).json({ status: "Success", msg: "Laporan error tercatat" });
};

const getAppLogs = async (req, res) => {
  const semuaRole = Array.isArray(req.allRole) ? req.allRole : [];
  const berhak =
    ADMIN_ROLES.includes(req.role) || semuaRole.some((r) => ADMIN_ROLES.includes(r));
  if (!berhak) {
    return res.status(403).json({ status: "Fail", msg: "Hanya Admin / Super Administrator" });
  }

  const jenis = req.query.jenis === "app" ? "app" : "error";
  const [dates, data] = await Promise.all([
    appLogger.listLogDates(jenis),
    appLogger.readLogEntries({
      jenis,
      tanggal: req.query.tanggal,
      limit: req.query.limit,
    }),
  ]);

  return res.json({
    status: "Success",
    dates,
    ...data,
  });
};

module.exports = { reportClientError, getAppLogs };
