// POST /.netlify/functions/objednat   (x-api-key) – prodej mimo web (PokéSklad)
// { receptIds: [..], objednavkaId, zdroj: 'jinde' } → { ok, poradi } | 409 { chyba: 'vyprodano' }
// Rezervace všech receptů najednou (pravidlo B), pak přepočet (pravidlo C).
import { json, cors, keyOk, nactiJson, chybaServeru } from './_lib/http.mjs';
import { sZamkem, rezervuj, prepocitej } from './_lib/stav.mjs';

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (!keyOk(req)) return json(req, 401, { ok: false, chyba: 'neplatny_klic' });
  if (req.method !== 'POST') return json(req, 405, { ok: false, chyba: 'pouzij_post' });
  const v = await nactiJson(req);
  const ids = Array.isArray(v?.receptIds) ? v.receptIds.map(x => String(x || '').trim()).filter(Boolean) : [];
  const objednavkaId = String(v?.objednavkaId ?? '').trim();
  if (!ids.length || !objednavkaId || objednavkaId.length > 80) {
    return json(req, 400, { ok: false, chyba: 'neplatny_vstup', zprava: 'Je potřeba receptIds (neprázdné pole) a objednavkaId.' });
  }
  const zdroj = String(v.zdroj || 'jinde').slice(0, 20);
  try {
    const r = await sZamkem(async (ctx) => {
      const rez = rezervuj(ctx, ids, { objednavkaId, zdroj });
      if (!rez.ok) return rez;
      prepocitej(ctx);
      return rez;
    });
    if (!r.ok) return json(req, 409, { ok: false, chyba: 'vyprodano', receptIds: r.vyprodano });
    const poradi = r.objednavky[r.objednavky.length - 1].poradi;
    return json(req, 200, { ok: true, poradi, vsechnaPoradi: r.objednavky.map(o => o.poradi) });
  } catch (e) { return chybaServeru(req, e); }
};

