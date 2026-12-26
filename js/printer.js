// Nelko PM270 über Bluetooth LE: TSPL-Befehle an ff02, Antworten auf ff01.
const SERVICE = 0xff00, WRITE = 0xff02, NOTIFY = 0xff01, ADVERTISED = 0xaf30;
const HEAD_BYTES = 48;
const SPEED = { fast: [180, 8], normal: [180, 18], safe: [100, 30] };
const STATUS = {
  0x01: 'Der Deckel ist offen.', 0x03: 'Papierfehler. Bitte Rolle prüfen.', 0x04: 'Kein Papier eingelegt.',
  0x10: 'Der Drucker ist pausiert.', 0x30: 'Der Akku ist zu schwach.', 0x80: 'Der Druckkopf ist zu heiß. Kurz warten.',
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ascii = s => Uint8Array.from(s, c => c.charCodeAt(0));
const hex = a => Array.from(a, b => b.toString(16).padStart(2, '0')).join(' ');

/** Druckauftrag als Bytes. raster.bits: 1 = schwarz; der Drucker will 0 = schwarz. */
export function buildJob({ rows, mm, bits }, { density, gap, cut, format }) {
  const gray = format === 'gray', classic = format === 'classic';
  const data = new Uint8Array(HEAD_BYTES * rows * (gray ? 4 : 1)).fill(0xff);
  for (let i = 0; i < bits.length; i++) if (bits[i]) {
    if (gray) data[i >> 1] &= i & 1 ? 0xf0 : 0x0f;
    else data[i >> 3] &= ~(0x80 >> (i & 7));
  }
  const head = ascii(
    `SIZE 54 mm,${mm} mm\r\n` +
    (cut && gap > 0 ? `GAP ${gap} mm,0 mm\r\n` : 'GAP 0,0\r\n') +
    `DIRECTION 0,0\r\nDENSITY ${density}\r\nCLS\r\n` +
    // Wie die Hersteller-App: PRINT steht vor BITMAP.
    (classic ? '' : 'PRINT 1,1\r\n') +
    `BITMAP 0,0,${HEAD_BYTES},${rows},${gray ? 8 : 1},`);
  const tail = ascii(classic ? '\r\nPRINT 1\r\n' : '\r\n');
  const job = new Uint8Array(head.length + data.length + tail.length);
  job.set(head); job.set(data, head.length); job.set(tail, head.length + data.length);
  return job;
}

export class Printer extends EventTarget {
  device = null; tx = null; busy = false; info = {}; lines = []; #waiters = new Set();

  get connected() { return !!(this.tx && this.device?.gatt.connected); }
  log(s) {
    this.lines.push(`${new Date().toLocaleTimeString('de-DE')} ${s}`);
    if (this.lines.length > 300) this.lines.shift();
    this.dispatchEvent(new Event('log'));
  }
  #changed() { this.dispatchEvent(new Event('change')); }

  async connect(any = false) {
    if (!navigator.bluetooth) throw new Error('Dieser Browser kann kein Bluetooth. Bitte die Seite in Bluefy öffnen.');
    if (!this.device || any) {
      const device = await navigator.bluetooth.requestDevice(any
        ? { acceptAllDevices: true, optionalServices: [SERVICE] }
        : { filters: [{ namePrefix: 'PM270' }, { services: [ADVERTISED] }], optionalServices: [SERVICE] });
      if (device !== this.device) {
        this.disconnect();
        device.addEventListener('gattserverdisconnected', () => {
          if (device !== this.device) return;
          this.tx = null; this.log('Verbindung getrennt'); this.#changed();
        });
      }
      this.device = device;
    }
    this.log(`Verbinde mit ${this.device.name || 'Drucker'}`);
    try {
      const server = await this.device.gatt.connect();
      const service = await server.getPrimaryService(SERVICE);
      const tx = await service.getCharacteristic(WRITE), rx = await service.getCharacteristic(NOTIFY);
      rx.addEventListener('characteristicvaluechanged', e => {
        const v = e.target.value;
        this.#receive(new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice());
      });
      await rx.startNotifications();
      this.tx = tx;
    } catch (e) {
      const device = this.device;
      this.device = null; this.tx = null;
      device.gatt.disconnect();
      this.log(`Fehler: ${e.message || e}`);
      throw new Error('Verbindung fehlgeschlagen. Ist der Drucker an und die Hersteller-App geschlossen?');
    }
    this.#changed();
    await this.refresh();
  }

  disconnect() { const d = this.device; this.device = null; this.tx = null; d?.gatt.disconnect(); this.#changed(); }

  #receive(bytes) {
    this.log(`< ${hex(bytes)}`);
    for (const w of [...this.#waiters]) w(bytes);
  }
  // Sammelt Antworten, bis pick() etwas liefert. null = keine Antwort in der Zeit.
  #expect(pick, ms) {
    let all = [], timer, waiter;
    const promise = new Promise(resolve => {
      waiter = packet => { all = all.concat([...packet]); const r = pick(all, packet); if (r != null) done(r); };
      const done = r => { clearTimeout(timer); this.#waiters.delete(waiter); resolve(r); };
      timer = setTimeout(done, ms, null);
      this.#waiters.add(waiter);
    });
    return promise;
  }
  async #ask(bytes, pick, ms = 1500) {
    this.log(`> ${hex(bytes)}`);
    const answer = this.#expect(pick, ms);
    await this.#write(bytes);
    return answer;
  }
  #write(part) {
    return this.tx.writeValueWithoutResponse ? this.tx.writeValueWithoutResponse(part) : this.tx.writeValue(part);
  }

  async refresh() {
    const after = word => all => {
      const s = String.fromCharCode(...all), i = s.indexOf(word);
      return i >= 0 && all.length >= i + word.length + 1 ? all.slice(i + word.length) : null;
    };
    const bat = await this.#ask(ascii('BATTERY?\r\n'), after('BATTERY '));
    if (bat) this.info.battery = (bat[0] >> 4) * 10 + (bat[0] & 15);
    const r = await this.#ask(ascii('\x1b!o\r\n'), all => all.length >= 16 ? all.slice(-16) : null);
    // Nur Rollen mit Chip melden ihre Maße.
    this.info.roll = r && r[1] === 0x0c && r[11] && r[13]
      ? { cut: r[7] === 1, gap: r[8], length: r[11], width: r[13] } : null;
    this.#changed();
  }

  /** Wirft bei klarer Störung; schweigt der Drucker, wird trotzdem gedruckt. */
  async check() {
    for (let i = 0; i < 12; i++) {
      const s = await this.#ask(ascii('\x1b!?\r\n'), (_, p) => p.length === 1 ? p[0] : null);
      if (STATUS[s]) throw new Error(STATUS[s]);
      if (s !== 0x20 && s !== 0x02) return;
      await sleep(800);
    }
    throw new Error('Der Drucker ist noch beschäftigt.');
  }

  async print(job, { copies = 1, speed = 'normal', mm = 30, onProgress = () => {} } = {}) {
    if (this.busy) return;
    this.busy = true;
    const [size, pause] = SPEED[speed] || SPEED.normal;
    let started = false;
    try {
      for (let c = 0; c < copies; c++) {
        started = false;
        await this.check();
        this.log(`Druck ${c + 1}/${copies}: ${job.length} Bytes`);
        const finished = this.#expect((_, p) => p.length === 2 && p[0] === 0x63 && p[1] === 0 ? true : null, 600000);
        started = true;
        for (let o = 0; o < job.length; o += size) {
          if (!this.connected) throw new Error('Verbindung abgerissen.');
          await this.#write(job.slice(o, o + size));
          onProgress((c + Math.min(1, (o + size) / job.length)) / copies);
          await sleep(pause);
        }
        // Während des Drucks nicht abfragen, das kann den Drucker stören.
        const ok = await Promise.race([finished, sleep(5000 + mm * 150).then(() => false)]);
        if (!ok) this.log('Keine Fertigmeldung erhalten');
      }
    } catch (e) {
      this.log(`Fehler: ${e.message || e}`);
      if (started) throw new Error('Übertragung abgebrochen. Bitte den Drucker aus- und wieder einschalten und neu verbinden.');
      throw e;
    } finally { this.busy = false; }
  }
}
