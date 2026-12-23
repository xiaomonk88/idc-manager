import os
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker, declarative_base
from app.config import DATABASE_DIR, DATABASE_URL

# 确保数据目录存在
os.makedirs(DATABASE_DIR, exist_ok=True)

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def migrate_subscription_columns():
    """为旧版 SQLite 数据库自动补齐新增的可空字段"""
    with engine.begin() as conn:
        columns = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(subscriptions)")).fetchall()
        }
        if not columns:
            return
        if "config" not in columns:
            conn.execute(text("ALTER TABLE subscriptions ADD COLUMN config VARCHAR(255)"))
        if "ip_address" not in columns:
            conn.execute(text("ALTER TABLE subscriptions ADD COLUMN ip_address VARCHAR(45)"))
        if "cancelled_at" not in columns:
            conn.execute(text("ALTER TABLE subscriptions ADD COLUMN cancelled_at DATETIME"))
            conn.execute(text(
                "UPDATE subscriptions SET cancelled_at = updated_at "
                "WHERE status = '已取消' AND cancelled_at IS NULL"
            ))
        if "no_renew" not in columns:
            conn.execute(text("ALTER TABLE subscriptions ADD COLUMN no_renew BOOLEAN NOT NULL DEFAULT 0"))

        user_cols = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(customer_users)")).fetchall()
        }
        if user_cols:
            if "show_cancelled" not in user_cols:
                conn.execute(text("ALTER TABLE customer_users ADD COLUMN show_cancelled BOOLEAN NOT NULL DEFAULT 0"))
            if "is_enabled" not in user_cols:
                conn.execute(text("ALTER TABLE customer_users ADD COLUMN is_enabled BOOLEAN NOT NULL DEFAULT 1"))
            if "last_login_at" not in user_cols:
                conn.execute(text("ALTER TABLE customer_users ADD COLUMN last_login_at DATETIME"))


def get_db():
    """获取数据库会话的依赖注入"""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
