'use strict';

/* globals Terminal, FitAddon */
const api = window.sshbox;

/* --------------------------- 状态 --------------------------- */

const state = {
  connections: [],
  selectedId: null,
  tabs: [], // { sessionId, name, connId, term, fit, status, container }
  activeSessionId: null,
  search: '',
};

const TERM_THEME = {
  background: '#0F131D',
  foreground: '#F3F4F6',
  cursor: '#00D2FF',
  cursorAccent: '#0F131D',
  selectionBackground: 'rgba(0, 210, 255, 0.3)',
  black: '#1E2640', red: '#EF4444', green: '#10B981', yellow: '#F59E0B',
  blue: '#0078FF', magenta: '#8B5CF6', cyan: '#00D2FF', white: '#F3F4F6',
  brightBlack: '#7d8ea8', brightRed: '#f87171', brightGreen: '#4ade80',
  brightYellow: '#facc15', brightBlue: '#93c5fd', brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9', brightWhite: '#ffffff',
};

function makeTerminal() {
  const term = new Terminal.Terminal({
    fontSize: 13,
    fontFamily: 'Menlo, Monaco, "Fira Code", Consolas, "Courier New", monospace',
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: 10000,
    theme: TERM_THEME,
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  return { term, fit };
}

/* --------------------------- 标签页 --------------------------- */

function addTab(name, connId) {
  const sessionId = crypto.randomUUID();
  const { term, fit } = makeTerminal();
  const tab = {
    sessionId,
    name,
    connId,
    term,
    fit,
    status: 'connecting',
    container: null,
    disposables: [],
    fitTimer: null,
    reconnectButton: null,
  };
  state.tabs.push(tab);

  const el = document.createElement('div');
  el.className = 'tab';
  el.innerHTML = `<span class="dot"></span><span class="t-name"></span><button class="t-close" title="关闭">✕</button>`;
  el.querySelector('.t-name').textContent = name;
  el.addEventListener('click', (e) => {
    if (e.target.classList.contains('t-close')) { closeTab(tab); return; }
    activateTab(tab);
  });
  document.getElementById('tabbar').appendChild(el);
  tab.el = el;

  tab.disposables.push(term.onData((d) => api.sendData(sessionId, d)));
  tab.disposables.push(term.onResize(({ cols, rows }) => {
    if (tab.status === 'connected') api.resize(sessionId, cols, rows);
  }));

  term.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown') return true;
    const modifier = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();

    if (modifier && key === 'k') {
      event.preventDefault();
      term.clear();
      return false;
    }

    if (modifier && key === 'f') {
      event.preventDefault();
      openFindOverlay(tab);
      return false;
    }

    if (modifier && key === 'c' && term.hasSelection()) {
      event.preventDefault();
      api.copyText(term.getSelection());
      return false;
    }

    if (modifier && key === 'v') {
      event.preventDefault();
      navigator.clipboard.readText().then((text) => {
        if (text && tab.status === 'connected') api.sendData(sessionId, text);
      }).catch(() => {});
      return false;
    }

    return true;
  });

  updateTabUI(tab);
  activateTab(tab);
  showWelcome(false);
  updateSessionChrome();
  return tab;
}

function updateTabUI(tab) {
  const dot = tab.el.querySelector('.dot');
  dot.className = 'dot' + (tab.status === 'connected' ? ' ok' : tab.status === 'error' || tab.status === 'closed' ? ' err' : '');
}

function activateTab(tab) {
  state.activeSessionId = tab.sessionId;
  state.tabs.forEach((t) => t.el.classList.toggle('active', t === tab));
  const host = document.getElementById('terminal-container');
  if (tab.container && tab.container.parentNode === host) {
    host.appendChild(tab.container); // move to front
  } else {
    tab.container = document.createElement('div');
    tab.container.style.cssText = 'height:100%;';
    host.appendChild(tab.container);
    tab.term.open(tab.container);
  }
  showWelcome(false);
  clearTimeout(tab.fitTimer);
  tab.fitTimer = setTimeout(() => {
    try {
      tab.fit.fit();
      if (tab.status === 'connected') api.resize(tab.sessionId, tab.term.cols, tab.term.rows);
    } catch {}
  }, 30);
  tab.term.focus();
}

function closeTab(tab) {
  api.disconnect(tab.sessionId);
  clearTimeout(tab.fitTimer);
  tab.disposables.forEach((disposable) => {
    try { disposable.dispose(); } catch {}
  });
  tab.disposables.length = 0;
  if (tab.reconnectButton) tab.reconnectButton.remove();
  const i = state.tabs.indexOf(tab);
  if (i >= 0) state.tabs.splice(i, 1);
  if (tab.el) tab.el.remove();
  try { tab.term.dispose(); } catch {}
  if (tab.container) tab.container.remove();
  updateSessionChrome();
  const rest = state.tabs;
  if (state.activeSessionId === tab.sessionId) {
    state.activeSessionId = rest.length ? rest[rest.length - 1].sessionId : null;
    if (state.activeSessionId) activateTab(rest[rest.length - 1]);
    else showWelcome(true);
  }
  updateStatus();
}

/* --------------------------- 连接列表 --------------------------- */

function selectConnection(id) {
  state.selectedId = id;
  document.querySelectorAll('.conn-item').forEach((item) => {
    item.classList.toggle('selected', item.dataset.id === id);
  });
  updateStatus();
}

function renderList(list = state.connections) {
  state.connections = Array.isArray(list) ? list : [];
  const box = document.getElementById('conn-list');
  const kw = state.search.trim().toLowerCase();
  const items = state.connections.filter((c) => {
    if (!kw) return true;
    return (c.name + ' ' + c.host + ' ' + c.username + ' ' + (c.keyPath || '')).toLowerCase().includes(kw);
  });
  document.getElementById('conn-count').textContent = items.length + ' / ' + state.connections.length;

  box.innerHTML = '';
  if (!items.length) return;
  items.forEach((c) => {
    const el = document.createElement('div');
    el.className = 'conn-item' + (c.id === state.selectedId ? ' selected' : '');
    el.dataset.id = c.id;
    el.innerHTML = `
      <div class="ci-head"><span class="ci-status"></span><div class="ci-name"></div><button class="ci-delete" data-id="${c.id}" type="button" title="删除连接" aria-label="删除连接">×</button></div>
      <div class="ci-meta"><span class="ci-userhost"></span><span class="tag"></span></div>`;
    el.querySelector('.ci-name').textContent = c.name;
    el.querySelector('.ci-userhost').textContent = c.username + '@' + c.host + ':' + c.port;
    el.querySelector('.tag').textContent = c.authType === 'key' ? '密钥' : '密码';
    const deleteBtn = el.querySelector('.ci-delete');
    deleteBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();
      const id = e.target.closest('[data-id]')?.dataset.id;
      if (id) {
        await api.deleteConnection(id);
        const newList = await api.listConnections();
        renderList(newList);
        if (!state.connections.find((item) => item.id === state.selectedId)) state.selectedId = null;
        updateStatus();
      }
    });
    el.addEventListener('click', () => selectConnection(c.id));
    el.addEventListener('dblclick', () => connectConnection(c));
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      api.showConnectionMenu(c.id);
    });
    box.appendChild(el);
  });
}

function renderRecent() {
  const box = document.getElementById('recent-list');
  if (!box) return;
  const recent = [...state.connections]
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 5);
  if (!recent.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = '<div class="recent-head">最近连接</div>' + recent.map((c) => `
    <button class="recent-item" type="button" data-id="${escHtml(c.id)}">
      <span class="recent-dot" aria-hidden="true"></span>
      <span class="recent-name">${escHtml(c.name)}</span>
      <span class="recent-meta">${escHtml(c.username)}@${escHtml(c.host)}</span>
    </button>`).join('');
  box.querySelectorAll('.recent-item').forEach((el) => {
    el.addEventListener('click', () => {
      const c = state.connections.find((x) => x.id === el.dataset.id);
      if (c) connectConnection(c);
    });
  });
}

async function refreshConnections() {
  state.connections = await api.listConnections();
  if (!state.connections.find((c) => c.id === state.selectedId)) state.selectedId = null;
  renderList();
  renderRecent();
  updateStatus();
}

/* --------------------------- 连接动作 --------------------------- */

async function connectConnection(conn) {
  const tab = addTab(conn.name, conn.id);
  tab.term.writeln('\x1b[90m正在连接 ' + conn.username + '@' + conn.host + ':' + (conn.port || 22) + ' …\x1b[0m');
  try {
    await api.connect({
      sessionId: tab.sessionId,
      connectionId: conn.id,
      cols: tab.term.cols,
      rows: tab.term.rows,
    });
  } catch (err) {
    tab.term.writeln('\x1b[31m连接失败: ' + err.message + '\x1b[0m');
    tab.status = 'error';
    updateTabUI(tab);
  }
}

async function reconnectTab(tab) {
  const conn = state.connections.find((item) => item.id === tab.connId);
  if (!conn || !tab.term) return;
  if (tab.reconnectButton) {
    tab.reconnectButton.remove();
    tab.reconnectButton = null;
  }
  tab.status = 'connecting';
  updateTabUI(tab);
  tab.term.writeln('\x1b[90m[SSHBox] Reconnecting…\x1b[0m');
  try {
    await api.connect({
      sessionId: tab.sessionId,
      connectionId: conn.id,
      cols: tab.term.cols,
      rows: tab.term.rows,
    });
  } catch (error) {
    tab.term.writeln('\x1b[31m[SSHBox] Reconnect failed: ' + error.message + '\x1b[0m');
    tab.status = 'error';
    updateTabUI(tab);
    showReconnect(tab);
  }
}

function showReconnect(tab) {
  if (!tab.container || tab.reconnectButton) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'terminal-reconnect';
  button.textContent = '重新连接';
  button.addEventListener('click', () => reconnectTab(tab));
  tab.container.appendChild(button);
  tab.reconnectButton = button;
}

/* --------------------------- 事件 --------------------------- */

const sshEventSubscriptionId = api.onEvent((ev) => {
  const tab = state.tabs.find((t) => t.sessionId === ev.sessionId);
  if (!tab || !tab.term) return;
  if (ev.type === 'data') {
    tab.term.write(ev.data);
  } else if (ev.type === 'ready') {
    if (tab.reconnectButton) {
      tab.reconnectButton.remove();
      tab.reconnectButton = null;
    }
    tab.status = 'connected';
    updateTabUI(tab);
    try { tab.fit.fit(); } catch {}
    tab.term.focus();
  } else if (ev.type === 'error') {
    tab.term.writeln('\x1b[31m[SSHBox] Connection error: ' + (ev.message || '未知错误') + '\x1b[0m');
    tab.status = 'error';
    updateTabUI(tab);
    showReconnect(tab);
  } else if (ev.type === 'exit') {
    tab.term.writeln('\x1b[90m[SSHBox] Connection closed.\x1b[0m');
    tab.status = 'closed';
    updateTabUI(tab);
    showReconnect(tab);
  }
});

/* --------------------------- 终端内查找 --------------------------- */

let findState = { tab: null, rows: [], idx: -1 };

function collectMatches(buffer, q) {
  const rows = [];
  for (let row = 0; row < buffer.length; row += 1) {
    const line = buffer.getLine(row)?.translateToString(true) || '';
    if (line.toLowerCase().includes(q)) rows.push(row);
  }
  return rows;
}

function openFindOverlay(tab) {
  findState = { tab, rows: [], idx: -1 };
  const overlay = document.getElementById('find-overlay');
  overlay.classList.remove('hidden');
  const input = document.getElementById('find-input');
  input.value = '';
  document.getElementById('find-count').textContent = '';
  input.focus();
}

function closeFindOverlay() {
  document.getElementById('find-overlay').classList.add('hidden');
  findState = { tab: null, rows: [], idx: -1 };
}

function findStep(dir) {
  if (!findState.tab || !findState.tab.term) return;
  const input = document.getElementById('find-input');
  const q = input.value.trim().toLowerCase();
  const countEl = document.getElementById('find-count');
  if (!q) { findState.rows = []; findState.idx = -1; countEl.textContent = ''; return; }
  const buffer = findState.tab.term.buffer.active;
  if (dir === 0 || findState.idx < 0 || findState.queryCache !== q) {
    findState.rows = collectMatches(buffer, q);
    findState.idx = -1;
    findState.queryCache = q;
  }
  if (!findState.rows.length) { findState.idx = -1; countEl.textContent = '0 / 0'; return; }
  if (dir === 0) findState.idx = 0;
  else if (findState.idx < 0) findState.idx = dir > 0 ? 0 : findState.rows.length - 1;
  else findState.idx = (findState.idx + dir + findState.rows.length) % findState.rows.length;
  const row = findState.rows[findState.idx];
  findState.tab.term.scrollToLine(row);
  countEl.textContent = (findState.idx + 1) + ' / ' + findState.rows.length;
}

/* --------------------------- 弹窗 --------------------------- */

const dialogEl = document.getElementById('conn-dialog');
const deleteDialogEl = document.getElementById('delete-dialog');
let editingId = null;
let deletingId = null;

function requestDelete(id) {
  if (!id) return;
  deletingId = id;
  deleteDialogEl.showModal();
}

async function deleteConnection(id) {
  if (!id) return;
  await api.deleteConnection(id);
  state.tabs.filter((tab) => tab.connId === id).forEach(closeTab);
  if (state.selectedId === id) state.selectedId = null;
  const connections = await api.listConnections();
  renderList(connections);
}

async function confirmDelete() {
  const id = deletingId;
  deletingId = null;
  deleteDialogEl.close();
  await deleteConnection(id);
  if (document.body.dataset.activeView === 'servers') renderServersView();
}

function parseQuickConnect(value) {
  const match = value.trim().match(/^(?:ssh\s+)?([^@\s]+)@([^\s]+?)(?:\s+-p\s+(\d+))?$/i);
  if (!match) throw new Error('格式示例：ssh user@host -p 22');
  return { username: match[1], host: match[2], port: Number(match[3] || 22) };
}

/* --------------------------- 单一输入入口：格式识别 + 临时连接 --------------------------- */

// 识别输入：完整 ssh 命令 → quick（临时连接）；仅主机名/IP → host（添加服务器）
function detectInputFormat(value) {
  const v = (value || '').trim();
  if (!v) return { type: 'empty' };
  if (/^(?:ssh\s+)?[^@\s]+@[^\s]+(?:\s+-p\s+\d+)?$/i.test(v)) {
    return { type: 'quick', parsed: parseQuickConnect(v) };
  }
  return { type: 'host', host: v };
}

let adhocContext = null; // { username, host, port }

function openAdhocDialog(parsed) {
  adhocContext = parsed;
  document.getElementById('adhoc-target').textContent = parsed.username + '@' + parsed.host + ':' + parsed.port;
  document.getElementById('adhoc-auth').value = 'password';
  document.getElementById('adhoc-pass').value = '';
  document.getElementById('adhoc-keypath').value = '';
  syncAdhocAuth();
  document.getElementById('adhoc-dialog').showModal();
  document.getElementById('adhoc-pass').focus();
}

function syncAdhocAuth() {
  const isKey = document.getElementById('adhoc-auth').value === 'key';
  document.getElementById('adhoc-password').classList.toggle('hidden', isKey);
  document.getElementById('adhoc-key').classList.toggle('hidden', !isKey);
}

async function confirmAdhoc() {
  const parsed = adhocContext;
  if (!parsed) return;
  const isKey = document.getElementById('adhoc-auth').value === 'key';
  const password = document.getElementById('adhoc-pass').value;
  const keyPath = document.getElementById('adhoc-keypath').value.trim();
  if (!isKey && !password) { alert('请输入密码'); return; }
  if (isKey && !keyPath) { alert('请选择私钥文件'); return; }
  document.getElementById('adhoc-dialog').close();

  const tab = addTab(parsed.username + '@' + parsed.host, null);
  tab.term.writeln('\x1b[90m正在连接 ' + parsed.username + '@' + parsed.host + ':' + parsed.port + ' …\x1b[0m');
  try {
    await api.connect({
      sessionId: tab.sessionId,
      host: parsed.host,
      port: parsed.port,
      username: parsed.username,
      authType: isKey ? 'key' : 'password',
      password: isKey ? undefined : password,
      keyPath: isKey ? keyPath : undefined,
      cols: tab.term.cols,
      rows: tab.term.rows,
    });
  } catch (err) {
    tab.term.writeln('\x1b[31m连接失败: ' + err.message + '\x1b[0m');
    tab.status = 'error';
    updateTabUI(tab);
  }
}

function buildFormPayload() {
  const isKey = document.getElementById('f-auth').value === 'key';
  return {
    id: editingId,
    name: document.getElementById('f-name').value,
    host: document.getElementById('f-host').value,
    port: parseInt(document.getElementById('f-port').value, 10),
    username: document.getElementById('f-user').value,
    authType: isKey ? 'key' : 'password',
    password: isKey ? null : document.getElementById('f-pass').value,
    keyPath: isKey ? document.getElementById('f-keypath').value : null,
    keyPassphrase: isKey ? document.getElementById('f-keypass').value : null,
  };
}

async function testFromDialog() {
  const btn = document.getElementById('btn-test');
  const original = btn.textContent;
  btn.textContent = '测试中…';
  btn.disabled = true;
  try {
    await api.testConnection(buildFormPayload());
    toast('连接测试成功');
  } catch (err) {
    toast('连接测试失败: ' + err.message);
  } finally {
    btn.textContent = original;
    btn.disabled = false;
  }
}

function openDialog(conn) {
  editingId = conn ? conn.id : null;
  document.getElementById('dialog-title').textContent = conn ? '编辑连接' : '新建连接';
  document.getElementById('f-name').value = conn ? conn.name : '';
  document.getElementById('f-host').value = conn ? conn.host : '';
  document.getElementById('f-port').value = conn ? conn.port : 22;
  document.getElementById('f-user').value = conn ? conn.username : '';
  document.getElementById('f-auth').value = conn ? conn.authType : 'password';
  document.getElementById('f-pass').value = '';
  document.getElementById('f-keypath').value = conn && conn.authType === 'key' ? (conn.keyPath || '') : '';
  document.getElementById('f-keypass').value = '';
  document.getElementById('pass-hint').textContent = conn && conn.hasPassword ? '已保存，留空表示不修改' : '';
  document.getElementById('keypass-hint').textContent = conn && conn.hasKeyPassphrase ? '已保存，留空表示不修改' : '';
  syncAuthFields();
  dialogEl.showModal();
  document.getElementById('f-host').focus();
}

function closeDialog() { dialogEl.close(); }

function syncAuthFields() {
  const isKey = document.getElementById('f-auth').value === 'key';
  document.getElementById('auth-password').classList.toggle('hidden', isKey);
  document.getElementById('auth-key').classList.toggle('hidden', !isKey);
}

async function saveFromDialog() {
  const payload = buildFormPayload();
  try {
    await api.saveConnection(payload);
    closeDialog();
    await refreshConnections();
    if (document.body.dataset.activeView === 'servers') renderServersView();
  } catch (err) {
    alert(err.message);
  }
}

/* --------------------------- 状态栏 --------------------------- */

function updateStatus() {
  const conn = state.connections.find((c) => c.id === state.selectedId);
  const left = document.getElementById('status-left');
  const right = document.getElementById('status-right');
  left.textContent = conn ? `当前服务器: ${conn.name} (${conn.username}@${conn.host}:${conn.port})` : '就绪';
  right.textContent = `${state.tabs.length} 个会话 · 数据仅存本机`;
}

/* --------------------------- 布局 --------------------------- */

function showWelcome(show) {
  const empty = document.getElementById('empty-state');
  const term = document.getElementById('terminal-container');
  const host = document.getElementById('terminal-host');
  if (empty) empty.classList.toggle('hidden', !show);
  if (term) term.classList.toggle('hidden', show);
  if (host) host.classList.toggle('hidden', show);
}

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const tab = state.tabs.find((t) => t.sessionId === state.activeSessionId);
    if (tab) {
      try {
        tab.fit.fit();
        if (tab.status === 'connected') api.resize(tab.sessionId, tab.term.cols, tab.term.rows);
      } catch {}
    }
  }, 120);
});

window.addEventListener('beforeunload', () => {
  clearTimeout(resizeTimer);
  api.offEvent(sshEventSubscriptionId);
  [...state.tabs].forEach(closeTab);
});

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); openDialog(null); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f' && !state.activeSessionId) { e.preventDefault(); document.getElementById('search').focus(); }
  if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedId && !dialogEl.open && !deleteDialogEl.open) {
    const target = e.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return;
    e.preventDefault();
    requestDelete(state.selectedId);
  }
  if (e.key === 'Escape' && dialogEl.open) closeDialog();
});

/* --------------------------- 初始化 --------------------------- */

function init() {

  document.querySelectorAll('.nav-item[data-view]').forEach((item) => {
    item.addEventListener('click', () => switchView(item.dataset.view));
  });
  switchView('hosts');

  document.querySelectorAll('.workspace-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.workspace-tab').forEach((item) => item.classList.remove('active'));
      tab.classList.add('active');
    });
  });

  document.getElementById('btn-quick-add').addEventListener('click', () => openDialog(null));

  let searchTimer = null;
  document.getElementById('search').addEventListener('input', (e) => {
    state.search = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderList, 120);
  });

  document.getElementById('f-auth').addEventListener('change', syncAuthFields);
  document.getElementById('btn-cancel').addEventListener('click', closeDialog);
  document.getElementById('btn-save').addEventListener('click', saveFromDialog);
  document.getElementById('btn-test').addEventListener('click', testFromDialog);
  document.getElementById('btn-delete-cancel').addEventListener('click', () => { deletingId = null; deleteDialogEl.close(); });
  document.getElementById('btn-delete-confirm').addEventListener('click', confirmDelete);
  // 单一输入入口：识别格式 → 临时连接 或 添加服务器
  const hostInput = document.getElementById('create-host-input');
  const hostSubmit = document.getElementById('create-host-submit');
  hostInput.addEventListener('input', () => {
    const fmt = detectInputFormat(hostInput.value);
    hostSubmit.textContent = fmt.type === 'host' ? '添加服务器' : '连接';
  });
  document.getElementById('create-host-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const fmt = detectInputFormat(hostInput.value);
    if (fmt.type === 'quick') {
      openAdhocDialog(fmt.parsed);
    } else if (fmt.type === 'host') {
      openDialog(null);
      document.getElementById('f-host').value = fmt.host;
      document.getElementById('f-name').value = fmt.host;
    }
  });

  // 临时连接对话框
  document.getElementById('adhoc-auth').addEventListener('change', syncAdhocAuth);
  document.getElementById('adhoc-cancel').addEventListener('click', () => document.getElementById('adhoc-dialog').close());
  document.getElementById('adhoc-connect').addEventListener('click', confirmAdhoc);
  document.getElementById('adhoc-browse').addEventListener('click', async () => {
    const p = await api.pickKey();
    if (p) document.getElementById('adhoc-keypath').value = p;
  });
  document.getElementById('shortcut-hint').textContent = navigator.platform.includes('Mac') ? '⌘N 新建 · ⌘F 搜索 · 选中服务器后 Delete 删除' : 'Ctrl+N 新建 · Ctrl+F 搜索 · 选中服务器后 Delete 删除';
  api.onConnectionAction(({ action, id }) => {
    const conn = state.connections.find((item) => item.id === id);
    if (!conn) return;
    if (action === 'connect') connectConnection(conn);
    if (action === 'edit') openDialog(conn);
    if (action === 'delete') requestDelete(id);
  });
  const findInput = document.getElementById('find-input');
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape') { e.preventDefault(); closeFindOverlay(); }
  });
  findInput.addEventListener('input', () => findStep(0));
  document.getElementById('find-close').addEventListener('click', closeFindOverlay);

  document.getElementById('btn-browse').addEventListener('click', async () => {
    const p = await api.pickKey();
    if (p) document.getElementById('f-keypath').value = p;
  });

  document.getElementById('btn-cmd-cancel').addEventListener('click', closeCmdDialog);
  document.getElementById('btn-cmd-save').addEventListener('click', saveCmdDialog);
  document.getElementById('cmd-dialog').addEventListener('close', () => {});

  // 端口转发对话框
  document.getElementById('fwd-type').addEventListener('change', syncForwardTypeFields);
  document.getElementById('btn-fwd-cancel').addEventListener('click', closeForwardDialog);
  document.getElementById('btn-fwd-save').addEventListener('click', saveForwardDialog);
  document.getElementById('cmd-command').addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'enter') saveCmdDialog();
  });

  // 双击空白区域时清空选中（可选）
  refreshConnections();
}

document.addEventListener('DOMContentLoaded', init);