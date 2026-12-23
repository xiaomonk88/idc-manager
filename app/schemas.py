from datetime import datetime
from typing import List, Optional
from pydantic import BaseModel


class BatchDeleteRequest(BaseModel):
    ids: List[int]


# ========== 认证相关 ==========
class LoginRequest(BaseModel):
    username: str
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str = "admin"


class ChangePasswordRequest(BaseModel):
    old_password: str
    new_password: str


class ChangeUsernameRequest(BaseModel):
    new_username: str
    password: str  # 需要验证当前密码


# ========== 线路相关 ==========
class RouteCreate(BaseModel):
    server_name: str
    carrier: str
    ip_address: str
    protocol_type: Optional[str] = None
    network_type: Optional[str] = None
    speed: Optional[str] = None
    location: Optional[str] = None
    vendor_url: Optional[str] = None


class RouteUpdate(BaseModel):
    server_name: Optional[str] = None
    carrier: Optional[str] = None
    ip_address: Optional[str] = None
    protocol_type: Optional[str] = None
    network_type: Optional[str] = None
    speed: Optional[str] = None
    location: Optional[str] = None
    vendor_url: Optional[str] = None


class RouteResponse(BaseModel):
    id: int
    server_name: str
    carrier: str
    ip_address: str
    protocol_type: Optional[str] = None
    network_type: Optional[str] = None
    speed: Optional[str] = None
    location: Optional[str] = None
    vendor_url: Optional[str] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True


# ========== 订阅相关 ==========
class SubscriptionCreate(BaseModel):
    route_id: int
    tg_username: Optional[str] = None
    ns_username: Optional[str] = None
    ns_level: Optional[str] = None
    config: Optional[str] = None
    ip_address: Optional[str] = None
    price: float = 0
    join_time: datetime
    billing_cycle: str  # monthly / quarterly / yearly
    expire_time: datetime
    payment_method: Optional[str] = None
    status: str = "正常"
    no_renew: bool = False
    remark: Optional[str] = None


class SubscriptionUpdate(BaseModel):
    route_id: Optional[int] = None
    tg_username: Optional[str] = None
    ns_username: Optional[str] = None
    ns_level: Optional[str] = None
    config: Optional[str] = None
    ip_address: Optional[str] = None
    price: Optional[float] = None
    join_time: Optional[datetime] = None
    billing_cycle: Optional[str] = None
    expire_time: Optional[datetime] = None
    payment_method: Optional[str] = None
    status: Optional[str] = None
    no_renew: Optional[bool] = None
    remark: Optional[str] = None


class SubscriptionResponse(BaseModel):
    id: int
    route_id: int
    tg_username: Optional[str] = None
    ns_username: Optional[str] = None
    ns_level: Optional[str] = None
    config: Optional[str] = None
    ip_address: Optional[str] = None
    price: float
    join_time: datetime
    billing_cycle: str
    expire_time: datetime
    payment_method: Optional[str] = None
    status: str
    no_renew: bool = False
    remark: Optional[str] = None
    cancelled_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    # 关联的线路信息
    route: Optional[RouteResponse] = None

    class Config:
        from_attributes = True


# ========== 车友账号与个人端相关 ==========
class CustomerUserOpenRequest(BaseModel):
    tg_username: str
    password: Optional[str] = None
    show_cancelled: bool = False


class CustomerUserUpdateRequest(BaseModel):
    password: Optional[str] = None
    is_enabled: Optional[bool] = None
    show_cancelled: Optional[bool] = None


class CustomerUserResponse(BaseModel):
    id: int
    tg_key: str
    tg_username: str
    password_plain: str
    is_enabled: bool
    show_cancelled: bool
    active_sub_count: int = 0
    cancelled_sub_count: int = 0
    total_sub_count: int = 0
    last_login_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class PortalProfileResponse(BaseModel):
    id: int
    tg_key: str
    tg_username: str
    show_cancelled: bool


class PortalSubscriptionItem(BaseModel):
    """车友端严格脱敏后的订阅视图（不含备注、商家网址与母鸡主 IP）"""
    id: int
    route_name: str
    tg_username: Optional[str] = None
    ns_username: Optional[str] = None
    ns_level: Optional[str] = None
    config: Optional[str] = None
    ip_address: Optional[str] = None
    price: float
    join_time: datetime
    billing_cycle: str
    expire_time: datetime
    payment_method: Optional[str] = None
    status: str
    no_renew: bool = False
    cancelled_at: Optional[datetime] = None
