// Scheduling engine. Keeps one timer per active schedule, armed for its next
// run time (computed by scheduling/recurrence.js, the same code that produces
// previews, so what you see is what fires). Sends messages through the
// WhatsApp service and records every outcome in message history.
//
// Reliability rules:
//  - a run missed while the bot was off (or the computer asleep) is sent late
//    if it is still within `graceMs`, otherwise recorded as skipped;
//  - the same occurrence is never sent twice, and runs of one schedule never overlap;
//  - one-time schedules, and schedules past their end date, are marked completed.
import { nextRuns, previousRun, describe } from '../scheduling/recurrence.js';

const MAX_TIMER_MS = 2 ** 31 - 1; // setTimeout limit (~24.8 days)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class SchedulerService {
  /**
   * @param {object} opts
   * @param {object} opts.whatsapp
   * @param {object} opts.logger
   * @param {string} [opts.timezone]     default timezone for schedules without one
   * @param {number} [opts.sendDelayMs]  pause between consecutive messages
   * @param {number} [opts.graceMs]      how late a run may still be sent
   * @param {object} [opts.history]      HistoryRepository
   * @param {object} [opts.hooks]        { onRun(id, at), onFinished(id, reason) }
   * @param {Function} [opts.now]        clock, injectable for tests
   * @param {Function} [opts.render]     (schedule, groupId, at) → [{ text } | { error }]:
   *                                     turns stored messages into final text (templates, placeholders)
   */
  constructor({ whatsapp, logger, timezone, sendDelayMs = 1500, graceMs = 15 * 60000, history = null, hooks = {}, now = () => new Date(), render }) {
    this.render = render || ((schedule) => schedule.messages.map((m) => (typeof m === 'string' ? { text: m } : { error: 'Message templates are not available' })));
    this.whatsapp = whatsapp;
    this.log = logger;
    this.timezone = timezone;
    this.sendDelayMs = sendDelayMs;
    this.graceMs = graceMs;
    this.history = history;
    this.hooks = hooks;
    this.now = now;
    this.jobs = new Map(); // id -> { schedule, timer, nextRunAt, lastFiredFor, lastRun }
    this.running = new Set();
  }

  /** Register schedules at startup, catching up on runs missed while offline. */
  load(schedules) {
    for (const s of schedules) this.upsert(s, { catchUp: true });
    const active = [...this.jobs.values()].filter((j) => j.timer).length;
    this.log.info(`⏰ ${active} schedule(s) active${this.timezone ? ` (timezone ${this.timezone})` : ''}`);
  }

  /** @deprecated kept for compatibility: same as upsert */
  add(schedule) {
    this.upsert(schedule);
  }

  /** Add or replace a schedule and (re)arm its timer. */
  upsert(schedule, { catchUp = false } = {}) {
    this.remove(schedule.id);
    const job = { schedule, timer: null, nextRunAt: null, lastFiredFor: null, lastRun: null };
    this.jobs.set(schedule.id, job);
    if (!schedule.enabled || schedule.completedAt) return;
    if (catchUp) this.#catchUp(job);
    if (this.jobs.get(schedule.id) === job) this.#arm(job);
  }

  remove(id) {
    const job = this.jobs.get(id);
    if (job?.timer) clearTimeout(job.timer);
    this.jobs.delete(id);
  }

  /** Re-arm every timer, e.g. after the network clock correction changed. */
  rearmAll() {
    for (const job of this.jobs.values()) if (job.timer) this.#arm(job);
  }

  #tz(schedule) {
    return schedule.timezone || this.timezone;
  }

  #catchUp(job) {
    const s = job.schedule;
    const now = this.now();
    const prev = previousRun(s, { before: now, tz: this.timezone });
    if (!prev) return;
    // Only occurrences after the last run / last edit count as missed.
    const ref = Math.max(...[s.lastRunAt, s.updatedAt, s.createdAt].filter(Boolean).map((t) => Date.parse(t)), 0);
    if (prev.getTime() <= ref) return;
    const lateMs = now - prev;
    if (lateMs <= this.graceMs) {
      this.log.warn(`⏰ "${s.name || s.id}" was due at ${prev.toISOString()} while the bot was offline; sending now`);
      job.lastFiredFor = prev.getTime();
      this.#fire(job, prev);
    } else {
      this.log.warn(`⏰ "${s.name || s.id}" missed its run at ${prev.toISOString()} while the bot was offline`);
      this.#recordMissed(s, prev, 'Missed: the bot was not running at the scheduled time');
      job.lastFiredFor = prev.getTime();
      this.hooks.onRun?.(s.id, now.toISOString());
    }
  }

  #arm(job) {
    if (job.timer) clearTimeout(job.timer);
    job.timer = null;
    const s = job.schedule;
    const [next] = nextRuns(s, { from: this.now(), tz: this.timezone, count: 1 });
    job.nextRunAt = next || null;
    if (!next) {
      // Nothing left to run: one-time already sent, or end date passed.
      if (!this.running.has(s.id)) this.#finish(job, s.recurrence.type === 'once' ? 'completed' : 'ended');
      return;
    }
    const delay = Math.max(0, next - this.now());
    job.timer = setTimeout(() => this.#onTimer(job, next), Math.min(delay, MAX_TIMER_MS));
    job.timer.unref?.();
  }

  #onTimer(job, scheduledFor) {
    if (this.jobs.get(job.schedule.id) !== job) return; // replaced meanwhile
    job.timer = null;
    const now = this.now();
    if (now < scheduledFor - 250) return this.#arm(job); // long delay chunk, not due yet
    if (job.lastFiredFor === scheduledFor.getTime()) return this.#arm(job); // never send twice
    job.lastFiredFor = scheduledFor.getTime();
    if (now - scheduledFor > this.graceMs) {
      // Timer fired very late, e.g. the computer was asleep.
      this.log.warn(`⏰ "${job.schedule.name || job.schedule.id}" fired ${Math.round((now - scheduledFor) / 60000)} min late; skipped`);
      this.#recordMissed(job.schedule, scheduledFor, 'Missed: the computer was asleep or busy at the scheduled time');
      return this.#arm(job);
    }
    this.#fire(job, scheduledFor);
  }

  #fire(job, scheduledFor) {
    this.run(job.schedule.id, { scheduledFor })
      .catch((err) => this.log.error(`Schedule "${job.schedule.id}" failed:`, err?.message || err))
      .finally(() => {
        if (this.jobs.get(job.schedule.id) === job) this.#arm(job);
      });
  }

  #finish(job, reason) {
    const s = job.schedule;
    if (s.completedAt) return;
    s.completedAt = this.now().toISOString();
    s.enabled = false;
    this.log.info(`🏁 Schedule "${s.name || s.id}" ${reason === 'completed' ? 'completed' : 'reached its end date'}`);
    this.hooks.onFinished?.(s.id, reason);
  }

  /** Final messages for a group, never throwing: [{ text } | { error }]. */
  #messagesFor(schedule, groupId, at) {
    try {
      return this.render(schedule, groupId, at);
    } catch (err) {
      this.log.error(`Could not prepare messages for "${schedule.id}":`, err?.message || err);
      return schedule.messages.map(() => ({ error: 'Could not prepare the message' }));
    }
  }

  #recordSkipped(s, at, reason, { manual = false } = {}) {
    for (const groupId of s.groupIds) {
      for (const m of this.#messagesFor(s, groupId, at)) {
        this.#record({ scheduleId: s.id, groupId, body: m.text ?? null, status: 'skipped', error: reason, manual });
      }
    }
  }

  #recordMissed(s, at, reason) {
    this.#recordSkipped(s, at, reason);
  }

  /** Execute a schedule now. Returns a per-message result list. */
  async run(id, { scheduledFor = null, manual = false } = {}) {
    const job = this.jobs.get(id);
    if (!job) throw Object.assign(new Error(`Unknown schedule "${id}"`), { code: 'NOT_FOUND' });
    if (this.running.has(id)) {
      this.log.warn(`Schedule "${id}" is still running; skipping this trigger`);
      return [];
    }
    this.running.add(id);
    const { schedule } = job;
    const label = schedule.name || id;
    const results = [];
    this.log.info(`⏰ Running schedule "${label}"${manual ? ' (manual)' : ''}`);
    try {
      if (!this.whatsapp.isReady()) {
        this.log.warn(`WhatsApp not connected; schedule "${label}" skipped`);
        this.#recordSkipped(schedule, scheduledFor || this.now(), 'WhatsApp not connected', { manual });
        results.push({ status: 'skipped', reason: 'WhatsApp not connected' });
        return results;
      }
      let first = true;
      const at = scheduledFor || this.now();
      for (const groupId of schedule.groupIds) {
        for (const message of this.#messagesFor(schedule, groupId, at)) {
          if (message.error) {
            this.log.error(`Cannot send to ${groupId}: ${message.error}`);
            results.push({ groupId, status: 'failed', reason: message.error });
            this.#record({ scheduleId: id, groupId, body: null, status: 'failed', error: message.error, manual });
            continue;
          }
          const text = message.text;
          if (!first && this.sendDelayMs) await sleep(this.sendDelayMs); // pacing safeguard
          first = false;
          try {
            const sentMsg = await this.whatsapp.sendMessage(groupId, text);
            results.push({ groupId, status: 'sent' });
            this.#record({
              scheduleId: id, groupId, body: text, status: 'sent', manual,
              waMessageId: sentMsg?.id?._serialized ?? null,
              ack: Number.isInteger(sentMsg?.ack) ? sentMsg.ack : null,
            });
          } catch (err) {
            const reason = err?.message || String(err);
            this.log.error(`Failed to send to ${groupId}:`, reason);
            results.push({ groupId, status: 'failed', reason });
            this.#record({ scheduleId: id, groupId, body: text, status: 'failed', error: reason, manual });
          }
        }
      }
      const sent = results.filter((r) => r.status === 'sent').length;
      this.log.info(`✔ Schedule "${label}": ${sent}/${results.length} message(s) sent`);
      return results;
    } finally {
      const at = this.now().toISOString();
      job.lastRun = { at, scheduledFor: scheduledFor?.toISOString() ?? null, manual, results };
      schedule.lastRunAt = at;
      this.running.delete(id);
      try {
        this.hooks.onRun?.(id, at);
      } catch (err) {
        this.log.error('Could not save last run time:', err?.message || err);
      }
    }
  }

  #record(entry) {
    if (!this.history) return;
    try {
      this.history.record(entry);
    } catch (err) {
      // History is informational: a database hiccup must never stop sending.
      this.log.error('Could not write message history:', err?.message || err);
    }
  }

  /** Runtime info for one schedule: next run, last run, status. */
  info(id) {
    const job = this.jobs.get(id);
    if (!job) return null;
    const s = job.schedule;
    return {
      status: s.completedAt ? 'completed' : s.enabled ? 'active' : 'paused',
      nextRunAt: job.nextRunAt ? job.nextRunAt.toISOString() : null,
      running: this.running.has(id),
      lastRunAt: job.lastRun?.at ?? s.lastRunAt ?? null,
    };
  }

  /** Upcoming runs across all active schedules, soonest first. */
  upcoming({ from = this.now(), until, limit = 100 } = {}) {
    const out = [];
    for (const { schedule: s } of this.jobs.values()) {
      if (!s.enabled || s.completedAt) continue;
      const runs = nextRuns(s, { from, until, tz: this.timezone, count: limit });
      for (const at of runs) out.push({ scheduleId: s.id, name: s.name || s.id, at: at.toISOString(), groupIds: s.groupIds, messageCount: s.messages.length });
    }
    return out.sort((a, b) => a.at.localeCompare(b.at)).slice(0, limit);
  }

  list() {
    return [...this.jobs.values()].map(({ schedule: s }) => ({
      id: s.id,
      name: s.name || s.id,
      description: describe(s.recurrence),
      timezone: this.#tz(s) || null,
      enabled: !!s.enabled,
      groupCount: s.groupIds.length,
      messageCount: s.messages.length,
      ...this.info(s.id),
    }));
  }

  stop() {
    for (const { timer } of this.jobs.values()) if (timer) clearTimeout(timer);
    this.jobs.clear();
  }
}
