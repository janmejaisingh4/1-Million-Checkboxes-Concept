const loginBtn = document.getElementById('loginBtn');
const logoutBtn = document.getElementById('logoutBtn');
const rowInput = document.getElementById('rowInput');
const colInput = document.getElementById('colInput');
const loadGrid = document.getElementById('loadGrid');
const message = document.getElementById('message');
const userLabel = document.getElementById('userLabel');
const viewLabel = document.getElementById('viewLabel');
const gridElement = document.getElementById('grid');

let config = null;
let currentUser = null;
let accessToken = localStorage.getItem('access_token');
let socket = null;
let region = { row: 0, col: 0, rows: 0, cols: 0 };
let visibleMap = new Map();

function showMessage(text, type = 'info') {
  message.textContent = text;
  message.dataset.type = type;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const error = await response.text();
    throw new Error(error || response.statusText);
  }
  return response.json();
}

async function loadConfig() {
  config = await fetchJson('/api/config');
  region.rows = config.viewRows;
  region.cols = config.viewCols;
  viewLabel.textContent = `Viewing ${config.viewRows}×${config.viewCols} region of ${config.gridRows}×${config.gridCols}`;
}

function buildOidcAuthorizeUrl() {
  const oidc = config.oidc;
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: 'checkbox-client',
    redirect_uri: `${window.location.origin}/auth/callback`,
    scope: 'openid profile email',
    state: 'demo-state',
  });
  return `${oidc.authorization_endpoint}?${params.toString()}`;
}

async function loadUser() {
  if (!accessToken) {
    currentUser = null;
    return;
  }
  try {
    const data = await fetchJson('/api/auth/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    currentUser = data.user;
  } catch {
    accessToken = null;
    localStorage.removeItem('access_token');
    currentUser = null;
  }
}

function renderControls() {
  if (currentUser) {
    userLabel.textContent = `Logged in as ${currentUser.name}`;
    loginBtn.style.display = 'none';
    logoutBtn.style.display = 'inline-block';
  } else {
    userLabel.textContent = 'Anonymous viewer';
    loginBtn.style.display = 'inline-block';
    logoutBtn.style.display = 'none';
  }
}

function updateGridView(cells) {
  gridElement.style.gridTemplateColumns = `repeat(${region.cols}, 1.2rem)`;
  gridElement.innerHTML = '';
  visibleMap.clear();

  cells.forEach((rowCells, rowIndex) => {
    rowCells.forEach((value, colIndex) => {
      const index = (region.row + rowIndex) * config.gridCols + region.col + colIndex;
      const wrapper = document.createElement('label');
      wrapper.className = 'grid-cell';
      wrapper.title = `R${region.row + rowIndex} C${region.col + colIndex}`;
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = Boolean(value);
      checkbox.disabled = !currentUser;
      checkbox.dataset.index = index;
      checkbox.addEventListener('change', () => handleToggle(index));
      const span = document.createElement('span');
      span.textContent = '';
      wrapper.append(checkbox, span);
      gridElement.append(wrapper);
      visibleMap.set(index, checkbox);
    });
  });
}

async function fetchGridRegion(row, col) {
  showMessage('Loading grid region...');
  const data = await fetchJson(`/api/grid?row=${row}&col=${col}&rows=${region.rows}&cols=${region.cols}`);
  region.row = data.row;
  region.col = data.col;
  updateGridView(data.cells);
  showMessage(`Loaded region row ${region.row} col ${region.col}`, 'success');
}

function connectSocket() {
  if (socket) {
    socket.close();
  }
  const tokenQuery = accessToken ? `?token=${encodeURIComponent(accessToken)}` : '';
  socket = new WebSocket(`${window.location.origin.replace(/^http/, 'ws')}/ws${tokenQuery}`);

  socket.addEventListener('open', () => showMessage('WebSocket connected', 'success'));
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.type === 'update') {
      const payload = message.payload;
      const checkbox = visibleMap.get(payload.index);
      if (checkbox) {
        checkbox.checked = Boolean(payload.value);
      }
    }
    if (message.type === 'error') {
      showMessage(message.payload, 'error');
    }
  });
  socket.addEventListener('close', () => showMessage('WebSocket disconnected', 'error'));
}

async function handleToggle(index) {
  if (!currentUser) {
    showMessage('Login required to toggle checkboxes', 'error');
    return;
  }
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    showMessage('WebSocket is not connected', 'error');
    return;
  }
  socket.send(JSON.stringify({ type: 'toggle', index }));
}

logoutBtn.addEventListener('click', async () => {
  await fetchJson('/api/logout', { method: 'POST' });
  accessToken = null;
  localStorage.removeItem('access_token');
  await loadUser();
  renderControls();
  await fetchGridRegion(region.row, region.col);
  connectSocket();
});

loginBtn.addEventListener('click', () => {
  window.location.href = buildOidcAuthorizeUrl();
});

loadGrid.addEventListener('click', async () => {
  const row = Math.max(0, Math.min(config.gridRows - region.rows, Number(rowInput.value) || 0));
  const col = Math.max(0, Math.min(config.gridCols - region.cols, Number(colInput.value) || 0));
  await fetchGridRegion(row, col);
});

async function processCallback() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  if (!code) return;
  try {
    const tokenResponse = await fetchJson('/oidc/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code,
        redirect_uri: `${window.location.origin}/auth/callback`,
        client_id: 'checkbox-client',
        client_secret: 'checkbox-secret',
      }),
    });
    accessToken = tokenResponse.access_token;
    localStorage.setItem('access_token', accessToken);
    url.searchParams.delete('code');
    url.searchParams.delete('state');
    window.history.replaceState({}, '', url.pathname);
  } catch (error) {
    showMessage('Login failed: ' + error.message, 'error');
  }
}

async function init() {
  await loadConfig();
  await processCallback();
  await loadUser();
  renderControls();
  await fetchGridRegion(0, 0);
  connectSocket();
}

init().catch((error) => {
  console.error(error);
  showMessage('App init failed: ' + error.message, 'error');
});
