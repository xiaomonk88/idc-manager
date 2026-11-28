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

## 一、Linux / VPS 一键交互式 Docker 安装 / 升级 / 多开（推荐）

无需提前安装 Git 或 Python（若未安装 Docker 会自动安装）。直接执行下面任意一条命令即可进入**交互式向导**：

```bash
curl -fsSL https://raw.githubusercontent.com/xiaomonk88/idc-manager/main/install.sh | bash
```

### 交互式运行效果：

1. **在旧版安装目录内执行**：自动识别现有数据库，询问 `[1] 原地平滑升级当前实例（默认）` 或 `[2] 新建独立实例`；直接按回车即可无损升级并保留原端口、原密码与全部数据。
2. **部署新实例（或同机部署第 2 份、第 3 份）**：依次提示输入以下信息，**任何一项不输入直接按回车，都会自动生成不冲突的随机值**：
   - **实例名称/容器名**（回车默认随机如 `idc-k8m2`，避免同机多开容器重名）
   - **安装与数据目录**（回车默认 `/opt/<实例名>`）
   - **对外访问端口**（回车默认随机挑选未被占用的空闲端口，手输时自动检测占用）
   - **初始管理员账号**（回车默认随机如 `admin_x7p4`）
   - **初始管理员密码**（回车默认随机 12 位强密码）

### 日常管理命令

每个实例都会自动注册同名管理命令（例如单实例默认升级为 `idc-manager`，第 2 个实例若叫 `idc-k8m2` 则命令为 `idc-k8m2`）：

```bash
idc-manager update      # 拉取最新镜像并平滑升级（完整保留数据）
idc-manager status      # 查看容器运行状态
idc-manager logs        # 查看实时运行日志
idc-manager restart     # 重启服务
idc-manager stop        # 停止服务
idc-manager uninstall   # 卸载容器（默认保留 data 数据目录）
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
