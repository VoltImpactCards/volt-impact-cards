// Vytvoření objednávky z webu (košík → server)
// ------------------------------------------------------------
// POST /.netlify/functions/vytvorit-objednavku
// { polozky: [ { slug, qty } ], doprava: 'vydejni' | 'adresa' | 'osobni',
//   jmeno, email, telefon, vydejniMisto, vydejniMistoId, casSetkani, adresa, poznamka, jazyk }
// → 200 { ok, cislo, polozky, zboziCelkem, dopravaCena, celkem, mailOdeslan }
// → 409 { ok:false, chyba:'vyprodano', slugy:[…], zprava:'Tento balík se mezitím prodal…' }
//
// 1. Ceny a názvy bere ze zveřejněného products.json (ne z prohlížeče).
// 2. Balíky z PokéSkladu (produkty s receptId) zarezervuje ve skladu – všechny najednou pod
//    jedním zámkem (pravidlo B), pak přepočet (pravidlo C). Když to nejde, objednávka nevznikne.
// 3. Pošle zákazníkovi fakturu a prodávajícímu kopii (stejně jako dřív funkce objednavka).
// Prohlížeč pak objednávku ještě zapíše do Netlify Forms (přehled objednávek v adminu).

import { randomInt } from 'node:crypto';
import { json, nactiJson, chybaServeru } from './_lib/http.mjs';
import { slugyProduktu } from './_lib/github.mjs';
import { sZamkem, rezervuj, prepocitej } from './_lib/stav.mjs';
import { mailConfig, kopieProProdejce, transporter } from '../lib/mail.mjs';
import { fakturaHtml } from './faktura.mjs';
import { fakturaZObjednavky, zpravaProProdejce } from './objednavka.mjs';

const DOPRAVA = {
  vydejni: { cena: 79, cs: 'Zásilkovna – výdejní místo / Z-BOX', en: 'Packeta – pick-up point / Z-BOX' },
  adresa: { cena: 109, cs: 'Zásilkovna – doručení na adresu', en: 'Packeta – home delivery' },
  osobni: { cena: 0, cs: 'Osobní předání – Brno, Hlavní nádraží', en: 'Pick-up in person – Brno main railway station' }
};

const PRODANO = {
  cs: n => `Tento balík se mezitím prodal: ${n}. Odebrali jsme ho z košíku.`,
  en: n => `This bundle has just been sold: ${n}. We have removed it from your cart.`
};

let _testProdukty = null;
/** Jen pro testy – podstrčí obsah products.json. */
export function _nastavTestProdukty(d) { _testProdukty = d; }

async function nactiProdukty(siteUrl) {
  if (_testProdukty) return _testProdukty;
  const r = await fetch(`${siteUrl}/products.json?v=${Date.now()}`, { headers: { 'Cache-Control': 'no-cache' } });
  if (!r.ok) throw new Error(`products.json: HTTP ${r.status}`);
  return r.json();
}

const nazevVJazyce = (p, jazyk) => jazyk === 'en'
  ? (p.titleEn || String(p.title).replace(/\((\d+) ks\)/, '($1 pcs)').replace(/\((\d+) karet\)/, '($1 cards)'))
  : p.title;

function cisloObjednavky() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return '' + String(d.getFullYear()).slice(2) + p(d.getMonth() + 1) + p(d.getDate()) + String(randomInt(100, 1000));
}

const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export default async (req, context) => {
  if (req.method !== 'POST') return json(req, 405, { ok: false, chyba: 'pouzij_post' });
  const v = await nactiJson(req);
  const jazyk = v?.jazyk === 'en' ? 'en' : 'cs';

  // ── kontrola vstupu ──
  const o = {
    jmeno: txt(v?.jmeno, 120), email: txt(v?.email, 160), telefon: txt(v?.telefon, 40),
    vydejniMisto: txt(v?.vydejniMisto, 200), vydejniMistoId: txt(v?.vydejniMistoId, 40),
    casSetkani: txt(v?.casSetkani, 200), adresa: txt(v?.adresa, 300), poznamka: txt(v?.poznamka, 1000)
  };
  const doprava = DOPRAVA[v?.doprava];
  const radky = Array.isArray(v?.polozky) ? v.polozky : [];
  const chyby = [];
  if (!radky.length || radky.length > 100) chyby.push('prazdny_kosik');
  if (!doprava) chyby.push('doprava');
  if (!o.jmeno) chyby.push('jmeno');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.email)) chyby.push('email');
  if (o.telefon.replace(/\D/g, '').length < 9) chyby.push('telefon');
  if (v?.doprava === 'vydejni' && !o.vydejniMisto) chyby.push('vydejni_misto');
  if (v?.doprava === 'adresa' && !o.adresa) chyby.push('adresa');
  if (v?.doprava === 'osobni' && !o.casSetkani) chyby.push('cas');
  if (chyby.length) return json(req, 400, { ok: false, chyba: 'neplatny_vstup', pole: chyby });

  try {
    // ── produkty a ceny ze serveru ──
    const siteUrl = context?.site?.url || process.env.URL || 'https://voltimpactcards.com';
    const data = await nactiProdukty(siteUrl);
    const podleSlugu = new Map();
    for (const [p, slug] of slugyProduktu(data)) podleSlugu.set(slug, p);

    const polozky = [];
    const nedostupne = [];
    for (const r of radky) {
      const slug = String(r?.slug || '');
      const qty = Number(r?.qty);
      const p = podleSlugu.get(slug);
      if (!p || !Number.isInteger(qty) || qty < 1) { nedostupne.push({ slug, nazev: slug }); continue; }
      const vyprodano = p.aktivni === false || p.soldout === true || Number(p.stock) === 0;
      const maxKs = p.receptId ? 1 : Math.max(1, Number(p.stock) || 1);
      if (vyprodano || qty > maxKs) { nedostupne.push({ slug, nazev: nazevVJazyce(p, jazyk) }); continue; }
      polozky.push({ slug, p, qty, cena: Math.round(Number(p.price)), nazev: nazevVJazyce(p, jazyk) });
    }
    if (nedostupne.length) {
      return json(req, 409, { ok: false, chyba: 'vyprodano', slugy: nedostupne.map(x => x.slug), zprava: PRODANO[jazyk](nedostupne.map(x => x.nazev).join(', ')) });
    }

    const cislo = cisloObjednavky();

    // ── rezervace balíků (všechny, nebo žádný) ──
    const balicky = polozky.filter(x => x.p.receptId);
    if (balicky.length) {
      const rez = await sZamkem(async (ctx) => {
        const r = rezervuj(ctx, balicky.map(x => String(x.p.receptId)), { objednavkaId: cislo, zdroj: 'web' });
        if (!r.ok) return r;
        prepocitej(ctx);
        return r;
      });
      if (!rez.ok) {
        const prodane = balicky.filter(x => rez.vyprodano.includes(String(x.p.receptId)));
        return json(req, 409, { ok: false, chyba: 'vyprodano', slugy: prodane.map(x => x.slug), zprava: PRODANO[jazyk](prodane.map(x => x.nazev).join(', ')) });
      }
    }

    // ── souhrn objednávky (stejný formát řádků jako dřív – čte ho admin i faktura) ──
    const zbozi = polozky.reduce((s, x) => s + x.qty * x.cena, 0);
    const celkem = zbozi + doprava.cena;
    const textPolozek = polozky.map(x => `${x.nazev} — ${x.qty}× ${x.cena} Kč = ${x.qty * x.cena} Kč`).join('\n');
    const objednavka = {
      cislo, ...o,
      doprava: doprava[jazyk],
      dopravaCena: doprava.cena === 0 ? 'zdarma' : `${doprava.cena} Kč`,
      polozky: textPolozek,
      zboziCelkem: `${zbozi} Kč`,
      celkem: `${celkem} Kč`,
      jazyk
    };

    // ── faktura zákazníkovi + kopie prodávajícímu (selhání e-mailu objednávku neruší) ──
    let mailOdeslan = false;
    const cfg = mailConfig();
    if (cfg) {
      try {
        const t = transporter(cfg);
        const faktura = fakturaZObjednavky(objednavka);
        await t.sendMail({
          from: `"Volt Impact Cards" <${cfg.from}>`, to: o.email, replyTo: cfg.from,
          subject: jazyk === 'en' ? `Invoice ${faktura.cislo} – order ${cislo} | Volt Impact Cards` : `Faktura ${faktura.cislo} – objednávka ${cislo}`,
          html: fakturaHtml(faktura)
        });
        mailOdeslan = true;
        await t.sendMail({
          from: `"Volt Impact Cards" <${cfg.from}>`, to: kopieProProdejce(cfg), replyTo: o.email,
          subject: `Nová objednávka ${cislo} – ${objednavka.celkem}${jazyk === 'en' ? ' (EN)' : ''}`,
          html: zpravaProProdejce(objednavka)
        });
      } catch (e) { console.error('E-mail objednávky:', e); }
    }

    return json(req, 200, {
      ok: true, cislo,
      polozky: textPolozek,
      zboziCelkem: zbozi,
      dopravaCena: doprava.cena,
      doprava: doprava[jazyk],
      celkem,
      mailOdeslan
    });
  } catch (e) {
    return chybaServeru(req, e);
  }
};
