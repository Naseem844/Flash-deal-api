const mongoose = require('mongoose');
const Product = require('../models/product.model');
const Order = require('../models/order.model');
const { getRedis } = require('../config/redis');
const {
  keys,
  RESERVE_SCRIPT,
  RELEASE_SCRIPT,
  CONFIRM_SCRIPT,
  RESERVATION_TTL,
} = require('../utils/redis.keys');

/**
 * Reserve a single product for a user.
 *
 * Flow:
 *  1. Validate product exists and is active
 *  2. Check if user already has a reservation for this product
 *  3. Run atomic Lua RESERVE script:
 *     - Checks available >= requested
 *     - Decrements available
 *     - Writes to reservations hash
 *     - Sets TTL key (auto-expiry trigger)
 *  4. Return reservation details
 *
 * Returns: { reserved: true, quantity, expiresInSeconds, reservedAt }
 * Throws:  { status, message } on failure
 */
const reserveProduct = async (userId, productId, quantity) => {
  const product = await Product.findById(productId);
  if (!product || !product.isActive) {
    throw { status: 404, message: 'Product not found or inactive' };
  }

  const redis = getRedis();

  // Check for an existing reservation by this user for this product
  const existingQty = await redis.get(keys.userReservation(userId, productId));
  if (existingQty !== null) {
    throw {
      status: 409,
      message: `You already have ${existingQty} unit(s) reserved for this product. Cancel or checkout first.`,
    };
  }

  const availKey = keys.available(productId);
  const reservedKey = keys.reservations(productId);
  const userResKey = keys.userReservation(userId, productId);

  const result = await redis.eval(
    RESERVE_SCRIPT,
    3,
    availKey,
    reservedKey,
    userResKey,
    quantity,
    userId,
    RESERVATION_TTL
  );

  if (result === -2) {
    throw { status: 500, message: 'Stock data not found in cache. Please try again shortly.' };
  }
  if (result === -1) {
    throw { status: 409, message: 'Insufficient stock available for this request.' };
  }

  return {
    reserved: true,
    productId,
    productName: product.name,
    userId,
    quantity,
    availableStockAfter: result,
    expiresInSeconds: RESERVATION_TTL,
    reservedAt: new Date().toISOString(),
  };
};

/**
 * Reserve multiple products in a single request (Bonus feature).
 *
 * Uses all-or-nothing logic:
 *  - Attempt to reserve each item one by one
 *  - If any fails, roll back all previously successful reservations
 *
 * Returns: array of reservation results
 */
const reserveMultipleProducts = async (userId, items) => {
  const redis = getRedis();
  const successful = []; // track what succeeded for rollback

  for (const item of items) {
    try {
      const result = await reserveProduct(userId, item.productId, item.quantity);
      successful.push({ productId: item.productId, quantity: item.quantity });
    } catch (err) {
      // Rollback all successful reservations so far
      for (const done of successful) {
        try {
          await cancelReservation(userId, done.productId);
        } catch (rollbackErr) {
          // Best-effort rollback — log but don't throw
          console.error(`Rollback failed for product ${done.productId}:`, rollbackErr.message);
        }
      }
      throw {
        status: err.status || 500,
        message: `Failed on product ${item.productId}: ${err.message}. All reservations rolled back.`,
      };
    }
  }

  return successful.map((s) => ({
    productId: s.productId,
    quantity: s.quantity,
    reserved: true,
    expiresInSeconds: RESERVATION_TTL,
  }));
};

/**
 * Cancel a reservation (manual cancel before TTL expiry).
 *
 * Flow:
 *  1. Run atomic Lua RELEASE script:
 *     - Reads qty from TTL key
 *     - Returns -1 if already expired/cancelled
 *     - Deletes TTL key + removes from hash
 *     - Restores available count
 *
 * Returns: { cancelled: true, quantityReleased }
 */
const cancelReservation = async (userId, productId) => {
  const product = await Product.findById(productId);
  if (!product) {
    throw { status: 404, message: 'Product not found' };
  }

  const redis = getRedis();
  const availKey = keys.available(productId);
  const reservedKey = keys.reservations(productId);
  const userResKey = keys.userReservation(userId, productId);

  const result = await redis.eval(
    RELEASE_SCRIPT,
    3,
    availKey,
    reservedKey,
    userResKey,
    userId
  );

  if (result === -1) {
    throw { status: 404, message: 'No active reservation found. It may have already expired or been checked out.' };
  }

  return {
    cancelled: true,
    productId,
    userId,
    quantityReleased: result,
  };
};

/**
 * Checkout — finalize purchase for all items in a user's cart.
 *
 * items = [{ productId, quantity }]  — must match their Redis reservations exactly.
 *
 * Flow:
 *  1. For each item, confirm Redis reservation exists
 *  2. Run Lua CONFIRM script (removes reservation without restoring available — stock is consumed)
 *  3. In a MongoDB session/transaction:
 *     - Increment soldStock on each product (with guard: soldStock cannot exceed totalStock)
 *     - Create Order record
 *  4. If DB transaction fails, re-add reservations back in Redis (best-effort compensation)
 *
 * Returns: created Order document
 */
const checkout = async (userId, items) => {
  const redis = getRedis();

  // Step 1: Validate all reservations exist BEFORE touching DB
  const reservationChecks = await Promise.all(
    items.map(async (item) => {
      const userResKey = keys.userReservation(userId, item.productId);
      const reservedQty = await redis.get(userResKey);
      return { ...item, reservedQty: reservedQty ? parseInt(reservedQty) : null };
    })
  );

  const missing = reservationChecks.filter((c) => c.reservedQty === null);
  if (missing.length > 0) {
    const missingIds = missing.map((m) => m.productId).join(', ');
    throw {
      status: 400,
      message: `No active reservation found for product(s): ${missingIds}. They may have expired.`,
    };
  }

  const mismatch = reservationChecks.filter((c) => c.quantity !== c.reservedQty);
  if (mismatch.length > 0) {
    throw {
      status: 400,
      message: `Quantity mismatch for product(s): ${mismatch
        .map((m) => `${m.productId} (reserved: ${m.reservedQty}, requested: ${m.quantity})`)
        .join(', ')}`,
    };
  }

  // Step 2: Atomically confirm all reservations in Redis
  const confirmedItems = [];
  for (const item of items) {
    const reservedKey = keys.reservations(item.productId);
    const userResKey = keys.userReservation(userId, item.productId);

    const result = await redis.eval(CONFIRM_SCRIPT, 2, reservedKey, userResKey, userId);

    if (result === -1) {
      // Race condition: expired between our check and confirm — rollback confirmed so far
      for (const confirmed of confirmedItems) {
        // Re-reserve in Redis to restore the reservation (best-effort)
        await redis.set(
          keys.userReservation(userId, confirmed.productId),
          confirmed.quantity,
          'EX',
          RESERVATION_TTL
        );
        await redis.hset(keys.reservations(confirmed.productId), userId, confirmed.quantity);
        await redis.decrby(keys.available(confirmed.productId), confirmed.quantity);
      }
      throw { status: 400, message: `Reservation for product ${item.productId} expired during checkout.` };
    }
    confirmedItems.push(item);
  }

  // Step 3: Persist to MongoDB with session for atomicity
  const session = await mongoose.startSession();
  let order;

  try {
    await session.withTransaction(async () => {
      const products = await Product.find({
        _id: { $in: items.map((i) => i.productId) },
      }).session(session);

      const productMap = Object.fromEntries(products.map((p) => [p._id.toString(), p]));

      // Validate no overselling at DB level (double-check)
      for (const item of items) {
        const p = productMap[item.productId];
        if (!p) throw new Error(`Product ${item.productId} not found`);
        if (p.soldStock + item.quantity > p.totalStock) {
          throw new Error(`Oversell guard triggered for product ${item.productId}`);
        }
      }

      // Increment soldStock for each product
      await Promise.all(
        items.map((item) =>
          Product.findByIdAndUpdate(
            item.productId,
            { $inc: { soldStock: item.quantity } },
            { session }
          )
        )
      );

      // Build order items
      const orderItems = items.map((item) => {
        const p = productMap[item.productId];
        return {
          product: item.productId,
          productName: p.name,
          quantity: item.quantity,
          priceAtCheckout: p.price,
        };
      });

      const totalAmount = orderItems.reduce(
        (sum, i) => sum + i.quantity * i.priceAtCheckout,
        0
      );

      const [createdOrder] = await Order.create([{ userId, items: orderItems, totalAmount }], {
        session,
      });
      order = createdOrder;
    });
  } catch (dbErr) {
    // DB failed — re-add all Redis reservations as compensation (best-effort)
    for (const item of confirmedItems) {
      try {
        await redis.set(
          keys.userReservation(userId, item.productId),
          item.quantity,
          'EX',
          RESERVATION_TTL
        );
        await redis.hset(keys.reservations(item.productId), userId, item.quantity);
        await redis.decrby(keys.available(item.productId), item.quantity);
      } catch (redisErr) {
        console.error('Redis compensation failed:', redisErr.message);
      }
    }
    throw { status: 500, message: `Checkout failed: ${dbErr.message}` };
  } finally {
    session.endSession();
  }

  return order;
};

/**
 * Get all active reservations for a user (scans TTL keys in Redis)
 */
const getUserReservations = async (userId) => {
  const redis = getRedis();
  // Scan for all reservation keys belonging to this user
  const pattern = `reservation:${userId}:*`;
  const stream = redis.scanStream({ match: pattern, count: 100 });

  const reservations = [];
  for await (const keys of stream) {
    for (const key of keys) {
      const qty = await redis.get(key);
      const ttl = await redis.ttl(key);
      if (qty !== null) {
        const productId = key.split(':')[2];
        reservations.push({ productId, quantity: parseInt(qty), expiresInSeconds: ttl });
      }
    }
  }
  return reservations;
};

module.exports = {
  reserveProduct,
  reserveMultipleProducts,
  cancelReservation,
  checkout,
  getUserReservations,
};
