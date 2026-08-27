'use strict';

/**
 * SSH 客户端核心（基于 ssh2）。
 * 支持：密码 / 密钥(可加密口令) 两种认证方式。
 */
const { Client } = require('ssh2');

/**
 * @param {object} opts
 *   host, port, username,
 *   password       可选字符串
 *   privateKey     可选 PEM 字符串
 *   passphrase     可选密钥口令
 * @param {object} handlers
 *   onReady(stream)  shell 就绪
 *   onData(buffer)   shell 输出（Buffer）
 *   onExit(code)     会话结束
 *   onError(err)     出错
 */
function connectSSH(opts, handlers = {}) {
  const client = new Client();
  const h = handlers;

  const authOrder = [];
  if (opts.privateKey) authOrder.push('publickey');
  if (opts.password) authOrder.push('password', 'keyboard-interactive');

  client.on('ready', () => {
    client.shell({ term: 'xterm-256color', cols: 80, rows: 24 }, (err, stream) => {
      if (err) {
        if (h.onError) h.onError(err);
        client.end();
        return;
      }
      stream.on('data', (d) => { if (h.onData) h.onData(d); });
      stream.on('close', (code) => { if (h.onExit) h.onExit(code || 0); });
      stream.on('error', (e) => { if (h.onError) h.onError(e); });
      if (h.onReady) h.onReady(stream);
    });
  });

  client.on('close', () => { if (h.onExit) h.onExit(0); });
  client.on('error', (err) => { if (h.onError) h.onError(err); });

  // keyboard-interactive 兜底（部分服务器只用这种方式）
  client.on('keyboard-interactive', (_name, _instr, _lang, _prompts, finish) => {
    finish([opts.password || '']);
  });

  const connectOpts = {
    host: opts.host,
    port: opts.port || 22,
    username: opts.username,
    readyTimeout: 15000,
    timeout: 12000,
    keepaliveInterval: 10000,
    keepaliveCountMax: 3,
    // ssh2 会对 authHandler 数组自动转换成 makeSimpleAuthHandler：
    // 按顺序尝试列表内的认证方式，全部失败后安全报错，不会死循环。
    authHandler: authOrder,
  };

  if (opts.password) connectOpts.password = opts.password;
  if (opts.privateKey) connectOpts.privateKey = opts.privateKey;
  if (opts.passphrase) connectOpts.passphrase = opts.passphrase;
  if (opts.hostVerifier) connectOpts.hostVerifier = opts.hostVerifier;

  client.connect(connectOpts);
  return client;
}

module.exports = { connectSSH };