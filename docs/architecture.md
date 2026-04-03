# Token 中转平台 - 架构方案文档

## 项目概述

商用 LLM API Token 中转平台，支持多模型供应商（OpenAI、Claude、Gemini 等），部署于 Cloudflare 基础设施之上，提供用户管理、额度控制、计费统计等功能。

---

## 方案对比

### 方案一：CF Workers 反向代理（最轻量）

| 维度 | 评价 |
|------|------|
| 部署难度 | 极低，几十行代码 |
| 功能 | 仅转发，无管理 |
| 成本 | 免费额度足够起步（每日 10 万次请求） |
| 适用场景 | 个人使用、简单转发 |

局限：无用户管理、无计费、无额度控制，不适合商用。

### 方案二：VPS 部署 new-api + CF 代理（功能最全）

使用 QuantumNous/new-api 开源项目（Go），Docker 部署到 VPS，CF 做前端代理。

| 维度 | 评价 |
|------|------|
| 部署难度 | 中等，需要 VPS + Docker |
| 功能 | 完整：多渠道、用户管理、计费、额度、日志 |
| 成本 | VPS 约 $3-5/月 + CF 免费 |
| 适用场景 | 商用、多用户 |

架构：用户 -> CF CDN/Workers -> VPS (new-api) -> 上游 API

优点：开箱即用、社区活跃、60+供应商、完整管理后台
缺点：需要维护VPS、Go二次开发门槛高、依赖MySQL/SQLite

### 方案三：全 CF 栈自建（Workers + D1 + KV）- 主选方案

完全基于 Cloudflare 生态从零开发。

| 维度 | 评价 |
|------|------|
| 部署难度 | 高，需要从零开发 |
| 功能 | 按需定制 |
| 成本 | CF 免费/付费计划，无 VPS 费用 |
| 适用场景 | 追求零运维、全球加速 |

架构：
- 用户 -> CF Workers (API 网关)
- D1 (SQLite): 用户、Token、额度、日志
- KV: 配置缓存、限流计数器
- R2: 日志归档（可选）
- Queues: 异步计费（可选）
- 上游 API (OpenAI / Claude / Gemini / ...)

优点：零运维、全球边缘部署、延迟低、成本极低
缺点：需从零开发、Workers CPU限制、D1高并发写入瓶颈

---

## 开源项目调研

### CF Workers 上运行的项目

| 项目 | Stars | D1/KV | 用户管理 | 计费 |
|------|-------|-------|---------|------|
| openai-cf-workers-ai | 279 | D1+KV | 无 | 无 |
| justjavac/openai-proxy | 939 | 无 | 无 | 无 |
| egoist/openai-proxy | 504 | 无 | 无 | 无 |
| cf-proxy-ex | 1,733 | 无 | 密码 | 无 |
| Portkey-AI/gateway | 11,145 | 无 | 企业版 | 企业版 |

### 功能完整但需要 VPS 的项目

| 项目 | Stars | 用户管理 | 计费 |
|------|-------|---------|------|
| songquanpeng/one-api | 31,274 | 有 | 有 |
| QuantumNous/new-api | 24,239 | 有 | 有 |
| coaidev/coai | 9,047 | 有 | 有 |
| BerriAI/litellm | 41,808 | 有 | 有 |
| MartialBE/one-hub | 2,734 | 有 | 有 |

关键结论：目前没有成熟开源项目同时满足 CF Workers 原生 + D1/KV + 多供应商 + 用户管理计费。

---

## 推荐方案

| 场景 | 推荐 |
|------|------|
| 快速上线商用 | 方案二：new-api + CF 代理 |
| 零运维 + 定制化 | 方案三：全 CF 栈自建 |
| 个人/测试用 | 方案一：Workers 反向代理 |

---

## 方案三技术栈

| 组件 | 技术选型 |
|------|---------|
| 运行时 | Cloudflare Workers |
| 框架 | Hono.js |
| 数据库 | Cloudflare D1 (SQLite) |
| 缓存 | Cloudflare KV |
| 对象存储 | Cloudflare R2 |
| 消息队列 | Cloudflare Queues |
| 前端 | Cloudflare Pages |
| 语言 | TypeScript |

### 数据库设计（D1）

用户表 users: id, username, password_hash, email, role, quota, used_quota, status, created_at
API Key 表 api_keys: id, user_id, key_hash, name, quota, used_quota, models, status, expires_at
渠道表 channels: id, name, provider, base_url, api_key, models, priority, weight, status, max_rpm
使用日志 usage_logs: id, user_id, api_key_id, channel_id, model, prompt_tokens, completion_tokens, total_tokens, cost, latency_ms, status_code
模型定价 model_pricing: id, model, prompt_price, completion_price, currency

### API 路由

兼容 OpenAI:
- POST /v1/chat/completions
- POST /v1/completions
- POST /v1/embeddings
- GET /v1/models

管理接口:
- POST /api/auth/login, /api/auth/register
- GET/POST/DELETE /api/keys
- GET/POST/PUT/DELETE /api/channels
- GET /api/usage, /api/usage/dashboard

---

## CF Workers 限制

| 限制项 | 免费 | 付费 ($5/月) |
|--------|------|-------------|
| 请求数 | 10万/天 | 1000万/月 |
| CPU 时间 | 10ms | 50ms/30s |
| KV 读取 | 10万/天 | 1000万/月 |
| D1 行读取 | 500万/天 | 250亿/月 |
| D1 行写入 | 10万/天 | 5000万/月 |

## 最终方案：anti-api + new-api（内部商用）

### 背景

- 公司内部约 50 人使用
- 计划开通 30+ GitHub Copilot 账号
- 收费为内部流转机制，非对外商业化
- 请求量级待观察，需可弹性扩展

### 架构

```
30+ GitHub Copilot 账号
          |
    ink1ing/anti-api（单实例）
    - 管理所有 Copilot Token
    - 429 限流自动切号
    - 每账号配额监控面板
    - 暴露 OpenAI/Anthropic 兼容 API
          |
       new-api（单实例）
    - 员工账号管理（50 人）
    - 部门/团队额度分配
    - 内部计费统计
    - 多渠道管理
          |
      公司内部员工
      (统一 sk-xxxx Key 访问)
```

### 为什么选这个方案

| 需求 | 解决方式 |
|------|---------|
| 30+ Copilot 账号管理 | anti-api 原生多 Token 池，429 自动切号 |
| 50 人用户管理 | new-api 用户系统 + API Key 管理 |
| 内部计费流转 | new-api 额度/用量统计，按部门分组 |
| 不想维护 30+ 实例 | anti-api 单实例管理所有 Token |
| 后续可扩展其他 API | new-api 多渠道，随时加 OpenAI/Claude 直接 Key |

### 组件说明

#### 1. ink1ing/anti-api

- GitHub: ink1ing/anti-api (339 stars, 活跃维护)
- 功能: 将 GitHub Copilot API 转为 OpenAI/Anthropic 兼容格式
- 多账号特性:
  - 自动扫描管理多个 Copilot 认证文件
  - 429 错误自动切换到下一个账号
  - 每账号动态模型获取
  - 配额监控仪表盘
- 支持来源: Antigravity, Codex, GitHub Copilot, Zed

#### 2. QuantumNous/new-api

- GitHub: QuantumNous/new-api (24,239 stars, 活跃维护)
- 功能: 统一 LLM API 管理网关
- 核心能力:
  - 用户管理 + 分组
  - API Key 生成与管理
  - 额度控制与计费
  - 渠道管理（多上游 + 负载均衡 + 故障转移）
  - 完整管理后台 UI
  - 支持 60+ 模型供应商

### 部署方案

Docker Compose 单机部署（50 人规模足够）：

```yaml
version: '3.8'

services:
  anti-api:
    build:
      context: ./anti-api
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

  new-api:
    image: calciumion/new-api:latest
    container_name: new-api
    restart: always
    ports:
      - "3000:3000"
    volumes:
      - ./new-api/data:/data
    environment:
      - SQL_DSN=  # 留空默认使用 SQLite，或填 MySQL 连接串如 root:password@tcp(host:3306)/new-api
      - TZ=Asia/Shanghai
    depends_on:
      - anti-api
```

### new-api 渠道配置

在 new-api 管理后台添加渠道：

| 配置项 | 值 |
|--------|-----|
| 渠道类型 | OpenAI |
| Base URL | http://anti-api:8964 |
| 模型 | 按 anti-api 支持的模型填写 |
| 优先级 | 0 |
| 权重 | 1 |
| 每分钟限速 | 根据 30 个账号总容量设定 |

### 员工使用方式

1. 管理员在 new-api 后台创建账号，分配额度
2. 员工登录 new-api 面板，生成自己的 API Key (sk-xxxx)
3. 在 IDE/工具中配置：
   - API Base URL: https://你的域名
   - API Key: sk-xxxx
4. 像使用 OpenAI API 一样正常调用

### 扩展性

| 场景 | 操作 |
|------|------|
| 增加 Copilot 账号 | anti-api 配置中加 Token 即可 |
| 接入 OpenAI/Claude 直接 API | new-api 后台新增渠道 |
| 人员增长到 100+ | 单机仍可支撑，必要时分离数据库 |
| 需要高可用 | anti-api + new-api 各 2 实例 + Nginx |

### 风险提醒

1. 合规风险: GitHub Copilot ToS 禁止 API 用于第三方转售。内部使用风险较低，但每个账号需对应合法订阅。
2. 稳定性: copilot-api 类项目依赖逆向工程，GitHub 可能随时更改认证方式。建议同时配置官方 API 渠道作为备用。
3. Token 过期: Copilot Token 有时效，anti-api 有自动刷新机制，但需监控。

### 替代方案

鉴于 anti-api 的 Copilot 多账号稳定性风险（详见 [anti-api 深入分析](anti-api-analysis.md)），另有基于 `caozhiyuan/copilot-api` 多实例 + 自研 Token Pool 的替代架构方案，详见 [Token Pool 设计方案](token-pool-design.md)。