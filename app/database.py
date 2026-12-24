from datetime import datetime, timedelta, timezone
import os
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker, declarative_base
from app.config import DATABASE_DIR, DATABASE_URL

# 确保数据目录存在
os.makedirs(DATABASE_DIR, exist_ok=True)

CN_TZ = timezone(timedelta(hours=8))

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})


@event.listens_for(engine, "connect")
def _enable_sqlite_foreign_keys(dbapi_connection, _connection_record):
    """为每个 SQLite 连接强制开启外键约束检查"""
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys=ON")
    finally:
        cursor.close()


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def now_cn_naive() -> datetime:
    """获取当前北京时间（naive datetime，与库内 join_time / expire_time 口径一致）"""
    return datetime.now(CN_TZ).replace(tzinfo=None)


def sync_expired_subscriptions(db) -> int:
    """原子条件更新：仅将仍处于「正常」且最新到期时间已过的订阅标记为已取消"""
    now_cn = now_cn_naive()
    now_utc = datetime.utcnow()
    res = db.execute(
        text(
            "UPDATE subscriptions "
            "SET status = '已取消', "
            "    cancelled_at = COALESCE(cancelled_at, :now_utc), "
            "    updated_at = :now_utc "
            "WHERE status = '正常' AND expire_time <= :now_cn"
        ),
        {"now_utc": now_utc, "now_cn": now_cn},
    )
    affected = res.rowcount or 0
    if affected > 0:
        db.commit()
    return affected


def migrate_subscription_columns(target_engine=None):
    """为旧版 SQLite 数据库自动补齐新增字段与索引（支持传入临时校验引擎）"""
    eng = target_engine or engine
    with eng.begin() as conn:
        columns = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(subscriptions)")).fetchall()
        }
        if columns:
            if "config" not in columns:
                conn.execute(text("ALTER TABLE subscriptions ADD COLUMN config VARCHAR(255)"))
            if "ip_address" not in columns:
                conn.execute(text("ALTER TABLE subscriptions ADD COLUMN ip_address VARCHAR(45)"))
            if "cancelled_at" not in columns:
                conn.execute(text("ALTER TABLE subscriptions ADD COLUMN cancelled_at DATETIME"))
                if "updated_at" in columns and "status" in columns:
                    conn.execute(text(
                        "UPDATE subscriptions SET cancelled_at = updated_at "
                        "WHERE status = '已取消' AND cancelled_at IS NULL"
                    ))
            if "no_renew" not in columns:
                conn.execute(text("ALTER TABLE subscriptions ADD COLUMN no_renew BOOLEAN NOT NULL DEFAULT 0"))
            if "tg_key" not in columns:
                conn.execute(text("ALTER TABLE subscriptions ADD COLUMN tg_key VARCHAR(100)"))

            # 创建 tg_key 索引并回填历史记录的归一化 tg_key
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_subscriptions_tg_key ON subscriptions (tg_key)"))
            if "tg_username" in columns:
                rows = conn.execute(
                    text(
                        "SELECT id, tg_username FROM subscriptions "
                        "WHERE tg_username IS NOT NULL AND (tg_key IS NULL OR tg_key = '')"
                    )
                ).fetchall()
                for sub_id, tg_raw in rows:
                    norm = (tg_raw or "").strip().lstrip("@").strip().lower() or None
                    if norm:
                        conn.execute(
                            text("UPDATE subscriptions SET tg_key = :k WHERE id = :id"),
                            {"k": norm, "id": sub_id},
                        )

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
