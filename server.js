import express from 'express';
import bodyParser from 'body-parser';
import cookieParser from 'cookie-parser';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { URL } from 'url';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import { createRedisClients } from './src/redisClient.js';
import { createGridStore } from './src/gridStore.js';
import { createRateLimiter } from './src/rateLimit.js';
import {
  createOidcRoutes,
  createSessionRoutes,
  verifyToken,
  verifyTokenOptional,
  getOidcConfig,
} from './src/auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const GRID_ROWS = process.env.GRID_ROWS ? Number(process.env.GRID_ROWS) : 1000;
const GRID_COLS = process.env.GRID_COLS ? Number(process.env.GRID_COLS) : 1000;
const VIEW_ROWS = process.env.VIEW_ROWS ? Number(process.env.VIEW_ROWS) : 32;
const VIEW_COLS = process.env.VIEW_COLS ? Number(process.env.VIEW_COLS) : 64;

const app = express();
const httpServer = createServer(app);

app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

const { client: redis, publisher, subscriber } = await createRedisClients();
const gridStore = createGridStore(redis, GRID_ROWS, GRID_COLS);
const rateLimiter = createRateLimiter(redis);

await gridStore.initialize();

app.get('/api/config', (req, res) => {
  res.json({
    gridRows: GRID_ROWS,
    gridCols: GRID_COLS,
    viewRows: VIEW_ROWS,
    viewCols: VIEW_COLS,
    baseUrl: BASE_URL,
    oidc: getOidcConfig(BASE_URL),
  });
});

app.get('/api/auth/me', async (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  const user = await verifyToken(token);
  if (!user) {
    return res.status(200).json({ user: null });
  }
  res.json({ user });
});

app.get('/api/grid', async (req, res) => {
  const row = Math.max(0, Number(req.query.row) || 0);
  const col = Math.max(0, Number(req.query.col) || 0);
  const rows = Math.min(VIEW_ROWS, Number(req.query.rows) || VIEW_ROWS);
  const cols = Math.min(VIEW_COLS, Number(req.query.cols) || VIEW_COLS);
  if (row >= GRID_ROWS || col >= GRID_COLS) {
    return res.status(400).json({ error: 'Requested grid region is out of range.' });
  }

  const safeRows = Math.min(rows, GRID_ROWS - row);
  const safeCols = Math.min(cols, GRID_COLS - col);
  const cells = await gridStore.readRegion(row, col, safeRows, safeCols);
  res.json({ row, col, rows: safeRows, cols: safeCols, cells });
});

app.post('/api/logout', (req, res) => {
  res.clearCookie('demo_session');
  res.json({ ok: true });
});

createOidcRoutes(app, { BASE_URL, GRID_ROWS, GRID_COLS });
createSessionRoutes(app, { BASE_URL });

app.get('/auth/callback', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/oidc') || req.path.startsWith('/login')) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

function broadcastUpdate(payload) {
  const message = JSON.stringify({ type: 'update', payload });
  for (const ws of wss.clients) {
    if (ws.readyState === ws.OPEN) {
      ws.send(message);
    }
  }
}

await subscriber.subscribe('checkbox-updates', (message) => {
  try {
    const payload = JSON.parse(message);
    broadcastUpdate(payload);
  } catch (error) {
    console.error('Invalid pubsub message', error);
  }
});

wss.on('connection', async (socket, req) => {
  const url = new URL(req.url, `http://localhost`);
  const token = url.searchParams.get('token');
  const user = await verifyTokenOptional(token);
  socket.user = user;
  socket.id = crypto.randomUUID?.() || `${Date.now()}_${Math.random()}`;

  socket.send(JSON.stringify({ type: 'welcome', payload: { user: user ? { id: user.sub, name: user.name } : null } }));

  socket.on('message', async (rawMessage) => {
    try {
      const message = JSON.parse(rawMessage.toString());
      if (message.type === 'toggle') {
        if (!user) {
          socket.send(JSON.stringify({ type: 'error', payload: 'Authentication required to toggle checkboxes.' }));
          return;
        }

        if (message.index === undefined || typeof message.index !== 'number') {
          socket.send(JSON.stringify({ type: 'error', payload: 'Invalid checkbox index.' }));
          return;
        }

        const limitOk = await rateLimiter.consume(
          `rl:ws:${user.sub}:${Math.floor(Date.now() / 10000)}`,
          25,
          10
        );
        if (!limitOk) {
          socket.send(JSON.stringify({ type: 'error', payload: 'Too many toggle requests. Slow down.' }));
          return;
        }

        const index = message.index;
        if (index < 0 || index >= GRID_ROWS * GRID_COLS) {
          socket.send(JSON.stringify({ type: 'error', payload: 'Checkbox index out of range.' }));
          return;
        }

        const newValue = await gridStore.toggleBit(index);
        const row = Math.floor(index / GRID_COLS);
        const col = index % GRID_COLS;
        const payload = { index, value: newValue, row, col, user: { id: user.sub, name: user.name } };
        await publisher.publish('checkbox-updates', JSON.stringify(payload));
      }
    } catch (error) {
      socket.send(JSON.stringify({ type: 'error', payload: 'Malformed socket message.' }));
    }
  });
});

httpServer.listen(PORT, () => {
  console.log(`Server running at ${BASE_URL}`);
});
