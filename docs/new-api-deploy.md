# new-api Linux 部署指南

> **new-api** 是一个统一的 AI 模型网关和资产管理系统，支持将各种 LLM 转换为 OpenAI / Claude / Gemini 兼容格式。
>
> - 仓库地址：<https://github.com/QuantumNous/new-api>
> - 官方文档：<https://docs.newapi.pro/en/docs>
> - Docker 镜像：`calciumion/new-api:latest`
> - 许可证：AGPLv3

---

## 环境要求

| 组件 | 要求 |
|------|------|
| 操作系统 | Linux（Ubuntu 22.04+ 推荐） |
| Docker | 24+（方案一 / 方案二） |
| Docker Compose | v2+（方案一） |
| 数据库 | SQLite（默认）/ MySQL >= 5.7.8 / PostgreSQL >= 9.6 |
| 端口 | 3000（默认服务端口） |

---

## 方案一：Docker Compose 部署（推荐）

此方案一键拉起 new-api + PostgreSQL + Redis，适合生产环境。

### 1. 创建工作目录

```bash
mkdir -p /opt/new-api && cd /opt/new-api
```

### 2. 编写 docker-compose.yml

将以下内容保存为 `docker-compose.yml`：

```yaml
version: '3.4'

services:
  new-api:
    image: calciumion/new-api:latest
    container_name: new-api
    restart: always
    command: --log-dir /app/logs
    ports:
      - "3000:3000"
    volumes:
      - ./data:/data
      - ./logs:/app/logs
    environment:
      # ===== 数据库 =====
      # PostgreSQL（推荐）
      - SQL_DSN=postgresql://root:YourStrongPassword@postgres:5432/new-api
      # MySQL（如需使用，注释掉上面的 PostgreSQL DSN，取消下行注释）
      # - SQL_DSN=root:YourStrongPassword@tcp(mysql:3306)/new-api

      # ===== Redis =====
      - REDIS_CONN_STRING=redis://redis

      # ===== 通用 =====
      - TZ=Asia/Shanghai
      - ERROR_LOG_ENABLED=true
      - BATCH_UPDATE_ENABLED=true

      # ===== 多机部署时必须设置 =====
      # - SESSION_SECRET=替换为随机字符串
      # - CRYPTO_SECRET=替换为随机字符串

      # ===== 可选 =====
      # - STREAMING_TIMEOUT=300
      # - SYNC_FREQUENCY=60
    depends_on:
      - redis
      - postgres
    networks:
      - new-api-network
    healthcheck:
      test: ["CMD-SHELL", "wget -q -O - http://localhost:3000/api/status | grep -o '\"success\":\\s*true' || exit 1"]
      interval: 30s
      timeout: 10s
      retries: 3

  redis:
    image: redis:latest
    container_name: redis
    restart: always
    networks:
      - new-api-network

  postgres:
    image: postgres:15
    container_name: postgres
    restart: always
    environment:
      POSTGRES_USER: root
      POSTGRES_PASSWORD: YourStrongPassword   # 与上面 SQL_DSN 保持一致
      POSTGRES_DB: new-api
    volumes:
      - pg_data:/var/lib/postgresql/data
    networks:
      - new-api-network

volumes:
  pg_data:

networks:
  new-api-network:
    driver: bridge
```

> **安全提示：** 生产环境务必修改所有默认密码（`YourStrongPassword`）。

### 3. 环境变量说明

| 变量名 | 说明 | 默认值 |
|--------|------|--------|
| `SQL_DSN` | 数据库连接字符串，不设则使用 SQLite | - |
| `REDIS_CONN_STRING` | Redis 连接字符串 | - |
| `SESSION_SECRET` | 会话密钥（多机部署必设） | - |
| `CRYPTO_SECRET` | 加密密钥（使用 Redis 时必设） | - |
| `STREAMING_TIMEOUT` | 流式响应超时（秒） | `300` |
| `STREAM_SCANNER_MAX_BUFFER_MB` | 流扫描器最大行缓冲（MB） | `64` |
| `MAX_REQUEST_BODY_MB` | 请求体最大大小（MB），超出返回 413 | `32` |
| `BATCH_UPDATE_ENABLED` | 启用批量更新 | `false` |
| `ERROR_LOG_ENABLED` | 启用错误日志 | `false` |
| `SYNC_FREQUENCY` | 数据库定时同步间隔（秒） | - |
| `TZ` | 时区 | `Asia/Shanghai` |

完整变量列表：<https://docs.newapi.pro/en/docs/installation/config-maintenance/environment-variables>

### 4. 启动 / 停止 / 更新

```bash
# 启动（后台运行）
cd /opt/new-api
docker compose up -d

# 查看日志
docker compose logs -f new-api

# 停止服务
docker compose down

# 更新到最新版本
docker compose pull
docker compose up -d

# 查看运行状态
docker compose ps
```

---

## 方案二：Docker 单容器

适合快速测试或轻量部署，使用 SQLite 无需外部数据库。

### 使用 SQLite（最简）

```bash
docker run --name new-api -d --restart always \
  -p 3000:3000 \
  -e TZ=Asia/Shanghai \
  -v /opt/new-api/data:/data \
  calciumion/new-api:latest
```

### 使用 MySQL

```bash
docker run --name new-api -d --restart always \
  -p 3000:3000 \
  -e SQL_DSN="root:YourPassword@tcp(mysql-host:3306)/new-api" \
  -e TZ=Asia/Shanghai \
  -v /opt/new-api/data:/data \
  calciumion/new-api:latest
```

### 使用 PostgreSQL

```bash
docker run --name new-api -d --restart always \
  -p 3000:3000 \
  -e SQL_DSN="postgresql://root:YourPassword@pg-host:5432/new-api" \
  -e TZ=Asia/Shanghai \
  -v /opt/new-api/data:/data \
  calciumion/new-api:latest
```

> **提示：** `-v /opt/new-api/data:/data` 将数据持久化到宿主机，可替换为任意绝对路径。

---

## 方案三：二进制部署（无 Docker）

适合无法使用 Docker 的环境，直接运行 Go 编译的二进制文件。

### 1. 下载 Release

```bash
# 获取最新版本号
LATEST_VERSION=$(curl -sL https://api.github.com/repos/QuantumNous/new-api/releases/latest | grep '"tag_name"' | sed 's/.*"tag_name": "//;s/".*//')
echo "最新版本: ${LATEST_VERSION}"

# amd64（x86_64）
wget -O /usr/local/bin/new-api \
  "https://github.com/QuantumNous/new-api/releases/download/${LATEST_VERSION}/new-api-${LATEST_VERSION}"

# arm64（如 ARM 服务器）
wget -O /usr/local/bin/new-api \
  "https://github.com/QuantumNous/new-api/releases/download/${LATEST_VERSION}/new-api-arm64-${LATEST_VERSION}"

# 赋予执行权限
chmod +x /usr/local/bin/new-api
```

### 2. 创建数据目录和用户

```bash
# 创建专用用户
useradd -r -s /sbin/nologin newapi

# 创建数据和日志目录
mkdir -p /opt/new-api/data /opt/new-api/logs
chown -R newapi:newapi /opt/new-api
```

### 3. 创建 systemd 服务

将以下内容保存为 `/etc/systemd/system/new-api.service`：

```ini
[Unit]
Description=New API - AI Model Gateway
Documentation=https://github.com/QuantumNous/new-api
After=network.target
Wants=network-online.target

[Service]
Type=simple
User=newapi
Group=newapi
WorkingDirectory=/opt/new-api

ExecStart=/usr/local/bin/new-api --log-dir /opt/new-api/logs
Restart=always
RestartSec=5

# 环境变量
Environment="TZ=Asia/Shanghai"
Environment="PORT=3000"
# 使用 SQLite 时无需设置 SQL_DSN，数据自动存储在工作目录
# Environment="SQL_DSN=postgresql://root:YourPassword@127.0.0.1:5432/new-api"
# Environment="REDIS_CONN_STRING=redis://127.0.0.1:6379"
# Environment="SESSION_SECRET=替换为随机字符串"
# Environment="CRYPTO_SECRET=替换为随机字符串"

# 安全加固
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/new-api

[Install]
WantedBy=multi-user.target
```

### 4. 启动并设置开机自启

```bash
# 重新加载 systemd 配置
systemctl daemon-reload

# 启动服务
systemctl start new-api

# 设置开机自启
systemctl enable new-api

# 查看服务状态
systemctl status new-api

# 查看日志
journalctl -u new-api -f
```

### 5. 升级

```bash
# 停止服务
systemctl stop new-api

# 下载新版本（替换版本号）
LATEST_VERSION=$(curl -sL https://api.github.com/repos/QuantumNous/new-api/releases/latest | grep '"tag_name"' | sed 's/.*"tag_name": "//;s/".*//')
wget -O /usr/local/bin/new-api \
  "https://github.com/QuantumNous/new-api/releases/download/${LATEST_VERSION}/new-api-${LATEST_VERSION}"
chmod +x /usr/local/bin/new-api

# 重新启动
systemctl start new-api
```

---

## 初始配置

部署完成后，访问 `http://<服务器IP>:3000` 进入管理界面。

### 1. 默认管理员账号

| 用户名 | 密码 |
|--------|------|
| `root` | `123456` |

> **首次登录后请立即修改密码！** 路径：右上角头像 → 个人设置 → 修改密码

### 2. 添加渠道（以 anti-api 为例）

1. 登录管理后台，进入 **渠道管理**
2. 点击 **添加新的渠道**
3. 填写配置：
   - **类型**：选择 `OpenAI` 或对应的服务商类型
   - **名称**：`anti-api`（自定义标识）
   - **Base URL**：填入 anti-api 的接口地址，例如 `https://api.anti-api.com`
   - **密钥**：填入 anti-api 提供的 API Key
   - **模型**：勾选该渠道支持的模型（如 `gpt-4o`、`claude-3-5-sonnet` 等）
4. 点击 **提交** 保存

### 3. 创建用户和 API Key

**创建用户：**

1. 进入 **用户管理**
2. 点击 **添加新的用户**
3. 填写用户名、密码、设置额度
4. 提交

**创建 API Key：**

1. 进入 **令牌管理**（或切换到普通用户后操作）
2. 点击 **添加新的令牌**
3. 设置名称、额度、过期时间、可用模型范围
4. 提交后复制生成的 `sk-xxxx` 密钥

**验证 API Key：**

```bash
curl http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer sk-你的密钥" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-4o",
    "messages": [{"role": "user", "content": "Hello"}],
    "max_tokens": 100
  }'
```

---

## Nginx 反向代理

### 基础配置（支持 SSE 流式响应）

将以下内容保存为 `/etc/nginx/sites-available/new-api`：

```nginx
server {
    listen 80;
    server_name api.example.com;    # 替换为你的域名

    client_max_body_size 64m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # SSE 流式响应必须设置
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;

        # WebSocket 支持（Realtime API 需要）
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

启用站点：

```bash
ln -s /etc/nginx/sites-available/new-api /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

### HTTPS（Let's Encrypt）

```bash
# 安装 certbot
apt update && apt install -y certbot python3-certbot-nginx

# 申请证书（自动配置 Nginx）
certbot --nginx -d api.example.com

# 验证自动续期
certbot renew --dry-run
```

证书到期前会自动续期（certbot 自带 systemd timer）。完成后访问 `https://api.example.com` 即可。

---

## 运维

### 备份

**Docker Compose 部署：**

```bash
# 备份数据目录和数据库卷
cd /opt/new-api
tar czf backup-$(date +%Y%m%d).tar.gz data/ logs/

# 备份 PostgreSQL 数据库
docker exec postgres pg_dump -U root new-api > backup-db-$(date +%Y%m%d).sql
```

**二进制部署（SQLite）：**

```bash
# SQLite 数据文件在工作目录下
cp /opt/new-api/data/new-api.db /backup/new-api-$(date +%Y%m%d).db
```

**自动备份（cron）：**

```bash
# 每天凌晨 3 点自动备份
crontab -e
# 添加：
0 3 * * * cd /opt/new-api && tar czf /backup/new-api-$(date +\%Y\%m\%d).tar.gz data/ logs/ 2>/dev/null
```

### 日志

```bash
# Docker Compose
docker compose logs -f new-api              # 实时日志
docker compose logs --tail=100 new-api      # 最近 100 行

# 二进制部署
journalctl -u new-api -f                    # 实时日志
journalctl -u new-api --since "1 hour ago"  # 最近 1 小时
ls -la /opt/new-api/logs/                   # 应用日志文件
```

### 升级

**Docker Compose：**

```bash
cd /opt/new-api
docker compose pull          # 拉取最新镜像
docker compose up -d         # 重建容器
docker image prune -f        # 清理旧镜像
```

**二进制部署：**

```bash
systemctl stop new-api
# 下载新版本（见上方"方案三 - 升级"部分）
systemctl start new-api
```

### 排错

| 问题 | 排查方法 |
|------|----------|
| 页面无法访问 | `curl http://localhost:3000/api/status` 检查服务是否运行 |
| 数据库连接失败 | 检查 `SQL_DSN` 格式，确认数据库服务已启动 |
| 渠道测试失败 | 检查渠道 Base URL 和 API Key 是否正确 |
| 流式响应中断 | 增大 `STREAMING_TIMEOUT`，检查 Nginx `proxy_read_timeout` |
| 多机登录态丢失 | 确认所有节点设置了相同的 `SESSION_SECRET` |
| Redis 数据无法解密 | 确认所有节点设置了相同的 `CRYPTO_SECRET` |
| 容器健康检查失败 | `docker logs new-api` 查看启动错误 |
| 413 请求体过大 | 增大 `MAX_REQUEST_BODY_MB` 和 Nginx `client_max_body_size` |

**通用诊断命令：**

```bash
# 检查端口占用
ss -tlnp | grep 3000

# 检查 Docker 容器状态
docker ps -a | grep new-api

# 检查磁盘空间
df -h

# 检查内存使用
free -h
```
