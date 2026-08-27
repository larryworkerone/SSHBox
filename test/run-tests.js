'use strict';

/**
 * SSHBox 自动化测试入口。
 *
 * 流程：启动内置测试 SSH 服务器（test/ssh-test-server.js）→ 运行集成测试
 *  → 关闭服务器 → 汇总结果。
 *
 * 用法：npm test  或  node test/run-tests.js
 */

const { spawn } = require('child_process');
const path = require('path');

const SERVER_PORT = 2222;
const serverScript = path.join(__dirname, 'ssh-test-server.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 1) 启动测试服务器
  const server = spawn(process.execPath, [serverScript], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverOut = '';
  let serverErr = '';
  server.stdout.on('data', (d) => { serverOut += d; });
  server.stderr.on('data', (d) => { serverErr += d; });

  const waitServer = async () => {
    for (let i = 0; i < 50; i++) {
      if (serverOut.includes('TEST_SSH_SERVER_READY')) return;
      if (server.exitCode !== null) throw new Error('测试服务器异常退出: ' + serverErr.slice(-500));
      await wait(200);
    }
    throw new Error('测试服务器启动超时');
  };

  try {
    await waitServer();
    console.log('[run-tests] 测试服务器已就绪 (127.0.0.1:' + SERVER_PORT + ')');
    await wait(300);

    // 2) 运行集成测试
    const { execFileSync } = require('child_process');
    try {
      const out = execFileSync(process.execPath, [path.join(__dirname, 'integration-test.js')], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
      console.log(out);
    } catch (err) {
      console.error('[run-tests] 集成测试失败');
      console.error(String(err.stdout || '') + String(err.stderr || ''));
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('[run-tests]', err.message);
    process.exitCode = 1;
  } finally {
    try { server.kill(); } catch {}
    await wait(200);
    console.log('[run-tests] 测试完成' + (process.exitCode === 1 ? '（有失败项）' : '（全部通过）'));
  }
}

main();
