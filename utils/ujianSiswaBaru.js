// Siswa yang masuk kelas SETELAH ujian dibuka tidak ikut mendapat baris nilai
// (baris nilai dibuat sekali saat ujian dibuka, lihat UjianController.createPenilaian).
// Fungsi ini menambahkan baris nilai untuk ujian kelas tujuan yang sudah dibuka
// dan belum lewat waktu selesainya.
const { Op } = require("sequelize");
const models = require("../models");

// waktu_mulai/waktu_selesai ujian disimpan sebagai jam dinding WIB (berlabel UTC)
const WIB_MS = 7 * 60 * 60 * 1000;

function parseAkses(v) {
  try {
    const arr = typeof v === "string" ? JSON.parse(v) : v;
    return Array.isArray(arr) ? arr.map(Number).filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}

// return: jumlah baris nilai yang dibuat
async function tambahUjianBerjalan({ student_id, kelas_id, transaction, now = new Date() }) {
  const jamDindingSekarang = new Date(now.getTime() + WIB_MS);
  const ujianList = await models.ujian.findAll({
    where: {
      kelas_id,
      status: { [Op.ne]: "draft" },
      waktu_selesai: { [Op.gte]: jamDindingSekarang },
    },
    transaction,
  });
  if (!ujianList.length) return 0;

  const sudahAda = new Set(
    (
      await models.nilai.findAll({
        where: { student_id, ujian_id: ujianList.map((u) => u.id) },
        attributes: ["ujian_id"],
        transaction,
      })
    ).map((r) => Number(r.ujian_id))
  );

  const baris = ujianList
    .filter((u) => !sudahAda.has(Number(u.id)))
    .filter((u) => {
      // student_access berisi daftar siswa tertentu -> hanya untuk mereka
      const akses = parseAkses(u.student_access);
      return !akses.length || akses.includes(Number(student_id));
    })
    .map((u) => ({
      ujian_id: u.id,
      mapel_id: u.mapel_id,
      kelas_id: u.kelas_id,
      jenis_ujian: u.jenis_ujian,
      urutan: Number(u.is_hirarki) === 1 ? u.urutan : 0,
      exam_result: 0,
      teacher_id: u.teacher_id,
      student_id,
      waktu_tersisa: u.durasi,
      ta_id: u.ta_id,
      status: "open",
    }));
  if (baris.length) await models.nilai.bulkCreate(baris, { transaction });
  return baris.length;
}

module.exports = { tambahUjianBerjalan };
