// Einfacher Vektor-Store: alles in data/store.json, Suche per Kosinus-Ähnlichkeit im Speicher.
// Reicht für einige tausend Chunks problemlos und kommt ohne native Abhängigkeiten aus.
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'data');
const FILE = path.join(DIR, 'store.json');

let state = { embedModel: null, docs: [], chunks: [] };
try {
  state = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  /* erster Start */
}

function save() {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, FILE);
}

function normalize(v) {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1;
  return v.map((x) => Math.round((x / n) * 1e5) / 1e5);
}

export const count = () => state.chunks.length;
export const embedModel = () => state.embedModel;
export const listDocs = () => state.docs;

export function addDoc(doc, chunks, model) {
  state.embedModel = model;
  state.docs.push({ ...doc, chunks: chunks.length });
  for (const c of chunks) {
    state.chunks.push({
      docId: doc.id,
      docName: doc.name,
      label: c.label,
      text: c.text,
      embedding: normalize(c.embedding),
    });
  }
  save();
}

export function removeDoc(id) {
  state.docs = state.docs.filter((d) => d.id !== id);
  state.chunks = state.chunks.filter((c) => c.docId !== id);
  if (!state.docs.length) state.embedModel = null;
  save();
}

export function removeByName(name) {
  const doc = state.docs.find((d) => d.name === name);
  if (doc) removeDoc(doc.id);
}

export function search(queryEmbedding, k = 6) {
  const q = normalize(queryEmbedding);
  return state.chunks
    .map((c) => {
      let dot = 0;
      for (let i = 0; i < q.length; i++) dot += q[i] * c.embedding[i];
      return { docName: c.docName, label: c.label, text: c.text, score: dot };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
