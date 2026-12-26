import { render, paint } from './render.js';
import { Printer, buildJob } from './printer.js';
import { STICKERS } from './stickers.js';

window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs['UTF-8'];

const $ = id => document.getElementById(id);
const today = (plus = 0) => { const d = new Date(); d.setDate(d.getDate() + plus); return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }); };
const load = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

// ---------- Entwurf ----------
const make = {
  text: (text = '', o = {}) => ({ type: 'text', text, size: 44, bold: true, align: 'center', font: 'sans', invert: false, ...o }),
  list: (text = '', o = {}) => ({ type: 'list', text, size: 30, ...o }),
  image: src => ({ type: 'image', src, width: 100, turn: 0, dither: true, bright: 0, contrast: 0 }),
  sticker: (id, o = {}) => ({ ...make.image(`sticker:${id}`), dither: false, ...o }),
  jersey: (o = {}) => ({ type: 'jersey', name: '', number: '10', dark: false, width: 80, ...o }),
  qr: (o = {}) => ({ type: 'qr', mode: 'text', text: '', ssid: '', pass: '', width: 60, ...o }),
  line: () => ({ type: 'line', dashed: false }),
};
make.date = () => make.text(today(), { size: 30, bold: false });
const doc = (blocks, o = {}) => ({ kind: 'cut', cutLen: 30, rot: false, rotLen: 100, blocks, ...o });

const TEMPLATES = [
  ['Mein Trikot', () => doc([make.jersey({ name: 'Name', width: 100 })], { kind: 'roll' })],
  ['Fußballfan', () => doc([make.sticker('26BD', { width: 60 }), make.text('Tor!', { size: 80 })])],
  ['Tier mit Name', () => doc([make.sticker('1F436', { width: 80 }), make.text('Bello', { size: 60, font: 'hand' })])],
  ['Dino zum Ausmalen', () => doc([make.sticker('1F996')], { kind: 'roll' })],
  ['Gefrieretikett', () => doc([make.text('Gulasch', { size: 64 }), make.line(), make.text(`Eingefroren ${today()}`, { size: 28, bold: false })])],
  ['Vorratsglas', () => doc([make.text('Mehl', { size: 96, font: 'serif' })])],
  ['Geöffnet am', () => doc([make.text('Geöffnet am', { size: 32, bold: false }), make.text(today(), { size: 56 }), make.text(`Aufbrauchen bis ${today(5)}`, { size: 26, bold: false })])],
  ['Einkaufsliste', () => doc([make.text('Einkauf', { size: 48, align: 'left' }), make.list('Milch\nBrot\nEier\nKaffee')], { kind: 'roll' })],
  ['WLAN für Gäste', () => doc([make.text('WLAN', { size: 44 }), make.qr({ mode: 'wifi', ssid: 'MeinWLAN', pass: 'Passwort', width: 80 }), make.text('Mit der Kamera scannen', { size: 26, bold: false })], { kind: 'roll' })],
  ['Adresse', () => doc([make.text('Max Mustermann\nMusterstraße 1\n12345 Musterstadt', { size: 36, align: 'left', bold: false })])],
  ['Umzugskarton', () => doc([make.text('Küche', { size: 80, invert: true }), make.text('Karton 1', { size: 40 })])],
  ['Banner', () => doc([make.text('Alles Gute!', { size: 250 })], { kind: 'roll', rot: true, rotLen: 150 })],
];
const NAMES = { text: 'Text', list: 'Liste', image: 'Foto', jersey: 'Trikot', qr: 'QR-Code', line: 'Linie' };

let design = load('thermo.draft', null) || doc([make.text('Hallo!', { size: 90 })]);
const settings = { density: 12, gap: 6, speed: 'normal', format: 'app', ...load('thermo.settings', {}) };
let copies = 1, current = null;
const images = new Map();
const stickers = new Map(STICKERS.flatMap(([, items]) => items.map(([id, name, svg]) => [`sticker:${id}`, {
  name, url: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="720" viewBox="2 2 68 68">${svg}</svg>`),
}])));

function loadImage(src) {
  if (!src || images.has(src)) return Promise.resolve();
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => { images.set(src, im); resolve(); };
    im.onerror = resolve;
    im.src = stickers.get(src)?.url || src;
  });
}
const loadImages = d => Promise.all(d.blocks.map(b => loadImage(b.src)));

// ---------- Vorschau ----------
let queued = false;
function refresh() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; draw(); });
}
function draw() {
  const note = $('note');
  note.className = 'stage-note';
  try {
    current = render(design, images);
    paint($('preview'), current, design.rot);
    note.textContent = current.overflow ? 'Passt nicht ganz aufs Papier, der Rest wird abgeschnitten.'
      : `54 × ${current.mm} mm${current.shrunk ? ', automatisch verkleinert' : ''}`;
    if (current.overflow) note.classList.add('bad');
  } catch (e) { current = null; note.textContent = e.message; note.classList.add('bad'); }
  $('paper').classList.toggle('cut', design.kind === 'cut');
  updateBar();
  clearTimeout(draw.t);
  draw.t = setTimeout(saveDraft, 400);
}
const saveDraft = () => store('thermo.draft', design);

function syncPaper() {
  $('kindCut').setAttribute('aria-pressed', design.kind === 'cut');
  $('kindRoll').setAttribute('aria-pressed', design.kind === 'roll');
  $('rot').checked = design.rot;
  $('lenWrap').hidden = design.kind === 'roll' && !design.rot;
  $('len').value = design.kind === 'cut' ? design.cutLen : design.rotLen;
}

// ---------- Bearbeiten ----------
function el(tag, props = {}, ...kids) {
  const { aria, ...rest } = props, n = Object.assign(document.createElement(tag), rest);
  if (aria) n.setAttribute('aria-label', aria);
  n.append(...kids);
  return n;
}
function slider(label, b, key, min, max) {
  const i = el('input', { type: 'range', min, max });
  i.value = b[key];
  i.oninput = () => { b[key] = +i.value; refresh(); };
  return el('label', { className: 'slider' }, el('span', { textContent: label }), i);
}
function toggle(label, b, key) {
  const i = el('input', { type: 'checkbox', checked: b[key] });
  i.onchange = () => { b[key] = i.checked; refresh(); };
  return el('label', { className: 'check' }, i, label);
}
function segment(label, b, key, options, after = refresh) {
  const s = el('div', { className: 'seg' });
  s.setAttribute('role', 'group'); s.setAttribute('aria-label', label);
  for (const [value, text, name] of options) {
    const x = el('button', { textContent: text });
    if (name) x.setAttribute('aria-label', name);
    x.setAttribute('aria-pressed', b[key] === value);
    x.onclick = () => { b[key] = value; for (const y of s.children) y.setAttribute('aria-pressed', y === x); after(); };
    s.append(x);
  }
  return s;
}
function field(b, key, placeholder, area = 0) {
  const i = el(area ? 'textarea' : 'input', { value: b[key], placeholder, className: 'grow', aria: placeholder });
  if (area) i.rows = area; else { i.type = 'text'; i.autocapitalize = 'off'; i.spellcheck = false; }
  i.oninput = () => { b[key] = i.value; refresh(); };
  return i;
}
const controls = {
  text: b => {
    const font = el('select', { aria: 'Schriftart' }, ...[['sans', 'Klar'], ['serif', 'Klassisch'], ['mono', 'Schreibmaschine'], ['hand', 'Handschrift']].map(([value, textContent]) => el('option', { value, textContent })));
    font.value = b.font;
    font.onchange = () => { b.font = font.value; refresh(); };
    return [field(b, 'text', 'Text eingeben', 2), el('div', { className: 'ctl' }, slider('Größe', b, 'size', 16, 300)),
      el('div', { className: 'ctl' }, segment('Ausrichtung', b, 'align', [['left', 'Links'], ['center', 'Mitte'], ['right', 'Rechts']]), font, toggle('Fett', b, 'bold'), toggle('Weiß auf Schwarz', b, 'invert'))];
  },
  list: b => [field(b, 'text', 'Ein Eintrag pro Zeile', 5), el('div', { className: 'ctl' }, slider('Größe', b, 'size', 16, 80))],
  jersey: b => [el('div', { className: 'ctl' }, field(b, 'name', 'Name'), field(b, 'number', 'Nummer')), el('div', { className: 'ctl' }, slider('Größe', b, 'width', 30, 100), toggle('Dunkles Trikot', b, 'dark'))],
  line: b => [toggle('Gestrichelt', b, 'dashed')],
  qr: b => {
    const box = el('div', { className: 'ctl' });
    const fill = () => box.replaceChildren(...(b.mode === 'wifi' ? [field(b, 'ssid', 'WLAN-Name'), field(b, 'pass', 'WLAN-Passwort')] : [field(b, 'text', 'Link oder Text')]));
    fill();
    return [segment('Inhalt', b, 'mode', [['text', 'Link oder Text'], ['wifi', 'WLAN']], () => { fill(); refresh(); }), box, el('div', { className: 'ctl' }, slider('Größe', b, 'width', 20, 100))];
  },
  image: b => {
    const turn = el('button', { className: 'btn', textContent: 'Drehen' });
    turn.onclick = () => { b.turn = (b.turn + 1) % 4; refresh(); };
    if (stickers.has(b.src)) return [el('div', { className: 'ctl' }, slider('Größe', b, 'width', 10, 100), turn)];
    return [el('div', { className: 'ctl' }, slider('Größe', b, 'width', 10, 100), slider('Helligkeit', b, 'bright', -100, 100), slider('Kontrast', b, 'contrast', -80, 200)),
      el('div', { className: 'ctl' }, turn, toggle('Graustufen (für Fotos)', b, 'dither'))];
  },
};
function renderBlocks() {
  const list = design.blocks;
  $('blocks').replaceChildren(...list.map((b, i) => {
    const icon = (text, aria, disabled, onclick) => el('button', { className: 'icon', textContent: text, aria, disabled, onclick });
    const move = to => { list.splice(to, 0, list.splice(i, 1)[0]); structure(); };
    return el('section', { className: 'block', aria: NAMES[b.type] },
      el('div', { className: 'block-head' }, el('strong', { textContent: stickers.get(b.src)?.name || NAMES[b.type] }),
        icon('↑', 'Nach oben', i === 0, () => move(i - 1)), icon('↓', 'Nach unten', i === list.length - 1, () => move(i + 1)),
        icon('✕', 'Entfernen', false, () => { list.splice(i, 1); structure(); })),
      ...controls[b.type](b));
  }));
}
function structure() { renderBlocks(); syncPaper(); refresh(); }
function open(d) { design = structuredClone(d); return loadImages(design).then(structure); }

for (const x of document.querySelectorAll('[data-add]')) x.onclick = () => {
  if (x.dataset.add === 'image') return $('file').click();
  if (x.dataset.add === 'sticker') return showStickers();
  design.blocks.push(make[x.dataset.add]());
  structure();
  $('blocks').lastElementChild.querySelector('textarea,input[type=text]')?.focus();
};
$('file').onchange = async () => {
  const f = $('file').files[0];
  $('file').value = '';
  if (!f) return;
  const url = URL.createObjectURL(f), im = new Image();
  try {
    im.src = url; await im.decode();
    // Mehr als 1000 Punkte braucht der Druckkopf nicht; klein gespeichert passt es in den Entwurf.
    const k = Math.min(1, 1000 / Math.max(im.naturalWidth, im.naturalHeight));
    const c = el('canvas', { width: Math.max(1, Math.round(im.naturalWidth * k)), height: Math.max(1, Math.round(im.naturalHeight * k)) }), g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
    const src = c.toDataURL('image/jpeg', .85);
    await loadImage(src);
    design.blocks.push(make.image(src));
    structure();
  } catch { toast('Dieses Bild lässt sich nicht öffnen.'); }
  finally { URL.revokeObjectURL(url); }
};

function showStickers() {
  if (!$('stickers').children.length) $('stickers').append(...STICKERS.flatMap(([group, items]) => [
    el('h3', { textContent: group }),
    el('div', { className: 'sticker-grid' }, ...items.map(([id, name]) => {
      const src = `sticker:${id}`, t = el('button', {}, el('img', { src: stickers.get(src).url, alt: '', loading: 'lazy' }), name);
      t.onclick = async () => {
        $('dlgStickers').close();
        await loadImage(src);
        design.blocks.push(make.sticker(id));
        structure();
      };
      return t;
    }))]));
  $('dlgStickers').showModal();
}
$('btnOwn').onclick = () => { $('dlgStickers').close(); $('file').click(); };

const setKind = kind => { design.kind = kind; syncPaper(); refresh(); };
$('kindCut').onclick = () => setKind('cut');
$('kindRoll').onclick = () => setKind('roll');
$('rot').onchange = () => { design.rot = $('rot').checked; syncPaper(); refresh(); };
$('len').onchange = () => {
  const v = Math.min(250, Math.max(13, Math.round(+$('len').value) || 30));
  design[design.kind === 'cut' ? 'cutLen' : 'rotLen'] = v;
  syncPaper(); refresh();
};

// ---------- Vorlagen ----------
async function showTemplates() {
  await Promise.all(TEMPLATES.map(([, build]) => loadImages(build())));
  $('tiles').replaceChildren(...TEMPLATES.map(([name, build]) => {
    const c = el('canvas'), d = build();
    paint(c, render(d, images), d.rot);
    const t = el('button', {}, c, name);
    t.onclick = () => { open(build()); $('dlgTemplates').close(); };
    return t;
  }));
  showSaved();
  $('dlgTemplates').showModal();
}
function showSaved() {
  const all = load('thermo.saved', []);
  $('saved').replaceChildren(...(all.length ? all.map((s, i) => {
    const o = el('button', { textContent: s.name }), x = el('button', { className: 'icon', textContent: '✕', aria: `${s.name} löschen` });
    o.onclick = () => { open(s.design); $('dlgTemplates').close(); };
    x.onclick = () => { all.splice(i, 1); store('thermo.saved', all); showSaved(); };
    return el('li', {}, o, x);
  }) : [el('li', { className: 'empty', textContent: 'Noch nichts gespeichert.' })]));
}
$('btnTemplates').onclick = showTemplates;
$('btnSave').onclick = () => {
  const name = $('saveName').value.trim();
  if (!name) return $('saveName').focus();
  const all = load('thermo.saved', []).filter(s => s.name !== name);
  if (!store('thermo.saved', [{ name, design }, ...all])) return toast('Der Speicher ist voll. Lösche alte Entwürfe mit Fotos.');
  $('saveName').value = '';
  showSaved();
};

// ---------- Drucken ----------
const printer = new Printer();
let toastTimer;
function toast(text) {
  $('toast').textContent = text; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}
// Abbrechen der Geräteauswahl ist kein Fehler.
const fail = e => { if (e?.name !== 'NotFoundError' && !/cancel/i.test(e?.message || '')) toast(e?.message || String(e)); };

function updateBar() {
  $('btnPrint').disabled = printer.busy || !current || current.empty;
  if (!printer.busy) { $('printText').textContent = 'Drucken'; $('btnPrint').style.setProperty('--p', '0%'); }
  $('copies').value = copies;
}
printer.addEventListener('change', () => {
  $('dot').classList.toggle('on', printer.connected);
  const b = printer.info.battery;
  $('connText').textContent = printer.connected ? `Bereit${b != null ? ` · ${b} %` : ''}` : 'Verbinden';
});
printer.addEventListener('log', () => {
  if (!$('dlgSettings').open) return;
  $('log').textContent = printer.lines.join('\n'); $('log').scrollTop = 1e6;
});
async function connect(any) {
  if (printer.connecting) return;
  printer.connecting = true;
  $('connText').textContent = 'Verbinde …';
  try {
    await printer.connect(any);
    const r = printer.info.roll;
    if (r) {
      design.kind = r.cut ? 'cut' : 'roll';
      if (r.cut) { design.cutLen = r.length; if (r.gap && r.gap <= 20) settings.gap = r.gap; store('thermo.settings', settings); }
      structure();
      toast(r.cut ? `Rolle erkannt: Etiketten ${r.width} × ${r.length} mm` : 'Rolle erkannt: Endlospapier');
    }
  } finally {
    printer.connecting = false;
    printer.dispatchEvent(new Event('change'));
  }
}
$('btnConnect').onclick = () => { if (!printer.connected) connect().catch(fail); else if (!printer.busy) printer.refresh().catch(fail); };

async function send(d, n) {
  if (printer.busy || printer.connecting) return;
  try {
    if (!printer.connected) {
      await connect();
      // Hat sich das Papier durch die erkannte Rolle geändert, erst die neue Vorschau zeigen.
      if (d === design) {
        const before = current;
        draw();
        if (current && before && (current.rows !== before.rows || design.kind !== send.kind)) return toast('Papier angepasst. Bitte Vorschau prüfen und noch einmal drucken.');
      }
    }
    const r = render(d, images);
    const job = buildJob(r, { ...settings, cut: d.kind === 'cut' });
    const run = printer.print(job, { copies: n, speed: settings.speed, mm: r.mm, onProgress: p => {
      $('printText').textContent = p < 1 ? `Sende ${Math.round(p * 100)} %` : 'Druckt …';
      $('btnPrint').style.setProperty('--p', `${p * 100}%`);
    } });
    $('printText').textContent = 'Prüfe Drucker …';
    $('btnPrint').disabled = true;
    await run;
  } catch (e) { fail(e); }
  finally { updateBar(); }
}
$('btnPrint').onclick = () => { send.kind = design.kind; send(design, copies); };
$('less').onclick = () => { copies = Math.max(1, copies - 1); updateBar(); };
$('more').onclick = () => { copies = Math.min(50, copies + 1); updateBar(); };

// ---------- Einstellungen ----------
$('btnSettings').onclick = () => {
  for (const k of ['density', 'gap', 'speed', 'format']) $(k).value = settings[k];
  $('densOut').value = settings.density;
  $('log').textContent = printer.lines.join('\n');
  $('dlgSettings').showModal();
};
for (const k of ['density', 'gap', 'speed', 'format']) $(k).oninput = () => {
  const n = k === 'density' || k === 'gap';
  settings[k] = n ? Math.min(+$(k).max, Math.max(+$(k).min, Math.round(+$(k).value) || 0)) : $(k).value;
  $('densOut').value = settings.density;
  store('thermo.settings', settings);
};
$('btnTest').onclick = () => {
  $('dlgSettings').close();
  send(doc([make.text('Testdruck', { size: 48 }), make.line(), make.text('ÄÖÜ äöü ß 0123456789', { size: 26, bold: false })], { kind: design.kind, cutLen: design.cutLen }), 1);
};
$('btnAny').onclick = () => { if (!printer.busy) connect(true).then(() => $('dlgSettings').close()).catch(e => { $('dlgSettings').close(); fail(e); }); };
$('btnDisc').onclick = () => { if (!printer.busy) printer.disconnect(); };
const copy = async (text, ok) => { try { await navigator.clipboard.writeText(text); toast(ok); } catch { toast('Kopieren ist hier nicht erlaubt.'); } };
$('btnCopyLog').onclick = () => { $('dlgSettings').close(); copy(printer.lines.join('\n'), 'Protokoll kopiert.'); };
$('btnCopyLink').onclick = () => copy(location.href, 'Link kopiert.');
for (const x of document.querySelectorAll('[data-close]')) x.onclick = () => x.closest('dialog').close();
for (const d of document.querySelectorAll('dialog')) d.onclick = e => { if (e.target === d) d.close(); };

$('noBle').hidden = !!navigator.bluetooth;
addEventListener('pagehide', saveDraft);
loadImages(design).then(structure);
