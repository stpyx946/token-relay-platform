# anti-api 深入分析报告

## 项目概况

| 项 | 值 |
|---|---|
| 项目 | ink1ing/anti-api |
| 版本 | v2.9.0（截至 2026-03-25） |
| Stars | 339（截至 2026-03-25） |
| Forks | 27（截至 2026-03-25） |
| 语言 | TypeScript |
| 运行时 | Bun |
| Web 框架 | Hono |
| 数据库 | better-sqlite3 |
| License | MIT |
| 最后更新 | 2026-03-26（截至调研时） |

## 核心功能

将以下 4 种 AI 服务转为 OpenAI/Anthropic 兼容 API：

1. **Antigravity** (Google AI 助手) — 多账号轮换最成熟
2. **Codex** (OpenAI) — 支持
3. **GitHub Copilot** — 支持，稳定性需验证
4. **Zed** — 托管模型

### 关键特性

- Flow + Account 路由：自定义 flow 处理非官方模型，account chain 处理官方模型
- 429 自动切号：配额耗尽自动切换到下一个账号
- 双格式输出：同时暴露 OpenAI 和 Anthropic 兼容端点
- 每账号动态模型获取
- 内置 Dashboard：配额监控、路由配置面板
- 远程访问：内置 ngrok/cloudflared/localtunnel 隧道支持

## 技术架构

### 端口

| 端口 | 用途 |
|------|------|
| 8964 | API 服务 |
| 51121 | OAuth 回调 |

### 数据存储

- 数据目录：`~/.anti-api/`
- 使用 better-sqlite3 本地存储账号信息和状态
- 无外部数据库依赖

### 依赖项

- @bufbuild/protobuf + @connectrpc — gRPC/Connect 协议支持
- better-sqlite3 — 本地数据库
- hono — Web 框架
- localtunnel — 远程隧道
- undici — HTTP 客户端
- citty — CLI 框架
- consola — 日志

## Docker 部署

### docker-compose.yml

```yaml
version: '3.8'

services:
  anti-api:
    build:
      context: .
      args:
        BUN_IMAGE: ${BUN_IMAGE:-ghcr.io/oven-sh/bun:1.1.38}
    container_name: anti-api
    restart: unless-stopped
    ports:
      - "8964:8964"
      - "51121:51121"
    volumes:
      - ${HOME}/.anti-api:/app/data
    environment:
      - ANTI_API_DATA_DIR=/app/data
      - ANTI_API_OAUTH_NO_OPEN=1
      - ANTI_API_NO_OPEN=1
```

### Dockerfile 要点

- 基础镜像：ghcr.io/oven-sh/bun:1.1.38
- 安装：python3, make, g++, curl, ca-certificates, ngrok
- 入口：`bun run src/main.ts start`

### 其他安装方式

- Homebrew: `brew install ink1ing/tap/anti-api`
- WinGet: 支持
- 直接运行: `bun run src/main.ts start`

## 多账号机制

### Antigravity (Google) — 成熟

- `bun run add-account.ts` 添加 Google 账号
- 免费账号每天约 50-100 次请求
- 429 自动切到下一个账号
- 支持批量添加多个 Gmail 账号

### GitHub Copilot — 需验证

- 通过 OAuth 认证添加账号
- 多账号轮询理论上支持
- Issue #11 反映有时出错：「Github copilot 可以正常添加上，但总是出错」
- 30+ Copilot 账号的大规模场景未经验证

### 关键限制

- 多账号轮换的文档 (MULTI-ACCOUNT.md) 主要描述 Antigravity 场景
- Copilot 多账号的稳定性和轮换机制需要实际测试
- 没有每账号 RPM 限速配置（仅 429 被动切换）

## 开放 Issues（12 个，截至 2026-03-25）

### 高优先级关注

| # | 标题 | 影响 |
|---|------|------|
| #17 | Antigravity isn't working | Antigravity 源可能已失效 |
| #16 | Can get you banned? | 封号风险 |
| #12 | This version of Antigravity is no longer supported | Antigravity 版本过期 |
| #11 | Github copilot 可以正常添加上，但总是出错 | Copilot 稳定性 |

### 其他 Issues

| # | 标题 |
|---|------|
| #15 | Reasoning efforts |
| #14 | AntiGravity add account is not working |
| #8 | 可以支持 amazon kiro 吗？ |
| #6 | Failed to get user status: Language Server port not available |
| #5 | win11 打开 anti-api-start.bat 闪退 |
| #3 | 应该支持远程使用 API |
| #2 | 切换模型问题 |
| #1 | 网络连接失败 |

## 风险评估

### 高风险

1. **Copilot 多账号稳定性未验证** — Issue #11 已报告问题，30+ 账号大规模场景完全未经测试
2. **Antigravity 源可能失效** — Issues #12, #14, #17 均指向 Antigravity 不可用
3. **封号风险** — Issue #16 提出疑问，逆向工程使用可能违反 ToS

### 中风险

4. **项目活跃度下降** — 最后一次实质代码更新在 2026-03-17，之后主要是文档和打包工作
5. **小规模社区** — 339 stars, 12 open issues 无人回复，维护者精力有限
6. **无主动限速** — 只有 429 被动切换，没有主动的 RPM 限速保护

### 低风险

7. **MIT License** — 商用无法律风险
8. **技术栈现代** — Bun + Hono + TypeScript，二次开发友好

## 与 new-api 集成方案

### 配置方式

1. 部署 anti-api，添加 30+ Copilot 账号
2. 确认 anti-api 正常运行在 http://localhost:8964
3. 在 new-api 后台添加渠道：
   - 类型：OpenAI
   - Base URL：http://anti-api:8964
   - API Key：任意值（anti-api 不验证下游 Key）
   - 模型：根据 anti-api 支持的模型列表填写

### 备选方案

鉴于 anti-api 的 Copilot 多账号稳定性风险，建议同时评估：

1. **caozhiyuan/copilot-api** (426 stars, 活跃) — 单账号但更稳定，配合 new-api 多渠道实现轮询
   - 需要 N 个实例对应 N 个账号
   - new-api 原生多渠道负载均衡

2. **自研 Token Pool 中间件** — 在 copilot-api 基础上添加 Token 池
   - 完全可控
   - 开发成本约 1-2 天

3. **混合方案** — anti-api 管少量账号 + copilot-api 多实例管剩余账号
   - 降低单点风险

## 建议的验证步骤

在全面部署前，建议先做以下验证：

1. 部署 anti-api，添加 3-5 个 Copilot 账号
2. 模拟 50 人并发使用，观察 429 切换和稳定性
3. 连续运行 7 天，观察 Token 刷新和账号状态
4. 确认无封号风险后再扩展到 30+ 账号
5. 同步配置 new-api + 官方 OpenAI/Claude 渠道作为备用
