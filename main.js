'use strict';

const { app, BrowserWindow, ipcMain, safeStorage, dialog, Menu, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { connectSSH } = require('./ssh/client');
const net = require('net');
const sshUtils = require('ssh2').utils;

const SMOKE = process.argv.includes('--smoke');

// 自动化测试模式下,把 userData 重定向到系统临时目录（源码工程内或 asar 内均不可靠）
if (SMOKE) {
  const os = require('os');
  app.setPath('userData', path.join(os.tmpdir(), 'sshbox-smoke-data'));
}

let win = null;
const sessions = new Map(); // sessionId -> { client, stream, connectionId }
const tunnels = new Map(); // sessionId -> Map<forwardId, { kind, server?, unforward? }>

/* ------------------------- 本地存储 ------------------------- */

function connFile() {
  return path.join(app.getPath('userData'), 'connections.json');
}

function readConnections() {
  try {
    const raw = JSON.parse(fs.readFileSync(connFile(), 'utf8'));
    return Array.isArray(raw.connections) ? raw.connections : [];
  } catch {
    return [];
  }
}

function writeConnections(list) {
  fs.mkdirSync(path.dirname(connFile()), { recursive: true });
  const tmp = connFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ connections: list }, null, 2));
  fs.renameSync(tmp, connFile());
}

function keysFile() {
  return path.join(app.getPath('userData'), 'keys.json');
}

function readKeys() {
  try {
    const raw = JSON.parse(fs.readFileSync(keysFile(), 'utf8'));
    return Array.isArray(raw.keys) ? raw.keys : [];
  } catch {
    return [];
  }
}

function writeKeys(list) {
  fs.mkdirSync(path.dirname(keysFile()), { recursive: true });
  const tmp = keysFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ keys: list }, null, 2));
  fs.renameSync(tmp, keysFile());
}

function forwardsFile() {
  return path.join(app.getPath('userData'), 'forwards.json');
}

function readForwards() {
  try {
    const raw = JSON.parse(fs.readFileSync(forwardsFile(), 'utf8'));
    return Array.isArray(raw.forwards) ? raw.forwards : [];
  } catch {
    return [];
  }
}

function writeForwards(list) {
  fs.mkdirSync(path.dirname(forwardsFile()), { recursive: true });
  const tmp = forwardsFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ forwards: list }, null, 2));
  fs.renameSync(tmp, forwardsFile());
}

/* ------------------------- 已知主机与主机密钥校验 ------------------------- */

function knownHostsFile() {
  return path.join(app.getPath('userData'), 'known_hosts.json');
}

function readKnownHosts() {
  try {
    const raw = JSON.parse(fs.readFileSync(knownHostsFile(), 'utf8'));
    return Array.isArray(raw.hosts) ? raw.hosts : [];
  } catch {
    return [];
  }
}

function writeKnownHosts(list) {
  fs.mkdirSync(path.dirname(knownHostsFile()), { recursive: true });
  const tmp = knownHostsFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ hosts: list }, null, 2));
  fs.renameSync(tmp, knownHostsFile());
}

function hostKeyId(host, port) {
  return String(host) + ':' + (Number(port) || 22);
}

/** 从 ssh2 hostVerifier 传入的 key 对象计算 SHA256 指纹（与 ssh-keygen -lf 一致）。 */
function hostKeyFingerprint(key) {
  try {
    if (typeof key.getFingerprintHash === 'function') return key.getFingerprintHash('sha256');
  } catch {}
  try {
    if (typeof key.getFingerprint === 'function') return key.getFingerprint();
  } catch {}
  try {
    const pem = key.getPublicPEM();
    const parsed = sshUtils.parseKey(pem);
    const k = Array.isArray(parsed) ? parsed[0] : parsed;
    const pub = k && typeof k.getPublicSSH === 'function' ? k.getPublicSSH() : null;
    if (pub) return 'SHA256:' + crypto.createHash('sha256').update(pub).digest('base64').replace(/=+$/, '');
  } catch {}
  return String(key);
}

/**
 * ssh2 hostVerifier 实现：
 *  - 已知主机：比对指纹，一致则放行，不一致视为中间人攻击直接断开并发送 mismatch 事件
 *  - 首次连接：弹原生对话框让用户确认指纹，确认后写入 known_hosts 再放行
 */
function verifyHostKey(host, port, key, verify) {
  try {
    const id = hostKeyId(host, port);
    const fp = hostKeyFingerprint(key);
    const list = readKnownHosts();
    const entry = list.find((h) => h.id === id);
    if (entry) {
      if (entry.fingerprint === fp) { verify(true); return; }
      // 指纹不匹配：拒绝连接（潜在中间人攻击）
      sendEvent(null, 'host-key-mismatch', { id, expected: entry.fingerprint, actual: fp });
      verify(false);
      return;
    }
    // 首次连接：让用户在原生对话框中确认指纹
    const options = {
      type: 'question',
      buttons: ['信任并连接', '取消'],
      defaultId: 0,
      cancelId: 1,
      title: 'SSHBox - 首次连接确认',
      message: '无法确认主机 ' + id + ' 的真实性（首次连接）',
      detail: '主机密钥指纹：\nSHA256: ' + fp + '\n\n请与目标服务器管理员核对指纹后再信任。',
    };
    const box = win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
    box.then(({ response }) => {
      if (response === 0) {
        list.push({ id, host, port: Number(port) || 22, fingerprint: fp, addedAt: Date.now() });
        writeKnownHosts(list);
        verify(true);
      } else {
        verify(false);
      }
    }).catch(() => verify(false));
  } catch (err) {
    verify(false);
  }
}

const KEY_TYPE_LABELS = {
  'ssh-ed25519': 'ED25519',
  'ssh-rsa': 'RSA',
  'ssh-dss': 'DSA',
  'ecdsa-sha2-nistp256': 'ECDSA',
};

/** 解析私钥文件：识别算法类型并计算 SHA256 指纹（与 ssh-keygen -lf 一致）。 */
function analyzeKeyFile(filePath) {
  const data = fs.readFileSync(filePath);
  const name = path.basename(filePath);
  const head = data.toString('utf8', 0, 400);
  const headerAlgo = /BEGIN OPENSSH PRIVATE KEY/.test(head) ? 'ED25519' : /BEGIN RSA PRIVATE KEY/.test(head) ? 'RSA' : /BEGIN EC PRIVATE KEY/.test(head) ? 'EC' : null;
  try {
    const parsed = sshUtils.parseKey(data);
    const k = Array.isArray(parsed) ? parsed[0] : parsed;
    // 带口令私钥在未提供口令时可能静默返回空对象，按“加密私钥”处理
    if (!k || !k.type) {
      return { name, path: filePath, algo: headerAlgo || '加密私钥', fingerprint: '加密私钥（解锁后显示）', encrypted: true };
    }
    const algo = KEY_TYPE_LABELS[k.type] || String(k.type || '').replace(/^ssh-/, '').toUpperCase() || '未知';
    const pub = k.getPublicSSH ? k.getPublicSSH() : null;
    const digest = pub ? crypto.createHash('sha256').update(pub).digest('base64').replace(/=+$/, '') : '';
    return { name, path: filePath, algo, fingerprint: digest ? 'SHA256:' + digest : '—', encrypted: false };
  } catch (err) {
    if (headerAlgo) {
      return { name, path: filePath, algo: headerAlgo, fingerprint: '加密私钥（解锁后显示）', encrypted: true };
    }
    throw new Error('无法解析私钥文件: ' + (err.message || err));
  }
}

function encrypt(secret) {
  if (!secret) return null;
  // SMOKE 自动化测试:数据存放于系统临时目录,不涉及真实敏感信息,跳过钥匙串避免挂起
  if (SMOKE) return 'plain:' + Buffer.from(secret, 'utf8').toString('base64');
  if (!safeStorage.isEncryptionAvailable()) {
    // 拒绝明文降级：系统安全存储不可用时不允许保存敏感信息
    throw new Error('系统安全存储不可用（例如未解锁钥匙串），无法安全保存密码或密钥口令');
  }
  return 'enc:' + safeStorage.encryptString(secret).toString('base64');
}

function decrypt(stored) {
  if (!stored) return null;
  try {
    if (stored.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    if (stored.startsWith('plain:')) return Buffer.from(stored.slice(6), 'base64').toString('utf8');
    return stored;
  } catch {
    return null;
  }
}

function sanitize(c) {
  return {
    id: c.id,
    name: c.name,
    host: c.host,
    port: c.port || 22,
    username: c.username,
    authType: c.authType,
    keyPath: c.authType === 'key' ? c.keyPath || null : null,
    hasPassword: !!(c.password && c.password !== ''),
    hasKeyPassphrase: !!(c.keyPassphrase),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

/* --------------------------- IPC --------------------------- */

ipcMain.handle('conn:list', () => readConnections().map(sanitize));

ipcMain.handle('conn:save', (_e, input) => {
  if (!input || typeof input !== 'object') throw new Error('参数错误');
  const name = String(input.name || '').trim();
  const host = String(input.host || '').trim();
  const username = String(input.username || '').trim();
  const port = Number(input.port) || 22;
  const authType = input.authType === 'key' ? 'key' : 'password';
  if (!name) throw new Error('请填写连接名称');
  if (!host) throw new Error('请填写主机地址');
  if (!username) throw new Error('请填写用户名');

  const list = readConnections();
  const existing = input.id ? list.find((c) => c.id === input.id) : null;
  const base = existing
    ? { ...existing }
    : { id: crypto.randomUUID(), createdAt: Date.now() };

  Object.assign(base, { name, host, port, username, authType, updatedAt: Date.now() });

  if (authType === 'password') {
    if (input.password !== undefined && input.password !== null) {
      base.password = input.password === '' ? (existing ? existing.password : null) : encrypt(input.password);
    }
    base.keyPath = null;
    base.keyPassphrase = null;
  } else {
    if (input.keyPath !== undefined && input.keyPath !== null) {
      base.keyPath = String(input.keyPath || '').trim() || null;
    }
    if (input.keyPassphrase !== undefined && input.keyPassphrase !== null) {
      base.keyPassphrase = input.keyPassphrase === ''
        ? (existing ? existing.keyPassphrase : null)
        : encrypt(input.keyPassphrase);
    }
    base.password = null;
  }

  if (authType === 'password' && !base.password) {
    throw new Error('密码认证必须填写密码');
  }
  if (authType === 'key' && !base.keyPath) {
    throw new Error('密钥认证必须选择私钥文件');
  }

  if (existing) {
    const i = list.findIndex((c) => c.id === base.id);
    list[i] = base;
  } else {
    list.push(base);
  }
  writeConnections(list);
  return sanitize(base);
});

ipcMain.handle('key:list', () => readKeys());

ipcMain.handle('key:delete', (_e, id) => {
  writeKeys(readKeys().filter((k) => k.id !== id));
  return { ok: true };
});

ipcMain.handle('key:import', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '导入私钥',
    properties: ['openFile'],
    filters: [
      { name: '私钥', extensions: ['pem', 'key'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  });
  if (r.canceled || !r.filePaths.length) return null;
  try {
    const info = analyzeKeyFile(r.filePaths[0]);
    const keys = readKeys();
    if (keys.find((k) => k.path === info.path)) {
      return { error: '该私钥已导入: ' + info.name };
    }
    const record = { id: crypto.randomUUID(), ...info, addedAt: Date.now() };
    keys.push(record);
    writeKeys(keys);
    return record;
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('app:copy', (_e, text) => {
  clipboard.writeText(String(text || ''));
  return { ok: true };
});

ipcMain.handle('conn:delete', (_e, id) => {
  const list = readConnections().filter((c) => c.id !== id);
  writeConnections(list);
  return { ok: true };
});

/* ------------------------- 端口转发规则 IPC ------------------------- */

ipcMain.handle('forward:list', () => readForwards());

ipcMain.handle('forward:save', (_e, input) => {
  if (!input || typeof input !== 'object') throw new Error('参数错误');
  const name = String(input.name || '').trim();
  const type = ['local', 'remote', 'dynamic'].includes(input.type) ? input.type : 'local';
  const localHost = String(input.localHost || '127.0.0.1').trim() || '127.0.0.1';
  const localPort = Number(input.localPort);
  const remoteHost = String(input.remoteHost || '').trim();
  const remotePort = Number(input.remotePort);
  const connectionId = String(input.connectionId || '').trim();
  if (!name) throw new Error('请填写规则名称');
  if (!connectionId) throw new Error('请选择要转发的主机连接');
  if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) throw new Error('本地端口无效');
  if (type === 'local' && (!remoteHost || !Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535)) throw new Error('本地转发需填写有效的远程主机与端口');
  if (type === 'remote' && (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535)) throw new Error('远程端口无效');
  if (type === 'dynamic') { /* SOCKS 动态转发：仅需本地端口 */ }

  const list = readForwards();
  const existing = input.id ? list.find((f) => f.id === input.id) : null;
  const base = existing
    ? { ...existing }
    : { id: crypto.randomUUID(), createdAt: Date.now(), enabled: true };
  Object.assign(base, {
    name, type, localHost, localPort,
    remoteHost: type === 'dynamic' ? null : remoteHost,
    remotePort: type === 'dynamic' ? null : remotePort,
    connectionId,
    updatedAt: Date.now(),
  });
  if (existing) {
    const i = list.findIndex((f) => f.id === base.id);
    list[i] = base;
  } else {
    list.push(base);
  }
  writeForwards(list);
  return base;
});

ipcMain.handle('forward:delete', (_e, id) => {
  writeForwards(readForwards().filter((f) => f.id !== id));
  return { ok: true };
});

ipcMain.handle('forward:toggle', (_e, { id, enabled }) => {
  const list = readForwards();
  const f = list.find((x) => x.id === id);
  if (!f) throw new Error('规则不存在');
  f.enabled = !!enabled;
  f.updatedAt = Date.now();
  writeForwards(list);
  return f;
});

ipcMain.handle('conn:contextMenu', (_e, id) => {
  const menu = Menu.buildFromTemplate([
    { label: '连接', click: () => win.webContents.send('conn:action', { action: 'connect', id }) },
    { label: '编辑', click: () => win.webContents.send('conn:action', { action: 'edit', id }) },
    { type: 'separator' },
    { label: '删除', click: () => win.webContents.send('conn:action', { action: 'delete', id }) },
  ]);
  menu.popup({ window: win });
});

ipcMain.handle('dialog:pickKey', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择私钥文件',
    properties: ['openFile'],
    filters: [{ name: '私钥', extensions: ['pem', 'key', 'ppk', 'id_rsa', 'id_ed25519', 'id_ecdsa'] }],
  });
  return r.canceled ? null : r.filePaths[0];
});

/* ------------------------- SSH 会话 ------------------------- */

function sendEvent(sessionId, type, data) {
  if (win && !win.isDestroyed()) {
    win.webContents.send('ssh:event', { sessionId, type, data: data || null });
  }
}

function teardownTunnels(sessionId) {
  const map = tunnels.get(sessionId);
  if (!map) return;
  for (const t of map.values()) {
    try { if (t.server && t.server.listening) t.server.close(); } catch {}
    try { if (t.unforward) t.unforward(); } catch {}
  }
  tunnels.delete(sessionId);
}

function disconnectSession(sessionId) {
  const s = sessions.get(sessionId);
  if (s) {
    try { if (s.stream && !s.stream.destroyed) s.stream.end(); } catch {}
    try { s.client.end(); } catch {}
    sessions.delete(sessionId);
  }
  teardownTunnels(sessionId);
}

function readKeyFile(keyPath) {
  if (!keyPath) throw new Error('未配置私钥文件');
  const p = keyPath.startsWith('~') ? keyPath.replace(/^~/, process.env.HOME) : keyPath;
  if (!fs.existsSync(p)) throw new Error('私钥文件不存在: ' + p);
  return fs.readFileSync(p, 'utf8');
}

/* ------------------------- 端口转发隧道 ------------------------- */

/** 本地转发 -L：本地监听 localHost:localPort，通过 SSH 隧道转发到远程 remoteHost:remotePort */
function startLocalForward(client, rule, onState) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      client.forwardOut(rule.localHost || '127.0.0.1', rule.localPort, rule.remoteHost, rule.remotePort, (err, stream) => {
        if (err) { socket.destroy(); if (onState) onState('error', err.message); return; }
        socket.pipe(stream).pipe(socket);
        stream.on('error', () => socket.destroy());
        socket.on('error', () => stream.destroy());
      });
    });
    server.on('error', reject);
    server.listen(rule.localPort, rule.localHost || '127.0.0.1', () => resolve(server));
  });
}

/** 远程转发 -R：请求服务器监听 remoteHost:remotePort，转发回本地 localHost:localPort */
function startRemoteForward(client, rule, onState) {
  return new Promise((resolve, reject) => {
    client.forwardIn(rule.remoteHost || '0.0.0.0', rule.remotePort, (err) => {
      if (err) { reject(new Error('远程端口绑定失败: ' + (err.message || err))); return; }
      resolve(null); // 由 'tcp connection' 事件统一处理
    });
    const handler = (info, accept, reject_) => {
      if (info.destPort !== rule.remotePort) return;
      const stream = accept();
      const local = net.connect(rule.localPort, rule.localHost || '127.0.0.1');
      local.on('error', () => stream.destroy());
      stream.on('error', () => local.destroy());
      local.pipe(stream).pipe(local);
    };
    client.on('tcp connection', handler);
    if (onState) onState('ready');
  });
}

/** 建立某连接下所有启用规则的隧道 */
async function setupForwards(sessionId, connectionId, client) {
  if (!connectionId) return;
  const rules = readForwards().filter((r) => r.connectionId === connectionId && r.enabled);
  if (!rules.length) return;
  const map = new Map();
  tunnels.set(sessionId, map);
  for (const rule of rules) {
    const onState = (state, msg) => sendEvent(sessionId, 'forward-state', { id: rule.id, state, message: msg || null });
    try {
      if (rule.type === 'local') {
        const server = await startLocalForward(client, rule, onState);
        map.set(rule.id, { kind: 'local', server });
        sendEvent(sessionId, 'forward-state', { id: rule.id, state: 'ready', message: rule.localPort });
      } else if (rule.type === 'remote') {
        const unforward = () => { try { client.unforwardIn(rule.remoteHost || '0.0.0.0', rule.remotePort, () => {}); } catch {} };
        await startRemoteForward(client, rule, onState);
        map.set(rule.id, { kind: 'remote', unforward });
        sendEvent(sessionId, 'forward-state', { id: rule.id, state: 'ready', message: rule.remotePort });
      } else {
        sendEvent(sessionId, 'forward-state', { id: rule.id, state: 'error', message: '动态转发(SOCKS)暂不支持' });
      }
    } catch (err) {
      sendEvent(sessionId, 'forward-state', { id: rule.id, state: 'error', message: err.message });
    }
  }
}

ipcMain.handle('ssh:connect', async (_e, params) => {
  const { sessionId, connectionId, cols, rows } = params || {};
  let conn;
  let adhoc = false;
  if (connectionId) {
    conn = readConnections().find((c) => c.id === connectionId);
    if (!conn) throw new Error('连接不存在: ' + connectionId);
  } else if (params && params.host) {
    // 临时连接（不写入连接列表）：认证参数由渲染层明文传入，仅存内存，不落盘
    adhoc = true;
    conn = {
      id: null,
      host: String(params.host),
      port: Number(params.port) || 22,
      username: String(params.username),
      authType: params.authType === 'key' ? 'key' : 'password',
      password: params.password != null ? String(params.password) : null,
      keyPath: params.keyPath || null,
      keyPassphrase: params.keyPassphrase || null,
    };
  } else {
    throw new Error('缺少连接参数');
  }
  if (sessions.has(sessionId)) disconnectSession(sessionId);

  let cfg;
  try {
    cfg = {
      host: conn.host,
      port: conn.port || 22,
      username: conn.username,
      password: conn.authType === 'password' ? (adhoc ? conn.password : decrypt(conn.password)) : undefined,
      privateKey: conn.authType === 'key' ? readKeyFile(conn.keyPath) : undefined,
      passphrase: conn.authType === 'key' ? (adhoc ? (conn.keyPassphrase || undefined) : (decrypt(conn.keyPassphrase) || undefined)) : undefined,
    };
  } catch (err) {
    throw err;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let client;
    // SMOKE 自动化模式跳过主机密钥弹窗确认（正常使用仍会校验）
    if (!SMOKE) cfg.hostVerifier = (key, verify) => verifyHostKey(conn.host, conn.port || 22, key, verify);
    client = connectSSH(cfg, {
      onReady: (stream) => {
        sessions.set(sessionId, { client, stream, connectionId });
        if (cols && rows) {
          try { stream.setWindow(rows, cols, 0, 0); } catch {}
        }
        sendEvent(sessionId, 'ready', null);
        setupForwards(sessionId, connectionId, client);
        settled = true;
        resolve({ ok: true });
      },
      onData: (data) => sendEvent(sessionId, 'data', data),
      onError: (err) => {
        if (!settled) { settled = true; reject(new Error(err.message)); }
        sendEvent(sessionId, 'error', err.message);
        disconnectSession(sessionId);
      },
      onExit: (code) => {
        sendEvent(sessionId, 'exit', String(code ?? 0));
        disconnectSession(sessionId);
      },
    });
  });
});

ipcMain.on('ssh:data', (_e, { sessionId, data }) => {
  const s = sessions.get(sessionId);
  if (s && s.stream && !s.stream.destroyed) {
    try {
      if (typeof data === 'string') s.stream.write(Buffer.from(data, 'utf8'));
      else if (data) s.stream.write(data);
    } catch {}
  }
});

ipcMain.on('ssh:resize', (_e, { sessionId, cols, rows }) => {
  const s = sessions.get(sessionId);
  if (s && s.stream && !s.stream.destroyed) {
    try { s.stream.setWindow(rows, cols, 0, 0); } catch {}
  }
});

ipcMain.on('ssh:disconnect', (_e, sessionId) => disconnectSession(sessionId));

/** 轻量连接测试：只做认证握手，成功后立即断开，不建立 shell。已应用主机密钥校验。 */
ipcMain.handle('ssh:test', async (_e, input) => {
  if (!input || typeof input !== 'object') throw new Error('参数错误');
  const host = String(input.host || '').trim();
  const username = String(input.username || '').trim();
  const port = Number(input.port) || 22;
  const authType = input.authType === 'key' ? 'key' : 'password';
  if (!host) throw new Error('请填写主机地址');
  if (!username) throw new Error('请填写用户名');

  const cfg = {
    host,
    port,
    username,
    password: authType === 'password' ? String(input.password || '') : undefined,
    privateKey: authType === 'key' ? readKeyFile(String(input.keyPath || '').trim()) : undefined,
    passphrase: authType === 'key' ? String(input.keyPassphrase || '') || undefined : undefined,
  };
  if (authType === 'password' && !cfg.password) throw new Error('密码认证必须填写密码');
  if (authType === 'key' && !cfg.privateKey) throw new Error('密钥认证必须选择私钥文件');

  return new Promise((resolve, reject) => {
    let settled = false;
    let client;
    if (!SMOKE) cfg.hostVerifier = (key, verify) => verifyHostKey(host, port, key, verify);
    client = connectSSH(cfg, {
      onReady: () => {
        if (settled) return;
        settled = true;
        try { client.end(); } catch {}
        resolve({ ok: true });
      },
      onError: (err) => {
        if (!settled) { settled = true; reject(new Error(err.message)); }
        try { client.end(); } catch {}
      },
    });
  });
});

/* --------------------------- 窗口 --------------------------- */

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 920,
    minHeight: 560,
    title: 'SSHBox',
    backgroundColor: '#0b1220',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  if (SMOKE) {
    win.webContents.on('console-message', (_e, _lvl, msg) => console.log('[renderer]', msg));
  }

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // 渲染进程销毁（崩溃/刷新/关闭窗口）时兜底断开所有会话，防止连接泄漏
  win.webContents.on('destroyed', () => {
    for (const id of [...sessions.keys()]) disconnectSession(id);
  });
}

/* ------------------------ 冒烟测试 ------------------------ */

async function runSmoke() {
  const { spawn } = require('child_process');
  // 打包后 asar 内无法 spawn 脚本,测试服务器被打包在 Resources/test（asar 外）
  const testServer =
    (process.resourcesPath && fs.existsSync(path.join(process.resourcesPath, 'test', 'ssh-test-server.js')))
      ? path.join(process.resourcesPath, 'test', 'ssh-test-server.js')
      : path.join(__dirname, 'test', 'ssh-test-server.js');
  const server = spawn(process.execPath, [testServer], {
    stdio: ['ignore', 'pipe', 'pipe'],
    // 打包后的二进制默认把脚本当作 Electron 应用启动;以 node 模式运行测试服务器
    env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }),
  });
  let serverOut = '';
  server.stdout.on('data', (d) => { serverOut += d; });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitServer = async () => {
    for (let i = 0; i < 40; i++) {
      if (serverOut.includes('TEST_SSH_SERVER_READY')) return;
      await wait(200);
    }
    throw new Error('test ssh server did not start');
  };

  try {
    await waitServer();
    await wait(400);
    const js = (code) => win.webContents.executeJavaScript(code, true);

    const list = await js('window.sshbox.listConnections()');
    console.log('SMOKE listConnections ->', JSON.stringify(list));

    const saved = await js(`window.sshbox.saveConnection(${JSON.stringify({
      name: 'smoke-test',
      host: '127.0.0.1',
      port: 2222,
      username: 'testuser',
      authType: 'password',
      password: 'testpass123',
    })})`);
    console.log('SMOKE saveConnection ->', JSON.stringify(saved));

    const fwd = await js(`window.sshbox.saveForward(${JSON.stringify({
      name: 'smoke-fwd', type: 'local', localHost: '127.0.0.1', localPort: 33070,
      remoteHost: '127.0.0.1', remotePort: 3306, connectionId: saved.id,
    })})`);
    console.log('SMOKE saveForward ->', JSON.stringify(fwd));
    const fwds = await js('window.sshbox.listForwards()');
    console.log('SMOKE listForwards ->', JSON.stringify(fwds));
    await js('window.sshbox.toggleForward(' + JSON.stringify(fwd.id) + ', false)');
    const fwds2 = await js('window.sshbox.listForwards()');
    console.log('SMOKE toggleForward -> enabled=' + (fwds2[0] ? fwds2[0].enabled : 'none'));
    await js('window.sshbox.deleteForward(' + JSON.stringify(fwd.id) + ')');
    const fwds3 = await js('window.sshbox.listForwards()');
    console.log('SMOKE deleteForward -> count=' + fwds3.length);

    await js('window.__smokeEvents = []; window.sshbox.onEvent((e) => window.__smokeEvents.push(e));');
    await js(`window.sshbox.connect({ sessionId: 'smoke1', connectionId: ${JSON.stringify(saved.id)}, cols: 80, rows: 24 })`);

    let ready = false;
    for (let i = 0; i < 40; i++) {
      await wait(250);
      const evts = await js('window.__smokeEvents || []');
      if (evts.some((e) => e.type === 'ready')) { ready = true; break; }
    }
    const evts = await js('window.__smokeEvents || []');
    console.log('SMOKE events ->', JSON.stringify(evts.slice(0, 6)));

    // Phase A DOM 结构校验
    const dom = await js(`(() => {
      const nav = [...document.querySelectorAll('.nav-item[data-view]')].map(n => n.dataset.view);
      return {
        nav,
        quickAdd: !!document.getElementById('btn-quick-add'),
        recentList: !!document.getElementById('recent-list'),
        commandInput: !!document.querySelector('.command-input'),
        brandLogo: !!document.querySelector('.brand-logo'),
        createHostSubmit: document.getElementById('create-host-submit')?.textContent,
        welcomeH1: document.querySelector('#empty-state h1')?.textContent,
      };
    })()`);
    console.log('SMOKE dom ->', JSON.stringify(dom));

    // 切换到服务器视图，验证 renderServersView 正常渲染
    const sv = await js(`(async () => {
      document.querySelector('.nav-item[data-view=servers]').click();
      await new Promise(r => setTimeout(r, 300));
      const body = document.getElementById('mgmt-body');
      return {
        activeView: document.body.dataset.activeView,
        serverCards: document.querySelectorAll('.server-card').length,
        hasBody: !!body,
        bodyText: (body && body.textContent || '').slice(0, 60),
      };
    })()`);
    console.log('SMOKE serversView ->', JSON.stringify(sv));
    // 切回连接视图
    await js("document.querySelector('.nav-item[data-view=hosts]').click(); true;");

    if (ready) {
      console.log('SMOKE_OK');
    } else {
      console.error('SMOKE_FAIL: 未收到 ready 事件');
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('SMOKE_FAIL', err.message || err);
    process.exitCode = 1;
  } finally {
    try { server.kill(); } catch {}
    app.exit(process.exitCode ?? 0);
  }
}

/* --------------------------- 启动 --------------------------- */

app.whenReady().then(() => {
  const menu = Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ]);
  Menu.setApplicationMenu(menu);

  createWindow();
  if (SMOKE) {
    win.webContents.once('did-finish-load', () => runSmoke());
  }
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', () => {
  for (const id of [...sessions.keys()]) disconnectSession(id);
});