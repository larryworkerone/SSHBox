'use strict';

/**
 * SSHBox 冒烟测试专用 SSH 服务器（仅用于自动化测试，**不要**用于生产）。
 *
 * 监听 127.0.0.1:2222，接受密码认证 testuser/testpass123，
 * 支持 shell 会话，把收到的输入回显回去。
 *
 * 启动后向 stdout 输出 TEST_SSH_SERVER_READY，供冒烟测试等待。
 */

const { Server } = require('ssh2');
const fs = require('fs');
const path = require('path');

const HOST_KEY = `-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW
QyNTUxOQAAACAshpoHJbUPyy9R7+q9xljbFUpITMFTE7PHHUlEBNvZxAAAAKAaYnTgGmJ0
4AAAAAtzc2gtZWQyNTUxOQAAACAshpoHJbUPyy9R7+q9xljbFUpITMFTE7PHHUlEBNvZxA
AAAECQ/FVdmkRy+psCJc7E2KwVTG+4SJEV4vUf2PTJYH0aTiyGmgcltQ/LL1Hv6r3GWNsV
SkhMwVMTs8cdSUQE29nEAAAAHWh1YXdlaW1hdGVib29rMTRAZjI0NjgyNjlmMDll
-----END OPENSSH PRIVATE KEY-----`;

const TEST_USER = 'testuser';
const TEST_PASS = 'testpass123';

function serverLog(msg) {
  console.error('[ssh-test-server]', msg);
}

const server = new Server(
  {
    hostKeys: [HOST_KEY],
  },
  (client) => {
    let authed = false;

    client
      .on('authentication', (ctx) => {
        if (ctx.method === 'password') {
          if (ctx.username === TEST_USER && ctx.password === TEST_PASS) {
            authed = true;
            ctx.accept();
          } else {
            ctx.reject(['password']);
          }
        } else {
          ctx.reject(['password']);
        }
      })
      .on('ready', () => {
        serverLog('client authed: ' + client._sock.remoteAddress);
        client.on('session', (accept) => {
          const session = accept();
          session
            .on('pty', (acceptPty) => {
              acceptPty && acceptPty();
            })
            .on('shell', (acceptShell) => {
              const stream = acceptShell();
              stream.write('SSHBOX_TEST_SERVER_SHELL\r\n');
              stream.on('data', (data) => {
                // 回显
                stream.write(data);
              });
            });
        });
      })
      .on('close', () => {
        serverLog('client closed');
      })
      .on('error', (err) => {
        serverLog('client error: ' + err.message);
      });
  }
);

server.on('error', (err) => {
  serverLog('server error: ' + err.message);
  process.exit(1);
});

server.listen(2222, '127.0.0.1', () => {
  console.log('TEST_SSH_SERVER_READY');
});
