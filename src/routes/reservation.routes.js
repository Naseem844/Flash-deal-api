const express = require('express');
const router = express.Router();
const reservationController = require('../controllers/reservation.controller');
const {
  reserveProductRules,
  reserveMultipleRules,
  cancelReservationRules,
  checkoutRules,
} = require('../middlewares/validators');
const { reservationLimiter, checkoutLimiter } = require('../middlewares/rateLimiter');

// POST /api/reservations/reserve — reserve a single product
router.post('/reserve', reservationLimiter, reserveProductRules, reservationController.reserveProduct);

// POST /api/reservations/reserve-multiple — reserve multiple products (bonus)
router.post('/reserve-multiple', reservationLimiter, reserveMultipleRules, reservationController.reserveMultiple);

// POST /api/reservations/cancel — cancel a reservation
router.post('/cancel', reservationLimiter, cancelReservationRules, reservationController.cancelReservation);

// POST /api/reservations/checkout — finalize purchase
router.post('/checkout', checkoutLimiter, checkoutRules, reservationController.checkout);

// GET /api/reservations/user/:userId — get user's active reservations
router.get('/user/:userId', reservationController.getUserReservations);

module.exports = router;
