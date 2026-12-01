"use strict";

const fs = require("fs");
const path = require("path");
const Sequelize = require("sequelize");
require("dotenv").config();
const basename = path.basename(__filename);
const env = process.env.APP_ENV;
const config = require(__dirname + "/../config/config.js")[env];
const db = {};
// Matikan log query SQL di produksi untuk hemat CPU, disk I/O, dan ukuran log Docker.
// Bisa diaktifkan sementara saat debugging dengan SQL_LOGGING=true di .env.
const logging =
  process.env.SQL_LOGGING === "true"
    ? console.log
    : env === "production"
    ? false
    : console.log;

let sequelize;

if (config?.use_env_variable !== undefined) {
  sequelize = new Sequelize(process.env[config.use_env_variable], {
    database: config.database,
    username: config.username,
    password: config.password,
    host: config.host,
    port: config.port,
    dialect: config.dialect,
    dialectOptions: config?.dialectOptions,
    logging,
    define: {
      underscored: true,
      charset: "utf8mb4",
      collate: "utf8mb4_unicode_ci",
    },
  });
} else {
  // sequelize = new Sequelize(config.database, config.username, config.password, {
  //   host: config.host,
  //   dialect : config.dialect,
  //   port : 3306
  // });
  sequelize = new Sequelize(config.database, config.username, config.password, {
    host: config.host,
    port: config.port,
    dialect: config.dialect,
    dialectOptions: config.dialectOptions,
    logging,
    define: {
      underscored: true,
    },
    // Bawaan Sequelize hanya 5 koneksi: saat banyak siswa akses bersamaan (mis. ujian) request
    // mengantre lalu timeout. MySQL server max_connections = 151 (puncak pemakaian 45).
    pool: {
      max: Number(process.env.DB_POOL_MAX) || 20,
      min: 0,
      acquire: 30000, // tunggu koneksi maks 30 detik (bawaan 60 detik)
      idle: 10000,
    },
  });
}

//halaqoh
fs.readdirSync(__dirname)
  .filter((file) => {
    return (
      file.indexOf(".") !== 0 && file !== basename && file.slice(-3) === ".js"
    );
  })
  .forEach((file) => {
    const model = require(path.join(__dirname, file))(
      sequelize,
      Sequelize.DataTypes
    );
    db[model.name] = model;
  });

Object.keys(db).forEach((modelName) => {
  if (db[modelName].associate) {
    db[modelName].associate(db);
  }
});

db.sequelize = sequelize;
db.Sequelize = Sequelize;

module.exports = db;
