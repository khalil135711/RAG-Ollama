// Teilt Text an Absatzgrenzen in überlappende Stücke (Chunks).
export function chunkText(text, size = 900, overlap = 150) {
  const clean = text
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!clean) return [];

  const chunks = [];
  let cur = '';
  const flush = () => {
    if (cur.trim()) chunks.push(cur.trim());
  };

  for (const para of clean.split(/\n\n+/)) {
    if (para.length > size) {
      // sehr langer Absatz: hart in überlappende Fenster schneiden
      flush();
      cur = '';
      for (let i = 0; i < para.length; i += size - overlap) {
        chunks.push(para.slice(i, i + size).trim());
      }
      continue;
    }
    if (cur && (cur + '\n\n' + para).length > size) {
      flush();
      const tail = cur.slice(-overlap); // Überlappung für Kontext über die Grenze hinweg
      cur = tail ? `${tail}\n\n${para}` : para;
    } else {
      cur = cur ? `${cur}\n\n${para}` : para;
    }
  }
  flush();
  return chunks.filter(Boolean);
}

export function chunkSections(sections) {
  return sections.flatMap((s) => chunkText(s.text).map((text) => ({ label: s.label, text })));
}
