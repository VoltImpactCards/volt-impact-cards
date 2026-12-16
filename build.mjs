/* Generátor samostatných stránek produktů pro Volt Impact Cards.
   Spouští se automaticky při každém nasazení na Netlify (viz netlify.toml).
   Čte products.json a vytváří /karta/<slug>/index.html + /karta/index.html + sitemap.xml */

import { readFile, writeFile, mkdir, rm, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const SITE = 'https://voltimpactcards.com';
const MAIL = 'voltimpactcards@gmail.com';
const WA = '420605886256';
const OUT = 'karta';

/* ── Údaje prodávajícího ──
   Doplň IČO (a případně adresu sídla) – promítne se do zápatí i do všech právních dokumentů. */
const SELLER = {
  jmeno: 'David Vaněček',
  ico: '10895060',
  adresa: 'Nemojany 155, 683 03 Nemojany',
  ucet: '3429264010/3030',
  dph: false               // false = neplátce DPH
};
const seller = (k, fallback = '—') => SELLER[k] ? SELLER[k] : fallback;

const ERA_LABELS = { original:'Original', neo:'Neo', ecard:'e-Card', ex:'EX', dp:'Diamond & Pearl',
  platinum:'Platinum', hgss:'HeartGold & SoulSilver', bw:'Black & White', xy:'XY', sm:'Sun & Moon',
  swsh:'Sword & Shield', sv:'Scarlet & Violet', mega:'Mega Evolution', mix:'Mix' };

const esc = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
const slugify = s => norm(s).replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');

/* ── Zmenšené fotky ve WebP ──
   Z každé fotky v img/ se při nasazení vyrobí 3 menší verze: img/s/ (400 px, karty v nabídce),
   img/m/ (800 px, karty na velkých displejích) a img/l/ (1200 px, detail produktu).
   Kdyby verze chyběla, obrázek si sám načte originál (onerror). */
const VARIANTY = { s: 400, m: 800, l: 1200 };
const lzeZmensit = src => /^img\/[^/]+\.(jpe?g|png)$/i.test(src || '');
const vimg = (src, v) => lzeZmensit(src) ? `img/${v}/${src.slice(4)}.webp` : src;
/* ── Česká typografie ──
   Před zápisem každé stránky doplníme nezlomitelné mezery (U+00A0), aby na konci řádku nezůstávaly
   jednopísmenné předložky a spojky, čísla se neoddělovala od jednotek a pomlčka nezačínala řádek.
   Mění se jen text mezi značkami — skripty, styly a atributy zůstávají beze změny. */
const NBSP = ' ';
function typoText(t) {
  return t
    .replace(/(?<![\p{L}\p{N}&#;])([ksvzouaiKSVZOUAI]) +(?=\S)/gu, `$1${NBSP}`)          // v Brně, k hraní, a…
    .replace(/(\d) +(?=(?:Kč|ks|kg|dnů|dny|dní|dne|let|měsíců|hodin|pracovní|pracovních|kalendářních|%|×)(?!\p{L}))/gu, `$1${NBSP}`) // 79 Kč, 14 dnů
    .replace(/(?<!\d)(\d{1,3})(\d{3})(?= Kč)/g, `$1${NBSP}$2`)                        // 1100 Kč → 1 100 Kč
    .replace(/(?<![\p{L}])(č\.|IČO:?|tel\.) +(?=\d)/gu, `$1${NBSP}`)                        // č. 038/189, IČO 108…
    .replace(/(\d{1,2})\. (\d{1,2})\. (\d{4})/g, `$1.${NBSP}$2.${NBSP}$3`)                  // 31. 10. 2026
    .replace(/\+420 (\d{3}) (\d{3}) (\d{3})/g, `+420${NBSP}$1${NBSP}$2${NBSP}$3`)
    .replace(/ – /g, `${NBSP}– `);                                                         // pomlčka nezačne řádek
}
function typografie(html) {
  return html.split(/(<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<textarea[\s\S]*?<\/textarea>|<[^>]*>)/)
    .map((cast, i) => i % 2 ? cast : typoText(cast)).join('');
}
const zapisHtml = (soubor, html) => writeFile(soubor, typografie(html), 'utf8');
const FALLBACK = `onerror="this.onerror=null;this.removeAttribute('srcset');this.src=this.dataset.orig"`;
// obrázek karty v mřížce (nabídka, série, podobné produkty)
function kartaImg(src, alt, pre = '', extra = ' loading="lazy"') {
  if (!lzeZmensit(src)) return `<img src="${pre}${src}" alt="${esc(alt)}" decoding="async"${extra}/>`;
  return `<img src="${pre}${vimg(src, 's')}" srcset="${pre}${vimg(src, 's')} 400w, ${pre}${vimg(src, 'm')} 800w" sizes="(max-width: 600px) 100vw, 320px" data-orig="${pre}${src}" ${FALLBACK} alt="${esc(alt)}" width="400" height="400" decoding="async"${extra}/>`;
}
// velký obrázek (detail produktu)
function velkyImg(src, alt, pre = '', extra = '') {
  if (!lzeZmensit(src)) return `<img src="${pre}${src}" alt="${esc(alt)}"${extra}/>`;
  return `<img src="${pre}${vimg(src, 'l')}" data-orig="${pre}${src}" ${FALLBACK} alt="${esc(alt)}"${extra}/>`;
}
// malý náhled (miniatury)
function malyImg(src, alt, pre = '', extra = ' loading="lazy"') {
  if (!lzeZmensit(src)) return `<img src="${pre}${src}" alt="${esc(alt)}"${extra}/>`;
  return `<img src="${pre}${vimg(src, 's')}" data-orig="${pre}${src}" ${FALLBACK} alt="${esc(alt)}" width="64" height="64" decoding="async"${extra}/>`;
}

/* Písmo Inter hostujeme sami (rychlejší než Google Fonts a bez předávání IP adres Googlu) */
const FONTS = `<link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/inter-latin-ext.woff2" as="font" type="font/woff2" crossorigin>`;
const FONT_FACE = `@font-face{font-family:'Inter';font-style:normal;font-weight:100 900;font-display:swap;src:url(/fonts/inter-latin.woff2) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:'Inter';font-style:normal;font-weight:100 900;font-display:swap;src:url(/fonts/inter-latin-ext.woff2) format('woff2');unicode-range:U+0100-017F}
`;

const CSS = `*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{--bg:#080810;--bg2:#0e0e1a;--surface:rgba(255,255,255,.04);--border:rgba(255,255,255,.08);--yellow:#f5c518;--blue:#4fc3f7;--grey:#8a8a9a}
body{font-family:'Inter','Segoe UI',Arial,sans-serif;background:var(--bg);color:#fff;line-height:1.6}
a{color:inherit}
.wrap{max-width:1000px;margin:0 auto;padding:24px 20px 60px}
.wrap{position:relative}
.top{display:flex;align-items:center;gap:10px;padding:14px 0;border-bottom:1px solid var(--border);margin-bottom:28px}
.lang{position:absolute;top:36px;right:20px;display:inline-flex;align-items:center;gap:8px;color:#fff;text-decoration:none;font-size:.8rem;font-weight:800;background:rgba(245,197,24,.14);border:1.5px solid var(--yellow);border-radius:999px;padding:6px 14px 6px 10px;box-shadow:0 0 14px rgba(245,197,24,.25)}
.lang:hover{background:rgba(245,197,24,.26)}
.lang svg{border-radius:3px;box-shadow:0 0 0 1px rgba(255,255,255,.25)}
.top img{height:34px}
.top span{font-weight:800;letter-spacing:1.4px;text-transform:uppercase;font-size:.9rem}
.top span i{color:var(--yellow);font-style:normal}
.crumbs{font-size:.78rem;color:var(--grey);margin-bottom:18px}
.crumbs a{color:var(--grey);text-decoration:none}.crumbs a:hover{color:#fff}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:32px}
@media(max-width:760px){.grid{grid-template-columns:1fr;gap:22px}}
.ph{background:#0c0c18;border:1px solid var(--border);border-radius:16px;overflow:hidden}
.ph img{width:100%;height:100%;object-fit:contain;display:block;max-height:460px}
.thumbs{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
.thumbs img{width:64px;height:64px;object-fit:cover;border-radius:8px;border:1px solid var(--border)}
h1{font-size:1.7rem;line-height:1.25;margin-bottom:10px;letter-spacing:-.5px}
.badges{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px}
.badge{font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.5px;padding:4px 12px;border-radius:20px;background:rgba(255,255,255,.06);border:1px solid var(--border);color:#ccc}
.badge.y{background:rgba(245,197,24,.12);border-color:rgba(245,197,24,.3);color:var(--yellow)}
.badge.r{background:rgba(226,75,74,.18);border-color:rgba(226,75,74,.4);color:#ff7b7a}
.price{font-size:2rem;font-weight:800;color:var(--yellow);margin-bottom:6px}
.desc{color:#c9c9d4;margin:14px 0}
.feat{list-style:none;margin:14px 0}
.feat li{color:#c9c9d4;font-size:.9rem;padding:3px 0}
.feat li::before{content:'✓';color:var(--yellow);margin-right:8px;font-weight:700}
.cta{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}
.cta a{text-decoration:none;border-radius:10px;padding:12px 20px;font-size:.88rem;font-weight:700;display:inline-flex;align-items:center;gap:8px}
.cta .p{background:linear-gradient(135deg,var(--yellow),#ffd740);color:#1a1400}
.cta .s{background:var(--surface);border:1px solid var(--border);color:#fff}
.cta button{font-family:inherit;cursor:pointer;border:none;text-decoration:none;border-radius:10px;padding:12px 20px;font-size:.88rem;font-weight:700;display:inline-flex;align-items:center;gap:8px}
.mp{position:fixed;inset:0;z-index:50;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(4,4,10,.75)}
.mp.open{display:flex}
.mp-box{background:var(--bg2);border:1px solid rgba(255,255,255,.14);border-radius:18px;width:100%;max-width:380px;padding:22px}
.mp-box h3{font-size:1.05rem;margin-bottom:4px}
.mp-box .n{color:var(--grey);font-size:.82rem;margin-bottom:16px}
.mp-opt{display:block;width:100%;text-align:left;background:rgba(255,255,255,.07);border:1px solid var(--border);border-radius:10px;color:#fff;padding:12px 14px;margin-bottom:8px;cursor:pointer;font-family:inherit;font-size:.88rem;text-decoration:none}
.mp-opt:hover{border-color:rgba(245,197,24,.45);background:rgba(255,255,255,.11)}
.mp-opt small{display:block;color:var(--grey);font-size:.74rem}
.mp-close{background:none;border:none;color:var(--grey);cursor:pointer;font-family:inherit;font-size:.82rem;padding:8px 0 0;width:100%}
.more{margin-top:56px}
.more h2{font-size:1.1rem;margin-bottom:16px}
.mgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:14px}
.mcard{background:var(--surface);border:1px solid var(--border);border-radius:14px;overflow:hidden;text-decoration:none;display:block;transition:border-color .2s}
.mcard:hover{border-color:rgba(245,197,24,.35)}
.mcard .im{aspect-ratio:5/7;background:#0c0c18}
.mcard img{width:100%;height:100%;object-fit:contain}
.mcard .t{padding:9px 11px;font-size:.82rem}
.mcard .pr{color:var(--yellow);font-weight:700;font-size:.9rem;padding:0 11px 10px}
footer{border-top:1px solid var(--border);margin-top:60px;padding-top:20px;color:var(--grey);font-size:.8rem}
.catlist{columns:2;column-gap:28px}
@media(max-width:640px){.catlist{columns:1}}
.catlist a{display:block;padding:6px 0;color:#c9c9d4;text-decoration:none;font-size:.9rem;border-bottom:1px solid var(--border)}
.catlist a:hover{color:var(--yellow)}`;

/* Google tag (gtag.js) – vkládá se do hlavičky všech generovaných stránek */
const GTAG = `<!-- Google tag (gtag.js) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=AW-18418072866"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'denied',
    wait_for_update: 500
  });
  gtag('config', 'AW-18418072866');
</script>`;

const FLAG_UK = '<svg class="flag" width="20" height="14" viewBox="0 0 60 42" aria-hidden="true"><clipPath id="uk-c2"><rect width="60" height="42" rx="4"/></clipPath><g clip-path="url(#uk-c2)"><rect width="60" height="42" fill="#012169"/><path d="M0 0l60 42M60 0L0 42" stroke="#fff" stroke-width="8"/><path d="M0 0l60 42M60 0L0 42" stroke="#C8102E" stroke-width="3"/><path d="M30 0v42M0 21h60" stroke="#fff" stroke-width="12"/><path d="M30 0v42M0 21h60" stroke="#C8102E" stroke-width="7"/></g></svg>';
const FLAG_CZ = '<svg class="flag" width="20" height="14" viewBox="0 0 60 42" aria-hidden="true"><clipPath id="cz-c2"><rect width="60" height="42" rx="4"/></clipPath><g clip-path="url(#cz-c2)"><rect width="60" height="21" fill="#fff"/><rect y="21" width="60" height="21" fill="#D7141A"/><path d="M0 0l30 21L0 42z" fill="#11457E"/></g></svg>';
/* alt = adresa stejné stránky v druhém jazyce (přepínač CZ/EN + hreflang) */
const hreflang = (cs, en) => `<link rel="alternate" hreflang="cs" href="${cs}"/>
<link rel="alternate" hreflang="en" href="${en}"/>
<link rel="alternate" hreflang="x-default" href="${cs}"/>`;
const head = ({ title, desc, url, img, extraLd, lang = 'cs', alt }) => `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
${GTAG}
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}"/>
<link rel="canonical" href="${url}"/>
${alt ? (lang === 'en' ? hreflang(alt, url) : hreflang(url, alt)) : ''}
<meta name="robots" content="index, follow"/>
<meta name="theme-color" content="#080810"/>
<link rel="icon" type="image/png" href="${SITE}/img/logo_nav.png"/>
<meta property="og:type" content="${extraLd ? 'product' : 'website'}"/>
<meta property="og:site_name" content="Volt Impact Cards"/>
<meta property="og:title" content="${esc(title)}"/>
<meta property="og:description" content="${esc(desc)}"/>
<meta property="og:url" content="${url}"/>
<meta property="og:image" content="${img}"/>
<meta property="og:locale" content="${lang === 'en' ? 'en_US' : 'cs_CZ'}"/>
<meta name="twitter:card" content="summary_large_image"/>
<meta name="twitter:title" content="${esc(title)}"/>
<meta name="twitter:description" content="${esc(desc)}"/>
<meta name="twitter:image" content="${img}"/>
${FONTS}
<style>${FONT_FACE}${CSS}</style>
${extraLd || ''}
</head>
<body>
<div class="wrap">
<a class="top" href="${SITE}${lang === 'en' ? '/en/' : '/'}" style="text-decoration:none">
  <img src="${SITE}/img/logo_nav.png" alt="Volt Impact Cards" width="24" height="34"/>
  <span>Volt Impact <i>Cards</i></span>
</a>
${alt ? `<a class="lang" href="${alt}" hreflang="${lang === 'en' ? 'cs' : 'en'}">${lang === 'en' ? FLAG_CZ + 'Čeština' : FLAG_UK + 'English'}</a>` : ''}`;

/* Seznamy produktů (Další z…, série, éry, katalog): balíky z PokéSkladu, které už se prodaly,
   se po načtení stránky skryjí – stejně jako v hlavní nabídce. Stažené (aktivni:false) sem build vůbec nedává.
   Když dostupnost nejde načíst, zůstane vše vidět (rozhodne kontrola při objednávce). */
const dataRecept = p => p && p.receptId ? ` data-recept="${esc(String(p.receptId))}"` : '';
const SKRYT_PRODANE = `<script>
(function(){var el=document.querySelectorAll('[data-recept]');if(!el.length)return;
fetch('/.netlify/functions/dostupnost',{cache:'no-store'}).then(function(r){return r.ok?r.json():null}).then(function(d){
  if(!d)return;
  for(var i=0;i<el.length;i++){if(d[el[i].getAttribute('data-recept')]!==true)el[i].parentNode.removeChild(el[i]);}
  var m=document.querySelectorAll('.more');for(var j=0;j<m.length;j++){var g=m[j].querySelector('.mgrid');if(g&&!g.querySelector('.mcard'))m[j].parentNode.removeChild(m[j]);}
}).catch(function(){});})();
</script>`;
const CONSENT_BANNER = `<!-- Lišta souhlasu s cookies -->
<style>
  .cc-lista {
    position: fixed; left: 50%; bottom: 18px; transform: translate(-50%, 160%);
    z-index: 500; width: calc(100% - 32px); max-width: 640px;
    background: rgba(14,14,26,0.96); backdrop-filter: blur(18px) saturate(160%);
    border: 1px solid rgba(255,255,255,0.14); border-radius: 16px;
    padding: 18px 20px; box-shadow: 0 18px 50px rgba(0,0,0,0.6);
    transition: transform .35s cubic-bezier(.2,.8,.3,1);
    font-family: 'Inter', 'Segoe UI', Arial, sans-serif; color: #fff;
  }
  .cc-lista.cc-show { transform: translate(-50%, 0); }
  .cc-lista p { font-size: 0.86rem; line-height: 1.6; color: #c9c9d4; margin: 0 0 14px; }
  .cc-lista a { color: #f5c518; }
  .cc-akce { display: flex; gap: 10px; flex-wrap: wrap; }
  .cc-akce button {
    flex: 1 1 140px; border-radius: 999px; cursor: pointer; font-family: inherit;
    font-size: 0.85rem; font-weight: 700; padding: 11px 20px; border: 1px solid rgba(255,255,255,0.18);
    background: none; color: #fff; transition: background .2s, border-color .2s;
  }
  .cc-akce button:hover { background: rgba(255,255,255,0.08); }
  .cc-akce .cc-ano { background: linear-gradient(135deg, #f5c518, #ffd740); color: #1a1400; border: none; }
  @media (max-width: 520px) { .cc-lista { padding: 16px; } .cc-lista p { font-size: 0.82rem; } }
</style>
<div class="cc-lista" id="cc-lista" role="dialog" aria-label="Souhlas s cookies">
  <p>Pro měření účinnosti reklamy používáme soubory cookie společnosti Google. Bez Vašeho souhlasu je nespouštíme. Více v <a href="/ochrana-osobnich-udaju/">ochraně osobních údajů</a>.</p>
  <div class="cc-akce">
    <button type="button" class="cc-ano" onclick="ccSouhlas(true)">Přijmout</button>
    <button type="button" onclick="ccSouhlas(false)">Odmítnout</button>
  </div>
</div>
<script>
  (function () {
    var KLIC = 'vic_cookies';
    var stav = null;
    try { stav = localStorage.getItem(KLIC); } catch (e) {}

    function udel(granted) {
      if (typeof gtag !== 'function') return;
      gtag('consent', 'update', {
        ad_storage: granted ? 'granted' : 'denied',
        ad_user_data: granted ? 'granted' : 'denied',
        ad_personalization: granted ? 'granted' : 'denied',
        analytics_storage: granted ? 'granted' : 'denied'
      });
    }

    window.ccSouhlas = function (granted) {
      try { localStorage.setItem(KLIC, granted ? 'granted' : 'denied'); } catch (e) {}
      udel(granted);
      var el = document.getElementById('cc-lista');
      if (el) el.classList.remove('cc-show');
    };

    if (stav === 'granted') { udel(true); }
    else if (stav !== 'denied') {
      window.addEventListener('load', function () {
        var el = document.getElementById('cc-lista');
        if (el) setTimeout(function () { el.classList.add('cc-show'); }, 800);
      });
    }
  })();
</script>
`;

const foot = `<footer>
  <p>Volt Impact Cards – Pokémon TCG, Brno a celá ČR</p>
  <p style="margin-top:6px">Prodávající: ${SELLER.jmeno}${SELLER.ico ? ', IČO ' + SELLER.ico : ''}${SELLER.adresa ? ', ' + SELLER.adresa : ''}${SELLER.dph ? '' : ' · Neplátce DPH'}</p>
  <p style="margin-top:6px"><a href="mailto:${MAIL}">${MAIL}</a> · <a href="https://wa.me/${WA}">WhatsApp</a> · <a href="${SITE}/">Zpět na nabídku</a> · <a href="${SITE}/serie/">Karty podle sérií</a> · <a href="${SITE}/${OUT}/">Všechny karty</a></p>
  <p style="margin-top:6px"><a href="${SITE}/obchodni-podminky/">Obchodní podmínky</a> · <a href="${SITE}/ochrana-osobnich-udaju/">Ochrana osobních údajů</a> · <a href="${SITE}/odstoupeni-od-smlouvy/">Odstoupení od smlouvy</a></p>
  <p style="margin-top:10px;opacity:.7">Nejsme partnerem ani sponzorem The Pokémon Company.</p>
</footer>
</div>
${SKRYT_PRODANE}
${CONSENT_BANNER}
</body>
</html>`;

/* ── Strukturovaná data: doprava a vrácení (Google je doporučuje u produktů) ── */
const ROK_DOPREDU = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
const DNES_ISO = new Date().toISOString().slice(0, 10);
const dodani = (min, max) => ({
  '@type': 'ShippingDeliveryTime',
  handlingTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 3, unitCode: 'DAY' },
  transitTime: { '@type': 'QuantitativeValue', minValue: min, maxValue: max, unitCode: 'DAY' }
});
const SHIPPING_LD = [
  { '@type': 'OfferShippingDetails', name: 'Zásilkovna – výdejní místo / Z-BOX',
    shippingRate: { '@type': 'MonetaryAmount', value: 79, currency: 'CZK' },
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'CZ' }, deliveryTime: dodani(1, 2) },
  { '@type': 'OfferShippingDetails', name: 'Zásilkovna – doručení na adresu',
    shippingRate: { '@type': 'MonetaryAmount', value: 109, currency: 'CZK' },
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'CZ' }, deliveryTime: dodani(1, 2) }
];
const RETURN_LD = {
  '@type': 'MerchantReturnPolicy', applicableCountry: 'CZ',
  returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
  merchantReturnDays: 14,
  returnMethod: 'https://schema.org/ReturnByMail',
  returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility'
};

/* ── Popisy sérií a ér pro jejich stránky ── */
const SERIE_POPIS = {
  sv151: 'Scarlet & Violet – 151 je speciální rozšíření z roku 2023 věnované původním 151 Pokémonům z regionu Kanto. Patří k nejoblíbenějším sériím posledních let mezi sběrateli.',
  obsidian: 'Obsidian Flames je rozšíření éry Scarlet & Violet z roku 2023. Proslavila ho karta Charizard ex v podobě Tera Pokémona temného typu.',
  temporal: 'Temporal Forces je rozšíření éry Scarlet & Violet z roku 2024, které přineslo Ancient a Future Pokémony a návrat karet ACE SPEC.',
  sfa: 'Shrouded Fable je speciální rozšíření éry Scarlet & Violet z roku 2024 zaměřené na Pokémony z oblasti Kitakami.',
  surging: 'Surging Sparks je rozšíření éry Scarlet & Violet z roku 2024, na jehož obalech se objevuje Pikachu ex.',
  prismatic: 'Prismatic Evolutions je speciální rozšíření z roku 2025 věnované Eevee a všem jeho vývojovým formám.',
  jt: 'Journey Together je rozšíření éry Scarlet & Violet z roku 2025, které vrátilo do hry Pokémony trenérů.',
  mega: 'Mega Evolution je série z roku 2025, která do Pokémon TCG vrátila Mega evoluce v podobě karet Mega Pokémon ex.',
  flames: 'Phantasmal Flames je rozšíření série Mega Evolution z roku 2025.',
  pokemongo: 'Pokémon GO je speciální rozšíření éry Sword & Shield z roku 2022 inspirované stejnojmennou mobilní hrou.',
  lost: 'Lost Origin je rozšíření éry Sword & Shield z roku 2022, které přineslo mechaniku Lost Zone a karty Pokémon VSTAR.',
  astral: 'Astral Radiance je rozšíření éry Sword & Shield z roku 2022 inspirované hrou Pokémon Legends: Arceus.',
  swshbase: 'Sword & Shield je základní rozšíření stejnojmenné éry z roku 2020, které uvedlo karty Pokémon V a VMAX.'
};
const ERA_POPIS = {
  sv: 'Scarlet & Violet je éra Pokémon TCG z let 2023–2025 navazující na hry Pokémon Scarlet a Violet. Přinesla karty Pokémon ex a Tera Pokémony.',
  mega: 'Éra Mega Evolution začala v roce 2025 a vrátila do Pokémon TCG Mega evoluce.',
  swsh: 'Sword & Shield je éra z let 2020–2023 inspirovaná hrami Pokémon Sword a Shield. Proslavily ji karty Pokémon V, VMAX a VSTAR.',
  sm: 'Sun & Moon je éra z let 2017–2019 navazující na hry Pokémon Sun a Moon, známá kartami Pokémon GX.',
  bw: 'Black & White je éra z let 2011–2013 navazující na hry Pokémon Black a White.'
};
/* Doplňující odstavce pro stránky sérií a ér (víc obsahu = lepší šance na indexaci a hledání) */
const SERIE_VICE = {
  sv151: 'Hlavní sada má 165 karet a obsahuje Pokémony z původního Pokédexu Kanto – od Bulbasaura po Mew. Mezi sběrateli jsou nejžádanější ilustrace Charizard ex, Mew ex a Erika’s Invitation, hráči ocení hlavně karty pro stavbu decků s klasickými Pokémony.',
  obsidian: 'Hlavní sada má 197 karet. Kromě Charizarda ex nabízí řadu Tera Pokémonů ex a karet trenérů, které se uplatní v herních balíčcích. Bulk z této série je ideální základ sbírky z éry Scarlet & Violet.',
  temporal: 'Hlavní sada má 162 karet. Najdete v ní Pokémony Ancient a Future, například Walking Wake ex a Iron Leaves ex, a karty ACE SPEC, ze kterých může mít každý deck jen jednu.',
  sfa: 'Hlavní sada má 64 karet a točí se kolem Pecharunta ex a trojice Okidogi, Munkidori a Fezandipiti. Díky malému rozsahu je to oblíbená série pro kompletování celé sady.',
  surging: 'Hlavní sada má 191 karet. Kromě Pikachu ex obsahuje dračí a psychické Pokémony ex a řadu trenérů, kteří se dobře hodí do herních decků.',
  prismatic: 'Hlavní sada má 131 karet a soustředí se na Eevee a jeho evoluce – Vaporeon, Jolteon, Flareon, Espeon, Umbreon, Leafeon, Glaceon a Sylveon. Patří k nejžádanějším sériím posledních let a karty z ní rychle mizí z trhu.',
  jt: 'Hlavní sada má 159 karet. Vrací se v ní Pokémoni trenérů, například N’s Zoroark ex nebo Lillie’s Clefairy ex, kteří mají vlastní herní synergie s kartami svých trenérů.',
  mega: 'Hlavní sada má 132 karet a přináší Mega Pokémony ex, například Mega Lucario ex a Mega Gardevoir ex. Je to vstupní bod do nejnovější éry Pokémon TCG.',
  flames: 'Hlavní sada má 94 karet a hlavní hvězdou je Mega Charizard X ex. Mezi sběrateli je o ni velký zájem už od vydání.',
  pokemongo: 'Hlavní sada má 78 karet a obsahuje Pokémony známé z mobilní hry, například Mewtwo VSTAR, Radiant Charizarda nebo Dragonite V. Je to dostupná série vhodná i pro začínající sběratele.',
  lost: 'Hlavní sada má 196 karet. Kromě Giratiny VSTAR a mechaniky Lost Zone obsahuje i podsadu Trainer Gallery s ilustracemi Pokémonů a jejich trenérů.',
  astral: 'Hlavní sada má 189 karet. Přinesla Origin Forme Dialgu a Palkiu VSTAR, Radiant Pokémony a podsadu Trainer Gallery.',
  swshbase: 'Hlavní sada má 202 karet a uvedla Pokémony V a VMAX, například Zaciana V a Zamazentu V. Je to začátek celé éry Sword & Shield.'
};
const ERA_VICE = {
  sv: 'Do éry patří například série 151, Obsidian Flames, Temporal Forces, Shrouded Fable, Surging Sparks, Prismatic Evolutions a Journey Together. Karty z ní jsou dnes nejsnáze dostupné a hodí se pro sběratele i hráče.',
  mega: 'Éru otevřela základní série Mega Evolution a navázala na ni Phantasmal Flames. Mega Pokémoni ex patří k nejvýraznějším kartám současného Pokémon TCG.',
  swsh: 'Do éry patří například základní série Sword & Shield, Astral Radiance, Pokémon GO a Lost Origin. Karty Pokémon V, VMAX a VSTAR jsou oblíbené u sběratelů i dnes.',
  sm: 'Éra Sun & Moon je typická kartami Pokémon GX a Tag Team GX, které jsou dnes vyhledávané hlavně sběrateli.',
  bw: 'Karty z éry Black & White jsou dnes už starší a mezi sběrateli oblíbené pro svůj vzhled a nostalgii.'
};
const SKUPINA_INFO = 'U každé karty uvádíme stav – Near Mint (NM), Lightly Played (LP) nebo Moderately Played (MP) – a prodáváme výhradně originální karty. Zboží posíláme Zásilkovnou po celé ČR (výdejní místo 79 Kč, na adresu 109 Kč), v Brně je možné osobní předání na hlavním nádraží zdarma.';

// stránku dostanou jen skutečné série/éry s alespoň 2 produkty (žádné prázdné stránky)
let SERIE_PAGES = new Set();
let ERA_PAGES = new Set();

/* Balík z PokéSkladu (receptId): stránka si po načtení ověří dostupnost ve skladu.
   Když už se prodal, ukáže „Prodáno" a schová tlačítko do košíku. Statická stránka zůstává (adresa se nemění). */
/* Podkategorie mixů karet (bulk) – stejné pravidlo jako v index.html:
   ruční volba z adminu (pole podkategorie), jinak podle názvu. */
const PODKATEGORIE = ['evoluce', 'master', 'typ', 'ostatni'];
const PODKAT_NAZEV = { evoluce: 'Mix evolucí', master: 'Master set', typ: 'Mix dle typu', ostatni: 'Mix karet' };
const TYPY_RE = /\b(vodni|ohniv|travn|elektric|blesk|psychic|bojov|temn|kovov|drac|vil[aey]|normaln|bezbarv|typ|water|fire|grass|lightning|electric|psychic|fighting|darkness|metal|steel|dragon|fairy|colorless)/;
function podkategorie(p) {
  if (PODKATEGORIE.includes(p.podkategorie)) return p.podkategorie;
  const t = norm(p.title || '');
  if (/master\s*set/.test(t)) return 'master';
  if (/evolu|→|->/.test(t)) return 'evoluce';
  if (TYPY_RE.test(t)) return 'typ';
  return 'ostatni';
}
const kontrolaBaliku = (receptId, prodano) => receptId ? `<script>
(function(){var id=${JSON.stringify(String(receptId))};
fetch('/.netlify/functions/dostupnost',{cache:'no-store'}).then(function(r){return r.ok?r.json():null}).then(function(d){
  if(!d||d[id]===true)return;
  var b=document.querySelector('.badges .badge:last-child'); if(b){b.textContent=${JSON.stringify(prodano)};b.className='badge r';}
  var a=document.querySelector('.cta a.p'); if(a)a.parentNode.removeChild(a);
}).catch(function(){});})();
</script>
` : '';
/* produkt stažený z nabídky (aktivni:false) – stránka zůstává, ale ve výpisech se nezobrazuje */
const vNabidce = p => p.aktivni !== false;

function productPage(p, similar) {
  const url = `${SITE}/${OUT}/${p.slug}/`;
  const img = `${SITE}/${p.imgs[0]}`;
  const era = ERA_LABELS[p.era] || '';
  const so = p.stock === 0 || p.soldout === true;
  const kind = p.type === 'Single' ? 'Singl karta' : p.type === 'Deck' ? 'Deck' : PODKAT_NAZEV[podkategorie(p)];
  // Češi hledají „pokemon karta glaceon", ne jen „glaceon 038/189" – proto typ v titulku
  const titleKind = p.type === 'Single' ? 'Pokémon karta' : p.type === 'Deck' ? 'Pokémon deck' : (/bulk/i.test(p.title) ? 'Pokémon karty' : 'Pokémon karty bulk');
  const descKind = p.type === 'Single' ? 'Pokémon karta' : p.type === 'Deck' ? 'Hotový Pokémon deck' : 'Bulk Pokémon karet';
  const seriesInTitle = p.type === 'Single' && p.seriesLabel && !p.title.includes(p.seriesLabel) ? ' ' + p.seriesLabel : '';
  // Cena přímo v titulku zvyšuje proklik z výsledků hledání; značku přidáme jen když se vejde (~65 znaků)
  const cenaTxt = Number(p.price).toLocaleString('cs-CZ');
  const titleBase = `${p.title}${seriesInTitle} – ${titleKind} za ${cenaTxt} Kč`;
  const title = titleBase.length <= 45 ? `${titleBase} | Volt Impact Cards` : titleBase;
  const seriesUrl = SERIE_PAGES.has(p.series) ? `${SITE}/serie/${p.series}/` : '';
  const ff = (p.features || []).join(' ');
  // stav uvádíme jen pokud je u produktu opravdu vyplněný
  const stavTxt = /Moderately Played|\(MP\)/.test(ff) ? 'Moderately Played (MP)' : /Lightly Played|\(LP\)/.test(ff) ? 'Lightly Played (LP)' : /Near Mint|\(NM\)/.test(ff) ? 'Near Mint (NM)' : '';
  const descLead = p.type === 'Single'
    ? `Pokémon karta ${p.title}${p.seriesLabel && !p.title.includes(p.seriesLabel) ? ' (' + p.seriesLabel + ')' : ''}`
    : p.type === 'Deck' ? `Hotový Pokémon deck ${p.title}` : `Pokémon karty ${p.title}`;
  const desc = [
    `${descLead} za ${cenaTxt} Kč –`,
    so ? 'momentálně vyprodáno.' : `skladem ${p.stock} ks${stavTxt ? ', stav ' + stavTxt : ''}.`,
    'Originální karty, Zásilkovnou po celé ČR od 79 Kč, osobní předání v Brně zdarma.'
  ].join(' ');

  const ld = {
    '@context': 'https://schema.org', '@type': 'Product',
    name: p.title, description: p.desc || desc,
    image: p.imgs.map(i => `${SITE}/${i}`),
    category: kind,
    brand: { '@type': 'Brand', name: 'Pokémon' },
    sku: p.slug,
    offers: {
      '@type': 'Offer', url, price: p.price, priceCurrency: 'CZK',
      priceValidUntil: ROK_DOPREDU,
      validFrom: DNES_ISO,
      availability: so ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/UsedCondition',
      seller: { '@type': 'Organization', name: 'Volt Impact Cards' },
      shippingDetails: SHIPPING_LD,
      hasMerchantReturnPolicy: RETURN_LD
    }
  };
  const crumbs = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Nabídka', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Karty', item: `${SITE}/${OUT}/` },
      { '@type': 'ListItem', position: 3, name: p.title, item: url }
    ]
  };
  const extraLd = `<script type="application/ld+json">${JSON.stringify(ld)}</script>
<script type="application/ld+json">${JSON.stringify(crumbs)}</script>`;

  return head({ title, desc, url, img, extraLd, alt: `${SITE}/en/card/${p.slug}/` }) + `
<div class="crumbs"><a href="${SITE}/">Nabídka</a> › <a href="${SITE}/${OUT}/">Karty</a> › ${esc(p.title)}</div>
<div class="grid">
  <div>
    <div class="ph">${velkyImg(p.imgs[0], p.title, SITE + '/', ' fetchpriority="high"' + (so ? ' style="filter:grayscale(1);opacity:.8"' : ''))}</div>
    ${p.imgs.length > 1 ? `<div class="thumbs">${p.imgs.slice(1).map(i => malyImg(i, p.title, SITE + '/')).join('')}</div>` : ''}
  </div>
  <div>
    <h1>${esc(p.title)}</h1>
    <div class="badges">
      ${p.seriesLabel ? (seriesUrl ? `<a class="badge y" href="${seriesUrl}" style="text-decoration:none">${esc(p.seriesLabel)}</a>` : `<span class="badge y">${esc(p.seriesLabel)}</span>`) : ''}
      ${era ? `<span class="badge">${esc(era)}</span>` : ''}
      <span class="badge">${kind}</span>
      <span class="badge ${so ? 'r' : ''}">${so ? (p.receptId ? 'Prodáno' : 'Vyprodáno') : 'Skladem: ' + p.stock + ' ks'}</span>
    </div>
    <div class="price">${p.price} Kč</div>
    ${p.desc ? `<p class="desc">${esc(p.desc)}</p>` : ''}
    ${(p.features || []).length ? `<ul class="feat">${p.features.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
    <div class="cta">
      ${so ? '' : `<a class="p" href="${SITE}/#p=${p.slug}">Koupit – do košíku</a>`}
      <a class="s" href="${SITE}/">Zpět do nabídky</a>
    </div>
  </div>
</div>
${similar.length ? `<div class="more">
  <h2>Další z ${esc(p.seriesLabel || 'nabídky')}</h2>
  <div class="mgrid">${similar.map(s => `<a class="mcard" href="${SITE}/${OUT}/${s.slug}/"${dataRecept(s)}>
    <div class="im">${kartaImg(s.imgs[0], s.title, SITE + '/')}</div>
    <div class="t">${esc(s.title)}</div><div class="pr">${s.price} Kč</div></a>`).join('')}</div>
</div>` : ''}
${kontrolaBaliku(p.receptId, 'Prodáno')}` + foot;
}

function catalogPage(all) {
  const url = `${SITE}/${OUT}/`;
  const title = 'Všechny karty a bulky | Volt Impact Cards';
  const desc = `Kompletní seznam ${all.length} produktů – Pokémon TCG bulk sety, singl karty a decky skladem. Brno a celá ČR.`;
  return head({ title, desc, url, img: `${SITE}/img/logo.png`, alt: `${SITE}/en/card/` }) + `
<div class="crumbs"><a href="${SITE}/">Nabídka</a> › Karty</div>
<h1 style="margin-bottom:18px">Všechny produkty</h1>
<div class="catlist">
${all.map(p => `<a href="${SITE}/${OUT}/${p.slug}/"${dataRecept(p)}>${esc(p.title)} – ${p.price} Kč${p.stock === 0 ? ' (vyprodáno)' : ''}</a>`).join('\n')}
</div>
` + foot;
}

/* ── Optimalizace fotek ──
   Fotky nahrané přes administraci jdou z telefonu v původní velikosti (často 5–7 MB)
   a v Apple formátu MPO/HDR, který některé prohlížeče (Chrome) nezobrazí.
   Při každém nasazení je tady zmenšíme a převedeme na čistý JPEG.
   Originály zůstávají v gitu – mění se jen to, co se nasazuje. */
const MAX_PX = 1600;
const MAX_KB = 500;

async function optimizeImages() {
  if (process.env.SKIP_OPTIMIZE) return; // při lokálním sestavení neměnit originály v gitu
  let sharp;
  try {
    sharp = (await import('sharp')).default;
  } catch {
    console.warn('sharp není k dispozici – přeskakuji optimalizaci fotek.');
    return;
  }
  let files = [];
  try { files = await readdir('img'); } catch { return; }
  let done = 0, savedKb = 0;
  for (const f of files) {
    if (!/\.(jpe?g|png)$/i.test(f)) continue;
    const p = `img/${f}`;
    try {
      const st = await stat(p);
      const meta = await sharp(p).metadata();
      const tooBig = st.size > MAX_KB * 1024;
      const tooWide = Math.max(meta.width || 0, meta.height || 0) > MAX_PX;
      const weirdFormat = meta.format !== 'jpeg' && meta.format !== 'png';
      if (!tooBig && !tooWide && !weirdFormat) continue;
      const buf = await sharp(p)
        .rotate()
        .resize({ width: MAX_PX, height: MAX_PX, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 84, mozjpeg: true, progressive: true })
        .toBuffer();
      if (buf.length < st.size) {
        await writeFile(p, buf);
        done++; savedKb += (st.size - buf.length) / 1024;
      }
    } catch (e) {
      console.warn(`Fotku ${f} se nepodařilo zpracovat: ${e.message}`);
    }
  }
  if (done) console.log(`Optimalizováno ${done} fotek, úspora ${Math.round(savedKb / 1024)} MB.`);
}

await optimizeImages();

async function vyrobVarianty() {
  let sharp;
  try { sharp = (await import('sharp')).default; }
  catch { console.warn('sharp není k dispozici – zmenšené fotky se nevyrobí (web použije originály).'); return; }
  let files = [];
  try { files = (await readdir('img')).filter(f => /\.(jpe?g|png)$/i.test(f)); } catch { return; }
  for (const v of Object.keys(VARIANTY)) await mkdir(`img/${v}`, { recursive: true });
  const ukoly = [];
  for (const f of files) for (const [v, px] of Object.entries(VARIANTY)) ukoly.push({ f, v, px });
  let hotovo = 0, chyby = 0;
  const zpracuj = async ({ f, v, px }) => {
    const src = `img/${f}`, out = `img/${v}/${f}.webp`;
    try {
      if (existsSync(out) && (await stat(out)).mtimeMs >= (await stat(src)).mtimeMs) return;
      await sharp(src).rotate()
        .resize({ width: px, height: px, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: v === 'l' ? 76 : 74, effort: 4 })
        .toFile(out);
      hotovo++;
    } catch (e) { chyby++; console.warn(`WebP ${out}: ${e.message}`); }
  };
  // 4 fotky současně – rychlé a nezahltí paměť
  for (let i = 0; i < ukoly.length; i += 4) await Promise.all(ukoly.slice(i, i + 4).map(zpracuj));
  console.log(`Zmenšené fotky: vyrobeno ${hotovo}, chyb ${chyby}.`);
}
await vyrobVarianty();

const raw = JSON.parse(await readFile('products.json', 'utf8'));
const all = [];
const seen = new Set();
for (const [group, items] of Object.entries(raw)) {
  for (const p of items) {
    if (!p || !p.title || !Array.isArray(p.imgs) || !p.imgs.length) continue;
    let slug = slugify(p.title);
    if (!slug) continue;
    let s = slug, n = 2;
    while (seen.has(s)) s = `${slug}-${n++}`;
    seen.add(s);
    all.push({ ...p, slug: s, group, ...(p.aktivni === false ? { soldout: true } : {}) });
  }
}

if (existsSync(OUT)) await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

{
  const pocty = {};
  for (const p of all.filter(vNabidce)) if (p.series && SERIE_POPIS[p.series]) pocty[p.series] = (pocty[p.series] || 0) + 1;
  SERIE_PAGES = new Set(Object.keys(pocty).filter(k => pocty[k] >= 2));
}

for (const p of all) {
  const similar = all.filter(x => x.slug !== p.slug && x.series === p.series && x.stock !== 0 && vNabidce(x)).slice(0, 4);
  await mkdir(`${OUT}/${p.slug}`, { recursive: true });
  await zapisHtml(`${OUT}/${p.slug}/index.html`, productPage(p, similar));
}
/* ── Stránky sérií a ér ── */
function produktyGrid(items) {
  return `<div class="mgrid">${items.map(s => `<a class="mcard" href="${SITE}/${OUT}/${s.slug}/"${dataRecept(s)}>
    <div class="im">${kartaImg(s.imgs[0], s.title, SITE + '/', ' loading="lazy"' + ((s.stock === 0 || s.soldout === true) ? ' style="filter:grayscale(1);opacity:.75"' : ''))}</div>
    <div class="t">${esc(s.title)}</div><div class="pr">${s.price} Kč${(s.stock === 0 || s.soldout === true) ? ' · vyprodáno' : ''}</div></a>`).join('')}</div>`;
}

function skupinaPage(kind, key, label, popis, items) {
  const base = kind === 'era' ? 'era' : 'serie';
  const url = `${SITE}/${base}/${key}/`;
  const skladem = items.filter(p => !(p.stock === 0 || p.soldout === true));
  const ceny = skladem.map(p => p.price);
  const od = ceny.length ? Math.min(...ceny) : null;
  const nadpis = kind === 'era' ? `Pokémon karty z éry ${label}` : `${label} – Pokémon karty`;
  const title = kind === 'era'
    ? `Éra ${label} – Pokémon karty skladem | Volt Impact Cards`
    : `${label} karty – Pokémon singly a bulky | Volt Impact Cards`;
  const desc = `${nadpis}: ${items.length} produktů${od !== null ? ' od ' + od + ' Kč' : ''}. Originální karty, osobní předání v Brně, Zásilkovnou po celé ČR.`;
  const crumbs = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Nabídka', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Série a éry', item: `${SITE}/serie/` },
      { '@type': 'ListItem', position: 3, name: label, item: url }
    ]
  };
  const list = {
    '@context': 'https://schema.org', '@type': 'ItemList', name: nadpis,
    itemListElement: items.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/${OUT}/${p.slug}/`, name: p.title }))
  };
  const extraLd = `<script type="application/ld+json">${JSON.stringify(crumbs)}</script>
<script type="application/ld+json">${JSON.stringify(list)}</script>`;
  return head({ title, desc, url, img: `${SITE}/${items[0].imgs[0]}`, extraLd, alt: `${SITE}/en/${kind === 'era' ? 'era' : 'series'}/${key}/` }) + `
<div class="crumbs"><a href="${SITE}/">Nabídka</a> › <a href="${SITE}/serie/">Série a éry</a> › ${esc(label)}</div>
<h1 style="margin-bottom:12px">${esc(nadpis)}</h1>
<p class="desc" style="max-width:720px">${esc(popis)} Skladem máme ${skladem.length} ${skladem.length === 1 ? 'produkt' : (skladem.length < 5 ? 'produkty' : 'produktů')}${od !== null ? ' od ' + od + ' Kč' : ''}.</p>
<div class="more" style="margin-top:28px">${produktyGrid(items)}</div>
<div style="max-width:720px;margin-top:32px">
  <h2 style="font-size:1.05rem;margin-bottom:10px">${kind === 'era' ? 'O éře ' + esc(label) : 'O sérii ' + esc(label)}</h2>
  ${(kind === 'era' ? ERA_VICE[key] : SERIE_VICE[key]) ? `<p class="desc">${esc(kind === 'era' ? ERA_VICE[key] : SERIE_VICE[key])}</p>` : ''}
  <p class="desc">${esc(SKUPINA_INFO)}</p>
  <p class="desc"><a href="${SITE}/serie/" style="color:var(--yellow)">Všechny série a éry</a> · <a href="${SITE}/karta/" style="color:var(--yellow)">Seznam všech karet</a></p>
</div>
` + foot;
}

function serieIndexPage(serie, ery) {
  const url = `${SITE}/serie/`;
  const title = 'Pokémon karty podle sérií a ér | Volt Impact Cards';
  const desc = 'Pokémon karty rozdělené podle sérií a ér – Scarlet & Violet, Mega Evolution, Sword & Shield a další. Originální karty skladem.';
  const radek = (base, key, label, n) => `<a href="${SITE}/${base}/${key}/">${esc(label)} – ${n} ${n === 1 ? 'produkt' : (n < 5 ? 'produkty' : 'produktů')}</a>`;
  return head({ title, desc, url, img: `${SITE}/img/logo.png`, alt: `${SITE}/en/series/` }) + `
<div class="crumbs"><a href="${SITE}/">Nabídka</a> › Série a éry</div>
<h1 style="margin-bottom:18px">Pokémon karty podle sérií a ér</h1>
<h2 style="font-size:1.05rem;margin:18px 0 10px;color:var(--yellow)">Éry</h2>
<div class="catlist">${ery.map(e => radek('era', e.key, e.label, e.items.length)).join('\n')}</div>
<h2 style="font-size:1.05rem;margin:26px 0 10px;color:var(--yellow)">Série</h2>
<div class="catlist">${serie.map(s => radek('serie', s.key, s.label, s.items.length)).join('\n')}</div>
` + foot;
}

await zapisHtml(`${OUT}/index.html`, catalogPage(all.filter(vNabidce)));

// série
const serieMap = new Map();
for (const p of all.filter(vNabidce)) {
  if (!p.series || !SERIE_POPIS[p.series]) continue;
  if (!serieMap.has(p.series)) serieMap.set(p.series, { key: p.series, label: p.seriesLabel || p.series, items: [] });
  serieMap.get(p.series).items.push(p);
}
const serieList = [...serieMap.values()].filter(s => s.items.length >= 2).sort((a, b) => b.items.length - a.items.length);
// éry
const eraMap = new Map();
for (const p of all.filter(vNabidce)) {
  if (!p.era || !ERA_POPIS[p.era]) continue;
  if (!eraMap.has(p.era)) eraMap.set(p.era, { key: p.era, label: ERA_LABELS[p.era] || p.era, items: [] });
  eraMap.get(p.era).items.push(p);
}
const eraList = [...eraMap.values()].filter(e => e.items.length >= 2).sort((a, b) => b.items.length - a.items.length);

for (const dir of ['serie', 'era']) if (existsSync(dir)) await rm(dir, { recursive: true, force: true });
await mkdir('serie', { recursive: true });
await mkdir('era', { recursive: true });
const seradit = items => [...items].sort((a, b) => (a.stock === 0) - (b.stock === 0));
for (const s of serieList) {
  await mkdir(`serie/${s.key}`, { recursive: true });
  await zapisHtml(`serie/${s.key}/index.html`, skupinaPage('serie', s.key, s.label, SERIE_POPIS[s.key], seradit(s.items)));
}
for (const e of eraList) {
  await mkdir(`era/${e.key}`, { recursive: true });
  await zapisHtml(`era/${e.key}/index.html`, skupinaPage('era', e.key, e.label, ERA_POPIS[e.key], seradit(e.items)));
}
await zapisHtml('serie/index.html', serieIndexPage(serieList, eraList));

/* ── Předvykreslení produktů do index.html ──
   Produkty se na domovské stránce vykreslují JavaScriptem. Sem je vložíme i přímo do HTML,
   aby je viděly vyhledávače (hlavně Seznam) a vedly z nich odkazy na stránky produktů.
   JavaScript je po načtení nahradí plnohodnotnými kartami. */
function prerenderKarta(p, i = 99) {
  const so = p.stock === 0 || p.soldout === true;
  const ft = p.featured === true && !so;
  const odkaz = `<a class="card-link" href="/${OUT}/${p.slug}/">${esc(p.title)}</a>`;
  // první řada nabídky se načítá hned (je vidět bez posunutí), ostatní až při posunu
  const img = kartaImg(p.imgs[0], p.title, '', i < 4 ? '' : ' loading="lazy"');
  const soldout = so ? '<div class="soldout-overlay"><span>Vyprodáno</span></div>' : '';
  const featured = ft ? '<span class="featured-badge">\u2b50 Doporučujeme</span>' : '';
  const sklad = so ? 'Vyprodáno' : p.stock + ' ks';
  if (p.group === 'singles') return `<div class="single-card prerendered${so ? ' soldout' : ''}${ft ? ' featured' : ''}">
    <div class="single-img-wrap">${img}${featured}${soldout}<span class="stock-badge${so ? ' soldout-badge' : ''}">${sklad}</span></div>
    <div class="single-info"><h3>${odkaz}</h3><div class="single-price">${p.price} Kč</div></div>
  </div>`;
  if (p.group === 'decks') return `<div class="deck-card prerendered${so ? ' soldout' : ''}${ft ? ' featured' : ''}">
    <div class="deck-img-wrap">${img}${soldout}${featured}<span class="deck-stock-badge${so ? ' soldout-badge' : ''}">${sklad}</span><span class="deck-type-badge">${esc(p.seriesLabel || 'Deck')}</span></div>
    <div class="deck-info"><h3>${odkaz}</h3><div class="deck-price">${p.price} <small>Kč</small></div></div>
  </div>`;
  return `<div class="product-card prerendered${so ? ' soldout' : ''}${ft ? ' featured' : ''}" data-podkat="${podkategorie(p)}">
    <div class="product-img-wrap">${img}${soldout}${featured}<span class="stock-badge${so ? ' soldout-badge' : ''}">${sklad}</span><span class="product-type-badge">${esc(p.seriesLabel || '')}</span></div>
    <div class="product-info"><h3>${odkaz}</h3><div class="product-price">${p.price} <small>Kč</small></div></div>
  </div>`;
}

function poradi(items) {
  const so = p => p.stock === 0 || p.soldout === true;
  return [...items.filter(p => p.featured === true && !so(p)), ...items.filter(p => p.featured !== true && !so(p)), ...items.filter(so)];
}

if (existsSync('index.html')) {
  let idx = await readFile('index.html', 'utf8');
  for (const [skupina, prazdne] of [['bulks', ''], ['decks', '<p style="color:var(--grey);font-size:0.9rem;">Zatím žádné decky – brzy naskladníme!</p>'], ['singles', '']]) {
    const items = poradi(all.filter(p => p.group === skupina && vNabidce(p)));
    const html = items.length ? '\n' + items.map((p, i) => prerenderKarta(p, skupina === 'bulks' ? i : 99)).join('\n') + '\n' : prazdne;
    const re = new RegExp(`<!--PRERENDER:${skupina}-->[\\s\\S]*?<!--/PRERENDER:${skupina}-->`);
    if (re.test(idx)) idx = idx.replace(re, `<!--PRERENDER:${skupina}-->${html}<!--/PRERENDER:${skupina}-->`);
  }
  // ── Recenze obchodu (schválené v adminu → reviews.json) ──
  let recenze = [];
  try { recenze = JSON.parse(await readFile('reviews.json', 'utf8')); } catch {}
  recenze = (Array.isArray(recenze) ? recenze : [])
    .filter(r => r && r.text)
    .map(r => ({ ...r, hodnoceni: Math.min(5, Math.max(1, Number(r.hodnoceni) || 5)) }))
    .sort((a, b) => String(b.datum || '').localeCompare(String(a.datum || '')));
  const hvezdy = n => `<span class="rev-stars" aria-label="${n} z 5 hvězdiček">${'★'.repeat(n)}<span class="off">${'★'.repeat(5 - n)}</span></span>`;
  const datumCz = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? `${+m[3]}. ${+m[2]}. ${m[1]}` : ''; };
  const sklon = n => n === 1 ? 'recenze' : (n >= 2 && n <= 4 ? 'recenze' : 'recenzí');
  let souhrn = '<p class="rev-sum">Zatím tu žádné recenze nejsou.</p>';
  let karty = '<p class="rev-empty">Nakupovali jste u nás? Budeme rádi, když napíšete první recenzi.</p>';
  if (recenze.length) {
    const prumer = recenze.reduce((s, r) => s + r.hodnoceni, 0) / recenze.length;
    souhrn = `<p class="rev-sum">${hvezdy(Math.round(prumer))} <b>${prumer.toFixed(1).replace('.', ',')}</b> z 5 · ${recenze.length} ${sklon(recenze.length)}</p>`;
    karty = '\n' + recenze.map(r => `<figure class="rev-card">
  ${hvezdy(r.hodnoceni)}
  <blockquote>${esc(r.text)}</blockquote>
  <figcaption><b>${esc(r.jmeno || 'Zákazník')}</b>${datumCz(r.datum) ? ' · ' + datumCz(r.datum) : ''}</figcaption>
</figure>`).join('\n') + '\n';
  }
  idx = idx.replace(/<!--RECENZE-SOUHRN-->[\s\S]*?<!--\/RECENZE-SOUHRN-->/, `<!--RECENZE-SOUHRN-->${souhrn}<!--/RECENZE-SOUHRN-->`)
           .replace(/<!--RECENZE-->[\s\S]*?<!--\/RECENZE-->/, `<!--RECENZE-->${karty}<!--/RECENZE-->`);

  await zapisHtml('index.html', idx);
}


/* ── Právní dokumenty ── */
const LEGAL_CSS = `
.doc h1{font-size:1.6rem;margin:10px 0 6px}
.doc h2{font-size:1.05rem;margin:26px 0 8px;color:var(--yellow)}
.doc p,.doc li{color:#c9c9d4;font-size:.92rem;margin-bottom:8px}
.doc ul,.doc ol{padding-left:20px;margin-bottom:10px}
.doc table{width:100%;border-collapse:collapse;margin:10px 0 16px}
.doc td,.doc th{border:1px solid var(--border);padding:8px 10px;font-size:.88rem;text-align:left;color:#c9c9d4}
.doc th{color:#fff;font-weight:700}
.doc .upd{color:var(--grey);font-size:.8rem}
.doc .box{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px;margin:14px 0}
.doc a{color:var(--yellow)}
`;

const LEGAL_EN_SLUG = { 'obchodni-podminky': 'terms', 'ochrana-osobnich-udaju': 'privacy', 'odstoupeni-od-smlouvy': 'withdrawal' };
function legalPage(slug, title, desc, body) {
  const url = `${SITE}/${slug}/`;
  return head({ title: `${title} | Volt Impact Cards`, desc, url, img: `${SITE}/img/logo.png`, alt: `${SITE}/en/${LEGAL_EN_SLUG[slug]}/` })
    .replace('</style>', LEGAL_CSS + '</style>') + `
<div class="crumbs"><a href="${SITE}/">Nabídka</a> › ${esc(title)}</div>
<div class="doc">
${body}
<p class="upd">Účinné od ${DNES}.</p>
</div>
` + foot;
}

// Datum účinnosti právních dokumentů – měnit jen při skutečné změně textu podmínek
// (dřív se sem dosazovalo dnešní datum, takže se „účinnost" posouvala při každém nasazení)
const DNES = '31. 10. 2026';
const PRODEJCE_BLOK = `<div class="box">
  <p><b>${SELLER.jmeno}</b>${SELLER.adresa ? '<br/>' + esc(SELLER.adresa) : ''}<br/>
  IČO: ${seller('ico')}<br/>
  E-mail: <a href="mailto:${MAIL}">${MAIL}</a><br/>
  Telefon: +420 605 886 256<br/>
  ${SELLER.dph ? '' : 'Neplátce DPH.'}</p>
  <p style="margin:0">Prodávající není zapsán v obchodním rejstříku; je zapsán v živnostenském rejstříku vedeném příslušným živnostenským úřadem.</p>
</div>`;

const OP = `
<h1>Obchodní podmínky</h1>
<p>Tyto obchodní podmínky upravují prodej sběratelských karet Pokémon TCG prostřednictvím webu <a href="${SITE}/">voltimpactcards.com</a> (dále jen „web“).</p>

<h2>1. Prodávající</h2>
${PRODEJCE_BLOK}

<h2>2. Objednávka a uzavření kupní smlouvy</h2>
<p>Zboží vložíte do košíku a objednávku odešlete přes formulář na webu. Odesláním objednávky potvrzujete, že jste se seznámil(a) s těmito podmínkami. Kupní smlouva je uzavřena okamžikem, kdy Vám prodávající potvrdí přijetí objednávky na uvedený e-mail.</p>
<p>Nabídka zboží je informativní; každá karta je zpravidla skladem v jednom kuse. Pokud zboží nebude dostupné, prodávající Vás bez zbytečného odkladu kontaktuje a případně přijatou platbu vrátí v plné výši.</p>

<h2>3. Ceny a platba</h2>
<p>Ceny na webu jsou konečné, v korunách českých. Prodávající ${SELLER.dph ? 'je' : 'není'} plátcem DPH.</p>
<p>Jediným způsobem platby je <b>bankovní převod</b> na účet <b>${SELLER.ucet}</b>. Variabilním symbolem je číslo objednávky, které se zobrazí po jejím odeslání a přijde Vám i e-mailem.</p>
<p>Splatnost je <b>7 kalendářních dnů</b> od potvrzení objednávky. Nebude-li platba do té doby připsána, objednávka bez dalšího zaniká a zboží se vrací do nabídky.</p>

<h2>4. Dodání zboží</h2>
<table>
  <tr><th>Způsob</th><th>Cena</th><th>Doba dodání</th></tr>
  <tr><td>Zásilkovna – výdejní místo / Z-BOX</td><td>79 Kč</td><td>zpravidla 1–2 pracovní dny od podání</td></tr>
  <tr><td>Zásilkovna – doručení na adresu</td><td>109 Kč</td><td>zpravidla 1–2 pracovní dny od podání</td></tr>
  <tr><td>Osobní předání – Brno, Hlavní nádraží</td><td>zdarma</td><td>dle domluvy, po připsání platby</td></tr>
</table>
<p>Zásilku prodávající podá do 3 pracovních dnů od připsání platby. Zásilky jsou standardní, do hmotnosti 5 kg. Zboží je baleno tak, aby nedošlo k poškození karet při přepravě.</p>
<p>Nebezpečí škody na zboží přechází na kupujícího převzetím zboží.</p>

<h2>5. Odstoupení od smlouvy do 14 dnů</h2>
<p>Jste-li spotřebitel, máte právo odstoupit od smlouvy bez udání důvodu do <b>14 dnů</b> ode dne převzetí zboží. Podrobnosti a vzorový formulář najdete na stránce <a href="${SITE}/odstoupeni-od-smlouvy/">Odstoupení od smlouvy</a>.</p>

<h2>6. Práva z vadného plnění a reklamace</h2>
<p>Prodávající odpovídá za to, že zboží při převzetí nemá vady a odpovídá popisu, zejména uvedenému stavu karty (Near Mint, Lightly Played, Moderately Played). U spotřebitele lze právo z vadného plnění uplatnit do 24 měsíců od převzetí; u zboží prodávaného jako použité se nevztahuje na opotřebení odpovídající uvedenému stavu a na vady, kvůli kterým byla sjednána nižší cena.</p>
<p>Reklamaci uplatněte e-mailem na <a href="mailto:${MAIL}">${MAIL}</a>. Uveďte číslo objednávky, popis vady a fotografie. Reklamaci prodávající vyřídí do 30 dnů.</p>

<h2>7. Mimosoudní řešení sporů</h2>
<p>K mimosoudnímu řešení spotřebitelských sporů je příslušná <b>Česká obchodní inspekce</b>, Štěpánská 796/44, 110 00 Praha 1, <a href="https://www.coi.cz" target="_blank" rel="noopener">www.coi.cz</a>, formulář na <a href="https://adr.coi.cz" target="_blank" rel="noopener">adr.coi.cz</a>. Dozor nad dodržováním povinností podle zákona o ochraně spotřebitele vykonává rovněž Česká obchodní inspekce.</p>

<h2>8. Osobní údaje</h2>
<p>Zpracování osobních údajů popisuje samostatný dokument <a href="${SITE}/ochrana-osobnich-udaju/">Ochrana osobních údajů</a>.</p>

<h2>9. Závěrečná ustanovení</h2>
<p>Vztahy neupravené těmito podmínkami se řídí právním řádem České republiky, zejména zákonem č. 89/2012 Sb., občanský zákoník, a zákonem č. 634/1992 Sb., o ochraně spotřebitele.</p>
`;

const GDPR = `
<h1>Ochrana osobních údajů</h1>
<p>Tento dokument popisuje, jak jsou zpracovávány osobní údaje zákazníků webu voltimpactcards.com podle nařízení (EU) 2016/679 (GDPR).</p>

<h2>Správce údajů</h2>
${PRODEJCE_BLOK}

<h2>Jaké údaje zpracováváme a proč</h2>
<table>
  <tr><th>Údaje</th><th>Účel</th><th>Právní základ</th><th>Doba uchování</th></tr>
  <tr><td>Jméno a příjmení, e-mail, telefon, doručovací adresa nebo výdejní místo</td><td>Vyřízení objednávky, doručení zboží, komunikace</td><td>Plnění smlouvy</td><td>Po dobu vyřízení objednávky</td></tr>
  <tr><td>Údaje o objednávce a platbě</td><td>Vedení evidence a plnění daňových povinností</td><td>Právní povinnost</td><td>Dle zákona, zpravidla 10 let</td></tr>
  <tr><td>Jméno, hodnocení a text recenze, případně číslo objednávky (to se nezveřejňuje)</td><td>Zveřejnění recenze na webu</td><td>Souhlas</td><td>Do odvolání souhlasu; recenzi na požádání odstraníme</td></tr>
</table>

<h2>Komu údaje předáváme</h2>
<ul>
  <li><b>Zásilkovna s.r.o.</b> – doručení zásilky (jméno, adresa nebo výdejní místo, telefon, e-mail)</li>
  <li><b>Netlify, Inc.</b> – provoz webu a doručení formulářů s objednávkou a recenzí</li>
  <li><b>Google Ireland Limited</b> – měření účinnosti reklamy, pouze po udělení souhlasu s cookies</li>
  <li>Případně účetní nebo daňový poradce v rozsahu nutném pro vedení evidence</li>
</ul>
<p>Údaje neprodáváme ani nepředáváme třetím stranám pro marketingové účely.</p>

<h2>Vaše práva</h2>
<p>Máte právo:</p>
<ul>
  <li>na přístup ke svým údajům a na jejich kopii</li>
  <li>na opravu nepřesných údajů</li>
  <li>na výmaz, pokud už údaje nejsou potřebné a netrvá zákonná povinnost je uchovat</li>
  <li>na omezení zpracování a na přenositelnost údajů</li>
  <li>vznést námitku proti zpracování</li>
  <li>podat stížnost u <a href="https://www.uoou.cz" target="_blank" rel="noopener">Úřadu pro ochranu osobních údajů</a></li>
</ul>
<p>Kdykoli nás můžete kontaktovat na <a href="mailto:${MAIL}">${MAIL}</a>.</p>

<h2>Cookies a měření reklamy</h2>
<p>Web používá měřicí kód <b>Google Ads (gtag.js)</b> společnosti Google Ireland Limited, který nám ukazuje, kolik návštěv a objednávek přinesla reklama. Může při tom ukládat soubory cookie do Vašeho prohlížeče.</p>
<p>Tyto cookies <b>nespouštíme bez Vašeho souhlasu</b>. Při první návštěvě se zobrazí lišta, kde volbu potvrdíte nebo odmítnete; do té doby je měření nastaveno jako zakázané (tzv. Consent Mode). Volbu si web uloží do místního úložiště prohlížeče a kdykoli ji změníte smazáním dat webu v prohlížeči.</p>
<p>Odmítnutí nijak neomezuje nákup – objednávku lze dokončit v plném rozsahu.</p>
<p>Obsah košíku se ukládá pouze do místního úložiště Vašeho prohlížeče (localStorage) a neodesílá se nikam, dokud objednávku sami neodešlete. Nejde o cookies a neslouží k měření.
`;

const ODSTOUPENI = `
<h1>Odstoupení od smlouvy</h1>
<p>Jste-li spotřebitel, máte právo odstoupit od kupní smlouvy bez udání důvodu ve lhůtě <b>14 dnů</b> ode dne, kdy jste Vy nebo Vámi určená třetí osoba převzali zboží.</p>

<h2>Jak odstoupit</h2>
<ol>
  <li>Ve lhůtě 14 dnů pošlete jednoznačné oznámení na <a href="mailto:${MAIL}">${MAIL}</a> – můžete použít vzorový formulář níže.</li>
  <li>Zboží odešlete nebo předejte nejpozději do 14 dnů od odstoupení. Náklady na vrácení zboží hradí kupující.</li>
  <li>Peníze (včetně nákladů na dodání ve výši nejlevnějšího nabízeného způsobu) vrátíme do 14 dnů od odstoupení, nejdříve však po obdržení vráceného zboží nebo prokázání jeho odeslání. Vracíme je na účet, ze kterého platba přišla.</li>
</ol>
<p>Zboží vraťte nepoškozené a v původním stavu. Odpovídáte za snížení hodnoty zboží, které vzniklo nakládáním s ním jinak, než je nutné k seznámení se s jeho povahou a vlastnostmi.</p>

<h2>Vzorový formulář pro odstoupení</h2>
<div class="box">
<p style="white-space:pre-line">Adresát: ${SELLER.jmeno}, ${MAIL}

Oznamuji, že tímto odstupuji od smlouvy o nákupu tohoto zboží:

Číslo objednávky: ……………………………
Datum objednání / převzetí: ……………………………
Jméno a příjmení spotřebitele: ……………………………
Adresa spotřebitele: ……………………………
Číslo účtu pro vrácení peněz: ……………………………

Datum: ……………………………
Podpis (pouze pokud je formulář zasílán v listinné podobě): ……………………………</p>
</div>
`;

for (const [slug, title, desc, body] of [
  ['obchodni-podminky', 'Obchodní podmínky', 'Obchodní podmínky prodeje sběratelských karet Pokémon TCG – objednávka, platba převodem, doprava Zásilkovnou, odstoupení do 14 dnů a reklamace.', OP],
  ['ochrana-osobnich-udaju', 'Ochrana osobních údajů', 'Jak zpracováváme osobní údaje zákazníků podle GDPR – jaké údaje, proč, komu je předáváme a jaká máte práva.', GDPR],
  ['odstoupeni-od-smlouvy', 'Odstoupení od smlouvy', 'Poučení o právu spotřebitele odstoupit od smlouvy do 14 dnů včetně vzorového formuláře.', ODSTOUPENI]
]) {
  await mkdir(slug, { recursive: true });
  await zapisHtml(`${slug}/index.html`, legalPage(slug, title, desc, body));
}
const LEGAL_SLUGS = ['obchodni-podminky', 'ochrana-osobnich-udaju', 'odstoupeni-od-smlouvy'];

/* ══════════════════════════════════════════════════════════════════════
   ANGLICKÁ VERZE WEBU (/en/)
   Domovská stránka vzniká z české index.html přes slovník i18n/en-home.mjs,
   ostatní stránky (produkty, série, éry, katalog, právní dokumenty) se generují tady.
   Anglické texty produktů jsou v products.json (titleEn, descEn, featuresEn);
   když chybí, použije se český text a běžné vlastnosti se přeloží samy.
   ══════════════════════════════════════════════════════════════════════ */
const EN = 'en';
const zapisEn = (soubor, html) => writeFile(soubor, html, 'utf8');   // bez české typografie
const FEAT_EN = { 'Near Mint (NM) stav': 'Near Mint (NM) condition', 'Lightly Played (LP) stav': 'Lightly Played (LP) condition',
  'Moderately Played (MP) stav': 'Moderately Played (MP) condition', 'Originální neporušené karty': 'Genuine undamaged cards',
  'Originální neporušená karta': 'Genuine undamaged card', 'Originální karty': 'Genuine cards', 'Originální karta': 'Genuine card',
  'Bez duplicit': 'No duplicates', 'Singl karta': 'Single card', 'Může obsahovat duplicity': 'May contain duplicates' };
const enP = p => ({
  ...p,
  podkategorie: podkategorie(p),   // podle českého názvu, ještě před překladem
  title: p.titleEn || String(p.title).replace(/\((\d+) ks\)/, '($1 pcs)').replace(/\((\d+) karet\)/, '($1 cards)'),
  desc: p.descEn || p.desc,
  features: (p.featuresEn && p.featuresEn.length) ? p.featuresEn : (p.features || []).map(f => FEAT_EN[f] || f)
});
const allEn = all.map(enP);
const czk = n => `${Number(n).toLocaleString('en-US')} CZK`;
const vyprod = p => p.stock === 0 || p.soldout === true;

const CONSENT_BANNER_EN = CONSENT_BANNER
  .replace('aria-label="Souhlas s cookies"', 'aria-label="Cookie consent"')
  .replace('Pro měření účinnosti reklamy používáme soubory cookie společnosti Google. Bez Vašeho souhlasu je nespouštíme. Více v <a href="/ochrana-osobnich-udaju/">ochraně osobních údajů</a>.',
           'We use Google cookies to measure the effectiveness of our ads. We do not run them without your consent. More in our <a href="/en/privacy/">privacy policy</a>.')
  .replace('>Přijmout</button>', '>Accept</button>')
  .replace('>Odmítnout</button>', '>Decline</button>');

const footEn = `<footer>
  <p>Volt Impact Cards – Pokémon TCG, Brno and the whole Czech Republic</p>
  <p style="margin-top:6px">Seller: ${SELLER.jmeno}${SELLER.ico ? ', Company ID (IČO) ' + SELLER.ico : ''}${SELLER.adresa ? ', ' + SELLER.adresa + ', Czech Republic' : ''}${SELLER.dph ? '' : ' · Not a VAT payer'}</p>
  <p style="margin-top:6px"><a href="mailto:${MAIL}">${MAIL}</a> · <a href="https://wa.me/${WA}">WhatsApp</a> · <a href="${SITE}/en/">Back to the shop</a> · <a href="${SITE}/en/series/">Cards by set</a> · <a href="${SITE}/en/card/">All cards</a></p>
  <p style="margin-top:6px"><a href="${SITE}/en/terms/">Terms and conditions</a> · <a href="${SITE}/en/privacy/">Privacy policy</a> · <a href="${SITE}/en/withdrawal/">Withdrawal from the contract</a></p>
  <p style="margin-top:10px;opacity:.7">We are not affiliated with or sponsored by The Pokémon Company.</p>
</footer>
</div>
${SKRYT_PRODANE}
${CONSENT_BANNER_EN}
</body>
</html>`;

const stavEn = p => {
  const ff = (p.features || []).join(' ');
  return /Moderately Played|\(MP\)/.test(ff) ? 'Moderately Played (MP)' : /Lightly Played|\(LP\)/.test(ff) ? 'Lightly Played (LP)' : /Near Mint|\(NM\)/.test(ff) ? 'Near Mint (NM)' : '';
};

function productPageEn(p, similar) {
  const url = `${SITE}/en/card/${p.slug}/`;
  const img = `${SITE}/${p.imgs[0]}`;
  const era = ERA_LABELS[p.era] || '';
  const so = vyprod(p);
  const kind = p.type === 'Single' ? 'Single card' : p.type === 'Deck' ? 'Deck' : 'Bulk set';
  const titleKind = p.type === 'Single' ? 'Pokémon card' : p.type === 'Deck' ? 'Pokémon deck' : 'Pokémon cards';
  const seriesInTitle = p.type === 'Single' && p.seriesLabel && !p.title.includes(p.seriesLabel) ? ' ' + p.seriesLabel : '';
  const titleBase = `${p.title}${seriesInTitle} – ${titleKind}, ${czk(p.price)}`;
  const title = titleBase.length <= 45 ? `${titleBase} | Volt Impact Cards` : titleBase;
  const seriesUrl = SERIE_PAGES.has(p.series) ? `${SITE}/en/series/${p.series}/` : '';
  const stav = stavEn(p);
  const lead = p.type === 'Single'
    ? `${p.title}${p.seriesLabel && !p.title.includes(p.seriesLabel) ? ' (' + p.seriesLabel + ')' : ''} Pokémon card`
    : p.type === 'Deck' ? `${p.title} – ready-to-play Pokémon deck` : `${p.title} – Pokémon cards`;
  const desc = `${lead} for ${czk(p.price)} – ${so ? 'currently sold out.' : `${p.stock} in stock${stav ? ', ' + stav + ' condition' : ''}.`} Genuine cards, shipping across the Czech Republic from 79 CZK, free pick-up in Brno.`;
  const ld = {
    '@context': 'https://schema.org', '@type': 'Product',
    name: p.title, description: p.desc || desc,
    image: p.imgs.map(i => `${SITE}/${i}`),
    category: kind,
    brand: { '@type': 'Brand', name: 'Pokémon' },
    sku: p.slug,
    offers: {
      '@type': 'Offer', url, price: p.price, priceCurrency: 'CZK',
      priceValidUntil: ROK_DOPREDU, validFrom: DNES_ISO,
      availability: so ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/UsedCondition',
      seller: { '@type': 'Organization', name: 'Volt Impact Cards' },
      shippingDetails: SHIPPING_LD,
      hasMerchantReturnPolicy: RETURN_LD
    }
  };
  const crumbs = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Shop', item: `${SITE}/en/` },
      { '@type': 'ListItem', position: 2, name: 'Cards', item: `${SITE}/en/card/` },
      { '@type': 'ListItem', position: 3, name: p.title, item: url }
    ]
  };
  const extraLd = `<script type="application/ld+json">${JSON.stringify(ld)}</script>
<script type="application/ld+json">${JSON.stringify(crumbs)}</script>`;
  return head({ title, desc, url, img, extraLd, lang: EN, alt: `${SITE}/${OUT}/${p.slug}/` }) + `
<div class="crumbs"><a href="${SITE}/en/">Shop</a> › <a href="${SITE}/en/card/">Cards</a> › ${esc(p.title)}</div>
<div class="grid">
  <div>
    <div class="ph">${velkyImg(p.imgs[0], p.title, SITE + '/', ' fetchpriority="high"' + (so ? ' style="filter:grayscale(1);opacity:.8"' : ''))}</div>
    ${p.imgs.length > 1 ? `<div class="thumbs">${p.imgs.slice(1).map(i => malyImg(i, p.title, SITE + '/')).join('')}</div>` : ''}
  </div>
  <div>
    <h1>${esc(p.title)}</h1>
    <div class="badges">
      ${p.seriesLabel ? (seriesUrl ? `<a class="badge y" href="${seriesUrl}" style="text-decoration:none">${esc(p.seriesLabel)}</a>` : `<span class="badge y">${esc(p.seriesLabel)}</span>`) : ''}
      ${era ? `<span class="badge">${esc(era)}</span>` : ''}
      <span class="badge">${kind}</span>
      <span class="badge ${so ? 'r' : ''}">${so ? (p.receptId ? 'Sold' : 'Sold out') : 'In stock: ' + p.stock + ' pcs'}</span>
    </div>
    <div class="price">${czk(p.price)}</div>
    ${p.desc ? `<p class="desc">${esc(p.desc)}</p>` : ''}
    ${(p.features || []).length ? `<ul class="feat">${p.features.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
    <div class="cta">
      ${so ? '' : `<a class="p" href="${SITE}/en/#p=${p.slug}">Buy – add to cart</a>`}
      <a class="s" href="${SITE}/en/">Back to the shop</a>
    </div>
  </div>
</div>
${similar.length ? `<div class="more">
  <h2>More from ${esc(p.seriesLabel || 'the shop')}</h2>
  <div class="mgrid">${similar.map(s => `<a class="mcard" href="${SITE}/en/card/${s.slug}/"${dataRecept(s)}>
    <div class="im">${kartaImg(s.imgs[0], s.title, SITE + '/')}</div>
    <div class="t">${esc(s.title)}</div><div class="pr">${czk(s.price)}</div></a>`).join('')}</div>
</div>` : ''}
${kontrolaBaliku(p.receptId, 'Sold')}` + footEn;
}

function catalogPageEn(items) {
  const url = `${SITE}/en/card/`;
  return head({ title: 'All cards and bulk lots | Volt Impact Cards', desc: `Complete list of ${items.length} products – Pokémon TCG bulk sets, single cards and decks in stock. Shipping across the Czech Republic.`, url, img: `${SITE}/img/logo.png`, lang: EN, alt: `${SITE}/${OUT}/` }) + `
<div class="crumbs"><a href="${SITE}/en/">Shop</a> › Cards</div>
<h1 style="margin-bottom:18px">All products</h1>
<div class="catlist">
${items.map(p => `<a href="${SITE}/en/card/${p.slug}/"${dataRecept(p)}>${esc(p.title)} – ${czk(p.price)}${p.stock === 0 ? ' (sold out)' : ''}</a>`).join('\n')}
</div>
` + footEn;
}

const SERIE_POPIS_EN = {
  sv151: 'Scarlet & Violet – 151 is a special 2023 expansion dedicated to the original 151 Pokémon from the Kanto region. It is one of the most popular sets of recent years among collectors.',
  obsidian: 'Obsidian Flames is a 2023 Scarlet & Violet expansion, famous for its Charizard ex as a Darkness-type Tera Pokémon.',
  temporal: 'Temporal Forces is a 2024 Scarlet & Violet expansion that introduced Ancient and Future Pokémon and brought back ACE SPEC cards.',
  sfa: 'Shrouded Fable is a special 2024 Scarlet & Violet expansion focused on the Pokémon of the Kitakami region.',
  surging: 'Surging Sparks is a 2024 Scarlet & Violet expansion with Pikachu ex on its packaging.',
  prismatic: 'Prismatic Evolutions is a special 2025 expansion dedicated to Eevee and all of its evolutions.',
  jt: 'Journey Together is a 2025 Scarlet & Violet expansion that brought back Trainer’s Pokémon.',
  mega: 'Mega Evolution is a 2025 series that brought Mega Evolutions back to the Pokémon TCG as Mega Pokémon ex cards.',
  flames: 'Phantasmal Flames is a 2025 expansion of the Mega Evolution series.',
  pokemongo: 'Pokémon GO is a special 2022 Sword & Shield expansion inspired by the mobile game of the same name.',
  lost: 'Lost Origin is a 2022 Sword & Shield expansion that introduced the Lost Zone mechanic and Pokémon VSTAR cards.',
  astral: 'Astral Radiance is a 2022 Sword & Shield expansion inspired by Pokémon Legends: Arceus.',
  swshbase: 'Sword & Shield is the 2020 base expansion of the era of the same name, which introduced Pokémon V and VMAX cards.'
};
const SERIE_VICE_EN = {
  sv151: 'The main set has 165 cards featuring Pokémon from the original Kanto Pokédex – from Bulbasaur to Mew. Collectors especially look for the Charizard ex, Mew ex and Erika’s Invitation illustrations; players value the cards for building decks with classic Pokémon.',
  obsidian: 'The main set has 197 cards. Besides Charizard ex it offers a number of Tera Pokémon ex and Trainer cards that are useful in playable decks. Bulk from this set is a great base for a Scarlet & Violet collection.',
  temporal: 'The main set has 162 cards, including Ancient and Future Pokémon such as Walking Wake ex and Iron Leaves ex, and ACE SPEC cards – each deck can contain only one of them.',
  sfa: 'The main set has 64 cards and revolves around Pecharunt ex and the trio Okidogi, Munkidori and Fezandipiti. Thanks to its small size it is a popular set to complete.',
  surging: 'The main set has 191 cards. Besides Pikachu ex it includes Dragon and Psychic Pokémon ex and many Trainer cards that work well in playable decks.',
  prismatic: 'The main set has 131 cards and focuses on Eevee and its evolutions – Vaporeon, Jolteon, Flareon, Espeon, Umbreon, Leafeon, Glaceon and Sylveon. It is one of the most sought-after sets of recent years.',
  jt: 'The main set has 159 cards. It brings back Trainer’s Pokémon such as N’s Zoroark ex or Lillie’s Clefairy ex, with special synergies with their Trainers’ cards.',
  mega: 'The main set has 132 cards and introduces Mega Pokémon ex such as Mega Lucario ex and Mega Gardevoir ex. It is the entry point to the newest era of the Pokémon TCG.',
  flames: 'The main set has 94 cards and its star is Mega Charizard X ex, which has been in high demand among collectors since release.',
  pokemongo: 'The main set has 78 cards featuring Pokémon known from the mobile game, such as Mewtwo VSTAR, Radiant Charizard or Dragonite V. It is an affordable set that suits new collectors too.',
  lost: 'The main set has 196 cards. Besides Giratina VSTAR and the Lost Zone mechanic it contains the Trainer Gallery subset with illustrations of Pokémon and their Trainers.',
  astral: 'The main set has 189 cards. It introduced Origin Forme Dialga and Palkia VSTAR, Radiant Pokémon and the Trainer Gallery subset.',
  swshbase: 'The main set has 202 cards and introduced Pokémon V and VMAX such as Zacian V and Zamazenta V. It is the start of the whole Sword & Shield era.'
};
const ERA_POPIS_EN = {
  sv: 'Scarlet & Violet is the 2023–2025 Pokémon TCG era based on the Pokémon Scarlet and Violet games. It introduced Pokémon ex cards and Tera Pokémon.',
  mega: 'The Mega Evolution era started in 2025 and brought Mega Evolutions back to the Pokémon TCG.',
  swsh: 'Sword & Shield is the 2020–2023 era inspired by the Pokémon Sword and Shield games, famous for Pokémon V, VMAX and VSTAR cards.',
  sm: 'Sun & Moon is the 2017–2019 era based on the Pokémon Sun and Moon games, known for Pokémon GX cards.',
  bw: 'Black & White is the 2011–2013 era based on the Pokémon Black and White games.'
};
const ERA_VICE_EN = {
  sv: 'The era includes sets such as 151, Obsidian Flames, Temporal Forces, Shrouded Fable, Surging Sparks, Prismatic Evolutions and Journey Together. Its cards are the easiest to get today and suit both collectors and players.',
  mega: 'The era started with the Mega Evolution base set, followed by Phantasmal Flames. Mega Pokémon ex are among the most striking cards of today’s Pokémon TCG.',
  swsh: 'The era includes sets such as the Sword & Shield base set, Astral Radiance, Pokémon GO and Lost Origin. Pokémon V, VMAX and VSTAR cards are still popular with collectors.',
  sm: 'The Sun & Moon era is known for Pokémon GX and Tag Team GX cards, which are now sought after mainly by collectors.',
  bw: 'Cards from the Black & White era are older now and loved by collectors for their look and nostalgia.'
};
const SKUPINA_INFO_EN = 'For every card we list its condition – Near Mint (NM), Lightly Played (LP) or Moderately Played (MP) – and we sell only genuine cards. We ship with Packeta (Zásilkovna) across the Czech Republic (pick-up point 79 CZK, home delivery 109 CZK); in Brno you can pick up your order at the main railway station for free.';

function produktyGridEn(items) {
  return `<div class="mgrid">${items.map(s => `<a class="mcard" href="${SITE}/en/card/${s.slug}/"${dataRecept(s)}>
    <div class="im">${kartaImg(s.imgs[0], s.title, SITE + '/', ' loading="lazy"' + (vyprod(s) ? ' style="filter:grayscale(1);opacity:.75"' : ''))}</div>
    <div class="t">${esc(s.title)}</div><div class="pr">${czk(s.price)}${vyprod(s) ? ' · sold out' : ''}</div></a>`).join('')}</div>`;
}

function skupinaPageEn(kind, key, label, items) {
  const base = kind === 'era' ? 'era' : 'series';
  const url = `${SITE}/en/${base}/${key}/`;
  const skladem = items.filter(p => !vyprod(p));
  const od = skladem.length ? Math.min(...skladem.map(p => p.price)) : null;
  const nadpis = kind === 'era' ? `Pokémon cards from the ${label} era` : `${label} – Pokémon cards`;
  const title = kind === 'era' ? `${label} era – Pokémon cards in stock | Volt Impact Cards` : `${label} cards – Pokémon singles and bulk | Volt Impact Cards`;
  const popis = (kind === 'era' ? ERA_POPIS_EN[key] : SERIE_POPIS_EN[key]) || '';
  const vice = (kind === 'era' ? ERA_VICE_EN[key] : SERIE_VICE_EN[key]) || '';
  const desc = `${nadpis}: ${items.length} products${od !== null ? ' from ' + czk(od) : ''}. Genuine cards, pick-up in Brno, shipping across the Czech Republic.`;
  const crumbs = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Shop', item: `${SITE}/en/` },
      { '@type': 'ListItem', position: 2, name: 'Sets and eras', item: `${SITE}/en/series/` },
      { '@type': 'ListItem', position: 3, name: label, item: url }
    ]
  };
  const list = {
    '@context': 'https://schema.org', '@type': 'ItemList', name: nadpis,
    itemListElement: items.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/en/card/${p.slug}/`, name: p.title }))
  };
  const extraLd = `<script type="application/ld+json">${JSON.stringify(crumbs)}</script>
<script type="application/ld+json">${JSON.stringify(list)}</script>`;
  return head({ title, desc, url, img: `${SITE}/${items[0].imgs[0]}`, extraLd, lang: EN, alt: `${SITE}/${kind === 'era' ? 'era' : 'serie'}/${key}/` }) + `
<div class="crumbs"><a href="${SITE}/en/">Shop</a> › <a href="${SITE}/en/series/">Sets and eras</a> › ${esc(label)}</div>
<h1 style="margin-bottom:12px">${esc(nadpis)}</h1>
<p class="desc" style="max-width:720px">${esc(popis)} We have ${skladem.length} ${skladem.length === 1 ? 'product' : 'products'} in stock${od !== null ? ' from ' + czk(od) : ''}.</p>
<div class="more" style="margin-top:28px">${produktyGridEn(items)}</div>
<div style="max-width:720px;margin-top:32px">
  <h2 style="font-size:1.05rem;margin-bottom:10px">About ${kind === 'era' ? 'the ' + esc(label) + ' era' : esc(label)}</h2>
  ${vice ? `<p class="desc">${esc(vice)}</p>` : ''}
  <p class="desc">${esc(SKUPINA_INFO_EN)}</p>
  <p class="desc"><a href="${SITE}/en/series/" style="color:var(--yellow)">All sets and eras</a> · <a href="${SITE}/en/card/" style="color:var(--yellow)">All cards</a></p>
</div>
` + footEn;
}

function serieIndexPageEn(serie, ery) {
  const url = `${SITE}/en/series/`;
  const radek = (base, key, label, n) => `<a href="${SITE}/en/${base}/${key}/">${esc(label)} – ${n} ${n === 1 ? 'product' : 'products'}</a>`;
  return head({ title: 'Pokémon cards by set and era | Volt Impact Cards', desc: 'Pokémon cards sorted by set and era – Scarlet & Violet, Mega Evolution, Sword & Shield and more. Genuine cards in stock.', url, img: `${SITE}/img/logo.png`, lang: EN, alt: `${SITE}/serie/` }) + `
<div class="crumbs"><a href="${SITE}/en/">Shop</a> › Sets and eras</div>
<h1 style="margin-bottom:18px">Pokémon cards by set and era</h1>
<h2 style="font-size:1.05rem;margin:18px 0 10px;color:var(--yellow)">Eras</h2>
<div class="catlist">${ery.map(e => radek('era', e.key, e.label, e.items.length)).join('\n')}</div>
<h2 style="font-size:1.05rem;margin:26px 0 10px;color:var(--yellow)">Sets</h2>
<div class="catlist">${serie.map(s => radek('series', s.key, s.label, s.items.length)).join('\n')}</div>
` + footEn;
}

// ── zápis produktů, katalogu, sérií a ér ──
for (const dir of ['en/card', 'en/series', 'en/era']) if (existsSync(dir)) await rm(dir, { recursive: true, force: true });
await mkdir('en/card', { recursive: true });
for (const p of allEn) {
  const similar = allEn.filter(x => x.slug !== p.slug && x.series === p.series && x.stock !== 0 && vNabidce(x)).slice(0, 4);
  await mkdir(`en/card/${p.slug}`, { recursive: true });
  await zapisEn(`en/card/${p.slug}/index.html`, productPageEn(p, similar));
}
await zapisEn('en/card/index.html', catalogPageEn(allEn.filter(vNabidce)));
const enItems = items => items.map(i => allEn.find(x => x.slug === i.slug) || enP(i));
for (const s of serieList) {
  await mkdir(`en/series/${s.key}`, { recursive: true });
  await zapisEn(`en/series/${s.key}/index.html`, skupinaPageEn('serie', s.key, s.label, seradit(enItems(s.items))));
}
for (const e of eraList) {
  await mkdir(`en/era/${e.key}`, { recursive: true });
  await zapisEn(`en/era/${e.key}/index.html`, skupinaPageEn('era', e.key, e.label, seradit(enItems(e.items))));
}
await zapisEn('en/series/index.html', serieIndexPageEn(serieList, eraList));

// ── právní dokumenty v angličtině (závazná je česká verze) ──
const PRODEJCE_BLOK_EN = `<div class="box">
  <p><b>${SELLER.jmeno}</b>${SELLER.adresa ? '<br/>' + esc(SELLER.adresa) + ', Czech Republic' : ''}<br/>
  Company ID (IČO): ${seller('ico')}<br/>
  E-mail: <a href="mailto:${MAIL}">${MAIL}</a><br/>
  Phone: +420 605 886 256<br/>
  ${SELLER.dph ? '' : 'Not a VAT payer.'}</p>
  <p style="margin:0">The seller is not registered in the Commercial Register; the seller is registered in the Trade Register kept by the competent trade licensing office.</p>
</div>`;
const PRAVNI_POZNAMKA = '<p class="upd" style="margin-bottom:14px">This is an English translation provided for convenience. In case of any discrepancy, the Czech version prevails.</p>';

const OP_EN = `
<h1>Terms and conditions</h1>
${PRAVNI_POZNAMKA}
<p>These terms and conditions govern the sale of Pokémon TCG collectible cards through the website <a href="${SITE}/en/">voltimpactcards.com</a> (the “website”).</p>

<h2>1. Seller</h2>
${PRODEJCE_BLOK_EN}

<h2>2. Orders and conclusion of the purchase contract</h2>
<p>You add goods to the cart and send the order using the form on the website. By sending the order you confirm that you have read these terms and conditions. The purchase contract is concluded when the seller confirms receipt of the order to the e-mail address you provided.</p>
<p>The offer of goods is for information; each card is usually in stock as a single piece. If goods are not available, the seller will contact you without undue delay and, where applicable, refund any payment received in full.</p>

<h2>3. Prices and payment</h2>
<p>Prices on the website are final and in Czech crowns (CZK). The seller ${SELLER.dph ? 'is' : 'is not'} a VAT payer.</p>
<p>The only payment method is a <b>bank transfer</b> to account <b>${SELLER.ucet}</b> (IBAN CZ04 3030 0000 0034 2926 4010). The payment reference (variable symbol) is the order number, which is shown after the order is sent and also sent to you by e-mail.</p>
<p>Payment is due within <b>7 calendar days</b> of the order confirmation. If the payment is not received by then, the order lapses and the goods return to the offer.</p>

<h2>4. Delivery</h2>
<table>
  <tr><th>Method</th><th>Price</th><th>Delivery time</th></tr>
  <tr><td>Packeta (Zásilkovna) – pick-up point / Z-BOX</td><td>79 CZK</td><td>usually 1–2 working days after dispatch</td></tr>
  <tr><td>Packeta (Zásilkovna) – home delivery</td><td>109 CZK</td><td>usually 1–2 working days after dispatch</td></tr>
  <tr><td>Pick-up in person – Brno main railway station</td><td>free</td><td>by arrangement, after the payment arrives</td></tr>
</table>
<p>We deliver within the Czech Republic only. The seller dispatches the parcel within 3 working days after the payment arrives. Parcels are standard, up to 5 kg. Goods are packed so that the cards are not damaged in transit.</p>
<p>The risk of damage to the goods passes to the buyer upon receipt.</p>

<h2>5. Withdrawal within 14 days</h2>
<p>If you are a consumer, you have the right to withdraw from the contract without giving a reason within <b>14 days</b> of receiving the goods. Details and a model form are on the page <a href="${SITE}/en/withdrawal/">Withdrawal from the contract</a>.</p>

<h2>6. Rights from defective performance and complaints</h2>
<p>The seller is responsible for the goods being free of defects on receipt and matching their description, in particular the stated card condition (Near Mint, Lightly Played, Moderately Played). A consumer can exercise rights from defective performance within 24 months of receipt; for goods sold as used, this does not cover wear corresponding to the stated condition or defects for which a lower price was agreed.</p>
<p>Send complaints by e-mail to <a href="mailto:${MAIL}">${MAIL}</a>, stating the order number, a description of the defect and photos. The seller will handle the complaint within 30 days.</p>

<h2>7. Out-of-court dispute resolution</h2>
<p>The <b>Czech Trade Inspection Authority</b> (Česká obchodní inspekce), Štěpánská 796/44, 110 00 Prague 1, <a href="https://www.coi.cz" target="_blank" rel="noopener">www.coi.cz</a>, form at <a href="https://adr.coi.cz" target="_blank" rel="noopener">adr.coi.cz</a>, is competent for out-of-court resolution of consumer disputes. It also supervises compliance with the Consumer Protection Act.</p>

<h2>8. Personal data</h2>
<p>The processing of personal data is described in a separate document, <a href="${SITE}/en/privacy/">Privacy policy</a>.</p>

<h2>9. Final provisions</h2>
<p>Matters not governed by these terms are governed by the laws of the Czech Republic, in particular Act No. 89/2012 Coll., the Civil Code, and Act No. 634/1992 Coll., on Consumer Protection.</p>
`;

const GDPR_EN = `
<h1>Privacy policy</h1>
${PRAVNI_POZNAMKA}
<p>This document describes how the personal data of customers of voltimpactcards.com are processed under Regulation (EU) 2016/679 (GDPR).</p>

<h2>Data controller</h2>
${PRODEJCE_BLOK_EN}

<h2>What data we process and why</h2>
<table>
  <tr><th>Data</th><th>Purpose</th><th>Legal basis</th><th>Retention</th></tr>
  <tr><td>Name, e-mail, phone, delivery address or pick-up point</td><td>Processing the order, delivery, communication</td><td>Performance of a contract</td><td>For the duration of the order</td></tr>
  <tr><td>Order and payment details</td><td>Record keeping and tax obligations</td><td>Legal obligation</td><td>As required by law, usually 10 years</td></tr>
  <tr><td>Name, rating and review text, optionally order number (not published)</td><td>Publishing the review on the website</td><td>Consent</td><td>Until consent is withdrawn; we remove the review on request</td></tr>
</table>

<h2>Who we share data with</h2>
<ul>
  <li><b>Zásilkovna s.r.o. (Packeta)</b> – delivery of the parcel (name, address or pick-up point, phone, e-mail)</li>
  <li><b>Netlify, Inc.</b> – website hosting and delivery of the order and review forms</li>
  <li><b>Google Ireland Limited</b> – measuring ad effectiveness, only with your cookie consent</li>
  <li>Where applicable, an accountant or tax advisor to the extent necessary for record keeping</li>
</ul>
<p>We do not sell your data or pass it on to third parties for marketing purposes.</p>

<h2>Your rights</h2>
<p>You have the right:</p>
<ul>
  <li>to access your data and obtain a copy</li>
  <li>to have inaccurate data corrected</li>
  <li>to erasure, if the data are no longer needed and there is no legal obligation to keep them</li>
  <li>to restriction of processing and to data portability</li>
  <li>to object to processing</li>
  <li>to lodge a complaint with the <a href="https://www.uoou.cz" target="_blank" rel="noopener">Office for Personal Data Protection</a> (Úřad pro ochranu osobních údajů)</li>
</ul>
<p>You can contact us at any time at <a href="mailto:${MAIL}">${MAIL}</a>.</p>

<h2>Cookies and ad measurement</h2>
<p>The website uses the <b>Google Ads (gtag.js)</b> measurement code of Google Ireland Limited, which shows us how many visits and orders our ads bring. It may store cookies in your browser.</p>
<p>We <b>do not run these cookies without your consent</b>. On your first visit a bar is shown where you accept or decline; until then measurement is set to denied (Consent Mode). The website stores your choice in your browser’s local storage, and you can change it at any time by clearing the site data in your browser.</p>
<p>Declining does not limit your purchase in any way – you can complete the order in full.</p>
<p>The cart contents are stored only in your browser’s local storage (localStorage) and are not sent anywhere until you send the order yourself. This is not a cookie and is not used for measurement.</p>
`;

const ODSTOUPENI_EN = `
<h1>Withdrawal from the contract</h1>
${PRAVNI_POZNAMKA}
<p>If you are a consumer, you have the right to withdraw from the purchase contract without giving a reason within <b>14 days</b> of the day on which you or a third party designated by you took possession of the goods.</p>

<h2>How to withdraw</h2>
<ol>
  <li>Within 14 days, send a clear statement to <a href="mailto:${MAIL}">${MAIL}</a> – you can use the model form below.</li>
  <li>Send back or hand over the goods no later than 14 days after withdrawal. The buyer bears the cost of returning the goods.</li>
  <li>We will refund the money (including delivery costs up to the cheapest delivery method offered) within 14 days of withdrawal, but not before we receive the returned goods or proof that they have been sent. We refund to the account the payment came from.</li>
</ol>
<p>Return the goods undamaged and in their original condition. You are liable for any reduction in value resulting from handling the goods other than what is necessary to establish their nature and characteristics.</p>

<h2>Model withdrawal form</h2>
<div class="box">
<p style="white-space:pre-line">To: ${SELLER.jmeno}, ${MAIL}

I hereby give notice that I withdraw from the contract for the purchase of the following goods:

Order number: ……………………………
Ordered on / received on: ……………………………
Name of consumer: ……………………………
Address of consumer: ……………………………
Bank account for the refund: ……………………………

Date: ……………………………
Signature (only if this form is sent on paper): ……………………………</p>
</div>
`;

const LEGAL_EN = [
  ['terms', 'obchodni-podminky', 'Terms and conditions', 'Terms and conditions for buying Pokémon TCG collectible cards – ordering, bank transfer payment, Packeta delivery, 14-day withdrawal and complaints.', OP_EN],
  ['privacy', 'ochrana-osobnich-udaju', 'Privacy policy', 'How we process customers’ personal data under the GDPR – what data, why, who we share it with and what rights you have.', GDPR_EN],
  ['withdrawal', 'odstoupeni-od-smlouvy', 'Withdrawal from the contract', 'Information about the consumer’s right to withdraw from the contract within 14 days, including a model form.', ODSTOUPENI_EN]
];
for (const [slug, csSlug, title, desc, body] of LEGAL_EN) {
  await mkdir(`en/${slug}`, { recursive: true });
  await zapisEn(`en/${slug}/index.html`,
    head({ title: `${title} | Volt Impact Cards`, desc, url: `${SITE}/en/${slug}/`, img: `${SITE}/img/logo.png`, lang: EN, alt: `${SITE}/${csSlug}/` })
      .replace('</style>', LEGAL_CSS + '</style>') + `
<div class="crumbs"><a href="${SITE}/en/">Shop</a> › ${esc(title)}</div>
<div class="doc">
${body}
<p class="upd">Effective from 31 October 2026.</p>
</div>
` + footEn);
}

// ── anglická domovská stránka ──
if (existsSync('index.html')) {
  const EN_HOME = (await import('./i18n/en-home.mjs')).default;
  // česká stránka je už upravená typografií – nezlomitelné mezery vrátíme na obyčejné, aby seděl slovník
  let en = (await readFile('index.html', 'utf8')).replace(/ /g, ' ');
  // předvykreslené produkty a recenze vložíme až po překladu (jsou to data, ne texty stránky)
  const bloky = {};
  en = en.replace(/<!--(PRERENDER:\w+|RECENZE-SOUHRN|RECENZE)-->[\s\S]*?<!--\/\1-->/g, (m, k) => { bloky[k] = true; return `<!--${k}-->@@${k}@@<!--/${k}-->`; });
  const nenalezeno = [];
  for (const [cs, enTxt] of [...EN_HOME].sort((a, b) => b[0].length - a[0].length)) {
    if (!en.includes(cs)) { nenalezeno.push(cs.slice(0, 60)); continue; }
    en = en.split(cs).join(enTxt);
  }
  if (nenalezeno.length) console.warn(`EN domovská stránka – nenalezené texty (${nenalezeno.length}):\n  ` + nenalezeno.join('\n  '));

  const prerenderEn = (p, i) => {
    const so = vyprod(p);
    const ft = p.featured === true && !so;
    const odkaz = `<a class="card-link" href="/en/card/${p.slug}/">${esc(p.title)}</a>`;
    const img = kartaImg(p.imgs[0], p.title, '/', i < 4 ? '' : ' loading="lazy"');
    const soldout = so ? '<div class="soldout-overlay"><span>Sold out</span></div>' : '';
    const featured = ft ? '<span class="featured-badge">⭐ Recommended</span>' : '';
    const sklad = so ? 'Sold out' : p.stock + ' pcs';
    const cena = `${Number(p.price).toLocaleString('en-US')} <small>CZK</small>`;
    if (p.group === 'singles') return `<div class="single-card prerendered${so ? ' soldout' : ''}${ft ? ' featured' : ''}">
    <div class="single-img-wrap">${img}${featured}${soldout}<span class="stock-badge${so ? ' soldout-badge' : ''}">${sklad}</span></div>
    <div class="single-info"><h3>${odkaz}</h3><div class="single-price">${czk(p.price)}</div></div>
  </div>`;
    if (p.group === 'decks') return `<div class="deck-card prerendered${so ? ' soldout' : ''}${ft ? ' featured' : ''}">
    <div class="deck-img-wrap">${img}${soldout}${featured}<span class="deck-stock-badge${so ? ' soldout-badge' : ''}">${sklad}</span><span class="deck-type-badge">${esc(p.seriesLabel || 'Deck')}</span></div>
    <div class="deck-info"><h3>${odkaz}</h3><div class="deck-price">${cena}</div></div>
  </div>`;
    return `<div class="product-card prerendered${so ? ' soldout' : ''}${ft ? ' featured' : ''}" data-podkat="${podkategorie(p)}">
    <div class="product-img-wrap">${img}${soldout}${featured}<span class="stock-badge${so ? ' soldout-badge' : ''}">${sklad}</span><span class="product-type-badge">${esc(p.seriesLabel || '')}</span></div>
    <div class="product-info"><h3>${odkaz}</h3><div class="product-price">${cena}</div></div>
  </div>`;
  };
  for (const skupina of ['bulks', 'decks', 'singles']) {
    const items = poradi(allEn.filter(p => p.group === skupina && vNabidce(p)));
    const html = items.length ? '\n' + items.map((p, i) => prerenderEn(p, skupina === 'bulks' ? i : 99)).join('\n') + '\n'
      : (skupina === 'decks' ? '<p style="color:var(--grey);font-size:0.9rem;">No decks yet – coming soon!</p>' : '');
    en = en.replace(`@@PRERENDER:${skupina}@@`, html);
  }
  // recenze – texty zákazníků zůstávají v původním jazyce
  let rec = [];
  try { rec = JSON.parse(await readFile('reviews.json', 'utf8')); } catch {}
  rec = (Array.isArray(rec) ? rec : []).filter(r => r && r.text)
    .map(r => ({ ...r, hodnoceni: Math.min(5, Math.max(1, Number(r.hodnoceni) || 5)) }))
    .sort((a, b) => String(b.datum || '').localeCompare(String(a.datum || '')));
  const hv = n => `<span class="rev-stars" aria-label="${n} of 5 stars">${'★'.repeat(n)}<span class="off">${'★'.repeat(5 - n)}</span></span>`;
  const datumEn = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? `${+m[3]} ${['January','February','March','April','May','June','July','August','September','October','November','December'][+m[2] - 1]} ${m[1]}` : ''; };
  let souhrnEn = '<p class="rev-sum">No reviews yet.</p>';
  let kartyEn = '<p class="rev-empty">Bought from us? We would love it if you wrote the first review.</p>';
  if (rec.length) {
    const prumer = rec.reduce((s, r) => s + r.hodnoceni, 0) / rec.length;
    souhrnEn = `<p class="rev-sum">${hv(Math.round(prumer))} <b>${prumer.toFixed(1)}</b> of 5 · ${rec.length} ${rec.length === 1 ? 'review' : 'reviews'}</p>`;
    kartyEn = '\n' + rec.map(r => `<figure class="rev-card">
  ${hv(r.hodnoceni)}
  <blockquote lang="${/[áčďéěíňóřšťúůýž]/i.test(r.text) ? 'cs' : 'en'}">${esc(r.text)}</blockquote>
  <figcaption><b>${esc(r.jmeno || 'Customer')}</b>${datumEn(r.datum) ? ' · ' + datumEn(r.datum) : ''}</figcaption>
</figure>`).join('\n') + '\n';
  }
  en = en.replace('@@RECENZE-SOUHRN@@', souhrnEn).replace('@@RECENZE@@', kartyEn);
  await mkdir('en', { recursive: true });
  await zapisEn('en/index.html', en);
}

const EN_URLS = [
  { loc: `${SITE}/en/`, pri: '0.9', freq: 'weekly' },
  { loc: `${SITE}/en/card/`, pri: '0.6', freq: 'weekly' },
  ...allEn.map(p => ({ loc: `${SITE}/en/card/${p.slug}/`, pri: '0.5', freq: 'monthly' })),
  { loc: `${SITE}/en/series/`, pri: '0.5', freq: 'weekly' },
  ...serieList.map(s => ({ loc: `${SITE}/en/series/${s.key}/`, pri: '0.6', freq: 'weekly' })),
  ...eraList.map(e => ({ loc: `${SITE}/en/era/${e.key}/`, pri: '0.6', freq: 'weekly' })),
  ...LEGAL_EN.map(([s]) => ({ loc: `${SITE}/en/${s}/`, pri: '0.2', freq: 'yearly' }))
];
console.log(`Anglická verze: ${allEn.length} produktů + katalog + ${serieList.length} sérií + ${eraList.length} ér + 3 právní dokumenty + domovská stránka.`);

const today = new Date().toISOString().slice(0, 10);
const urls = [
  { loc: `${SITE}/`, pri: '1.0', freq: 'weekly' },
  { loc: `${SITE}/${OUT}/`, pri: '0.8', freq: 'weekly' },
  ...all.map(p => ({ loc: `${SITE}/${OUT}/${p.slug}/`, pri: '0.7', freq: 'monthly' })),
  { loc: `${SITE}/serie/`, pri: '0.7', freq: 'weekly' },
  ...serieList.map(s => ({ loc: `${SITE}/serie/${s.key}/`, pri: '0.8', freq: 'weekly' })),
  ...eraList.map(e => ({ loc: `${SITE}/era/${e.key}/`, pri: '0.8', freq: 'weekly' })),
  ...LEGAL_SLUGS.map(s => ({ loc: `${SITE}/${s}/`, pri: '0.3', freq: 'yearly' })),
  ...EN_URLS
];
await writeFile('sitemap.xml',
`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${u.freq}</changefreq>
    <priority>${u.pri}</priority>
  </url>`).join('\n')}
</urlset>
`, 'utf8');

/* ── Produktové feedy pro srovnávače ──
   /feeds/zbozi.xml  – Zboží.cz (Seznam), specifikace https://napoveda.sklik.cz/reklamy/xml-feed/specifikace/
   /feeds/google.xml – Google Merchant Center (RSS 2.0 s atributy g:)
   Generují se z products.json při každém nasazení, takže ceny a sklad jsou vždy aktuální. */
const x = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const vyprodano = p => p.stock === 0 || p.soldout === true;
const STAVY = { NM: 'Near Mint (NM)', LP: 'Lightly Played (LP)', MP: 'Moderately Played (MP)' };
function stavKarty(p) {
  const f = (p.features || []).join(' ');
  if (/Moderately Played|\(MP\)/.test(f)) return 'MP';
  if (/Lightly Played|\(LP\)/.test(f)) return 'LP';
  return 'NM';
}
function feedNazev(p) {
  const druh = p.type === 'Single' ? 'Pokémon karta' : p.type === 'Deck' ? 'Pokémon deck' : 'Pokémon karty';
  const serie = p.type === 'Single' && p.seriesLabel && !p.title.includes(p.seriesLabel) ? ' ' + p.seriesLabel : '';
  return `${druh} ${p.title}${serie}`.replace(/\s+/g, ' ').trim();
}
function feedPopis(p) {
  const vety = [p.desc, ...(p.features || [])]
    .map(t => String(t || '').replace(/\s+/g, ' ').replace(/…|\.{3}/g, '.').trim())
    .filter(Boolean)
    .map(t => /[.!?]$/.test(t) ? t : t + '.');
  if (!vety.some(v => /origin/i.test(v))) vety.push('Originální karty Pokémon TCG.');
  return vety.join(' ');
}
function feedTyp(p) {
  return p.type === 'Single' ? 'Singl karty' : p.type === 'Deck' ? 'Hotové decky' : 'Bulk sety karet';
}
const absImg = i => `${SITE}/${i}`;

// Zboží.cz – vyprodané nabídky vynecháváme (feed nemá stav „vyprodáno")
const zboziItems = all.filter(p => !vyprodano(p) && vNabidce(p)).map(p => {
  const stav = stavKarty(p);
  return `<SHOPITEM>
  <ITEM_ID>${x(p.slug)}</ITEM_ID>
  <PRODUCTNAME>${x(feedNazev(p))}</PRODUCTNAME>
  <PRODUCT>${x(feedNazev(p))}</PRODUCT>
  <DESCRIPTION>${x(feedPopis(p))}</DESCRIPTION>
  <URL>${SITE}/${OUT}/${p.slug}/</URL>
  <PRICE_VAT>${Number(p.price)}</PRICE_VAT>
  <DELIVERY_DATE>0</DELIVERY_DATE>
  <IMGURL>${x(absImg(p.imgs[0]))}</IMGURL>
${p.imgs.slice(1, 10).map(i => `  <IMGURL_ALTERNATIVE>${x(absImg(i))}</IMGURL_ALTERNATIVE>`).join('\n')}
  <MANUFACTURER>Pokémon</MANUFACTURER>
  <CATEGORYTEXT>Kultura a zábava | Volný čas | Společenské hry | Karetní hry | Sběratelské karetní hry</CATEGORYTEXT>
  <PARAM><PARAM_NAME>Motiv sběratelských karet</PARAM_NAME><VAL>Pokémon</VAL></PARAM>
  <CONDITION>used</CONDITION>
  <CONDITION_DESC>${x(`Stav ${STAVY[stav]}. Originální karty Pokémon TCG, stav odpovídá uvedenému označení.`)}</CONDITION_DESC>
  <WARRANTY>24</WARRANTY>
  <DELIVERY><DELIVERY_ID>ZASILKOVNA</DELIVERY_ID><DELIVERY_PRICE>79</DELIVERY_PRICE></DELIVERY>
  <DELIVERY><DELIVERY_ID>ZASILKOVNA_NA_ADRESU</DELIVERY_ID><DELIVERY_PRICE>109</DELIVERY_PRICE></DELIVERY>
</SHOPITEM>`.replace(/\n\n/g, '\n');
});

// Google Merchant Center – i vyprodané (Google je jen označí jako nedostupné)
const googleItems = all.filter(vNabidce).map(p => `<item>
  <g:id>${x(p.slug)}</g:id>
  <title>${x(feedNazev(p).slice(0, 150))}</title>
  <description>${x(feedPopis(p).slice(0, 5000))}</description>
  <link>${SITE}/${OUT}/${p.slug}/</link>
  <g:image_link>${x(absImg(p.imgs[0]))}</g:image_link>
${p.imgs.slice(1, 11).map(i => `  <g:additional_image_link>${x(absImg(i))}</g:additional_image_link>`).join('\n')}
  <g:availability>${vyprodano(p) ? 'out_of_stock' : 'in_stock'}</g:availability>
  <g:price>${Number(p.price).toFixed(2)} CZK</g:price>
  <g:condition>used</g:condition>
  <g:brand>Pokémon</g:brand>
  <g:identifier_exists>no</g:identifier_exists>
  <g:google_product_category>6997</g:google_product_category>
  <g:product_type>${x('Pokémon karty > ' + feedTyp(p))}</g:product_type>
  <g:shipping><g:country>CZ</g:country><g:service>Zásilkovna výdejní místo</g:service><g:price>79.00 CZK</g:price></g:shipping>
  <g:shipping><g:country>CZ</g:country><g:service>Zásilkovna na adresu</g:service><g:price>109.00 CZK</g:price></g:shipping>
</item>`.replace(/\n\n/g, '\n'));

await mkdir('feeds', { recursive: true });
await writeFile('feeds/zbozi.xml', `<?xml version="1.0" encoding="utf-8"?>
<SHOP xmlns="http://www.zbozi.cz/ns/offer/1.0">
${zboziItems.join('\n')}
</SHOP>
`, 'utf8');
await writeFile('feeds/google.xml', `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
<title>Volt Impact Cards</title>
<link>${SITE}/</link>
<description>Pokémon karty skladem – bulk sety, singl karty a hotové decky</description>
${googleItems.join('\n')}
</channel>
</rss>
`, 'utf8');
console.log(`Feedy: Zboží.cz ${zboziItems.length} nabídek, Google ${googleItems.length} produktů.`);

console.log(`Vygenerováno ${all.length} stránek produktů + katalog + ${serieList.length} sérií + ${eraList.length} ér + 3 právní dokumenty + sitemap.`);
