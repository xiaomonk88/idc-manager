# Pinche / IDC 拼车管理面板 (v1.01)

轻量、清爽的网络线路与流量拼车管理后台系统 — 线路台账 / 拼车订阅管理 / 剩余时间与剩余价值动态折算 / Docker 一键安装部署。

[![Build & Publish Docker Image](https://github.com/xiaomonk88/idc-manager/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/xiaomonk88/idc-manager/actions/workflows/docker-publish.yml)

## 功能特性

- 🌐 **线路管理**：集中维护服务器名、运营商、IP 地址、网络协议（双栈/IPv4）、线路类型（家宽/商宽）、带宽网速、地区位置与商家链接，内置关联订阅防误删保护。
- 👥 **拼车订阅管理**：记录 TG 用户名、NS 用户名与等级、配置、独立 IP、价格、加入与到期时间、付款周期（月付/季付/半年付/年付）、付款方式与备注。
- ⏱ **实时计算与汇总**：
  - 自动拆分 **「正常用户」** 与 **「已取消用户」** 双表展示（已取消用户按取消时间倒序排列）。
  - 实时计算**剩余天数/小时**（临期变色预警、到期自动归入已取消）与**剩余价值**（按实际周期天数折算），表底自动汇总总金额与总剩余价值。
- ⚡ **高效运维交互**：支持按线路/周期筛选、多列点击排序、到期一键顺延续期恢复、单条订阅详情一键格式化复制。
- 💾 **在线备份与恢复**：后台内置「数据备份」页面，支持一键导出一致性 SQLite 快照到本地，以及拖拽上传 `.db` / `.bak` / `.zip` 备份一键恢复（覆盖前自动生成 `.bak` 兜底备份，支持旧版数据库表结构自动升级）。
- 🔐 **开箱即用**：JWT 登录鉴权 + `bcrypt` 密码哈希，首次启动自动生成高强度随机 `SECRET_KEY` 持久化至数据卷，支持在线修改管理员账号与密码。
- 📦 **Docker 一键部署**：GitHub Actions 自动构建 `linux/amd64` 与 `linux/arm64` 多架构镜像，数据挂载宿主机目录，平滑升级零丢失。

---

## 一、Linux / VPS 一键 Docker 安装部署（推荐）

无需提前安装 Git 或 Python（若服务器尚未安装 Docker，脚本会自动安装 Docker 与 Compose 插件并启动服务）：

### 1. 交互式一键安装（可自定义端口与管理员密码）

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/xiaomonk88/idc-manager/main/install.sh)
```

### 2. 全自动静默安装（自动生成随机强密码并在终端输出）

```bash
curl -fsSL https://raw.githubusercontent.com/xiaomonk88/idc-manager/main/install.sh | bash
```

也可以通过环境变量指定端口与初始管理员账号密码：

```bash
PORT=8157 ADMIN_USERNAME=admin ADMIN_PASSWORD=YourStrongPassword123 \
  bash <(curl -fsSL https://raw.githubusercontent.com/xiaomonk88/idc-manager/main/install.sh)
```

### 3. 同机多开（同一台服务器部署第 2 份或多份独立实例）

只需通过 `INSTALL_DIR` 和 `PORT` 指定**新的目录和端口**即可，脚本会自动隔离数据目录、容器名称与管理命令，与第 1 份完全互不影响：

```bash
INSTALL_DIR=/opt/idc-manager-2 PORT=8158 ADMIN_USERNAME=admin ADMIN_PASSWORD=你的密码 \
  bash <(curl -fsSL https://raw.githubusercontent.com/xiaomonk88/idc-manager/main/install.sh)
```

- 第 1 份管理命令：`idc-manager update / status / logs / restart`
- 第 2 份管理命令：`idc-manager-2 update / status / logs / restart`

### 4. 日常管理命令

安装完成后，可在服务器任意位置使用 `idc-manager` 命令管理服务：

```bash
idc-manager update      # 拉取最新镜像并平滑升级（完整保留数据）
idc-manager status      # 查看容器运行状态
idc-manager logs        # 查看实时运行日志
idc-manager restart     # 重启服务
idc-manager stop        # 停止服务
idc-manager uninstall   # 卸载容器（默认保留 /opt/idc-manager/data 数据目录）
```

---

## 二、Docker 单行命令或 Compose 部署

### 方式 A：`docker run` 一行命令快速启动

```bash
docker run -d \
  --name idc-manager \
  -p 8157:8000 \
  -v $(pwd)/data:/app/data \
  -e ADMIN_USERNAME=admin \
  -e ADMIN_PASSWORD=admin123 \
  --restart unless-stopped \
  ghcr.io/xiaomonk88/idc-manager:latest
```

浏览器访问：`http://<服务器IP>:8157`

### 方式 B：Docker Compose 部署

```bash
mkdir -p idc-manager && cd idc-manager
curl -fsSLO https://raw.githubusercontent.com/xiaomonk88/idc-manager/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/xiaomonk88/idc-manager/main/.env.example -o .env
# 按需编辑 .env 中的 PORT、ADMIN_USERNAME、ADMIN_PASSWORD
docker compose up -d
```

### 方式 C：克隆源码本地构建镜像

```bash
git clone https://github.com/xiaomonk88/idc-manager.git
cd idc-manager
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

---

## 三、本地直接运行（Python）

环境要求：Python 3.10+

```bash
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

- 访问地址：`http://127.0.0.1:8000`
- 默认初始账号：`admin` / `admin123`（首次登录后可在「账户设置」中修改）

---

## 四、数据持久化与备份

所有业务数据均保存在挂载的 `data/` 目录下：

- `data/pinche.db`：SQLite 数据库文件（包含管理员、线路与全部订阅记录）
- `data/.secret_key`：自动生成的 JWT 签名密钥

备份时只需打包 `data/` 目录即可完整迁移或恢复：

```bash
tar czf idc_manager_backup_$(date +%Y%m%d).tar.gz -C /opt/idc-manager data .env
```

---

## License

MIT
