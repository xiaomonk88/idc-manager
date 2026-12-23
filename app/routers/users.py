from datetime import datetime, timedelta, timezone
from typing import Dict, List, Tuple
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth import (
    format_tg_display,
    generate_random_password,
    get_current_admin,
    hash_password,
    normalize_tg_key,
)
from app.database import get_db
from app.models import Admin, CustomerUser, Subscription
from app.schemas import (
    CustomerUserOpenRequest,
    CustomerUserResponse,
    CustomerUserUpdateRequest,
)

router = APIRouter(prefix="/api/users", tags=["用户账号管理"])
CN_TZ = timezone(timedelta(hours=8))


def _build_sub_counts_by_tg(db: Session) -> Dict[str, Tuple[int, int]]:
    """按归一化 tg_key 统计每个 TG 用户名下的 (正常订阅数, 已取消订阅数)"""
    now_cn = datetime.now(CN_TZ).replace(tzinfo=None)
    counts: Dict[str, List[int]] = {}
    rows = db.query(
        Subscription.tg_username,
        Subscription.status,
        Subscription.expire_time,
    ).filter(Subscription.tg_username.isnot(None)).all()

    for tg_raw, sub_status, expire_time in rows:
        key = normalize_tg_key(tg_raw)
        if not key:
            continue
        if key not in counts:
            counts[key] = [0, 0]
        is_active = sub_status == "正常" and (not expire_time or expire_time > now_cn)
        if is_active:
            counts[key][0] += 1
        else:
            counts[key][1] += 1

    return {k: (v[0], v[1]) for k, v in counts.items()}


def _serialize_user(user: CustomerUser, counts_map: Dict[str, Tuple[int, int]]) -> CustomerUserResponse:
    active_cnt, cancelled_cnt = counts_map.get(user.tg_key, (0, 0))
    return CustomerUserResponse(
        id=user.id,
        tg_key=user.tg_key,
        tg_username=user.tg_username,
        password_plain=user.password_plain,
        is_enabled=bool(user.is_enabled),
        show_cancelled=bool(user.show_cancelled),
        active_sub_count=active_cnt,
        cancelled_sub_count=cancelled_cnt,
        total_sub_count=active_cnt + cancelled_cnt,
        last_login_at=user.last_login_at,
        created_at=user.created_at,
        updated_at=user.updated_at,
    )


@router.get("/", response_model=List[CustomerUserResponse])
def list_customer_users(
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """获取所有已开户的车友账号列表及各自关联的记录统计"""
    users = db.query(CustomerUser).order_by(CustomerUser.id.desc()).all()
    counts_map = _build_sub_counts_by_tg(db)
    return [_serialize_user(u, counts_map) for u in users]


@router.post("/open", response_model=CustomerUserResponse)
def open_customer_user(
    req: CustomerUserOpenRequest,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """为指定 TG 用户名开通查询账号并生成随机密码（若已存在则直接返回该账号）"""
    tg_key = normalize_tg_key(req.tg_username)
    if not tg_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="TG 用户名不能为空，请先填写有效的 TG 用户名",
        )

    # 防止与管理员登录名发生冲突
    if tg_key == normalize_tg_key(admin.username):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="该 TG 用户名与当前管理员用户名相同，请先在账户设置中修改管理员用户名",
        )

    counts_map = _build_sub_counts_by_tg(db)
    existing = db.query(CustomerUser).filter(CustomerUser.tg_key == tg_key).first()
    if existing:
        return _serialize_user(existing, counts_map)

    raw_pwd = (req.password or "").strip() or generate_random_password(8)
    if len(raw_pwd) < 4:
        raise HTTPException(status_code=400, detail="密码长度不能少于 4 位")

    user = CustomerUser(
        tg_key=tg_key,
        tg_username=format_tg_display(req.tg_username),
        password_plain=raw_pwd,
        password_hash=hash_password(raw_pwd),
        is_enabled=True,
        show_cancelled=bool(req.show_cancelled),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return _serialize_user(user, counts_map)


@router.put("/{user_id}", response_model=CustomerUserResponse)
def update_customer_user(
    user_id: int,
    req: CustomerUserUpdateRequest,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """管理员修改车友密码、启用/停用登录权限或切换是否允许查看已取消记录"""
    user = db.query(CustomerUser).filter(CustomerUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="该用户账号不存在")

    if req.password is not None:
        new_pwd = req.password.strip()
        if len(new_pwd) < 4:
            raise HTTPException(status_code=400, detail="密码长度不能少于 4 位")
        user.password_plain = new_pwd
        user.password_hash = hash_password(new_pwd)

    if req.is_enabled is not None:
        user.is_enabled = bool(req.is_enabled)

    if req.show_cancelled is not None:
        user.show_cancelled = bool(req.show_cancelled)

    db.commit()
    db.refresh(user)
    counts_map = _build_sub_counts_by_tg(db)
    return _serialize_user(user, counts_map)


@router.post("/{user_id}/reset-password", response_model=CustomerUserResponse)
def reset_customer_user_password(
    user_id: int,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """管理员一键重新生成随机密码"""
    user = db.query(CustomerUser).filter(CustomerUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="该用户账号不存在")

    new_pwd = generate_random_password(8)
    user.password_plain = new_pwd
    user.password_hash = hash_password(new_pwd)
    db.commit()
    db.refresh(user)
    counts_map = _build_sub_counts_by_tg(db)
    return _serialize_user(user, counts_map)


@router.delete("/{user_id}")
def delete_customer_user(
    user_id: int,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    """永久删除车友登录账号（不影响其名下的拼车订阅记录）"""
    user = db.query(CustomerUser).filter(CustomerUser.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="该用户账号不存在")

    tg_name = user.tg_username
    db.delete(user)
    db.commit()
    return {"message": f"已删除用户账号：{tg_name}"}
