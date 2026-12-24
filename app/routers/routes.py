from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import Route, Admin, Subscription
from app.schemas import BatchDeleteRequest, RouteCreate, RouteUpdate, RouteResponse
from app.auth import get_current_admin

router = APIRouter(prefix="/api/routes", tags=["线路管理"])


@router.get("/", response_model=List[RouteResponse])
def list_routes(
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """获取所有线路"""
    return db.query(Route).order_by(Route.id.desc()).all()


@router.post("/", response_model=RouteResponse, status_code=status.HTTP_201_CREATED)
def create_route(
    route_data: RouteCreate,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """创建线路"""
    route = Route(**route_data.model_dump())
    db.add(route)
    db.commit()
    db.refresh(route)
    return route


@router.get("/{route_id}", response_model=RouteResponse)
def get_route(
    route_id: int,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """获取单条线路"""
    route = db.query(Route).filter(Route.id == route_id).first()
    if not route:
        raise HTTPException(status_code=404, detail="线路不存在")
    return route


@router.put("/{route_id}", response_model=RouteResponse)
def update_route(
    route_id: int,
    route_data: RouteUpdate,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """更新线路"""
    route = db.query(Route).filter(Route.id == route_id).first()
    if not route:
        raise HTTPException(status_code=404, detail="线路不存在")

    update_dict = route_data.model_dump(exclude_unset=True)
    for key, value in update_dict.items():
        setattr(route, key, value)

    db.commit()
    db.refresh(route)
    return route


@router.post("/batch-delete")
def batch_delete_routes(
    req: BatchDeleteRequest,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """批量删除线路（若任意选中线路仍有关联订阅则拦截提示）"""
    ids = list({i for i in req.ids if i is not None})
    if not ids:
        raise HTTPException(status_code=400, detail="请先选择要删除的线路")

    routes = db.query(Route).filter(Route.id.in_(ids)).all()
    if not routes:
        raise HTTPException(status_code=404, detail="未找到选中的线路")

    blocked = []
    for r in routes:
        cnt = db.query(Subscription).filter(Subscription.route_id == r.id).count()
        if cnt > 0:
            blocked.append(f"{r.server_name}({cnt}个订阅)")

    if blocked:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"以下线路仍有关联订阅，请先删除对应订阅：{', '.join(blocked)}"
        )

    try:
        deleted_count = db.query(Route).filter(Route.id.in_(ids)).delete(synchronize_session=False)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="存在关联订阅记录（可能刚刚并发新增），请先删除关联订阅后再删除线路"
        )
    return {"message": f"已批量删除 {deleted_count} 条线路", "deleted_count": deleted_count}


@router.delete("/{route_id}")
def delete_route(
    route_id: int,
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """删除线路"""
    route = db.query(Route).filter(Route.id == route_id).first()
    if not route:
        raise HTTPException(status_code=404, detail="线路不存在")

    # 检查是否有关联订阅
    sub_count = db.query(Subscription).filter(Subscription.route_id == route_id).count()
    if sub_count > 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"该线路下有 {sub_count} 个订阅，请先删除关联订阅"
        )

    try:
        db.delete(route)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="该线路下存在关联订阅（可能刚刚并发新增），请先删除关联订阅"
        )
    return {"message": "线路已删除"}
