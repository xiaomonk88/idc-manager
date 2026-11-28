#!/usr/bin/env bash
set -euo pipefail

REPO_OWNER="xiaomonk88"
REPO_NAME="idc-manager"
IMAGE="ghcr.io/${REPO_OWNER}/${REPO_NAME}:latest"
RAW_BASE="https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/main"
TARBALL_URL="https://codeload.github.com/${REPO_OWNER}/${REPO_NAME}/tar.gz/refs/heads/main"

INSTALL_DIR="${INSTALL_DIR:-/opt/idc-manager}"
CLI_PATH="/usr/local/bin/idc-manager"

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m'

info()  { echo -e "${CYAN}[INFO]${NC} $*"; }
ok()    { echo -e "${GREEN}[OK]${NC} $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC} $*"; }
err()   { echo -e "${RED}[ERROR]${NC} $*" >&2; exit 1; }

if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
  else
    err "请使用 root 用户运行此脚本，或先安装 sudo。"
  fi
else
  SUDO=""
fi

random_str() {
  local len="${1:-16}"
  tr -dc 'A-Za-z0-9' </dev/urandom | head -c "${len}" || openssl rand -hex "$((len / 2))"
}

ensure_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    info "未检测到 Docker，正在自动安装 Docker..."
    curl -fsSL https://get.docker.com | $SUDO sh
    $SUDO systemctl enable --now docker || true
    ok "Docker 安装完成"
  fi

  if ! $SUDO docker compose version >/dev/null 2>&1; then
    info "正在安装 Docker Compose 插件..."
    if command -v apt-get >/dev/null 2>&1; then
      $SUDO apt-get update && $SUDO apt-get install -y docker-compose-plugin
    elif command -v yum >/dev/null 2>&1; then
      $SUDO yum install -y docker-compose-plugin
    else
      err "无法自动安装 docker compose 插件，请手动安装后重试。"
    fi
  fi
}

install_cli() {
  $SUDO tee "${CLI_PATH}" >/dev/null <<EOF
#!/usr/bin/env bash
set -euo pipefail
INSTALL_DIR="${INSTALL_DIR}"
cd "\${INSTALL_DIR}"

case "\${1:-help}" in
  update)
    echo "[INFO] 正在更新 idc-manager..."
    if docker compose pull; then
      docker compose up -d
    else
      echo "[WARN] 远端镜像拉取失败，尝试从 GitHub 源码构建更新..."
      tmp_dir=\$(mktemp -d)
      curl -fsSL "${TARBALL_URL}" | tar -xz -C "\${tmp_dir}" --strip-components=1
      cp -r "\${tmp_dir}/Dockerfile" "\${tmp_dir}/requirements.txt" "\${tmp_dir}/app" "\${INSTALL_DIR}/"
      rm -rf "\${tmp_dir}"
      docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
    fi
    echo "[OK] 更新完成（数据已完整保留）"
    ;;
  status)
    docker compose ps
    ;;
  logs)
    docker compose logs -f --tail=100
    ;;
  restart)
    docker compose restart
    echo "[OK] 已重启"
    ;;
  stop)
    docker compose stop
    echo "[OK] 已停止"
    ;;
  start)
    docker compose up -d
    echo "[OK] 已启动"
    ;;
  uninstall)
    docker compose down
    rm -f "${CLI_PATH}"
    echo "[OK] 容器已卸载（数据目录 \${INSTALL_DIR}/data 已保留，如需彻底清除请手动删除）"
    ;;
  *)
    echo "用法: idc-manager {update|status|logs|restart|stop|start|uninstall}"
    ;;
esac
EOF
  $SUDO chmod +x "${CLI_PATH}"
}

main() {
  echo -e "${CYAN}================================================${NC}"
  echo -e "${CYAN}     Pinche / IDC 拼车管理面板 一键部署脚本     ${NC}"
  echo -e "${CYAN}================================================${NC}"

  ensure_docker
  $SUDO mkdir -p "${INSTALL_DIR}/data"

  ENV_FILE="${INSTALL_DIR}/.env"
  IS_NEW_ENV=0

  if [ -f "${ENV_FILE}" ]; then
    info "检测到已有配置文件 ${ENV_FILE}，将保留现有配置与数据。"
    # shellcheck disable=SC1090
    source "${ENV_FILE}"
  else
    IS_NEW_ENV=1
    DEFAULT_PORT="${PORT:-8157}"
    DEFAULT_USER="${ADMIN_USERNAME:-admin}"
    DEFAULT_PASS="${ADMIN_PASSWORD:-}"

    if [ -t 0 ] && [ -z "${PORT:-}" ] && [ -z "${ADMIN_PASSWORD:-}" ]; then
      read -r -p "请输入对外访问端口 [默认 ${DEFAULT_PORT}]: " INPUT_PORT
      PORT="${INPUT_PORT:-${DEFAULT_PORT}}"

      read -r -p "请输入初始管理员用户名 [默认 ${DEFAULT_USER}]: " INPUT_USER
      ADMIN_USERNAME="${INPUT_USER:-${DEFAULT_USER}}"

      GEN_PASS="$(random_str 12)"
      read -r -p "请输入初始管理员密码 [回车自动生成随机密码 ${GEN_PASS}]: " INPUT_PASS
      ADMIN_PASSWORD="${INPUT_PASS:-${GEN_PASS}}"
    else
      PORT="${DEFAULT_PORT}"
      ADMIN_USERNAME="${DEFAULT_USER}"
      if [ -z "${DEFAULT_PASS}" ]; then
        ADMIN_PASSWORD="$(random_str 12)"
      else
        ADMIN_PASSWORD="${DEFAULT_PASS}"
      fi
    fi

    SECRET_KEY="${SECRET_KEY:-$(random_str 32)}"

    $SUDO tee "${ENV_FILE}" >/dev/null <<EOF
PORT=${PORT}
ADMIN_USERNAME=${ADMIN_USERNAME}
ADMIN_PASSWORD=${ADMIN_PASSWORD}
SECRET_KEY=${SECRET_KEY}
EOF
    $SUDO chmod 600 "${ENV_FILE}"
  fi

  $SUDO tee "${INSTALL_DIR}/docker-compose.yml" >/dev/null <<EOF
services:
  idc-manager:
    image: ${IMAGE}
    container_name: idc-manager
    ports:
      - "\${PORT:-8157}:8000"
    volumes:
      - ./data:/app/data
    environment:
      - ADMIN_USERNAME=\${ADMIN_USERNAME:-admin}
      - ADMIN_PASSWORD=\${ADMIN_PASSWORD:-admin123}
      - SECRET_KEY=\${SECRET_KEY:-}
    restart: unless-stopped
EOF

  $SUDO tee "${INSTALL_DIR}/docker-compose.build.yml" >/dev/null <<'EOF'
services:
  idc-manager:
    build: .
EOF

  cd "${INSTALL_DIR}"
  info "正在拉取预构建镜像 ${IMAGE} ..."
  if $SUDO docker compose pull; then
    $SUDO docker compose up -d
  else
    warn "预构建镜像暂不可用或网络受限，正在自动下载源码并在本地构建启动..."
    TMP_DIR="$(mktemp -d)"
    curl -fsSL "${TARBALL_URL}" | tar -xz -C "${TMP_DIR}" --strip-components=1
    $SUDO cp -r "${TMP_DIR}/Dockerfile" "${TMP_DIR}/requirements.txt" "${TMP_DIR}/app" "${INSTALL_DIR}/"
    rm -rf "${TMP_DIR}"
    $SUDO docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
  fi

  install_cli

  SERVER_IP="$(curl -fsSL --max-time 4 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo '127.0.0.1')"

  echo ""
  ok "拼车管理面板 (v1.01) 部署成功！"
  echo -e "------------------------------------------------"
  echo -e " 访问地址: ${GREEN}http://${SERVER_IP}:${PORT:-8157}${NC}"
  if [ "${IS_NEW_ENV}" -eq 1 ]; then
    echo -e " 初始账号: ${GREEN}${ADMIN_USERNAME}${NC}"
    echo -e " 初始密码: ${GREEN}${ADMIN_PASSWORD}${NC}"
  else
    echo -e " 账号密码: 保持原有数据库中的管理员账号不变"
  fi
  echo -e " 数据目录: ${INSTALL_DIR}/data"
  echo -e " 管理命令: ${CYAN}idc-manager {update|status|logs|restart|stop|uninstall}${NC}"
  echo -e "------------------------------------------------"
}

main "$@"
