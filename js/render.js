// Entwurf -> 1-Bit-Raster. 1 = schwarz. Der Druckkopf hat 384 Punkte (48 mm) bei 203 dpi.
export const HEAD = 384;
export const MIN_MM = 13, MAX_MM = 250;
export const mmToDots = mm => Math.round(mm * 203 / 25.4);

const FONTS = {
  sans: '-apple-system, "Helvetica Neue", Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'Menlo, "Courier New", monospace',
  hand: '"Bradley Hand", "Marker Felt", "Comic Sans MS", cursive',
};
const PAD = 10, GAP = 10;
const EMOJI = /\p{Extended_Pictographic}/u;

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = Math.max(1, Math.ceil(h));
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  return [c, g];
}
const measure = document.createElement('canvas').getContext('2d');

function wrap(text, font, max) {
  measure.font = font;
  const fits = s => measure.measureText(s).width <= max;
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (let word of para.split(/\s+/)) {
      const joined = line ? line + ' ' + word : word;
      if (fits(joined)) { line = joined; continue; }
      if (line) out.push(line);
      while (!fits(word)) {
        const chars = [...word];
        let n = chars.length - 1;
        while (n > 1 && !fits(chars.slice(0, n).join(''))) n--;
        if (n < 1) break;
        out.push(chars.slice(0, n).join(''));
        word = chars.slice(n).join('');
      }
      line = word;
    }
    out.push(line);
  }
  return out;
}

function toBits(canvas, dither, bright = 0, contrast = 0) {
  const { width: w, height: h } = canvas;
  const d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h), k = 1 + contrast / 100;
  for (let i = 0; i < lum.length; i++) {
    const v = d[i * 4] * .299 + d[i * 4 + 1] * .587 + d[i * 4 + 2] * .114;
    lum[i] = Math.min(255, Math.max(0, (v - 128) * k + 128 + bright * 1.28));
  }
  const bits = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, black = lum[i] < 128;
    bits[i] = black ? 1 : 0;
    if (!dither) continue;
    const e = lum[i] - (black ? 0 : 255);
    if (x + 1 < w) lum[i + 1] += e * 7 / 16;
    if (y + 1 < h) {
      if (x) lum[i + w - 1] += e * 3 / 16;
      lum[i + w] += e * 5 / 16;
      if (x + 1 < w) lum[i + w + 1] += e / 16;
    }
  }
  return { w, h, bits };
}

const wifiEsc = s => String(s).replace(/([\\;,:"])/g, '\\$1');
export const qrText = b => b.mode === 'wifi'
  ? (b.ssid ? `WIFI:T:${b.pass ? 'WPA' : 'nopass'};S:${wifiEsc(b.ssid)};${b.pass ? `P:${wifiEsc(b.pass)};` : ''};` : '')
  : b.text;

// Zeichnet ein Element in voller Breite W, skaliert mit Faktor k.
function drawBlock(b, W, k, img) {
  const inner = W - 2 * PAD;
  if (b.type === 'text') {
    const size = Math.max(12, Math.round(b.size * k));
    const font = `${b.bold ? 700 : 400} ${size}px ${FONTS[b.font] || FONTS.sans}`;
    const lines = wrap(b.text, font, inner), lh = Math.round(size * 1.2), vp = b.invert ? 6 : 0;
    const [c, g] = makeCanvas(W, lines.length * lh + 2 * vp);
    if (b.invert) { g.fillRect(0, 0, W, c.height); g.fillStyle = '#fff'; }
    g.font = font; g.textBaseline = 'middle'; g.textAlign = b.align;
    const x = b.align === 'left' ? PAD : b.align === 'right' ? W - PAD : W / 2;
    lines.forEach((t, i) => g.fillText(t, x, vp + i * lh + lh / 2));
    return toBits(c, EMOJI.test(b.text));
  }
  if (b.type === 'list') {
    const size = Math.max(12, Math.round(b.size * k)), font = `400 ${size}px ${FONTS.sans}`;
    const lh = Math.round(size * 1.35), box = Math.round(size * .8), indent = box + Math.round(size * .45);
    const items = b.text.split('\n').filter(t => t.trim()).map(t => wrap(t.trim(), font, inner - indent));
    const [c, g] = makeCanvas(W, Math.max(1, items.reduce((n, i) => n + i.length, 0)) * lh);
    g.font = font; g.textBaseline = 'middle'; g.lineWidth = Math.max(2, Math.round(size / 13));
    let y = 0;
    for (const lines of items) {
      g.strokeRect(PAD + 1, Math.round(y + (lh - box) / 2), box, box);
      for (const t of lines) { g.fillText(t, PAD + indent, y + lh / 2); y += lh; }
    }
    return toBits(c, EMOJI.test(b.text));
  }
  if (b.type === 'line') {
    const [c, g] = makeCanvas(W, 5);
    if (b.dashed) for (let x = PAD; x < W - PAD; x += 16) g.fillRect(x, 1, 9, 3);
    else g.fillRect(PAD, 1, inner, 3);
    return toBits(c, false);
  }
  if (b.type === 'qr') {
    const text = qrText(b);
    if (!text) return null;
    const q = window.qrcode(0, 'M');
    try { q.addData(text, 'Byte'); q.make(); }
    catch { throw new Error('Zu viel Text für einen QR-Code.'); }
    const n = q.getModuleCount();
    // Ganze Punkte je Modul, sonst wird der Code unscharf.
    const cell = Math.max(2, Math.floor(inner * b.width / 100 * k / (n + 4)));
    const side = cell * n, m = cell * 2;
    const [c, g] = makeCanvas(W, side + 2 * m);
    const x0 = Math.round((W - side) / 2);
    for (let r = 0; r < n; r++) for (let s = 0; s < n; s++)
      if (q.isDark(r, s)) g.fillRect(x0 + s * cell, m + r * cell, cell, cell);
    return toBits(c, false);
  }
  if (b.type === 'jersey') {
    const w = Math.round(W * b.width / 100 * k), s = w / 100, h = Math.round(92 * s);
    const [c, g] = makeCanvas(W, h);
    g.translate((W - w) / 2, 0); g.scale(s, s);
    g.beginPath();
    g.moveTo(34, 3); g.quadraticCurveTo(50, 15, 66, 3); g.lineTo(78, 7); g.lineTo(98, 30); g.lineTo(84, 42); g.lineTo(77, 35);
    g.lineTo(77, 89); g.lineTo(23, 89); g.lineTo(23, 35); g.lineTo(16, 42); g.lineTo(2, 30); g.lineTo(22, 7); g.closePath();
    g.lineWidth = 2.2; g.lineJoin = 'round';
    if (b.dark) g.fill();
    g.stroke();
    g.fillStyle = b.dark ? '#fff' : '#000'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    const put = (t, y, size, max) => {
      g.font = `800 ${size}px ${FONTS.sans}`;
      const fit = Math.min(size, size * max / Math.max(1, g.measureText(t).width));
      g.font = `800 ${fit}px ${FONTS.sans}`; g.fillText(t, 50, y);
    };
    put(b.name.trim().toUpperCase(), 32, 11, 48);
    put(b.number.trim(), 77, 50, 48);
    return toBits(c, false);
  }
  if (b.type === 'image') {
    if (!img) return null;
    const turned = b.turn % 2 === 1;
    const iw = turned ? img.naturalHeight : img.naturalWidth, ih = turned ? img.naturalWidth : img.naturalHeight;
    const w = Math.max(8, Math.round(W * b.width / 100 * k)), h = Math.max(1, Math.round(w * ih / iw));
    const [c, g] = makeCanvas(W, h);
    g.imageSmoothingQuality = 'high';
    g.translate(W / 2, h / 2); g.rotate(b.turn * Math.PI / 2);
    g.drawImage(img, -(turned ? h : w) / 2, -(turned ? w : h) / 2, turned ? h : w, turned ? w : h);
    return toBits(c, b.dither, b.bright, b.contrast);
  }
  return null;
}

/** @returns {{rows:number, mm:number, bits:Uint8Array, overflow:boolean, shrunk:boolean, empty:boolean}} */
export function render(design, images) {
  const cut = design.kind === 'cut', rot = design.rot;
  const fixedMm = cut ? design.cutLen : design.rotLen;
  const W = rot ? mmToDots(fixedMm) : HEAD;
  const maxH = rot ? HEAD : cut ? mmToDots(design.cutLen) : Infinity;
  const room = maxH - 2 * PAD;

  let parts, height, k = 1;
  for (;;) {
    parts = design.blocks.map(b => drawBlock(b, W, k, images.get(b.src))).filter(Boolean);
    height = parts.reduce((n, p) => n + p.h, 0) + Math.max(0, parts.length - 1) * GAP;
    if (height <= room || k < .2) break;
    k *= .93;
  }
  const limit = mmToDots(MAX_MM);
  let H = maxH, mm = fixedMm;
  let overflow = height > room;
  if (!rot && !cut) {
    mm = Math.max(MIN_MM, Math.ceil((height + 2 * PAD) * 25.4 / 203));
    if (mm > MAX_MM) { mm = MAX_MM; overflow = height + 2 * PAD > limit; }
    H = mmToDots(mm);
  }
  const page = new Uint8Array(W * H);
  let y = Math.max(PAD, Math.floor((H - height) / 2));
  if (!rot && !cut) y = PAD;
  for (const p of parts) {
    const n = Math.min(p.h, H - y);
    if (n > 0) page.set(p.bits.subarray(0, n * W), y * W);
    y += p.h + GAP;
  }
  let bits = page, rows = H;
  if (rot) {
    rows = W; bits = new Uint8Array(HEAD * rows);
    for (let r = 0; r < H; r++) for (let x = 0; x < W; x++) bits[x * HEAD + (HEAD - 1 - r)] = page[r * W + x];
  }
  // Letzte Zeilen weiß: Der Kopf ist beim Auswerfen noch heiß.
  bits.fill(0, (rows - 2) * HEAD);
  return { rows, mm, bits, overflow, shrunk: k < 1, empty: !bits.includes(1) };
}

export function paint(canvas, { rows, bits }, rot) {
  const w = rot ? rows : HEAD, h = rot ? HEAD : rows;
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d'), im = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = bits[rot ? x * HEAD + (HEAD - 1 - y) : y * HEAD + x] ? 24 : 255, i = (y * w + x) * 4;
    im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
}
