// POST /.netlify/functions/zrusit-recept   (x-api-key = POKESKLAD_API_KEY)
// { receptIds: [..] } → { ok, zruseno: [..], odmitnuto: [..] }
// Stáhne balíky z prodeje BEZ přestavby webu: pod zámkem nastaví recepty ve skladu (Netlify Blobs)
// na 'zruseno' a přepočítá dostupnost. Do GitHubu nic necommituje.
// Recepty 'rezervovano' a 'prodano' nemění (vrátí je v odmitnuto). Zrušený recept se už nevrací.
// Recept, který ve skladu není, se zapíše jako zrušený, aby ho PokéSklad při synchronizaci viděl.
import { json, cors, keyOk, nactiJson, chybaServeru } from './_lib/http.mjs';
import { sZamkem, prepocitej } from './_lib/stav.mjs';

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (!keyOk(req)) return json(req, 401, { ok: false, chyba: 'neplatny_klic' });
  if (req.method !== 'POST') return json(req, 405, { ok: false, chyba: 'pouzij_post' });
  const v = await nactiJson(req);
  const ids = Array.isArray(v?.receptIds) ? [...new Set(v.receptIds.map(x => String(x ?? '').trim()).filter(Boolean))] : [];
  if (!ids.length || ids.length > 200 || ids.some(id => id.length > 80)) {
    return json(req, 400, { ok: false, chyba: 'neplatny_vstup', zprava: 'receptIds musí být neprázdné pole (max. 200 ID).' });
  }
  try {
    const r = await sZamkem(async (ctx) => {
      const zruseno = [];
      const odmitnuto = [];
      for (const id of ids) {
        const rec = ctx.stav.recepty[id];
        if (rec && (rec.stav === 'rezervovano' || rec.stav === 'prodano')) { odmitnuto.push(id); continue; }
        if (!rec) ctx.stav.recepty[id] = { sklad: null, karty: [], stav: 'zruseno', slug: '' };
        else rec.stav = 'zruseno';
        zruseno.push(id);
      }
      prepocitej(ctx);
      ctx.ulozit = zruseno.length > 0 || ctx.ulozit;
      return { zruseno, odmitnuto };
    });
    return json(req, 200, { ok: true, zruseno: r.zruseno, odmitnuto: r.odmitnuto });
  } catch (e) { return chybaServeru(req, e); }
};
