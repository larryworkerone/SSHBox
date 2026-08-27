'use strict';
const { connectSSH } = require('../ssh/client');

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  const results = [];
  const expect = (name, ok, detail) => results.push((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' :: ' + detail : ''));

  // 1) hostVerifier 透传测试：验证 verify 被调用且收到 key
  let hostKeySeen = null;
  let verifyCalled = false;
  const opts = {
    host: '127.0.0.1',
    port: 2222,
    username: 'testuser',
    password: 'testpass123',
    hostVerifier: (key, verify) => { hostKeySeen = key; verifyCalled = true; verify(true); },
  };

  let dataBuffers = [];
  let readyStream = null;
  const client = connectSSH(opts, {
    onReady: (stream) => { readyStream = stream; },
    onData: (d) => { dataBuffers.push(d); },
    onExit: (code) => {},
    onError: (err) => { results.push('FAIL  client error :: ' + err.message); },
  });

  // 等待 ready
  for (let i = 0; i < 50; i++) {
    if (readyStream) break;
    await wait(200);
  }
  expect('HostVerifier 透传调用', verifyCalled === true, verifyCalled ? 'verify 已回调' : 'verify 未回调');
  expect('HostVerifier 收到 key 对象', !!hostKeySeen, hostKeySeen ? 'key 对象类型: ' + typeof hostKeySeen + (hostKeySeen.getFingerprint ? ' (可计算指纹)' : '') : '无 key');

  // 2) onData 应为 Buffer（直接在流上写数据触发）
  if (readyStream) {
    readyStream.write(Buffer.from('hello-from-test\r\n'));
    await wait(800);
    const sawData = dataBuffers.length > 0;
    const isBuffer = sawData && Buffer.isBuffer(dataBuffers[0]);
    expect('onData 收到 Buffer（去 base64）', isBuffer === true,
      isBuffer ? '首块 Buffer 字节数: ' + dataBuffers[0].length + ' utf8: ' + dataBuffers[0].toString('utf8') : (sawData ? '收到但非 Buffer: ' + typeof dataBuffers[0] : '未收到数据'));
  } else {
    results.push('FAIL  连接未就绪');
  }

  try { client.end(); } catch {}

  // 3) 错误认证测试：错误密码应触发 onError
  const bad = new Promise((resolve) => {
    const c2 = connectSSH({ host: '127.0.0.1', port: 2222, username: 'testuser', password: 'wrongpass' }, {
      onReady: () => {},
      onData: () => {},
      onExit: () => {},
      onError: (err) => { try { c2.end(); } catch {} resolve('error:' + err.message); },
    });
  });
  const badRes = await Promise.race([bad, wait(8000).then(() => 'timeout')]);
  expect('错误密码触发 onError', badRes.startsWith('error:'), badRes);

  console.log('\n===== TEST RESULTS =====');
  console.log(results.join('\n'));
  const fail = results.filter(r => r.startsWith('FAIL')).length;
  console.log('===== ' + (fail ? fail + ' FAILED' : 'ALL PASSED') + ' =====');
  process.exit(fail ? 1 : 0);
})();
