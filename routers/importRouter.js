const express = require("express");
const importRouter = express.Router();
const upload = require("../middleware/multerExcelMiddleware");
const dotenv = require("dotenv");
const fs = require("fs");
const {
  importRoles,
  importTa,
  importKelas,
  importMapel,
  importAlquran,
  importJadwal,
  importRombel,

  uploadImage,
  hapusFile,
  tolakFileBerbahaya,
} = require("../controllers/ExportImport/importController");
const {
  importGuru,
  importSiswa,
} = require("../controllers/ExportImport/importUserController");

const {
  referensiImport,
} = require("../controllers/ExportImport/referensiImportController");
const jwtValidateMiddleware = require("../middleware/jwtValidateMiddleware");
const requireAdminMiddleware = require("../middleware/requireAdminMiddleware");
const checkImportPassword = require("../middleware/checkImportPasswordMiddleware");

// Semua endpoint import hanya untuk user login dengan role Admin / Super Administrator
const importAuth = [jwtValidateMiddleware, requireAdminMiddleware];

importRouter.get("/import/referensi", importAuth, referensiImport);
importRouter.post("/import/roles", importAuth, upload.single("file"), checkImportPassword, importRoles);
importRouter.post("/import/guru", importAuth, upload.single("file"), checkImportPassword, importGuru);
importRouter.post("/import/siswa", importAuth, upload.single("file"), checkImportPassword, importSiswa);
// /import/wali dihapus: impor wali sekarang lewat POST /guru/admin-wali/import (halaman Daftar Wali)
importRouter.post("/import/ta", importAuth, upload.single("file"), checkImportPassword, importTa);
importRouter.post("/import/mapel", importAuth, upload.single("file"), checkImportPassword, importMapel);
importRouter.post("/import/kelas", importAuth, upload.single("file"), checkImportPassword, importKelas);
importRouter.post("/import/alquran", importAuth, upload.single("file"), checkImportPassword, importAlquran);
importRouter.post("/import/jadwal", importAuth, upload.single("file"), checkImportPassword, importJadwal);
importRouter.post("/import/rombel", importAuth, upload.single("file"), checkImportPassword, importRombel);
// Upload & hapus file wajib login (router ini dipasang SEBELUM jwtValidateMiddleware global).
// Dulu keduanya terbuka: siapa pun bisa mengunggah file apa saja & menghapus file di server.
importRouter.post("/upload/file", jwtValidateMiddleware, upload.single("file"), tolakFileBerbahaya, uploadImage);
importRouter.post("/delete/file", jwtValidateMiddleware, hapusFile);

module.exports = importRouter;
