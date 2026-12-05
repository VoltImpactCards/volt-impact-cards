/* Odešle fakturu zákazníkovi e-mailem. Volá se z administrace.
   Nastavení odesílání viz netlify/lib/mail.mjs */

import { mailConfig, transporter, esc } from '../lib/mail.mjs';

const WEB = 'https://voltimpactcards.com';

function cz(d) {
  try { return new Date(d).toLocaleDateString('cs-CZ'); } catch { return d; }
}

/* Popisky faktury – anglicky pro objednávky z anglické verze webu (f.jazyk === 'en') */
const POPISKY = {
  cs: { faktura: 'Faktura', dph: 'Neplátce DPH', dodavatel: 'Dodavatel', odberatel: 'Odběratel', ico: 'IČO', vystaveni: 'Datum vystavení',
        splatnost: 'Datum splatnosti', vs: 'Variabilní symbol', forma: 'Forma úhrady', prevod: 'Převodem', polozka: 'Položka', pocet: 'Počet',
        cenaKs: 'Cena / ks', celkem: 'Celkem', kUhrade: 'Celkem k úhradě', platba: 'Údaje k platbě', ucet: 'Číslo účtu', castka: 'Částka',
        qr: 'QR platba', pdf: 'Fakturu si můžete uložit vytištěním do PDF přímo z e-mailu.', op: 'Obchodní podmínky', ods: 'Odstoupení od smlouvy',
        opUrl: '/obchodni-podminky/', odsUrl: '/odstoupeni-od-smlouvy/', mena: n => `${n} Kč`, datum: d => cz(d) },
  en: { faktura: 'Invoice (Faktura)', dph: 'Not a VAT payer (Neplátce DPH)', dodavatel: 'Supplier', odberatel: 'Customer', ico: 'Company ID (IČO)', vystaveni: 'Issue date',
        splatnost: 'Due date', vs: 'Payment reference (VS)', forma: 'Payment method', prevod: 'Bank transfer', polozka: 'Item', pocet: 'Qty',
        cenaKs: 'Unit price', celkem: 'Total', kUhrade: 'Total to pay', platba: 'Payment details', ucet: 'Account number', castka: 'Amount',
        qr: 'QR payment (Czech banking apps)', pdf: 'You can save this invoice as a PDF by printing it from your e-mail.', op: 'Terms and conditions', ods: 'Withdrawal from the contract',
        opUrl: '/en/terms/', odsUrl: '/en/withdrawal/', mena: n => `${n} CZK`,
        datum: d => { try { return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); } catch { return d; } } }
};

export function fakturaHtml(f) {
  const d = f.dodavatel || {};
  const o = f.odberatel || {};
  const L = POPISKY[f.jazyk === 'en' ? 'en' : 'cs'];
  const radky = (f.polozky || []).map(p => `
    <tr>
      <td style="padding:8px 6px;border-bottom:1px solid #e8e8e4">${esc(p.nazev)}</td>
      <td style="padding:8px 6px;border-bottom:1px solid #e8e8e4;text-align:right">${p.pocet}</td>
      <td style="padding:8px 6px;border-bottom:1px solid #e8e8e4;text-align:right">${L.mena(p.cena)}</td>
      <td style="padding:8px 6px;border-bottom:1px solid #e8e8e4;text-align:right">${L.mena(p.pocet * p.cena)}</td>
    </tr>`).join('');

  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#111;max-width:620px">
  <div style="display:flex;justify-content:space-between;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:18px">
    <div>
      <h2 style="margin:0 0 2px;font-size:20px">${L.faktura} ${esc(f.cislo)}</h2>
      <div style="color:#666;font-size:13px">${L.dph}</div>
    </div>
    <div style="text-align:right">
      <div style="font-weight:bold">Volt Impact Cards</div>
      <div style="color:#666;font-size:13px">voltimpactcards.com</div>
    </div>
  </div>

  <table style="width:100%;margin-bottom:18px"><tr>
    <td style="vertical-align:top;font-size:13px;width:50%">
      <div style="color:#777;text-transform:uppercase;font-size:11px;letter-spacing:1px;margin-bottom:6px">${L.dodavatel}</div>
      <b>${esc(d.jmeno || '')}</b><br/>
      ${d.adresa ? esc(d.adresa) + '<br/>' : ''}
      ${L.ico}: ${esc(d.ico || '—')}<br/>
      voltimpactcards@gmail.com
    </td>
    <td style="vertical-align:top;font-size:13px;width:50%">
      <div style="color:#777;text-transform:uppercase;font-size:11px;letter-spacing:1px;margin-bottom:6px">${L.odberatel}</div>
      <b>${esc(o.jmeno || '')}</b><br/>
      ${o.adresa ? esc(o.adresa) + '<br/>' : ''}
      ${o.email ? esc(o.email) : ''}
    </td>
  </tr></table>

  <table style="font-size:13px;margin-bottom:14px">
    <tr><td style="color:#666;padding:2px 16px 2px 0">${L.vystaveni}</td><td><b>${L.datum(f.vystaveni)}</b></td>
        <td style="color:#666;padding:2px 16px 2px 24px">${L.vs}</td><td><b>${esc(f.vs)}</b></td></tr>
    <tr><td style="color:#666;padding:2px 16px 2px 0">${L.splatnost}</td><td><b>${L.datum(f.splatnost)}</b></td>
        <td style="color:#666;padding:2px 16px 2px 24px">${L.forma}</td><td><b>${L.prevod}</b></td></tr>
  </table>

  <table style="width:100%;border-collapse:collapse;font-size:13px">
    <thead><tr>
      <th style="text-align:left;border-bottom:1.5px solid #111;padding:7px 6px;font-size:11px;text-transform:uppercase">${L.polozka}</th>
      <th style="text-align:right;border-bottom:1.5px solid #111;padding:7px 6px;font-size:11px;text-transform:uppercase">${L.pocet}</th>
      <th style="text-align:right;border-bottom:1.5px solid #111;padding:7px 6px;font-size:11px;text-transform:uppercase">${L.cenaKs}</th>
      <th style="text-align:right;border-bottom:1.5px solid #111;padding:7px 6px;font-size:11px;text-transform:uppercase">${L.celkem}</th>
    </tr></thead>
    <tbody>${radky}</tbody>
  </table>

  <div style="text-align:right;margin-top:14px;font-size:15px">${L.kUhrade} <b style="font-size:19px">${L.mena(f.celkem)}</b></div>

  <div style="background:#f6f6f2;border-radius:8px;padding:14px;margin-top:18px;font-size:13px">
    <b>${L.platba}</b>
    <p style="margin:6px 0 0">${L.ucet}: <b>${esc(d.ucet || '')}</b></p>
    ${f.iban ? `<p style="margin:4px 0 0">IBAN: ${esc(f.iban)}</p>` : ''}
    <p style="margin:4px 0 0">${L.vs}: <b>${esc(f.vs)}</b></p>
    <p style="margin:4px 0 0">${L.castka}: <b>${L.mena(f.celkem)}</b></p>
  </div>

  ${f.qr ? `<div style="text-align:center;margin-top:16px">
    <img src="${esc(f.qr)}" alt="QR platba" width="150" height="150" style="background:#fff;padding:8px;border-radius:8px"/>
    <div style="color:#666;font-size:11px;margin-top:4px">${L.qr}</div>
  </div>` : ''}

  ${f.poznamka ? `<p style="margin-top:18px;color:#444;font-size:13px">${esc(f.poznamka)}</p>` : ''}

  <p style="margin-top:24px;border-top:1px solid #ddd;padding-top:10px;color:#666;font-size:11.5px">
    ${L.pdf}<br/>
    <a href="${WEB}${L.opUrl}">${L.op}</a> ·
    <a href="${WEB}${L.odsUrl}">${L.ods}</a>
  </p>
</div>`;
}

export default async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const cfg = mailConfig();
  if (!cfg) return Response.json({ ok: false, duvod: 'chybi-nastaveni' }, { status: 501 });

  let f;
  try { f = await req.json(); } catch { return Response.json({ ok: false, duvod: 'spatna-data' }, { status: 400 }); }
  if (!f || !f.cislo || !f.odberatel || !f.odberatel.email || !Array.isArray(f.polozky) || !f.polozky.length) {
    return Response.json({ ok: false, duvod: 'chybi-udaje' }, { status: 400 });
  }

  try {
    const t = transporter(cfg);
    const html = fakturaHtml(f);
    await t.sendMail({
      from: `"Volt Impact Cards" <${cfg.from}>`,
      to: f.odberatel.email,
      replyTo: cfg.from,
      subject: `Faktura ${f.cislo} – Volt Impact Cards`,
      html
    });
    return Response.json({ ok: true, kanal: cfg.kanal });
  } catch (e) {
    return Response.json({ ok: false, duvod: String(e.message || e) }, { status: 502 });
  }
};
