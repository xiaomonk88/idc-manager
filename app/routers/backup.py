import asyncio
import json
import os
import re
import sqlite3
import tempfile
import zipfile
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask

from app.auth import create_access_token, get_current_admin
from app.config import DATABASE_DIR
from app.database import Base, SessionLocal, engine, get_db, migrate_subscription_columns
from app.models import Admin, Route, Subscription

router = APIRouter(prefix="/api/backup", tags=["数据备份"])

CN_TZ = timezone(timedelta(hours=8))
DB_FILE = os.path.join(DATABASE_DIR, "pinche.db")
BAK_FILE = os.path.join(DATABASE_DIR, "pinche.db.bak")
BACKUPS_DIR = os.path.join(DATABASE_DIR, "backups")
SETTINGS_FILE = os.path.join(DATABASE_DIR, "backup_settings.json")
SQLITE_HEADER = b"SQLite format 3\x00"
MAX_UPLOAD_BYTES = 100 * 1024 * 1024  # 100 MB
TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")

os.makedirs(BACKUPS_DIR, exist_ok=True)


class BackupScheduleUpdate(BaseModel):
    enabled: bool
    daily_time: str = "03:00"
    keep_count: int = 30


class RestoreFileRequest(BaseModel):
    keep_admin: bool = True


def _now_cn() -> datetime:
    return datetime.now(CN_TZ)


def _fmt_mtime(path: str) -> Optional[str]:
    if not os.path.exists(path):
        return None
    return datetime.fromtimestamp(os.path.getmtime(path), tz=CN_TZ).strftime("%Y-%m-%d %H:%M:%S")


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
    """校验 SQLite 文件完整性与必需业务表"""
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


def load_backup_settings() -> dict:
    defaults = {
        "enabled": False,
        "daily_time": "03:00",
        "keep_count": 30,
        "last_auto_backup_date": None,
        "last_auto_backup_time": None,
        "skip_date": None,
    }
    if not os.path.exists(SETTINGS_FILE):
        return defaults
    try:
        with open(SETTINGS_FILE, "r", encoding="utf-8") as f:
            saved = json.load(f)
        if isinstance(saved, dict):
            defaults.update(saved)
    except Exception:
        pass
    return defaults


def save_backup_settings(settings: dict):
    os.makedirs(DATABASE_DIR, exist_ok=True)
    tmp_path = SETTINGS_FILE + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(settings, f, ensure_ascii=False, indent=2)
    os.replace(tmp_path, SETTINGS_FILE)


def _resolve_backup_file(filename: str) -> str:
    """校验并返回备份目录内的安全文件路径，防止目录穿越"""
    if (
        not filename
        or os.path.basename(filename) != filename
        or "/" in filename
        or "\\" in filename
        or filename.startswith(".")
    ):
        raise HTTPException(status_code=400, detail="非法的备份文件名")

    full_path = os.path.join(BACKUPS_DIR, filename)
    if not os.path.isfile(full_path):
        raise HTTPException(status_code=404, detail="指定的备份文件不存在")
    return full_path


def _inspect_db_counts(db_path: str) -> tuple[Optional[int], Optional[int]]:
    conn = None
    try:
        conn = sqlite3.connect(db_path, timeout=1)
        routes_cnt = conn.execute("SELECT COUNT(*) FROM routes").fetchone()[0]
        subs_cnt = conn.execute("SELECT COUNT(*) FROM subscriptions").fetchone()[0]
        return int(routes_cnt), int(subs_cnt)
    except Exception:
        return None, None
    finally:
        if conn:
            conn.close()


def _prune_auto_backups(keep_count: int):
    if keep_count <= 0 or not os.path.isdir(BACKUPS_DIR):
        return
    auto_files = []
    for name in os.listdir(BACKUPS_DIR):
        if name.startswith("auto_pinche_") and name.endswith(".db"):
            p = os.path.join(BACKUPS_DIR, name)
            if os.path.isfile(p):
                auto_files.append((os.path.getmtime(p), p))
    auto_files.sort(key=lambda x: x[0], reverse=True)
    for _, old_path in auto_files[keep_count:]:
        _safe_unlink(old_path)


def create_server_backup(kind: str = "manual") -> dict:
    """在服务器 data/backups/ 目录生成一致性备份快照"""
    if not os.path.exists(DB_FILE):
        raise RuntimeError("数据库文件不存在")

    os.makedirs(BACKUPS_DIR, exist_ok=True)
    prefix = "auto" if kind == "auto" else "manual"
    stamp = _now_cn().strftime("%Y%m%d_%H%M%S")
    base_name = f"{prefix}_pinche_{stamp}.db"
    dst_path = os.path.join(BACKUPS_DIR, base_name)
    idx = 1
    while os.path.exists(dst_path):
        base_name = f"{prefix}_pinche_{stamp}_{idx}.db"
        dst_path = os.path.join(BACKUPS_DIR, base_name)
        idx += 1

    fd, tmp_path = tempfile.mkstemp(prefix=".tmp_bk_", suffix=".db", dir=BACKUPS_DIR)
    os.close(fd)
    try:
        _sqlite_backup(DB_FILE, tmp_path)
        os.replace(tmp_path, dst_path)
    except Exception:
        _safe_unlink(tmp_path)
        raise

    if prefix == "auto":
        settings = load_backup_settings()
        _prune_auto_backups(int(settings.get("keep_count", 30) or 0))

    routes_cnt, subs_cnt = _inspect_db_counts(dst_path)
    return {
        "filename": base_name,
        "kind": prefix,
        "size_bytes": os.path.getsize(dst_path),
        "created_at": _fmt_mtime(dst_path),
        "routes_count": routes_cnt,
        "subscriptions_count": subs_cnt,
    }


def _perform_db_restore(
    src_db_path: str,
    keep_admin: bool,
    saved_username: str,
    saved_password_hash: str,
) -> dict:
    """通用原子恢复逻辑（供上传恢复与服务器备份列表一键恢复共用）"""
    _validate_sqlite_backup(src_db_path)

    # 释放当前连接池并在覆盖前自动备份现有数据库到 pinche.db.bak
    engine.dispose()
    if os.path.exists(DB_FILE):
        _sqlite_backup(DB_FILE, BAK_FILE)

    # 使用 SQLite 在线备份 API 原子写入目标数据库
    _sqlite_backup(src_db_path, DB_FILE)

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


async def backup_scheduler_loop():
    """后台每日定时备份轮询协程（按北京时间 UTC+8 判断）"""
    while True:
        try:
            settings = load_backup_settings()
            if settings.get("enabled") and os.path.exists(DB_FILE):
                daily_time = str(settings.get("daily_time") or "03:00")
                now = _now_cn()
                today = now.strftime("%Y-%m-%d")
                hhmm = now.strftime("%H:%M")

                if (
                    settings.get("last_auto_backup_date") != today
                    and settings.get("skip_date") != today
                    and hhmm >= daily_time
                ):
                    info = create_server_backup("auto")
                    settings["last_auto_backup_date"] = today
                    settings["last_auto_backup_time"] = info["created_at"]
                    settings["skip_date"] = None
                    save_backup_settings(settings)
                    print(f"[自动备份] 已生成每日备份: {info['filename']}")
        except asyncio.CancelledError:
            break
        except Exception as exc:
            print(f"[自动备份] 执行异常: {exc}")

        await asyncio.sleep(15)


@router.get("/info")
def get_backup_info(
    admin: Admin = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """获取当前数据库统计信息、自动备份配置与最近备份状态"""
    routes_count = db.query(Route).count()
    subscriptions_count = db.query(Subscription).count()
    active_count = db.query(Subscription).filter(Subscription.status == "正常").count()
    cancelled_count = subscriptions_count - active_count

    db_size_bytes = os.path.getsize(DB_FILE) if os.path.exists(DB_FILE) else 0
    settings = load_backup_settings()

    return {
        "routes_count": routes_count,
        "subscriptions_count": subscriptions_count,
        "active_count": active_count,
        "cancelled_count": cancelled_count,
        "db_size_bytes": db_size_bytes,
        "last_modified": _fmt_mtime(DB_FILE),
        "has_pre_restore_bak": os.path.exists(BAK_FILE),
        "pre_restore_bak_time": _fmt_mtime(BAK_FILE),
        "schedule": {
            "enabled": bool(settings.get("enabled")),
            "daily_time": settings.get("daily_time") or "03:00",
            "keep_count": int(settings.get("keep_count", 30) if settings.get("keep_count") is not None else 30),
            "last_auto_backup_time": settings.get("last_auto_backup_time"),
        },
    }


@router.put("/schedule")
def update_backup_schedule(
    payload: BackupScheduleUpdate,
    admin: Admin = Depends(get_current_admin),
):
    """更新每日定时自动备份设置"""
    daily_time = (payload.daily_time or "").strip()
    if not TIME_RE.match(daily_time):
        raise HTTPException(status_code=400, detail="备份时间格式无效，请使用 HH:MM（如 03:00）")

    keep_count = int(payload.keep_count)
    if keep_count < 0 or keep_count > 3650:
        raise HTTPException(status_code=400, detail="保留份数需在 0 到 3650 之间")

    settings = load_backup_settings()
    prev_enabled = bool(settings.get("enabled"))
    prev_time = settings.get("daily_time")

    now = _now_cn()
    today = now.strftime("%Y-%m-%d")
    current_hhmm = now.strftime("%H:%M")

    settings["enabled"] = bool(payload.enabled)
    settings["daily_time"] = daily_time
    settings["keep_count"] = keep_count

    if payload.enabled:
        if daily_time <= current_hhmm and (not prev_enabled or daily_time != prev_time):
            # 若设定的今日时间点已过，从明天该时间点开始执行，避免保存瞬间意外触发
            settings["skip_date"] = today
        elif daily_time > current_hhmm:
            settings["skip_date"] = None
            if daily_time != prev_time and settings.get("last_auto_backup_date") == today:
                # 若将时间调整到了今天稍晚的时刻，允许在今天新设定的时刻再次执行
                settings["last_auto_backup_date"] = None
    else:
        settings["skip_date"] = None

    save_backup_settings(settings)
    if keep_count > 0:
        _prune_auto_backups(keep_count)

    return {
        "message": "每日自动备份已开启" if payload.enabled else "每日自动备份已关闭",
        "schedule": {
            "enabled": settings["enabled"],
            "daily_time": settings["daily_time"],
            "keep_count": settings["keep_count"],
            "last_auto_backup_time": settings.get("last_auto_backup_time"),
        },
    }


@router.get("/files")
def list_backup_files(admin: Admin = Depends(get_current_admin)):
    """获取服务器 data/backups/ 下的所有备份文件列表（按时间倒序）"""
    os.makedirs(BACKUPS_DIR, exist_ok=True)
    items = []
    for name in os.listdir(BACKUPS_DIR):
        if name.startswith(".") or not name.lower().endswith((".db", ".bak", ".sqlite", ".sqlite3")):
            continue
        full_path = os.path.join(BACKUPS_DIR, name)
        if not os.path.isfile(full_path):
            continue
        mtime = os.path.getmtime(full_path)
        routes_cnt, subs_cnt = _inspect_db_counts(full_path)
        items.append({
            "_mtime": mtime,
            "filename": name,
            "kind": "auto" if name.startswith("auto_") else "manual",
            "size_bytes": os.path.getsize(full_path),
            "created_at": datetime.fromtimestamp(mtime, tz=CN_TZ).strftime("%Y-%m-%d %H:%M:%S"),
            "routes_count": routes_cnt,
            "subscriptions_count": subs_cnt,
        })

    items.sort(key=lambda x: x["_mtime"], reverse=True)
    for item in items:
        item.pop("_mtime", None)
    return items


@router.post("/files/create")
def create_manual_backup_file(admin: Admin = Depends(get_current_admin)):
    """立即生成一份备份快照保存到服务器备份列表"""
    if not os.path.exists(DB_FILE):
        raise HTTPException(status_code=404, detail="数据库文件不存在")
    try:
        info = create_server_backup("manual")
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"创建备份失败: {exc}")
    return {"message": f"已创建备份：{info['filename']}", "file": info}


@router.post("/files/{filename}/restore")
def restore_from_backup_file(
    filename: str,
    req: RestoreFileRequest = RestoreFileRequest(),
    admin: Admin = Depends(get_current_admin),
):
    """从服务器备份列表指定文件一键恢复数据库"""
    full_path = _resolve_backup_file(filename)
    return _perform_db_restore(
        src_db_path=full_path,
        keep_admin=req.keep_admin,
        saved_username=admin.username,
        saved_password_hash=admin.password_hash,
    )


@router.get("/files/{filename}/download")
def download_backup_file(
    filename: str,
    admin: Admin = Depends(get_current_admin),
):
    """下载服务器备份列表中的指定备份文件"""
    full_path = _resolve_backup_file(filename)
    return FileResponse(
        path=full_path,
        media_type="application/octet-stream",
        filename=filename,
    )


@router.delete("/files/{filename}")
def delete_backup_file(
    filename: str,
    admin: Admin = Depends(get_current_admin),
):
    """删除服务器备份列表中的指定备份文件"""
    full_path = _resolve_backup_file(filename)
    _safe_unlink(full_path)
    return {"message": f"已删除备份文件：{filename}"}


@router.get("/download")
def download_backup(admin: Admin = Depends(get_current_admin)):
    """创建一致性快照并直接下载当前数据库备份 (.db)"""
    if not os.path.exists(DB_FILE):
        raise HTTPException(status_code=404, detail="数据库文件不存在")

    fd, tmp_path = tempfile.mkstemp(prefix="pinche_backup_", suffix=".db")
    os.close(fd)

    try:
        _sqlite_backup(DB_FILE, tmp_path)
    except Exception as exc:
        _safe_unlink(tmp_path)
        raise HTTPException(status_code=500, detail=f"生成数据库快照失败: {exc}")

    filename = f"pinche_backup_{_now_cn().strftime('%Y%m%d_%H%M%S')}.db"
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
    """上传本地备份文件 (.db / .bak / .sqlite / .zip) 并恢复数据"""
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

        return _perform_db_restore(
            src_db_path=tmp_db_path,
            keep_admin=keep_admin,
            saved_username=saved_username,
            saved_password_hash=saved_password_hash,
        )
    finally:
        _safe_unlink(tmp_upload_path)
        if tmp_db_path and tmp_db_path != tmp_upload_path:
            _safe_unlink(tmp_db_path)
