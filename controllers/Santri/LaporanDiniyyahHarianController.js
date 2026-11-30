const LaporanDiniyyahModel = require("../../models").laporan_diniyyah_harian;
const { RESPONSE_API } = require("../../utils/response");
const StudentModel = require("../../models").student;
const { checkQuery } = require("../../utils/format");
const { Op } = require("sequelize");
const dayjs = require("dayjs");
const response = new RESPONSE_API();

const LaporanHarianPklModel = require("../../models").laporan_harian_pkl;

// Kolom yang boleh diisi siswa
const KOLOM_DINIYYAH = [
  "dzikir_pagi",
  "dzikir_petang",
  "sholat_shubuh",
  "sholat_dzuhur",
  "sholat_ashar",
  "sholat_magrib",
  "sholat_isya",
  "dari_surat",
  "sampai_surat",
  "dari_ayat",
  "sampai_ayat",
];
const ambilKolom = (body) =>
  Object.fromEntries(KOLOM_DINIYYAH.filter((k) => body?.[k] !== undefined).map((k) => [k, body[k]]));
const hariIni = () => dayjs(new Date()).format("YYYY-MM-DD");

const createLaporanDiniyyah = response.requestResponse(async (req, res) => {
  const today = hariIni();
  // laporan harian induk harus milik siswa ini & hari ini
  const induk = await LaporanHarianPklModel.findOne({
    where: { id: req.body?.laporan_harian_pkl_id, student_id: req.student_id },
  });
  if (!induk) return { statusCode: 422, msg: "Laporan harian tidak ditemukan" };
  if (induk.tanggal !== today) return { statusCode: 422, msg: "Laporan diniyyah hanya bisa diisi di hari yang sama" };

  const existingLaporan = await LaporanDiniyyahModel.findOne({
    where: {
      student_id: req.student_id,
      tanggal: today,
    },
  });
  if (existingLaporan) {
    return { statusCode: 422, msg: "Laporan diniyyah hari ini sudah dibuat. Silakan perbarui yang ada." };
  }
  const laporanDiniyyahHarian = await LaporanDiniyyahModel.create({
    ...ambilKolom(req.body),
    laporan_harian_pkl_id: induk.id,
    student_id: req.student_id,
    tanggal: today,
  });
  return {
    statusCode: 201,
    msg: "Laporan diniyyah berhasil disimpan",
    data: laporanDiniyyahHarian,
  };
});
const laporanDiniyyahList = response.requestResponse(async (req, res) => {
  const { page, pageSize, dariTanggal, sampaiTanggal } = req.query;
  const { count, rows } = await LaporanDiniyyahModel.findAndCountAll({
    where: {
      student_id: req.student_id,
      ...(checkQuery(dariTanggal) && {
        tanggal: { [Op.between]: [dariTanggal, sampaiTanggal] },
      }),
    },
    order: [["tanggal", "desc"]],
    limit: pageSize,
    offset: page,
    include: [
      {
        require: true,
        as: "siswa",
        model: StudentModel,
      },
    ],
  });

  return {
    message: "Berhasil",
    data: rows,
    page: req.page,
    pageSize: pageSize,
  };
});

const updateLaporanDiniyyah = response.requestResponse(async (req, res) => {
  const { id } = req.params;
  // hanya laporan milik siswa ini
  const laporanDiniyyah = await LaporanDiniyyahModel.findOne({
    where: { id, student_id: req.student_id },
  });
  if (laporanDiniyyah === null) {
    return { statusCode: 422, msg: "Laporan diniyyah tidak ditemukan" };
  }
  if (laporanDiniyyah.tanggal !== hariIni()) {
    return { statusCode: 422, msg: "Laporan diniyyah hanya bisa diubah di hari yang sama" };
  }
  const payload = ambilKolom(req.body);
  await LaporanDiniyyahModel.update(payload, { where: { id, student_id: req.student_id } });
  return {
    statusCode: 201,
    msg: "Laporan diniyyah berhasil diperbarui",
    data: payload,
  };
});
const getDetailByPklId = response.requestResponse(async (req, res) => {
  const { id } = req.params;
  const laporanDiniyyah = await LaporanDiniyyahModel.findOne({
    // hanya milik siswa ini
    where: { laporan_harian_pkl_id: id, student_id: req.student_id },
  });
  if (laporanDiniyyah === null) {
    return {
      status: "Fail",
      msg: `Laporan Pkl dengan id ${id} tidak dapat Ditemukan`,
      data: null,
    };
  }
  return {
    message: `Berhasil Menemukan data dengan id ${id}`,
    data: laporanDiniyyah,
  };
});
module.exports = {
  createLaporanDiniyyah,
  laporanDiniyyahList,
  updateLaporanDiniyyah,
  getDetailByPklId,
};