#!/usr/bin/env bash
set -euo pipefail

REPO_OWNER="xiaomonk88"
REPO_NAME="idc-manager"
IMAGE="ghcr.io/${REPO_OWNER}/${REPO_NAME}:latest"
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

# 即使通过 curl | bash 管道运行，只要存在终端 /dev/tty 也自动开启交互式输入
HAS_TTY=0
if [ "${NONINTERACTIVE:-0}" != "1" ] && (: </dev/tty) 2>/dev/null; then
  HAS_TTY=1
fi

prompt_input() {
  local prompt_text="$1"
  local default_val="$2"
  local reply=""
  if [ "${HAS_TTY}" -eq 1 ]; then
    read -r -p "${prompt_text}" reply </dev/tty || reply=""
  fi
  reply="$(printf '%s' "${reply}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
  if [ -z "${reply}" ]; then
    printf '%s' "${default_val}"
  else
    printf '%s' "${reply}"
  fi
}

random_str() {
  local len="${1:-12}"
  local out=""
  out="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom 2>/dev/null | head -c "${len}" || true)"
  if [ "${#out}" -lt "${len}" ]; then
    out="$(openssl rand -base64 48 | LC_ALL=C tr -dc 'A-Za-z0-9' | head -c "${len}")"
  fi
  printf '%s' "${out}"
}

random_lower() {
  local len="${1:-4}"
  local out=""
  out="$(LC_ALL=C tr -dc 'a-z0-9' </dev/urandom 2>/dev/null | head -c "${len}" || true)"
  if [ "${#out}" -lt "${len}" ]; then
    out="$(openssl rand -hex "${len}" | head -c "${len}")"
  fi
  printf '%s' "${out}"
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

random_free_port() {
  local p
  for _ in $(seq 1 60); do
    p=$(( (RANDOM % 50000) + 10000 ))
    if ! port_in_use "${p}"; then
      printf '%s' "${p}"
      return
    fi
  done
  printf '%s' "28157"
}

container_exists() {
  local cname="$1"
  if command -v docker >/dev/null 2>&1; then
    $SUDO docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "${cname}"
  else
    return 1
  fi
}

unique_random_instance() {
  local candidate
  for _ in $(seq 1 30); do
    candidate="idc-$(random_lower 4)"
    if [ ! -e "/opt/${candidate}" ] && [ ! -e "/usr/local/bin/${candidate}" ] && ! container_exists "${candidate}"; then
      printf '%s' "${candidate}"
      return
    fi
  done
  printf 'idc-%s' "$(random_lower 6)"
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
      mkdir -p "\${INSTALL_DIR}/data/backups"
      snap_name="pre_update_\$(date +%Y%m%d_%H%M%S).db"
      if docker compose exec -T "${cli_name}" python -c "import sqlite3; s=sqlite3.connect('/app/data/pinche.db'); d=sqlite3.connect('/app/data/backups/\${snap_name}'); s.backup(d); d.close(); s.close()" 2>/dev/null; then
        cp "\${INSTALL_DIR}/data/backups/\${snap_name}" "\${INSTALL_DIR}/data/pinche.db.bak"
      elif command -v python3 >/dev/null 2>&1; then
        python3 -c "import sqlite3; s=sqlite3.connect('\${INSTALL_DIR}/data/pinche.db'); d=sqlite3.connect('\${INSTALL_DIR}/data/backups/\${snap_name}'); s.backup(d); d.close(); s.close()"
        cp "\${INSTALL_DIR}/data/backups/\${snap_name}" "\${INSTALL_DIR}/data/pinche.db.bak"
      else
        cp "\${INSTALL_DIR}/data/pinche.db" "\${INSTALL_DIR}/data/backups/\${snap_name}"
        cp "\${INSTALL_DIR}/data/pinche.db" "\${INSTALL_DIR}/data/pinche.db.bak"
      fi
      echo "[OK] 已生成升级前快照: \${INSTALL_DIR}/data/backups/\${snap_name}"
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

extract_compose_host_port() {
  local compose_dir="$1"
  local compose_file="${compose_dir}/docker-compose.yml"
  local detected=""

  if [ -f "${compose_file}" ]; then
    # 优先通过 docker compose config 读取展开后的完整端口映射（兼容环境变量、主机 IP 与长语法）
    local rendered=""
    rendered="$(cd "${compose_dir}" && $SUDO docker compose config 2>/dev/null || true)"
    if [ -n "${rendered}" ]; then
      detected="$(printf '%s\n' "${rendered}" | grep -oE 'published:[[:space:]]*"?[0-9]{1,5}"?' | grep -oE '[0-9]{1,5}' | head -n 1 || true)"
      if [ -z "${detected}" ]; then
        detected="$(printf '%s\n' "${rendered}" | grep -oE '(^|[^0-9])[0-9]{1,5}:8000' | grep -oE '[0-9]{1,5}:8000' | cut -d: -f1 | head -n 1 || true)"
      fi
    fi

    # 回退：直接从 docker-compose.yml 提取非贪婪完整端口，避免 .* 截断成末位数字
    if [ -z "${detected}" ]; then
      detected="$(grep -oE '(^|[^0-9])[0-9]{1,5}:8000' "${compose_file}" | grep -oE '[0-9]{1,5}:8000' | cut -d: -f1 | head -n 1 || true)"
    fi
  fi

  if [ -n "${detected}" ] && is_valid_port "${detected}"; then
    echo "${detected}"
  fi
}

backup_db_online() {
  local install_dir="$1"
  local db_file="${install_dir}/data/pinche.db"
  [ -f "${db_file}" ] || return 0

  $SUDO mkdir -p "${install_dir}/data/backups"
  local bak_name="pre_upgrade_$(date +%Y%m%d_%H%M%S).db"
  local bak_path="${install_dir}/data/backups/${bak_name}"

  # 优先在运行中容器或宿主机 python3 内使用 SQLite 在线备份 API，避免热复制半写状态
  local running_cid=""
  running_cid="$(cd "${install_dir}" && $SUDO docker compose ps -q 2>/dev/null | head -n 1 || true)"
  if [ -n "${running_cid}" ] && $SUDO docker exec "${running_cid}" python -c "import sqlite3; s=sqlite3.connect('/app/data/pinche.db'); d=sqlite3.connect('/app/data/backups/${bak_name}'); s.backup(d); d.close(); s.close()" 2>/dev/null; then
    $SUDO cp "${bak_path}" "${install_dir}/data/pinche.db.bak"
  elif command -v python3 >/dev/null 2>&1 && $SUDO python3 -c "import sqlite3; s=sqlite3.connect('${db_file}'); d=sqlite3.connect('${bak_path}'); s.backup(d); d.close(); s.close()" 2>/dev/null; then
    $SUDO cp "${bak_path}" "${install_dir}/data/pinche.db.bak"
  else
    $SUDO cp "${db_file}" "${bak_path}"
    $SUDO cp "${db_file}" "${install_dir}/data/pinche.db.bak"
  fi
  ok "已生成唯一升级前快照: ${bak_path}"
}

main() {
  echo -e "${CYAN}================================================${NC}"
  echo -e "${CYAN}        信息管理系统 交互式安装 / 升级脚本      ${NC}"
  echo -e "${CYAN}================================================${NC}"

  ensure_docker

  MODE="new"
  CUR_DIR="$(pwd)"

  # 若当前目录下已有部署数据且未显式指定 INSTALL_DIR，询问是原地升级还是新开一套独立实例
  if [ -z "${INSTALL_DIR:-}" ] && { [ -f "${CUR_DIR}/data/pinche.db" ] || { [ -f "${CUR_DIR}/docker-compose.yml" ] && grep -qE "idc-manager|pinche" "${CUR_DIR}/docker-compose.yml" 2>/dev/null; }; }; then
    echo ""
    info "检测到当前目录 (${CUR_DIR}) 已有部署实例："
    echo "  [1] 原地平滑升级当前实例（保留原有数据库、端口与账号密码）[默认]"
    echo "  [2] 在本机额外部署一套全新的独立实例（同机多开）"
    CHOICE="$(prompt_input "请选择操作 [回车默认 1]: " "1")"
    if [ "${CHOICE}" = "1" ]; then
      MODE="upgrade"
      INSTALL_DIR="${CUR_DIR}"
    fi
  fi

  IS_NEW_DB_INSTALL=0
  OLD_PORT=""
  OLD_SECRET=""
  OLD_CONTAINER=""

  if [ "${MODE}" = "upgrade" ]; then
    $SUDO mkdir -p "${INSTALL_DIR}/data"
    backup_db_online "${INSTALL_DIR}"

    if [ -f "${INSTALL_DIR}/docker-compose.yml" ]; then
      OLD_PORT="$(extract_compose_host_port "${INSTALL_DIR}")"
      OLD_SECRET="$(sed -nE 's/.*SECRET_KEY=([^"'\''[:space:]]+).*/\1/p' "${INSTALL_DIR}/docker-compose.yml" | head -n 1 || true)"
      OLD_CONTAINER="$(sed -nE 's/^[[:space:]]*container_name:[[:space:]]*([^"'\''[:space:]#]+).*/\1/p' "${INSTALL_DIR}/docker-compose.yml" | head -n 1 || true)"
      case "${OLD_SECRET}" in *\$\{*) OLD_SECRET="" ;; esac
      case "${OLD_CONTAINER}" in *\$\{*) OLD_CONTAINER="" ;; esac
    fi

    ENV_FILE="${INSTALL_DIR}/.env"
    if [ -f "${ENV_FILE}" ]; then
      # shellcheck disable=SC1090
      source "${ENV_FILE}"
    fi

    DIR_SLUG="$(basename "${INSTALL_DIR}" | LC_ALL=C tr -cd 'a-zA-Z0-9_-')"
    if [ -z "${DIR_SLUG}" ] || [ "${DIR_SLUG}" = "idc" ]; then
      DIR_SLUG="idc-manager"
    fi

    CONTAINER_NAME="${CONTAINER_NAME:-${OLD_CONTAINER:-${DIR_SLUG}}}"
    PORT="${PORT:-${OLD_PORT:-}}"
    if ! is_valid_port "${PORT}"; then
      err "无法可靠推断原实例端口，已中止升级并保留原服务继续运行。请显式设置 PORT 后重试（如 PORT=8157）。"
      exit 1
    fi
    ADMIN_USERNAME="${ADMIN_USERNAME:-admin}"
    ADMIN_PASSWORD="${ADMIN_PASSWORD:-admin123}"
    SECRET_KEY="${SECRET_KEY:-${OLD_SECRET:-$(random_str 32)}}"

    $SUDO tee "${ENV_FILE}" >/dev/null <<EOF
CONTAINER_NAME=${CONTAINER_NAME}
PORT=${PORT}
ADMIN_USERNAME=${ADMIN_USERNAME}
ADMIN_PASSWORD=${ADMIN_PASSWORD}
SECRET_KEY=${SECRET_KEY}
EOF
    $SUDO chmod 600 "${ENV_FILE}"
  else
    # 全新实例部署：交互式输入，留空回车全部使用随机无冲突默认值
    echo ""
    echo -e "${CYAN}请配置新实例参数（直接按回车将自动采用括号内的随机默认值）：${NC}"

    DEF_NAME="${CONTAINER_NAME:-$(unique_random_instance)}"
    while true; do
      RAW_NAME="$(prompt_input "1) 实例名称/容器名 [回车默认随机 ${DEF_NAME}]: " "${DEF_NAME}")"
      CLEAN_NAME="$(printf '%s' "${RAW_NAME}" | LC_ALL=C tr -cd 'a-zA-Z0-9_-')"
      if [ -z "${CLEAN_NAME}" ]; then
        warn "名称只能包含字母、数字、下划线或连字符，请重新输入。"
        continue
      fi
      if container_exists "${CLEAN_NAME}"; then
        warn "容器名 ${CLEAN_NAME} 已存在，请换一个名称或直接回车使用随机名。"
        DEF_NAME="$(unique_random_instance)"
        continue
      fi
      CONTAINER_NAME="${CLEAN_NAME}"
      break
    done

    DEF_DIR="${INSTALL_DIR:-/opt/${CONTAINER_NAME}}"
    INSTALL_DIR="$(prompt_input "2) 安装与数据目录   [回车默认 ${DEF_DIR}]: " "${DEF_DIR}")"
    $SUDO mkdir -p "${INSTALL_DIR}/data"
    INSTALL_DIR="$(cd "${INSTALL_DIR}" && pwd)"

    DEF_PORT="${PORT:-$(random_free_port)}"
    while true; do
      INPUT_PORT="$(prompt_input "3) 对外访问端口     [回车默认随机空闲端口 ${DEF_PORT}]: " "${DEF_PORT}")"
      if ! printf '%s' "${INPUT_PORT}" | grep -qE '^[0-9]+$' || [ "${INPUT_PORT}" -lt 1 ] || [ "${INPUT_PORT}" -gt 65535 ]; then
        warn "请输入 1 ~ 65535 之间的有效数字端口。"
        continue
      fi
      if port_in_use "${INPUT_PORT}"; then
        warn "端口 ${INPUT_PORT} 当前已被占用，请换一个端口或直接回车使用新的随机空闲端口。"
        DEF_PORT="$(random_free_port)"
        continue
      fi
      PORT="${INPUT_PORT}"
      break
    done

    DEF_USER="${ADMIN_USERNAME:-admin_$(random_lower 4)}"
    ADMIN_USERNAME="$(prompt_input "4) 初始管理员账号   [回车默认随机 ${DEF_USER}]: " "${DEF_USER}")"

    DEF_PASS="${ADMIN_PASSWORD:-$(random_str 12)}"
    ADMIN_PASSWORD="$(prompt_input "5) 初始管理员密码   [回车默认随机 ${DEF_PASS}]: " "${DEF_PASS}")"

    SECRET_KEY="${SECRET_KEY:-$(random_str 32)}"

    if [ ! -f "${INSTALL_DIR}/data/pinche.db" ]; then
      IS_NEW_DB_INSTALL=1
    fi

    ENV_FILE="${INSTALL_DIR}/.env"
    $SUDO tee "${ENV_FILE}" >/dev/null <<EOF
CONTAINER_NAME=${CONTAINER_NAME}
PORT=${PORT}
ADMIN_USERNAME=${ADMIN_USERNAME}
ADMIN_PASSWORD=${ADMIN_PASSWORD}
SECRET_KEY=${SECRET_KEY}
EOF
    $SUDO chmod 600 "${ENV_FILE}"
  fi

  cd "${INSTALL_DIR}"

  echo ""
  PULL_OK=0
  info "正在拉取最新镜像 ${IMAGE} ..."
  if $SUDO docker pull "${IMAGE}"; then
    PULL_OK=1
  fi

  # 若是升级场景，仅清理当前目录对应的旧容器，绝不影响同机其它实例
  if [ "${MODE}" = "upgrade" ]; then
    if [ -f "${INSTALL_DIR}/docker-compose.yml" ]; then
      $SUDO docker compose down --remove-orphans >/dev/null 2>&1 || true
    fi
    if [ -n "${OLD_CONTAINER}" ] && container_exists "${OLD_CONTAINER}"; then
      $SUDO docker rm -f "${OLD_CONTAINER}" >/dev/null 2>&1 || true
    fi
  fi

  $SUDO tee "${INSTALL_DIR}/docker-compose.yml" >/dev/null <<EOF
services:
  ${CONTAINER_NAME}:
    image: ${IMAGE}
    container_name: \${CONTAINER_NAME:-${CONTAINER_NAME}}
    ports:
      - "\${PORT}:8000"
    volumes:
      - ./data:/app/data
    environment:
      - ADMIN_USERNAME=\${ADMIN_USERNAME}
      - ADMIN_PASSWORD=\${ADMIN_PASSWORD}
      - SECRET_KEY=\${SECRET_KEY}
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
  ok "信息管理系统 (v1.09) 部署完成！"
  echo -e "------------------------------------------------"
  echo -e " 实例容器: ${CYAN}${CONTAINER_NAME}${NC}"
  echo -e " 数据目录: ${INSTALL_DIR}/data"
  echo -e " 访问地址: ${GREEN}http://${SERVER_IP}:${PORT}${NC}"
  if [ "${IS_NEW_DB_INSTALL}" -eq 1 ]; then
    echo -e " 初始账号: ${GREEN}${ADMIN_USERNAME}${NC}"
    echo -e " 初始密码: ${GREEN}${ADMIN_PASSWORD}${NC}"
  else
    echo -e " 账号密码: 已完整保留原有数据库中的管理员账号与全部数据"
  fi
  echo -e " 管理命令: ${CYAN}${CLI_CMD} {update|status|logs|restart|stop|uninstall}${NC}"
  echo -e "------------------------------------------------"
}

main "$@"
