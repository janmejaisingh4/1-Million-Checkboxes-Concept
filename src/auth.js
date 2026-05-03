import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';

const JWT_SECRET = process.env.JWT_SECRET || 'demo-super-secret';
const SESSION_SECRET = process.env.SESSION_SECRET || 'demo-session-secret';
const OIDC_ISSUER = process.env.BASE_URL || 'http://localhost:3000';
const CLIENTS = new Map([
  [process.env.OIDC_CLIENT_ID || 'checkbox-client', {
    clientSecret: process.env.OIDC_CLIENT_SECRET || 'checkbox-secret',
    redirectUris: [process.env.BASE_URL ? `${process.env.BASE_URL}/auth/callback` : 'http://localhost:3000/auth/callback'],
  }],
]);

const users = new Map([
  ['alice@example.com', { id: 'user-alice', email: 'alice@example.com', password: 'password123', name: 'Alice Demo' }],
  ['bob@example.com', { id: 'user-bob', email: 'bob@example.com', password: 'password456', name: 'Bob Demo' }],
]);
const sessions = new Map();
const authCodes = new Map();

function signJwt(payload, expiresIn = '15m') {
  return jwt.sign(payload, JWT_SECRET, { expiresIn });
}

export async function verifyToken(token) {
  if (!token) return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

export async function verifyTokenOptional(token) {
  return verifyToken(token);
}

export function findUserBySession(sessionId) {
  if (!sessionId) return null;
  const session = sessions.get(sessionId);
  if (!session || session.expiresAt < Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return users.get(session.userEmail) || null;
}

export function getUserFromRequest(req) {
  const sessionId = req.cookies?.demo_session;
  return findUserBySession(sessionId);
}

export function getOidcConfig(baseUrl) {
  return {
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/oidc/authorize`,
    token_endpoint: `${baseUrl}/oidc/token`,
    userinfo_endpoint: `${baseUrl}/oidc/userinfo`,
    jwks_uri: `${baseUrl}/oidc/jwks`,
    response_types_supported: ['code'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['HS256'],
    scopes_supported: ['openid', 'profile', 'email'],
  };
}

export function createSessionRoutes(app, { BASE_URL }) {
  app.get('/login', (req, res) => {
    const returnTo = req.query.returnTo || '/';
    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Login</title>
  <style>body{font-family:sans-serif;padding:32px;}form{max-width:360px;}label{display:block;margin:12px 0 4px;}input{width:100%;padding:8px;}button{margin-top:16px;padding:10px 14px;}</style>
</head>
<body>
  <h1>Demo OIDC Login</h1>
  <form method="POST" action="/login?returnTo=${encodeURIComponent(returnTo)}">
    <label>Email</label>
    <input name="email" value="alice@example.com" />
    <label>Password</label>
    <input name="password" type="password" value="password123" />
    <button type="submit">Sign in</button>
  </form>
  <p>Use <strong>alice@example.com</strong> / <strong>password123</strong> or <strong>bob@example.com</strong> / <strong>password456</strong>.</p>
</body>
</html>`);
  });

  app.post('/login', (req, res) => {
    const { email, password } = req.body;
    const returnTo = req.query.returnTo || '/';
    const user = users.get(email);
    if (!user || user.password !== password) {
      return res.status(401).send('Invalid credentials');
    }
    const sessionId = randomUUID();
    sessions.set(sessionId, { userEmail: email, expiresAt: Date.now() + 1000 * 60 * 60 });
    res.cookie('demo_session', sessionId, { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 });
    return res.redirect(returnTo);
  });
}

export function createOidcRoutes(app, { BASE_URL }) {
  app.get('/oidc/.well-known/openid-configuration', (req, res) => {
    res.json(getOidcConfig(BASE_URL));
  });

  app.get('/oidc/jwks', (req, res) => {
    res.json({
      keys: [
        {
          kty: 'oct',
          alg: 'HS256',
          k: Buffer.from(JWT_SECRET).toString('base64'),
          kid: 'demo-key',
        },
      ],
    });
  });

  app.get('/oidc/authorize', (req, res) => {
    const { response_type, client_id, redirect_uri, scope, state } = req.query;
    if (response_type !== 'code' || !client_id || !redirect_uri) {
      return res.status(400).send('Invalid authorization request');
    }
    const client = CLIENTS.get(client_id);
    if (!client || !client.redirectUris.includes(redirect_uri)) {
      return res.status(400).send('Invalid client or redirect URI');
    }

    const user = getUserFromRequest(req);
    if (!user) {
      return res.redirect(`/login?returnTo=${encodeURIComponent(req.originalUrl)}`);
    }

    const code = randomUUID();
    authCodes.set(code, {
      clientId: client_id,
      redirectUri: redirect_uri,
      userId: user.id,
      scope: scope || 'openid profile email',
      expiresAt: Date.now() + 1000 * 60,
    });
    const url = new URL(redirect_uri);
    url.searchParams.set('code', code);
    if (state) url.searchParams.set('state', state);
    res.redirect(url.toString());
  });

  app.post('/oidc/token', (req, res) => {
    const { grant_type, code, redirect_uri, client_id, client_secret } = req.body;
    if (grant_type !== 'authorization_code' || !code || !redirect_uri || !client_id || !client_secret) {
      return res.status(400).json({ error: 'invalid_request' });
    }
    const client = CLIENTS.get(client_id);
    if (!client || client.clientSecret !== client_secret || !client.redirectUris.includes(redirect_uri)) {
      return res.status(400).json({ error: 'invalid_client' });
    }
    const authCode = authCodes.get(code);
    if (!authCode || authCode.clientId !== client_id || authCode.redirectUri !== redirect_uri || authCode.expiresAt < Date.now()) {
      return res.status(400).json({ error: 'invalid_grant' });
    }
    authCodes.delete(code);

    const user = Array.from(users.values()).find((item) => item.id === authCode.userId);
    if (!user) {
      return res.status(400).json({ error: 'invalid_grant' });
    }

    const accessToken = signJwt({ sub: user.id, name: user.name, email: user.email, aud: client_id, iss: OIDC_ISSUER }, '15m');
    const idToken = signJwt({ sub: user.id, name: user.name, email: user.email, aud: client_id, iss: OIDC_ISSUER }, '15m');
    return res.json({
      access_token: accessToken,
      id_token: idToken,
      token_type: 'Bearer',
      expires_in: 900,
    });
  });

  app.get('/oidc/userinfo', async (req, res) => {
    const auth = req.headers.authorization;
    const token = auth?.split(' ')[1];
    const payload = await verifyToken(token);
    if (!payload) {
      return res.status(401).json({ error: 'invalid_token' });
    }
    res.json({ sub: payload.sub, name: payload.name, email: payload.email });
  });
}
