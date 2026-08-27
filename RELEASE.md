# 发布流程

本文档说明如何为 SSHBox 打 Tag、构建产物并在 GitHub 上发布正式 Release。

## 0. 前置条件

- 已初始化 Git 仓库并关联远程（首次发布）：
  ```bash
  git init
  git remote add origin https://github.com/larryworkerone/SSHBox.git
  git add -A && git commit -m "chore: initial commit"
  git push -u origin main
  ``
- 本地 `npm install` 完成，`npm test` 与 `npm run smoke` 全绿。

## 1. 更新版本号

编辑 `package.json`，将 `version` 提升到目标版本（遵循 [SemVer](https://semver.org/)）：

```json
"version": "1.0.0"
```

## 2. 生成图标（macOS）

```bash
npm run gen-icon
```

## 3. 构建产物

```bash
# macOS (Apple Silicon)
npm run pack:mac

# Windows
npm run pack:win:x64
npm run pack:win:arm64
```

产物输出到 `release/`。

## 4. 制作可分发压缩包

```bash
cd release/darwin-arm64
ditto -c -k --keepParent SSHBox.app SSHBox-1.0.0-mac-arm64.zip
```

> 如需 `.dmg`，可使用 `hdiutil`：
> ```bash
> hdiutil create -volname SSHBox -srcfolder SSHBox.app -ov -format UDZO SSHBox-1.0.0.dmg
> ```

## 5. 打 Tag 并推送

```bash
git add -A
git commit -m "chore(release): v1.0.0"
git tag -a v1.0.0 -m "SSHBox v1.0.0"
git push origin main --tags
```

## 6. 创建 GitHub Release

1. 打开 `https://github.com/larryworkerone/SSHBox/releases/new?tag=v1.0.0`。
2. 标题填 `v1.0.0`，填写 Release Notes（改动摘要）。
3. 上传 `SSHBox-1.0.0-mac-arm64.zip` 与 `.dmg`。
4. 勾选 `Set as latest release`，点击 Publish。

## 7. 发布后检查

- [ ] 下载并解压 Release 产物，确认可正常打开。
- [ ] 图标无白边（Dock 显示正常）。
- [ ] 校验 SHA256 并附在 Release 说明中：
  ```bash
  shasum -a 256 SSHBox-1.0.0-mac-arm64.zip
  ```
