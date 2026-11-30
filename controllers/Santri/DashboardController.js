// Dashboard siswa: ujian yang harus dikerjakan, ringkasan nilai tahun ajaran terakhir,
// hal yang perlu perhatian, dan nilai terbaru. Semua dari tabel nilais + ujians.
const { QueryTypes } = require("sequelize");
const models = require("../../models");
const { RESPONSE_API } = require("../../utils/response");
const response = new RESPONSE_API();

const KKM = 75;
const ESSAY_BELUM_DINILAI = "belum diberikan point";
// waktu_mulai/waktu_selesai ujian = jam dinding WIB berlabel UTC -> bandingkan dengan "sekarang" WIB
const WIB_MS = 7 * 60 * 60 * 1000;

const parseSkor = (exam) => {
  try {
    const r = typeof exam === "string" ? JSON.parse(exam) : exam;
    return Array.isArray(r) ? r.map(Number).filter((n) => Number.isFinite(n)) : [];
  } catch (e) {
    return [];
  }
};
// Nilai yang berlaku: Nilai Akhir guru bila sudah diisi, selain itu skor percobaan terakhir
const nilaiBerlaku = (row) => {
  const akhir = Number(row.exam_result);
  if (akhir > 0) return akhir;
  const r = parseSkor(row.exam);
  return r.length ? r[r.length - 1] : null;
};
const bulat = (n) => Math.round(n * 100) / 100;

const dashboardSiswa = response.requestResponse(async (req) => {
  const rows = await models.sequelize.query(
    `SELECT n.id, n.status, n.exam, n.exam_result, n.is_lulus, n.remidial_count, n.keterangan,
            n.mapel_id, n.ta_id, n.jam_submit, n.updated_at,
            u.id AS ujian_id, u.judul_ujian, u.jenis_ujian, u.waktu_mulai, u.waktu_selesai,
            u.durasi, u.is_hirarki, u.urutan,
            m.nama_mapel, t.nama_guru, ta.nama_tahun_ajaran
       FROM nilais n
       JOIN ujians u ON u.id = n.ujian_id
       LEFT JOIN mapels m ON m.id = n.mapel_id
       LEFT JOIN teachers t ON t.id = n.teacher_id
       LEFT JOIN ta ON ta.id = n.ta_id
      WHERE n.student_id = :sid`,
    { type: QueryTypes.SELECT, replacements: { sid: req.student_id } }
  );

  const sekarang = new Date(Date.now() + WIB_MS);
  const ringkasUjian = (r) => ({
    id: r.id,
    ujian_id: r.ujian_id,
    judul_ujian: r.judul_ujian,
    jenis_ujian: r.jenis_ujian,
    nama_mapel: r.nama_mapel,
    nama_guru: r.nama_guru,
    waktu_mulai: r.waktu_mulai,
    waktu_selesai: r.waktu_selesai,
    durasi: r.durasi,
    urutan: r.is_hirarki ? r.urutan : null,
  });

  // Ujian bertingkat terkunci bila tahap sebelumnya (mapel & TA sama) belum selesai
  const terkunci = (r) => {
    if (!r.is_hirarki || Number(r.urutan) <= 1) return false;
    const sebelum = rows.find(
      (x) => x.is_hirarki && x.mapel_id === r.mapel_id && x.ta_id === r.ta_id && Number(x.urutan) === Number(r.urutan) - 1
    );
    return !sebelum || sebelum.status !== "finish";
  };

  // Tahun ajaran terbaru milik siswa; remedial/terkunci lama dari TA sebelumnya tidak ditampilkan
  const taAktif = rows.reduce((max, r) => (Number(r.ta_id) > Number(max || 0) ? r.ta_id : max), null);

  const harusDikerjakan = [];
  const segera = [];
  const ujianTerkunci = [];
  const remedial = [];
  for (const r of rows) {
    if (r.status === "finish") continue;
    const isRemedial = Number(r.remidial_count) === 1;
    const mulai = new Date(r.waktu_mulai);
    const selesai = new Date(r.waktu_selesai);
    const berjalan = r.status === "progress";
    if (isRemedial && r.ta_id !== taAktif) continue;
    if (terkunci(r)) {
      if (r.ta_id === taAktif) ujianTerkunci.push(ringkasUjian(r));
    } else if (isRemedial) {
      remedial.push(ringkasUjian(r)); // remedial tidak dibatasi jendela waktu
    } else if (berjalan || (sekarang >= mulai && sekarang <= selesai)) {
      harusDikerjakan.push({ ...ringkasUjian(r), sedang_dikerjakan: berjalan });
    } else if (sekarang < mulai) {
      segera.push(ringkasUjian(r));
    }
    // jendela sudah lewat & tidak dikerjakan -> tidak ditampilkan
  }
  harusDikerjakan.sort((a, b) => new Date(a.waktu_selesai) - new Date(b.waktu_selesai));
  segera.sort((a, b) => new Date(a.waktu_mulai) - new Date(b.waktu_mulai));

  // Ringkasan: tahun ajaran terakhir yang punya nilai
  const selesai = rows.filter((r) => r.status === "finish");
  const taTerakhir = selesai.reduce((max, r) => (Number(r.ta_id) > Number(max || 0) ? r.ta_id : max), null);
  const selesaiTa = selesai.filter((r) => r.ta_id === taTerakhir);
  const essayMenunggu = selesaiTa.filter((r) => String(r.keterangan || "").includes(ESSAY_BELUM_DINILAI));
  const bernilai = selesaiTa
    .filter((r) => !String(r.keterangan || "").includes(ESSAY_BELUM_DINILAI))
    .map((r) => ({ r, nilai: nilaiBerlaku(r) }))
    .filter((x) => x.nilai !== null);
  const rata = bernilai.length ? bulat(bernilai.reduce((s, x) => s + x.nilai, 0) / bernilai.length) : null;
  const dibawahKkm = bernilai.filter((x) => x.nilai < KKM).length;

  // Rata-rata per mapel (TA terakhir) untuk grafik
  const perMapel = {};
  for (const { r, nilai } of bernilai) {
    const k = r.nama_mapel || `Mapel ${r.mapel_id}`;
    (perMapel[k] = perMapel[k] || []).push(nilai);
  }
  const nilaiPerMapel = Object.entries(perMapel)
    .map(([nama_mapel, arr]) => ({ nama_mapel, rata: bulat(arr.reduce((s, n) => s + n, 0) / arr.length), jumlah: arr.length }))
    .sort((a, b) => a.rata - b.rata);

  const waktuSelesaiKerja = (r) => new Date(r.jam_submit || r.updated_at).getTime();
  const nilaiTerbaru = [...selesai]
    .sort((a, b) => waktuSelesaiKerja(b) - waktuSelesaiKerja(a))
    .slice(0, 5)
    .map((r) => {
      const essay = String(r.keterangan || "").includes(ESSAY_BELUM_DINILAI);
      const nilai = essay ? null : nilaiBerlaku(r);
      return {
        ...ringkasUjian(r),
        nilai,
        riwayat: parseSkor(r.exam),
        menunggu_essay: essay,
        lulus: nilai === null ? null : nilai >= KKM,
        selesai_pada: r.jam_submit || r.updated_at,
      };
    });

  return {
    msg: "Berhasil",
    data: {
      kkm: KKM,
      tahun_ajaran: selesaiTa[0]?.nama_tahun_ajaran || null,
      ringkasan: {
        rata_rata: rata,
        ujian_selesai: selesaiTa.length,
        dibawah_kkm: dibawahKkm,
        remedial: remedial.length,
      },
      harus_dikerjakan: harusDikerjakan,
      segera_dibuka: segera.slice(0, 5),
      perhatian: {
        remedial,
        essay_menunggu: essayMenunggu.map(ringkasUjian),
        terkunci: ujianTerkunci,
      },
      nilai_terbaru: nilaiTerbaru,
      nilai_per_mapel: nilaiPerMapel,
    },
  };
});

module.exports = { dashboardSiswa };
