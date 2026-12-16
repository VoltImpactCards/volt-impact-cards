// PokéSklad → web: vystavení dávky balíků („receptů“)
// ------------------------------------------------------------
// POST /.netlify/functions/pridat-davku      hlavička x-api-key: <POKESKLAD_API_KEY>
//
// { davkaId, cast, celkem, provedl, synchronizovanoDo,
//   produkty: [ { receptId, sklad, nazev, slug, cena, popis, vlastnosti, skupina,
//                 karty: [ { cardId, pocet } ], obrazky: [ { nazev, data } ] } ],
//   pocty: { "<sklad>:<cardId>": volnyPocet },   // jen v poslední části
//   deaktivovat: [receptId] }                     // jen v poslední části
// → { ok, commitSha }  |  409 { chyba: 'nesynchronizovano' }
//
// Každá část = jeden commit (fotky + products.json). Části před poslední mají ve zprávě
// [skip netlify], takže nespouští deploy – web se přestaví až po poslední části.
// Jediná funkce, která smí commitovat do GitHubu (kromě staršího pridat-produkt).
// Stav skladu (Netlify Blobs) se zapisuje AŽ po úspěšném commitu poslední části.

import { json, cors, keyOk, nactiJson, chybaServeru } from './_lib/http.mjs';
import { hlavaVetve, nactiSoubor, vytvorBlob, commitniSoubory, slugify, slugyProduktu } from './_lib/github.mjs';
import { store, nactiStav, sZamkem, prepocitej, jeSynchronizovano, validujKarty, validujPocty, SKLADY } from './_lib/stav.mjs';
import { deriveSeries, decodeImage, cleanText, SKLADY as SKLAD_NAZVY } from './pridat-produkt.mjs';

const GROUPS = ['bulks', 'decks', 'singles'];
const MAX_PRODUKTU = 60;
const MAX_IMGS = 8;

function validuj(v) {
  const e = [];
  if (!v || typeof v !== 'object') return ['Tělo požadavku musí být JSON objekt.'];
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(String(v.davkaId ?? ''))) e.push('davkaId: 1–80 znaků A–Z, 0–9, _ . : -');
  if (!Number.isInteger(v.celkem) || v.celkem < 1 || v.celkem > 500) e.push('celkem musí být celé číslo 1–500.');
  if (!Number.isInteger(v.cast) || v.cast < 1 || v.cast > v.celkem) e.push('cast musí být celé číslo 1…celkem.');
  if (!Number.isInteger(v.synchronizovanoDo) || v.synchronizovanoDo < 0) e.push('synchronizovanoDo musí být celé číslo ≥ 0.');
  if (!Array.isArray(v.produkty)) e.push('produkty musí být pole.');
  else if (v.produkty.length > MAX_PRODUKTU) e.push(`Maximálně ${MAX_PRODUKTU} produktů v jedné části.`);
  const posledni = v.cast === v.celkem;
  if (v.pocty !== undefined) {
    if (!posledni) e.push('pocty se posílají jen v poslední části.');
    else { const ch = validujPocty(v.pocty); if (ch) e.push(ch); }
  }
  if (v.deaktivovat !== undefined) {
    if (!posledni) e.push('deaktivovat se posílá jen v poslední části.');
    else if (!Array.isArray(v.deaktivovat) || v.deaktivovat.some(x => !String(x || '').trim())) e.push('deaktivovat musí být pole receptId.');
  }
  const ids = new Set();
  (Array.isArray(v.produkty) ? v.produkty : []).forEach((p, i) => {
    const kde = `Produkt ${i + 1}`;
    const rid = String(p?.receptId ?? '').trim();
    if (!rid || rid.length > 80) e.push(`${kde}: chybí receptId.`);
    else if (ids.has(rid)) e.push(`${kde}: receptId ${rid} je v části dvakrát.`);
    ids.add(rid);
    if (!SKLADY.includes(String(p?.sklad ?? ''))) e.push(`${kde}: neznámý sklad (povoleno: ${SKLADY.join(', ')}).`);
    if (!cleanText(p?.nazev, 120) || !slugify(p?.nazev)) e.push(`${kde}: chybí název (musí obsahovat písmeno nebo číslo).`);
    if (!Number.isFinite(Number(p?.cena)) || Number(p?.cena) <= 0) e.push(`${kde}: cena musí být kladné číslo v Kč.`);
    if (p?.skupina !== undefined && !GROUPS.includes(p.skupina)) e.push(`${kde}: skupina musí být ${GROUPS.join(' | ')}.`);
    const ck = validujKarty(p?.karty); if (ck) e.push(`${kde}: ${ck}`);
    const imgs = Array.isArray(p?.obrazky) ? p.obrazky : [];
    if (!imgs.length) e.push(`${kde}: chybí fotka.`);
    if (imgs.length > MAX_IMGS) e.push(`${kde}: maximálně ${MAX_IMGS} fotek.`);
    if (p?.vlastnosti !== undefined && !Array.isArray(p.vlastnosti)) e.push(`${kde}: vlastnosti musí být pole textů.`);
  });
  return e;
}

// Záznam produktu ve stejném tvaru jako pridat-produkt / admin.html
function sestavProdukt(p, imgPaths) {
  const group = GROUPS.includes(p.skupina) ? p.skupina : 'bulks';
  const type = group === 'decks' ? 'Deck' : group === 'singles' ? 'Single' : 'Bulk';
  const derived = deriveSeries(p.sety || p.sets || [], group);
  const features = (Array.isArray(p.vlastnosti) ? p.vlastnosti : []).map(f => cleanText(f, 160)).filter(Boolean).slice(0, 12);
  if (!features.some(f => /near mint|\(nm\)/i.test(f))) features.unshift('Near Mint (NM) stav');
  return {
    group,
    product: {
      imgs: imgPaths,
      title: cleanText(p.nazev, 120),
      price: Math.round(Number(p.cena)),
      stock: 1,                                   // balík je vždy jeden; dostupnost řídí sklad (Blobs)
      series: cleanText(p.series, 40) || derived.series,
      era: cleanText(p.era, 20) || derived.era,
      seriesLabel: cleanText(p.seriesLabel, 60) || derived.seriesLabel,
      type,
      desc: cleanText(p.popis, 1500),
      features,
      featured: false,
      addedAt: new Date().toISOString().slice(0, 10),
      source: 'pokesklad',
      pokeskladId: String(p.receptId),
      receptId: String(p.receptId),
      aktivni: true,
      zdrojSklad: String(p.sklad),
      zdrojSkladNazev: SKLAD_NAZVY[p.sklad],
      // volitelný druh mixu (evoluce | master | typ | ostatni); bez něj ho web pozná z názvu
      ...(['evoluce', 'master', 'typ', 'ostatni'].includes(p.podkategorie) ? { podkategorie: p.podkategorie } : {})
    }
  };
}

const najdiPodleReceptu = (data, rid) => {
  for (const g of GROUPS) for (const p of data[g] || []) if (p && p.receptId === rid) return p;
  return null;
};

/** Sestaví a (je-li potřeba) odešle commit jedné části. Při souběhu (422) zkusí znovu. */
async function commitniCast(v, { posledni, cekaNaDeploy }, pokus = 1) {
  const { headSha, treeSha } = await hlavaVetve();
  const raw = await nactiSoubor('products.json', headSha);
  const data = JSON.parse(raw);
  for (const g of GROUPS) if (!Array.isArray(data[g])) data[g] = [];

  const soubory = [];
  const nove = [];
  // fotky + nové produkty (stejný receptId podruhé nepřidáváme)
  for (const [j, p] of v.produkty.entries()) {
    if (najdiPodleReceptu(data, String(p.receptId))) continue;
    const dekodovane = p.obrazky.map(decodeImage);
    const base = slugify(p.nazev).slice(0, 40) || 'balik';
    const stamp = Date.now().toString(36) + j.toString(36);
    const cesty = dekodovane.map((d, i) => `img/pks-${base}-${stamp}-${i + 1}.${d.ext}`);
    const shas = [];
    for (const d of dekodovane) shas.push(await vytvorBlob(d.b64));
    cesty.forEach((path, i) => soubory.push({ path, sha: shas[i] }));
    const { group, product } = sestavProdukt(p, cesty);
    data[group].push(product);                     // nové vždy na konec skupiny (adresy ostatních se nemění)
    nove.push(product);
  }
  // deaktivace – produkt zůstává (adresa se nemění), jen přestane být v nabídce
  let deaktivovano = 0;
  if (posledni && Array.isArray(v.deaktivovat)) {
    for (const rid of v.deaktivovat.map(String)) {
      const p = najdiPodleReceptu(data, rid);
      if (p && p.aktivni !== false) { p.aktivni = false; deaktivovano++; }
    }
  }

  const zmeny = nove.length > 0 || deaktivovano > 0;
  let commitSha = headSha;
  let commitnuto = false;
  if (zmeny || (posledni && cekaNaDeploy)) {
    if (zmeny) {
      const indent = /\n {4}"/.test(raw.slice(0, 200)) ? 4 : 2;
      const novyJson = JSON.stringify(data, null, indent) + (raw.endsWith('\n') ? '\n' : '');
      soubory.push({ path: 'products.json', sha: await vytvorBlob(Buffer.from(novyJson, 'utf8').toString('base64')) });
    }
    const popis = [
      nove.length ? `${nove.length} nových` : '',
      deaktivovano ? `${deaktivovano} staženo` : '',
      !zmeny ? 'spuštění přestavby' : ''
    ].filter(Boolean).join(', ');
    const zprava = `PokéSklad: dávka ${v.davkaId} – část ${v.cast}/${v.celkem} (${popis})`
      + (v.provedl ? ` – ${cleanText(v.provedl, 60)}` : '')
      + (posledni ? '' : ' [skip netlify]');
    try {
      commitSha = await commitniSoubory({ headSha, treeSha, soubory, zprava });
      commitnuto = true;
    } catch (e) {
      if (e.status === 422 && pokus < 4) return commitniCast(v, { posledni, cekaNaDeploy }, pokus + 1);
      throw e;
    }
  }

  // recepty této části s jejich skutečnou adresou na webu
  const slugy = slugyProduktu(data);
  const recepty = {};
  for (const p of v.produkty) {
    const rid = String(p.receptId);
    const prod = najdiPodleReceptu(data, rid);
    recepty[rid] = {
      sklad: String(p.sklad),
      karty: p.karty.map(k => ({ cardId: String(k.cardId), pocet: k.pocet })),
      slug: (prod && slugy.get(prod)) || slugify(p.slug || p.nazev)
    };
  }
  return { commitSha, commitnuto, zmeny, recepty };
}

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (!keyOk(req)) return json(req, 401, { ok: false, chyba: 'neplatny_klic' });
  if (req.method !== 'POST') return json(req, 405, { ok: false, chyba: 'pouzij_post' });
  if (!process.env.GITHUB_TOKEN) return json(req, 500, { ok: false, chyba: 'chybi_github_token' });

  const v = await nactiJson(req);
  const errs = validuj(v);
  if (errs.length) return json(req, 400, { ok: false, chyba: 'neplatny_vstup', zprava: errs.join(' ') });

  const posledni = v.cast === v.celkem;
  try {
    const s = store();
    const klicDavky = `davky/${v.davkaId}`;
    const davka = (await s.get(klicDavky, { type: 'json' })) || { recepty: {}, cekaNaDeploy: false };

    // předběžná kontrola, ať zbytečně necommitujeme (definitivní kontrola je pod zámkem níže)
    if (posledni && !jeSynchronizovano(await nactiStav(s), v.synchronizovanoDo)) {
      return json(req, 409, { ok: false, chyba: 'nesynchronizovano' });
    }

    let r;
    try {
      r = await commitniCast(v, { posledni, cekaNaDeploy: davka.cekaNaDeploy === true });
    } catch (e) {
      const msg = String(e.message || e);
      if (msg.startsWith('Fotka')) return json(req, 400, { ok: false, chyba: 'neplatna_fotka', zprava: msg });
      return json(req, 502, { ok: false, chyba: 'github', zprava: msg });
    }

    Object.assign(davka.recepty, r.recepty);
    if (!posledni) {
      if (r.zmeny) davka.cekaNaDeploy = true;      // část je v GitHubu, ale ještě nenasazená
      await s.setJSON(klicDavky, davka);
      return json(req, 200, { ok: true, commitSha: r.commitSha });
    }
    if (r.commitnuto) davka.cekaNaDeploy = false;

    // poslední část: zápis do skladu až teď, po úspěšném commitu
    const vysledek = await sZamkem(async (ctx) => {
      if (!jeSynchronizovano(ctx.stav, v.synchronizovanoDo)) return { nesynchronizovano: true };
      for (const [rid, rec] of Object.entries(davka.recepty)) {
        const stavajici = ctx.stav.recepty[rid];
        if (stavajici) { if (!stavajici.slug && rec.slug) stavajici.slug = rec.slug; continue; } // idempotence
        ctx.stav.recepty[rid] = { sklad: rec.sklad, karty: rec.karty, stav: 'vystaveno', slug: rec.slug };
      }
      if (v.pocty) ctx.stav.pocty = { ...v.pocty };
      for (const rid of (v.deaktivovat || []).map(String)) {
        const rec = ctx.stav.recepty[rid];
        if (rec && rec.stav !== 'rezervovano') delete ctx.stav.recepty[rid]; // rozpracovanou objednávku nerušíme
      }
      prepocitej(ctx);
      ctx.ulozit = true;
      return { ok: true };
    });

    if (vysledek.nesynchronizovano) {
      await s.setJSON(klicDavky, davka);           // po synchronizaci stačí poslat poslední část znovu
      return json(req, 409, { ok: false, chyba: 'nesynchronizovano' });
    }
    await s.delete(klicDavky).catch(() => {});
    return json(req, 200, { ok: true, commitSha: r.commitSha });
  } catch (e) {
    return chybaServeru(req, e);
  }
};
