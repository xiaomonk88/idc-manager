import os
import secrets

# 应用版本
APP_VERSION = "1.02"

# 数据库配置
DATABASE_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
DATABASE_URL = f"sqlite:///{os.path.join(DATABASE_DIR, 'pinche.db')}"


def _load_or_create_secret_key() -> str:
    """优先读取环境变量 SECRET_KEY，未设置时自动生成并持久化到 data/.secret_key"""
    env_key = os.getenv("SECRET_KEY", "").strip()
    if env_key:
        return env_key
    os.makedirs(DATABASE_DIR, exist_ok=True)
    key_file = os.path.join(DATABASE_DIR, ".secret_key")
    if os.path.exists(key_file):
        with open(key_file, "r", encoding="utf-8") as f:
            saved = f.read().strip()
            if saved:
                return saved
    generated = secrets.token_urlsafe(32)
    with open(key_file, "w", encoding="utf-8") as f:
        f.write(generated)
    return generated


# JWT 配置
SECRET_KEY = _load_or_create_secret_key()
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_HOURS = 24

# 默认管理员（支持通过环境变量覆盖首次初始化账号密码）
DEFAULT_ADMIN_USERNAME = os.getenv("ADMIN_USERNAME", "admin")
DEFAULT_ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "admin123")
