const express = require("express");

const daftar = express.Router();
const {
  scheduleKelas,
  scheduleHalaqoh,
  
} = require("../../controllers/Admin/jadwalController");
const { getAppLogs } = require("../../controllers/AppLogController");


daftar.get("/jadwal/schedule", scheduleKelas);
daftar.get("/jadwal/halaqoh/schedule", scheduleHalaqoh);
daftar.get("/app-logs", getAppLogs);

module.exports = daftar;
