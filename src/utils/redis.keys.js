/**
 * Redis key naming conventions
 * product:{productId}:available   → Integer  — available units (decremented on reserve, incremented on release/cancel)
 * product:{productId}:reserved    → Hash     — { userId:quantity, ... } all active reservations
 * reservation:{userId}:{productId} → String  — quantity reserved (with TTL for auto-expiry)
 */

const RESERVATION_TTL = parseInt(process.env.RESERVATION_TTL_SECONDS) || 600; // 10 minutes

const keys = {
  available: (productId) => `product:${productId}:available`,
  reservations: (productId) => `product:${productId}:reserved`,
  userReservation: (userId, productId) => `reservation:${userId}:${productId}`,
};

/**
 * Lua script: Atomically reserve stock for a user.
 *
 * Logic (runs as a single atomic Redis operation):
 *   1. Read current available count
 *   2. If available < requested → return error code -1 (not enough stock)
 *   3. Decrement available by quantity
 *   4. Set/update the user reservation hash entry
 *   5. Set reservation TTL key for auto-expiry tracking
 *   6. Return new available count
 *
 * KEYS[1] = available key
 * KEYS[2] = reservations hash key
 * KEYS[3] = user reservation TTL key
 * ARGV[1] = quantity to reserve
 * ARGV[2] = userId
 * ARGV[3] = TTL in seconds
 */
const RESERVE_SCRIPT = `
local available = tonumber(redis.call('GET', KEYS[1]))
if available == nil then
  return -2
end
local qty = tonumber(ARGV[1])
if available < qty then
  return -1
end
redis.call('DECRBY', KEYS[1], qty)
redis.call('HSET', KEYS[2], ARGV[2], qty)
redis.call('SET', KEYS[3], qty)
redis.call('EXPIRE', KEYS[3], tonumber(ARGV[3]))
return available - qty
`;

/**
 * Lua script: Atomically release (cancel) a reservation.
 *
 * Logic:
 *   1. Get quantity from the reservation TTL key
 *   2. If not found → reservation already expired or doesn't exist → return -1
 *   3. Delete the TTL key
 *   4. Remove entry from reservations hash
 *   5. Increment available by the reserved quantity
 *   6. Return quantity released
 *
 * KEYS[1] = available key
 * KEYS[2] = reservations hash key
 * KEYS[3] = user reservation TTL key
 * ARGV[1] = userId
 */
const RELEASE_SCRIPT = `
local qty = tonumber(redis.call('GET', KEYS[3]))
if qty == nil then
  return -1
end
redis.call('DEL', KEYS[3])
redis.call('HDEL', KEYS[2], ARGV[1])
redis.call('INCRBY', KEYS[1], qty)
return qty
`;

/**
 * Lua script: Atomically confirm (checkout) a reservation.
 *
 * Logic:
 *   1. Get quantity from the TTL key
 *   2. If not found → reservation expired → return -1
 *   3. Delete the TTL key (reservation fulfilled, no longer pending)
 *   4. Remove entry from reservations hash
 *   5. NOTE: available count is NOT restored here — stock is permanently consumed
 *   6. Return quantity confirmed
 *
 * KEYS[1] = reservations hash key
 * KEYS[2] = user reservation TTL key
 * ARGV[1] = userId
 */
const CONFIRM_SCRIPT = `
local qty = tonumber(redis.call('GET', KEYS[2]))
if qty == nil then
  return -1
end
redis.call('DEL', KEYS[2])
redis.call('HDEL', KEYS[1], ARGV[1])
return qty
`;

module.exports = { keys, RESERVE_SCRIPT, RELEASE_SCRIPT, CONFIRM_SCRIPT, RESERVATION_TTL };
