import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
import os

from app.database import engine, SessionLocal, Base, migrate_subscription_columns
from app.models import Admin
from app.auth import hash_password
from app.config import APP_VERSION, DEFAULT_ADMIN_USERNAME, DEFAULT_ADMIN_PASSWORD
from app.routers import auth, routes, subscriptions, backup, users, portal

# 创建所有表并迁移旧版字段
Base.metadata.create_all(bind=engine)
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


@asynccontextmanager
async def lifespan(app: FastAPI):
    scheduler_task = asyncio.create_task(backup.backup_scheduler_loop())
    try:
        yield
    finally:
        scheduler_task.cancel()
        try:
            await scheduler_task
        except asyncio.CancelledError:
            pass


# 创建 FastAPI 应用
app = FastAPI(title="信息管理系统", version=APP_VERSION, lifespan=lifespan)

# 注册路由
app.include_router(auth.router)
app.include_router(routes.router)
app.include_router(subscriptions.router)
app.include_router(backup.router)
app.include_router(users.router)
app.include_router(portal.router)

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


@app.get("/my")
def customer_portal():
    """返回车友个人订阅查询页"""
    return FileResponse(os.path.join(static_dir, "my.html"))
