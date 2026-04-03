# Token Pool 设计方案

## 背景

> 本方案是 [architecture.md](architecture.md) 中"anti-api + new-api"最终方案的**替代架构**，针对 anti-api 多账号稳定性风险而设计。两种方案可根据实际验证结果择一部署。

基于调研结论（详见 [anti-api 深入分析](anti-api-analysis.md)）：
- `ink1ing/anti-api` 的 Copilot 多账号稳定性未经验证
- `caozhiyuan/copilot-api` 单账号稳定、活跃维护
- 没有开箱即用的 30+ Copilot 账号池方案

因此选择**自研薄层 Token Pool**，基于 `caozhiyuan/copilot-api` 实现多账号轮询。

## 最终架构

```
30+ GitHub Copilot 账号
          |
  Token Pool Service（自研，~100行代码）
  - 维护 Token 数组
  - 轮询分发（Round Robin）
  - 429/503 自动切号
  - Token 健康检测
  - 暴露统一 OpenAI 兼容 API
          |
  caozhiyuan/copilot-api（每账号一个轻量实例）
  - 每实例仅处理单账号认证
  - 端口：8081, 8082, ... 8110
          |
       new-api（单实例）
  - 用户管理（50人）
  - 额度控制与计费
  - 内部流转统计
          |
      公司内部员工
```

## Token Pool Service 设计

### 核心职责

1. **实例注册表**：维护所有 copilot-api 实例的地址和状态
2. **请求分发**：Round Robin + 加权轮询
3. **故障检测**：429/503 响应自动标记实例不可用，冷却期后恢复
4. **健康探测**：定期 ping 所有实例，剔除僵死实例
5. **流量代理**：完整透传请求/响应，包括 SSE 流式输出

### 状态机

```
实例状态:
  HEALTHY   → 正常接收请求
  COOLING   → 触发 429，冷却 60s 后恢复
  DEAD      → 健康探测失败，不参与分发
  DISABLED  → 手动下线
```

### 接口设计

```
# 代理接口（转发给下游 copilot-api 实例）
POST /v1/chat/completions
POST /v1/completions
POST /v1/embeddings
GET  /v1/models

# 管理接口
GET  /admin/instances          # 查看所有实例状态
POST /admin/instances          # 注册新实例
DELETE /admin/instances/:id    # 下线实例
POST /admin/instances/:id/enable   # 手动恢复实例
POST /admin/instances/:id/disable  # 手动下线实例
GET  /admin/stats              # 请求统计
```

### 技术选型

| 组件 | 选型 | 原因 |
|------|------|------|
| 运行时 | Node.js / Bun | 与 copilot-api 同技术栈，熟悉度高 |
| 框架 | Hono | 轻量，支持 SSE 流式，Worker/Node 通用 |
| 状态存储 | 内存（Map） | 50人规模无需持久化，重启重载配置即可 |
| 配置 | 环境变量 + JSON 文件 | 简单可控 |

### 伪代码逻辑

```typescript
// Token Pool 核心逻辑（~100行）
const instances: Instance[] = loadInstances(); // 从配置加载
let cursor = 0;

function getNextInstance(): Instance | null {
  const healthy = instances.filter(i => i.status === 'HEALTHY');
  if (healthy.length === 0) return null;
  const inst = healthy[cursor % healthy.length];
  cursor++;
  return inst;
}

async function proxyRequest(req: Request): Promise<Response> {
  const inst = getNextInstance();
  if (!inst) return new Response('No healthy instances', { status: 503 });
  
  const resp = await fetch(`${inst.baseUrl}${new URL(req.url).pathname}`, {
    method: req.method,
    headers: req.headers,
    body: req.body,
  });
  
  if (resp.status === 429 || resp.status === 503) {
    inst.status = 'COOLING';
    setTimeout(() => inst.status = 'HEALTHY', 60_000);
    return proxyRequest(req); // 重试，自动选下一个实例
  }
  
  return resp; // 透传，包括流式 SSE
}
```

### 配置文件（instances.json）

> 注意：`baseUrl` 中的端口必须与 Docker Compose 中各 copilot-api 服务的宿主机映射端口一致
> （如 copilot-01 映射 8081:8080，则 baseUrl 为 `http://localhost:8081`）。
> 若 Token Pool 与 copilot-api 在同一 Docker 网络中，可改用容器名 + 容器内部端口
> （如 `http://copilot-01:8080`）。

```json
{
  "instances": [
    { "id": "copilot-01", "baseUrl": "http://localhost:8081", "account": "account1@company.com" },
    { "id": "copilot-02", "baseUrl": "http://localhost:8082", "account": "account2@company.com" },
    { "id": "copilot-03", "baseUrl": "http://localhost:8083", "account": "account3@company.com" }
  ],
  "healthCheck": {
    "interval": 30000,
    "timeout": 5000
  },
  "cooling": {
    "duration": 60000,
    "maxRetries": 3
  }
}
```

## 部署方案

### Docker Compose 完整配置

```yaml
version: '3.8'

services:
  # Token Pool Service（自研）
  # 注意：需要先创建 ./token-pool 目录并包含 Dockerfile，
  # 或改为使用预构建镜像：image: your-registry/token-pool:latest
  token-pool:
    build: ./token-pool
    container_name: token-pool
    restart: always
    ports:
      - "8080:8080"
    volumes:
      - ./token-pool/instances.json:/app/instances.json
    environment:
      - PORT=8080
      - ADMIN_KEY=your-admin-secret

  # copilot-api 实例（每个账号一个，用 Docker Scale 管理）
  # 实际部署时通过脚本批量生成 30+ 个服务
  copilot-01:
    image: caozhiyuan/copilot-api:latest
    restart: always
    environment:
      # 环境变量名需根据 caozhiyuan/copilot-api 实际版本确认，
      # 可能是 GITHUB_TOKEN 或 COPILOT_TOKEN，请查阅项目 README
      - GITHUB_TOKEN=${COPILOT_TOKEN_01}
    ports:
      - "8081:8080"

  copilot-02:
    image: caozhiyuan/copilot-api:latest
    restart: always
    environment:
      - GITHUB_TOKEN=${COPILOT_TOKEN_02}
    ports:
      - "8082:8080"

  # ... 重复到 copilot-30

  # new-api（用户管理层）
  new-api:
    image: calciumion/new-api:latest
    container_name: new-api
    restart: always
    ports:
      - "3000:3000"
    volumes:
      - ./new-api/data:/data
    environment:
      - TZ=Asia/Shanghai
    depends_on:
      - token-pool
```

### 批量生成脚本

30+ 账号手动写 Compose 太繁琐，用脚本生成：

```bash
#!/bin/bash
# generate-compose.sh
# 用法: bash generate-compose.sh > docker-compose.copilot.yaml
# 将下方 TOKENS 数组替换为实际的 GitHub Copilot Token

TOKENS=(
  "ghp_token1"
  "ghp_token2"
  "ghp_token3"
  # ... 按需添加更多 token，每行一个
  # "ghp_token30"
)

# 输出 compose 文件头部
cat <<'HEADER'
version: '3.8'

services:
HEADER

# 为每个 token 生成一个 copilot-api 服务
for i in "${!TOKENS[@]}"; do
  PORT=$((8081 + i))
  NAME=$(printf 'copilot-%02d' $((i+1)))
  TOKEN="${TOKENS[$i]}"
  cat <<EOF
  ${NAME}:
    image: caozhiyuan/copilot-api:latest
    restart: always
    environment:
      # 环境变量名需根据 caozhiyuan/copilot-api 实际版本确认
      - GITHUB_TOKEN=${TOKEN}
    ports:
      - "${PORT}:8080"

EOF
done
```

### new-api 渠道配置

| 配置项 | 值 |
|--------|-----|
| 渠道类型 | OpenAI |
| Base URL | http://token-pool:8080 |
| API Key | 任意（Token Pool 不验证） |
| 模型 | gpt-4o, claude-3-5-sonnet（按 copilot-api 支持填） |

## 开发优先级

### 阶段一：MVP（1-2天）

- [ ] Token Pool Service 核心代理逻辑
- [ ] Round Robin 轮询
- [ ] 429 自动切号
- [ ] instances.json 配置加载

### 阶段二：稳定化（3-5天）

- [ ] 健康探测（定时 ping）
- [ ] 重试逻辑（最多 N 次，每次换实例）
- [ ] 管理接口（查看实例状态）
- [ ] 日志记录（每个实例请求量）

### 阶段三：运营化（按需）

- [ ] Dashboard Web UI
- [ ] 告警（实例全部 COOLING 时通知）
- [ ] 动态添加/移除实例（无需重启）
- [ ] 实例权重配置（按账号配额差异调整）

## 风险与缓解

| 风险 | 缓解措施 |
|------|---------|
| copilot-api 认证方式变更 | 锁定版本，监控 upstream 更新 |
| 30 个实例内存占用高 | 每个 Node.js 实例约 50-80MB，30 个 ≈ 1.5-2.4GB，需要足够内存的服务器 |
| 全部账号同时触发 429 | 设置全局 RPM 限制，防止突发流量打爆所有账号 |
| Token 失效 | 定期验证 Token 有效性，失效自动标记 DEAD 并告警 |
| 单点故障（Token Pool 挂掉）| 前期接受，后期可双实例 + Nginx |

## 备选方案

如果自研 Token Pool 开发成本不可接受，退而求其次：

1. **anti-api**：直接试用，测试 30 个 Copilot 账号的实际效果
2. **new-api 多渠道**：用 10 个 copilot-api 实例（每实例管 3 个账号，手动轮换），new-api 做渠道负载均衡
3. **litellm**：litellm proxy 支持多 base_url 负载均衡，可以把多个 copilot-api 实例配置为多个 provider
