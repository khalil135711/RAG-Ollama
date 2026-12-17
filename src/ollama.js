// Dünner Client für die lokale Ollama-HTTP-API (Node >= 18, eingebautes fetch).
const BASE = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
export const CHAT_MODEL = process.env.CHAT_MODEL || 'llama3.1:8b';
export const EMBED_MODEL = process.env.EMBED_MODEL || 'bge-m3';

const json = { 'Content-Type': 'application/json' };

export async function listModels() {
  const r = await fetch(`${BASE}/api/tags`);
  if (!r.ok) throw new Error(`Ollama antwortet mit Status ${r.status}`);
  const j = await r.json();
  return (j.models || []).map((m) => m.name);
}

export async function embed(texts) {
  const r = await fetch(`${BASE}/api/embed`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ model: EMBED_MODEL, input: texts }),
  });
  if (!r.ok) {
    throw new Error(`Embedding fehlgeschlagen (${r.status}): ${await r.text()}. Ist "${EMBED_MODEL}" mit "ollama pull" geladen?`);
  }
  const j = await r.json();
  return j.embeddings;
}

// Async-Generator: liefert Token für Token, wie Ollama sie streamt (NDJSON).
export async function* chatStream({ model, messages, signal }) {
  const r = await fetch(`${BASE}/api/chat`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ model, messages, stream: true }),
    signal,
  });
  if (!r.ok) {
    throw new Error(`Chat fehlgeschlagen (${r.status}): ${await r.text()}. Ist "${model}" mit "ollama pull" geladen?`);
  }

  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of r.body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const j = JSON.parse(line);
      if (j.error) throw new Error(j.error);
      if (j.message?.content) yield j.message.content;
      if (j.done) return;
    }
  }
}
