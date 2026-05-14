const Redis = require('ioredis');

let client;

const connectRedis = () => {
  client = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    retryStrategy: (times) => {
      // Retry up to 10 times with increasing delay
      if (times > 10) return null;
      return Math.min(times * 100, 3000);
    },
  });

  client.on('connect', () => console.log('✅ Redis connected'));
  client.on('error', (err) => console.error('❌ Redis error:', err.message));

  return client;
};

const getRedis = () => {
  if (!client) throw new Error('Redis not initialized. Call connectRedis() first.');
  return client;
};

module.exports = { connectRedis, getRedis };
