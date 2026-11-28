from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import Admin
from app.schemas import (
    LoginRequest, TokenResponse,
    ChangePasswordRequest, ChangeUsernameRequest
)
from app.auth import (
    hash_password, verify_password,
    create_access_token, get_current_admin
)

router = APIRouter(prefix="/api/auth", tags=["认证"])


@router.post("/login", response_model=TokenResponse)
def login(req: LoginRequest, db: Session = Depends(get_db)):
    """管理员登录"""
    admin = db.query(Admin).filter(Admin.username == req.username).first()
    if not admin or not verify_password(req.password, admin.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="用户名或密码错误"
        )
    token = create_access_token(data={"sub": admin.username})
    return TokenResponse(access_token=token)


@router.get("/me")
def get_me(admin: Admin = Depends(get_current_admin)):
    """获取当前管理员信息"""
    return {"id": admin.id, "username": admin.username}


@router.post("/change-password")
def change_password(
    req: ChangePasswordRequest,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """修改密码"""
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
    """修改用户名"""
    if not verify_password(req.password, admin.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="密码验证失败"
        )
    # 检查新用户名是否已存在
    existing = db.query(Admin).filter(Admin.username == req.new_username).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="该用户名已被使用"
        )
    admin.username = req.new_username
    db.commit()
    # 返回新 token（因为用户名变了）
    token = create_access_token(data={"sub": admin.username})
    return {"message": "用户名修改成功", "access_token": token}
