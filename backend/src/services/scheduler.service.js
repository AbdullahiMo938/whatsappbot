// Scheduling engine. Turns schedule definitions (loaded from SQLite) into cron
// jobs, sends their messages through the WhatsApp service and records every
// outcome in message history.
import fs from 'node:fs';
import cron from 'node-cron';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Validate one schedule definition; returns a list of problems (empty if OK). */
export function validateSchedule(s, index = 0) {
  const where = `schedule #${index + 1}${s?.name ? ` ("${s.name}")` : ''}`;
  const errors = [];
  if (!s || typeof s !== 'object') return [`${where} must be an object`];
  if (!s.id || typeof s.id !== 'string') errors.push(`${where}: "id" is required`);
  if (!s.cron || !cron.validate(s.cron)) errors.push(`${where}: "cron" is missing or invalid ("${s.cron}")`);
  if (!Array.isArray(s.groupIds) || s.groupIds.length === 0 || s.groupIds.some((g) => typeof g !== 'string'))
    errors.push(`${where}: "groupIds" must be a non-empty list of group IDs`);
  if (!Array.isArray(s.messages) || s.messages.length === 0 || s.messages.some((m) => typeof m !== 'string' || !m.trim()))
    errors.push(`${where}: "messages" must be a non-empty list of text messages`);
  return errors;
}

export function loadSchedulesFile(file) {
  if (!fs.existsSync(file)) return [];
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(parsed) ? parsed : parsed.schedules;
  if (!Array.isArray(list)) throw new Error(`${file} must contain a "schedules" array`);
  const errors = list.flatMap((s, i) => validateSchedule(s, i));
  const ids = list.map((s) => s.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) errors.push(`duplicate schedule id "${dup}"`);
  if (errors.length) throw new Error(`Invalid schedules in ${file}:\n  - ${errors.join('\n  - ')}`);
  return list;
}

export class SchedulerService {
  constructor({ whatsapp, logger, timezone, sendDelayMs = 1500, cronLib = cron, history = null }) {
    this.whatsapp = whatsapp;
    this.history = history; // optional HistoryRepository
    this.log = logger;
    this.timezone = timezone;
    this.sendDelayMs = sendDelayMs;
    this.cron = cronLib;
    this.jobs = new Map(); // id -> { schedule, task, lastRun }
    this.running = new Set();
  }

  load(schedules) {
    for (const s of schedules) this.add(s);
    this.log.info(`⏰ ${this.jobs.size} schedule(s) active${this.timezone ? ` (timezone ${this.timezone})` : ''}`);
  }

  add(schedule) {
    if (this.jobs.has(schedule.id)) throw new Error(`Schedule "${schedule.id}" already exists`);
    if (schedule.enabled === false) {
      this.jobs.set(schedule.id, { schedule, task: null, lastRun: null });
      return;
    }
    const timezone = schedule.timezone || this.timezone;
    const task = this.cron.schedule(schedule.cron, () => this.run(schedule.id), {
      name: schedule.id,
      ...(timezone && { timezone }),
    });
    this.jobs.set(schedule.id, { schedule, task, lastRun: null });
  }

  /** Execute a schedule immediately. Returns a per-message result list. */
  async run(id) {
    const job = this.jobs.get(id);
    if (!job) throw new Error(`Unknown schedule "${id}"`);
    // Overlap guard: never send the same schedule twice concurrently.
    if (this.running.has(id)) {
      this.log.warn(`Schedule "${id}" is still running; skipping this trigger`);
      return [];
    }
    this.running.add(id);
    const { schedule } = job;
    const results = [];
    this.log.info(`⏰ Running schedule "${schedule.name || id}"`);
    try {
      if (!this.whatsapp.isReady()) {
        this.log.warn(`WhatsApp not connected; schedule "${id}" skipped`);
        for (const groupId of schedule.groupIds) {
          for (const text of schedule.messages) {
            this.#record({ scheduleId: id, groupId, body: text, status: 'skipped', error: 'WhatsApp not connected' });
          }
        }
        results.push({ status: 'skipped', reason: 'WhatsApp not connected' });
        return results;
      }
      let first = true;
      for (const groupId of schedule.groupIds) {
        for (const text of schedule.messages) {
          if (!first && this.sendDelayMs) await sleep(this.sendDelayMs); // pacing safeguard
          first = false;
          try {
            await this.whatsapp.sendMessage(groupId, text);
            results.push({ groupId, status: 'sent' });
            this.#record({ scheduleId: id, groupId, body: text, status: 'sent' });
          } catch (err) {
            const reason = err?.message || String(err);
            this.log.error(`Failed to send to ${groupId}:`, reason);
            results.push({ groupId, status: 'failed', reason });
            this.#record({ scheduleId: id, groupId, body: text, status: 'failed', error: reason });
          }
        }
      }
      const sent = results.filter((r) => r.status === 'sent').length;
      this.log.info(`✔ Schedule "${schedule.name || id}": ${sent}/${results.length} message(s) sent`);
      return results;
    } finally {
      job.lastRun = { at: new Date().toISOString(), results };
      this.running.delete(id);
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

  list() {
    return [...this.jobs.values()].map(({ schedule, lastRun }) => ({
      id: schedule.id,
      name: schedule.name || schedule.id,
      cron: schedule.cron,
      timezone: schedule.timezone || this.timezone || null,
      enabled: schedule.enabled !== false,
      groupCount: schedule.groupIds.length,
      messageCount: schedule.messages.length,
      lastRun: lastRun ? { at: lastRun.at } : null,
    }));
  }

  stop() {
    for (const { task } of this.jobs.values()) task?.stop();
    this.jobs.clear();
  }
}
