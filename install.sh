#!/usr/bin/env bash
set -euo pipefail

REPO_OWNER="xiaomonk88"
REPO_NAME="idc-manager"
IMAGE="ghcr.io/${REPO_OWNER}/${REPO_NAME}:latest"
RAW_BASE="https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/main"
TARBALL_URL="https://codeload.github.com/${REPO_OWNER}/${REPO_NAME}/tar.gz/refs/heads/main"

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

# 自动识别当前目录是否已有旧版 Docker 部署（含 data/pinche.db 或旧版 docker-compose.yml）
if [ -z "${INSTALL_DIR:-}" ]; then
  if [ -f "$(pwd)/data/pinche.db" ] || { [ -f "$(pwd)/docker-compose.yml" ] && grep -qE "idc-manager|pinche" "$(pwd)/docker-compose.yml" 2>/dev/null; }; then
    INSTALL_DIR="$(pwd)"
    IN_PLACE_UPGRADE=1
  else
    INSTALL_DIR="/opt/idc-manager"
    IN_PLACE_UPGRADE=0
  fi
else
  # 转为绝对路径，方便生成独立实例名
  $SUDO mkdir -p "${INSTALL_DIR}"
  INSTALL_DIR="$(cd "${INSTALL_DIR}" && pwd)"
  IN_PLACE_UPGRADE=0
fi

# 根据目录名推导默认容器名与管理命令名（支持同机多实例互不冲突）
DIR_SLUG="$(basename "${INSTALL_DIR}" | tr -cd 'a-zA-Z0-9_-')"
if [ "${INSTALL_DIR}" = "/opt/idc-manager" ] || [ -z "${DIR_SLUG}" ] || [ "${DIR_SLUG}" = "idc" ]; then
  DEFAULT_CONTAINER_NAME="idc-manager"
else
  DEFAULT_CONTAINER_NAME="${DIR_SLUG}"
fi

random_str() {
  local len="${1:-16}"
  tr -dc 'A-Za-z0-9' </dev/urandom | head -c "${len}" || openssl rand -hex "$((len / 2))"
}

port_in_use() {
  local p="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -tuln 2>/dev/null | grep -qE ":${p}[[:space:]]"
  elif command -v netstat >/dev/null 2>&1; then
    netstat -tuln 2>/dev/null | grep -qE ":${p}[[:space:]]"
  else
    return 1
  fi
}

next_free_port() {
  local p="${1:-8157}"
  while port_in_use "${p}"; do
    p=$((p + 1))
  done
  echo "${p}"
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
  local cli_name="$1"
  local cli_path="/usr/local/bin/${cli_name}"
  $SUDO tee "${cli_path}" >/dev/null <<EOF
#!/usr/bin/env bash
set -euo pipefail
INSTALL_DIR="${INSTALL_DIR}"
cd "\${INSTALL_DIR}"

case "\${1:-help}" in
  update)
    echo "[INFO] 正在更新 ${cli_name} (目录: \${INSTALL_DIR})..."
    if [ -f "\${INSTALL_DIR}/data/pinche.db" ]; then
      cp "\${INSTALL_DIR}/data/pinche.db" "\${INSTALL_DIR}/data/pinche.db.bak"
    fi
    if docker compose pull; then
      docker compose up -d --remove-orphans
    else
      echo "[WARN] 远端镜像拉取失败，尝试从 GitHub 源码构建更新..."
      tmp_dir=\$(mktemp -d)
      curl -fsSL "${TARBALL_URL}" | tar -xz -C "\${tmp_dir}" --strip-components=1
      cp -r "\${tmp_dir}/Dockerfile" "\${tmp_dir}/requirements.txt" "\${tmp_dir}/app" "\${INSTALL_DIR}/"
      rm -rf "\${tmp_dir}"
      docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build --remove-orphans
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
    rm -f "${cli_path}"
    echo "[OK] 容器已卸载（数据目录 \${INSTALL_DIR}/data 已保留，如需彻底清除请手动删除）"
    ;;
  *)
    echo "用法: ${cli_name} {update|status|logs|restart|stop|start|uninstall}"
    ;;
esac
EOF
  $SUDO chmod +x "${cli_path}"
}

main() {
  echo -e "${CYAN}================================================${NC}"
  echo -e "${CYAN}     Pinche / IDC 管理面板 一键安装/升级脚本     ${NC}"
  echo -e "${CYAN}================================================${NC}"

  ensure_docker
  $SUDO mkdir -p "${INSTALL_DIR}/data"

  HAS_EXISTING_DB=0
  if [ -f "${INSTALL_DIR}/data/pinche.db" ]; then
    HAS_EXISTING_DB=1
    BAK_NAME="pinche.db.bak_$(date +%Y%m%d_%H%M%S)"
    $SUDO cp "${INSTALL_DIR}/data/pinche.db" "${INSTALL_DIR}/data/${BAK_NAME}"
    $SUDO cp "${INSTALL_DIR}/data/pinche.db" "${INSTALL_DIR}/data/pinche.db.bak"
    ok "检测到现有数据库，已自动创建升级前备份: ${INSTALL_DIR}/data/${BAK_NAME}"
  fi

  if [ "${IN_PLACE_UPGRADE}" -eq 1 ]; then
    info "检测到当前目录旧版部署 (${INSTALL_DIR})，将执行原地平滑升级..."
  fi

  # 尝试从当前目录旧版 docker-compose.yml 提取原有容器名、端口与 SECRET_KEY
  OLD_PORT=""
  OLD_SECRET=""
  OLD_CONTAINER=""
  if [ -f "${INSTALL_DIR}/docker-compose.yml" ]; then
    OLD_PORT="$(sed -nE 's/.*["'\'']?([0-9]+):8000["'\'']?.*/\1/p' "${INSTALL_DIR}/docker-compose.yml" | head -n 1 || true)"
    OLD_SECRET="$(sed -nE 's/.*SECRET_KEY=([^"'\''[:space:]]+).*/\1/p' "${INSTALL_DIR}/docker-compose.yml" | head -n 1 || true)"
    OLD_CONTAINER="$(sed -nE 's/^[[:space:]]*container_name:[[:space:]]*([^"'\''[:space:]#]+).*/\1/p' "${INSTALL_DIR}/docker-compose.yml" | head -n 1 || true)"
    case "${OLD_SECRET}" in *\$\{*) OLD_SECRET="" ;; esac
    case "${OLD_CONTAINER}" in *\$\{*) OLD_CONTAINER="" ;; esac
  fi

  ENV_FILE="${INSTALL_DIR}/.env"
  IS_NEW_DB_INSTALL=0

  if [ -f "${ENV_FILE}" ]; then
    info "检测到已有配置文件 ${ENV_FILE}，将沿用现有配置。"
    # shellcheck disable=SC1090
    source "${ENV_FILE}"
    CONTAINER_NAME="${CONTAINER_NAME:-${OLD_CONTAINER:-${DEFAULT_CONTAINER_NAME}}}"
  else
    CONTAINER_NAME="${CONTAINER_NAME:-${OLD_CONTAINER:-${DEFAULT_CONTAINER_NAME}}}"
    # 若是全新实例且同名容器已被其它目录占用，自动附加后缀避免误删第一份容器
    if [ "${HAS_EXISTING_DB}" -eq 0 ] && [ ! -f "${INSTALL_DIR}/docker-compose.yml" ]; then
      if $SUDO docker ps -a --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
        CONTAINER_NAME="${CONTAINER_NAME}-2"
      fi
    fi

    SUGGEST_PORT="${PORT:-${OLD_PORT:-8157}}"
    if [ "${HAS_EXISTING_DB}" -eq 0 ] && [ -z "${PORT:-}" ] && [ -z "${OLD_PORT}" ]; then
      SUGGEST_PORT="$(next_free_port 8157)"
    fi

    DEFAULT_USER="${ADMIN_USERNAME:-admin}"
    DEFAULT_PASS="${ADMIN_PASSWORD:-}"

    if [ "${HAS_EXISTING_DB}" -eq 1 ]; then
      PORT="${SUGGEST_PORT}"
      ADMIN_USERNAME="${DEFAULT_USER}"
      ADMIN_PASSWORD="${DEFAULT_PASS:-admin123}"
      SECRET_KEY="${SECRET_KEY:-${OLD_SECRET:-$(random_str 32)}}"
    else
      IS_NEW_DB_INSTALL=1
      if [ -t 0 ] && [ -z "${PORT:-}" ] && [ -z "${ADMIN_PASSWORD:-}" ]; then
        read -r -p "请输入对外访问端口 [默认 ${SUGGEST_PORT}]: " INPUT_PORT
        PORT="${INPUT_PORT:-${SUGGEST_PORT}}"

        read -r -p "请输入初始管理员用户名 [默认 ${DEFAULT_USER}]: " INPUT_USER
        ADMIN_USERNAME="${INPUT_USER:-${DEFAULT_USER}}"

        GEN_PASS="$(random_str 12)"
        read -r -p "请输入初始管理员密码 [回车自动生成随机密码 ${GEN_PASS}]: " INPUT_PASS
        ADMIN_PASSWORD="${INPUT_PASS:-${GEN_PASS}}"
      else
        PORT="${SUGGEST_PORT}"
        ADMIN_USERNAME="${DEFAULT_USER}"
        ADMIN_PASSWORD="${DEFAULT_PASS:-$(random_str 12)}"
      fi
      SECRET_KEY="${SECRET_KEY:-${OLD_SECRET:-$(random_str 32)}}"
    fi

    $SUDO tee "${ENV_FILE}" >/dev/null <<EOF
CONTAINER_NAME=${CONTAINER_NAME}
PORT=${PORT}
ADMIN_USERNAME=${ADMIN_USERNAME}
ADMIN_PASSWORD=${ADMIN_PASSWORD}
SECRET_KEY=${SECRET_KEY}
EOF
    $SUDO chmod 600 "${ENV_FILE}"
  fi

  # 确保已有的 .env 中也包含 CONTAINER_NAME
  if ! grep -q '^CONTAINER_NAME=' "${ENV_FILE}" 2>/dev/null; then
    echo "CONTAINER_NAME=${CONTAINER_NAME}" | $SUDO tee -a "${ENV_FILE}" >/dev/null
  fi

  cd "${INSTALL_DIR}"

  # 先拉取新镜像，缩短切换停机时间
  PULL_OK=0
  info "正在拉取最新镜像 ${IMAGE} ..."
  if $SUDO docker pull "${IMAGE}"; then
    PULL_OK=1
  fi

  # 仅停止当前安装目录自身的旧容器（绝不影响同机部署的其它实例）
  if [ -f "${INSTALL_DIR}/docker-compose.yml" ]; then
    $SUDO docker compose down --remove-orphans >/dev/null 2>&1 || true
    if [ -n "${OLD_CONTAINER}" ] && $SUDO docker ps -a --format '{{.Names}}' | grep -qx "${OLD_CONTAINER}"; then
      $SUDO docker rm -f "${OLD_CONTAINER}" >/dev/null 2>&1 || true
    fi
  fi

  $SUDO tee "${INSTALL_DIR}/docker-compose.yml" >/dev/null <<EOF
services:
  ${CONTAINER_NAME}:
    image: ${IMAGE}
    container_name: \${CONTAINER_NAME:-${CONTAINER_NAME}}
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

  $SUDO tee "${INSTALL_DIR}/docker-compose.build.yml" >/dev/null <<EOF
services:
  ${CONTAINER_NAME}:
    build: .
EOF

  if [ "${PULL_OK}" -eq 1 ]; then
    $SUDO docker compose up -d --remove-orphans
  else
    warn "预构建镜像拉取受限，正在自动下载 GitHub 最新源码并在本地构建启动..."
    TMP_DIR="$(mktemp -d)"
    curl -fsSL "${TARBALL_URL}" | tar -xz -C "${TMP_DIR}" --strip-components=1
    $SUDO cp -r "${TMP_DIR}/Dockerfile" "${TMP_DIR}/requirements.txt" "${TMP_DIR}/app" "${INSTALL_DIR}/"
    rm -rf "${TMP_DIR}"
    $SUDO docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build --remove-orphans
  fi

  CLI_CMD="${CONTAINER_NAME}"
  install_cli "${CLI_CMD}"

  SERVER_IP="$(curl -fsSL --max-time 4 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo '127.0.0.1')"

  echo ""
  ok "Pinche / IDC 管理面板 (v1.01) 部署/升级成功！"
  echo -e "------------------------------------------------"
  echo -e " 容器名称: ${CYAN}${CONTAINER_NAME}${NC}"
  echo -e " 访问地址: ${GREEN}http://${SERVER_IP}:${PORT:-8157}${NC}"
  if [ "${IS_NEW_DB_INSTALL}" -eq 1 ]; then
    echo -e " 初始账号: ${GREEN}${ADMIN_USERNAME}${NC}"
    echo -e " 初始密码: ${GREEN}${ADMIN_PASSWORD}${NC}"
  else
    echo -e " 账号密码: 已完整保留原有数据库中的管理员账号与全部业务数据"
  fi
  echo -e " 数据目录: ${INSTALL_DIR}/data"
  echo -e " 管理命令: ${CYAN}${CLI_CMD} {update|status|logs|restart|stop|uninstall}${NC}"
  echo -e "------------------------------------------------"
}

main "$@"
