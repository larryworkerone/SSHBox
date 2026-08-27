# 安全策略

## 支持版本

| 版本 | 支持状态 |
| --- | --- |
| 1.0.x | ✅ 主动维护 |

## 报告安全漏洞

如发现安全漏洞，请**不要**在公开 Issue 中披露。请通过以下方式私下报告：

1. 发送邮件至项目维护者（仓库安全联系人）。
2. 或使用 GitHub 的 [Private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing/privately-reporting-a-security-vulnerability) 功能。

请包含以下信息：

- 漏洞类型与受影响版本
- 复现步骤（尽量提供最小可复现用例）
- 潜在影响评估
- 你建议的修复方案（如有）

我们会在 **72 小时内** 确认收到报告，并在修复后发布安全公告与致谢。

## 已知问题

| 依赖 | 严重级别 | 说明 | 状态 |
| --- | --- | --- | --- |
| `extract-zip@2.0.1`（`electron-packager@17` 传递依赖） | high | GHSA-jmr9-qjv8-65gv：解压 zip 时符号链接路径遍历 | 仅开发期打包工具，**不随应用分发**；上游暂无修复版本 |

> 生产依赖（`ssh2`、`xterm.js`）经 `npm audit --omit=dev` 验证为 **0 已知漏洞**。

## 安全最佳实践

- 所有 SSH 连接默认校验主机指纹，防止中间人攻击。
- 登录密码使用 macOS Keychain / Windows DPAPI 加密，不落明文。
- 本项目不含任何遥测、账号系统或云端上传。
