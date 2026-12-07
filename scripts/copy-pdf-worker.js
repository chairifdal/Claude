// Salin worker pdf.js ke public/ supaya dimuat sebagai file statis (tidak ikut diproses webpack).
// Dijalankan otomatis sebelum `npm run dev` dan `npm run build`.
const fs = require("fs");
const path = require("path");
const src = require.resolve("pdfjs-dist/legacy/build/pdf.worker.min.mjs");
const dest = path.join(__dirname, "..", "public", "pdf.worker.min.mjs");
fs.copyFileSync(src, dest);
console.log("pdf.js worker →", path.relative(process.cwd(), dest));
