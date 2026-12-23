from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import Admin, CustomerUser
from app.schemas import (
    LoginRequest, TokenResponse,
    ChangePasswordRequest, ChangeUsernameRequest
)
from app.auth import (
    hash_password, verify_password,
    create_access_token, get_current_admin,
    normalize_tg_key
)

router = APIRouter(prefix="/api/auth", tags=["认证"])


@router.post("/login", response_model=TokenResponse)
def login(req: LoginRequest, db: Session = Depends(get_db)):
    """统一登录入口：自动识别管理员账号与已开通权限的车友 TG 账号"""
    raw_username = (req.username or "").strip()
    if not raw_username or not req.password:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="请输入用户名和密码"
        )

    # 1. 若未显式加 @ 前缀（或管理员账号本身带 @），优先匹配管理员
    admin = db.query(Admin).filter(Admin.username == raw_username).first()
    if admin and verify_password(req.password, admin.password_hash):
        token = create_access_token(data={"sub": admin.username, "role": "admin"})
        return TokenResponse(access_token=token, role="admin")

    # 2. 按归一化 TG 用户名匹配车友账号
    tg_key = normalize_tg_key(raw_username)
    if tg_key:
        customer = db.query(CustomerUser).filter(CustomerUser.tg_key == tg_key).first()
        if customer and verify_password(req.password, customer.password_hash):
            if not customer.is_enabled:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="该账号访问权限已被停用，请联系管理员"
                )
            customer.last_login_at = datetime.utcnow()
            db.commit()
            token = create_access_token(data={
                "sub": customer.tg_key,
                "role": "user",
                "uid": customer.id
            })
            return TokenResponse(access_token=token, role="user")

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="账号或密码错误"
    )


@router.get("/me")
def get_me(admin: Admin = Depends(get_current_admin)):
    """获取当前管理员信息"""
    return {"id": admin.id, "username": admin.username, "role": "admin"}


@router.post("/change-password")
def change_password(
    req: ChangePasswordRequest,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """修改管理员密码"""
    if not verify_password(req.old_password, admin.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="旧密码错误"
        )
    if len(req.new_password) < 6:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="新密码至少 6 个字符"
        )
    admin.password_hash = hash_password(req.new_password)
    db.commit()
    return {"message": "密码修改成功"}


@router.post("/change-username")
def change_username(
    req: ChangeUsernameRequest,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """修改管理员用户名"""
    if not verify_password(req.password, admin.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="密码验证失败"
        )
    existing = db.query(Admin).filter(Admin.username == req.new_username).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="该用户名已被使用"
        )
    admin.username = req.new_username
    db.commit()
    token = create_access_token(data={"sub": admin.username, "role": "admin"})
    return {"message": "用户名修改成功", "access_token": token}
