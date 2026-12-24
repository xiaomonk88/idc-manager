from typing import List
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload
from app.database import get_db, sync_expired_subscriptions
from app.models import Subscription, Route, Admin
from app.schemas import BatchDeleteRequest, SubscriptionCreate, SubscriptionUpdate, SubscriptionResponse
from app.auth import get_current_admin, normalize_tg_key

router = APIRouter(prefix="/api/subscriptions", tags=["数据管理"])


def _validate_date_range(join_time: datetime, expire_time: datetime):
    if expire_time <= join_time:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="到期时间必须晚于加入时间"
        )


@router.get("/", response_model=List[SubscriptionResponse])
def list_subscriptions(
    status_filter: str = None,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """获取订阅列表（先原子同步已到期记录，再按状态筛选）"""
    sync_expired_subscriptions(db)
    query = db.query(Subscription).options(joinedload(Subscription.route))

    if status_filter:
        query = query.filter(Subscription.status == status_filter)

    return query.order_by(Subscription.id.desc()).all()


@router.post("/", response_model=SubscriptionResponse, status_code=status.HTTP_201_CREATED)
def create_subscription(
    sub_data: SubscriptionCreate,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """创建订阅"""
    _validate_date_range(sub_data.join_time, sub_data.expire_time)

    # 验证线路是否存在
    route = db.query(Route).filter(Route.id == sub_data.route_id).first()
    if not route:
        raise HTTPException(status_code=404, detail="所选线路不存在")

    payload = sub_data.model_dump()
    payload["tg_key"] = normalize_tg_key(payload.get("tg_username")) or None
    sub = Subscription(**payload)
    if sub.status == "已取消":
        sub.cancelled_at = datetime.utcnow()
    db.add(sub)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="所选线路不存在或已被并发删除，请刷新后重试"
        )
    db.refresh(sub)

    sub = db.query(Subscription).options(
        joinedload(Subscription.route)
    ).filter(Subscription.id == sub.id).first()
    return sub


@router.get("/{sub_id}", response_model=SubscriptionResponse)
def get_subscription(
    sub_id: int,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """获取单条订阅"""
    sub = db.query(Subscription).options(
        joinedload(Subscription.route)
    ).filter(Subscription.id == sub_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="订阅不存在")
    return sub


@router.put("/{sub_id}", response_model=SubscriptionResponse)
def update_subscription(
    sub_id: int,
    sub_data: SubscriptionUpdate,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """更新订阅"""
    sub = db.query(Subscription).filter(Subscription.id == sub_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="订阅不存在")

    update_dict = sub_data.model_dump(exclude_unset=True)

    # 校验合并后的最终日期区间，防止局部更新绕过校验
    final_join = update_dict.get("join_time", sub.join_time)
    final_expire = update_dict.get("expire_time", sub.expire_time)
    _validate_date_range(final_join, final_expire)

    # 如果更新了 route_id，验证线路是否存在
    if "route_id" in update_dict:
        route = db.query(Route).filter(Route.id == update_dict["route_id"]).first()
        if not route:
            raise HTTPException(status_code=404, detail="所选线路不存在")

    if "tg_username" in update_dict:
        update_dict["tg_key"] = normalize_tg_key(update_dict.get("tg_username")) or None

    # 状态发生变化时维护取消时刻（已取消列表按它倒序展示）
    if "status" in update_dict:
        new_status = update_dict["status"]
        if new_status == "已取消":
            if sub.status != "已取消":
                sub.cancelled_at = datetime.utcnow()
        else:
            sub.cancelled_at = None

    for key, value in update_dict.items():
        setattr(sub, key, value)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="所选线路不存在或已被并发删除，请刷新后重试"
        )
    db.refresh(sub)

    sub = db.query(Subscription).options(
        joinedload(Subscription.route)
    ).filter(Subscription.id == sub.id).first()
    return sub


@router.post("/batch-delete")
def batch_delete_subscriptions(
    req: BatchDeleteRequest,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """批量删除订阅记录"""
    ids = list({i for i in req.ids if i is not None})
    if not ids:
        raise HTTPException(status_code=400, detail="请先选择要删除的订阅记录")

    deleted_count = db.query(Subscription).filter(
        Subscription.id.in_(ids)
    ).delete(synchronize_session=False)
    db.commit()
    return {"message": f"已批量删除 {deleted_count} 条订阅记录", "deleted_count": deleted_count}


@router.delete("/{sub_id}")
def delete_subscription(
    sub_id: int,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """删除订阅"""
    sub = db.query(Subscription).filter(Subscription.id == sub_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="订阅不存在")

    db.delete(sub)
    db.commit()
    return {"message": "订阅已删除"}


@router.post("/{sub_id}/cancel")
def cancel_subscription(
    sub_id: int,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """手动取消订阅"""
    sub = db.query(Subscription).filter(Subscription.id == sub_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="订阅不存在")
    if sub.status != "已取消":
        sub.cancelled_at = datetime.utcnow()
        sub.status = "已取消"
        db.commit()
    return {"message": "订阅已取消"}


@router.post("/{sub_id}/restore")
def restore_subscription(
    sub_id: int,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """恢复订阅"""
    sub = db.query(Subscription).filter(Subscription.id == sub_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="订阅不存在")
    sub.status = "正常"
    sub.cancelled_at = None
    db.commit()
    return {"message": "订阅已恢复"}


@router.post("/{sub_id}/toggle-no-renew", response_model=SubscriptionResponse)
def toggle_no_renew(
    sub_id: int,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """切换订阅记录的「到期不续」标记"""
    sub = db.query(Subscription).options(
        joinedload(Subscription.route)
    ).filter(Subscription.id == sub_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="订阅不存在")
    sub.no_renew = not bool(sub.no_renew)
    db.commit()
    db.refresh(sub)
    return sub
