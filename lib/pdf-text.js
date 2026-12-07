/**
 * Ambil potongan teks + posisinya dari file PDF (di browser, tanpa mengunggah ke server).
 * Hasil: array per halaman, isi [{ str, x, y }].
 */
export async function extractPdfItems(file) {
  // Build "legacy" supaya jalan juga di iPhone/Android yang lebih lama.
  // Worker disajikan dari public/ (disalin oleh scripts/copy-pdf-worker.js).
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  try {
    return await pdfItemsFromDoc(doc);
  } finally {
    doc.destroy();
  }
}

export async function pdfItemsFromDoc(doc) {
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    pages.push(tc.items.filter((i) => i.str && i.str.trim()).map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5] })));
  }
  return pages;
}
