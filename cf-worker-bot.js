/**
 * ============================================================================
 * AADHAYA WHATSAPP BOT — CLOUDFLARE WORKER
 *
 * FILE KAHAN RAKHNI HAI:  aadhaya-bot/src/index.js
 * ============================================================================
 *
 * Ye poora bot Cloudflare pe chalta hai. Na Railway, na laptop, na VPS.
 * Na koi card, na koi mahine ka bill.
 *
 *   Free limit : 1,00,000 request/din   (aapko ~500 chahiye)
 *   Sota nahi  : 24x7 turant jawab
 *   AI brain   : Gemini 2.5 Flash-Lite (free)
 *
 * SURAKSHA — jo pehle nahi tha:
 *   ✅ Meta ka signature verify hota hai — nakli request ruk jati hai
 *   ✅ Saari keys Cloudflare ke encrypted store me, code me ek bhi nahi
 *   ✅ Customer ka naam/number Gemini ko bheja hi nahi jata
 * ============================================================================
 */

const PHONE_ID = '1085152831343327';
const ADMIN_NUMBER = '919913235199';          // Shivam
const GRAPH = 'https://graph.facebook.com/v22.0';

const PDF = {
  SS:   'https://aadhayahardware.github.io/ss-handle.pdf',
  LOCK: 'https://aadhayahardware.github.io/lock-body-cylinder-price-list.pdf',
  ZINC: 'https://aadhayahardware.github.io/zinc-handle.pdf',
  SOFA: 'https://aadhayahardware.github.io/sofaleg.pdf'
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // ---- Meta webhook setup (ek baar, jab callback URL daalte ho) ----
    if (request.method === 'GET') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge');
      if (mode === 'subscribe' && token === env.VERIFY_TOKEN) {
        return new Response(challenge, { status: 200 });
      }
      return new Response('ok', { status: 200 });
    }

    if (request.method !== 'POST') return new Response('ok', { status: 200 });

    // ---- Raw body — signature isi pe banta hai ----
    const raw = await request.text();

    // ---- SURAKSHA: signature check ----
    const sig = request.headers.get('x-hub-signature-256') || '';
    const ok = await verifySignature(raw, sig, env.META_APP_SECRET);
    if (!ok) {
      console.log('[SECURITY] BLOCK — nakli request');
      return new Response('forbidden', { status: 403 });
    }

    // ---- Meta ko turant 200 do, kaam peeche chalta rahega ----
    ctx.waitUntil(handleMessage(raw, env));
    return new Response('EVENT_RECEIVED', { status: 200 });
  }
};

/* ==========================================================================
   SURAKSHA — Meta ka HMAC signature
   Bina iske koi bhi aadmi nakli message bhej kar bot se kisi ko bhi
   invoice/price list bhijwa sakta hai.
   ========================================================================== */
async function verifySignature(raw, header, secret) {
  if (!secret) { console.log('[SECURITY] APP SECRET set nahi'); return false; }
  if (!header.startsWith('sha256=')) return false;

  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw));
  const expected = [...new Uint8Array(mac)]
    .map(b => b.toString(16).padStart(2, '0')).join('');
  const got = header.slice(7);

  if (expected.length !== got.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

/* ==========================================================================
   MAIN — message aane par
   ========================================================================== */
async function handleMessage(raw, env) {
  let body;
  try { body = JSON.parse(raw); } catch (e) { return; }

  const value = body?.entry?.[0]?.changes?.[0]?.value;
  const msg = value?.messages?.[0];
  if (!msg || msg.type !== 'text') return;

  const from = msg.from || '';
  const text = (msg.text?.body || '').trim();
  const name = value?.contacts?.[0]?.profile?.name || 'Customer';
  if (!text) return;

  const lower = text.toLowerCase();
  const parts = text.split(/\s+/);
  const cmd = (parts[0] || '').toUpperCase();

  // ---------------- 1. ADMIN COMMANDS (sirf Shivam) ----------------
  if (from === ADMIN_NUMBER) {
    const done = await adminCommand(cmd, parts, env);
    if (done) return;
  }

  // ---------------- 2. CUSTOMER KEYWORD -> seedha PDF ----------------
  const auto = matchCatalogue(lower);
  if (auto) {
    await sendDocument(env, from, auto.url, auto.file, auto.caption);
    await sendText(env, ADMIN_NUMBER, `Auto-sent ${auto.label} to +${from} (${name})`);
    return;
  }

  // ---------------- 3. GEMINI se jawab ----------------
  const stock = await getStock(env);
  const reply = await askGemini(env, text, stock);

  if (reply.includes('SEND_PDF')) {
    const t = reply.replace('SEND_PDF', '').trim();
    if (t) await sendText(env, from, t);
    await sendDocument(env, from, PDF.SS,
      'Aadhaya_SS_Handle_Catalogue.pdf',
      'Aadhaya Locks & Fittings - S.S. Handle Catalogue');
  } else {
    await sendText(env, from, reply);
  }

  // ---------------- 4. Hot lead alert ----------------
  const CONV = ['order','chahiye','book','confirm','kitna','price','quantity','bulk',
    'piece','nos','urgent','lena','kharidna','rate','stock','available','supply',
    'bhejo','dena','mangana','handle','lock','bolt','knob','sofa','leg','zinc','cylinder'];
  if (CONV.some(k => lower.includes(k))) {
    await sendText(env, ADMIN_NUMBER,
      `Hot Lead Alert!\n\nCustomer: ${name}\nNumber: +${from}\nMessage: ${text}\n\nTurant follow up karo!`);
  }
}

/* ==========================================================================
   ADMIN COMMANDS — INVOICE / PDF / CAT / QUOTE / PRICE / LOCK / ZINC / SOFA / SS
   ========================================================================== */
async function adminCommand(cmd, parts, env) {
  const to = parts[1];
  const driveUrl = link => {
    const m = String(link || '').match(/[\/=]([a-zA-Z0-9_-]{25,})/);
    return m ? `https://drive.usercontent.google.com/download?id=${m[1]}&export=download&confirm=t` : link;
  };

  const fixed = {
    CAT:   [PDF.SS,   'Aadhaya_SS_Handle_Catalogue.pdf',   'Aadhaya Locks & Fittings - S.S. Handle Catalogue',  'SS Handle Catalogue'],
    SS:    [PDF.SS,   'Aadhaya_SS_Handle_Catalogue.pdf',   'Aadhaya Locks & Fittings - S.S. Handle Catalogue',  'SS Handle Catalogue'],
    PRICE: [PDF.LOCK, 'Aadhaya_Lock_Body_Cylinder.pdf',    'Aadhaya Locks & Fittings - Lock Body Cylinder Price List', 'Lock Body Price List'],
    LOCK:  [PDF.LOCK, 'Aadhaya_Lock_Body_Cylinder.pdf',    'Aadhaya Locks & Fittings - Lock Body Cylinder Price List', 'Lock PDF'],
    ZINC:  [PDF.ZINC, 'Aadhaya_Zinc_Handle_Catalogue.pdf', 'Aadhaya Locks & Fittings - Zinc Handle Catalogue',  'Zinc Handle Catalogue'],
    SOFA:  [PDF.SOFA, 'Aadhaya_Sofa_Leg_Catalogue.pdf',    'Aadhaya Locks & Fittings - Sofa Leg Catalogue',     'Sofa Leg Catalogue']
  };

  const custom = {
    INVOICE: ['Aadhaya_Invoice.pdf',   'Aadhaya Locks & Fittings - Aapka invoice attached hai.', 'Invoice'],
    QUOTE:   ['Aadhaya_Quotation.pdf', 'Aadhaya Locks & Fittings - Quotation',                   'Quotation'],
    PDF:     [null,                    'Aadhaya Locks & Fittings',                               'PDF']
  };

  if (fixed[cmd] && parts.length >= 2) {
    const [url, file, caption, label] = fixed[cmd];
    await sendDocument(env, to, url, file, caption);
    await sendText(env, ADMIN_NUMBER, `${label} sent to +${to}`);
    return true;
  }

  if (custom[cmd] && parts.length >= 3) {
    const [file, caption, label] = custom[cmd];
    const fname = cmd === 'PDF' ? (parts[3] ? parts[3] + '.pdf' : 'Aadhaya_Document.pdf') : file;
    await sendDocument(env, to, driveUrl(parts[2]), fname, caption);
    await sendText(env, ADMIN_NUMBER, `${label} sent to +${to}`);
    return true;
  }

  if (fixed[cmd] || custom[cmd]) {
    await sendText(env, ADMIN_NUMBER,
      'Format galat hai. Sahi commands:\nINVOICE 919xx... link\nPDF 919xx... link\nCAT 919xx...\nQUOTE 919xx... link\nPRICE 919xx...\nLOCK 919xx...\nZINC 919xx...\nSOFA 919xx...\nSS 919xx...');
    return true;
  }
  return false;
}

/* ==========================================================================
   CUSTOMER KEYWORD -> catalogue (AI ki zarurat hi nahi, turant jawab)
   ========================================================================== */
function matchCatalogue(lower) {
  const has = arr => arr.some(k => lower.includes(k));

  if (has(['lock body','lock cylinder','cylinder','lock price','lock catalog','lock catalogue']))
    return { url: PDF.LOCK, file: 'Aadhaya_Lock_Body_Cylinder.pdf',
             caption: 'Yahan hai Lock Body Cylinder ka price list. Order: +91 9913235199', label: 'Lock PDF' };

  if (has(['zinc handle','zinc catalog','zinc catalogue']))
    return { url: PDF.ZINC, file: 'Aadhaya_Zinc_Handle.pdf',
             caption: 'Aadhaya Zinc Handle Catalogue. Bulk order: +91 9913235199', label: 'Zinc PDF' };

  if (has(['sofa leg','sofa','leg catalog','leg catalogue']))
    return { url: PDF.SOFA, file: 'Aadhaya_Sofa_Leg.pdf',
             caption: 'Aadhaya Sofa Leg Catalogue. Sample chahiye toh address bhejiye. +91 9913235199', label: 'Sofa Leg PDF' };

  if (has(['ss handle','stainless steel','steel handle','s.s. handle','s s handle','ss catalog','ss catalogue']))
    return { url: PDF.SS, file: 'Aadhaya_SS_Handle.pdf',
             caption: 'Aadhaya S.S. Handle Catalogue. Order: +91 9913235199', label: 'SS PDF' };

  return null;
}

/* ==========================================================================
   STOCK — KV se (Apps Script har 30 min me daal deta hai)
   Sheet private rehti hai, kahin public nahi karni padti.
   ========================================================================== */
async function getStock(env) {
  try {
    if (!env.STOCK) return '';
    const raw = await env.STOCK.get('stock');
    if (!raw) return '';
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows) || !rows.length) return '';
    const lines = rows.map(s => `${s.item}: ${s.status} (${s.qty > 0 ? s.qty + ' pcs' : 'NIL'})`).join('\n');
    return '\n\n=== LIVE STOCK (Vyapar se) ===\n' + lines +
      '\n\nStock ka jawab hamesha isi data se dena. Out of Stock ho to: ' +
      '"Abhi stock nahi hai, jald aayega. +91 9913235199 pe contact karein."';
  } catch (e) { return ''; }
}

/* ==========================================================================
   GEMINI — AI brain (free tier)
   PRIVACY: customer ka naam/number JAANBUJH KE nahi bhejte.
   ========================================================================== */
async function askGemini(env, text, stockContext) {
  const FALLBACK = 'Maafi chahta hoon, abhi thodi dikkat hai. Kripya +91 9913235199 pe call karein.';
  if (!env.GEMINI_API_KEY) { console.log('[GEMINI] key nahi hai'); return FALLBACK; }

  const system =
`Tum Aadhaya Locks & Fittings ke WhatsApp sales assistant ho. Rajkot, Gujarat.

WEBSITE: https://aadhayahardware.github.io

=== CATALOG 1: ZINC ALLOY HANDLES ===
NH 122, NH 119, FISH, NH 101, NH 102, CODE 8, NH 112, NH 118, NH 108, NH 121, NH 012 TIRANGO

=== CATALOG 2: S.S. HANDLES ===
AH-SS-031 Candy Cut, AH-SS-032 Telephone, AH-SS-034 Diamond, AH-SS-049 Candy, AH-SS-057 JP

=== CATALOG 3: LOCK BODY CYLINDER ===
Poori price list PDF me hai.

=== CATALOG 4: SOFA LEG ===
Poora catalogue PDF me hai.

Bulk: 50-100pcs=5% | 100-500pcs=10% | 500+pcs=call +91 9913235199
Delivery: 48hr Rajkot | 3-5 days Gujarat

=== RULES ===
MAX 3 LINES. Customer ki bhasha me jawab do. Price aise: Rs.XXX + GST.
Catalogue maange to pehli line me SEND_PDF likhna.
Bulk 500+ ho to +91 9913235199 pe bhejo.
MANA HAI: SS304 ka zikr, Hinges.
Customer ka naam mat lena — tumhe pata nahi hai, aur poochna bhi mat.` + stockContext;

  try {
    const r = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: text }] }],
          generationConfig: { maxOutputTokens: 300, temperature: 0.3 }
        })
      }
    );
    const data = await r.json();
    const out = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!out) { console.log('[GEMINI] khali jawab, status ' + r.status); return FALLBACK; }
    return out.trim();
  } catch (e) {
    console.log('[GEMINI] error: ' + e.message);
    return FALLBACK;
  }
}

/* ==========================================================================
   WHATSAPP bhejne wale helpers
   ========================================================================== */
async function metaSend(env, payload) {
  if (!env.META_TOKEN) { console.log('[CONFIG] META_TOKEN nahi hai'); return; }
  try {
    const r = await fetch(`${GRAPH}/${PHONE_ID}/messages`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${env.META_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    if (!r.ok) console.log('[META] send fail ' + r.status + ' ' + (await r.text()).slice(0, 200));
  } catch (e) {
    console.log('[META] error: ' + e.message);
  }
}

const sendText = (env, to, body) =>
  metaSend(env, { messaging_product: 'whatsapp', to, type: 'text', text: { body } });

const sendDocument = (env, to, link, filename, caption) =>
  metaSend(env, { messaging_product: 'whatsapp', to, type: 'document',
                  document: { link, filename, caption } });
