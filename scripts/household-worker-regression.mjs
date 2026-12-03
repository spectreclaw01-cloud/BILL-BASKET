import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('..', import.meta.url));
const wrangler = createRequire(realpathSync(resolve(app, 'node_modules/wrangler/package.json')));
const { Miniflare } = wrangler('miniflare');
const miniflare = createRequire(wrangler.resolve('miniflare'));
const { MockAgent } = miniflare('undici');
const google = new MockAgent();
google.disableNetConnect();
const origin = 'https://bill-basket.test';
const owner = 'owner@test.example';
const firstMemberEmail = 'first-member@test.example';
const secondMemberEmail = 'second-member@test.example';
const unrelated = 'unrelated@test.example';

const serverDir = resolve(app, 'dist/server');
const modules = ['index.js', ...(await readdir(serverDir, { recursive: true }))
  .filter((name) => name !== 'index.js' && name.endsWith('.js'))].map((name) => ({
    type: 'ESModule', path: resolve(serverDir, name),
  }));
const mf = new Miniflare({
  modules,
  modulesRoot: serverDir,
  compatibilityDate: '2026-05-15',
  compatibilityFlags: ['nodejs_compat'],
  bindings: {
    BILL_BASKET_APP_URL: origin,
    BILL_BASKET_OWNER_EMAIL: owner,
    GOOGLE_SIGNIN_CLIENT_ID: 'test-client-id',
    GOOGLE_SIGNIN_CLIENT_SECRET: 'test-client-secret',
    GOOGLE_OAUTH_CLIENT_ID: 'test-mail-client',
    GOOGLE_OAUTH_CLIENT_SECRET: 'test-mail-client-secret',
    GMAIL_TOKEN_ENCRYPTION_KEY: 'synthetic-mail-encryption-key-example',
    OAUTH_STATE_SECRET: 'synthetic-mail-oauth-signing-key-example',
  },
  assets: { directory: resolve(app, 'dist/client'), routerConfig: { has_user_worker: true } },
  d1Databases: { DB: 'bill-basket-qa' },
  r2Buckets: { BUCKET: 'bill-basket-qa-media' },
  fetchMock: google,
  host: '127.0.0.1',
});
const actor = (label) => ({ label, jar: new Map() });
const request = async (who, path, init = {}) => {
  const headers = new Headers(init.headers);
  if (who?.jar.size) headers.set('Cookie', [...who.jar].map(([k,v]) => k + '=' + v).join('; '));
  if (init.method && init.method !== 'GET') headers.set('Origin', origin);
  const response = await mf.dispatchFetch(new URL(path, origin), { ...init, headers, redirect: 'manual' });
  for (const entry of response.headers.getSetCookie()) {
    const [cookie] = entry.split(';');
    const [k,v] = cookie.split('=', 2);
    if (v) who?.jar.set(k, v);
    else who?.jar.delete(k);
  }
  return response;
};
const googleLogin = async (who, email, sub) => {
  const start = await request(who, '/api/auth/google/start');
  assert.equal(start.status, 302);
  assert.match(start.headers.get('set-cookie'), /Secure; HttpOnly; SameSite=Lax/);
  const auth = new URL(start.headers.get('location'));
  assert.equal(auth.origin, 'https://accounts.google.com');
  assert.equal(auth.searchParams.get('scope'), 'openid email');
  const state = auth.searchParams.get('state');
  google.get('https://oauth2.googleapis.com').intercept({ path: '/token', method: 'POST' })
    .reply(200, { access_token: 'test-' + sub });
  google.get('https://openidconnect.googleapis.com').intercept({
    path: '/v1/userinfo', method: 'GET', headers: { authorization: 'Bearer test-' + sub },
  }).reply(200, { sub, email, email_verified: true, hd: 'test.example' });
  const callback = await request(who, '/api/auth/google/callback?code=testing&state=' + state);
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get('location'), '/', await callback.text());
  assert.ok(who.jar.has('__Host-bill-basket-session'));
};
const json = (who, path, method, value) => request(who, path, {
  method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(value),
});
const redeem = (who, code) => request(who, '/api/invites/redeem', {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ code }).toString(),
});
const getState = async (who) => {
  const r = await request(who, '/api/sync');
  assert.equal(r.status, 200, who.label);
  return r.json();
};

try {
  const db = await mf.getD1Database('DB');
  for (const name of (await readdir(resolve(app, 'drizzle'))).filter(s => s.endsWith('.sql')).sort()) {
    const sql = await readFile(resolve(app, 'drizzle', name), 'utf8');
    await db.batch(sql.split('--> statement-breakpoint').map(statement => db.prepare(statement.trim())));
  }
  const host = actor('owner'), a = actor('first member'), b = actor('second member'), outside = actor('unmatched test account');
  const landing = await request(null, '/');
  assert.equal(landing.status, 200);
  assert.match(landing.headers.get('cache-control'), /no-store/);
  assert.equal(landing.headers.get('referrer-policy'), 'same-origin', 'Native join forms must send the same-origin Origin header');
  assert.match(await landing.text(), /Sign in with Google/);
  assert.equal((await request(null, '/index.html')).status, 404);
  for (const route of ['/api/sync', '/api/media/image-qa-test-2026', '/api/gmail/status']) {
    assert.equal((await request(null, route)).status, 401, route);
  }

  await googleLogin(host, owner, '100');
  await googleLogin(a, firstMemberEmail, '200');
  await googleLogin(b, secondMemberEmail, '300');
  await googleLogin(outside, unrelated, '400');
  assert.match(await (await request(a, '/')).text(), /Set up your household/);
  assert.equal((await request(a, '/api/sync')).status, 401);

  const newOwner = actor('new household owner');
  const newMember = actor('new household member');
  await googleLogin(newOwner, 'new-owner@test.example', '500');
  await googleLogin(newMember, 'new-member@test.example', '600');
  const setupMarkup = await (await request(newOwner, '/')).text();
  assert.match(setupMarkup, /Create household/);
  assert.match(setupMarkup, /Join an existing household/);
  assert.equal((await request(null, '/api/households', { method: 'POST' })).status, 401);
  const creations = await Promise.all([
    request(newOwner, '/api/households', { method: 'POST' }),
    request(newOwner, '/api/households', { method: 'POST' }),
  ]);
  assert.deepEqual(creations.map((response) => response.status), [303, 303]);
  const newHouseholds = await db.prepare("SELECT household_id FROM google_household_owner WHERE account_id = 'google:500'").all();
  assert.equal(newHouseholds.results.length, 1);
  assert.notEqual(newHouseholds.results[0].household_id, 'primary');
  assert.match(await (await request(newOwner, '/')).text(), /data-household-app="owner"/);
  const newWorkspace = await getState(newOwner);
  assert.deepEqual(newWorkspace.state.receipts, []);
  const newInvite = await json(newOwner, '/api/invites', 'POST', { memberId: 'person-a', email: 'new-member@test.example' });
  assert.equal(newInvite.status, 201);
  assert.equal((await redeem(newMember, (await newInvite.json()).code)).status, 303);
  assert.equal((await getState(newMember)).user.memberId, 'person-a');

  const first = await getState(host);
  first.state.members[1].name = 'Member One';
  first.state.members[2].name = 'Member Two';
  first.state.receipts.push({
    id: 'receipt-qa-001', merchant: 'QA Market', date: '2026-11-30', status: 'complete', subtotal: 12, total: 12,
    items: [{id: 'item-qa-001',name:'QA test item',price:12,quantity:1,assignedTo:'house',confirmed:true}],
    paymentStatus: {'person-a':'pending','person-b':'pending'},
  });
  assert.equal((await json(host, '/api/sync', 'PUT', {baseRevision:first.revision,state:first.state})).status, 200);
  assert.equal((await json(a, '/api/invites', 'POST', {memberId:'person-a',email:firstMemberEmail})).status, 403);
  assert.equal((await json(host, '/api/invites', 'POST', {memberId:'house',email:firstMemberEmail})).status, 409);

  const issue = async (memberId,email) => {
    const r = await json(host, '/api/invites', 'POST', {memberId,email});
    assert.equal(r.status, 201, await r.clone().text());
    return (await r.json()).code;
  };
  const codeA = await issue('person-a',firstMemberEmail);
  const codeB = await issue('person-b',secondMemberEmail);
  const emailInvite = (memberId, email, existingCode) => json(host, '/api/invites', 'POST', {
    memberId, email, existingCode, delivery: 'email',
  });
  const disconnected = await emailInvite('person-a', firstMemberEmail, codeA);
  assert.equal(disconnected.status, 409);
  assert.equal((await disconnected.json()).needsGmail, true);
  assert.equal((await emailInvite('person-a', 'other,@test.example', codeA)).status, 400);
  const connect = await request(host, '/api/gmail/connect');
  assert.equal(connect.status, 302);
  const gmailState = new URL(connect.headers.get('location')).searchParams.get('state');
  assert.ok(gmailState);
  google.get('https://oauth2.googleapis.com').intercept({ path: '/token', method: 'POST' })
    .reply(200, { access_token: 'test-mail-profile', refresh_token: 'test-gmail-refresh', scope: 'https://www.googleapis.com/auth/gmail.send' });
  google.get('https://openidconnect.googleapis.com').intercept({
    path: '/v1/userinfo', method: 'GET', headers: { authorization: 'Bearer test-mail-profile' },
  }).reply(200, { email: 'sender@test.example', email_verified: true });
  const connected = await request(host, '/api/gmail/callback?code=mock-gmail-code&state=' + gmailState);
  assert.match(connected.headers.get('location'), /gmail=connected/);
  let deliveredBody;
  google.get('https://oauth2.googleapis.com').intercept({ path: '/token', method: 'POST' })
    .reply(200, { access_token: 'test-mail-delivery' }).times(2);
  google.get('https://gmail.googleapis.com').intercept({
    path: '/gmail/v1/users/me/messages/send', method: 'POST',
    headers: { authorization: 'Bearer test-mail-delivery' },
  }).reply(200, (options) => {
    deliveredBody = new Response(options.body).json()
      .then(({ raw }) => Buffer.from(raw, 'base64url').toString('utf8'));
    return { id: 'mock-invitation-message' };
  });
  const emailed = await emailInvite('person-a', firstMemberEmail, codeA);
  assert.equal(emailed.status, 201);
  assert.deepEqual(await emailed.json(), { code: codeA, emailSent: true });
  const deliveredEmail = await deliveredBody;
  assert.match(deliveredEmail, /^To: first-member@test\.example$/m);
  const deliveredLink = new URL(deliveredEmail.split('\r\n').find((line) => line.startsWith(origin)));
  assert.equal(deliveredLink.search, '', 'Keep the invite out of server request logs');
  assert.equal(deliveredLink.hash, '#invite=' + codeA);
  google.get('https://gmail.googleapis.com').intercept({
    path: '/gmail/v1/users/me/messages/send', method: 'POST',
  }).reply(503, { error: { message: 'Test mail provider failure' } });
  const fallback = await emailInvite('person-b', secondMemberEmail, codeB);
  assert.equal(fallback.status, 201);
  const fallbackPayload = await fallback.json();
  assert.equal(fallbackPayload.code, codeB);
  assert.equal(fallbackPayload.emailSent, false);
  assert.match(fallbackPayload.error, /copy and share the code/);

  const beforeInvites = (await getState(host)).revision;
  assert.match((await redeem(outside, codeA)).headers.get('location'), /invite=invalid/);
  assert.equal((await request(outside, '/api/sync')).status, 401);
  assert.equal((await request(outside, '/api/media/image-qa-test-2026')).status, 401);
  assert.equal(new URL((await redeem(a, codeA.match(/.{8}/g).join('-'))).headers.get('location'), origin).pathname, '/');
  assert.equal(new URL((await redeem(b, codeB)).headers.get('location'), origin).pathname, '/');
  assert.match((await redeem(outside, codeA)).headers.get('location'), /invite=invalid/);
  const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO3S/W8AAAAASUVORK5CYII=', 'base64');
  const photoPath = '/api/media/image-qa-test-2026';
  const photoUpload = await request(host, photoPath, {
    method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: photo,
  });
  assert.equal(photoUpload.status, 204);
  for (const member of [a, b]) {
    const media = await request(member, photoPath);
    assert.equal(media.status, 200);
    assert.match(media.headers.get('cache-control'), /private, no-store/);
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), photo);
  }
  assert.equal((await request(outside, photoPath)).status, 401);
  assert.equal((await request(newOwner, photoPath)).status, 404);
  assert.equal((await request(newMember, photoPath)).status, 404);
  assert.deepEqual((await getState(newMember)).state.receipts, []);
  assert.ok((await getState(host)).state.receipts.some((receipt) => receipt.merchant === 'QA Market'));

  const aView = await getState(a);
  const bView = await getState(b);
  assert.ok(aView.revision > beforeInvites);
  assert.equal(aView.user.memberId, 'person-a');
  assert.equal(bView.user.memberId, 'person-b');
  assert.deepEqual(aView.state, bView.state);
  assert.deepEqual(aView.state.members.map(({id,email}) => [id,email]), [['house',''], ['person-a',firstMemberEmail], ['person-b',secondMemberEmail]]);
  assert.equal(bView.state.receipts[0].items[0].assignedTo, 'house');

  aView.state.receipts[0].paymentStatus['person-a'] = 'paid';
  assert.equal((await json(a, '/api/sync', 'PUT', {baseRevision:aView.revision,state:aView.state})).status, 200);
  const bUpdated = await getState(b);
  assert.equal(bUpdated.state.receipts[0].paymentStatus['person-a'], 'paid');
  assert.equal(bUpdated.state.receipts[0].merchant, 'QA Market');

  const secondPhone = actor('first member second device');
  await googleLogin(secondPhone, firstMemberEmail, '200');
  assert.equal((await getState(secondPhone)).user.memberId, 'person-a');
  const signout = await request(a, '/api/auth/signout', { method:'POST' });
  assert.equal(signout.status, 303);
  assert.match(await (await request(a, '/')).text(), /Sign in with Google/);
  assert.equal((await request(a, '/api/sync')).status, 401);
  assert.equal((await getState(secondPhone)).user.memberId, 'person-a');

  const memberHtml = await (await request(b, '/')).text();
  assert.match(memberHtml, /data-household-app="member"/);
  assert.match(memberHtml, /Manage people and invites/);
  assert.equal((await request(null, '/api/products/00190646631529/image')).status, 401);
  for (const barcode of ['00098308227717', '00190646631529', '00646670538278']) {
    const retailImage = await request(b, '/api/products/' + barcode + '/image');
    assert.equal(retailImage.status, 302);
    const thumbnail = retailImage.headers.get('location');
    assert.equal(thumbnail, '/assets/products/' + barcode + '.png');
    const image = await request(b, thumbnail);
    assert.equal(image.status, 200);
    assert.match(image.headers.get('content-type'), /^image[/]png/);
    assert.deepEqual([...new Uint8Array(await image.arrayBuffer()).slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  }
  assert.equal((await request(outside, '/api/gmail/status')).status, 401);
  assert.equal((await request(b, '/api/sync', {method:'DELETE'})).status, 403);

  const deleteFixture = await getState(b);
  deleteFixture.state.receipts.push({
    id: 'receipt-qa-delete',
    merchant: 'Duplicate receipt',
    total: 8,
    imageKey: 'image-qa-delete-2026',
    items: [],
  });
  const savedDeleteFixture = await json(b, '/api/sync', 'PUT', {
    baseRevision: deleteFixture.revision,
    state: deleteFixture.state,
  });
  assert.equal(savedDeleteFixture.status, 200);
  const { revision: deleteRevision } = await savedDeleteFixture.json();
  const deletePath = '/api/sync?receiptId=receipt-qa-delete&revision=' + deleteRevision;
  const imageToDelete = '/api/media/image-qa-delete-2026';
  assert.equal((await request(b, imageToDelete, {
    method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: photo,
  })).status, 204);
  assert.equal((await request(null, deletePath, { method: 'DELETE' })).status, 401);
  assert.equal((await request(host, '/api/sync?receiptId=', { method: 'DELETE' })).status, 400);
  assert.equal((await request(newMember, deletePath, { method: 'DELETE' })).status, 200);
  assert.equal((await request(b, imageToDelete)).status, 200);
  const outdatedDelete = await request(b, deletePath.replace(/revision=[0-9]+$/, 'revision=1'), { method: 'DELETE' });
  assert.equal(outdatedDelete.status, 409);
  assert.equal((await outdatedDelete.json()).conflict, true);
  const removed = await request(b, deletePath, { method: 'DELETE' });
  assert.equal(removed.status, 200);
  const removal = await removed.json();
  assert.equal(removal.photoRemoved, true);
  assert.deepEqual(removal.state.receipts.map(({ id }) => id), ['receipt-qa-001']);
  assert.deepEqual((await getState(secondPhone)).state.receipts, removal.state.receipts);
  assert.equal((await request(host, imageToDelete)).status, 404);
  assert.equal((await request(host, photoPath)).status, 200);
  assert.equal((await (await request(b, deletePath, { method: 'DELETE' })).json()).revision, removal.revision);

  console.log('PASS: production Worker, Google sign-in, self-serve household creation, separate households and photos, emailed and manual invites, receipt/basket/payment sync, and sign-out.');
} finally {
  await mf.dispose();
  await google.close();
}
