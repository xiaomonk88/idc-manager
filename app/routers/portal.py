from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload

from app.auth import (
    get_current_customer,
    hash_password,
    verify_password,
)
from app.database import get_db, now_cn_naive
from app.models import CustomerUser, Subscription
from app.schemas import (
    ChangePasswordRequest,
    PortalProfileResponse,
    PortalSubscriptionItem,
)

router = APIRouter(prefix="/api/my", tags=["用户个人端"])


@router.get("/profile", response_model=PortalProfileResponse)
def get_my_profile(user: CustomerUser = Depends(get_current_customer)):
    """获取当前登录用户的基础信息与已取消记录可见权限"""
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
    """
    获取当前用户名下的订阅记录：
    - 纯只读查询（绝不在 GET 中写库，避免与并发续费竞争）
    - 通过 tg_key 索引在数据库层直接过滤，避免全表加载
    - 统一按北京时间（UTC+8）计算有效状态
    """
    now_cn = now_cn_naive()
    matched: List[Subscription] = (
        db.query(Subscription)
        .options(joinedload(Subscription.route))
        .filter(Subscription.tg_key == user.tg_key)
        .order_by(Subscription.id.desc())
        .all()
    )

    active_list = []
    cancelled_list = []
    for s in matched:
        is_effective_active = s.status == "正常" and (not s.expire_time or s.expire_time > now_cn)
        if is_effective_active:
            active_list.append((s, "正常"))
        elif user.show_cancelled:
            cancelled_list.append((s, "已取消"))

    # 为该用户单独重新生成连续新 ID（1..N，最早为 1、最新为 N），不暴露全局数据库 ID
    seq_map = {}
    total_active = len(active_list)
    for idx, (s, _) in enumerate(active_list):
        seq_map[s.id] = total_active - idx

    total_cancelled = len(cancelled_list)
    for idx, (s, _) in enumerate(cancelled_list):
        seq_map[s.id] = total_cancelled - idx

    result: List[PortalSubscriptionItem] = []
    for s, eff_status in active_list + cancelled_list:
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
                status=eff_status,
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
    """用户自助修改密码（同步更新 password_plain 以便管理员后台仍可查看最新密码）"""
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
