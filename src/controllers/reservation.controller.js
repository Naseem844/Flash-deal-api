const { validationResult } = require('express-validator');
const reservationService = require('../services/reservation.service');
const { sendSuccess, sendCreated, sendError, sendBadRequest } = require('../utils/response');

const reserveProduct = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendBadRequest(res, 'Validation failed', errors.array());

  try {
    const { userId, productId, quantity } = req.body;
    const result = await reservationService.reserveProduct(userId, productId, quantity);
    return sendCreated(res, result, 'Product reserved successfully');
  } catch (err) {
    const status = err.status || 500;
    return res.status(status).json({ success: false, message: err.message });
  }
};

const reserveMultiple = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendBadRequest(res, 'Validation failed', errors.array());

  try {
    const { userId, items } = req.body;
    const result = await reservationService.reserveMultipleProducts(userId, items);
    return sendCreated(res, { reservations: result }, 'All items reserved successfully');
  } catch (err) {
    const status = err.status || 500;
    return res.status(status).json({ success: false, message: err.message });
  }
};

const cancelReservation = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendBadRequest(res, 'Validation failed', errors.array());

  try {
    const { userId, productId } = req.body;
    const result = await reservationService.cancelReservation(userId, productId);
    return sendSuccess(res, result, 'Reservation cancelled successfully');
  } catch (err) {
    const status = err.status || 500;
    return res.status(status).json({ success: false, message: err.message });
  }
};

const checkout = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendBadRequest(res, 'Validation failed', errors.array());

  try {
    const { userId, items } = req.body;
    const order = await reservationService.checkout(userId, items);
    return sendCreated(res, { order }, 'Checkout successful');
  } catch (err) {
    const status = err.status || 500;
    return res.status(status).json({ success: false, message: err.message });
  }
};

const getUserReservations = async (req, res) => {
  try {
    const { userId } = req.params;
    const reservations = await reservationService.getUserReservations(userId);
    return sendSuccess(res, { userId, reservations, count: reservations.length });
  } catch (err) {
    return sendError(res, err.message);
  }
};

module.exports = { reserveProduct, reserveMultiple, cancelReservation, checkout, getUserReservations };
