import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { parseFile, SUPPORTED } from './src/parsers.js';
import { chunkSections } from './src/chunker.js';
import * as ollama from './src/ollama.js';
import * as store from './src/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const TOP_K = Number(process.env.TOP_K || 6);

const SYSTEM_PROMPT = `Du bist ein präziser Assistent für Dokumenten-Fragen.
Regeln:
- Antworte ausschließlich anhand des gegebenen Kontexts.
- Steht die Antwort nicht im Kontext, sage klar, dass du sie in den Dokumenten nicht findest. Erfinde nichts.
- Antworte in der Sprache der Frage.
- Verweise auf Quellen mit den Nummern aus dem Kontext, z. B. [1] oder [2].
- Halte die Antwort knapp und gut strukturiert.`;

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

// --- Status: ist Ollama erreichbar, welche Modelle sind da? ---
app.get('/api/status', async (_req, res) => {
  try {
    const models = await ollama.listModels();
    const has = (m) => models.includes(m) || models.includes(`${m}:latest`);
    const storedModel = store.embedModel();
    res.json({
      ollama: true,
      models,
      chatModel: ollama.CHAT_MODEL,
      chatInstalled: has(ollama.CHAT_MODEL),
      embedModel: ollama.EMBED_MODEL,
      embedInstalled: has(ollama.EMBED_MODEL),
      embedMismatch: store.count() > 0 && storedModel !== ollama.EMBED_MODEL,
      storedEmbedModel: storedModel,
    });
  } catch (e) {
    res.json({ ollama: false, error: e.message });
  }
});

app.get('/api/docs', (_req, res) => res.json(store.listDocs()));

app.delete('/api/docs/:id', (req, res) => {
  store.removeDoc(req.params.id);
  res.json({ ok: true });
});

// --- Upload: parsen -> chunken -> embedden -> speichern ---
app.post('/api/upload', upload.array('files', 20), async (req, res) => {
  if (store.count() > 0 && store.embedModel() !== ollama.EMBED_MODEL) {
    return res.status(409).json({
      error: `Der Index wurde mit "${store.embedModel()}" erstellt, konfiguriert ist "${ollama.EMBED_MODEL}". Lösche zuerst alle Dokumente oder stelle EMBED_MODEL zurück.`,
    });
  }

  const results = [];
  for (const f of req.files || []) {
    // multer liefert Dateinamen als latin1 -> Umlaute reparieren
    const name = Buffer.from(f.originalname, 'latin1').toString('utf8');
    try {
      const ext = path.extname(name).slice(1).toLowerCase();
      if (!SUPPORTED.includes(ext)) throw new Error(`Dateityp .${ext || '?'} wird nicht unterstützt`);

      const sections = await parseFile(ext, f.buffer);
      const chunks = chunkSections(sections);
      if (!chunks.length) throw new Error('Kein lesbarer Text gefunden (gescanntes PDF ohne Textebene?)');

      const embeddings = [];
      for (let i = 0; i < chunks.length; i += 16) {
        const batch = chunks.slice(i, i + 16).map((c) => c.text);
        embeddings.push(...(await ollama.embed(batch)));
      }

      store.removeByName(name); // erneutes Hochladen ersetzt die alte Version
      store.addDoc(
        { id: randomUUID(), name, type: ext, size: f.size, addedAt: Date.now() },
        chunks.map((c, i) => ({ label: c.label, text: c.text, embedding: embeddings[i] })),
        ollama.EMBED_MODEL,
      );
      results.push({ name, ok: true, chunks: chunks.length });
    } catch (e) {
      results.push({ name, ok: false, error: e.message });
    }
  }
  res.json({ results });
});

// --- Chat: Retrieval + gestreamte Antwort (NDJSON) ---
app.post('/api/chat', async (req, res) => {
  const { question, model, history = [] } = req.body || {};
  if (!question || !String(question).trim()) {
    return res.status(400).json({ error: 'Frage fehlt' });
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  const send = (o) => res.write(JSON.stringify(o) + '\n');

  try {
    if (store.count() === 0) {
      send({ type: 'token', text: 'Es sind noch keine Dokumente indexiert. Lade links zuerst eine Datei hoch.' });
      send({ type: 'done' });
      return res.end();
    }

    const [qEmb] = await ollama.embed([String(question)]);
    const hits = store.search(qEmb, TOP_K);
    send({
      type: 'sources',
      sources: hits.map((h, i) => ({
        n: i + 1,
        doc: h.docName,
        label: h.label,
        score: Math.round(h.score * 1000) / 1000,
        text: h.text,
      })),
    });

    const context = hits
      .map((h, i) => `[${i + 1}] ${h.docName}${h.label ? ` – ${h.label}` : ''}\n${h.text}`)
      .join('\n\n---\n\n');

    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...history.slice(-6).map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: String(m.content).slice(0, 4000),
      })),
      { role: 'user', content: `Kontext:\n${context}\n\nFrage: ${question}` },
    ];

    for await (const token of ollama.chatStream({
      model: model || ollama.CHAT_MODEL,
      messages,
      signal: ac.signal,
    })) {
      send({ type: 'token', text: token });
    }
    send({ type: 'done' });
  } catch (e) {
    if (e.name !== 'AbortError') send({ type: 'error', error: e.message });
  }
  res.end();
});

app.listen(PORT, () => {
  console.log(`\n  Lokales RAG läuft auf http://localhost:${PORT}`);
  console.log(`  Chat-Modell:      ${ollama.CHAT_MODEL}`);
  console.log(`  Embedding-Modell: ${ollama.EMBED_MODEL}\n`);
});
