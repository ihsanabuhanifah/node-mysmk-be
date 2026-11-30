// Dipakai setelah jwtValidateMiddleware (butuh req.allRole & req.id).
// Akses: peran "Kepala Sekolah", ditambah akun pratinjau (users.id) yang diatur lewat .env:
//   KEPSEK_PREVIEW_USER_IDS=4        (default "4" = Ihsan Santana Wibawa, sementara untuk melihat tampilan)
// Kosongkan nilainya (KEPSEK_PREVIEW_USER_IDS=) untuk menutup akses pratinjau.
const KEPSEK_ROLES = ["Kepala Sekolah"];

const PREVIEW_IDS = new Set(
  String(process.env.KEPSEK_PREVIEW_USER_IDS ?? "4")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean),
);

const bolehLihatDashboardKepsek = (req) => {
  const roles = Array.isArray(req.allRole) ? req.allRole : [req.role];
  return roles.some((r) => KEPSEK_ROLES.includes(r)) || PREVIEW_IDS.has(String(req.id));
};

const requireKepsekMiddleware = (req, res, next) => {
  if (!bolehLihatDashboardKepsek(req)) {
    return res.status(403).json({
      status: "fail",
      msg: "Hanya Kepala Sekolah yang dapat mengakses fitur ini",
    });
  }
  next();
};

module.exports = requireKepsekMiddleware;
module.exports.bolehLihatDashboardKepsek = bolehLihatDashboardKepsek;
