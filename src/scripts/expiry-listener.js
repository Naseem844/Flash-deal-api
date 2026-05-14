/**
 * Redis Keyspace Notification Listener — Optional Expiry Handler
 *
 * When a reservation TTL key expires, Redis fires a keyspace event.
 * This script listens for those events and restores the available stock immediately.
 *
 * To enable:
 *   1. In redis.conf or via CLI: CONFIG SET notify-keyspace-events KEA
 *   2. Run this script alongside your main server: node src/scripts/expiry-listener.js
 *
 * Key pattern we listen for: reservation:{userId}:{productId}
 */

require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const Redis = require('ioredis');
const { keys } = require('../utils/redis.keys');

const subscriber = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT) || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
});

const writer = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT) || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
});

// Subscribe to expired key events on database 0
subscriber.subscribe('__keyevent@0__:expired', (err, count) => {
  if (err) {
    console.error('Failed to subscribe to keyspace events:', err.message);
    process.exit(1);
  }
  console.log(`✅ Expiry listener subscribed. Watching for reservation expirations...`);
});

subscriber.on('message', async (channel, expiredKey) => {
  // Only handle reservation keys: reservation:{userId}:{productId}
  if (!expiredKey.startsWith('reservation:')) return;

  const parts = expiredKey.split(':');
  if (parts.length !== 3) return;

  const [, userId, productId] = parts;

  console.log(`⏰ Reservation expired: userId=${userId} productId=${productId}`);

  try {
    // Get the quantity from the reservations hash before removing it
    const qty = await writer.hget(keys.reservations(productId), userId);

    if (qty === null) {
      // Already cleaned up (e.g., user manually cancelled or checked out)
      return;
    }

    const quantityToRelease = parseInt(qty);

    // Remove from reservations hash
    await writer.hdel(keys.reservations(productId), userId);

    // Restore available stock
    await writer.incrby(keys.available(productId), quantityToRelease);

    console.log(
      `✅ Released ${quantityToRelease} unit(s) for product ${productId} (expired reservation for user ${userId})`
    );
  } catch (err) {
    console.error(`❌ Failed to process expiry for ${expiredKey}:`, err.message);
  }
});

process.on('SIGINT', () => {
  subscriber.disconnect();
  writer.disconnect();
  console.log('Expiry listener shut down.');
  process.exit(0);
});
