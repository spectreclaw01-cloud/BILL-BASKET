import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'acorn';

const root = process.cwd();
const appPath = path.join(root, 'public/app.js');
const source = fs.readFileSync(appPath, 'utf8');
const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'script' });

function propertyName(node) {
  if (!node.computed && node.property.type === 'Identifier') return node.property.name;
  if (node.computed && node.property.type === 'Literal') return String(node.property.value);
  return '';
}

function isSanitizerCall(node) {
  return node?.type === 'CallExpression'
    && node.callee?.type === 'MemberExpression'
    && !node.callee.computed
    && node.callee.object?.type === 'Identifier'
    && node.callee.object.name === 'DOMPurify'
    && node.callee.property?.name === 'sanitize';
}

const unsafeSinks = [];
function walk(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'AssignmentExpression'
    && node.operator === '='
    && node.left?.type === 'MemberExpression'
    && propertyName(node.left) === 'innerHTML'
    && !isSanitizerCall(node.right)) {
    unsafeSinks.push(node.start);
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'start' || key === 'end') continue;
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') walk(value);
  }
}
walk(ast);
assert.deepEqual(unsafeSinks, [], `Unsanitized innerHTML assignment(s): ${unsafeSinks.join(', ')}`);

assert.match(source, /function safeCssColor\(/, 'CSS color validator is missing');
assert.match(source, /function normalizeEntityId\(/, 'Entity ID normalizer is missing');
assert.match(source, /function normalizeBasketId\(/, 'Basket ID normalizer is missing');
assert.ok(
  !/style="[^"\n]*\$\{(?:basket|member|personal|entry\.member)\.(?:color|soft)\}/.test(source),
  'Unvalidated member color reached a style attribute',
);

const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
assert.equal(packageJson.dependencies?.dompurify, '3.5.0', 'DOMPurify must remain pinned');
assert.equal(packageJson.devDependencies?.acorn, '8.19.0', 'Acorn must remain pinned for the security smoke test');

const vendor = fs.readFileSync(path.join(root, 'public/assets/vendor/dompurify-3.5.0.min.js'), 'utf8');
assert.match(vendor, /DOMPurify 3\.5\.0/, 'Vendored DOMPurify version mismatch');

const shells = [
  fs.readFileSync(path.join(root, 'app/shell-source.html'), 'utf8'),
  fs.readFileSync(path.join(root, 'app/layout.tsx'), 'utf8'),
];
assert.ok(!fs.existsSync(path.join(root, 'public/index.html')), 'Static index must not shadow the authenticated home route');
for (const shell of shells) {
  assert.match(shell, /dompurify(?:-3\.5\.0)?\.min\.js/, 'DOMPurify must load in every app shell');
  assert.doesNotMatch(shell, /email\.min\.js/, 'The retired browser-side EmailJS sender must not load');
}

const gmailSource = fs.readFileSync(path.join(root, 'lib/gmail.ts'), 'utf8');
assert.match(gmailSource, /https:\/\/www\.googleapis\.com\/auth\/gmail\.send/, 'Gmail must use the send-only scope');
assert.doesNotMatch(gmailSource, /https:\/\/mail\.google\.com\//, 'Broad Gmail mailbox access is forbidden');
assert.match(gmailSource, /ON CONFLICT\(household_id, sent_by, hour_bucket\) DO UPDATE/, 'Gmail rate limiting must reserve quota atomically');
assert.match(gmailSource, /WHERE email_send_quotas\.send_count < 20/, 'Gmail rate limiting must enforce its server-side cap');

const gmailSendRoute = fs.readFileSync(path.join(root, 'app/api/gmail/send/route.ts'), 'utf8');
assert.match(gmailSendRoute, /allowedRecipientEmails\(state\)\.has\(recipient\)/, 'Gmail sending must enforce the household recipient allow-list');
assert.match(gmailSendRoute, /reserveManualSendQuota\(env\.DB, senderUserId, new Date\(\), user\.householdId\)/, 'Gmail sending must reserve quota before delivery');

const reminderEngine = fs.readFileSync(path.join(root, 'lib/reminder-engine.ts'), 'utf8');
assert.doesNotMatch(reminderEngine, /Object\.values\(state\.contactEmails/, 'Legacy contact fields must not authorize email recipients');
assert.match(reminderEngine, /deliveryId: `member:\$\{personId\}`/, 'Automatic reminders must deduplicate by household member');

const syncRoute = fs.readFileSync(path.join(root, 'app/api/sync/route.ts'), 'utf8');
assert.match(syncRoute, /mediaBucket\.list\(cursor \? \{ prefix, cursor \} : \{ prefix \}\)/, 'Workspace reset must paginate through all private media');
assert.match(syncRoute, /FROM household_identity_bindings/, 'Authenticated household identities must use a server-side binding table');
assert.match(syncRoute, /canonicalState\(requestedState, current\.bindings\)/, 'Shared writes must restore server-authoritative member emails');
assert.match(syncRoute, /missingLinkedMemberIds\(requestedState, current\.bindings\)/, 'Shared writes must not remove linked account baskets');
assert.doesNotMatch(source, /data-person-field="email"/, 'Household account emails must not be editable client fields');

const householdIdentity = fs.readFileSync(path.join(root, 'lib/household-identity.ts'), 'utf8');
assert.match(householdIdentity, /output\.email = "";/, 'Unlinked members must not extend the email recipient allow-list');
assert.match(householdIdentity, /output\.role = "member";/, 'Client-controlled roles must not turn personal baskets into House baskets');

const reminderWorkflow = fs.readFileSync(path.join(root, '.github/workflows/monthly-reminders.yml'), 'utf8');
assert.match(reminderWorkflow, /url\.protocol === "https:"/, 'Reminder fallback must require HTTPS before sending its bearer secret');
assert.match(reminderWorkflow, /url\.hostname\.endsWith\("\.chatgpt\.site"\)/, 'Reminder fallback must restrict the bearer secret to the hosted app domain');

console.log('Security smoke test passed: all HTML sinks use DOMPurify and dynamic member styling is validated.');
