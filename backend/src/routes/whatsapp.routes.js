import { Router } from 'express';

export function whatsappRoutes({ whatsapp }) {
  const router = Router();

  router.get('/status', (_req, res) => {
    res.json({ ...whatsapp.getStatus(), events: whatsapp.getEvents().slice(0, 20) });
  });

  router.get('/qr', async (_req, res, next) => {
    try {
      const qr = await whatsapp.getQr();
      if (!qr) {
        const { state } = whatsapp.getStatus();
        const message = state === 'ready' ? 'WhatsApp is already connected.' : 'No QR code yet. WhatsApp is still starting; try again in a few seconds.';
        return res.status(409).json({ error: message, state });
      }
      res.json(qr);
    } catch (err) {
      next(err);
    }
  });

  router.post('/restart', (_req, res) => {
    whatsapp.restart('requested via API').catch(() => {});
    res.status(202).json({ ok: true, message: 'Restarting the WhatsApp connection.' });
  });

  // Destructive: unlinks the device. Requires an explicit confirmation flag.
  router.post('/logout', (req, res) => {
    if (req.body?.confirm !== true) {
      return res.status(400).json({ error: 'Send {"confirm": true} to log out. You will need to scan a new QR code.' });
    }
    whatsapp.logout().catch(() => {});
    res.status(202).json({ ok: true, message: 'Logging out. A new QR code will be available shortly.' });
  });

  return router;
}
