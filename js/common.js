// Small helpers shared by the tracking page and the studio.
const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(method, path, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  let r;
  try {
    r = await fetch(window.SADIE_API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw Object.assign(new Error('Could not connect. Check your internet and try again.'), { status: 0 });
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: r.status });
  return data;
}

const imageUrl = id => `${window.SADIE_API}/api/images/${id}`;

// Shrink a photo in the browser so uploads are quick on a phone and fit the database.
function resizeImage(file, max = 1600, quality = 0.85) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('Please choose a picture.'));
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => reject(new Error('That picture could not be opened.'));
    img.src = URL.createObjectURL(file);
  });
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso + 'T12:00:00') : new Date(iso);
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
function fmtTime(iso) {
  const d = new Date(iso), today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
function daysUntil(iso) {
  if (!iso) return null;
  const t = new Date(); t.setHours(12, 0, 0, 0);
  return Math.round((new Date(iso + 'T12:00:00') - t) / 864e5);
}
function dueText(iso) {
  const n = daysUntil(iso);
  if (n === null) return 'No date yet';
  if (n < 0) return `${-n} day${n === -1 ? '' : 's'} late`;
  if (n === 0) return 'Due today';
  if (n === 1) return 'Due tomorrow';
  return `Due in ${n} days`;
}

function renderMessages(list, viewer) {
  return list.map(m => {
    if (m.sender === 'system') return `<li class="sys"><span>${esc(m.body)}</span><time>${fmtTime(m.created_at)}</time></li>`;
    const mine = m.sender === viewer;
    const who = m.sender === 'sadie' ? 'Sadie' : 'Customer';
    const img = m.image_id ? `<a href="${imageUrl(m.image_id)}" target="_blank" rel="noopener"><img src="${imageUrl(m.image_id)}" alt="${m.is_mockup ? 'Mock-up' : 'Picture'} from ${who}" loading="lazy"></a>` : '';
    const tag = m.is_mockup ? '<b class="tag">Mock-up</b>' : '';
    return `<li class="msg ${mine ? 'mine' : 'theirs'}">${tag}${img}${m.body ? `<p>${esc(m.body)}</p>` : ''}<time>${mine ? '' : who + ' · '}${fmtTime(m.created_at)}</time></li>`;
  }).join('');
}

function toast(text) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.textContent = text; t.classList.add('show');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove('show'), 2600);
}
