// Minimal levelled logger. Kept dependency-free; file logging arrives in Milestone 10.
import { clock } from './clock.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export function createLogger(scope = 'app', level = process.env.LOG_LEVEL || 'info') {
  const threshold = LEVELS[level] ?? LEVELS.info;

  const write = (lvl, args) => {
    if (LEVELS[lvl] < threshold) return;
    const line = `${clock.date().toISOString()} [${lvl.toUpperCase()}] [${scope}]`;
    const out = lvl === 'error' ? console.error : lvl === 'warn' ? console.warn : console.log;
    out(line, ...args);
  };

  return {
    debug: (...a) => write('debug', a),
    info: (...a) => write('info', a),
    warn: (...a) => write('warn', a),
    error: (...a) => write('error', a),
    child: (sub) => createLogger(`${scope}:${sub}`, level),
  };
}
