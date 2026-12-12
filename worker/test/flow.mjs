// End-to-end check of the order flow against a running API.
// Usage: node test/flow.mjs http://127.0.0.1:8787 test-password
import assert from 'node:assert/strict';
const [API = 'http://127.0.0.1:8787', PASSWORD = 'test-password'] = process.argv.slice(2);
const call = async (method, path, body, token) => {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.arrayBuffer() };
};
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let r = await call('POST', '/api/orders', { name: '' , contact: 'x'});
assert.equal(r.status, 400, 'name required');
assert.equal((await call('POST', '/api/orders', { name: 'Kate', contact: '@kate' })).status, 400, 'email required');
r = await call('POST', '/api/orders', { name: 'Kate', contact: 'kate@example.com', photos: [PNG, PNG], occasion: 'Birthday', words: 'Happy 16th Kate!', size: '3 x 6 ft', date_needed: '2027-01-20', delivery: 'Pickup in Cedar City', ideas: 'Pink and gold' });
assert.equal(r.status, 201); const code = r.data.code; assert.match(code, /^[a-z0-9]{16}$/);

r = await call('GET', '/api/track/' + code); assert.equal(r.status, 200);
assert.equal(r.data.order.stage, 'new'); assert.equal(r.data.can_approve, false);
assert.equal(r.data.messages.filter(m => m.image_id && m.sender === 'customer').length, 2, 'reference photos saved'); assert.equal(r.data.order.notes, undefined, 'private notes hidden');
assert.equal((await call('GET', '/api/track/doesnotexist1')).status, 404);
assert.equal((await call('POST', '/api/track/' + code + '/approve')).status, 409, 'nothing to approve yet');

r = await call('POST', '/api/track/' + code + '/messages', { body: 'Can it have a cake?' }); assert.equal(r.status, 201);

assert.equal((await call('GET', '/api/studio/orders')).status, 401);
assert.equal((await call('POST', '/api/studio/login', { password: 'wrong' })).status, 401);
r = await call('POST', '/api/studio/login', { password: PASSWORD }); assert.equal(r.status, 200); const T = r.data.token;
assert.equal((await call('GET', '/api/studio/orders', null, T.replace(/.$/, c => c === 'a' ? 'b' : 'a'))).status, 401, 'tampered token');

r = await call('GET', '/api/studio/orders', null, T);
const row = r.data.orders.find(o => o.code === code); assert.ok(row); assert.equal(row.unread, 3);
const id = row.id;
r = await call('GET', '/api/studio/orders/' + id, null, T); assert.equal(r.data.messages.length, 4);
r = await call('GET', '/api/studio/orders', null, T); assert.equal(r.data.orders.find(o => o.id === id).unread, 0, 'read after opening');

r = await call('PATCH', '/api/studio/orders/' + id, { stage: 'mockup', price: '$60', notes: 'Use the gold paint' }, T);
assert.equal(r.data.order.stage, 'mockup');
assert.equal((await call('POST', '/api/studio/orders/' + id + '/messages', { body: 'no pic', mockup: true }, T)).status, 400);
r = await call('POST', '/api/studio/orders/' + id + '/messages', { body: 'Here is your mock-up!', image: PNG, mockup: true }, T);
assert.equal(r.data.order.stage, 'approval');
const imgId = r.data.messages.find(m => m.is_mockup).image_id;
r = await call('GET', '/api/images/' + imgId); assert.equal(r.status, 200); assert.ok(r.data.byteLength > 50);

r = await call('GET', '/api/track/' + code); assert.equal(r.data.can_approve, true); assert.equal(r.data.order.price, '$60');
r = await call('POST', '/api/track/' + code + '/changes', { body: 'Make the 16 bigger please' });
assert.equal(r.data.order.stage, 'mockup');
await call('POST', '/api/studio/orders/' + id + '/messages', { body: 'Bigger 16!', image: PNG, mockup: true }, T);
r = await call('POST', '/api/track/' + code + '/approve');
assert.equal(r.data.order.stage, 'started'); assert.ok(r.data.order.approved_at);
r = await call('PATCH', '/api/studio/orders/' + id, { stage: 'complete' }, T); assert.equal(r.data.order.stage, 'complete');
assert.equal((await call('PATCH', '/api/studio/orders/' + id, { stage: 'bogus' }, T)).status, 400);

r = await call('POST', '/api/studio/orders', { name: 'Walk-in DM', contact: '@dm' }, T); assert.equal(r.status, 201);
assert.equal((await call('DELETE', '/api/studio/orders/' + r.data.id, null, T)).status, 200);
r = await call('PATCH', '/api/studio/orders/' + id, { archived: true }, T);
r = await call('GET', '/api/studio/orders?archived=1', null, T); assert.ok(r.data.orders.some(o => o.id === id));

r = await call('POST', '/api/orders', { name: 'Bot', contact: 'x', website: 'spam.example' }); assert.equal(r.status, 201);
r = await call('GET', '/api/studio/orders', null, T); assert.ok(!r.data.orders.some(o => o.name === 'Bot'), 'honeypot');
assert.equal((await call('POST', '/api/orders', { name: 'Many', contact: 'a@b.co', photos: [PNG, PNG, PNG, PNG] })).status, 400, 'max 3 photos');
console.log('All flow checks passed');
