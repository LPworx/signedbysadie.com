// Signed by Sadie order API: a Cloudflare Worker backed by a D1 database.
//
// Public routes (customers):
//   POST /api/orders                       create an order from the website form (with reference photos)
//                                          and email the customer their order page link
//   GET  /api/track/:code                  order status and messages
//   POST /api/track/:code/messages         customer sends a message
//   POST /api/track/:code/approve          customer approves the latest mock-up
//   POST /api/track/:code/changes          customer asks for changes to the mock-up
//   GET  /api/images/:id                   a picture attached to a message
// Studio routes (Sadie, need a login token):
//   POST  /api/studio/login
//   GET   /api/studio/orders
//   POST  /api/studio/orders               add an order that came in by DM
//   GET   /api/studio/orders/:id
//   PATCH /api/studio/orders/:id           stage, price, notes, details, archive
//   POST  /api/studio/orders/:id/messages  message, picture, or mock-up for approval
//   DELETE /api/studio/orders/:id

export const STAGES = ['new', 'mockup', 'approval', 'started', 'complete'];
export const STAGE_LABELS = {
  new: 'Request received',
  mockup: 'Mock-up',
  approval: 'Approval',
  started: 'Started',
  complete: 'Complete',
};

const LIMITS = { name: 80, contact: 120, occasion: 80, words: 200, size: 40, date_needed: 20, delivery: 60, ideas: 2000, price: 40, notes: 4000, body: 4000 };
const ORDER_FIELDS = ['name', 'contact', 'occasion', 'words', 'size', 'date_needed', 'delivery', 'ideas'];
const MAX_IMAGE_BYTES = 1_500_000;
const SESSION_DAYS = 365; // the studio app stays signed in for a year on Sadie's phone

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      const res = await route(req, env);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status, cors);
      console.error(e);
      return json({ error: 'Something went wrong. Please try again.' }, 500, cors);
    }
  },
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function route(req, env) {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/\/+$/, '').split('/').filter(Boolean); // ['api', ...]
  if (parts[0] !== 'api') throw new HttpError(404, 'Not found');
  const [, a, b, c] = parts;
  const m = req.method;

  if (a === 'health') return json({ ok: true });
  if (a === 'orders' && !b && m === 'POST') return createPublicOrder(req, env);
  if (a === 'track' && b) {
    const order = await orderByCode(env, b);
    if (!c && m === 'GET') return json(await publicView(env, order));
    if (c === 'messages' && m === 'POST') return customerMessage(req, env, order);
    if (c === 'approve' && m === 'POST') return approve(req, env, order);
    if (c === 'changes' && m === 'POST') return requestChanges(req, env, order);
  }
  if (a === 'images' && b && m === 'GET') return image(env, b);

  if (a === 'studio') {
    if (b === 'login' && m === 'POST') return login(req, env);
    await requireStudio(req, env);
    if (b === 'orders' && !c && m === 'GET') return listOrders(env, url);
    if (b === 'orders' && !c && m === 'POST') return createStudioOrder(req, env);
    if (b === 'orders' && c) {
      const id = c;
      const sub = parts[4];
      if (!sub && m === 'GET') return studioOrder(env, id);
      if (!sub && m === 'PATCH') return updateOrder(req, env, id);
      if (!sub && m === 'DELETE') return deleteOrder(env, id);
      if (sub === 'messages' && m === 'POST') return studioMessage(req, env, id);
    }
  }
  throw new HttpError(404, 'Not found');
}

// ---------- helpers ----------

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
}

function corsHeaders(req, env) {
  const origin = req.headers.get('origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const h = { 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'access-control-allow-headers': 'content-type,authorization', 'access-control-max-age': '86400', vary: 'origin' };
  if (origin && allowed.includes(origin)) h['access-control-allow-origin'] = origin;
  return h;
}

const now = () => new Date().toISOString();

// Unambiguous letters and digits, so a code read aloud or typed from a DM still works.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export function randomId(len = 16) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}

async function body(req) {
  try { return await req.json(); } catch { throw new HttpError(400, 'Invalid request.'); }
}

function clean(value, field) {
  if (value === undefined || value === null) return '';
  const s = String(value).replace(/\r\n/g, '\n').trim();
  const max = LIMITS[field] ?? 500;
  if (s.length > max) throw new HttpError(400, `${label(field)} is too long (max ${max} characters).`);
  return s;
}

function label(f) {
  return { name: 'Name', contact: 'Contact', occasion: 'Occasion', words: 'Words on the banner', date_needed: 'Date needed', ideas: 'Colors and ideas', body: 'Message' }[f] || f;
}

function orderInput(data, { requireName = true } = {}) {
  const o = {};
  for (const f of ORDER_FIELDS) o[f] = clean(data[f], f);
  if (requireName && !o.name) throw new HttpError(400, 'Please add your name.');
  if (o.date_needed && !/^\d{4}-\d{2}-\d{2}$/.test(o.date_needed)) throw new HttpError(400, 'Date needed should look like 2027-01-31.');
  return o;
}

async function insertOrder(env, o, firstMessage) {
  const id = randomId(12), code = randomId(16), t = now();
  await env.DB.prepare(
    `INSERT INTO orders (id, code, name, contact, occasion, words, size, date_needed, delivery, ideas, stage, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`
  ).bind(id, code, o.name, o.contact, o.occasion, o.words, o.size, o.date_needed, o.delivery, o.ideas, t, t).run();
  await addMessage(env, id, 'system', firstMessage);
  return { id, code };
}

async function addMessage(env, orderId, sender, text, imageId = null, isMockup = 0) {
  const id = randomId(12), t = now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO messages (id, order_id, sender, body, image_id, is_mockup, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, orderId, sender, text, imageId, isMockup, t),
    env.DB.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').bind(t, orderId),
  ]);
  return id;
}

async function setStage(env, orderId, stage, note) {
  if (!STAGES.includes(stage)) throw new HttpError(400, 'Unknown stage.');
  await env.DB.prepare('UPDATE orders SET stage = ?, updated_at = ? WHERE id = ?').bind(stage, now(), orderId).run();
  if (note) await addMessage(env, orderId, 'system', note);
}

async function orderByCode(env, code) {
  if (!/^[a-z0-9]{8,32}$/.test(code)) throw new HttpError(404, 'We could not find that order. Check the link and try again.');
  const o = await env.DB.prepare('SELECT * FROM orders WHERE code = ?').bind(code).first();
  if (!o) throw new HttpError(404, 'We could not find that order. Check the link and try again.');
  return o;
}

async function orderById(env, id) {
  const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
  if (!o) throw new HttpError(404, 'Order not found.');
  return o;
}

async function messagesFor(env, orderId) {
  const r = await env.DB.prepare('SELECT id, sender, body, image_id, is_mockup, created_at FROM messages WHERE order_id = ? ORDER BY created_at, rowid').bind(orderId).all();
  return r.results.map(x => ({ ...x, is_mockup: !!x.is_mockup }));
}

function latestMockup(messages) {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].is_mockup) return messages[i];
  return null;
}

// Decode a data URL made by the browser's canvas into bytes.
function decodeImage(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw new HttpError(400, 'That picture could not be read. Try a JPEG or PNG.');
  const bin = atob(m[2]);
  if (bin.length > MAX_IMAGE_BYTES) throw new HttpError(400, 'That picture is too large.');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { type: m[1], bytes };
}

async function saveImage(env, orderId, dataUrl) {
  const { type, bytes } = decodeImage(dataUrl);
  const id = randomId(20);
  await env.DB.prepare('INSERT INTO images (id, order_id, type, data, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, orderId, type, bytes, now()).run();
  return id;
}

// ---------- public ----------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_REFERENCE_PHOTOS = 3;

async function createPublicOrder(req, env) {
  const data = await body(req);
  if (data.website) return json({ code: randomId(16) }, 201); // honeypot: bots fill hidden fields
  const o = orderInput(data);
  if (!EMAIL_RE.test(o.contact)) throw new HttpError(400, 'Please add your email address so Sadie can reach you.');
  const photos = Array.isArray(data.photos) ? data.photos : [];
  if (photos.length > MAX_REFERENCE_PHOTOS) throw new HttpError(400, `Please attach up to ${MAX_REFERENCE_PHOTOS} photos.`);
  const decoded = photos.map(decodeImage); // check every photo before saving anything
  const { id, code } = await insertOrder(env, o, 'Order request received.');
  for (let i = 0; i < decoded.length; i++) {
    const imageId = await saveImage(env, id, photos[i]);
    await addMessage(env, id, 'customer', i === 0 ? 'Reference photos' : '', imageId);
  }
  const emailed = await sendOrderReceived(env, o, code);
  return json({ code, emailed }, 201);
}

// ---------- email ----------

function trackLink(env, code) {
  return `${(env.SITE_URL || 'https://signedbysadie.com').replace(/\/$/, '')}/track/?c=${code}`;
}

// Sends through Cloudflare's EMAIL binding when it is set up, otherwise through Resend.
// Without either, it does nothing, so orders still work before email is configured.
export async function sendEmail(env, msg) {
  const from = env.EMAIL_FROM || 'Signed by Sadie <orders@signedbysadie.com>';
  const replyTo = env.EMAIL_REPLY_TO || undefined;
  try {
    if (env.EMAIL && typeof env.EMAIL.send === 'function') {
      await env.EMAIL.send({ from, to: msg.to, subject: msg.subject, html: msg.html, text: msg.text, ...(replyTo ? { replyTo } : {}) });
      return true;
    }
    if (env.RESEND_API_KEY) {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text, ...(replyTo ? { reply_to: replyTo } : {}) }),
      });
      if (!r.ok) console.error('Resend error', r.status, await r.text());
      return r.ok;
    }
  } catch (e) {
    console.error('Email failed', e);
  }
  return false;
}

const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function orderReceivedEmail(env, o, code) {
  const link = trackLink(env, code);
  const first = o.name.split(' ')[0];
  const rows = [['Occasion', o.occasion], ['Words', o.words], ['Size', o.size], ['Date needed', o.date_needed ? new Date(o.date_needed + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }) : ''], ['Delivery', o.delivery]].filter(r => r[1]);
  const text = `Hi ${first},\n\nThank you for your banner request! Sadie has it and will message you on your order page to plan your mock-up.\n\nYour order page: ${link}\n\nKeep this link. It shows your banner's progress, your mock-up and your messages with Sadie.\n\n${rows.map(r => r[0] + ': ' + r[1]).join('\n')}\n\nSigned by Sadie\nHand-painted banners, Cedar City, Utah`;
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f1f3f0;font-family:Helvetica,Arial,sans-serif;color:#3f2d26">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:16px;overflow:hidden">
<tr><td style="background:#a9794f;padding:30px 26px;text-align:center;color:#fffaf3;font-family:'Brush Script MT',cursive;font-size:34px">Signed by Sadie</td></tr>
<tr><td style="padding:28px 26px 8px;font-size:16px;line-height:1.55">
<p style="margin:0 0 14px">Hi ${h(first)},</p>
<p style="margin:0 0 14px">Thank you for your banner request! Sadie has it and will message you on your order page to plan your mock-up.</p>
<p style="margin:22px 0;text-align:center"><a href="${h(link)}" style="background:#9d4a55;color:#fffaf3;text-decoration:none;font-weight:bold;padding:13px 26px;border-radius:40px;display:inline-block">See your order</a></p>
<p style="margin:0 0 18px;color:#6e5a50;font-size:14px">Keep this email. Your order page shows your banner's progress, your mock-up and your messages with Sadie.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin:0 0 20px">${rows.map(r => `<tr><td style="color:#6e5a50;padding:3px 16px 3px 0">${h(r[0])}</td><td style="font-weight:bold">${h(r[1])}</td></tr>`).join('')}</table>
</td></tr>
<tr><td style="padding:16px 26px 24px;color:#6e5a50;font-size:13px;border-top:1px solid #ddd6cf">Hand-painted banners, Cedar City, Utah</td></tr>
</table></td></tr></table></body></html>`;
  return { to: o.contact, subject: 'We got your banner request!', html, text };
}

async function sendOrderReceived(env, o, code) {
  if (!EMAIL_RE.test(o.contact)) return false;
  return sendEmail(env, orderReceivedEmail(env, o, code));
}

async function publicView(env, o, markSeen = true) {
  const messages = await messagesFor(env, o.id);
  if (markSeen) await env.DB.prepare('UPDATE orders SET customer_seen_at = ? WHERE id = ?').bind(now(), o.id).run();
  const mock = latestMockup(messages);
  return {
    order: {
      name: o.name, occasion: o.occasion, words: o.words, size: o.size, date_needed: o.date_needed,
      delivery: o.delivery, ideas: o.ideas, price: o.price, stage: o.stage, approved_at: o.approved_at,
      created_at: o.created_at, updated_at: o.updated_at,
    },
    stages: STAGES.map(s => ({ id: s, label: STAGE_LABELS[s] })),
    mockup_id: mock ? mock.id : null,
    can_approve: o.stage === 'approval' && !!mock,
    messages,
  };
}

async function customerMessage(req, env, o) {
  const d = await body(req);
  const text = clean(d.body, 'body');
  let imageId = null;
  if (d.image) imageId = await saveImage(env, o.id, d.image);
  if (!text && !imageId) throw new HttpError(400, 'Write a message first.');
  await addMessage(env, o.id, 'customer', text, imageId);
  return json(await publicView(env, await orderById(env, o.id)), 201);
}

async function approve(req, env, o) {
  if (o.stage !== 'approval') throw new HttpError(409, 'There is no mock-up waiting for approval right now.');
  await env.DB.prepare('UPDATE orders SET approved_at = ? WHERE id = ?').bind(now(), o.id).run();
  await setStage(env, o.id, 'started', `${o.name} approved the mock-up. Painting can start.`);
  return json(await publicView(env, await orderById(env, o.id)));
}

async function requestChanges(req, env, o) {
  if (o.stage !== 'approval') throw new HttpError(409, 'There is no mock-up waiting for approval right now.');
  const text = clean((await body(req)).body, 'body');
  if (!text) throw new HttpError(400, 'Tell Sadie what you would like changed.');
  await addMessage(env, o.id, 'customer', text);
  await setStage(env, o.id, 'mockup', `${o.name} asked for changes to the mock-up.`);
  return json(await publicView(env, await orderById(env, o.id)));
}

async function image(env, id) {
  if (!/^[a-z0-9]{10,32}$/.test(id)) throw new HttpError(404, 'Not found');
  const r = await env.DB.prepare('SELECT type, data FROM images WHERE id = ?').bind(id).first();
  if (!r) throw new HttpError(404, 'Not found');
  return new Response(new Uint8Array(r.data), { headers: { 'content-type': r.type, 'cache-control': 'private, max-age=31536000, immutable' } });
}

// ---------- studio auth ----------

const enc = new TextEncoder();
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function login(req, env) {
  if (!env.STUDIO_PASSWORD || !env.SESSION_SECRET) throw new HttpError(500, 'The studio password is not set up yet.');
  const { password } = await body(req);
  // Compare HMACs so the check takes the same time whatever was typed.
  const ok = safeEqual(await hmac(env.SESSION_SECRET, String(password || '')), await hmac(env.SESSION_SECRET, env.STUDIO_PASSWORD));
  if (!ok) {
    await new Promise(r => setTimeout(r, 800));
    throw new HttpError(401, 'That password did not work.');
  }
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const token = `${exp}.${await hmac(env.SESSION_SECRET, 'studio.' + exp)}`;
  return json({ token, expires: exp });
}

async function requireStudio(req, env) {
  const h = req.headers.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const [exp, sig] = token.split('.');
  if (!exp || !sig || !env.SESSION_SECRET || Number(exp) < Date.now()) throw new HttpError(401, 'Please sign in again.');
  if (!safeEqual(sig, await hmac(env.SESSION_SECRET, 'studio.' + exp))) throw new HttpError(401, 'Please sign in again.');
}

// ---------- studio ----------

async function listOrders(env, url) {
  const archived = url.searchParams.get('archived') === '1' ? 1 : 0;
  const r = await env.DB.prepare(
    `SELECT o.id, o.code, o.name, o.contact, o.occasion, o.words, o.size, o.date_needed, o.delivery, o.price, o.stage,
            o.archived, o.created_at, o.updated_at,
            (SELECT COUNT(*) FROM messages m WHERE m.order_id = o.id AND m.sender = 'customer'
               AND (o.studio_seen_at IS NULL OR m.created_at > o.studio_seen_at)) AS unread,
            (SELECT body FROM messages m WHERE m.order_id = o.id AND m.sender != 'system' ORDER BY m.created_at DESC LIMIT 1) AS last_message
       FROM orders o WHERE o.archived = ?
      ORDER BY CASE WHEN o.date_needed = '' THEN 1 ELSE 0 END, o.date_needed, o.created_at`
  ).bind(archived).all();
  return json({ orders: r.results, stages: STAGES.map(s => ({ id: s, label: STAGE_LABELS[s] })) });
}

async function createStudioOrder(req, env) {
  const d = await body(req);
  const o = orderInput(d);
  const { id, code } = await insertOrder(env, o, 'Order added by Sadie.');
  const emailed = d.send_email ? await sendOrderReceived(env, o, code) : false;
  return json({ id, code, emailed }, 201);
}

async function studioOrder(env, id) {
  const o = await orderById(env, id);
  await env.DB.prepare('UPDATE orders SET studio_seen_at = ? WHERE id = ?').bind(now(), id).run();
  return json({ order: o, messages: await messagesFor(env, id), stages: STAGES.map(s => ({ id: s, label: STAGE_LABELS[s] })) });
}

async function updateOrder(req, env, id) {
  const o = await orderById(env, id);
  const d = await body(req);
  const sets = [], vals = [];
  for (const f of [...ORDER_FIELDS, 'price', 'notes']) {
    if (f in d) { sets.push(`${f} = ?`); vals.push(clean(d[f], f)); }
  }
  if ('archived' in d) { sets.push('archived = ?'); vals.push(d.archived ? 1 : 0); }
  if (sets.length) {
    sets.push('updated_at = ?'); vals.push(now());
    await env.DB.prepare(`UPDATE orders SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
  }
  if (d.stage && d.stage !== o.stage) await setStage(env, id, d.stage, `Moved to ${STAGE_LABELS[d.stage] || d.stage}.`);
  return studioOrder(env, id);
}

async function deleteOrder(env, id) {
  await orderById(env, id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM images WHERE order_id = ?').bind(id),
    env.DB.prepare('DELETE FROM messages WHERE order_id = ?').bind(id),
    env.DB.prepare('DELETE FROM orders WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

async function studioMessage(req, env, id) {
  await orderById(env, id);
  const d = await body(req);
  const text = clean(d.body, 'body');
  let imageId = null;
  if (d.image) imageId = await saveImage(env, id, d.image);
  if (!text && !imageId) throw new HttpError(400, 'Write a message or add a picture first.');
  const asMockup = !!d.mockup;
  if (asMockup && !imageId) throw new HttpError(400, 'Add a picture of the mock-up first.');
  await addMessage(env, id, 'sadie', text, imageId, asMockup ? 1 : 0);
  if (asMockup) await setStage(env, id, 'approval', 'Mock-up sent for approval.');
  await env.DB.prepare('UPDATE orders SET studio_seen_at = ? WHERE id = ?').bind(now(), id).run();
  return studioOrder(env, id);
}
