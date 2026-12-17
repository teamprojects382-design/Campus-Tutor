import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";

const directory = path.dirname(fileURLToPath(import.meta.url));

function writePdf(filename, build, options = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ ...options, info: { Title: filename } });
    const stream = fs.createWriteStream(path.join(directory, filename));
    stream.on("finish", resolve);
    stream.on("error", reject);
    doc.pipe(stream);
    build(doc);
    doc.end();
  });
}

await writePdf("text-multi-page.pdf", (doc) => {
  doc.fontSize(12).text("Campus Tutor Study Guide", { align: "left" });
  doc.moveDown().text("Chapter 1");
  doc.text("This is a deterministic paragraph with enough text to demonstrate extraction and chunking.");
  doc.text("Repeated course header");
  doc.addPage();
  doc.text("Repeated course header");
  doc.moveDown().text("Chapter 2");
  doc.text("A second page contains ligatures such ﬁ, ﬂ and the superscript x².");
});

await writePdf("encrypted.pdf", (doc) => {
  doc.text("This fixture is encrypted and should not be opened without the owner password.");
}, { userPassword: "campus-tutor-fixture", ownerPassword: "campus-tutor-fixture-owner", permissions: [] });

await writePdf("nul-character.pdf", (doc) => {
  doc.text("Before\u0000control and after");
});

await writePdf("scanned.pdf", (doc) => {
  doc.addPage();
  doc.addPage();
});

await writePdf("truncated.pdf", (doc) => {
  doc.text("A truncated fixture placeholder.");
});

const textPath = path.join(directory, "text-multi-page.pdf");
const bytes = fs.readFileSync(textPath);
fs.writeFileSync(path.join(directory, "truncated.pdf"), bytes.subarray(0, Math.max(100, bytes.length / 3)));
fs.writeFileSync(path.join(directory, "corrupt.pdf"), Buffer.from("not a pdf"));
