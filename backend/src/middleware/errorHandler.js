// Converts thrown errors into friendly JSON. Raw stack traces never reach the client.
export function notFound(_req, res) {
  res.status(404).json({ error: 'Not found' });
}

export function errorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return (err, _req, res, _next) => {
    if (err?.code === 'WA_NOT_READY') {
      return res.status(503).json({ error: 'WhatsApp is not connected yet. Please try again shortly.' });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body is not valid JSON.' });
    }
    if (err?.expose && err.status && err.status < 500) {
      return res.status(err.status).json({ error: err.message, ...(err.details && { details: err.details }) });
    }
    logger.error('Unhandled request error:', err);
    res.status(err?.status || 500).json({ error: 'Something went wrong. Check the server logs for details.' });
  };
}
