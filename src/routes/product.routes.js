const express = require('express');
const router = express.Router();
const productController = require('../controllers/product.controller');
const { createProductRules } = require('../middlewares/validators');

// POST /api/products — create a new product
router.post('/', createProductRules, productController.createProduct);

// GET /api/products — list all active products
router.get('/', productController.listProducts);

// GET /api/products/:productId/status — live stock status
router.get('/:productId/status', productController.getProductStatus);

module.exports = router;
