from datetime import datetime, timedelta
import secrets
from typing import Optional
from jose import JWTError, jwt
from passlib.context import CryptContext
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from app.config import SECRET_KEY, ALGORITHM, ACCESS_TOKEN_EXPIRE_HOURS
from app.database import get_db
from app.models import Admin, CustomerUser

# 密码哈希工具
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

# Bearer Token 提取
security = HTTPBearer()

# 排除易混淆字符 0/O/1/l/I 的随机密码字符集
PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def normalize_tg_key(raw: Optional[str]) -> str:
    """将 TG 用户名归一化为去 @、去空格的小写唯一键"""
    return (raw or "").strip().lstrip("@").strip().lower()


def format_tg_display(raw: Optional[str]) -> str:
    """将 TG 用户名格式化为带 @ 前缀的展示名（保留原大小写）"""
    cleaned = (raw or "").strip().lstrip("@").strip()
    return f"@{cleaned}" if cleaned else ""


def generate_random_password(length: int = 8) -> str:
    """生成易读随机密码"""
    return "".join(secrets.choice(PASSWORD_ALPHABET) for _ in range(length))


def hash_password(password: str) -> str:
    """生成密码哈希"""
    return pwd_context.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """验证密码"""
    return pwd_context.verify(plain_password, hashed_password)


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    """创建 JWT Token"""
    to_encode = data.copy()
    expire = datetime.utcnow() + (expires_delta or timedelta(hours=ACCESS_TOKEN_EXPIRE_HOURS))
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


def get_current_admin(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db)
) -> Admin:
    """验证 JWT Token 并获取当前管理员（严格拒绝车友角色 Token）"""
    token = credentials.credentials
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="无效的认证凭据",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        role: str = payload.get("role", "admin")
        username: str = payload.get("sub")
        if role != "admin" or username is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    admin = db.query(Admin).filter(Admin.username == username).first()
    if admin is None:
        raise credentials_exception
    return admin


def get_current_customer(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db)
) -> CustomerUser:
    """验证 JWT Token 并获取当前已启用权限的车友账号"""
    token = credentials.credentials
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="无效的认证凭据或权限已失效",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        role: str = payload.get("role")
        tg_key: str = payload.get("sub")
        uid = payload.get("uid")
        if role != "user" or not tg_key:
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    query = db.query(CustomerUser)
    user = query.filter(CustomerUser.id == uid).first() if uid else query.filter(CustomerUser.tg_key == tg_key).first()
    if user is None or not user.is_enabled:
        raise credentials_exception
    return user
