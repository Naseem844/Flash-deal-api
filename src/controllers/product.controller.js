const { validationResult } = require('express-validator');
const productService = require('../services/product.service');
const { sendSuccess, sendCreated, sendError, sendNotFound, sendBadRequest } = require('../utils/response');

const createProduct = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendBadRequest(res, 'Validation failed', errors.array());

  try {
    const product = await productService.createProduct(req.body);
    return sendCreated(res, { product }, 'Product created successfully');
  } catch (err) {
    return sendError(res, err.message);
  }
};

const getProductStatus = async (req, res) => {
  try {
    const status = await productService.getProductStatus(req.params.productId);
    if (!status) return sendNotFound(res, 'Product not found');
    return sendSuccess(res, { product: status });
  } catch (err) {
    return sendError(res, err.message);
  }
};

const listProducts = async (req, res) => {
  try {
    const products = await productService.listProducts();
    return sendSuccess(res, { products, count: products.length });
  } catch (err) {
    return sendError(res, err.message);
  }
};

module.exports = { createProduct, getProductStatus, listProducts };
