// Logger aplikasi terstruktur: menulis JSON-lines ke file harian (logs/app-*.log & logs/error-*.log)
// sekaligus mencetak ringkasan 1 baris ke stdout/stderr agar tetap terlihat di `docker logs`.
const fs = require("fs");
const path = require("path");
const moment = require("moment-timezone");

const LOG_DIR = process.env.APP_LOG_DIR || path.join(__dirname, "..", "logs");
const LOG_DAYS = Math.max(1, Number(process.env.APP_LOG_DAYS) || 14);
const MAX_STR = 2000;

let dirSiap = false;
function pastikanFolder() {
  if (dirSiap) return true;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    dirSiap = true;
    return true;
  } catch (e) {
    return false;
  }
}

const waktuWib = () => moment().tz("Asia/Jakarta");

function potong(v, maks = MAX_STR) {
  if (v === undefined || v === null) return undefined;
  const s = String(v);
  return s.length > maks ? s.slice(0, maks) + "…[dipotong]" : s;
}

function tulisFile(prefix, line) {
  if (!pastikanFolder()) return;
  const tgl = waktuWib().format("YYYY-MM-DD");
  const file = path.join(LOG_DIR, `${prefix}-${tgl}.log`);
  fs.appendFile(file, line + "\n", () => {});
}

function formatRingkas(entry) {
  const bagian = [`[${entry.time}]`, `[${entry.level}]`, entry.event];
  if (entry.method && entry.path) bagian.push(`${entry.method} ${entry.path}`);
  if (entry.status !== undefined) bagian.push(`status=${entry.status}`);
  if (entry.ms !== undefined) bagian.push(`${entry.ms}ms`);
  if (entry.userId) bagian.push(`user=${entry.userId}`);
  if (entry.page) bagian.push(`page=${entry.page}`);
  if (entry.message) bagian.push(`msg=${JSON.stringify(potong(entry.message, 250))}`);
  return bagian.join(" ");
}

function catat(level, event, meta = {}) {
  try {
    const entry = {
      time: waktuWib().format("YYYY-MM-DD HH:mm:ss.SSS"),
      level,
      event: potong(event, 80),
      ...meta,
    };
    if (entry.message) entry.message = potong(entry.message, 1000);
    if (entry.stack) entry.stack = potong(entry.stack, MAX_STR);
    if (entry.componentStack) entry.componentStack = potong(entry.componentStack, MAX_STR);

    const json = JSON.stringify(entry);
    tulisFile("app", json);
    if (level === "ERROR") {
      tulisFile("error", json);
      console.error(formatRingkas(entry));
    } else if (level === "WARN") {
      console.warn(formatRingkas(entry));
    } else {
      console.log(formatRingkas(entry));
    }
  } catch (e) {
    // Logger tidak boleh pernah menjatuhkan aplikasi
  }
}

const info = (event, meta) => catat("INFO", event, meta);
const warn = (event, meta) => catat("WARN", event, meta);
const error = (event, meta) => catat("ERROR", event, meta);

/** Hapus file log harian lebih lama dari APP_LOG_DAYS hari (default 14). */
async function cleanupAppLogs() {
  if (!pastikanFolder()) return 0;
  const batas = waktuWib().subtract(LOG_DAYS, "days").format("YYYY-MM-DD");
  let dihapus = 0;
  try {
    const files = await fs.promises.readdir(LOG_DIR);
    for (const f of files) {
      const m = f.match(/^(app|error)-(\d{4}-\d{2}-\d{2})\.log$/);
      if (m && m[2] < batas) {
        await fs.promises.unlink(path.join(LOG_DIR, f)).catch(() => {});
        dihapus += 1;
      }
    }
  } catch (e) {
    // abaikan
  }
  return dihapus;
}

/** Daftar tanggal log yang tersedia (terbaru dulu). */
async function listLogDates(jenis = "error") {
  const prefix = jenis === "app" ? "app" : "error";
  if (!pastikanFolder()) return [];
  try {
    const files = await fs.promises.readdir(LOG_DIR);
    return files
      .map((f) => {
        const m = f.match(new RegExp(`^${prefix}-(\\d{4}-\\d{2}-\\d{2})\\.log$`));
        return m ? m[1] : null;
      })
      .filter(Boolean)
      .sort()
      .reverse();
  } catch (e) {
    return [];
  }
}

/** Baca N baris terakhir file log berdasarkan jenis (error/app) & tanggal YYYY-MM-DD. */
async function readLogEntries({ jenis = "error", tanggal, limit = 100 } = {}) {
  const prefix = jenis === "app" ? "app" : "error";
  const tgl = /^\d{4}-\d{2}-\d{2}$/.test(String(tanggal || ""))
    ? tanggal
    : waktuWib().format("YYYY-MM-DD");
  const maks = Math.min(Math.max(1, Number(limit) || 100), 500);
  const file = path.join(LOG_DIR, `${prefix}-${tgl}.log`);

  try {
    const isi = await fs.promises.readFile(file, "utf8");
    const baris = isi.trim().split("\n").filter(Boolean);
    const akhir = baris.slice(-maks).reverse();
    return {
      tanggal: tgl,
      jenis: prefix,
      total: baris.length,
      items: akhir.map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return { raw: line };
        }
      }),
    };
  } catch (e) {
    return { tanggal: tgl, jenis: prefix, total: 0, items: [] };
  }
}

module.exports = {
  LOG_DIR,
  info,
  warn,
  error,
  cleanupAppLogs,
  listLogDates,
  readLogEntries,
};
