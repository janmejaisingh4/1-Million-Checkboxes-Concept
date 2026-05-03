import { createClient } from 'redis';

export async function createRedisClients() {
  const url = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
  const client = createClient({ url });
  const publisher = client.duplicate();
  const subscriber = client.duplicate();

  client.on('error', (error) => console.error('Redis client error', error));
  publisher.on('error', (error) => console.error('Redis publisher error', error));
  subscriber.on('error', (error) => console.error('Redis subscriber error', error));

  await client.connect();
  await publisher.connect();
  await subscriber.connect();

  return { client, publisher, subscriber };
}
