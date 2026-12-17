// Liest jede unterstützte Datei und liefert Abschnitte: [{ label, text }]
// label ist z. B. "Seite 3", "Folie 2" oder "Blatt Umsatz" und landet später in den Quellenangaben.
import mammoth from 'mammoth';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import pdf from 'pdf-parse/lib/pdf-parse.js'; // direkter Pfad vermeidet den Debug-Modus von pdf-parse

export const SUPPORTED = ['pdf', 'md', 'markdown', 'txt', 'csv', 'docx', 'pptx', 'xlsx', 'xls'];

export async function parseFile(ext, buffer) {
  switch (ext) {
    case 'pdf':
      return parsePdf(buffer);
    case 'docx':
      return parseDocx(buffer);
    case 'pptx':
      return parsePptx(buffer);
    case 'xlsx':
    case 'xls':
      return parseSheet(buffer, false);
    case 'csv':
      return parseSheet(buffer, true);
    default: // md, markdown, txt
      return [{ label: '', text: buffer.toString('utf8') }];
  }
}

async function parsePdf(buffer) {
  const pages = [];
  await pdf(buffer, {
    pagerender: async (page) => {
      const tc = await page.getTextContent();
      const text = tc.items.map((i) => i.str).join(' ');
      pages.push(text);
      return text;
    },
  });
  return pages.map((text, i) => ({ label: `Seite ${i + 1}`, text }));
}

async function parseDocx(buffer) {
  const { value } = await mammoth.extractRawText({ buffer });
  return [{ label: '', text: value }];
}

const decodeEntities = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

async function parsePptx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const slides = Object.keys(zip.files)
    .map((name) => ({ name, m: name.match(/^ppt\/slides\/slide(\d+)\.xml$/) }))
    .filter((x) => x.m)
    .sort((a, b) => Number(a.m[1]) - Number(b.m[1]));

  const out = [];
  for (const s of slides) {
    const xml = await zip.files[s.name].async('string');
    const text = decodeEntities(xml.replace(/<\/a:p>/g, '\n').replace(/<[^>]+>/g, ''));
    out.push({ label: `Folie ${s.m[1]}`, text });
  }
  return out;
}

// Jede Zeile wird zu "Spalte: Wert; Spalte: Wert" - das lässt sich semantisch viel besser suchen als rohe Zellen.
function parseSheet(buffer, isCsv) {
  const wb = isCsv
    ? XLSX.read(buffer.toString('utf8'), { type: 'string' })
    : XLSX.read(buffer, { type: 'buffer' });

  return wb.SheetNames.map((name) => {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '' });
    if (!rows.length) return { label: `Blatt ${name}`, text: '' };
    const headers = rows[0].map((h, i) => String(h).trim() || `Spalte ${i + 1}`);
    const lines = rows.slice(1).map((r) =>
      r
        .map((v, i) => (String(v).trim() !== '' ? `${headers[i] ?? `Spalte ${i + 1}`}: ${v}` : null))
        .filter(Boolean)
        .join('; '),
    );
    return { label: isCsv ? '' : `Blatt ${name}`, text: lines.filter(Boolean).join('\n\n') };
  });
}
