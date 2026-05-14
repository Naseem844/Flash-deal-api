const Product = require('../models/product.model');
const { getRedis } = require('../config/redis');
const { keys, RESERVATION_TTL } = require('../utils/redis.keys');

/**
 * Create a new product and initialize its available stock counter in Redis.
 * Redis is the source of truth for AVAILABLE stock.
 * MongoDB stores total stock and permanently sold stock.
 */
const createProduct = async ({ name, description, price, totalStock }) => {
  const product = await Product.create({ name, description, price, totalStock });

  // Initialize available counter in Redis
  const redis = getRedis();
  await redis.set(keys.available(product._id.toString()), totalStock);

  return product;
};

/**
 * Get full product status including live Redis reservation data.
 * Returns: totalStock, soldStock, reservedStock, availableStock
 */
const getProductStatus = async (productId) => {
  const product = await Product.findById(productId);
  if (!product) return null;

  const redis = getRedis();
  const availableInRedis = await redis.get(keys.available(productId));
  const reservationsHash = await redis.hgetall(keys.reservations(productId));

  // Sum all active reservations
  let reservedStock = 0;
  if (reservationsHash) {
    reservedStock = Object.values(reservationsHash).reduce(
      (sum, qty) => sum + parseInt(qty),
      0
    );
  }

  // If Redis key is missing (e.g., after restart), recompute from DB + reservations
  const availableStock =
    availableInRedis !== null
      ? parseInt(availableInRedis)
      : product.totalStock - product.soldStock - reservedStock;

  return {
    _id: product._id,
    name: product.name,
    description: product.description,
    price: product.price,
    isActive: product.isActive,
    totalStock: product.totalStock,
    soldStock: product.soldStock,
    reservedStock,
    availableStock,
  };
};

/**
 * List all products (lightweight, no Redis data)
 */
const listProducts = async () => {
  return Product.find({ isActive: true }).select('-__v').lean();
};

module.exports = { createProduct, getProductStatus, listProducts };
