from datetime import datetime
from sqlalchemy import Boolean, Column, Integer, String, Float, DateTime, Text, ForeignKey
from sqlalchemy.orm import relationship
from app.database import Base


class Admin(Base):
    """管理员表"""
    __tablename__ = "admins"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    username = Column(String(50), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Route(Base):
    """线路表"""
    __tablename__ = "routes"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    server_name = Column(String(100), nullable=False)          # 服务器名，如 ATT1
    carrier = Column(String(100), nullable=False)              # 运营商，如 AT&T
    ip_address = Column(String(45), nullable=False)            # IP 地址
    protocol_type = Column(String(50), nullable=True)          # 网络类型（协议），如 双栈
    network_type = Column(String(50), nullable=True)           # 线路类型，如 家宽
    speed = Column(String(50), nullable=True)                  # 网速，如 1000M
    location = Column(String(100), nullable=True)              # 位置，如 休斯顿
    vendor_url = Column(String(500), nullable=True)            # 商家网址
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    # 关联订阅
    subscriptions = relationship("Subscription", back_populates="route")


class Subscription(Base):
    """拼车订阅表"""
    __tablename__ = "subscriptions"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    route_id = Column(Integer, ForeignKey("routes.id"), nullable=False)
    tg_username = Column(String(100), nullable=True)           # TG 用户名
    tg_key = Column(String(100), nullable=True, index=True)    # 归一化 TG 键（用于个人端索引查询）
    ns_username = Column(String(100), nullable=True)           # NS 用户名
    ns_level = Column(String(50), nullable=True)               # NS 等级
    config = Column(String(255), nullable=True)                # 配置
    ip_address = Column(String(45), nullable=True)             # IP 地址
    price = Column(Float, nullable=False, default=0)           # 价格
    join_time = Column(DateTime, nullable=False)               # 加入时间
    billing_cycle = Column(String(20), nullable=False)         # 周期：monthly/quarterly/yearly
    expire_time = Column(DateTime, nullable=False)             # 到期时间
    payment_method = Column(String(20), nullable=True)         # 付款方式
    status = Column(String(20), nullable=False, default="正常") # 状态：正常/已取消
    no_renew = Column(Boolean, nullable=False, default=False)  # 到期不续标记
    remark = Column(Text, nullable=True)                       # 备注
    cancelled_at = Column(DateTime, nullable=True)             # 取消时刻（用于已取消列表排序）
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    # 关联线路
    route = relationship("Route", back_populates="subscriptions")


class CustomerUser(Base):
    """车友查询账号表（按归一化 TG 用户名唯一绑定，由管理员显式开通）"""
    __tablename__ = "customer_users"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    tg_key = Column(String(100), unique=True, nullable=False, index=True)  # 归一化小写无 @ 的唯一键
    tg_username = Column(String(100), nullable=False)                      # 展示用 TG 用户名（如 @SinoXX）
    password_plain = Column(String(255), nullable=False)                   # 供管理员随时查看/复制的当前密码
    password_hash = Column(String(255), nullable=False)                    # 登录校验哈希
    is_enabled = Column(Boolean, nullable=False, default=True)             # 是否允许登录
    show_cancelled = Column(Boolean, nullable=False, default=False)        # 是否允许查看已取消记录（默认关闭）
    last_login_at = Column(DateTime, nullable=True)                        # 最近登录时间
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
