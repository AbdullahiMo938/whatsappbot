// Process-wide safety net. whatsapp-web.js runs some work in page event
// handlers whose errors nobody awaits (e.g. a race in its inject() step:
// "Failed to add page binding ... already exists!"). Node's default for an
// unhandled promise rejection is to exit, which stops the bot until someone
// restarts it by hand. Instead: log it and restart the WhatsApp connection.

const RESTART_GAP_MS = 60000;

/**
 * @param {object} opts
 * @param {object} opts.whatsapp  WhatsAppService (needs restart())
 * @param {object} opts.logger
 * @param {Function} [opts.now]
 * @returns {Function} the handler, for process.on('unhandledRejection', handler)
 */
export function createUnhandledRejectionHandler({ whatsapp, logger, now = Date.now }) {
  let lastRestartAt = -Infinity;
  return (reason) => {
    const message = reason?.stack || reason?.message || String(reason);
    logger.error('Unexpected error (recovered, the bot keeps running):', message);
    // One restart per minute at most, so a burst of errors cannot cause a restart loop.
    if (now() - lastRestartAt < RESTART_GAP_MS) return;
    lastRestartAt = now();
    whatsapp.restart('recovering from an unexpected error').catch((err) => {
      logger.error('Restart after unexpected error failed:', err?.message || err);
    });
  };
}
