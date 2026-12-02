const {test} = require('node:test');
const assert = require('node:assert/strict');
const N = require('../network.js');
const O = require('../operations.js');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const session = () => new Response(JSON.stringify({accessToken: 'mock', user: {id: 'test'}, account: {id: 'account'}}));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => {resolve = a; reject = b;}); return {promise, resolve, reject}; };

test('Retry-After supports seconds, HTTP dates and malformed headers', () => {
  assert.equal(N.retryAfter('2'), 2000);
  assert.equal(N.retryAfter('Thu, 01 Jan 1970 00:00:03 GMT', 1000), 2000);
  assert.equal(N.retryAfter(''), null);
  assert.equal(N.retryAfter(null), null);
  assert.equal(N.retryAfter('nonsense'), null);
  assert.equal(N.retryAfter('-1'), null);
});

test('worker pool dispatches every target once, bounded by configured concurrency', async () => {
  let active = 0, maximum = 0;
  const seen = [];
  await N.pool(Array.from({length: 24}, (_, index) => index), 4, async id => {
    maximum = Math.max(maximum, ++active); seen.push(id);
    await wait(2); active--;
  });
  assert.equal(maximum, 4);
  assert.deepEqual(seen.sort((a, b) => a - b), Array.from({length: 24}, (_, i) => i));
});

test('shared limiter spaces concurrent callers and observes a later global cooldown', async () => {
  const limiter = new N.RateLimiter(20), starts = [];
  await Promise.all(Array.from({length: 4}, () => limiter.acquire().then(() => starts.push(Date.now()))));
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 18);
  const controller = new AbortController();
  const queued = limiter.acquire(controller.signal);
  const rejected = assert.rejects(queued, {name: 'AbortError'});
  controller.abort(); await rejected;
  const since = Date.now(); limiter.cooldown(50);
  await limiter.acquire();
  assert.ok(Date.now() - since >= 48);
});

test('Stop during shared authentication never dispatches the waiting deletions', async () => {
  const refresh = deferred(); let sessions = 0, mutations = 0;
  const client = new N.Client({fetch: async path => {
    if (path === '/api/auth/session') { sessions++; return refresh.promise; }
    mutations++; return new Response('{}');
  }});
  const controller = new AbortController();
  const requests = Array.from({length: 4}, () => client.request('/conversation/id/test', {method: 'DELETE', signal: controller.signal}));
  const outcomes = Promise.allSettled(requests);
  controller.abort(); refresh.resolve(session());
  const results = await outcomes;
  assert.equal(sessions, 1); assert.equal(mutations, 0);
  assert.ok(results.every(row => row.status === 'rejected' && row.reason.name === 'AbortError'));
});

test('clearing credentials invalidates a late refresh without clobbering a new refresh', async () => {
  const first = deferred(); let calls = 0;
  const client = new N.Client({fetch: () => ++calls === 1 ? first.promise : Promise.resolve(session())});
  const pending = client.session();
  const rejected = assert.rejects(pending, {name: 'AbortError'});
  client.clearToken();
  await client.session(); first.resolve(session()); await rejected;
  assert.equal(client.token.value, 'mock'); assert.equal(client.refreshing, null);
});

test('Stop in the pacing queue prevents dispatch, but sent requests finish', async () => {
  const sent = deferred(); let mutations = 0;
  const client = new N.Client({fetch: async path => path === '/api/auth/session' ? session() : (++mutations, sent.promise)});
  const controller = new AbortController();
  const report = O.createReport('delete', Array.from({length: 12}, (_, id) => ({id: String(id), title: 'Chat'})), 'account');
  const running = O.execute({report, concurrency: 4, controller, task: (row, onDispatch, signal) =>
    client.request('/conversation/id/' + row.id, {method: 'DELETE', signal, onDispatch})});
  while (!mutations) await wait(1);
  controller.abort(); sent.resolve(new Response('{}')); await running;
  assert.equal(mutations, 1);
  assert.equal(O.counts(report).completed, 1);
  assert.equal(O.counts(report)['not-attempted'], 11);
  assert.ok(!report.results.some(row => row.status === 'running'));
});

test('429 cooldown retries the same target, without retrying successful mutations', async () => {
  const paths = [], cooldowns = [];
  const client = new N.Client({fetch: async path => {
    if (path === '/api/auth/session') return session();
    paths.push(path);
    return paths.length === 1 ? new Response('{}', {status: 429, headers: {'Retry-After': '0.05'}}) : new Response('{}');
  }, onCooldown: wait => cooldowns.push(wait)});
  client.limiter.interval = 10;
  const start = Date.now();
  await client.request('/conversation/id/one', {method: 'DELETE'});
  assert.deepEqual(paths, ['/backend-api/conversation/id/one', '/backend-api/conversation/id/one']);
  assert.deepEqual(cooldowns, [50]); assert.ok(Date.now() - start >= 48);
});

test('timeout and 5xx mutations are uncertain and are never automatically retried', async () => {
  for (const response of [() => { throw new TypeError('Connection lost'); }, () => new Response('{}', {status: 503})]) {
    let calls = 0;
    const client = new N.Client({fetch: async path => {
      if (path === '/api/auth/session') return session();
      calls++; return response();
    }});
    const report = O.createReport('delete', [{id: 'a', title: 'A'}, {id: 'b', title: 'B'}], 'scope');
    await O.execute({report, concurrency: 1, controller: new AbortController(), task: (row, onDispatch, signal) =>
      client.request('/conversation/id/' + row.id, {method: 'DELETE', signal, onDispatch})});
    assert.equal(calls, 1); assert.equal(report.results[0].status, 'uncertain');
    assert.equal(report.results[1].status, 'not-attempted');
  }
});

test('401 stops the queue; workspace and account changes block dispatch', async () => {
  let workspace = 'original', mutations = 0;
  const client = new N.Client({cookie: () => workspace, fetch: async path => {
    if (path === '/api/auth/session') return session();
    mutations++; return new Response('{}', {status: 401});
  }});
  const report = O.createReport('archive', [{id: 'a'}, {id: 'b'}], 'scope');
  await O.execute({report, concurrency: 1, controller: new AbortController(), task: (row, onDispatch, signal) =>
    client.request('/conversation/' + row.id, {method: 'PATCH', signal, onDispatch})});
  assert.equal(mutations, 1); assert.equal(report.results[0].httpStatus, 401);
  workspace = 'different';
  await assert.rejects(client.request('/conversation/x', {method: 'DELETE'}), /Account\/workspace changed/);
  await assert.rejects(client.session(true), /Account\/workspace changed/);
  assert.equal(mutations, 1);
});
