# 贡献指南

感谢你为 SSHBox 贡献代码！请花几分钟阅读以下规范，这将帮助我们更快地合并你的贡献。

## 目录

- [开发环境](#开发环境)
- [代码规范](#代码规范)
- [Commit 提交格式](#commit-提交格式)
- [Pull Request 流程](#pull-request-流程)
- [测试要求](#测试要求)

## 开发环境

```bash
git clone https://github.com/larryworkerone/SSHBox.git
cd SSHBox
npm install
npm start
```

运行测试：

```bash
npm test          # 集成测试
npm run smoke     # 冒烟测试（端到端，验证 IPC + 渲染进程）
```

## 代码规范

- **缩进**：2 空格（禁止 Tab）。
- **引号**：单引号 `'`（模板字符串 `\`\`` 除外）。
- **分号**：语句末尾必须带分号。
- **命名**：变量/函数用 camelCase，常量用 UPPER_SNAKE_CASE，文件名用 kebab-case。
- **模块**：主进程/预加载使用 CommonJS（`require`），保持与 Electron 主进程一致。
- **渲染进程**：沿用现有约定——顶层 `function` 声明（供跨文件调用），状态集中在 `state` 对象。
- **语法检查**：提交前确保 `node --check` 通过。

```bash
node --check main.js && node --check preload.js && node --check renderer/app.js && node --check renderer/ui-shell.js
```

## Commit 提交格式

遵循 [Conventional Commits](https://www.conventionalcommits.org/)，格式：

```
<type>(<scope>): <subject>

[optional body]

[optional footer]
```

**type** 取值：

| type | 用途 |
| --- | --- |
| `feat` | 新功能 |
| `fix` | 修复缺陷 |
| `docs` | 文档变更 |
| `style` | 格式（不影响逻辑） |
| `refactor` | 重构 |
| `perf` | 性能优化 |
| `test` | 测试 |
| `chore` | 构建/工具/依赖 |

示例：

```
feat(forwarding): 实现远程端口转发(-R)隧道
fix(renderer): 修复端口转发「新建规则」按钮无响应
docs(readme): 补充快速开始与构建说明
```

## Pull Request 流程

1. **Fork** 本仓库并创建功能分支：
   ```bash
   git checkout -b feat/my-feature
   ```
2. 保持单 PR 聚焦单一改动（一个功能 / 一个修复）。
3. 确保 `npm test` 与 `npm run smoke` 全部通过。
4. 提交前自我 review：无调试日志、无硬编码凭据、无无关文件。
5. 填写 PR 描述：说明**改了什么、为什么、如何验证**，并关联 Issue（`Fixes #123`）。

## 测试要求

- 新增功能需补充对应测试（集成测试位于 `test/`）。
- 涉及 IPC 通道的改动需同步更新冒烟测试断言（`main.js` 的 `runSmoke()`）。
- 修改端口转发/会话管理需验证隧道建立与拆除逻辑。

> ⚠️ 严禁提交任何真实 SSH 私钥、服务器 IP、Keychain 密钥或包含凭据的 `config.json`。测试用例请统一使用本地测试服务器（`127.0.0.1:2222`，凭据 `testuser/testpass123`）。
