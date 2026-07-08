const express = require('express');
const { requireAuth } = require('../middleware/auth');
const notificationService = require('../services/notificationService');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const unreadOnly = req.query.unreadOnly === 'true';
    const rows = await notificationService.listForUser(req.user.id, { unreadOnly });
    res.json(rows);
  } catch (err) { next(err); }
});

router.patch('/:notificationId/read', async (req, res, next) => {
  try {
    await notificationService.markRead(req.params.notificationId, req.user.id);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
