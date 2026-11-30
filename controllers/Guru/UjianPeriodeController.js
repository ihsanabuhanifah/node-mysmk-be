// Daftar ujian asesmen (PAS / PTS / US) SEMUA guru dalam satu periode tanggal.
// GET /guru/ujian/periode?mulai=YYYY-MM-DD&selesai=YYYY-MM-DD&jenis=pas,pts,us
//
// waktu_mulai disimpan sebagai JAM DINDING WIB berlabel UTC (lihat Santri/ExamController),
// jadi batas tanggal dibentuk sebagai "YYYY-MM-DDT00:00:00Z" dan waktu dikirim apa adanya.
const { sequelize } = require("../../models");
const { QueryTypes } = require("sequelize");

const JENIS_ASESMEN = ["pas", "pts", "us"];
const MAKS_HARI = 366;
const MAKS_BARIS = 1000;
const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/;

const jamDinding = (d) => (d ? new Date(d).toISOString().slice(0, 16).replace("T", " ") : null);
const angka = (v) => (v === null || v === undefined ? 0 : Number(v));

async function listUjianPeriode(req, res) {
  try {
    const { mulai, selesai } = req.query;
    if (!POLA_TANGGAL.test(mulai || "") || !POLA_TANGGAL.test(selesai || "")) {
      return res.status(422).json({ status: "Fail", msg: "Periode wajib diisi (format YYYY-MM-DD)" });
    }
    const dari = new Date(`${mulai}T00:00:00Z`);
    const sampai = new Date(`${selesai}T00:00:00Z`);
    sampai.setUTCDate(sampai.getUTCDate() + 1); // tanggal selesai ikut dihitung
    if (isNaN(dari) || isNaN(sampai) || sampai <= dari) {
      return res.status(422).json({ status: "Fail", msg: "Tanggal selesai harus sama atau setelah tanggal mulai" });
    }
    if ((sampai - dari) / 86400000 > MAKS_HARI) {
      return res.status(422).json({ status: "Fail", msg: `Periode maksimal ${MAKS_HARI} hari` });
    }

    const jenis = String(req.query.jenis || JENIS_ASESMEN.join(","))
      .split(",")
      .map((j) => j.trim().toLowerCase())
      .filter((j) => JENIS_ASESMEN.includes(j));
    if (!jenis.length) return res.status(422).json({ status: "Fail", msg: "Jenis ujian tidak valid" });

    const rows = await sequelize.query(
      `SELECT u.id, u.judul_ujian, u.jenis_ujian, u.status, u.durasi, u.waktu_mulai, u.waktu_selesai,
              u.kelas_id, k.nama_kelas, u.mapel_id, m.nama_mapel, u.teacher_id, t.nama_guru,
              IF(JSON_VALID(u.soal), JSON_LENGTH(u.soal), 0) AS jumlah_soal,
              COUNT(n.id) AS peserta,
              SUM(n.status = 'finish') AS selesai,
              SUM(n.status = 'progress') AS mengerjakan
         FROM ujians u
         LEFT JOIN kelas k ON k.id = u.kelas_id
         LEFT JOIN mapels m ON m.id = u.mapel_id
         LEFT JOIN teachers t ON t.id = u.teacher_id
         LEFT JOIN nilais n ON n.ujian_id = u.id
        WHERE u.jenis_ujian IN (:jenis)
          AND u.waktu_mulai >= :dari AND u.waktu_mulai < :sampai
        GROUP BY u.id
        ORDER BY u.waktu_mulai ASC, k.nama_kelas ASC
        LIMIT ${MAKS_BARIS + 1}`,
      { type: QueryTypes.SELECT, replacements: { jenis, dari, sampai } }
    );

    const terpotong = rows.length > MAKS_BARIS;
    const sekarang = new Date(Date.now() + 7 * 3600 * 1000); // jam dinding WIB
    const data = rows.slice(0, MAKS_BARIS).map((u) => {
      const m = u.waktu_mulai ? new Date(u.waktu_mulai) : null;
      const s = u.waktu_selesai ? new Date(u.waktu_selesai) : null;
      let waktu = "terjadwal";
      if (m && s) {
        if (sekarang >= m && sekarang <= s) waktu = "berjalan";
        else if (sekarang > s) waktu = "lewat";
      }
      return {
        id: u.id,
        judul: u.judul_ujian,
        jenis: u.jenis_ujian,
        status: u.status,
        waktu,
        durasi: u.durasi,
        mulai: jamDinding(u.waktu_mulai),
        selesai: jamDinding(u.waktu_selesai),
        kelas_id: u.kelas_id,
        nama_kelas: u.nama_kelas,
        mapel_id: u.mapel_id,
        mapel: u.nama_mapel,
        teacher_id: u.teacher_id,
        guru: u.nama_guru,
        jumlah_soal: angka(u.jumlah_soal),
        peserta: angka(u.peserta),
        siswa_selesai: angka(u.selesai),
        mengerjakan: angka(u.mengerjakan),
      };
    });

    return res.json({ status: "Success", data, terpotong, maks: MAKS_BARIS });
  } catch (err) {
    console.log(err);
    return res.status(500).json({ status: "Fail", msg: "Gagal memuat daftar ujian" });
  }
}

module.exports = { listUjianPeriode };
