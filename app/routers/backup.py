import os
import sqlite3
import tempfile
import zipfile
from datetime import datetime
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from sqlalchemy.orm import Session

from app.auth import create_access_token, get_current_admin
from app.config import DATABASE_DIR
from app.database import Base, SessionLocal, engine, get_db, migrate_subscription_columns
from app.models import Admin, Route, Subscription

router = APIRouter(prefix="/api/backup", tags=["数据备份"])

DB_FILE = os.path.join(DATABASE_DIR, "pinche.db")
BAK_FILE = os.path.join(DATABASE_DIR, "pinche.db.bak")
SQLITE_HEADER = b"SQLite format 3\x00"
MAX_UPLOAD_BYTES = 100 * 1024 * 1024  # 100 MB


def _safe_unlink(path: str):
    try:
        if path and os.path.exists(path):
            os.unlink(path)
    except OSError:
        pass


def _sqlite_backup(src_path: str, dst_path: str):
    """使用 SQLite 在线备份 API 安全复制数据库，避免锁冲突与半写状态"""
    src_conn = sqlite3.connect(src_path)
    dst_conn = sqlite3.connect(dst_path)
    try:
        with dst_conn:
            src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()


def _validate_sqlite_backup(db_path: str):
    """校验上传的 SQLite 文件完整性与必需业务表"""
    if not os.path.exists(db_path) or os.path.getsize(db_path) < len(SQLITE_HEADER):
        raise HTTPException(status_code=400, detail="无效的备份文件：文件为空或已损坏")

    with open(db_path, "rb") as f:
        header = f.read(len(SQLITE_HEADER))
    if header != SQLITE_HEADER:
        raise HTTPException(
            status_code=400,
            detail="文件格式错误：请上传有效的 SQLite 备份文件 (.db / .bak) 或含数据库的 .zip 压缩包"
        )

    conn = sqlite3.connect(db_path)
    try:
        integrity = conn.execute("PRAGMA integrity_check;").fetchone()
        if not integrity or integrity[0] != "ok":
            raise HTTPException(status_code=400, detail="数据库完整性校验未通过，备份文件可能已损坏")

        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        if "routes" not in tables or "subscriptions" not in tables:
            raise HTTPException(status_code=400, detail="备份文件缺少 routes 或 subscriptions 数据表，无法恢复")
    except sqlite3.DatabaseError:
        raise HTTPException(status_code=400, detail="无法解析该 SQLite 数据库文件")
    finally:
        conn.close()


@router.get("/info")
def get_backup_info(
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """获取当前数据库统计信息与最近自动备份状态"""
    routes_count = db.query(Route).count()
    subscriptions_count = db.query(Subscription).count()
    active_count = db.query(Subscription).filter(Subscription.status == "正常").count()
    cancelled_count = subscriptions_count - active_count

    db_size_bytes = os.path.getsize(DB_FILE) if os.path.exists(DB_FILE) else 0
    last_modified = (
        datetime.fromtimestamp(os.path.getmtime(DB_FILE)).strftime("%Y-%m-%d %H:%M:%S")
        if os.path.exists(DB_FILE) else None
    )
    bak_modified = (
        datetime.fromtimestamp(os.path.getmtime(BAK_FILE)).strftime("%Y-%m-%d %H:%M:%S")
        if os.path.exists(BAK_FILE) else None
    )

    return {
        "routes_count": routes_count,
        "subscriptions_count": subscriptions_count,
        "active_count": active_count,
        "cancelled_count": cancelled_count,
        "db_size_bytes": db_size_bytes,
        "last_modified": last_modified,
        "has_pre_restore_bak": os.path.exists(BAK_FILE),
        "pre_restore_bak_time": bak_modified,
    }


@router.get("/download")
def download_backup(admin: Admin = Depends(get_current_admin)):
    """创建一致性快照并下载当前数据库备份 (.db)"""
    if not os.path.exists(DB_FILE):
        raise HTTPException(status_code=404, detail="数据库文件不存在")

    fd, tmp_path = tempfile.mkstemp(prefix="pinche_backup_", suffix=".db")
    os.close(fd)

    try:
        _sqlite_backup(DB_FILE, tmp_path)
    except Exception as exc:
        _safe_unlink(tmp_path)
        raise HTTPException(status_code=500, detail=f"生成数据库快照失败: {exc}")

    filename = f"pinche_backup_{datetime.now().strftime('%Y%m%d_%H%M%S')}.db"
    return FileResponse(
        path=tmp_path,
        media_type="application/octet-stream",
        filename=filename,
        background=BackgroundTask(_safe_unlink, tmp_path),
    )


@router.post("/restore")
async def restore_backup(
    file: UploadFile = File(...),
    keep_admin: bool = Form(True),
    admin: Admin = Depends(get_current_admin),
):
    """上传备份文件 (.db / .bak / .sqlite / .zip) 并恢复数据"""
    saved_username = admin.username
    saved_password_hash = admin.password_hash

    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if not content:
        raise HTTPException(status_code=400, detail="上传的文件为空")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="备份文件不能超过 100MB")

    tmp_upload_path = ""
    tmp_db_path = ""

    try:
        fd_up, tmp_upload_path = tempfile.mkstemp(prefix="pinche_upload_")
        with os.fdopen(fd_up, "wb") as f:
            f.write(content)

        # 支持直接上传 .zip 压缩包（自动提取其中的 SQLite 数据库文件）
        if zipfile.is_zipfile(tmp_upload_path):
            with zipfile.ZipFile(tmp_upload_path, "r") as zf:
                candidate = None
                for member in zf.infolist():
                    if member.is_dir() or member.file_size < len(SQLITE_HEADER):
                        continue
                    with zf.open(member, "r") as mf:
                        if mf.read(len(SQLITE_HEADER)) == SQLITE_HEADER:
                            candidate = member
                            break
                if not candidate:
                    raise HTTPException(status_code=400, detail="ZIP 压缩包中未找到有效的 SQLite 数据库文件")

                fd_db, tmp_db_path = tempfile.mkstemp(prefix="pinche_extracted_", suffix=".db")
                with os.fdopen(fd_db, "wb") as out_f, zf.open(candidate, "r") as in_f:
                    out_f.write(in_f.read())
        else:
            tmp_db_path = tmp_upload_path

        # 校验数据库完整性与表结构
        _validate_sqlite_backup(tmp_db_path)

        # 释放当前连接池并在覆盖前自动备份现有数据库到 pinche.db.bak
        engine.dispose()
        if os.path.exists(DB_FILE):
            _sqlite_backup(DB_FILE, BAK_FILE)

        # 使用 SQLite 在线备份 API 原子写入目标数据库（兼容 Windows 文件句柄与 Linux 挂载卷）
        _sqlite_backup(tmp_db_path, DB_FILE)

        # 确保全部表与新版字段齐全
        Base.metadata.create_all(bind=engine)
        migrate_subscription_columns()

        db = SessionLocal()
        try:
            target_admin = db.query(Admin).first()
            if keep_admin:
                if target_admin:
                    target_admin.username = saved_username
                    target_admin.password_hash = saved_password_hash
                else:
                    target_admin = Admin(username=saved_username, password_hash=saved_password_hash)
                    db.add(target_admin)
                # 清理可能存在的多余管理员记录，保持单管理员一致
                if target_admin.id:
                    db.query(Admin).filter(Admin.id != target_admin.id).delete()
                db.commit()
                active_username = saved_username
            else:
                if not target_admin:
                    target_admin = Admin(username=saved_username, password_hash=saved_password_hash)
                    db.add(target_admin)
                    db.commit()
                active_username = target_admin.username

            routes_count = db.query(Route).count()
            subscriptions_count = db.query(Subscription).count()
            new_token = create_access_token(data={"sub": active_username})
        finally:
            db.close()

        return {
            "message": f"数据恢复成功：共恢复 {routes_count} 条线路、{subscriptions_count} 条订阅记录",
            "routes_count": routes_count,
            "subscriptions_count": subscriptions_count,
            "access_token": new_token,
        }
    finally:
        _safe_unlink(tmp_upload_path)
        if tmp_db_path and tmp_db_path != tmp_upload_path:
            _safe_unlink(tmp_db_path)
