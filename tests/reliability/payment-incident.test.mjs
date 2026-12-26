import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { authenticatePaymentRequest, authFailureResponse } from '../../supabase/functions/_shared/payment-auth.mjs';
import { classifyCollectionResponse } from '../../supabase/functions/_shared/netwallet-response.mjs';

import { normalizeCameroonPhone, detectCameroonOperator } from '../../supabase/functions/_shared/cameroon-mobile-money.mjs';

const source = name => readFile(new URL(`../../supabase/functions/${name}/index.ts`, import.meta.url), 'utf8');
const env = name => ({ SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'public-key', SUPABASE_SERVICE_ROLE_KEY: 'test-admin',
  NETWALLET_PRIMARY_KEY: 'test-primary', NETWALLET_SECONDARY_KEY: 'test-secondary', NETWALLET_EMAIL: 'test@example.invalid' })[name];
const validUser = { id: 'user-1' };
const request = (body = {}, auth = 'Bearer valid-token') => new Request('https://example.invalid', {
  method: 'POST', headers: auth ? { Authorization: auth, 'Content-Type': 'application/json' } : {},
  body: JSON.stringify(body)
});

test('authentication validates the actual bearer token; missing/malformed credentials fail closed', async () => {
  let seen;
  const client = () => ({ auth: { getUser: async token => { seen = token; return { data: { user: validUser }, error: null }; } } });
  assert.equal((await authenticatePaymentRequest(request({}, ''), client, env)).status, 401);
  assert.equal((await authenticatePaymentRequest(request({}, 'Basic token'), client, env)).status, 401);
  assert.equal(seen, undefined);
  assert.equal((await authenticatePaymentRequest(request(), client, env)).user.id, validUser.id);
  assert.equal(seen, 'valid-token');
});

test('invalid JWT differs from upstream authentication errors', async () => {
  const fail = status => () => ({ auth: { getUser: async () => ({ data: null, error: { status, code: 'bad_jwt' } }) } });
  assert.equal((await authenticatePaymentRequest(request(), fail(401), env)).status, 401);
  assert.equal((await authenticatePaymentRequest(request(), fail(503), env)).status, 503);
  assert.equal((await authenticatePaymentRequest(request(), fail(429), env)).status, 503);
});

test('Netwallet success permits numeric and string 200 but requires a provider reference', () => {
  for (const statusCode of [200, '200']) {
    assert.equal(classifyCollectionResponse(true, 200, { statusCode, data: 'NW1' }).outcome, 'accepted');
  }
  assert.equal(classifyCollectionResponse(true, 200, { statusCode: 200 }).outcome, 'unknown');
  assert.equal(classifyCollectionResponse(false, 502, { statusCode: 200, data: 'NW1' }).outcome, 'unknown');
  assert.equal(classifyCollectionResponse(true, 200, { statusCode: '200x', data: 'NW1' }).outcome, 'unknown');
});

test('only documented invalid order rejection is terminal; 5xx and malformed responses stay pending', () => {
  assert.equal(classifyCollectionResponse(false, 400, { errorCode: 4007 }).outcome, 'rejected');
  assert.equal(classifyCollectionResponse(true, 200, { statusCode: 4007 }).outcome, 'rejected');
  assert.equal(classifyCollectionResponse(false, 502, { errorCode: 4007 }).outcome, 'unknown');
  assert.equal(classifyCollectionResponse(false, 429, { errorCode: 4007 }).outcome, 'unknown');
  assert.equal(classifyCollectionResponse(true, 200, null).outcome, 'unknown');
});

async function harness(name, { authStatus = 200, tokenStatus = 200, providerStatus = 200, providerBody = { statusCode: 200, data: 'NW1' }, nonJson = false, transportError = false } = {}) {
  const events = [];
  let handler;
  const admin = {
    from(table) {
      if (table === 'bundles') return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'plan1' }, error: null }) }) }) };
      return {
        insert(payload) {
          events.push(['insert', payload]);
          return { select: () => ({ single: async () => ({ data: { id: 'tx1', reference: payload.reference }, error: null }) }) };
        },
        update(payload) {
          events.push(['update', payload]);
          return { eq: () => ({ eq: async () => ({ error: null }) }) };
        }
      };
    },
    async rpc(name, args) {
      events.push(['rpc', name, args]);
      return { data: name === 'purchase_bundle_atomic' ? { bundle_id: 'bundle1', new_balance_xaf: 0, outcome: 'purchased' } : { status: args.p_accepted ? 'pending' : 'failed', already_confirmed: false }, error: null };
    }
  };
  const createClient = (_url, key) => key === 'test-admin' ? admin : { auth: { getUser: async token => {
    events.push(['auth', token]);
    return authStatus === 200 ? { data: { user: validUser }, error: null } : { data: null, error: { status: authStatus } };
  } } };
  const fetch = async (url, init) => {
    events.push(['fetch', url, url.endsWith('request-payment') ? JSON.parse(init.body) : null]);
    if (url.endsWith('/token')) return Response.json({ access_token: 'fake-token', expires_in: 900 }, { status: tokenStatus });
    if (transportError) throw new Error('transport unavailable');
    return nonJson ? new Response('bad gateway', { status: providerStatus }) : Response.json(providerBody, { status: providerStatus });
  };
  const code = (await source(name)).replace(/^import .*;\s*$/gm, '');
  vm.runInNewContext(code, { Deno: { env: { get: env }, serve: fn => { handler = fn; } },
    createClient, authenticatePaymentRequest, authFailureResponse, classifyCollectionResponse, normalizeCameroonPhone, detectCameroonOperator,
    fetch, Response, URLSearchParams, AbortController, crypto, TextEncoder, setTimeout, clearTimeout,
    console: { log() {}, warn() {}, error() {} } });
  return { handler, events };
}

const recharge = { amount_xaf: 100, payment_method: 'om', phone_number: '699000000' };

test('both handlers refuse invalid authentication before calling service-role RPCs or Netwallet', async () => {
  for (const name of ['purchase-bundle', 'initiate-recharge']) {
    const { handler, events } = await harness(name, { authStatus: 401 });
    const response = await handler(request(recharge));
    assert.equal(response.status, 401);
    assert.deepEqual(events.map(event => event[0]), ['auth']);
  }
});

test('free bundle reaches the atomic purchase RPC with authenticated user and stable command', async () => {
  const { handler, events } = await harness('purchase-bundle');
  const response = await handler(request({ plan_id: 'plan1', idempotency_key: 'stable-command' }));
  assert.equal(response.status, 200);
  const rpc = events.find(event => event[0] === 'rpc');
  assert.equal(rpc[1], 'purchase_bundle_atomic');
  assert.equal(rpc[2].p_user_id, validUser.id);
  assert.equal(rpc[2].p_idempotency_key, 'stable-command');
});

test('string 200 collection response links the provider reference, never credits directly', async () => {
  const { handler, events } = await harness('initiate-recharge', { providerBody: { statusCode: '200', data: 'NW1' } });
  const response = await handler(request(recharge));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).aggregator_ref, 'NW1');
  assert.ok(events.findIndex(event => event[0] === 'insert') < events.findIndex(event => event[0] === 'fetch'));
  assert.equal(events.find(event => event[0] === 'rpc')[2].p_accepted, true);
});

test('ambiguous collection results keep the recharge pending and never submit twice', async () => {
  for (const options of [{ providerStatus: 502, nonJson: true }, { transportError: true }, { providerBody: { statusCode: 200 } }]) {
    const { handler, events } = await harness('initiate-recharge', options);
    const response = await handler(request(recharge));
    assert.equal(response.status, 502);
    assert.equal((await response.json()).code, 'RECHARGE_OUTCOME_UNKNOWN');
    assert.equal(events.find(event => event[0] === 'update')[1].provider_request_status, 'unknown');
    assert.equal(events.filter(event => event[0] === 'rpc').length, 0);
    assert.equal(events.filter(event => event[0] === 'fetch' && event[1].endsWith('request-payment')).length, 1);
  }
});

test('token failure stops before payment and marks the command rejected', async () => {
  const { handler, events } = await harness('initiate-recharge', { tokenStatus: 401 });
  const response = await handler(request(recharge));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'RECHARGE_NOT_SUBMITTED');
  assert.equal(events.filter(event => event[0] === 'fetch').length, 1);
  assert.equal(events.find(event => event[0] === 'rpc')[2].p_accepted, false);
});

test('Cameroon phone variants and operator boundaries', () => {
  for (const input of ['691000000', '+237 691 000 000', '00237691000000', '237691000000']) {
    assert.equal(normalizeCameroonPhone(input), '237691000000');
    assert.equal(detectCameroonOperator(input), 'orange');
  }
  for (const prefix of ['650','654','670','689']) assert.equal(detectCameroonOperator(prefix + '000000'), 'mtn');
  for (const prefix of ['655','659','690','699']) assert.equal(detectCameroonOperator(prefix + '000000'), 'orange');
  for (const input of ['660000000','691abc000000','++237691000000','1234',null]) assert.equal(detectCameroonOperator(input), null);
});
test('operator mismatch and invalid number never initiate payment', async () => {
  for (const [body, code] of [
    [{ ...recharge, payment_method: 'momo' }, 'RECHARGE_OPERATOR_MISMATCH'],
    [{ ...recharge, phone_number: '691abc000000' }, 'RECHARGE_PHONE_INVALID']
  ]) {
    const {handler,events} = await harness('initiate-recharge');
    const response = await handler(request(body));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, code);
    assert.deepEqual(events.map(e => e[0]), ['auth']);
  }
});
test('actual collection payload contains entered number and matching provider', async () => {
  for (const [method,phone,provider,type] of [
    ['om','+237 698 000 000','orange_cm','ORANGE_MONEY'],
    ['momo','00237679000000','mtn_cm','MOMO']
  ]) {
    const {handler,events} = await harness('initiate-recharge');
    assert.equal((await handler(request({...recharge,payment_method:method,phone_number:phone}))).status,200);
    const body = events.find(e => e[0] === 'fetch' && e[1].endsWith('request-payment'))[2];
    assert.equal(body.PhoneNumber,normalizeCameroonPhone(phone));
    assert.equal(body.MethodProvider,provider);
    assert.equal(body.MethodType,type);
  }
});
test('4005 is terminal only without ambiguity; 5000 or conflicting evidence remains unknown', async () => {
  const cases = [
    [{errorCode:4005},200,'rejected'],
    [{statusCode:'4005'},400,'rejected'],
    [{errorCode:4005},502,'unknown'],
    [{errorCode:4005,data:'NW1'},400,'unknown'],
    [{statusCode:5000,errorCode:4005},200,'unknown'],
    [{statusCode:200,errorCode:5000,data:'NW1'},200,'unknown'],
    [{errorCode:5000},200,'unknown']
  ];
  for (const [body,status,expected] of cases) assert.equal(classifyCollectionResponse(status < 300,status,body).outcome,expected);
  const rejected = await harness('initiate-recharge',{providerBody:{errorCode:4005}});
  const r = await rejected.handler(request(recharge));
  assert.equal(r.status,400);
  assert.equal((await r.json()).code,'RECHARGE_PHONE_INVALID');
  assert.equal(rejected.events.find(e=>e[0]==='rpc')[2].p_error,'4005');
  const unknown = await harness('initiate-recharge',{providerBody:{errorCode:5000}});
  const u = await unknown.handler(request(recharge));
  assert.equal(u.status,502);
  assert.equal((await u.json()).code,'RECHARGE_PROVIDER_UNAVAILABLE');
  assert.equal(unknown.events.find(e=>e[0]==='update')[1].provider_error,'5000');
  assert.equal(unknown.events.filter(e=>e[0]==='rpc').length,0);
  assert.equal(unknown.events.filter(e=>e[0]==='fetch' && e[1].endsWith('request-payment')).length,1);
});
test('both recharge sheets forward the entered number and failed retry reopens the form', async () => {
  const read = path => readFile(new URL('../../'+path,import.meta.url),'utf8');
  const [sheet,page,hook] = await Promise.all(['components/recharge-sheet.tsx','app/page.tsx','hooks/use-app-state.ts'].map(read));
  assert.match(sheet,/onRecharge\(amount, provider, normalizedPhone\)/);
  assert.equal((page.match(/onRecharge=\{state.rechargeWallet\}/g)||[]).length,2);
  assert.match(hook,/initiateRechargeFn\(amount, method === "mtn" \? "momo" : "om", phone\)/);
  assert.match(hook,/setRechargeDraft\(\{ amountXaf, method, phone \}\)/);
});
