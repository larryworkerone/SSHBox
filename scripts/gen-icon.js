'use strict';

/**
 * 从 assets/icon.png 生成 macOS 应用图标 (build/icon.icns)。
 * 依赖 macOS 自带工具：sips（缩放）+ iconutil（打包 icns）。
 * 跨平台（Windows）需另行生成 .ico（见 scripts/pack.js）。
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'assets', 'icon.png');
const ICONSET = path.join(ROOT, 'build', 'icon.iconset');
const ICNS = path.join(ROOT, 'build', 'icon.icns');

// macOS 图标集合：{ 文件名: 像素尺寸 }
const SIZES = [
  ['icon_16x16.png', 16], ['icon_16x16@2x.png', 32],
  ['icon_32x32.png', 32], ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128], ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256], ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512], ['icon_512x512@2x.png', 1024],
];

function run(cmd) { execSync(cmd, { stdio: 'inherit' }); }

if (process.platform !== 'darwin') {
  console.error('gen-icon 当前仅支持 macOS（依赖 sips + iconutil）。Windows 图标请用其他工具生成 .ico。');
  process.exit(1);
}
if (!fs.existsSync(SRC)) {
  console.error('缺少源文件 assets/icon.png（请先渲染 assets/icon.svg，或直接放置 1024x1024 PNG）。');
  process.exit(1);
}

fs.rmSync(ICONSET, { recursive: true, force: true });
fs.mkdirSync(ICONSET, { recursive: true });
for (const [name, px] of SIZES) {
  run(`sips -z ${px} ${px} "${SRC}" --out "${path.join(ICONSET, name)}"`);
}
run(`iconutil -c icns "${ICONSET}" -o "${ICNS}"`);
console.log('✅ icon.icns 生成完成:', ICNS);
