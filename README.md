# Lokales RAG mit Ollama

Dokumente hochladen und per Chat befragen – **komplett lokal**, ohne Cloud und ohne API-Keys.
Node.js-Backend, schlanke Weboberfläche ohne Build-Schritt, Ollama für Embeddings und Antworten.

## Features

- Upload per Drag & Drop: **PDF, MD, TXT, CSV, DOCX, PPTX, XLSX** (zusätzlich XLS)
- Antworten werden live gestreamt, mit **Quellenangaben** (Datei, Seite/Folie/Blatt, Textauszug)
- Mehrere Dokumente gleichzeitig durchsuchbar, einzeln entfernbar
- Chat-Modell in der Oberfläche wählbar (alle lokal installierten Ollama-Modelle)
- Tabellen (CSV/XLSX) werden zeilenweise als „Spalte: Wert“ indexiert – das verbessert die Suche deutlich
- Keine nativen Abhängigkeiten: Vektor-Store ist eine JSON-Datei mit Kosinus-Suche im Speicher

## Voraussetzungen

- [Node.js](https://nodejs.org) ≥ 18
- [Ollama](https://ollama.com) installiert und gestartet

## Installation

```bash
# 1) Modelle laden
ollama pull bge-m3          # Embeddings, mehrsprachig (gut für Deutsch)
ollama pull llama3.1:8b     # Chat-Modell (Alternativen: qwen2.5:7b, mistral, llama3.2:3b)

# 2) Projekt starten
npm install
npm start
```

Dann im Browser öffnen: <http://localhost:3000>

## Konfiguration (Umgebungsvariablen)

| Variable      | Standard                 | Bedeutung                                   |
|---------------|--------------------------|---------------------------------------------|
| `PORT`        | `3000`                   | Port der Weboberfläche                      |
| `OLLAMA_URL`  | `http://127.0.0.1:11434` | Adresse des Ollama-Servers                  |
| `CHAT_MODEL`  | `llama3.1:8b`            | Standard-Chat-Modell                        |
| `EMBED_MODEL` | `bge-m3`                 | Embedding-Modell                            |
| `TOP_K`       | `6`                      | Anzahl der Textstellen, die ans LLM gehen   |

Beispiel: `CHAT_MODEL=qwen2.5:7b EMBED_MODEL=nomic-embed-text npm start`

> Wer das Embedding-Modell wechselt, muss die Dokumente neu hochladen, weil Vektoren verschiedener Modelle nicht vergleichbar sind. Die Oberfläche weist darauf hin.

## So funktioniert es

```
Upload ─► Parser ─► Chunking ─► Embedding (Ollama) ─► data/store.json
                                                          │
Frage ─► Embedding ─► Top-K per Kosinus-Ähnlichkeit ◄─────┘
                          │
                          ▼
            Prompt = Kontext + Frage ─► Chat-Modell (Ollama) ─► Stream ─► UI
```

## Projektstruktur

```
server.js          Express-Server, API-Routen (Status, Upload, Chat)
src/ollama.js      Client für die Ollama-HTTP-API (Embeddings, Chat-Stream)
src/parsers.js     Textextraktion je Dateityp
src/chunker.js     Absatzbasiertes Chunking mit Überlappung
src/store.js       JSON-Vektor-Store mit Kosinus-Suche
public/            Oberfläche (HTML, CSS, JS – ohne Build-Tool)
```

## Grenzen

- **Gescannte PDFs** ohne Textebene werden nicht gelesen (kein OCR).
- Der JSON-Store ist für einige tausend Chunks gedacht. Für deutlich größere Mengen lässt sich `src/store.js` durch Chroma, Qdrant oder `sqlite-vec` ersetzen – die Schnittstelle ist klein.
- Die Antwortqualität hängt stark vom Chat-Modell und von der Chunk-Größe ab (`src/chunker.js`).
- Keine Benutzerverwaltung: gedacht für den lokalen Einsatz, nicht für das offene Internet.

## Ideen zum Weiterbauen

- Reranking der Treffer, hybride Suche (BM25 + Vektoren)
- OCR für gescannte PDFs
- Mehrere Wissenssammlungen statt eines globalen Index
- Tests mit Beispieldokumenten
