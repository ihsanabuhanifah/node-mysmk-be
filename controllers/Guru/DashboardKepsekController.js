// Dashboard Kepala Sekolah: kesiapan, pelaksanaan & hasil asesmen (hanya baca).
// Sumber data: ujians + nilais (satu-satunya data akademik yang aktif dipakai).
//
// Catatan waktu: waktu_mulai/waktu_selesai ujian disimpan sebagai JAM DINDING WIB berlabel UTC
// (lihat Santri/ExamController). Maka "sekarang" dibandingkan dengan now + 7 jam,
// dan waktu dikirim ke FE sebagai teks "YYYY-MM-DD HH:mm" apa adanya.
const { sequelize } = require("../../models");
const { QueryTypes } = require("sequelize");
const { KKM } = require("../../utils/penilaianUjian");

const WIB_MS = 7 * 3600 * 1000;

// Akun (users.id) yang tidak ditampilkan di Kinerja Guru. Atur lewat .env:
//   KINERJA_GURU_HIDDEN_USER_IDS=4      (default "4" = Ihsan Santana Wibawa)
const HIDDEN_GURU_USER_IDS = String(process.env.KINERJA_GURU_HIDDEN_USER_IDS ?? "4")
  .split(",")
  .map((x) => Number(x.trim()))
  .filter((x) => Number.isFinite(x) && x > 0);
const q = (sql, replacements = {}) =>
  sequelize.query(sql, { type: QueryTypes.SELECT, replacements });

const jamDinding = (d) => (d ? new Date(d).toISOString().slice(0, 16).replace("T", " ") : null);
const angka = (v) => (v === null || v === undefined ? 0 : Number(v));
const bulat = (v) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);

// Nilai yang berlaku untuk satu baris nilais:
//  - exam_result = nilai akhir yang diisi guru di rekap (0/NULL = belum diisi), bila ada dipakai;
//  - selain itu skor TERAKHIR di kolom exam (riwayat percobaan, mis. "[58,82]" = 82 setelah remedial).
// Data lama hanya menyimpan skor di kolom exam, sehingga exam_result-nya 0.
const NILAI = `COALESCE(NULLIF(n.exam_result, 0),
  IF(JSON_VALID(n.exam) AND JSON_LENGTH(n.exam) > 0,
     CAST(JSON_UNQUOTE(JSON_EXTRACT(n.exam, '$[last]')) AS DECIMAL(5,2)), n.exam_result))`;

// Nilai dianggap "sudah final" bila selesai dan tidak ada essay/live coding yang belum diberi poin
const SELESAI_FINAL = `n.status = 'finish' AND (n.keterangan IS NULL OR n.keterangan NOT LIKE '%belum diberikan point%')`;

// GET /guru/dashboard-kepsek?jenis=pas&ta_id=6
async function dashboardKepsek(req, res) {
  try {
    const ta = req.query.ta_id
      ? (await q(`SELECT id, nama_tahun_ajaran FROM ta WHERE id = :id`, { id: req.query.ta_id }))[0]
      : (await q(`SELECT id, nama_tahun_ajaran FROM ta ORDER BY nama_tahun_ajaran DESC LIMIT 1`))[0];
    if (!ta) return res.status(422).json({ status: "fail", msg: "Tahun ajaran tidak ditemukan" });

    const taTersedia = (
      await q(
        `SELECT t.id, t.nama_tahun_ajaran, COUNT(u.id) AS jumlah
           FROM ta t JOIN ujians u ON u.ta_id = t.id
          GROUP BY t.id, t.nama_tahun_ajaran
          ORDER BY t.nama_tahun_ajaran DESC`
      )
    ).map((r) => ({ id: r.id, nama: r.nama_tahun_ajaran, jumlah: Number(r.jumlah) }));

    const jenisTersedia = (
      await q(
        `SELECT jenis_ujian, COUNT(*) AS jumlah FROM ujians WHERE ta_id = :ta
          GROUP BY jenis_ujian ORDER BY jumlah DESC`,
        { ta: ta.id }
      )
    ).map((r) => ({ jenis: r.jenis_ujian, jumlah: Number(r.jumlah) }));
    const jenis = String(req.query.jenis || jenisTersedia[0]?.jenis || "pas");

    const nowWall = new Date(Date.now() + WIB_MS);
    const hariIni = nowWall.toISOString().slice(0, 10);

    // ---- Ujian + agregat nilai per ujian ----
    const ujianRows = await q(
      `SELECT u.id, u.judul_ujian, u.status, u.kelas_id, k.nama_kelas, u.mapel_id, m.nama_mapel,
              u.teacher_id, t.nama_guru, u.waktu_mulai, u.waktu_selesai, u.durasi,
              IF(JSON_VALID(u.soal), JSON_LENGTH(u.soal), 0) AS jumlah_soal,
              COUNT(n.id) AS peserta,
              SUM(n.status = 'finish') AS selesai,
              SUM(n.status = 'progress') AS mengerjakan,
              SUM(n.status = 'open') AS belum_mulai,
              SUM(n.status = 'locked') AS terkunci,
              SUM(n.status = 'finish' AND n.keterangan LIKE '%belum diberikan point%') AS belum_dinilai,
              AVG(CASE WHEN ${SELESAI_FINAL} THEN ${NILAI} END) AS rata_rata,
              SUM(${SELESAI_FINAL}) AS dinilai,
              SUM(${SELESAI_FINAL} AND ${NILAI} < :kkm) AS bawah_kkm,
              SUM(n.remidial_count = 1) AS remedial,
              SUM(n.remidial_count = 1 AND n.status = 'finish') AS remedial_selesai,
              SUM(${SELESAI_FINAL} AND ${NILAI} < :kkm AND COALESCE(n.remidial_count, 0) = 0) AS perlu_remedial
         FROM ujians u
         LEFT JOIN kelas k ON k.id = u.kelas_id
         LEFT JOIN mapels m ON m.id = u.mapel_id
         LEFT JOIN teachers t ON t.id = u.teacher_id
         LEFT JOIN nilais n ON n.ujian_id = u.id
        WHERE u.ta_id = :ta AND u.jenis_ujian = :jenis
        GROUP BY u.id
        ORDER BY u.waktu_mulai ASC`,
      { ta: ta.id, jenis, kkm: KKM }
    );

    const ujian = ujianRows.map((u) => {
      const mulai = u.waktu_mulai ? new Date(u.waktu_mulai) : null;
      const selesaiW = u.waktu_selesai ? new Date(u.waktu_selesai) : null;
      let waktu = "terjadwal";
      if (mulai && selesaiW) {
        if (nowWall >= mulai && nowWall <= selesaiW) waktu = "berjalan";
        else if (nowWall > selesaiW) waktu = "lewat";
        else if (jamDinding(mulai).slice(0, 10) === hariIni) waktu = "hari_ini";
      }
      return {
        id: u.id,
        judul: u.judul_ujian,
        status: u.status, // draft | open | ...
        waktu, // terjadwal | hari_ini | berjalan | lewat
        kelas_id: u.kelas_id,
        nama_kelas: u.nama_kelas,
        mapel: u.nama_mapel,
        teacher_id: u.teacher_id,
        guru: u.nama_guru,
        mulai: jamDinding(u.waktu_mulai),
        selesai: jamDinding(u.waktu_selesai),
        durasi: u.durasi,
        jumlah_soal: angka(u.jumlah_soal),
        peserta: angka(u.peserta),
        siswa_selesai: angka(u.selesai),
        mengerjakan: angka(u.mengerjakan),
        belum_mulai: angka(u.belum_mulai),
        terkunci: angka(u.terkunci),
        belum_dinilai: angka(u.belum_dinilai),
        dinilai: angka(u.dinilai),
        rata_rata: bulat(u.rata_rata),
        bawah_kkm: angka(u.bawah_kkm),
        remedial: angka(u.remedial),
        remedial_selesai: angka(u.remedial_selesai),
        perlu_remedial: angka(u.perlu_remedial),
      };
    });

    // ---- Kesiapan per kelas (kelas yang punya siswa aktif) ----
    const kelasAktif = await q(
      `SELECT k.id, k.nama_kelas, COUNT(*) AS siswa
         FROM kelas_students ks JOIN kelas k ON k.id = ks.kelas_id
        WHERE ks.status = 1
        GROUP BY k.id, k.nama_kelas
        ORDER BY k.nama_kelas`
    );
    const perKelas = new Map(
      kelasAktif.map((k) => [Number(k.id), { id: Number(k.id), nama_kelas: k.nama_kelas, siswa: Number(k.siswa), ujian: [] }])
    );
    ujian.forEach((u) => {
      const id = Number(u.kelas_id);
      if (!perKelas.has(id)) perKelas.set(id, { id, nama_kelas: u.nama_kelas || "-", siswa: null, ujian: [] });
      perKelas.get(id).ujian.push(u);
    });
    const kelas = Array.from(perKelas.values())
      .map((k) => ({
        ...k,
        jumlah_ujian: k.ujian.length,
        draft: k.ujian.filter((u) => u.status === "draft").length,
        dibuka: k.ujian.filter((u) => u.status !== "draft").length,
      }))
      // kelas tanpa ujian / paling sedikit ujian di atas
      .sort((a, b) => a.jumlah_ujian - b.jumlah_ujian || String(a.nama_kelas).localeCompare(b.nama_kelas));

    // ---- Hasil per mapel ----
    const perMapel = new Map();
    ujian.forEach((u) => {
      const key = u.mapel || "-";
      const cur = perMapel.get(key) || { mapel: key, ujian: 0, dinilai: 0, total_nilai: 0, bawah_kkm: 0, belum_dinilai: 0, remedial: 0, remedial_selesai: 0, perlu_remedial: 0 };
      cur.ujian += 1;
      cur.dinilai += u.dinilai;
      cur.total_nilai += (u.rata_rata || 0) * u.dinilai;
      cur.bawah_kkm += u.bawah_kkm;
      cur.belum_dinilai += u.belum_dinilai;
      cur.remedial += u.remedial;
      cur.remedial_selesai += u.remedial_selesai;
      cur.perlu_remedial += u.perlu_remedial;
      perMapel.set(key, cur);
    });
    const hasilMapel = Array.from(perMapel.values())
      .map((m) => ({
        mapel: m.mapel,
        ujian: m.ujian,
        dinilai: m.dinilai,
        rata_rata: m.dinilai ? bulat(m.total_nilai / m.dinilai) : null,
        bawah_kkm: m.bawah_kkm,
        persen_bawah_kkm: m.dinilai ? bulat((m.bawah_kkm / m.dinilai) * 100) : null,
        belum_dinilai: m.belum_dinilai,
        remedial: m.remedial,
        remedial_selesai: m.remedial_selesai,
        perlu_remedial: m.perlu_remedial,
      }))
      .sort((a, b) => (b.persen_bawah_kkm ?? -1) - (a.persen_bawah_kkm ?? -1));

    // ---- Siswa perlu perhatian: di bawah KKM pada >= 2 ujian ----
    const perhatian = (
      await q(
        `SELECT s.id, s.nama_siswa, k.nama_kelas,
                COUNT(*) AS jumlah_bawah_kkm,
                ROUND(AVG(${NILAI}), 1) AS rata_rata,
                GROUP_CONCAT(DISTINCT m.nama_mapel ORDER BY m.nama_mapel SEPARATOR ', ') AS mapel
           FROM nilais n
           JOIN ujians u ON u.id = n.ujian_id
           JOIN students s ON s.id = n.student_id
           LEFT JOIN kelas k ON k.id = n.kelas_id
           LEFT JOIN mapels m ON m.id = u.mapel_id
          WHERE u.ta_id = :ta AND u.jenis_ujian = :jenis AND ${SELESAI_FINAL} AND ${NILAI} < :kkm
          GROUP BY s.id, s.nama_siswa, k.nama_kelas
         HAVING COUNT(*) >= 2
          ORDER BY jumlah_bawah_kkm DESC, rata_rata ASC
          LIMIT 50`,
        { ta: ta.id, jenis, kkm: KKM }
      )
    ).map((r) => ({ ...r, jumlah_bawah_kkm: Number(r.jumlah_bawah_kkm), rata_rata: bulat(r.rata_rata) }));

    // ---- Siswa dengan rata-rata nilai tertinggi (nilai final) ----
    const terbaikSemua = (
      await q(
        `SELECT s.id, s.nama_siswa, k.nama_kelas,
                COUNT(*) AS jumlah_ujian,
                ROUND(AVG(${NILAI}), 1) AS rata_rata,
                MAX(${NILAI}) AS tertinggi,
                SUM(${NILAI} >= :kkm) AS lulus_kkm
           FROM nilais n
           JOIN ujians u ON u.id = n.ujian_id
           JOIN students s ON s.id = n.student_id
           LEFT JOIN kelas k ON k.id = n.kelas_id
          WHERE u.ta_id = :ta AND u.jenis_ujian = :jenis AND ${SELESAI_FINAL}
          GROUP BY s.id, s.nama_siswa, k.nama_kelas
          ORDER BY rata_rata DESC, jumlah_ujian DESC, s.nama_siswa`,
        { ta: ta.id, jenis, kkm: KKM }
      )
    ).map((r) => ({
      ...r,
      jumlah_ujian: Number(r.jumlah_ujian),
      rata_rata: bulat(r.rata_rata),
      tertinggi: bulat(r.tertinggi),
      lulus_kkm: Number(r.lulus_kkm),
    }));
    // Adil: hanya siswa yang mengikuti minimal separuh dari jumlah ujian terbanyak
    const minUjianTerbaik = Math.max(1, Math.ceil(Math.max(0, ...terbaikSemua.map((t) => t.jumlah_ujian)) / 2));
    const terbaik = terbaikSemua.filter((t) => t.jumlah_ujian >= minUjianTerbaik).slice(0, 10);

    // ---- Sebaran nilai final ----
    const [sb] = await q(
      `SELECT SUM(${NILAI} >= 90) AS a,
              SUM(${NILAI} >= 80 AND ${NILAI} < 90) AS b,
              SUM(${NILAI} >= :kkm AND ${NILAI} < 80) AS c,
              SUM(${NILAI} >= 60 AND ${NILAI} < :kkm) AS d,
              SUM(${NILAI} < 60) AS e
         FROM nilais n JOIN ujians u ON u.id = n.ujian_id
        WHERE u.ta_id = :ta AND u.jenis_ujian = :jenis AND ${SELESAI_FINAL}`,
      { ta: ta.id, jenis, kkm: KKM }
    );
    const sebaran = [
      { rentang: "90–100", jumlah: angka(sb?.a), lulus: true },
      { rentang: "80–89", jumlah: angka(sb?.b), lulus: true },
      { rentang: `${KKM}–79`, jumlah: angka(sb?.c), lulus: true },
      { rentang: `60–${KKM - 1}`, jumlah: angka(sb?.d), lulus: false },
      { rentang: "< 60", jumlah: angka(sb?.e), lulus: false },
    ];

    // ---- Kinerja guru: ujian dibuat, draft, belum dinilai, aktivitas bank soal ----
    const guruRows = await q(
      `SELECT t.id, t.nama_guru,
              (SELECT COUNT(*) FROM bank_soals b WHERE b.teacher_id = t.id
                  AND b.created_at >= NOW() - INTERVAL 30 DAY) AS soal_30_hari,
              (SELECT COUNT(*) FROM bank_soals b WHERE b.teacher_id = t.id) AS soal_total,
              (SELECT CAST(MAX(b.created_at) AS CHAR) FROM bank_soals b WHERE b.teacher_id = t.id) AS soal_terakhir
         FROM teachers t
        WHERE t.status = 'active'
          AND (t.user_id IS NULL OR t.user_id NOT IN (:tersembunyi))`,
      { tersembunyi: HIDDEN_GURU_USER_IDS.length ? HIDDEN_GURU_USER_IDS : [0] }
    );
    const guru = guruRows
      .map((g) => {
        const milik = ujian.filter((u) => Number(u.teacher_id) === Number(g.id));
        return {
          id: g.id,
          nama_guru: g.nama_guru,
          ujian: milik.length,
          draft: milik.filter((u) => u.status === "draft").length,
          dibuka: milik.filter((u) => u.status !== "draft").length,
          kelas: [...new Set(milik.map((u) => u.nama_kelas))].length,
          belum_dinilai: milik.reduce((a, u) => a + u.belum_dinilai, 0),
          soal_30_hari: angka(g.soal_30_hari),
          soal_total: angka(g.soal_total),
          soal_terakhir: g.soal_terakhir ? String(g.soal_terakhir).slice(0, 10) : null,
        };
      })
      .sort((a, b) => b.ujian - a.ujian || b.soal_30_hari - a.soal_30_hari || String(a.nama_guru).localeCompare(b.nama_guru));

    const sum = (f) => ujian.reduce((a, u) => a + f(u), 0);
    const ringkasan = {
      ujian: ujian.length,
      draft: ujian.filter((u) => u.status === "draft").length,
      dibuka: ujian.filter((u) => u.status !== "draft").length,
      kelas_aktif: kelasAktif.length,
      kelas_tanpa_ujian: kelas.filter((k) => k.siswa && k.jumlah_ujian === 0).length,
      berjalan: ujian.filter((u) => u.waktu === "berjalan").length,
      hari_ini: ujian.filter((u) => u.waktu === "hari_ini" || u.waktu === "berjalan").length,
      belum_dinilai: sum((u) => u.belum_dinilai),
      remedial: sum((u) => u.remedial),
      remedial_selesai: sum((u) => u.remedial_selesai),
      perlu_remedial: sum((u) => u.perlu_remedial),
      rata_rata: (() => {
        const n = sum((u) => u.dinilai);
        return n ? bulat(sum((u) => (u.rata_rata || 0) * u.dinilai) / n) : null;
      })(),
      guru_aktif: guru.length,
      guru_membuat_ujian: guru.filter((g) => g.ujian > 0).length,
      dinilai: sum((u) => u.dinilai),
      bawah_kkm: sum((u) => u.bawah_kkm),
    };

    return res.json({
      status: "Success",
      data: {
        sekarang: jamDinding(nowWall),
        ta,
        taTersedia,
        jenis,
        jenisTersedia,
        kkm: KKM,
        ringkasan,
        kelas,
        pelaksanaan: ujian.filter((u) => ["berjalan", "hari_ini"].includes(u.waktu) || u.belum_dinilai > 0),
        hasilMapel,
        perhatian,
        terbaik,
        minUjianTerbaik,
        sebaran,
        guru,
      },
    });
  } catch (err) {
    console.log(err);
    return res.status(500).json({ status: "Fail", msg: "Gagal memuat dashboard kepala sekolah" });
  }
}

module.exports = { dashboardKepsek };
