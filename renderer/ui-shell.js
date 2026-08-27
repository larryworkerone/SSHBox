/* 左侧导航视图元数据（静态配置页统一 Header） */
const VIEW_META = {
  hosts: { title: '连接' },
  servers: {
    title: '服务器',
    desc: '集中管理你的服务器连接，支持连接、编辑与删除。',
    action: '+ 添加服务器',
  },
  keys: {
    title: '密钥',
    desc: '集中管理用于 SSH 身份验证的私钥。',
    action: '+ 导入私钥',
  },
  snippets: {
    title: '快捷指令',
    desc: '保存常用 Shell 命令，并一键发送到当前终端。',
    action: '+ 添加指令',
  },
  commands: {
    title: '常用命令',
    desc: '存放一键执行的常用 Shell 运维脚本。',
    action: '+ 添加命令',
  },
  'command-center': {
    title: '命令',
    desc: '内置常用命令与自定义快捷指令，一键发送到当前终端。',
    action: '+ 添加指令',
  },
  forwarding: {
    title: '端口转发',
    desc: '管理本地、远程和动态端口映射规则。',
    action: '+ 新建规则',
  },
  logs: {
    title: '历史',
    desc: '查看本机 SSH 连接与操作记录。',
    action: '清空日志',
  },
  settings: {
    title: '设置',
    desc: '偏好设置与数据管理。',
    action: '',
  },
};

/* 内置快捷指令 / 常用命令 */
const BUILTIN_SNIPPETS = [
  { name: '查看运行状态', command: 'uptime' },
  { name: '查看磁盘空间', command: 'df -h' },
  { name: '查看内存用量', command: 'free -h' },
  { name: '查看系统进程', command: 'ps aux' },
];
const BUILTIN_COMMANDS = [
  { name: '查看磁盘空间', command: 'df -h' },
  { name: '系统负载 TOP', command: 'top -b -n 1 | head -n 20' },
  { name: '查看容器列表', command: 'docker ps' },
];

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (m) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]
  ));
}

function switchView(viewName) {
  const validView = Object.prototype.hasOwnProperty.call(VIEW_META, viewName) ? viewName : 'hosts';
  document.querySelectorAll('.nav-item').forEach((item) => {
    const active = item.dataset.view === validView;
    item.classList.toggle('active', active);
    item.setAttribute('aria-current', active ? 'page' : 'false');
  });

  const secondaryView = document.getElementById('secondary-view');
  const emptyState = document.getElementById('empty-state');
  const terminalHost = document.getElementById('terminal-container');
  const isHostsView = validView === 'hosts';

  secondaryView.classList.toggle('hidden', isHostsView);
  if (terminalHost) {
    if (isHostsView) showWelcome(state.tabs.length === 0);
    else terminalHost.classList.add('hidden');
  }
  emptyState.classList.toggle('hidden', !isHostsView);

  document.body.dataset.activeView = validView;

  if (!isHostsView) renderManagementView(validView);
  updateSessionChrome();
}

/* --------------------------- 动态会话 / 静态配置视图 --------------------------- */

function updateSessionChrome() {
  const view = document.body.dataset.activeView || 'hosts';
  const modeTabs = document.getElementById('mode-tabs');
  const actionBar = document.querySelector('.action-bar');
  const topbar = document.querySelector('.topbar');
  if (modeTabs) modeTabs.classList.toggle('hidden', !(view === 'hosts' && state.tabs.length > 0));
  if (actionBar) actionBar.classList.toggle('hidden', view !== 'hosts');
  if (topbar) topbar.classList.toggle('hidden', view !== 'hosts');
}

function renderManagementView(view) {
  const meta = VIEW_META[view];
  const sec = document.getElementById('secondary-view');
  const searchable = view === 'snippets' || view === 'commands' || view === 'command-center';
  sec.innerHTML = `<section class="management-workspace" data-view-panel="${view}">
    <header class="management-topbar">
      <div><h1>${escHtml(meta.title)}</h1><p>${escHtml(meta.desc)}</p></div>
      <button class="btn primary management-action" type="button">${escHtml(meta.action)}</button>
    </header>
    <div class="management-content">
      ${searchable ? '<div class="management-toolbar"><input id="mgmt-search" type="search" placeholder="搜索指令…" aria-label="搜索指令"></div>' : ''}
      <div id="mgmt-body" class="mgmt-body"></div>
    </div>
  </section>`;

  const actionBtn = sec.querySelector('.management-action');
  if (view === 'keys') actionBtn.addEventListener('click', importKey);
  else if (view === 'servers') actionBtn.addEventListener('click', () => openDialog(null));
  else if (view === 'snippets' || view === 'commands' || view === 'command-center') actionBtn.addEventListener('click', () => openCmdDialog(view));
  else if (view === 'forwarding') actionBtn.addEventListener('click', () => openForwardDialog(null));
  else { actionBtn.disabled = true; actionBtn.title = '功能开发中'; }
  if (view === 'settings') actionBtn.style.display = 'none';

  if (view === 'keys') renderKeys();
  else if (view === 'servers') renderServersView();
  else if (view === 'settings') renderSettingsView();
  else if (view === 'snippets' || view === 'commands' || view === 'command-center') {
    const searchEl = document.getElementById('mgmt-search');
    if (searchEl) searchEl.addEventListener('input', () => renderCommands(view));
    if (view === 'command-center') {
      const mgmtContent = document.querySelector('.management-content');
      if (mgmtContent) mgmtContent.insertBefore(renderCommandCenterTabs(), mgmtContent.firstElementChild);
    }
    renderCommands(view === 'command-center' ? cmdView : view);
  } else if (view === 'forwarding') {
    renderForwards();
  } else {
    renderEmptyManagement(view);
  }
}

function renderEmptyManagement(view) {
  const body = document.getElementById('mgmt-body');
  body.innerHTML = `<div class="management-list">
    <div class="management-empty">
      <strong>暂无数据</strong>
      <span>这里暂时没有可显示的内容。</span>
    </div>
  </div>`;
}

/* --------------------------- 服务器管理 --------------------------- */

async function renderServersView() {
  const body = document.getElementById('mgmt-body');
  try { state.connections = await api.listConnections(); } catch (err) { /* ignore */ }
  const conns = state.connections || [];
  if (!conns.length) {
    body.innerHTML = `<div class="management-list">
      <div class="management-empty">
        <strong>尚未添加服务器</strong>
        <span>添加服务器后，可在此集中管理、一键连接。</span>
        <button class="btn primary secondary-action" type="button">添加服务器</button>
      </div>
    </div>`;
    body.querySelector('.secondary-action').addEventListener('click', () => openDialog(null));
    return;
  }
  body.innerHTML = `<div class="server-grid">${conns.map(serverCardHtml).join('')}</div>`;
  body.querySelectorAll('.server-card').forEach((card) => {
    const c = conns.find((x) => x.id === card.dataset.id);
    card.querySelector('.server-connect').addEventListener('click', () => connectConnection(c));
    card.querySelector('.server-edit').addEventListener('click', () => openDialog(c));
    card.querySelector('.server-delete').addEventListener('click', () => requestDelete(c.id));
  });
}

function serverCardHtml(c) {
  return `<div class="server-card" data-id="${escHtml(c.id)}">
    <div class="server-card-head">
      <span class="server-status" aria-hidden="true"></span>
      <span class="server-name" title="${escHtml(c.name)}">${escHtml(c.name)}</span>
      <span class="server-tag">${c.authType === 'key' ? '密钥' : '密码'}</span>
    </div>
    <div class="server-host">${escHtml(c.username)}@${escHtml(c.host)}:${escHtml(String(c.port || 22))}</div>
    <div class="server-card-actions">
      <button class="btn primary server-connect" type="button">连接</button>
      <button class="btn server-edit" type="button">编辑</button>
      <button class="btn danger server-delete" type="button">删除</button>
    </div>
  </div>`;
}

function renderSettingsView() {
  const body = document.getElementById('mgmt-body');
  body.innerHTML = `<div class="management-list">
    <div class="settings-list">
      <div class="settings-row"><span>应用版本</span><span>1.0.0</span></div>
      <div class="settings-row"><span>数据存储</span><span>本机（用户数据目录）</span></div>
      <div class="settings-row"><span>密码加密</span><span>系统钥匙串</span></div>
      <div class="settings-row"><span>主题</span><span>深色</span></div>
    </div>
    <div class="management-empty">
      <strong>更多设置即将推出</strong>
      <span>外观、终端字体、快捷键等偏好项正在开发中。</span>
    </div>
  </div>`;
}

/* --------------------------- 端口转发 --------------------------- */

let editingForwardId = null;

const FORWARD_TYPE_LABELS = { local: '本地转发', remote: '远程转发', dynamic: '动态转发' };

async function renderForwards() {
  const body = document.getElementById('mgmt-body');
  let fwds = [];
  try { fwds = await api.listForwards(); } catch (err) { /* ignore */ }
  if (!fwds.length) {
    body.innerHTML = `<div class="management-list">
      <div class="management-empty">
        <strong>暂无端口转发规则</strong>
        <span>创建规则后，连接对应主机时将自动建立隧道。</span>
        <button class="btn primary secondary-action" type="button">新建规则</button>
      </div>
    </div>`;
    body.querySelector('.secondary-action').addEventListener('click', () => openForwardDialog(null));
    return;
  }
  const conns = state.connections || [];
  body.innerHTML = `<div class="fwd-grid">${fwds.map((f) => forwardCardHtml(f, conns)).join('')}</div>`;
  body.querySelectorAll('.fwd-card').forEach((card) => {
    const f = fwds.find((x) => x.id === card.dataset.id);
    card.querySelector('.fwd-edit').addEventListener('click', () => openForwardDialog(f));
    card.querySelector('.fwd-delete').addEventListener('click', () => deleteForward(f.id));
    card.querySelector('.fwd-toggle').addEventListener('change', (e) => toggleForward(f.id, e.target.checked));
  });
}

function forwardCardHtml(f, conns) {
  const conn = conns.find((c) => c.id === f.connectionId);
  const connName = conn ? conn.name : '（未绑定）';
  const type = FORWARD_TYPE_LABELS[f.type] || f.type;
  let mapping;
  if (f.type === 'local') mapping = (f.localHost || '127.0.0.1') + ':' + f.localPort + ' → ' + f.remoteHost + ':' + f.remotePort;
  else if (f.type === 'remote') mapping = (f.remoteHost || '0.0.0.0') + ':' + f.remotePort + ' → ' + f.localHost + ':' + f.localPort;
  else mapping = 'SOCKS5 ' + (f.localHost || '127.0.0.1') + ':' + f.localPort;
  return `<div class="fwd-card" data-id="${escHtml(f.id)}">
    <div class="fwd-card-head">
      <span class="fwd-name" title="${escHtml(f.name)}">${escHtml(f.name)}</span>
      <label class="switch" title="启用/停用">
        <input class="fwd-toggle" type="checkbox" ${f.enabled ? 'checked' : ''}>
        <span class="switch-track"></span>
      </label>
    </div>
    <div class="fwd-type">${escHtml(type)}</div>
    <code class="fwd-mapping">${escHtml(mapping)}</code>
    <div class="fwd-conn">通过：${escHtml(connName)}</div>
    <div class="fwd-card-actions">
      <button class="btn fwd-edit" type="button">编辑</button>
      <button class="btn danger fwd-delete" type="button">删除</button>
    </div>
  </div>`;
}

function fillForwardConnections(selectedId) {
  const sel = document.getElementById('fwd-connection');
  const conns = state.connections || [];
  sel.innerHTML = conns.map((c) => `<option value="${escHtml(c.id)}" ${c.id === selectedId ? 'selected' : ''}>${escHtml(c.name)} (${escHtml(c.host)})</option>`).join('');
  if (!conns.length) sel.innerHTML = '<option value="">（暂无主机，请先在「终端连接」添加）</option>';
}

function syncForwardTypeFields() {
  const type = document.getElementById('fwd-type').value;
  document.getElementById('fwd-remote-fields').classList.toggle('hidden', type === 'dynamic');
  const hint = document.getElementById('fwd-hint');
  if (type === 'local') hint.textContent = '本地转发：本机端口 → 远程主机端口';
  else if (type === 'remote') hint.textContent = '远程转发：远程端口 → 本机端口';
  else hint.textContent = '动态转发(SOCKS)：本机端口作为 SOCKS 代理（暂不支持）';
}

function openForwardDialog(fwd) {
  editingForwardId = fwd ? fwd.id : null;
  fillForwardConnections(fwd ? fwd.connectionId : null);
  document.getElementById('fwd-dialog-title').textContent = fwd ? '编辑转发规则' : '新建转发规则';
  document.getElementById('fwd-name').value = fwd ? fwd.name : '';
  document.getElementById('fwd-type').value = fwd ? fwd.type : 'local';
  document.getElementById('fwd-local-host').value = fwd ? (fwd.localHost || '127.0.0.1') : '127.0.0.1';
  document.getElementById('fwd-local-port').value = fwd ? fwd.localPort : '';
  document.getElementById('fwd-remote-host').value = fwd ? (fwd.remoteHost || '') : '';
  document.getElementById('fwd-remote-port').value = fwd ? (fwd.remotePort || '') : '';
  syncForwardTypeFields();
  document.getElementById('fwd-dialog').showModal();
  document.getElementById('fwd-name').focus();
}

function closeForwardDialog() {
  document.getElementById('fwd-dialog').close();
}

async function saveForwardDialog() {
  const name = document.getElementById('fwd-name').value.trim();
  const type = document.getElementById('fwd-type').value;
  const connectionId = document.getElementById('fwd-connection').value;
  const localHost = document.getElementById('fwd-local-host').value.trim() || '127.0.0.1';
  const localPort = parseInt(document.getElementById('fwd-local-port').value, 10);
  const remoteHost = document.getElementById('fwd-remote-host').value.trim();
  const remotePort = parseInt(document.getElementById('fwd-remote-port').value, 10);
  if (!name) { alert('请填写规则名称'); return; }
  if (!connectionId) { alert('请选择要绑定的主机连接'); return; }
  if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) { alert('本地端口无效'); return; }
  if (type === 'local' && (!remoteHost || !Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535)) { alert('本地转发需填写有效的远程主机与端口'); return; }
  if (type === 'remote' && (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535)) { alert('远程端口无效'); return; }
  try {
    await api.saveForward({
      id: editingForwardId,
      name, type, connectionId, localHost, localPort,
      remoteHost: type === 'dynamic' ? null : remoteHost,
      remotePort: type === 'dynamic' ? null : remotePort,
    });
    closeForwardDialog();
    renderForwards();
    toast('转发规则已保存');
  } catch (err) { alert(err.message); }
}

async function deleteForward(id) {
  try { await api.deleteForward(id); toast('已删除规则'); } catch (err) { alert(err.message); }
  renderForwards();
}

async function toggleForward(id, enabled) {
  try { await api.toggleForward(id, enabled); toast(enabled ? '已启用转发' : '已停用转发'); } catch (err) { alert(err.message); }
}

/* --------------------------- 密钥管理 --------------------------- */

async function renderKeys() {
  const body = document.getElementById('mgmt-body');
  let keys = [];
  try { keys = await api.listKeys(); } catch (err) { /* ignore */ }
  if (!keys.length) {
    body.innerHTML = `<div class="management-list">
      <div class="management-empty">
        <strong>尚未导入私钥</strong>
        <span>添加本机私钥，连接主机时即可直接选用。</span>
        <button class="btn secondary-action" type="button">导入私钥文件</button>
      </div>
    </div>`;
    body.querySelector('.secondary-action').addEventListener('click', importKey);
    return;
  }
  body.innerHTML = `<div class="key-grid">${keys.map(keyCardHtml).join('')}</div>`;
  body.querySelectorAll('.key-card').forEach((card) => {
    const item = keys.find((k) => k.id === card.dataset.id);
    card.querySelector('.key-export').addEventListener('click', () => exportKey(item));
    card.querySelector('.key-delete').addEventListener('click', () => deleteKey(item.id));
  });
}

function keyCardHtml(k) {
  return `<div class="key-card" data-id="${escHtml(k.id)}">
    <div class="key-card-head"><span class="key-name" title="${escHtml(k.name)}">${escHtml(k.name)}</span><span class="key-algo">${escHtml(k.algo || '未知')}</span></div>
    <div class="key-fingerprint">${escHtml(k.fingerprint || '—')}</div>
    <div class="key-path" title="${escHtml(k.path)}">${escHtml(k.path)}</div>
    <div class="key-card-actions">
      <button class="btn key-export" type="button">导出</button>
      <button class="btn danger key-delete" type="button">删除</button>
    </div>
  </div>`;
}

async function importKey() {
  try {
    const result = await api.importKey();
    if (result === null) return; // 用户取消
    if (result && result.error) { alert(result.error); return; }
    if (result) toast('已导入私钥: ' + result.name);
  } catch (err) {
    alert(err.message);
  }
  renderKeys();
}

async function exportKey(k) {
  if (!k) return;
  try {
    await api.copyText(k.path);
    toast('已复制私钥路径到剪贴板');
  } catch (err) { alert(err.message); }
}

async function deleteKey(id) {
  try { await api.deleteKey(id); } catch (err) { alert(err.message); }
  renderKeys();
}

/* --------------------------- 快捷指令 / 常用命令 --------------------------- */

function allCommands(view) {
  const builtins = view === 'snippets' ? BUILTIN_SNIPPETS : BUILTIN_COMMANDS;
  let custom = [];
  try { custom = JSON.parse(localStorage.getItem('sshbox.' + view) || '[]') || []; } catch {}
  return [
    ...builtins.map((c) => ({ id: 'b-' + c.name, builtin: true, ...c })),
    ...custom.map((c) => ({ ...c, builtin: false })),
  ];
}

function readCmds(view) {
  try { return JSON.parse(localStorage.getItem('sshbox.' + view) || '[]') || []; } catch { return []; }
}

function writeCmds(view, list) {
  localStorage.setItem('sshbox.' + view, JSON.stringify(list));
}

function renderCommandCenterTabs() {
  const tabs = document.createElement('div');
  tabs.className = 'command-center-tabs';
  tabs.setAttribute('role', 'tablist');
  [['commands', '常用命令'], ['snippets', '自定义快捷指令']].forEach(([view, label]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'command-center-tab' + (cmdView === view ? ' active' : '');
    button.textContent = label;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(cmdView === view));
    button.addEventListener('click', () => {
      cmdView = view;
      renderCommands(view);
    });
    tabs.appendChild(button);
  });
  return tabs;
}

function renderCommands(view) {
  const kw = (document.getElementById('mgmt-search')?.value || '').trim().toLowerCase();
  const body = document.getElementById('mgmt-body');
  const items = allCommands(view).filter((c) => !kw || (c.name + ' ' + c.command).toLowerCase().includes(kw));
  if (!items.length) {
    body.innerHTML = `<div class="management-list">
      <div class="management-empty">
        <strong>${kw ? '没有匹配的指令' : '暂无指令'}</strong>
        <span>${kw ? '换个关键字试试。' : '点击右上角「+ 添加指令」保存常用命令。'}</span>
      </div>
    </div>`;
    return;
  }
  body.innerHTML = `<div class="cmd-grid">${items.map((c) => cmdCardHtml(c)).join('')}</div>`;
  body.querySelectorAll('.cmd-card').forEach((card) => {
    const item = items.find((c) => c.id === card.dataset.id);
    card.querySelector('.cmd-copy').addEventListener('click', () => copyCommand(item, view));
    card.querySelector('.cmd-send').addEventListener('click', () => sendCommand(item, view));
    if (!item.builtin) card.querySelector('.cmd-delete').addEventListener('click', () => deleteCommand(item.id, view));
  });
}

function cmdCardHtml(c) {
  return `<div class="cmd-card" data-id="${escHtml(c.id)}">
    <div class="cmd-card-head"><strong>${escHtml(c.name)}</strong>${c.builtin ? '<span class="cmd-builtin">内置</span>' : ''}</div>
    <code class="cmd-preview">${escHtml(c.command)}</code>
    <div class="cmd-card-actions">
      <button class="btn cmd-copy" type="button">复制</button>
      <button class="btn primary cmd-send" type="button">发送到终端</button>
      ${c.builtin ? '' : '<button class="btn danger cmd-delete" type="button">删除</button>'}
    </div>
  </div>`;
}

async function copyCommand(item, view) {
  if (!item) return;
  try { await api.copyText(item.command); toast('已复制到剪贴板'); } catch (err) { alert(err.message); }
}

function sendCommand(item, view) {
  if (!item) return;
  const tab = state.tabs.find((t) => t.sessionId === state.activeSessionId);
  if (!tab) { toast('请先建立 SSH 连接'); return; }
  api.sendData(tab.sessionId, item.command + '\r');
  toast('已发送到终端');
}

function openCmdDialog(view) {
  cmdView = view;
  document.getElementById('cmd-dialog-title').textContent = view === 'snippets' ? '新建自定义快捷指令' : '新建常用命令';
  document.getElementById('cmd-name').value = '';
  document.getElementById('cmd-command').value = '';
  document.getElementById('cmd-dialog').showModal();
  document.getElementById('cmd-name').focus();
}

function closeCmdDialog() {
  document.getElementById('cmd-dialog').close();
}

function saveCmdDialog() {
  const name = document.getElementById('cmd-name').value.trim();
  const command = document.getElementById('cmd-command').value.trim();
  if (!name || !command) { alert('请填写指令名称与命令内容'); return; }
  const list = readCmds(cmdView);
  list.push({ id: 'u-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), name, command });
  writeCmds(cmdView, list);
  closeCmdDialog();
  renderCommands(cmdView);
}

function deleteCommand(id, view) {
  writeCmds(view, readCmds(view).filter((c) => c.id !== id));
  renderCommands(view === 'command-center' ? cmdView : view);
}

let cmdView = 'commands';

/* --------------------------- 轻提示 --------------------------- */

let toastTimer = null;
function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

window.switchView = switchView;