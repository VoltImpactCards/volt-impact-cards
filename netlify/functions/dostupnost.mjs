// GET /.netlify/functions/dostupnost   (veřejné, bez klíče)
// → { [receptId]: true | false }  – true jen pro recept ve stavu 'vystaveno'.
// CDN odpověď drží 60 s (Netlify-CDN-Cache-Control), prohlížeč si ji neukládá.
// O skutečné dostupnosti vždy rozhoduje rezervace při objednávce.
import { store, nactiStav } from './_lib/stav.mjs';

export default async (req) => {
  if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  try {
    const stav = await nactiStav(store());
    const out = {};
    for (const [id, r] of Object.entries(stav.recepty)) out[id] = r.stav === 'vystaveno';
    return new Response(JSON.stringify(out), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=0',
        'Netlify-CDN-Cache-Control': 'public, s-maxage=60'
      }
    });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({}), { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
};
