from datetime import datetime, timedelta, timezone
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload

from app.auth import (
    get_current_customer,
    hash_password,
    normalize_tg_key,
    verify_password,
)
from app.database import get_db
from app.models import CustomerUser, Subscription
from app.schemas import (
    ChangePasswordRequest,
    PortalProfileResponse,
    PortalSubscriptionItem,
)

router = APIRouter(prefix="/api/my", tags=["车友个人端"])
CN_TZ = timezone(timedelta(hours=8))


@router.get("/profile", response_model=PortalProfileResponse)
def get_my_profile(user: CustomerUser = Depends(get_current_customer)):
    """获取当前登录车友的基础信息与已取消记录可见权限"""
    return PortalProfileResponse(
        id=user.id,
        tg_key=user.tg_key,
        tg_username=user.tg_username,
        show_cancelled=bool(user.show_cancelled),
    )


@router.get("/subscriptions", response_model=List[PortalSubscriptionItem])
def list_my_subscriptions(
    user: CustomerUser = Depends(get_current_customer),
    db: Session = Depends(get_db),
):
    """获取当前车友名下的订阅记录（严格脱敏，且按 show_cancelled 控制是否返回已取消记录）"""
    now_cn = datetime.now(CN_TZ).replace(tzinfo=None)
    all_subs = (
        db.query(Subscription)
        .options(joinedload(Subscription.route))
        .filter(Subscription.tg_username.isnot(None))
        .order_by(Subscription.id.desc())
        .all()
    )

    matched: List[Subscription] = [
        s for s in all_subs if normalize_tg_key(s.tg_username) == user.tg_key
    ]

    # 自动同步已到期的正常订阅状态
    dirty = False
    for s in matched:
        if s.status == "正常" and s.expire_time and s.expire_time <= now_cn:
            s.status = "已取消"
            s.cancelled_at = datetime.utcnow()
            dirty = True
    if dirty:
        db.commit()

    # 若管理员未开启「查看已取消记录」，接口层严格只返回正常订阅
    active_list = [s for s in matched if s.status == "正常"]
    cancelled_list = [s for s in matched if s.status != "正常"] if user.show_cancelled else []

    # 为该用户单独重新生成连续新 ID（1..N，最早为 1、最新为 N），不暴露全局数据库 ID
    seq_map = {}
    total_active = len(active_list)
    for idx, s in enumerate(active_list):
        seq_map[s.id] = total_active - idx

    total_cancelled = len(cancelled_list)
    for idx, s in enumerate(cancelled_list):
        seq_map[s.id] = total_cancelled - idx

    visible_subs = active_list + cancelled_list

    result: List[PortalSubscriptionItem] = []
    for s in visible_subs:
        route_label = (
            f"{s.route.server_name} - {s.route.carrier}" if s.route else "未知线路"
        )
        result.append(
            PortalSubscriptionItem(
                id=seq_map.get(s.id, 1),
                route_name=route_label,
                tg_username=s.tg_username,
                ns_username=s.ns_username,
                ns_level=s.ns_level,
                config=s.config,
                ip_address=s.ip_address,
                price=s.price,
                join_time=s.join_time,
                billing_cycle=s.billing_cycle,
                expire_time=s.expire_time,
                payment_method=s.payment_method,
                status=s.status,
                no_renew=bool(s.no_renew),
                cancelled_at=s.cancelled_at,
            )
        )
    return result


@router.post("/change-password")
def change_my_password(
    req: ChangePasswordRequest,
    user: CustomerUser = Depends(get_current_customer),
    db: Session = Depends(get_db),
):
    """车友自助修改密码（同步更新 password_plain 以便管理员后台仍可查看最新密码）"""
    if not verify_password(req.old_password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="当前密码错误",
        )
    new_pwd = (req.new_password or "").strip()
    if len(new_pwd) < 6:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="新密码至少 6 个字符",
        )
    user.password_plain = new_pwd
    user.password_hash = hash_password(new_pwd)
    db.commit()
    return {"message": "密码修改成功"}
