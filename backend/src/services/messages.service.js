// Message management: saved templates, previews and turning a schedule's
// messages into the final text sent to each group (templates, emoji
// shortcodes and placeholders resolved at send time).
import { renderMessage, unknownPlaceholders, usedPlaceholders, listPlaceholders } from '../messages/placeholders.js';
import { unknownShortcodes, listEmoji } from '../messages/emoji.js';
import { LIMITS } from '../scheduling/validate.js';

export class MessageError extends Error {
  constructor(message, { status = 400, details } = {}) {
    super(message);
    this.status = status;
    this.details = details;
    this.expose = true;
  }
}

const notFound = () => new MessageError('Template not found.', { status: 404 });

export class MessagesService {
  constructor({ store, logger, timezone, locale = 'en-GB' }) {
    this.store = store;
    this.log = logger;
    this.timezone = timezone;
    this.locale = locale;
  }

  // ------------------------------------------------------------ templates

  #validateTemplate({ name, body } = {}, { exceptId } = {}) {
    const errors = [];
    const n = typeof name === 'string' ? name.trim() : '';
    const b = typeof body === 'string' ? body.replace(/\r\n/g, '\n') : '';
    if (!n) errors.push('Give the template a name.');
    else if (n.length > LIMITS.name) errors.push(`Name must be at most ${LIMITS.name} characters.`);
    if (!b.trim()) errors.push('The message text cannot be empty.');
    else if (b.length > LIMITS.messageLength) errors.push(`The message must be at most ${LIMITS.messageLength} characters.`);
    const unknown = unknownPlaceholders(b);
    if (unknown.length) errors.push(`Unknown placeholder(s): ${unknown.join(', ')}. Write {{ and }} for literal braces.`);
    const clash = n && this.store.templates.idByName(n);
    if (clash && clash !== exceptId) errors.push(`A template called "${n}" already exists.`);
    if (errors.length) throw new MessageError(errors.join(' '), { details: errors });
    return { name: n, body: b };
  }

  listTemplates({ search } = {}) {
    const q = String(search ?? '').trim().toLowerCase();
    return this.store.templates.list().filter((t) => !q || t.name.toLowerCase().includes(q) || t.body.toLowerCase().includes(q));
  }

  getTemplate(id) {
    const t = this.store.templates.get(Number(id));
    if (!t) throw notFound();
    return { ...t, usedBySchedules: this.store.schedules.usingTemplate(t.id) };
  }

  createTemplate(input) {
    const value = this.#validateTemplate(input);
    const t = this.store.templates.create(value);
    this.log.info(`📝 Created template "${t.name}"`);
    return t;
  }

  /** Partial update. Schedules linking to the template pick up the change on their next run. */
  updateTemplate(id, patch = {}) {
    const current = this.store.templates.get(Number(id));
    if (!current) throw notFound();
    const value = this.#validateTemplate({ name: patch.name ?? current.name, body: patch.body ?? current.body }, { exceptId: current.id });
    const t = this.store.templates.update(current.id, value);
    this.log.info(`✏️ Updated template "${t.name}" (used by ${t.usedBy} schedule(s))`);
    return t;
  }

  duplicateTemplate(id, { name } = {}) {
    const t = this.store.templates.get(Number(id));
    if (!t) throw notFound();
    let copyName = (name && String(name).trim()) || `${t.name} (copy)`;
    for (let i = 2; !name && this.store.templates.idByName(copyName); i++) copyName = `${t.name} (copy ${i})`;
    return this.createTemplate({ name: copyName.slice(0, LIMITS.name), body: t.body });
  }

  /**
   * Delete a template. If schedules use it, refuse unless `detach` is set, in
   * which case those schedules keep a copy of the text as an ordinary message.
   */
  deleteTemplate(id, { detach = false } = {}) {
    const t = this.store.templates.get(Number(id));
    if (!t) throw notFound();
    const users = this.store.schedules.usingTemplate(t.id);
    if (users.length && !detach) {
      throw new MessageError(
        `"${t.name}" is used by ${users.length} schedule(s): ${users.map((u) => u.name).join(', ')}. ` +
          'Delete with ?detach=true to keep a copy of the text in those schedules.',
        { status: 409, details: users },
      );
    }
    this.store.db.transaction(() => {
      if (users.length) this.store.schedules.inlineTemplate(t.id, t.body);
      this.store.templates.delete(t.id);
    })();
    this.log.info(`🗑️ Deleted template "${t.name}"${users.length ? ` (text kept in ${users.length} schedule(s))` : ''}`);
    return { ok: true, detachedFrom: users };
  }

  /** Template ids a schedule refers to that don't exist. */
  missingTemplates(messages) {
    return [...new Set(messages.filter((m) => typeof m !== 'string').map((m) => m.templateId))]
      .filter((id) => !this.store.templates.get(id));
  }

  // ------------------------------------------------------------ rendering

  #context(schedule, groupId, at) {
    const group = groupId ? this.store.groups.get(groupId) : null;
    return {
      at: at || new Date(),
      tz: schedule?.timezone || this.timezone,
      locale: this.locale,
      groupName: group?.name || null,
      scheduleName: schedule?.name || '',
    };
  }

  /**
   * Final texts for one group in one run: [{ text } | { error, source }].
   * Used by the scheduling engine at send time.
   */
  resolve(schedule, groupId, at) {
    const ctx = this.#context(schedule, groupId, at);
    return schedule.messages.map((m) => {
      if (typeof m === 'string') return { text: renderMessage(m, ctx) };
      const t = this.store.templates.get(m.templateId);
      if (!t) return { error: `Template #${m.templateId} no longer exists`, source: `template #${m.templateId}` };
      return { text: renderMessage(t.body, ctx), template: t.name };
    });
  }

  /**
   * Preview a message before saving or sending.
   * input: { text } or { templateId }, optional groupId, scheduleName, timezone, at.
   */
  preview(input = {}) {
    let source = input.text;
    let template = null;
    if (input.templateId !== undefined) {
      template = this.store.templates.get(Number(input.templateId));
      if (!template) throw notFound();
      source = template.body;
    }
    if (typeof source !== 'string' || !source.trim()) throw new MessageError('Provide "text" or "templateId" to preview.');
    const at = input.at ? new Date(input.at) : new Date();
    if (Number.isNaN(at.getTime())) throw new MessageError('"at" must be a date, e.g. 2026-12-20T09:00:00Z.');
    const ctx = this.#context({ timezone: input.timezone, name: input.scheduleName || 'Example schedule' }, input.groupId, at);
    if (!ctx.groupName) ctx.groupName = input.groupId ? null : 'Example group';
    const text = renderMessage(source, ctx);
    const warnings = [];
    const unknown = unknownPlaceholders(source);
    if (unknown.length) warnings.push(`Unknown placeholder(s) will be sent as typed: ${unknown.join(', ')}`);
    const codes = unknownShortcodes(source);
    if (codes.length) warnings.push(`Unknown emoji shortcode(s) will be sent as typed: ${codes.join(', ')}`);
    if (text.length > LIMITS.messageLength) warnings.push(`Message is ${text.length} characters; the limit is ${LIMITS.messageLength}.`);
    return {
      text,
      length: text.length,
      placeholders: usedPlaceholders(source),
      template: template && { id: template.id, name: template.name },
      warnings,
    };
  }

  placeholders() {
    return listPlaceholders({ tz: this.timezone, locale: this.locale });
  }

  emoji() {
    return listEmoji();
  }
}
