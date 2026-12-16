import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createStore } from '../src/db/store.js';
import { GroupsService, normalise } from '../src/services/groups.service.js';
import { createApp } from '../src/app.js';
import { buildConfig } from '../src/config/index.js';
import { SchedulerService } from '../src/services/scheduler.service.js';
import { silentLogger } from './helpers.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const SAMPLE = [
  { id: '111@g.us', name: 'Family Chat', participantCount: 12, adminsOnly: false, canSend: true },
  { id: '222@g.us', name: 'Café Owners', participantCount: 40, adminsOnly: true, canSend: false },
  { id: '333@g.us', name: 'Football Sunday', participantCount: 22 },
];

function fakeWa(groups = SAMPLE) {
  const wa = new EventEmitter();
  wa.ready = true;
  wa.groups = groups;
  wa.fetches = 0;
  wa.isReady = () => wa.ready;
  wa.getGroups = async () => {
    wa.fetches++;
    if (!wa.ready) throw Object.assign(new Error('not ready'), { code: 'WA_NOT_READY' });
    await wait(5);
    return wa.groups;
  };
  return wa;
}

function setup(opts = {}) {
  const store = createStore(':memory:');
  const wa = fakeWa();
  const svc = new GroupsService({ whatsapp: wa, store, logger: silentLogger, refreshIntervalMs: 0, minRefreshGapMs: 50, changeDebounceMs: 10, ...opts });
  return { store, wa, svc };
}

test('normalise strips accents and case', () => {
  assert.equal(normalise('  CAFÉ Ñandú '), 'cafe nandu');
});

test('refresh stores groups with details', async () => {
  const { store, svc } = setup();
  const r = await svc.refresh();
  assert.equal(r.total, 3);
  assert.equal(r.added, 3);
  const cafe = store.groups.get('222@g.us');
  assert.equal(cafe.participantCount, 40);
  assert.equal(cafe.adminsOnly, true);
  assert.equal(cafe.canSend, false);
  assert.equal(store.groups.get('333@g.us').canSend, true);
  assert.equal(svc.lastRefresh().total, 3);
});

test('groups no longer joined are marked inactive, favourites kept, and revived on rejoin', async () => {
  const { store, wa, svc } = setup({ minRefreshGapMs: 0 });
  await svc.refresh();
  store.groups.setFavourite('333@g.us', true);
  wa.groups = SAMPLE.slice(0, 2);
  const r = await svc.refresh();
  assert.equal(r.deactivated, 1);
  const g = store.groups.get('333@g.us');
  assert.equal(g.active, false);
  assert.equal(g.isFavourite, true);
  wa.groups = SAMPLE;
  await svc.refresh();
  assert.equal(store.groups.get('333@g.us').active, true);
});

test('an empty group list never deactivates everything', async () => {
  const { store, wa, svc } = setup({ minRefreshGapMs: 0 });
  await svc.refresh();
  wa.groups = [];
  assert.equal((await svc.refresh()).deactivated, 0);
  assert.equal(store.groups.list({ includeInactive: false }).length, 3);
});

test('concurrent refreshes share one fetch; rapid repeats are throttled', async () => {
  const { wa, svc } = setup();
  const [a, b] = await Promise.all([svc.refresh(), svc.refresh()]);
  assert.equal(wa.fetches, 1);
  assert.deepEqual(a, b);
  const c = await svc.refresh();
  assert.equal(c.throttled, true);
  assert.equal(wa.fetches, 1);
  await wait(60);
  await svc.refresh();
  assert.equal(wa.fetches, 2);
});

test('refresh while disconnected fails with WA_NOT_READY', async () => {
  const { wa, svc } = setup();
  wa.ready = false;
  await assert.rejects(svc.refresh(), { code: 'WA_NOT_READY' });
});

test('search: accent/case-insensitive, every word must match, by id too', async () => {
  const { svc } = setup();
  await svc.refresh();
  assert.deepEqual(svc.search({ q: 'cafe' }).groups.map((g) => g.id), ['222@g.us']);
  assert.deepEqual(svc.search({ q: 'FOOT sun' }).groups.map((g) => g.id), ['333@g.us']);
  assert.equal(svc.search({ q: 'foot family' }).total, 0);
  assert.deepEqual(svc.search({ q: '111' }).groups.map((g) => g.id), ['111@g.us']);
  assert.equal(svc.search({}).total, 3);
  assert.equal(svc.search({ limit: 2 }).groups.length, 2);
  assert.equal(svc.search({ limit: 2, offset: 2 }).groups.length, 1);
});

test('search: favourites first, favourites-only and inactive filters', async () => {
  const { store, wa, svc } = setup({ minRefreshGapMs: 0 });
  await svc.refresh();
  store.groups.setFavourite('333@g.us', true);
  assert.equal(svc.search({}).groups[0].id, '333@g.us');
  assert.deepEqual(svc.search({ favouritesOnly: true }).groups.map((g) => g.id), ['333@g.us']);
  wa.groups = SAMPLE.slice(0, 1);
  await svc.refresh();
  assert.equal(svc.search({}).total, 1);
  assert.equal(svc.search({ includeInactive: true }).total, 3);
});

test('resolve reports unknown, inactive and read-only groups', async () => {
  const { wa, svc } = setup({ minRefreshGapMs: 0 });
  await svc.refresh();
  wa.groups = SAMPLE.slice(0, 2);
  await svc.refresh();
  const r = svc.resolve(['111@g.us', '222@g.us', '333@g.us', '999@g.us', '111@g.us']);
  assert.deepEqual(r.groups.map((g) => g.id), ['111@g.us', '222@g.us', '333@g.us']);
  assert.deepEqual(r.unknown, ['999@g.us']);
  assert.deepEqual(r.inactive, ['333@g.us']);
  assert.deepEqual(r.cannotSend, ['222@g.us']);
});

test('automatic: list saved on connect, refreshed after membership changes', async () => {
  const { store, wa, svc } = setup();
  svc.start();
  wa.emit('groups', SAMPLE.slice(0, 1));
  assert.equal(store.groups.list().length, 1);
  assert.equal(svc.lastRefresh().reason, 'connect');
  wa.emit('groups_changed', 'group_join');
  wa.emit('groups_changed', 'group_update'); // debounced into one fetch
  await wait(60);
  assert.equal(wa.fetches, 1);
  assert.equal(store.groups.list().length, 3);
  svc.stop();
});

// ---------------------------------------------------------------- API

let server, base, ctx;
const auth = { authorization: 'Bearer secret', 'content-type': 'application/json' };
const api = (path, init = {}) => fetch(`${base}${path}`, { ...init, headers: { ...auth, ...init.headers } });

before(async () => {
  ctx = setup({ minRefreshGapMs: 0 });
  const config = buildConfig({ API_TOKEN: 'secret' });
  const scheduler = new SchedulerService({ whatsapp: ctx.wa, logger: silentLogger, cronLib: { schedule: () => ({ stop() {} }) } });
  const app = createApp({ config, whatsapp: { ...ctx.wa, getStatus: () => ({}) }, scheduler, store: ctx.store, groups: ctx.svc, logger: silentLogger });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/groups`;
});
after(() => server.close());

test('API: refresh, list and search', async () => {
  let res = await api('/refresh', { method: 'POST' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).total, 3);
  res = await api('/?search=caf');
  const body = await res.json();
  assert.equal(body.total, 1);
  assert.equal(body.groups[0].name, 'Café Owners');
  assert.ok(body.lastRefresh.at);
});

test('API: single and bulk favourites', async () => {
  let res = await api('/111@g.us/favourite', { method: 'PUT', body: '{"favourite":true}' });
  assert.equal((await res.json()).isFavourite, true);
  res = await api('/?favourites=true');
  assert.equal((await res.json()).total, 1);
  res = await api('/favourites', { method: 'PUT', body: JSON.stringify({ ids: ['222@g.us', '333@g.us'], favourite: true }) });
  assert.equal((await res.json()).updated, 2);
  assert.equal((await api('/missing@g.us/favourite', { method: 'PUT', body: '{"favourite":true}' })).status, 404);
  assert.equal((await api('/111@g.us/favourite', { method: 'PUT', body: '{"favourite":"yes"}' })).status, 400);
});

test('API: get one group and resolve a selection', async () => {
  assert.equal((await (await api('/111@g.us')).json()).name, 'Family Chat');
  assert.equal((await api('/nope@g.us')).status, 404);
  const res = await api('/resolve', { method: 'POST', body: JSON.stringify({ ids: ['111@g.us', '404@g.us'] }) });
  assert.deepEqual((await res.json()).unknown, ['404@g.us']);
  assert.equal((await api('/resolve', { method: 'POST', body: '{"ids":[]}' })).status, 400);
  assert.equal((await api('/resolve', { method: 'POST', body: '{"ids":["not-a-group"]}' })).status, 400);
});

test('API: refresh while disconnected gives a friendly 503', async () => {
  ctx.wa.ready = false;
  const res = await api('/refresh', { method: 'POST' });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /not connected/);
  ctx.wa.ready = true;
});

test('API: groups require the token', async () => {
  assert.equal((await fetch(`${base}/`)).status, 401);
});
