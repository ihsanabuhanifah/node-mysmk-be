const messagesModel = require("./models").messages;
const express = require("express");
const app = express();
const router = require("./routers");
const cors = require("cors");
const cookieParser = require("cookie-parser");
var path = require("path");
require("dotenv").config();
const port = process.env.PORT || 8000;

const http = require("http");
const { Server } = require("socket.io");

var moment = require("moment-timezone");
let date = moment().tz("Asia/Jakarta").format("hh:mm:ss");

const { sequelize } = require("./models");
const cron = require("node-cron");

const {
  scheduleKelas,
  scheduleHalaqoh,
} = require("./controllers/Admin/jadwalController");
const {
  createKehadiran,
} = require("./controllers/Guru/KehadiranGuruController");
const {
  createPembayaran,
  createNotification,
} = require("./controllers/Wali/PembayaranController");

const job = cron.schedule("06 00 * * *", scheduleKelas);
// DINONAKTIFKAN (30-11-2026): absensi guru sudah pindah ke mesin fingerprint.
// Cron ini hanya membuat baris kehadiran_gurus kosong (tanpa jam/status) setiap malam.
// cron.schedule() langsung aktif saat dibuat, jadi definisinya ikut dimatikan, bukan hanya .start().
// const kehadiran_guru = cron.schedule("05 00 * * *", createKehadiran);
const halaqoh = cron.schedule("02 00 * * *", scheduleHalaqoh);
const notifikasi = cron.schedule("00 00 05 * *", createNotification);
// bersihkan refresh token kedaluwarsa/dicabut setiap hari pukul 03:30
const bersihkanToken = cron.schedule("30 03 * * *", () =>
  require("./utils/tokenService").cleanupTokens().catch((e) => console.log("cleanup token", e?.message))
);
// hapus audit log lebih lama dari AUDIT_LOG_DAYS hari (default 365) setiap hari pukul 03:45
const bersihkanAuditLog = cron.schedule("45 03 * * *", () =>
  require("./utils/auditLog").cleanupAuditLog().catch((e) => console.log("cleanup audit log", e?.message))
);
// hapus file log aplikasi lebih lama dari APP_LOG_DAYS hari (default 14) setiap hari pukul 03:50
const appLogger = require("./utils/appLogger");
const requestLoggerMiddleware = require("./middleware/requestLoggerMiddleware");
const bersihkanAppLog = cron.schedule("50 03 * * *", () =>
  appLogger.cleanupAppLogs().catch((e) => console.log("cleanup app log", e?.message))
);

app.use(cors());
app.use(express.json());
app.use(express.static("public/data/uploads"));
app.use(cookieParser());
app.use(express.urlencoded({ extended: true }));
app.use(requestLoggerMiddleware);

app.use(router);

// Global error handler Express agar error tak tertangani selalu tercatat di log aplikasi
app.use((err, req, res, next) => {
  appLogger.error("EXPRESS_ERROR", {
    method: req.method,
    path: (req.originalUrl || req.url || "").split("?")[0],
    userId: req.id || undefined,
    role: req.role || undefined,
    message: err?.message,
    stack: err?.stack,
  });
  if (res.headersSent) return next(err);
  return res.status(err?.status || 500).json({
    status: "Fail",
    msg: "Terjadi Kesalahan",
  });
});

process.on("unhandledRejection", (reason) => {
  appLogger.error("UNHANDLED_REJECTION", {
    message: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});

process.on("uncaughtException", (err) => {
  appLogger.error("UNCAUGHT_EXCEPTION", {
    message: err?.message,
    stack: err?.stack,
  });
});

// socket io
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
  },
});

let connectedUser = [];
let clients = [];

// Simpan di level server (bukan per socket)
const roomMembers = new Map();

// Akun yang tidak ditampilkan di daftar "Online" (id tabel users).
// Atur lewat .env: HIDDEN_ONLINE_USER_IDS=4,10   (default: 4)
const HIDDEN_ONLINE_USER_IDS = new Set(
  String(process.env.HIDDEN_ONLINE_USER_IDS ?? "4")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean),
);
const isTersembunyi = (userId) => HIDDEN_ONLINE_USER_IDS.has(String(userId));
// Daftar anggota room tanpa akun tersembunyi
const anggotaTerlihat = (members) =>
  Array.from(members.values()).filter((m) => !isTersembunyi(m.id));
const catatanUjian = [];
// Batas riwayat catatan ujian yang disimpan & dikirim (sebelumnya tak terbatas -> makin berat).
const MAKS_CATATAN = 300;
// Ruang khusus pengamat (guru). Siswa tidak perlu menerima daftar online & catatan ujian;
// dulu dikirim ke SEMUA anggota (termasuk ratusan siswa) setiap ada yang masuk/keluar/melanggar.
const ruangPengamat = (roomId) => `${roomId}:pengamat`;
const pesanchat = [];

const resetCatatanUjian = () => {
  catatanUjian.length = 0; // Mengosongkan array
  console.log("Catatan ujian telah direset pada", new Date().toISOString());
};

const resetCatatan = cron.schedule("0 0 * * *", resetCatatanUjian, {
  timezone: "Asia/Jakarta", // Sesuaikan timezone
});

io.on("connection", (socket) => {
  // Set lastActive when user first connects
  socket.lastActive = Date.now();

  socket.on("join-room", ({ roomId, user }, callback) => {
    try {
      // Validasi
      if (!roomId || !user?.id) throw new Error("Room ID and user ID required");

      // Join room (guru/non-siswa juga masuk ruang pengamat)
      socket.join(roomId);
      if (user.role !== "Siswa") socket.join(ruangPengamat(roomId));

      // Inisialisasi room jika belum ada
      if (!roomMembers.has(roomId)) {
        roomMembers.set(roomId, new Map());
      }

      const room = roomMembers.get(roomId);
      
      // Tambahkan user ke room dengan lastActive
      room.set(user.id, {
        id: user.id,
        name: user.name,
        socketId: socket.id,
        role: user.role,
        joinedAt: new Date().toISOString(),
        lastActive: Date.now() // Tambahkan timestamp aktif terakhir
      });

      // Kirim update ke semua anggota room (akun tersembunyi tidak diumumkan)
      if (!isTersembunyi(user.id)) {
        io.to(ruangPengamat(roomId)).emit("room-update", {
          type: "user-joined",
          roomId,
          user,
          members: anggotaTerlihat(room),
        });
      }

      callback({
        success: true,
        members: anggotaTerlihat(room),
      });
    } catch (error) {
      callback({ success: false, error: error.message });
    }
  });

  // Handler untuk update lastActive ketika user melakukan aktivitas
  socket.on("user-activity", ({ roomId, userId }) => {
    if (roomId && userId && roomMembers.has(roomId)) {
      const room = roomMembers.get(roomId);
      if (room.has(userId)) {
        const user = room.get(userId);
        user.lastActive = Date.now();
        room.set(userId, user);
      }
    }
  });

  socket.on("get-members", (roomId, callback) => {
    const members = roomMembers.has(roomId)
      ? anggotaTerlihat(roomMembers.get(roomId))
      : [];
    callback({ success: true, members });
  });

  // Handle leave/disconnect
  socket.on("leave-room", ({ roomId, userId }) => {
    if (roomMembers.has(roomId) && roomMembers.get(roomId).has(userId)) {
      roomMembers.get(roomId).delete(userId);
      if (!isTersembunyi(userId)) {
        io.to(ruangPengamat(roomId)).emit("room-update", {
          type: "user-left",
          roomId,
          userId,
          members: anggotaTerlihat(roomMembers.get(roomId)),
        });
      }
    }
  });

  socket.on("disconnect", () => {
    // Cari semua room yang mengandung socket ini dan hapus
    roomMembers.forEach((members, roomId) => {
      members.forEach((user, userId) => {
        if (user.socketId === socket.id) {
          members.delete(userId);
          if (!isTersembunyi(user.id)) {
            io.to(ruangPengamat(roomId)).emit("room-update", {
              type: "user-left",
              roomId,
              userId: user.id,
              members: anggotaTerlihat(members),
            });
          }
        }
      });
    });
  });

  socket.on("kirim-pesan", ({ data }, callback) => {
    try {
      // Update lastActive
      if (data.roomId && data.senderId && roomMembers.has(data.roomId)) {
        const room = roomMembers.get(data.roomId);
        if (room.has(data.senderId)) {
          const user = room.get(data.senderId);
          user.lastActive = Date.now();
          room.set(data.senderId, user);
        }
      }

      pesanchat.unshift(data);
      callback({ success: true });
      socket.broadcast.emit("kirim-pesan.reply", data);
    } catch (error) {
      callback({ success: false, error: error.message });
    }
  });

  socket.on("get-catatan", (roomId, callback) => {
    callback({ success: true, catatanUjian });
  });

  socket.on("catatan", ({ message, id, userId, roomId }, callback) => {
    try {
      // Update lastActive
      if (roomId && userId && roomMembers.has(roomId)) {
        const room = roomMembers.get(roomId);
        if (room.has(userId)) {
          const user = room.get(userId);
          user.lastActive = Date.now();
          room.set(userId, user);
        }
      }

      catatanUjian.unshift({
        message: message,
        id: id,
        userId: userId,
      });
      if (catatanUjian.length > MAKS_CATATAN) catatanUjian.length = MAKS_CATATAN;

      socket.to(ruangPengamat(roomId)).emit("catatan.reply", { catatanUjian });
    } catch (error) {
      console.error("Error in catatan handler:", error);
    }
  });
});

// Periodic cleanup (setiap 30 detik untuk mengecek user yang tidak aktif)
const inactiveCheckInterval = setInterval(() => {
  const now = Date.now();
  const inactiveTime = 60000; // 1 menit dalam milidetik

  roomMembers.forEach((members, roomId) => {
    members.forEach((user, userId) => {
      // Jika user tidak aktif > 1 menit, anggap disconnected
      if (now - user.lastActive > inactiveTime) {
        members.delete(userId);
        
        // Dapatkan socket yang terkait dengan user ini
        const userSocket = io.sockets.sockets.get(user.socketId);
        
        // Jika socket masih ada, keluarkan dari room
        if (userSocket) {
          userSocket.leave(roomId);
        }

        if (!isTersembunyi(user.id)) {
          io.to(ruangPengamat(roomId)).emit("room-update", {
            type: "user-timeout",
            roomId,
            userId,
            members: anggotaTerlihat(members),
            message: `${user.name} telah keluar karena tidak aktif`
          });
        }
      }
    });
  });
}, 30000); // Cek setiap 30 detik

// Cleanup interval ketika server dimatikan
server.on("close", () => {
  clearInterval(inactiveCheckInterval);
});

resetCatatan.start();
job.start();
// kehadiran_guru.start(); // dinonaktifkan, lihat catatan di atas
halaqoh.start();
notifikasi.start();

server.listen(port, async () => {
  try {
    await sequelize.authenticate();
    appLogger.cleanupAppLogs().catch(() => {});
    appLogger.info("SERVER_START", { port, env: process.env.APP_ENV || "unknown" });
    console.log(`Connection has been established successfully ${port}`);
  } catch (error) {
    appLogger.error("DB_CONNECT_ERROR", { message: error?.message, stack: error?.stack });
    console.error("Koneksi ke database gagal");
  }
});