'use strict';

// 在部分带 asar 文件系统钩子的 Node 环境(如 ELECTRON_RUN_AS_NODE=1)下,
// fs 对 .asar 路径会被特殊处理导致 stat/read 失败;显式禁用该钩子。
// 对普通 Node 无副作用。
process.noAsar = true;

/**
 * SSHBox 手动打包脚本（P1-7）
 *
 * 流程:
 *   1. 查找/复用 Electron zip 缓存
 *   2. 用系统 ditto 解压模板（远比 electron-packager 的 extract-zip 可靠）
 *   3. 构建 staging 目录（仅源码 + 运行时依赖）后用 @electron/asar 打包
 *   4. 装配 SSHBox.app（模板 + app.asar + 图标）
 *   5. 修正 Info.plist（应用名/标识/版本）
 *
 * 用法: node scripts/pack.js [--platform=darwin] [--arch=arm64]
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, spawnSync } = require('child_process');
const asar = require('@electron/asar');

const ROOT = path.resolve(__dirname, '..');
const APP_DIR = ROOT;
const OUT_ROOT = path.join(ROOT, 'release');

function argVal(name) {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--' + name && args[i + 1]) return args[i + 1];
    if (args[i].startsWith('--' + name + '=')) return args[i].slice(name.length + 3);
  }
  return null;
}
const platform = argVal('platform') || process.platform;
const arch = argVal('arch') || process.arch;
const electronVersion = require(path.join(APP_DIR, 'node_modules', 'electron', 'package.json')).version;
const zipName = 'electron-v' + electronVersion + '-' + platform + '-' + arch + '.zip';

/* ================= 打包范围控制 ================= */

/* 源码中需要忽略的路径（正则，相对 APP_DIR） */
const SRC_IGNORE = [
  /^\/node_modules(\/|$)/,
  /^\/test\/(run-tests|integration-test)\.js$/,
  /^\/release(\/|$)/,
  /^\/cache(\/|$)/,
  /^\/scripts(\/|$)/,
  /^\/\.smoke-data(\/|$)/,
  /^\/\.smoke-home(\/|$)/,
  /^\/build(\/|$)/,
  /^\/assets\/icon\.svg$/,
  /^\/README\.md$/,
  /^\/\.gitignore$/,
  /\.map$/,
  /\.md$/,
];

/* 运行时依赖闭包（ssh2 + xterm 的实际运行所需） */
const RUNTIME_DEPS = [
  '@xterm/addon-fit', 'asn1', 'bcrypt-pbkdf', 'buildcheck',
  'cpu-features', 'nan', 'safer-buffer', 'ssh2', 'tweetnacl', 'xterm',
];

/* node_modules 依赖内部可忽略的冗余文件（缩短体积） */
const DEP_IGNORE = [
  /\/test(\/|$)/,
  /\/src(\/|$)/,
  /\/typings(\/|$)/,
  /\/deps\/(cpu_features\/)?(test|bits)(\/|$)/,
  /\/(docs?|doc)(\/|$)/,
  /\.map$/,
  /\.md$/,
  /CHANGELOG/i,
  /CONTRIBUTING/i,
  /\.editorconfig$/,
  /\.travis\.yml$/,
  /appveyor\.yml$/,
  /package-lock\.json$/,
];

/* 收集全部需要打包的文件（绝对路径列表） */
function collectFiles() {
  const files = [];

  // 1) 源码（除 node_modules + 忽略项）
  (function walkSrc(dir, rel) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? rel + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (SRC_IGNORE.some((rx) => rx.test('/' + r + '/'))) continue;
        walkSrc(path.join(dir, entry.name), r);
      } else {
        const relP = '/' + r;
        if (SRC_IGNORE.some((rx) => rx.test(relP))) continue;
        files.push(path.join(dir, entry.name));
      }
    }
  })(APP_DIR, '');

  // 2) 运行时依赖
  for (const dep of RUNTIME_DEPS) {
    const depDir = path.join(APP_DIR, 'node_modules', dep);
    if (!fs.existsSync(depDir)) {
      console.warn('[pack] 警告：缺少运行时依赖 ' + dep);
      continue;
    }
    (function walkDep(dir, rel) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const r = rel ? rel + '/' + entry.name : entry.name;
        if (entry.isDirectory()) {
          if (DEP_IGNORE.some((rx) => rx.test('/' + r + '/'))) continue;
          walkDep(path.join(dir, entry.name), r);
        } else {
          if (DEP_IGNORE.some((rx) => rx.test('/' + r))) continue;
          files.push(path.join(dir, entry.name));
        }
      }
    })(depDir, dep);
  }
  return files;
}

/* ================= 模板装配 ================= */

function findFile(root, name) {
  let result = null;
  (function walk(dir) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        if (result) return;
      } else if (entry.name === name && fs.statSync(full).size > 50 * 1024 * 1024) {
        result = full;
        return;
      }
    }
  })(root);
  return result;
}

async function findZip() {
  const searchDirs = [
    path.join(APP_DIR, 'cache'),
    path.join(os.homedir(), 'Library', 'Caches', 'electron'),
    path.join(os.homedir(), '.cache', 'electron'),
    // Windows: @electron/get 默认缓存目录
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'electron', 'Cache') : null,
    '/tmp',
  ].filter(Boolean);
  for (const dir of searchDirs) {
    if (!fs.existsSync(dir)) continue;
    const found = findFile(dir, zipName);
    if (found) return found;
  }
  // 直接按目标 platform/arch 下载（electron/install.js 只下宿主平台，
  // 且 isInstalled 时直接退出，CI 上拿不到目标 zip）
  console.log('未找到 electron zip 缓存 (' + zipName + ')，尝试下载...');
  const { downloadArtifact } = require('@electron/get');
  const zipPath = await downloadArtifact({
    version: electronVersion,
    artifactName: 'electron',
    platform,
    arch,
    cacheRoot: path.join(APP_DIR, 'cache'),
    checksums: require(path.join(APP_DIR, 'node_modules', 'electron', 'checksums.json')),
  });
  if (zipPath && fs.existsSync(zipPath)) return zipPath;
  throw new Error('无法获取 electron zip: ' + zipName);
}

async function main() {
  const outDir = path.join(OUT_ROOT, platform + '-' + arch);
  const appName = 'SSHBox.app';
  const templateTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sshbox-template-'));
  const appOut = path.join(outDir, appName);

  console.log('[pack] 平台', platform, arch, '| electron', electronVersion);

  // 1) 解压模板
  const zip = await findZip();
  console.log('[pack] 使用 electron zip:', zip);
  const tpl = path.join(templateTmp, 'tpl');
  fs.mkdirSync(tpl, { recursive: true });
  console.log('[pack] 解压模板...');
  if (process.platform === 'win32') {
    // Git for Windows 不带 unzip，用系统 PowerShell 解压
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${tpl.replace(/'/g, "''")}' -Force`],
      { stdio: 'inherit' });
  } else if (platform === 'win32') {
    execFileSync('unzip', ['-q', zip, '-d', tpl], { stdio: 'inherit' });
  } else {
    execFileSync('ditto', ['-x', '-k', zip, tpl], { stdio: 'inherit' });
  }
  const templateApp = path.join(tpl, 'Electron.app');
  if (platform !== 'win32' && !fs.existsSync(templateApp)) {
    throw new Error('模板结构异常: ' + fs.readdirSync(tpl).join(','));
  }

  // 2) 收集文件 + 构建 staging 目录（保留相对结构）后 asar 打包
  console.log('[pack] 收集打包文件...');
  const files = collectFiles();
  console.log('[pack] 待打包文件数:', files.length);

  const stagingDir = path.join(templateTmp, 'staging');
  fs.mkdirSync(stagingDir, { recursive: true });
  for (const f of files) {
    const rel = path.relative(APP_DIR, f);
    const dest = path.join(stagingDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(f, dest);
  }
  const asarPath = path.join(templateTmp, 'app.asar');
  console.log('[pack] 生成 app.asar...');
  await asar.createPackage(stagingDir, asarPath);

  // 等待 asar 写入流 flush 完成（部分 Node 版本下 promise resolve 早于文件写入完毕）
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  let lastSize = -1;
  for (let i = 0; i < 100; i++) {
    try {
      const s = fs.statSync(asarPath).size;
      if (s > 0 && s === lastSize) break;
      lastSize = s;
    } catch {}
    await wait(100);
  }
  const sizeMB = (fs.statSync(asarPath).size / 1024 / 1024).toFixed(2);
  console.log('[pack] app.asar 大小:', sizeMB + ' MB');
  fs.rmSync(stagingDir, { recursive: true, force: true });

  // 3) 装配（Windows）
  if (platform === 'win32') {
    const winDir = path.join(outDir, 'SSHBox-win32-' + arch);
    console.log('[pack] 装配 ' + winDir + ' ...');
    fs.rmSync(winDir, { recursive: true, force: true });
    fs.mkdirSync(winDir, { recursive: true });
    for (const entry of fs.readdirSync(tpl, { withFileTypes: true })) {
      fs.cpSync(path.join(tpl, entry.name), path.join(winDir, entry.name), { recursive: true });
    }
    fs.renameSync(path.join(winDir, 'electron.exe'), path.join(winDir, 'SSHBox.exe'));
    fs.rmSync(path.join(winDir, 'resources', 'default_app.asar'), { force: true });
    fs.copyFileSync(asarPath, path.join(winDir, 'resources', 'app.asar'));
    const ico = path.join(APP_DIR, 'build', 'icon.ico');
    if (fs.existsSync(ico)) {
      fs.copyFileSync(ico, path.join(winDir, 'icon.ico'));
    }
    fs.rmSync(templateTmp, { recursive: true, force: true });
    console.log('\n[pack] 完成 ✅');
    console.log('产物:', winDir);
    return;
  }

  // 3) 装配 .app
  console.log('[pack] 装配 ' + appName + ' ...');
  fs.rmSync(appOut, { recursive: true, force: true });
  execFileSync('ditto', [templateApp, appOut]);
  fs.copyFileSync(asarPath, path.join(appOut, 'Contents', 'Resources', 'app.asar'));
  fs.rmSync(path.join(appOut, 'Contents', 'Resources', 'default_app.asar'), { force: true });
  const icns = path.join(APP_DIR, 'build', 'icon.icns');
  if (fs.existsSync(icns)) {
    fs.copyFileSync(icns, path.join(appOut, 'Contents', 'Resources', 'electron.icns'));
  }

  // 测试服务器放到 Resources/test（asar 外，SPAWN 需要真实文件系统路径）
  const testServerSrc = path.join(APP_DIR, 'test', 'ssh-test-server.js');
  if (fs.existsSync(testServerSrc)) {
    const testOut = path.join(appOut, 'Contents', 'Resources', 'test');
    fs.mkdirSync(testOut, { recursive: true });
    fs.copyFileSync(testServerSrc, path.join(testOut, 'ssh-test-server.js'));

    // 测试服务器以 node 模式运行,require('ssh2') 需要 Resources/node_modules（asar 外）
    const resNodeModules = path.join(appOut, 'Contents', 'Resources', 'node_modules');
    const serverDeps = RUNTIME_DEPS.filter((d) => d !== 'xterm' && d !== '@xterm/addon-fit');
    for (const dep of serverDeps) {
      const src = path.join(APP_DIR, 'node_modules', dep);
      if (!fs.existsSync(src)) continue;
      (function copyDep(dir, rel) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const r2 = rel ? rel + '/' + entry.name : entry.name;
          if (entry.isDirectory()) {
            if (DEP_IGNORE.some((rx) => rx.test('/' + r2 + '/'))) continue;
            copyDep(path.join(dir, entry.name), r2);
          } else {
            if (DEP_IGNORE.some((rx) => rx.test('/' + r2))) continue;
            const dest = path.join(resNodeModules, dep, r2);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(path.join(dir, entry.name), dest);
          }
        }
      })(src, '');
    }
  }

  // 4) 修正 Info.plist
  console.log('[pack] 修正 Info.plist...');
  const plistPath = path.join(appOut, 'Contents', 'Info.plist');
  let plist = fs.readFileSync(plistPath, 'utf8');
  plist = plist
    .replace(/<key>CFBundleName<\/key>\s*<string>[^<]*<\/string>/, '<key>CFBundleName</key>\n\t<string>SSHBox</string>')
    .replace(/<key>CFBundleDisplayName<\/key>\s*<string>[^<]*<\/string>/, '<key>CFBundleDisplayName</key>\n\t<string>SSHBox</string>')
    .replace(/<key>CFBundleIdentifier<\/key>\s*<string>[^<]*<\/string>/, '<key>CFBundleIdentifier</key>\n\t<string>local.sshbox</string>')
    .replace(/<key>CFBundleShortVersionString<\/key>\s*<string>[^<]*<\/string>/, '<key>CFBundleShortVersionString</key>\n\t<string>' + require(path.join(APP_DIR, 'package.json')).version + '</string>')
    .replace(/<key>CFBundleVersion<\/key>\s*<string>[^<]*<\/string>/, '<key>CFBundleVersion</key>\n\t<string>1</string>');
  fs.writeFileSync(plistPath, plist);
  execFileSync('plutil', ['-lint', plistPath]);

  // 5) 清理临时目录
  fs.rmSync(templateTmp, { recursive: true, force: true });

  console.log('\n[pack] 完成 ✅');
  console.log('产物:', appOut);
  const du = spawnSync('du', ['-sh', appOut]);
  console.log('体积:', du.stdout ? du.stdout.toString().trim() : '?');
  console.log('\n提示: 重新签名后即可运行:');
  console.log('  codesign --force --deep --sign - "' + appOut + '"');
}

main().catch((err) => {
  console.error('\n[pack] 失败:', err.message || err);
  process.exit(1);
});