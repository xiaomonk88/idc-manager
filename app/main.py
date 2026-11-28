from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from sqlalchemy import text
import os

from app.database import engine, SessionLocal, Base
from app.models import Admin
from app.auth import hash_password
from app.config import APP_VERSION, DEFAULT_ADMIN_USERNAME, DEFAULT_ADMIN_PASSWORD
from app.routers import auth, routes, subscriptions

# 创建所有表
Base.metadata.create_all(bind=engine)


def migrate_subscription_columns():
    """Add new nullable columns for existing SQLite databases."""
    with engine.begin() as conn:
        columns = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(subscriptions)")).fetchall()
        }
        if "config" not in columns:
            conn.execute(text("ALTER TABLE subscriptions ADD COLUMN config VARCHAR(255)"))
        if "ip_address" not in columns:
            conn.execute(text("ALTER TABLE subscriptions ADD COLUMN ip_address VARCHAR(45)"))
        if "cancelled_at" not in columns:
            conn.execute(text("ALTER TABLE subscriptions ADD COLUMN cancelled_at DATETIME"))
            # 历史已取消数据用 updated_at 兜底，保证排序有值可用
            conn.execute(text(
                "UPDATE subscriptions SET cancelled_at = updated_at "
                "WHERE status = '已取消' AND cancelled_at IS NULL"
            ))


migrate_subscription_columns()

# 初始化默认管理员
def init_default_admin():
    db = SessionLocal()
    try:
        admin = db.query(Admin).first()
        if not admin:
            default_admin = Admin(
                username=DEFAULT_ADMIN_USERNAME,
                password_hash=hash_password(DEFAULT_ADMIN_PASSWORD)
            )
            db.add(default_admin)
            db.commit()
            print(f"[初始化] 默认管理员已创建: {DEFAULT_ADMIN_USERNAME}")
    finally:
        db.close()

init_default_admin()

# 创建 FastAPI 应用
app = FastAPI(title="拼车管理面板", version=APP_VERSION)

# 注册路由
app.include_router(auth.router)
app.include_router(routes.router)
app.include_router(subscriptions.router)

# 静态文件
static_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
app.mount("/static", StaticFiles(directory=static_dir), name="static")


@app.get("/api/version", tags=["系统"])
def get_version():
    """获取当前应用版本号"""
    return {"version": APP_VERSION}


@app.get("/")
def index():
    """返回登录页"""
    return FileResponse(os.path.join(static_dir, "index.html"))


@app.get("/dashboard")
def dashboard():
    """返回管理后台页"""
    return FileResponse(os.path.join(static_dir, "dashboard.html"))
