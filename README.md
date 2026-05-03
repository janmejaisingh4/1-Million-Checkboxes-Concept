# 1 Million Checkboxes

A demo real-time checkbox grid using Node.js, Express, native WebSockets, Redis state storage and Pub/Sub, plus a local OIDC-style login flow.

## Project Overview

This application simulates a large checkbox matrix with a Redis bitmap backend. The frontend loads a visible viewport slice and applies real-time updates from other users through WebSockets.

## Tech Stack

- Node.js
- Express
- WebSockets (`ws`)
- Redis for bitmap state and Pub/Sub
- Custom OIDC/OAuth2-style authentication
- Vanilla HTML, CSS, JavaScript

## Features Implemented

- Authenticated user login with demo OIDC authorization code flow
- Anonymous read-only viewing
- Real-time checkbox updates via Redis Pub/Sub and WebSockets
- Redis bitmap storage for compact checkbox state
- Custom rate limiting for WebSocket toggle actions
- Visible viewport slice of a large matrix (default 32×64)
- Clean separation of auth, Redis, grid, and rate-limiter logic

## How to Run Locally

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and adjust values if needed.

3. Start Redis locally or configure `REDIS_URL`.

4. Start the server:

   ```bash
   npm start
   ```

5. Open `http://localhost:3000`.

## Environment Variables

- `PORT` - server port
- `BASE_URL` - base URL for OIDC endpoints
- `REDIS_URL` - Redis connection string
- `JWT_SECRET` - JWT signing secret
- `SESSION_SECRET` - session cookie secret
- `OIDC_CLIENT_ID` - demo client ID
- `OIDC_CLIENT_SECRET` - demo client secret
- `GRID_ROWS` - total grid height
- `GRID_COLS` - total grid width
- `VIEW_ROWS` - default viewport rows
- `VIEW_COLS` - default viewport columns

## Redis Setup

Install Redis locally and start it with the default port:

```bash
redis-server
```

The app stores all checkbox state in a Redis bitmap key `checkbox:bitmap`, and it uses Redis Pub/Sub channel `checkbox-updates` for real-time broadcasts.

## Auth Flow Explanation

- The frontend uses a demo OIDC authorization flow.
- Clicking login redirects the user to `/oidc/authorize`.
- The server authenticates the user via a demo login form, issues an auth code, and redirects back to `/auth/callback`.
- The browser exchanges the code for an access token via `/oidc/token`.
- The access token is stored locally and used for WebSocket authentication and protected API calls.

## WebSocket Flow Explanation

- The client connects to `/ws` and includes `token` in the query string.
- The server verifies the token and accepts the socket.
- When a user toggles a checkbox, the client sends a `toggle` socket event.
- The server updates the Redis bitmap and publishes the update to `checkbox-updates`.
- All server instances subscribed to that channel broadcast the update to connected clients.

## Rate Limiting Logic Explanation

- Rate limiting is implemented without external packages.
- WebSocket toggle actions are throttled by Redis counter key windows.
- The server counts toggle events per user in 10-second windows and rejects spammy activity.

## Notes

- The visible region is a viewport into the full grid, demonstrating state management for a large dataset.
- Anonymous users can view the grid but cannot toggle checkboxes.
- The demo login supports two users:
  - `alice@example.com` / `password123`
  - `bob@example.com` / `password456`
