const { body, param } = require('express-validator');
const mongoose = require('mongoose');

const isObjectId = (value) => {
  if (!mongoose.Types.ObjectId.isValid(value)) throw new Error('Invalid product ID format');
  return true;
};

// ── Product validators ──────────────────────────────────────────────────────

const createProductRules = [
  body('name').trim().notEmpty().withMessage('Product name is required'),
  body('price')
    .isFloat({ min: 0 })
    .withMessage('Price must be a non-negative number'),
  body('totalStock')
    .isInt({ min: 1 })
    .withMessage('Total stock must be a positive integer'),
  body('description').optional().trim(),
];

// ── Reservation validators ──────────────────────────────────────────────────

const reserveProductRules = [
  body('userId').trim().notEmpty().withMessage('userId is required'),
  body('productId')
    .trim()
    .notEmpty()
    .withMessage('productId is required')
    .custom(isObjectId),
  body('quantity')
    .isInt({ min: 1 })
    .withMessage('Quantity must be a positive integer'),
];

const reserveMultipleRules = [
  body('userId').trim().notEmpty().withMessage('userId is required'),
  body('items').isArray({ min: 1 }).withMessage('items must be a non-empty array'),
  body('items.*.productId')
    .trim()
    .notEmpty()
    .withMessage('Each item must have a productId')
    .custom(isObjectId),
  body('items.*.quantity')
    .isInt({ min: 1 })
    .withMessage('Each item quantity must be a positive integer'),
];

const cancelReservationRules = [
  body('userId').trim().notEmpty().withMessage('userId is required'),
  body('productId')
    .trim()
    .notEmpty()
    .withMessage('productId is required')
    .custom(isObjectId),
];

const checkoutRules = [
  body('userId').trim().notEmpty().withMessage('userId is required'),
  body('items').isArray({ min: 1 }).withMessage('items must be a non-empty array'),
  body('items.*.productId')
    .trim()
    .notEmpty()
    .withMessage('Each item must have a productId')
    .custom(isObjectId),
  body('items.*.quantity')
    .isInt({ min: 1 })
    .withMessage('Each item quantity must be a positive integer'),
];

module.exports = {
  createProductRules,
  reserveProductRules,
  reserveMultipleRules,
  cancelReservationRules,
  checkoutRules,
};
