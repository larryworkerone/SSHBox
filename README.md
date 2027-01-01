# SSHBox

> 本地优先的 Termius 平替 —— 不注册账号、不上云，服务器和密钥只存在你自己电脑上

SSHBox 是给开发者和运维用的本地 SSH 客户端：终端连接、服务器管理、命令中心、端口转发、密钥管理都在一个界面里。**没有账号系统，没有云端同步，没有遥测**，连接、密钥、日志全存本机，密码走系统钥匙串加密。适合手里有几台到几十台服务器、不想把登录信息交给任何云服务的人。

<p align="center">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-blue.svg">
  <img alt="Electron" src="https://img.shields.io/badge/Electron-44-47848F.svg">
  <img alt="Platform" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey.svg">
  <img alt="PRs Welcome" src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg">
</p>

---

## ✨ 核心功能

- **现代化 Design System**：深色主题、青蓝渐变、Lucide 风格线性图标，遵循 Apple HIG 与 Termius 交互范式。
- **任务式侧边栏导航**：连接 / 服务器 / 命令 / 端口转发 / 密钥 / 历史，按开发者工作流组织。
- **Raycast 式首页**：打开即「连接服务器」，输入 `ssh user@host -p 22` 一键快速连接，并展示最近连接。
- **命令中心**：内置常用运维命令（磁盘/内存/进程/Docker），支持自定义快捷指令一键发送到终端。
- **端口转发**：本地转发(-L)、远程转发(-R)，连接建立后自动打通隧道、可随时启停。
- **密钥管理**：集中管理 SSH 私钥，支持导入带口令的加密私钥。
- **多标签终端**：多会话标签、终端内查找、复制/粘贴、窗口自适应。
- **连接日志**：记录本机 SSH 连接与操作事件。

## 和 Termius 有什么区别

| | SSHBox | Termius |
| --- | --- | --- |
| 账号 | 不用注册 | 需要账号 |
| 数据存放 | 只在本机 | 云端同步 |
| 价格 | 免费开源（MIT） | 免费版功能受限，完整功能订阅 |
| 平台 | macOS / Windows | macOS / Windows / Linux / 移动端 |
| 团队协作 | 无 | 有 |

一句话：需要多设备同步和团队共享，选 Termius；只想在自己电脑上管服务器、不想交数据，用 SSHBox。

## 📸 界面预览

> 应用截图（实机运行效果）：

| 连接首页 | 服务器管理 | 端口转发 |
| :---: | :---: | :---: |
| ![连接首页](docs/screenshots/home.png) | ![服务器](docs/screenshots/servers.png) | ![端口转发](docs/screenshots/forwarding.png) |

## 📥 下载安装

前往 [Releases](https://github.com/larryworkerone/SSHBox/releases) 下载对应平台安装包：

| 平台 | 安装包 | 安装方式 |
| --- | --- | --- |
| macOS (Apple Silicon) | `SSHBox-1.0.0-mac-arm64.zip` | 解压后拖入「应用程序」 |
| Windows (x64) | `SSHBox-1.0.0-win-x64.zip` | 解压后双击 `SSHBox.exe` |

> 下载后请校验 SHA256（见 Release 页面说明）。

> **macOS 首次打开提示**：安装包暂未做 Apple 签名与公证，双击可能提示「无法验证开发者」。右键点击 SSHBox.app →「打开」→ 再点「打开」即可，之后正常启动。这是未签名开源应用的常见情况，不放心可以自己从源码构建（见下）。

## 🚀 快速开始

### 环境要求

- Node.js ≥ 18（Electron 44 自带运行时）
- macOS 10.15+ / Windows 10+

### 安装与运行

```bash
git clone https://github.com/larryworkerone/SSHBox.git
cd SSHBox
npm install
npm start
```

> `npm install` 会触发 `ssh2` 与 `cpu-features` 的原生编译（可选加速）。如遇原生模块构建失败，可忽略——应用仍可正常使用纯 JS 路径。

## 🧪 测试与构建

### 运行测试

```bash
# 集成测试（自动启动本地测试 SSH 服务器，验证认证/Shell 通道/错误处理）
npm test

# 冒烟测试（启动真实 Electron 渲染进程，端到端验证连接、端口转发 CRUD 与 DOM 结构）
npm run smoke
```

### 打包应用

```bash
# 生成 macOS 图标（从 assets/icon.png 生成 build/icon.icns，依赖 sips + iconutil）
npm run gen-icon

# 打包 macOS (Apple Silicon)
npm run pack:mac

# 或按平台手动指定
npm run pack -- --platform=darwin --arch=arm64
```

打包产物输出到 `release/` 目录。发布时可将 `release/darwin-arm64/SSHBox.app` 压缩为 `.zip` 或制作 `.dmg` 后上传到 GitHub Release。

## 🛡️ 安全与隐私

- **纯本地**：无账号、无云端、无遥测。所有数据存储于本机用户数据目录。
- **密码加密**：登录密码使用 macOS Keychain / Windows DPAPI 加密存储（冒烟测试模式除外）。
- **主机密钥校验**：首次连接时校验 SSH 主机指纹，防止中间人攻击（`known_hosts`）。
- **密钥安全**：私钥文件仅按路径引用，内容不落盘副本。
- **依赖审计**：生产依赖（ssh2 / xterm.js）`npm audit --omit=dev` 结果为 **0 漏洞**。

> 已知开发期依赖 `electron-packager@17` 传递依赖 `extract-zip@2.0.1` 存在 1 个 high 级公告（GHSA-jmr9-qjv8-65gv，解压符号链接路径遍历），**仅影响打包阶段、不随应用分发**，且上游暂无修复版本。详情见 [SECURITY.md](SECURITY.md)。

## 🏗️ 项目结构

```
SSHBox/
├── main.js              # Electron 主进程（IPC、SSH 会话、端口转发隧道、存储）
├── preload.js           # contextBridge 安全桥接
├── renderer/            # 渲染进程
│   ├── index.html       # 界面骨架
│   ├── app.js           # 终端/连接/临时连接逻辑
│   ├── ui-shell.js      # 导航视图/命令中心/端口转发/服务器管理
│   ├── styles.css       # Design System 样式
│   └── vendor/          # xterm.js 运行资源
├── ssh/client.js        # ssh2 封装
├── scripts/             # 打包与图标生成
├── test/                # 集成测试与测试 SSH 服务器
└── assets/              # 图标源文件
```

## 📄 License

本项目基于 [MIT License](LICENSE) 开源，可自由使用、修改与商用。

## 🙏 第三方开源协议

本项目使用了以下开源项目，谨向作者致谢：

| 依赖 | 协议 | 用途 |
| --- | --- | --- |
| [ssh2](https://github.com/mscdex/ssh2) (Brian White) | MIT | SSH 客户端核心 |
| [xterm.js](https://github.com/xtermjs/xterm.js) | MIT | 终端渲染 |
| [@xterm/addon-fit](https://github.com/xtermjs/xterm.js) | MIT | 终端自适应 |
| [Electron](https://github.com/electron/electron) | MIT | 桌面应用框架 |
| [electron-packager](https://github.com/electron/electron-packager) | BSD-2-Clause | 打包工具 |

完整版权声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 🤝 贡献

欢迎提交 Issue 与 Pull Request！请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 了解代码规范与提交流程。
