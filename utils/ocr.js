// OCR gambar soal di server (POST /soal/ocr).
// - Satu worker Tesseract dipakai ulang (dulu tiap request memuat ulang mesin OCR dari awal).
// - Data bahasa dari file lokal eng.traineddata di root repo (tidak mengunduh dari internet).
// - Permintaan diproses bergantian oleh worker yang sama agar CPU server tidak habis.
const path = require("path");
const os = require("os");
const { createWorker } = require("tesseract.js");

let workerPromise = null;

function ambilWorker() {
  if (!workerPromise) {
    workerPromise = createWorker("eng", 1, {
      langPath: path.join(__dirname, ".."), // folder berisi eng.traineddata
      gzip: false,
      cachePath: path.join(os.tmpdir(), "mysmk-tesseract"),
    }).catch((err) => {
      workerPromise = null; // coba buat ulang pada permintaan berikutnya
      throw err;
    });
  }
  return workerPromise;
}

// Antrean sederhana: satu gambar diproses pada satu waktu
let antrean = Promise.resolve();

function bacaTeks(buffer) {
  const tugas = antrean.then(async () => {
    const worker = await ambilWorker();
    const { data } = await worker.recognize(buffer);
    return data.text || "";
  });
  antrean = tugas.catch(() => {}); // error satu tugas tidak menghentikan antrean
  return tugas;
}

module.exports = { bacaTeks };
