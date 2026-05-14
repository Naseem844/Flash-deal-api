# Flash Deal Cart Reservation & Checkout API

A backend API for handling limited-stock flash deal sales with Redis-powered reservation locking, concurrency safety, and automatic expiry.

---

## Tech Stack

| Layer | Technology | Reason |
|---|---|---|
| Runtime | Node.js + Express | Lightweight, event-driven, great for concurrent I/O |
| Database | MongoDB + Mongoose | Flexible schema, good for order records |
| Cache / Lock | Redis (ioredis) | Atomic operations via Lua scripts; TTL for auto-expiry |
| Validation | express-validator | Declarative, chainable rules |
| Rate Limiting | express-rate-limit | Abuse prevention on flash sale endpoints |

---

## How to Start

### Prerequisites
- Node.js v18+
- MongoDB (local or Atlas URI)
- Redis (local or cloud)

### Steps

```bash
# 1. Clone the repo
git clone <your-repo-url>
cd flash-deal-api

# 2. Install dependencies
npm install

# 3. Configure environment
cp .env.example .env
# Edit .env with your MongoDB URI and Redis host/port

# 4. Start the server
npm run dev       # development (nodemon)
npm start         # production
```

The server starts on `http://localhost:3000` by default.

---

## Environment Variables

```
PORT=3000
MONGO_URI=mongodb://localhost:27017/flash-deal
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=
RESERVATION_TTL_SECONDS=600
```

---

## How the Reservation Lock Works

### Redis Key Structure

```
product:{productId}:available        → Integer  — current available units
product:{productId}:reserved         → Hash     — { userId: quantity, ... }
reservation:{userId}:{productId}     → String   — quantity (has TTL for auto-expiry)
```

### Atomic Reserve (Lua Script)

The core anti-oversell mechanism is a **Lua script** executed atomically by Redis:

```
1. GET available count
2. IF available < requested → return -1 (reject, not enough stock)
3. DECRBY available by quantity
4. HSET reservations hash → userId: quantity
5. SET reservation TTL key with EXPIRE
6. Return new available count
```

Because Redis executes Lua scripts as a **single atomic operation**, no two users can race between the check and the decrement. This is what prevents overselling — even under thousands of parallel requests.

### Cancel (Release)

```
1. GET quantity from TTL key
2. IF missing → already expired or not found → return error
3. DEL the TTL key
4. HDEL from reservations hash
5. INCRBY available (stock returned)
```

### Checkout (Confirm)

```
1. GET quantity from TTL key (validates reservation still live)
2. DEL the TTL key
3. HDEL from reservations hash
4. Available count is NOT restored — stock is permanently consumed
5. MongoDB: soldStock += quantity (inside a Mongoose session)
6. MongoDB: Order document created
```

---

## How Expiration Works

When a user reserves stock, we set:
```
SET reservation:{userId}:{productId}  <quantity>  EX 600
```

Redis automatically deletes this key after 600 seconds (10 minutes).

**Stock return on expiry:** When the TTL key is gone, `HGET product:{productId}:reserved userId` will still exist in the reservations hash. We handle this in two ways:

1. **Passive cleanup:** On any subsequent reserve attempt, if the TTL key is absent but the hash entry exists, the RELEASE script detects the inconsistency and the hash entry is stale.
2. **Proactive cleanup (optional):** You can use Redis keyspace notifications (`notify-keyspace-events KEA`) to listen for expired key events and run the release logic automatically. See `src/scripts/expiry-listener.js` for the setup.

> In production, enabling keyspace notifications is recommended so the `available` counter is restored immediately when a reservation expires, rather than waiting for the next request.

---

## API Endpoints

### Products

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/products` | Create a product |
| GET | `/api/products` | List all products |
| GET | `/api/products/:productId/status` | Live stock status |

### Reservations

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/reservations/reserve` | Reserve a single product |
| POST | `/api/reservations/reserve-multiple` | Reserve multiple (all-or-nothing) |
| POST | `/api/reservations/cancel` | Cancel a reservation |
| POST | `/api/reservations/checkout` | Finalize purchase |
| GET | `/api/reservations/user/:userId` | Get user's active reservations |

---

## Request / Response Examples

### Create Product
```
POST /api/products
{
  "name": "Limited Edition Sneaker",
  "price": 150,
  "totalStock": 200,
  "description": "Flash sale item"
}
```

### Reserve
```
POST /api/reservations/reserve
{
  "userId": "user_123",
  "productId": "64f1a2b3c4d5e6f7a8b9c0d1",
  "quantity": 2
}
```

### Checkout
```
POST /api/reservations/checkout
{
  "userId": "user_123",
  "items": [
    { "productId": "64f1a2b3c4d5e6f7a8b9c0d1", "quantity": 2 }
  ]
}
```

### Product Status Response
```json
{
  "success": true,
  "data": {
    "product": {
      "totalStock": 200,
      "soldStock": 45,
      "reservedStock": 12,
      "availableStock": 143
    }
  }
}
```

---

## Folder Structure

```
src/
├── app.js                    # Entry point
├── config/
│   ├── database.js           # MongoDB connection
│   └── redis.js              # Redis client
├── controllers/              # HTTP layer only — no business logic
│   ├── product.controller.js
│   └── reservation.controller.js
├── services/                 # All business logic lives here
│   ├── product.service.js
│   └── reservation.service.js
├── models/
│   ├── product.model.js
│   └── order.model.js
├── routes/
│   ├── product.routes.js
│   └── reservation.routes.js
├── middlewares/
│   ├── validators.js         # express-validator rules
│   ├── rateLimiter.js        # Rate limiting
│   └── errorHandler.js       # Global error handler
└── utils/
    ├── redis.keys.js         # Key helpers + Lua scripts
    └── response.js           # Standardized response helpers
```
