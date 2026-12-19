// Schedule management: the single place that changes schedules. Validates
// input, persists it, and keeps the running engine in step with the database.
import crypto from 'node:crypto';
import { validateScheduleInput } from '../scheduling/validate.js';
import { describe, nextRuns } from '../scheduling/recurrence.js';

export class ScheduleError extends Error {
  constructor(message, { status = 400, details } = {}) {
    super(message);
    this.status = status;
    this.details = details;
    this.expose = true; // safe to show to dashboard users
  }
}

const notFound = () => new ScheduleError('Schedule not found.', { status: 404 });
const EDITABLE = ['name', 'recurrence', 'timezone', 'groupIds', 'messages', 'enabled', 'startsAt', 'endsAt'];

export class SchedulesService {
  constructor({ store, scheduler, groups, messages, logger, timezone, minIntervalMs = 5 * 60000, now = () => new Date() }) {
    this.now = now;
    this.store = store;
    this.messages = messages; // optional MessagesService, for template checks
    this.scheduler = scheduler;
    this.groups = groups; // optional GroupsService, for warnings + names
    this.log = logger;
    this.timezone = timezone;
    this.minIntervalMs = minIntervalMs;
  }

  #validate(input, opts = {}) {
    const { value, errors } = validateScheduleInput(input, { tz: this.timezone, minIntervalMs: this.minIntervalMs, now: this.now(), ...opts });
    if (errors.length) throw new ScheduleError(errors.join(' '), { details: errors });
    const missing = value.messages.filter((m) => typeof m !== 'string').map((m) => m.templateId)
      .filter((tid) => !this.store.templates.get(tid));
    if (missing.length) {
      const msg = `Template(s) not found: ${[...new Set(missing)].map((t) => `#${t}`).join(', ')}.`;
      throw new ScheduleError(msg, { details: [msg] });
    }
    if (!value.name) value.name = describe(value.recurrence);
    return value;
  }

  #warnings(groupIds) {
    if (!this.groups) return [];
    const r = this.groups.resolve(groupIds);
    const name = (id) => r.groups.find((g) => g.id === id)?.name || id;
    const out = [];
    if (r.unknown.length) out.push(`Not in your group list (yet): ${r.unknown.join(', ')}. Refresh groups if you just joined.`);
    if (r.inactive.length) out.push(`You are no longer in: ${r.inactive.map(name).join(', ')}.`);
    if (r.cannotSend.length) out.push(`Only admins can post in: ${r.cannotSend.map(name).join(', ')}.`);
    return out;
  }

  /** Decorate a stored schedule with runtime info and group names. */
  #view(s) {
    const info = this.scheduler.info(s.id) || {};
    const status = s.completedAt ? 'completed' : s.enabled ? 'active' : 'paused';
    return {
      ...s,
      description: describe(s.recurrence),
      effectiveTimezone: s.timezone || this.timezone || null,
      status,
      nextRunAt: status === 'active' ? info.nextRunAt ?? null : null,
      running: !!info.running,
      // Messages with linked templates expanded, for display.
      messageItems: s.messages.map((m) => {
        if (typeof m === 'string') return { type: 'text', text: m };
        const t = this.store.templates.get(m.templateId);
        return { type: 'template', templateId: m.templateId, name: t?.name ?? null, text: t?.body ?? null };
      }),
      groups: s.groupIds.map((id) => {
        const g = this.store.groups.get(id);
        return { id, name: g?.name ?? null, active: g ? g.active : null };
      }),
    };
  }

  #sync(id) {
    const s = this.store.schedules.get(id);
    if (s) this.scheduler.upsert(s);
    else this.scheduler.remove(id);
    return s;
  }

  list({ status, search } = {}) {
    const q = String(search ?? '').trim().toLowerCase();
    return this.store.schedules
      .list()
      .map((s) => this.#view(s))
      .filter((s) => !status || s.status === status)
      .filter((s) => !q || s.name.toLowerCase().includes(q)
        || s.messageItems.some((m) => (m.text || '').toLowerCase().includes(q) || (m.name || '').toLowerCase().includes(q)));
  }

  get(id) {
    const s = this.store.schedules.get(id);
    if (!s) throw notFound();
    return this.#view(s);
  }

  create(input) {
    const value = this.#validate(input);
    const id = `sch_${crypto.randomBytes(6).toString('hex')}`;
    this.store.schedules.create({ id, ...value });
    this.#sync(id);
    this.log.info(`➕ Created schedule "${value.name}" (${id})`);
    return { schedule: this.get(id), warnings: this.#warnings(value.groupIds) };
  }

  /** Partial update: omitted fields keep their current values. */
  update(id, patch) {
    const current = this.store.schedules.get(id);
    if (!current) throw notFound();
    if (!patch || typeof patch !== 'object') throw new ScheduleError('Nothing to update.');
    const merged = Object.fromEntries(EDITABLE.map((k) => [k, patch[k] !== undefined ? patch[k] : current[k]]));
    // A finished schedule that is edited starts again unless explicitly paused.
    if (current.completedAt && patch.enabled === undefined) merged.enabled = true;
    const value = this.#validate(merged, { requireFuture: merged.enabled });
    if (patch.name === '') value.name = describe(value.recurrence);
    this.store.schedules.update({ id, ...value });
    this.#sync(id);
    this.log.info(`✏️ Updated schedule "${value.name}" (${id})`);
    return { schedule: this.get(id), warnings: this.#warnings(value.groupIds) };
  }

  pause(id) {
    if (!this.store.schedules.setEnabled(id, false)) throw notFound();
    this.#sync(id);
    this.log.info(`⏸️ Paused schedule ${id}`);
    return this.get(id);
  }

  resume(id) {
    const s = this.store.schedules.get(id);
    if (!s) throw notFound();
    // Re-validate: a one-time schedule in the past (or ended window) cannot resume as is.
    const check = validateScheduleInput({ ...s, enabled: true }, { tz: this.timezone, minIntervalMs: this.minIntervalMs, now: this.now() });
    if (check.errors.length) {
      throw new ScheduleError(`This schedule cannot be resumed as it is: ${check.errors.join(' ')} Edit it to choose new dates.`, { details: check.errors });
    }
    const hasFuture = nextRuns(s, { tz: this.timezone }).length > 0;
    if (!hasFuture) throw new ScheduleError('This schedule has no future runs left. Edit its dates to resume it.');
    this.store.schedules.setEnabled(id, true);
    this.#sync(id);
    this.log.info(`▶️ Resumed schedule ${id}`);
    return this.get(id);
  }

  delete(id) {
    if (!this.store.schedules.delete(id)) throw notFound();
    this.scheduler.remove(id);
    this.log.info(`🗑️ Deleted schedule ${id}`);
    return { ok: true };
  }

  /** Copy a schedule. The copy starts paused so it never double-sends by surprise. */
  duplicate(id, { name } = {}) {
    const s = this.store.schedules.get(id);
    if (!s) throw notFound();
    const copyName = (name && String(name).trim()) || `${s.name} (copy)`.slice(0, 100);
    const newId = `sch_${crypto.randomBytes(6).toString('hex')}`;
    this.store.schedules.create({ ...s, id: newId, name: copyName, enabled: false });
    this.#sync(newId);
    this.log.info(`📄 Duplicated schedule ${id} → ${newId}`);
    return { schedule: this.get(newId), warnings: [] };
  }

  /** Send a schedule's messages right now (does not affect its timing). */
  async runNow(id) {
    if (!this.store.schedules.get(id)) throw notFound();
    const results = await this.scheduler.run(id, { manual: true });
    return { results, sent: results.filter((r) => r.status === 'sent').length };
  }

  /** Form helper: describe a recurrence and list its next runs, without saving. */
  preview(input, { count = 5 } = {}) {
    const { value, errors } = validateScheduleInput(
      { groupIds: ['preview@g.us'], messages: ['preview'], ...input },
      { tz: this.timezone, minIntervalMs: this.minIntervalMs },
    );
    if (errors.length) return { valid: false, errors };
    const runs = nextRuns(value, { tz: this.timezone, count: Math.min(Math.max(Number(count) || 5, 1), 50) });
    return {
      valid: true,
      errors: [],
      description: describe(value.recurrence),
      timezone: value.timezone || this.timezone || null,
      nextRuns: runs.map((d) => d.toISOString()),
    };
  }

  /**
   * Upcoming sends across active schedules, soonest first. Either the next
   * `days` days, or a window [from, to) (Dates; past parts are skipped, and
   * the window may reach at most 400 days ahead).
   */
  upcoming({ days = 7, limit = 100, from, to } = {}) {
    const now = this.now();
    let start = now;
    let until;
    if (from || to) {
      start = from && from > now ? from : now;
      const max = new Date(now.getTime() + 400 * 86400000);
      until = to && to < max ? to : max;
    } else {
      const d = Math.min(Math.max(Number(days) || 7, 1), 366);
      until = new Date(now.getTime() + d * 86400000);
    }
    if (until <= start) return [];
    const names = new Map();
    const groupName = (id) => {
      if (!names.has(id)) names.set(id, this.store.groups.get(id)?.name || null);
      return names.get(id);
    };
    return this.scheduler
      .upcoming({ from: start, until, limit: Math.min(Math.max(Number(limit) || 100, 1), 2000) })
      .map((r) => ({ ...r, groups: r.groupIds.map((id) => ({ id, name: groupName(id) })) }));
  }
}
