// GoldWorth — Turkiye fiyat kaynagi secici.
// Girdiler (workflow curl ile indirir, olmayan atlanir):
//   altinapi.json  (ucretli, Harem)       — varsa ve doluysa aynen kullanilir
//   truncgil.json  (ucretsiz, anahtarsiz) — altinapi yoksa birincil kaynak
//   metals.json    (metals.dev)           — ikisi de yoksa son care: ons x kur
// Cikti: tr.json  { data:[{symbol,category,bid,ask}], updatedAt, stale, source }
//
// altinapi geldigi her calistirmada, her sembol icin "altinapi / referans" orani ogrenilir
// (history/tr-ratios.json). altinapi bittiginde 305 sembolun hepsi ayni isimlerle,
// ogrenilmis oranlarla Truncgil (ya da metals) referansindan uretilir; uygulama degismez.
// history/tr-compare.json: altinapi ile tahminlerin farki (gecis oncesi kontrol icin).

const fs = require('fs');
const path = require('path');

const ROOT = process.env.FEED_ROOT || process.cwd();
const P = (f) => path.join(ROOT, f);
const NOW = process.env.FEED_NOW ? new Date(process.env.FEED_NOW) : new Date();
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(P(f), 'utf8')); } catch { return fb; } };
const writeJson = (f, o, pretty) => { fs.mkdirSync(path.dirname(P(f)), { recursive: true }); fs.writeFileSync(P(f), JSON.stringify(o, null, pretty ? 2 : 0)); };
const num = (x) => { if (typeof x === 'string') x = x.replace(',', '.'); const n = Number(x); return Number.isFinite(n) && n > 0 ? n : null; };
const OZ = 31.1034768;
const ALPHA = 0.3; // oran ogrenme hizi (EMA)
const KEY_SYMBOLS = ['ALTIN', 'KULCEALTIN', 'CEYREK_YENI', 'YARIM_YENI', 'TEK_YENI', 'ATA_YENI', 'GREMESE_YENI', 'AYAR22', 'AYAR14', 'GUMTRY', 'USDTRY', 'EURTRY', 'GBPTRY'];

// ---------- Girdiler ----------
const alt = readJson('altinapi.json', null);
const altRows = alt && Array.isArray(alt.data) ? alt.data.filter((r) => r && r.symbol) : [];
const altOk = altRows.some((r) => r.symbol === 'ALTIN' && num(r.bid));

const tg = readJson('truncgil.json', null);
const tgMid = (k) => {
  const v = tg && tg[k];
  if (!v || typeof v !== 'object') return null;
  const b = num(v.Buying), s = num(v.Selling);
  return b && s ? (b + s) / 2 : b || s;
};
const tgOk = tgMid('USD') != null && tgMid('HAS') != null && tgMid('CEYREKALTIN') != null;

const m = readJson('metals.json', null);
const metals = (m && m.metals) || {};
const cur = (m && m.currencies) || {}; // 1 birim = x USD

// ---------- Referans fiyatlar (TL) ----------
// Bir "kaynak": kod -> TL cinsinden orta fiyat. Doviz kodlari, XAU/XAG/XPT/XPD (ons), ve altin kalemleri.
const usdPer = (code) => num(cur[code]); // metals.dev
const makeSource = (kind) => {
  const usdTry = kind === 'tg' ? tgMid('USD') : (usdPer('TRY') ? 1 / usdPer('TRY') : null);
  if (!usdTry) return null;
  const metalTry = (k) => (num(metals[k]) ? num(metals[k]) * usdTry : null); // TL / ons
  const fx = (code) => {
    if (code === 'TRY') return 1;
    if (code === 'USD') return usdTry;
    if (code === 'XAU') return metalTry('gold');
    if (code === 'XAG') return metalTry('silver');
    if (code === 'XPT') return metalTry('platinum');
    if (code === 'XPD') return metalTry('palladium');
    if (kind === 'tg') { const v = tgMid(code); if (v) return v; }
    const u = usdPer(code);
    return u ? u * usdTry : null;
  };
  const gram = (k) => (metalTry(k) ? metalTry(k) / OZ : null);
  const gold = (tgKey) => (kind === 'tg' ? tgMid(tgKey) : gram('gold')); // metals kaynaginda tum altin kalemleri has grama baglanir
  return {
    kind,
    fx,
    item: {
      HAS: () => gold('HAS'),
      CEYREK: () => gold('CEYREKALTIN'),
      YARIM: () => gold('YARIMALTIN'),
      TEK: () => gold('TAMALTIN'),
      ATA5: () => gold('BESLIALTIN'),
      ATA: () => gold('ATAALTIN'),
      GREMESE: () => gold('GREMSEALTIN'),
      AYAR22: () => gold('YIA'),
      AYAR14: () => gold('14AYARALTIN'),
      GUMUS: () => (kind === 'tg' ? tgMid('GUMUS') : gram('silver')),
      PLATIN: () => (kind === 'tg' ? tgMid('GPL') : gram('platinum')),
      PALADYUM: () => (kind === 'tg' ? tgMid('PAL') : gram('palladium'))
    }
  };
};

// Sembol -> referans anahtari. Once kalem adlari, sonra doviz cifti, en son kategori.
const ITEM_RULES = [
  [/ATA5/, 'ATA5'], [/CEYREK/, 'CEYREK'], [/YARIM/, 'YARIM'], [/TEK_/, 'TEK'], [/ATA_/, 'ATA'],
  [/GREMESE/, 'GREMESE'], [/AYAR22|22AYAR/, 'AYAR22'], [/AYAR14|14AYAR/, 'AYAR14'],
  [/^GUM(US)?TRY$/, 'GUMUS'], [/^PLATIN$/, 'PLATIN'], [/^PALADYUM$/, 'PALADYUM'],
  [/^(ALTIN|KULCEALTIN|BANKAALTIN|BANKA ALTIN|HAUGTRY)$/, 'HAS'], [/GR(AM)? ?ALTIN|Gr Gram/i, 'HAS']
];
const CODES = new Set(['TRY', 'USD', 'XAU', 'XAG', 'XPT', 'XPD', ...Object.keys(cur), ...(tg ? Object.keys(tg) : [])].filter((c) => /^[A-Z]{3}$/.test(c)));
const refKey = (symbol, category) => {
  const base = String(symbol).replace(/^(DS_|G2_)/, '').toUpperCase();
  for (const [re, key] of ITEM_RULES) if (re.test(base)) return 'item:' + key;
  const pr = /^([A-Z]{3})([A-Z]{3})$/.exec(base.replace(/^GUM/, 'XAG'));
  if (pr && CODES.has(pr[1]) && CODES.has(pr[2])) return 'pair:' + pr[1] + pr[2];
  if (/^XAUUSDS?$|^ONS$/.test(base)) return 'pair:XAUUSD';
  if (['GRAM ALTIN', 'SARRAFIYE', 'MADEN'].includes(String(category).toUpperCase())) return 'item:HAS';
  return 'pair:USDTRY';
};
const refValue = (src, key) => {
  if (!src) return null;
  if (key.startsWith('item:')) { const f = src.item[key.slice(5)]; return f ? f() : null; }
  const a = src.fx(key.slice(5, 8)), b = src.fx(key.slice(8, 11));
  return a && b ? a / b : null;
};

const SRC = { tg: tgOk ? makeSource('tg') : null, metals: makeSource('metals') };

// ---------- Oran tablosu ----------
const ratios = readJson('history/tr-ratios.json', null) || { note: 'altinapi / referans oranlari (EMA). Sembol listesi altinapi\'nin son halidir.', symbols: {}, tg: {}, metals: {} };

const predict = (table, src, sym) => {
  const r = ratios[table][sym.symbol];
  const ref = refValue(src, sym.key);
  if (!r || !ref) return null;
  return { bid: r.b * ref, ask: r.a * ref };
};

// ---------- Cikti ----------
let out;
if (altOk) {
  // 1) altinapi var: aynen kullan, oranlari ogren, tahminleri karsilastir
  const compare = readJson('history/tr-compare.json', null) || { note: 'altinapi alis fiyatina gore tahmin farki (%). tg=Truncgil, m=ons x kur.', rows: [] };
  const cmp = { t: NOW.toISOString() };
  for (const r of altRows) {
    const bid = num(r.bid), ask = num(r.ask);
    const key = refKey(r.symbol, r.category);
    ratios.symbols[r.symbol] = bid ? { category: r.category, key } : { category: r.category, key, raw: { bid: r.bid ?? null, ask: r.ask ?? null } };
    for (const table of ['tg', 'metals']) {
      const src = SRC[table];
      const ref = refValue(src, key);
      if (KEY_SYMBOLS.includes(r.symbol) && bid) {
        const p = predict(table, src, { symbol: r.symbol, key });
        if (p) cmp[(table === 'tg' ? 'tg:' : 'm:') + r.symbol] = Number((((p.bid - bid) / bid) * 100).toFixed(2));
      }
      if (!ref || !bid) continue;
      const rb = bid / ref, ra = (ask || bid) / ref;
      const o = ratios[table][r.symbol];
      ratios[table][r.symbol] = o
        ? { b: o.b + ALPHA * (rb - o.b), a: o.a + ALPHA * (ra - o.a), n: (o.n || 0) + 1 }
        : { b: rb, a: ra, n: 1 };
    }
  }
  if (Object.keys(cmp).length > 1) { compare.rows.push(cmp); compare.rows = compare.rows.slice(-400); }
  writeJson('history/tr-compare.json', compare);
  ratios.updatedAt = NOW.toISOString();
  writeJson('history/tr-ratios.json', ratios);
  out = { data: altRows, updatedAt: alt.updatedAt || null, stale: alt.stale === true, source: 'altinapi' };
} else {
  // 2) altinapi yok: once Truncgil, o da yoksa metals ile tum sembolleri uret
  const table = SRC.tg ? 'tg' : 'metals';
  const src = SRC[table];
  const data = [];
  for (const [symbol, info] of Object.entries(ratios.symbols)) {
    const p = predict(table, src, { symbol, key: info.key });
    if (!p) { if (info.raw) data.push({ symbol, category: info.category, ...info.raw }); continue; } // altinapi'de de bos olan kalemler aynen
    const dec = p.bid >= 1000 ? 2 : p.bid >= 10 ? 4 : 6;
    data.push({ symbol, category: info.category, bid: Number(p.bid.toFixed(dec)), ask: Number(Math.max(p.ask, p.bid).toFixed(dec)) });
  }
  let updatedAt = NOW.toISOString(), stale = table !== 'tg';
  if (table === 'tg' && tg.Update_Date) {
    const t = new Date(String(tg.Update_Date).replace(' ', 'T') + '+03:00');
    if (!isNaN(t)) { updatedAt = t.toISOString(); stale = NOW - t > 60 * 60 * 1000; }
  }
  out = { data, updatedAt, stale, source: table === 'tg' ? 'truncgil' : 'metals' };
  console.log(`altinapi yok -> ${out.source} ile ${data.length} sembol uretildi`);
}

if (!out.data.some((r) => r.symbol === 'ALTIN')) { console.error('TR fiyat uretilemedi (ALTIN yok)'); process.exit(1); }
writeJson('tr.json', out);
console.log(`TR kaynak: ${out.source}, ${out.data.length} sembol`);
