const express = require('express');
const c = require('../controllers/bookingController');

const router = express.Router();

router.get('/availability', c.availability);
router.get('/tables/map', c.tableMap);
router.post('/locks', c.createLock);
router.delete('/locks/:token', c.releaseLock);
router.post('/reservations', c.createPublic);
router.post('/reservations/lookup', c.lookup);
router.post('/reservations/cancel', c.cancel);

module.exports = router;