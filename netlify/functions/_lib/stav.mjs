// Sdílený stav skladu mezi webem a PokéSkladem – Netlify Blobs
// ------------------------------------------------------------
// Úložiště: site-wide store „pokesklad“ (přežije deploye), silná konzistence.
//
//   'stav'                    { posledniPoradi, pocty: { "<sklad>:<cardId>": volnyPocet },
//                               recepty: { receptId: { sklad, karty: [{ cardId, pocet }], stav, slug } } }
//   'objednavky/00000042'     { poradi, objednavkaId, receptId, sklad, karty, zdroj, cas }
//   'davky/<davkaId>'         rozpracovaná dávka z pridat-davku (recepty z předchozích částí)
//   'zamek'                   { cas } – zámek pro změny 'stav'
//
// Pravidla (dohoda s PokéSkladem):
//   A. Vystavení karty neodečítá.
//   B. Rezervace: recept 'vystaveno' + dost volných kusů od každé karty → počty se sníží,
//      recept → 'rezervovano', vznikne objednávka s novým poradi. Jinak se nemění nic.
//   C. Přepočet: recept 'vystaveno', na který už nejsou volné kusy → 'zruseno' (nikdy se nevrací).
//   D. Odesláno: recept → 'prodano'. Storno: počty se vrátí, recept → 'vystaveno'.
//   E. Recept odkazuje na kartu, ne na fyzický kus.

import { getStore } from '@netlify/blobs';

export const STAVY_RECEPTU = ['koncept', 'v_davce', 'vystaveno', 'rezervovano', 'prodano', 'zruseno'];
export const SKLADY = ['david', 'dada', 'spolecny'];

const ZAMEK_CEKANI_MS = 5000;
const ZAMEK_PAUZA_MS = 200;
const ZAMEK_STARY_MS = 20000;

let _testStore = null;
/** Jen pro testy – podstrčí úložiště v paměti. */
export function _nastavTestStore(s) { _testStore = s; }

export function store() {
  return _testStore || getStore({ name: 'pokesklad', consistency: 'strong' });
}

const pauza = ms => new Promise(r => setTimeout(r, ms));
export const klicObjednavky = poradi => `objednavky/${String(poradi).padStart(8, '0')}`;
export const klicKarty = (sklad, cardId) => `${sklad}:${cardId}`;

export function normalizujStav(v) {
  const s = v && typeof v === 'object' ? v : {};
  return {
    posledniPoradi: Number.isInteger(s.posledniPoradi) ? s.posledniPoradi : 0,
    pocty: s.pocty && typeof s.pocty === 'object' ? s.pocty : {},
    recepty: s.recepty && typeof s.recepty === 'object' ? s.recepty : {}
  };
}

export async function nactiStav(s = store()) {
  return normalizujStav(await s.get('stav', { type: 'json' }));
}

/* ── Zámek ── */
async function zamkni(s) {
  const konec = Date.now() + ZAMEK_CEKANI_MS;
  for (;;) {
    const r = await s.setJSON('zamek', { cas: Date.now() }, { onlyIfNew: true });
    if (r && r.modified) return;
    const z = await s.get('zamek', { type: 'json' });
    if (!z) continue;                                   // zámek mezitím zmizel – hned znovu
    if (Date.now() - Number(z.cas || 0) > ZAMEK_STARY_MS) { // zaseknutý zámek (spadlá funkce)
      await s.delete('zamek');
      continue;
    }
    if (Date.now() > konec) {
      const e = new Error('Sklad je právě zaneprázdněný, zkuste to za chvíli znovu.');
      e.kod = 'zamek';
      throw e;
    }
    await pauza(ZAMEK_PAUZA_MS);
  }
}

/**
 * Provede práci pod zámkem. fn(ctx) dostane ctx.stav (lze měnit) a může přidávat
 * objednávky přes ctx.pridejObjednavku(). Změny se uloží jen když fn nastaví ctx.ulozit = true.
 * Objednávky se zapíšou před stavem (při pádu mezi zápisy se nic neztratí, poradi se jen přepíše).
 */
export async function sZamkem(fn) {
  const s = store();
  await zamkni(s);
  try {
    const ctx = {
      store: s,
      stav: await nactiStav(s),
      ulozit: false,
      noveObjednavky: [],
      pridejObjednavku(o) {
        this.stav.posledniPoradi += 1;
        const zaznam = { poradi: this.stav.posledniPoradi, ...o, cas: new Date().toISOString() };
        this.noveObjednavky.push(zaznam);
        return zaznam;
      }
    };
    const vysledek = await fn(ctx);
    if (ctx.ulozit) {
      for (const o of ctx.noveObjednavky) await s.setJSON(klicObjednavky(o.poradi), o);
      await s.setJSON('stav', ctx.stav);
    }
    return vysledek;
  } finally {
    await s.delete('zamek').catch(() => {});
  }
}

/* ── Pravidlo B: rezervace (všechny recepty, nebo žádný) ── */
export function rezervuj(ctx, receptIds, { objednavkaId, zdroj }) {
  const stav = ctx.stav;
  const ids = [...new Set(receptIds.map(String))];
  const potreba = {};
  const neDostupne = [];
  for (const id of ids) {
    const r = stav.recepty[id];
    if (!r || r.stav !== 'vystaveno') { neDostupne.push(id); continue; }
    for (const k of r.karty || []) {
      const key = klicKarty(r.sklad, k.cardId);
      potreba[key] = (potreba[key] || 0) + Number(k.pocet || 0);
    }
  }
  if (!neDostupne.length) {
    for (const [key, n] of Object.entries(potreba)) {
      if (Number(stav.pocty[key] || 0) < n) {
        // které recepty tuhle kartu potřebují
        for (const id of ids) if ((stav.recepty[id].karty || []).some(k => klicKarty(stav.recepty[id].sklad, k.cardId) === key)) neDostupne.push(id);
      }
    }
  }
  if (neDostupne.length) return { ok: false, vyprodano: [...new Set(neDostupne)] };

  for (const [key, n] of Object.entries(potreba)) stav.pocty[key] = Number(stav.pocty[key] || 0) - n;
  const objednavky = ids.map(id => {
    const r = stav.recepty[id];
    r.stav = 'rezervovano';
    r.objednavkaId = String(objednavkaId);
    return ctx.pridejObjednavku({
      objednavkaId: String(objednavkaId), receptId: id, sklad: r.sklad,
      karty: (r.karty || []).map(k => ({ cardId: k.cardId, pocet: k.pocet })), zdroj
    });
  });
  ctx.ulozit = true;
  return { ok: true, objednavky };
}

/* ── Pravidlo C: přepočet – co už nejde sestavit, se ruší ── */
export function prepocitej(ctx) {
  const stav = ctx.stav;
  const zrusene = [];
  for (const [id, r] of Object.entries(stav.recepty)) {
    if (r.stav !== 'vystaveno') continue;
    const chybi = (r.karty || []).some(k => Number(stav.pocty[klicKarty(r.sklad, k.cardId)] || 0) < Number(k.pocet || 0));
    if (chybi) { r.stav = 'zruseno'; zrusene.push(id); }
  }
  if (zrusene.length) ctx.ulozit = true;
  return zrusene;
}

/* ── Pravidlo D: odesláno / storno ── */
export function zmenStav(ctx, { objednavkaId, receptId, stav: novy }) {
  const r = ctx.stav.recepty[String(receptId)];
  if (!r) return { ok: false, status: 404, chyba: 'neznamy_recept' };
  if (r.objednavkaId && String(r.objednavkaId) !== String(objednavkaId)) return { ok: false, status: 409, chyba: 'jina_objednavka' };
  if (novy === 'odeslano') {
    if (r.stav === 'prodano') return { ok: true };                       // opakované volání
    if (r.stav !== 'rezervovano') return { ok: false, status: 409, chyba: 'neplatny_prechod', stav: r.stav };
    r.stav = 'prodano';
  } else if (novy === 'storno') {
    if (r.stav === 'vystaveno' && !r.objednavkaId) return { ok: true };   // už stornováno
    if (r.stav !== 'rezervovano') return { ok: false, status: 409, chyba: 'neplatny_prechod', stav: r.stav };
    for (const k of r.karty || []) {
      const key = klicKarty(r.sklad, k.cardId);
      ctx.stav.pocty[key] = Number(ctx.stav.pocty[key] || 0) + Number(k.pocet || 0);
    }
    r.stav = 'vystaveno';
    delete r.objednavkaId;
  } else {
    return { ok: false, status: 400, chyba: 'neznamy_stav' };
  }
  ctx.ulozit = true;
  return { ok: true };
}

/* ── Pomocné ── */
export function validujPocty(pocty) {
  if (!pocty || typeof pocty !== 'object' || Array.isArray(pocty)) return 'Pole pocty musí být objekt.';
  for (const [k, v] of Object.entries(pocty)) {
    const m = /^([a-z]+):(.+)$/.exec(k);
    if (!m || !SKLADY.includes(m[1])) return `Neplatný klíč karty „${k}“ (očekává se "<sklad>:<cardId>").`;
    if (!Number.isInteger(v) || v < 0) return `Počet u „${k}“ musí být celé číslo ≥ 0.`;
  }
  return null;
}

export function validujKarty(karty) {
  if (!Array.isArray(karty) || !karty.length) return 'Recept musí mít aspoň jednu kartu.';
  for (const k of karty) {
    if (!k || !String(k.cardId || '').trim()) return 'Karta v receptu nemá cardId.';
    if (!Number.isInteger(k.pocet) || k.pocet < 1) return `Počet u karty ${k.cardId} musí být celé číslo ≥ 1.`;
  }
  return null;
}

/** Kontrola „synchronizovanoDo“ – PokéSklad musí mít stažené všechny objednávky. */
export function jeSynchronizovano(stav, synchronizovanoDo) {
  return Number.isInteger(synchronizovanoDo) && stav.posledniPoradi <= synchronizovanoDo;
}
