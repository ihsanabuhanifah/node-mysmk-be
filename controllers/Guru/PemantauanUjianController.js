// Pemantauan Ujian 1 layar: menampilkan semua ujian aktif / hari ini beserta daftar peserta
// (belum mulai, sedang mengerjakan, terkunci refresh, selesai) dengan filter per kelas & tanggal.
const { sequelize } = require("../../models");
const { QueryTypes } = require("sequelize");
const appLogger = require("../../utils/appLogger");

const WIB_MS = 7 * 3600 * 1000;

const q = (sql, replacements = {}) =>
  sequelize.query(sql, { type: QueryTypes.SELECT, replacements });

const jamDinding = (d) =>
  d ? new Date(d).toISOString().slice(0, 16).replace("T", " ") : null;

const jamHHMM = (d) => (d ? new Date(d).toISOString().slice(11, 16) : null);

function hitungTerjawab(rawJawaban) {
  if (!rawJawaban) return 0;
  try {
    const arr = typeof rawJawaban === "string" ? JSON.parse(rawJawaban) : rawJawaban;
    if (!Array.isArray(arr)) return 0;
    const unik = new Set();
    for (const item of arr) {
      if (!item) continue;
      const j = item.jawaban;
      const terisi =
        j !== undefined &&
        j !== null &&
        String(j).trim() !== "" &&
        !(Array.isArray(j) && j.length === 0);
      if (terisi && item.id !== undefined) unik.add(String(item.id));
    }
    return unik.size;
  } catch {
    return 0;
  }
}

// GET /guru/ujian/pemantauan?tanggal=YYYY-MM-DD&kelas_id=&mode=semua|berjalan
async function pemantauanUjian(req, res) {
  try {
    const nowWall = new Date(Date.now() + WIB_MS);
    const hariIni = nowWall.toISOString().slice(0, 10);
    const nowWallStr = nowWall.toISOString().slice(0, 19).replace("T", " ");

    const tanggal = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.tanggal || ""))
      ? String(req.query.tanggal)
      : hariIni;
    const kelasId = req.query.kelas_id ? Number(req.query.kelas_id) : null;
    const mode = req.query.mode === "semua" ? "semua" : "berjalan";

    const awalHari = `${tanggal} 00:00:00`;
    const akhirHari = `${tanggal} 23:59:59`;

    // Daftar kelas yang punya ujian sesuai mode (berjalan sekarang vs semua tanggal itu)
    const kelasRows = await q(
      mode === "berjalan"
        ? `SELECT DISTINCT k.id, k.nama_kelas
             FROM ujians u
             JOIN kelas k ON k.id = u.kelas_id
            WHERE u.waktu_mulai <= :nowWallStr AND u.waktu_selesai >= :nowWallStr
            ORDER BY k.nama_kelas ASC`
        : `SELECT DISTINCT k.id, k.nama_kelas
             FROM ujians u
             JOIN kelas k ON k.id = u.kelas_id
            WHERE (DATE(u.waktu_mulai) = :tanggal OR (u.waktu_mulai <= :akhirHari AND u.waktu_selesai >= :awalHari))
            ORDER BY k.nama_kelas ASC`,
      { tanggal, awalHari, akhirHari, nowWallStr }
    );

    // Ambil semua ujian pada tanggal yang dipilih (termasuk yang rentangnya melintasi tanggal itu)
    const ujianRows = await q(
      `SELECT u.id, u.judul_ujian, u.jenis_ujian, u.tipe_ujian, u.status,
              u.kelas_id, k.nama_kelas, u.mapel_id, m.nama_mapel,
              u.teacher_id, t.nama_guru, u.ta_id, u.durasi,
              u.waktu_mulai, u.waktu_selesai, u.is_hirarki, u.urutan,
              IF(JSON_VALID(u.soal), JSON_LENGTH(u.soal), 0) AS jumlah_soal
         FROM ujians u
         LEFT JOIN kelas k ON k.id = u.kelas_id
         LEFT JOIN mapels m ON m.id = u.mapel_id
         LEFT JOIN teachers t ON t.id = u.teacher_id
        WHERE (DATE(u.waktu_mulai) = :tanggal OR (u.waktu_mulai <= :akhirHari AND u.waktu_selesai >= :awalHari))
          ${kelasId ? "AND u.kelas_id = :kelasId" : ""}
        ORDER BY u.waktu_mulai ASC, k.nama_kelas ASC, u.id ASC`,
      { tanggal, awalHari, akhirHari, ...(kelasId ? { kelasId } : {}) }
    );

    // Tentukan status waktu masing-masing ujian terhadap jam WIB saat ini
    const ujianTerproses = ujianRows
      .map((u) => {
        const mulaiStr = u.waktu_mulai
          ? new Date(u.waktu_mulai).toISOString().slice(0, 19).replace("T", " ")
          : null;
        const selesaiStr = u.waktu_selesai
          ? new Date(u.waktu_selesai).toISOString().slice(0, 19).replace("T", " ")
          : null;
        let statusWaktu = "terjadwal";
        if (mulaiStr && selesaiStr) {
          if (nowWallStr >= mulaiStr && nowWallStr <= selesaiStr) statusWaktu = "berjalan";
          else if (nowWallStr > selesaiStr) statusWaktu = "lewat";
          else statusWaktu = "akan_datang";
        }
        return {
          ...u,
          judul_ujian: u.judul_ujian || "-",
          jumlah_soal: Number(u.jumlah_soal || 0),
          waktu_mulai_teks: jamDinding(u.waktu_mulai),
          waktu_selesai_teks: jamDinding(u.waktu_selesai),
          jam_mulai_singkat: jamHHMM(u.waktu_mulai),
          jam_selesai_singkat: jamHHMM(u.waktu_selesai),
          status_waktu: statusWaktu,
        };
      })
      .filter((u) => (mode === "berjalan" ? u.status_waktu === "berjalan" : true));

    const ujianIds = ujianTerproses.map((u) => u.id);
    const pesertaByUjian = new Map();

    if (ujianIds.length > 0) {
      const nilaiRows = await q(
        `SELECT n.id AS nilai_id, n.ujian_id, n.student_id, s.nama_siswa,
                n.status, n.refresh_count, n.waktu_tersisa,
                n.jam_mulai, n.jam_progress, n.jam_submit, n.jawaban
           FROM nilais n
           LEFT JOIN students s ON s.id = n.student_id
          WHERE n.ujian_id IN (:ujianIds)
          ORDER BY FIELD(n.status, 'open', 'progress', 'finish'), s.nama_siswa ASC`,
        { ujianIds }
      );

      for (const n of nilaiRows) {
        const terkunciRefresh =
          n.status === "progress" &&
          n.refresh_count !== null &&
          n.refresh_count !== undefined &&
          Number(n.refresh_count) <= 0;
        const item = {
          nilai_id: n.nilai_id,
          student_id: n.student_id,
          nama_siswa: n.nama_siswa || `Siswa #${n.student_id}`,
          status: n.status || "open",
          refresh_count: n.refresh_count === null || n.refresh_count === undefined ? null : Number(n.refresh_count),
          terkunci_refresh: terkunciRefresh,
          terjawab: hitungTerjawab(n.jawaban),
          waktu_tersisa: n.waktu_tersisa,
          jam_mulai: n.jam_mulai,
          jam_progress: n.jam_progress,
          jam_submit: n.jam_submit,
        };
        if (!pesertaByUjian.has(n.ujian_id)) pesertaByUjian.set(n.ujian_id, []);
        pesertaByUjian.get(n.ujian_id).push(item);
      }
    }

    const ringkasan = {
      total_ujian: 0,
      ujian_berjalan: 0,
      ujian_draft: 0,
      total_peserta: 0,
      belum_mulai: 0,
      sedang_ujian: 0,
      selesai: 0,
      terkunci_refresh: 0,
    };

    const ujianList = ujianTerproses.map((u) => {
      const peserta = pesertaByUjian.get(u.id) || [];
      let belum = 0;
      let sedang = 0;
      let selesai = 0;
      let terkunci = 0;
      for (const p of peserta) {
        if (p.status === "open") belum += 1;
        else if (p.status === "progress") sedang += 1;
        else if (p.status === "finish") selesai += 1;
        if (p.terkunci_refresh) terkunci += 1;
      }

      ringkasan.total_ujian += 1;
      if (u.status_waktu === "berjalan") ringkasan.ujian_berjalan += 1;
      if (u.status === "draft") ringkasan.ujian_draft += 1;
      ringkasan.total_peserta += peserta.length;
      ringkasan.belum_mulai += belum;
      ringkasan.sedang_ujian += sedang;
      ringkasan.selesai += selesai;
      ringkasan.terkunci_refresh += terkunci;

      return {
        ...u,
        rekap: {
          total: peserta.length,
          belum_mulai: belum,
          sedang_ujian: sedang,
          selesai,
          terkunci_refresh: terkunci,
        },
        peserta,
      };
    });

    // Urutkan: yang sedang berjalan dulu, lalu akan datang, lalu lewat
    const prioritasWaktu = { berjalan: 0, akan_datang: 1, terjadwal: 2, lewat: 3 };
    ujianList.sort((a, b) => {
      const pa = prioritasWaktu[a.status_waktu] ?? 9;
      const pb = prioritasWaktu[b.status_waktu] ?? 9;
      if (pa !== pb) return pa - pb;
      return String(a.waktu_mulai_teks || "").localeCompare(String(b.waktu_mulai_teks || ""));
    });

    return res.json({
      status: "Success",
      tanggal,
      waktu_server_wib: nowWallStr,
      kelas_tersedia: kelasRows,
      ringkasan,
      ujian: ujianList,
    });
  } catch (err) {
    appLogger.error("PEMANTAUAN_UJIAN_ERROR", {
      userId: req.id || undefined,
      message: err?.message,
      stack: err?.stack,
    });
    return res.status(500).json({ status: "Fail", msg: "Gagal memuat pemantauan ujian" });
  }
}

module.exports = { pemantauanUjian };
