// Message management: emoji, placeholders, templates, rendering, API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { expandShortcodes, unknownShortcodes } from '../src/messages/emoji.js';
import { renderMessage, unknownPlaceholders, usedPlaceholders } from '../src/messages/placeholders.js';
import { createStore } from '../src/db/store.js';
import { MessagesService, MessageError } from '../src/services/messages.service.js';
import { SchedulerService } from '../src/services/scheduler.service.js';
import { SchedulesService } from '../src/services/schedules.service.js';
import { createApp } from '../src/app.js';
import { buildConfig } from '../src/config/index.js';
import { fakeWhatsApp, silentLogger } from './helpers.js';

const AT = new Date('2026-12-19T09:00:00Z'); // a Saturday

test('emoji shortcodes expand; times and unknown codes are left alone', () => {
  assert.equal(expandShortcodes(':loudspeaker: Match at 10:30:00 :soccer: :+1:'), '📢 Match at 10:30:00 ⚽ 👍');
  assert.equal(expandShortcodes(':SMILE: :not_a_real_one:'), '😄 :not_a_real_one:');
  assert.deepEqual(unknownShortcodes(':smile: :nope: 12:00:00'), [':nope:']);
  assert.equal(expandShortcodes('Already 🎉 emoji'), 'Already 🎉 emoji');
});

test('placeholders render in the right timezone and locale', () => {
  const ctx = { at: AT, tz: 'Europe/London', groupName: 'Family Chat', scheduleName: 'Morning' };
  assert.equal(
    renderMessage('Hi {group_name}! It is {weekday} {date} at {time}. Tomorrow: {tomorrow}. ({schedule_name})', ctx),
    'Hi Family Chat! It is Saturday 19 Dec 2026 at 09:00. Tomorrow: Sunday 20 Dec. (Morning)',
  );
  assert.equal(renderMessage('{day}/{month}/{year} {date_short}', ctx), '19/December/2026 19/12/2026');
  assert.equal(renderMessage('{time}', { at: AT, tz: 'Asia/Tokyo' }), '18:00');
  assert.equal(renderMessage('{weekday}', { at: AT, tz: 'Asia/Tokyo', locale: 'fr-FR' }), 'samedi');
  assert.equal(renderMessage('Use {{group_name}} literally, {DATE} works', ctx), 'Use {group_name} literally, 19 Dec 2026 works');
  assert.equal(renderMessage('{group_name}', { at: AT }), 'the group');
});

test('unknown and used placeholders are detected', () => {
  assert.deepEqual(unknownPlaceholders('Hi {nmae} on {date} {{x}}'), ['{nmae}']);
  assert.deepEqual(usedPlaceholders('{date} {date} {group_name}'), ['date', 'group_name']);
});

function setup() {
  const store = createStore(':memory:');
  store.groups.sync([{ id: '111@g.us', name: 'Family Chat' }, { id: '222@g.us', name: 'Football' }]);
  const messages = new MessagesService({ store, logger: silentLogger, timezone: 'UTC' });
  return { store, messages };
}

test('templates: create, validate, unique names, update, search', () => {
  const { messages } = setup();
  const t = messages.createTemplate({ name: 'Reminder', body: ':bell: Reminder for {group_name}' });
  assert.equal(t.usedBy, 0);
  assert.throws(() => messages.createTemplate({ name: 'reminder', body: 'x' }), /already exists/);
  assert.throws(() => messages.createTemplate({ name: '', body: ' ' }), (e) => e instanceof MessageError && e.details.length === 2);
  assert.throws(() => messages.createTemplate({ name: 'Bad', body: 'Hi {nmae}' }), /Unknown placeholder/);
  assert.equal(messages.updateTemplate(t.id, { body: 'Updated' }).name, 'Reminder');
  assert.equal(messages.updateTemplate(t.id, { name: 'REMINDER' }).name, 'REMINDER'); // renaming itself is fine
  assert.equal(messages.listTemplates({ search: 'updat' }).length, 1);
  assert.throws(() => messages.getTemplate(999), (e) => e.status === 404);
});

test('templates: duplicate picks a free name', () => {
  const { messages } = setup();
  const t = messages.createTemplate({ name: 'Weekly', body: 'Hello' });
  assert.equal(messages.duplicateTemplate(t.id).name, 'Weekly (copy)');
  assert.equal(messages.duplicateTemplate(t.id).name, 'Weekly (copy 2)');
  assert.equal(messages.duplicateTemplate(t.id, { name: 'Monthly' }).body, 'Hello');
});

test('templates in use: delete refused, or detached keeping the text', () => {
  const { store, messages } = setup();
  const t = messages.createTemplate({ name: 'Notice', body: 'Notice text' });
  store.schedules.create({ id: 's1', name: 'Uses it', recurrence: { type: 'daily', time: '09:00' }, groupIds: ['111@g.us'], messages: ['Intro', { templateId: t.id }] });
  assert.equal(messages.getTemplate(t.id).usedBy, 1);
  assert.deepEqual(messages.getTemplate(t.id).usedBySchedules, [{ id: 's1', name: 'Uses it' }]);
  assert.throws(() => messages.deleteTemplate(t.id), (e) => e.status === 409 && /Uses it/.test(e.message));
  const out = messages.deleteTemplate(t.id, { detach: true });
  assert.equal(out.detachedFrom.length, 1);
  assert.deepEqual(store.schedules.get('s1').messages, ['Intro', 'Notice text']);
  assert.throws(() => messages.getTemplate(t.id), (e) => e.status === 404);
});

test('resolve renders templates and placeholders per group, flags missing templates', () => {
  const { store, messages } = setup();
  const t = messages.createTemplate({ name: 'Hi', body: 'Hello {group_name} :wave:' });
  const schedule = { id: 's', name: 'Greeter', timezone: 'Europe/London', messages: ['{weekday} at {time}', { templateId: t.id }, { templateId: 404 }] };
  assert.deepEqual(messages.resolve(schedule, '222@g.us', AT), [
    { text: 'Saturday at 09:00' },
    { text: 'Hello Football 👋', template: 'Hi' },
    { error: 'Template #404 no longer exists', source: 'template #404' },
  ]);
  // Editing the template changes what linked schedules send next time.
  messages.updateTemplate(t.id, { body: 'Bye {group_name}' });
  assert.equal(messages.resolve(schedule, '111@g.us', AT)[1].text, 'Bye Family Chat');
  void store;
});

test('preview: text or template, group-specific, with warnings', () => {
  const { messages } = setup();
  const p = messages.preview({ text: ':tada: Hi {group_name} {oops} :nope:', groupId: '111@g.us', at: AT.toISOString() });
  assert.equal(p.text, '🎉 Hi Family Chat {oops} :nope:');
  assert.equal(p.warnings.length, 2);
  assert.deepEqual(p.placeholders, ['group_name']);
  assert.equal(messages.preview({ text: '{group_name}' }).text, 'Example group');
  const t = messages.createTemplate({ name: 'T', body: '{date}' });
  assert.equal(messages.preview({ templateId: t.id, at: AT.toISOString() }).text, '19 Dec 2026');
  assert.throws(() => messages.preview({}), /Provide/);
  assert.throws(() => messages.preview({ text: 'x', at: 'nope' }), /"at"/);
});

test('engine sends rendered text, records it, and fails only the missing template', async () => {
  const { store, messages } = setup();
  const t = messages.createTemplate({ name: 'Body', body: 'Hi {group_name}' });
  const wa = fakeWhatsApp();
  const scheduler = new SchedulerService({
    whatsapp: wa, logger: silentLogger, sendDelayMs: 0, timezone: 'UTC', history: store.history,
    render: (s, g, at) => messages.resolve(s, g, at),
  });
  const def = { id: 's', name: 'S', recurrence: { type: 'daily', time: '09:00' }, enabled: true, groupIds: ['111@g.us', '222@g.us'], messages: [{ templateId: t.id }] };
  store.schedules.create(def); // history rows reference the schedule
  scheduler.upsert({ ...def, messages: [{ templateId: t.id }, { templateId: 999 }] });
  const res = await scheduler.run('s');
  assert.deepEqual(wa.sent.map((m) => m.text), ['Hi Family Chat', 'Hi Football']);
  assert.equal(res.filter((r) => r.status === 'failed').length, 2);
  const hist = store.history.list();
  assert.ok(hist.some((h) => h.body === 'Hi Football' && h.status === 'sent'));
  assert.ok(hist.some((h) => h.status === 'failed' && /no longer exists/.test(h.error)));
  scheduler.stop();
});

test('schedules can link templates; unknown templates and placeholders are rejected', () => {
  const { store, messages } = setup();
  const scheduler = new SchedulerService({ whatsapp: fakeWhatsApp(), logger: silentLogger, timezone: 'UTC' });
  const svc = new SchedulesService({ store, scheduler, messages, logger: silentLogger, timezone: 'UTC' });
  const t = messages.createTemplate({ name: 'Weekly notice', body: 'Notice for {group_name}' });
  const base = { recurrence: { type: 'daily', time: '09:00' }, groupIds: ['111@g.us'] };
  const { schedule } = svc.create({ ...base, messages: ['Intro', { templateId: t.id }] });
  assert.deepEqual(schedule.messages, ['Intro', { templateId: t.id }]);
  assert.deepEqual(schedule.messageItems[1], { type: 'template', templateId: t.id, name: 'Weekly notice', text: 'Notice for {group_name}' });
  assert.equal(svc.list({ search: 'weekly notice' }).length, 1);
  assert.throws(() => svc.create({ ...base, messages: [{ templateId: 999 }] }), /Template\(s\) not found: #999/);
  assert.throws(() => svc.create({ ...base, messages: ['Hi {nmae}'] }), /Unknown placeholder/);
  assert.throws(() => svc.create({ ...base, messages: [{ templateId: 'abc' }] }), /templateId/);
  scheduler.stop();
});

// ---------------------------------------------------------------- API

let server, base, ctx;
const auth = { authorization: 'Bearer secret', 'content-type': 'application/json' };
const api = (path, init = {}) => fetch(`${base}${path}`, { ...init, headers: { ...auth, ...init.headers } });
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body ?? {}) });

before(async () => {
  ctx = setup();
  const scheduler = new SchedulerService({ whatsapp: fakeWhatsApp(), logger: silentLogger });
  const schedules = new SchedulesService({ store: ctx.store, scheduler, messages: ctx.messages, logger: silentLogger, timezone: 'UTC' });
  ctx.scheduler = scheduler;
  const app = createApp({ config: buildConfig({ API_TOKEN: 'secret' }), whatsapp: fakeWhatsApp(), scheduler, store: ctx.store, schedules, messages: ctx.messages, logger: silentLogger });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server.close(); ctx.scheduler.stop(); });

test('API: template lifecycle', async () => {
  let res = await post('/templates', { name: 'Football', body: ':soccer: Football {tomorrow}!' });
  assert.equal(res.status, 201);
  const t = await res.json();
  assert.equal((await (await api('/templates?search=foot')).json()).total, 1);
  res = await api(`/templates/${t.id}`, { method: 'PATCH', body: JSON.stringify({ body: ':soccer: Match {tomorrow}!' }) });
  assert.match((await res.json()).body, /Match/);
  res = await post(`/templates/${t.id}/duplicate`);
  assert.equal((await res.json()).name, 'Football (copy)');
  res = await post(`/templates/${t.id}/preview`, { at: AT.toISOString() });
  assert.equal((await res.json()).text, '⚽ Match Sunday 20 Dec!');

  await post('/schedules', { recurrence: { type: 'daily', time: '09:00' }, groupIds: ['111@g.us'], messages: [{ templateId: t.id }] });
  res = await api(`/templates/${t.id}`, { method: 'DELETE' });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).details.length, 1);
  assert.equal((await api(`/templates/${t.id}?detach=true`, { method: 'DELETE' })).status, 200);
});

test('API: message preview, placeholders and emoji lists', async () => {
  const p = await (await post('/messages/preview', { text: 'Hi {group_name}', groupId: '222@g.us' })).json();
  assert.equal(p.text, 'Hi Football');
  const ph = await (await api('/messages/placeholders')).json();
  assert.ok(ph.placeholders.some((x) => x.placeholder === '{group_name}' && x.example));
  const em = await (await api('/messages/emoji')).json();
  assert.ok(em.emoji.some((x) => x.code === ':soccer:' && x.emoji === '⚽'));
  assert.equal((await post('/templates', { name: 'x', body: '{bad}' })).status, 400);
});
