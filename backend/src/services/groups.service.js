// Group management: keeps the stored group list in step with WhatsApp and
// offers search, favourites and multi-select lookups on top of it.

/** Lower-case and strip accents so "café" matches "Cafe". */
export const normalise = (s) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase().trim();

export const LAST_REFRESH_KEY = 'groups.lastRefresh';

export class GroupsService {
  constructor({ whatsapp, store, logger, refreshIntervalMs = 30 * 60 * 1000, minRefreshGapMs = 10000, changeDebounceMs = 5000 }) {
    this.whatsapp = whatsapp;
    this.store = store;
    this.log = logger;
    this.refreshIntervalMs = refreshIntervalMs;
    this.minRefreshGapMs = minRefreshGapMs;
    this.changeDebounceMs = changeDebounceMs;
    this.inFlight = null;
    this.lastRefreshStartedAt = 0;
    this.timers = { interval: null, debounce: null };
  }

  /** Wire up automatic refreshes: on connect, on group changes and periodically. */
  start() {
    // whatsapp.service logs the group list on every READY and emits it here.
    this.whatsapp.on('groups', (groups) => this.#save(groups, 'connect'));
    this.whatsapp.on('groups_changed', (evt) => this.#debouncedRefresh(evt));
    if (this.refreshIntervalMs > 0) {
      this.timers.interval = setInterval(() => {
        if (this.whatsapp.isReady()) this.refresh({ reason: 'scheduled' }).catch(() => {});
      }, this.refreshIntervalMs);
      this.timers.interval.unref?.();
    }
  }

  stop() {
    clearInterval(this.timers.interval);
    clearTimeout(this.timers.debounce);
    this.timers = { interval: null, debounce: null };
  }

  #debouncedRefresh(evt) {
    clearTimeout(this.timers.debounce);
    this.timers.debounce = setTimeout(() => {
      this.refresh({ reason: evt, force: true }).catch(() => {});
    }, this.changeDebounceMs);
    this.timers.debounce.unref?.();
  }

  #save(groups, reason) {
    try {
      const result = this.store.groups.sync(groups, { full: true });
      const info = { at: new Date().toISOString(), reason, total: groups.length, ...result };
      this.store.settings.set(LAST_REFRESH_KEY, info);
      if (result.added || result.deactivated) {
        this.log.info(`👥 Groups updated: ${result.added} new, ${result.deactivated} no longer joined (${groups.length} total)`);
      }
      return info;
    } catch (err) {
      this.log.error('Could not save group list:', err?.message || err);
      throw err;
    }
  }

  /**
   * Fetch the group list from WhatsApp and store it. Concurrent calls share
   * one fetch; calls within `minRefreshGapMs` of the last one reuse its result
   * unless `force` is set, to avoid hammering WhatsApp.
   */
  async refresh({ reason = 'manual', force = false } = {}) {
    if (this.inFlight) return this.inFlight;
    if (!force && Date.now() - this.lastRefreshStartedAt < this.minRefreshGapMs) {
      return { ...this.lastRefresh(), throttled: true };
    }
    this.lastRefreshStartedAt = Date.now();
    this.inFlight = (async () => {
      const groups = await this.whatsapp.getGroups(); // throws WA_NOT_READY when offline
      return this.#save(groups, reason);
    })().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  lastRefresh() {
    return this.store.settings.get(LAST_REFRESH_KEY, null);
  }

  /**
   * Search stored groups by name or id (case- and accent-insensitive; every
   * word must match). Works while WhatsApp is offline.
   */
  search({ q = '', favouritesOnly = false, includeInactive = false, limit = 100, offset = 0 } = {}) {
    const words = normalise(q).split(/\s+/).filter(Boolean);
    const all = this.store.groups.list({ includeInactive, favouritesOnly });
    const matches = words.length
      ? all.filter((g) => {
          const hay = `${normalise(g.name)} ${g.id.toLowerCase()}`;
          return words.every((w) => hay.includes(w));
        })
      : all;
    const lim = Math.min(Math.max(Number(limit) || 100, 1), 1000);
    const off = Math.max(Number(offset) || 0, 0);
    return { total: matches.length, groups: matches.slice(off, off + lim) };
  }

  /**
   * Resolve a multi-selection of ids, e.g. from a schedule form. Returns the
   * known groups plus lists of unknown and unusable ids so the UI can warn.
   */
  resolve(ids) {
    const unique = [...new Set(ids)];
    const found = this.store.groups.getMany(unique);
    const groups = found.filter(Boolean);
    return {
      groups,
      unknown: unique.filter((_, i) => !found[i]),
      inactive: groups.filter((g) => !g.active).map((g) => g.id),
      cannotSend: groups.filter((g) => g.active && !g.canSend).map((g) => g.id),
    };
  }
}
