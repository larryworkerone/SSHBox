'use strict';
/**
 * SSHBox 打包瘦身脚本（P1-7）
 *
 * 作用：在 electron-packager 打包完成后（或打包前），清理 node_modules 中
 * 运行时不需要的源码/测试/类型声明/sourcemap，减小最终包体积。
 *
 * 用法：node scripts/slim-app.js [appDir]
 *   默认 appDir = 本脚本所在目录的父目录（即打包后的 app 目录，
 *   例如 xxx.app/Contents/Resources/app）
 *
 * 注意：请在签名前运行；运行后建议重新 electron-packager 或直接对 .app 生效。
 */
const fs = require('fs');
const path = require('path');

const appDir = process.argv[2] || path.resolve(__dirname, '..');

// 需要删除的相对路径片段（匹配即删，支持目录递归删除）
const DEAD_PATTERNS = [
  /node_modules\/xterm\/src(\/|$)/,
  /node_modules\/xterm\/typings(\/|$)/,
  /node_modules\/@xterm\/addon-fit\/src(\/|$)/,
  /node_modules\/@xterm\/addon-fit\/typings(\/|$)/,
  /node_modules\/ssh2\/test(\/|$)/,
  /node_modules\/ssh2\/\.github(\/|$)/,
  // asn1 是 ssh2 的运行时依赖，不可删除其 lib
  /node_modules\/asn1\/test(\/|$)/,
  /\.map$/,
  /\.md$/i,
];

function walk(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(appDir, full).split(path.sep).join('/');
    const shouldRemove = DEAD_PATTERNS.some((rx) => rx.test(rel));
    if (shouldRemove) {
      fs.rmSync(full, { recursive: true, force: true });
      console.log('removed', rel);
      continue;
    }
    if (entry.isDirectory()) walk(full);
  }
}

if (!fs.existsSync(path.join(appDir, 'node_modules'))) {
  console.error('未找到 node_modules:', appDir);
  process.exit(1);
}
console.log('开始瘦身:', appDir);
walk(appDir);
console.log('瘦身完成。');