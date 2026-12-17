const $ = (s) => document.querySelector(s);
const state = { history: [], busy: false, ctrl: null };

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Minimaler, XSS-sicherer Markdown-Renderer (erst escapen, dann formatieren).
function md(src) {
  const blocks = [];
  let t = esc(src).replace(/```(\w*)\n([\s\S]*?)```/g, (_, _l, code) => {
    blocks.push(`<pre><code>${code}</code></pre>`);
    return `\u0000${blocks.length - 1}\u0000`;
  });
  t = t
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[(\d{1,2})\]/g, '<sup class="cite">[$1]</sup>');

  let out = '';
  let list = null;
  for (const ln of t.split('\n')) {
    const ul = ln.match(/^\s*[-*]\s+(.*)/);
    const ol = ln.match(/^\s*\d+\.\s+(.*)/);
    const h = ln.match(/^#{1,4}\s+(.*)/);
    const kind = ul ? 'ul' : ol ? 'ol' : null;
    if (kind) {
      if (list !== kind) {
        if (list) out += `</${list}>`;
        out += `<${kind}>`;
        list = kind;
      }
      out += `<li>${(ul || ol)[1]}</li>`;
    } else {
      if (list) { out += `</${list}>`; list = null; }
      if (h) out += `<h4>${h[1]}</h4>`;
      else if (ln.trim()) out += `<p>${ln}</p>`;
    }
  }
  if (list) out += `</${list}>`;
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[i]);
}

const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

// ---------- Status & Modelle ----------
async function loadStatus() {
  const el = $('#status');
  try {
    const s = await (await fetch('/api/status')).json();
    if (!s.ollama) {
      el.className = 'status err';
      el.lastElementChild.textContent = 'Ollama nicht erreichbar – läuft "ollama serve"?';
      return;
    }
    if (s.embedMismatch) {
      el.className = 'status warn';
      el.lastElementChild.textContent = `Index nutzt "${s.storedEmbedModel}", konfiguriert ist "${s.embedModel}"`;
    } else if (!s.embedInstalled) {
      el.className = 'status warn';
      el.lastElementChild.textContent = `Fehlt: ollama pull ${s.embedModel}`;
    } else if (!s.chatInstalled) {
      el.className = 'status warn';
      el.lastElementChild.textContent = `Fehlt: ollama pull ${s.chatModel}`;
    } else {
      el.className = 'status ok';
      el.lastElementChild.textContent = 'Ollama verbunden';
    }

    const sel = $('#model');
    const chatModels = s.models.filter((m) => !/embed|bge|minilm|e5-|arctic/i.test(m));
    const list = chatModels.length ? chatModels : [s.chatModel];
    const saved = localStorage.getItem('chatModel');
    sel.innerHTML = list.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
    sel.value = list.includes(saved) ? saved : list.includes(s.chatModel) ? s.chatModel : list[0];
  } catch {
    el.className = 'status err';
    el.lastElementChild.textContent = 'Server nicht erreichbar';
  }
}
$('#model').addEventListener('change', (e) => localStorage.setItem('chatModel', e.target.value));

// ---------- Dokumente ----------
async function loadDocs() {
  const docs = await (await fetch('/api/docs')).json();
  $('#count').textContent = docs.length;
  $('#docs').innerHTML = docs.length
    ? docs
        .map(
          (d) => `<li>
            <span class="ext">${esc(d.type)}</span>
            <div class="doc-info">
              <div class="doc-name" title="${esc(d.name)}">${esc(d.name)}</div>
              <div class="doc-meta">${d.chunks} Abschnitte · ${fmtSize(d.size)}</div>
            </div>
            <button class="del" data-id="${d.id}" title="Entfernen">✕</button>
          </li>`,
        )
        .join('')
    : '<li class="nodocs">Noch keine Dokumente.</li>';
}

$('#docs').addEventListener('click', async (e) => {
  const btn = e.target.closest('.del');
  if (!btn) return;
  await fetch(`/api/docs/${btn.dataset.id}`, { method: 'DELETE' });
  await loadDocs();
  loadStatus();
});

async function upload(files) {
  if (!files.length) return;
  const box = $('#upmsg');
  const fd = new FormData();
  [...files].forEach((f) => fd.append('files', f));
  box.innerHTML = `<div class="busy"><span class="spin"></span>${files.length} Datei(en) werden gelesen und indexiert …</div>`;
  try {
    const r = await fetch('/api/upload', { method: 'POST', body: fd });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Upload fehlgeschlagen');
    box.innerHTML = j.results
      .map((x) => (x.ok ? `<div class="ok">✓ ${esc(x.name)} (${x.chunks} Abschnitte)</div>` : `<div class="bad">✕ ${esc(x.name)}: ${esc(x.error)}</div>`))
      .join('');
  } catch (e) {
    box.innerHTML = `<div class="bad">✕ ${esc(e.message)}</div>`;
  }
  await loadDocs();
  loadStatus();
}

const drop = $('#drop');
const fileInput = $('#file');
drop.addEventListener('click', () => fileInput.click());
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') fileInput.click(); });
fileInput.addEventListener('change', () => { upload(fileInput.files); fileInput.value = ''; });
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => upload(e.dataTransfer.files));

// ---------- Chat ----------
const messages = $('#messages');
function addMsg(role, html) {
  $('#empty')?.remove();
  const div = document.createElement('div');
  div.className = `msg ${role}`;
  div.innerHTML = `<div class="avatar">${role === 'user' ? '👤' : '◈'}</div><div class="bubble">${html}</div>`;
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
  return div.querySelector('.bubble');
}

function renderSources(bubble, sources) {
  if (!sources.length) return;
  const items = sources
    .map(
      (s) => `<details class="src">
        <summary><span class="tag">[${s.n}]</span>${esc(s.doc)}${s.label ? ' · ' + esc(s.label) : ''}<span class="score">${s.score}</span></summary>
        <pre>${esc(s.text)}</pre>
      </details>`,
    )
    .join('');
  bubble.insertAdjacentHTML('beforeend', `<details class="sources"><summary>${sources.length} Quellen anzeigen</summary>${items}</details>`);
}

function setBusy(b) {
  state.busy = b;
  const btn = $('#send');
  btn.textContent = b ? 'Stopp' : 'Senden';
  btn.classList.toggle('stop', b);
}

async function ask(question) {
  addMsg('user', esc(question));
  const bubble = addMsg('assistant', '<span class="dots"><i></i><i></i><i></i></span>');
  state.ctrl = new AbortController();
  setBusy(true);

  let answer = '';
  let sources = [];
  try {
    const r = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, model: $('#model').value, history: state.history }),
      signal: state.ctrl.signal,
    });
    if (!r.ok) throw new Error((await r.json()).error || r.statusText);

    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        const m = JSON.parse(line);
        if (m.type === 'sources') sources = m.sources;
        else if (m.type === 'token') {
          answer += m.text;
          bubble.innerHTML = md(answer);
          messages.scrollTop = messages.scrollHeight;
        } else if (m.type === 'error') throw new Error(m.error);
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') {
      answer += `\n\n⚠️ ${e.message}`;
      bubble.innerHTML = md(answer);
    }
  }

  if (!answer) bubble.innerHTML = '<em>Abgebrochen.</em>';
  else renderSources(bubble, sources);
  state.history.push({ role: 'user', content: question });
  if (answer) state.history.push({ role: 'assistant', content: answer });
  setBusy(false);
  state.ctrl = null;
  messages.scrollTop = messages.scrollHeight;
}

$('#form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (state.busy) return state.ctrl?.abort();
  const q = $('#q').value.trim();
  if (!q) return;
  $('#q').value = '';
  autosize();
  ask(q);
});

const qEl = $('#q');
function autosize() {
  qEl.style.height = 'auto';
  qEl.style.height = Math.min(qEl.scrollHeight, 180) + 'px';
}
qEl.addEventListener('input', autosize);
qEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('#form').requestSubmit();
  }
});

$('#clear').addEventListener('click', () => {
  state.ctrl?.abort();
  state.history = [];
  messages.innerHTML = '';
});

loadStatus();
loadDocs();
