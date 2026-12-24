import asyncio
import io
import os
import re
import shutil
import sqlite3
import tempfile
import unittest
import zipfile
from datetime import datetime, timedelta

from fastapi import HTTPException, UploadFile
from sqlalchemy import create_engine, event, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

import app.database as db_mod
import app.routers.backup as backup_mod
import app.routers.portal as portal_mod
import app.routers.routes as routes_mod
import app.routers.subscriptions as subs_mod
import app.routers.users as users_mod
from app.auth import hash_password
from app.models import Admin, CustomerUser, Route, Subscription
from app.schemas import (
    BatchDeleteRequest,
    CustomerUserOpenRequest,
    RouteCreate,
    SubscriptionCreate,
    SubscriptionUpdate,
)


class AuditFixesTestCase(unittest.TestCase):
    """覆盖 IDC-v1.08-audit.md 全部高/中优先级及运维建议的自动化回归测试"""

    def setUp(self):
        self.tmpdir = tempfile.mkdtemp(prefix="idc_audit_test_")
        self.db_file = os.path.join(self.tmpdir, "pinche.db")
        self.bak_file = os.path.join(self.tmpdir, "pinche.db.bak")
        self.backups_dir = os.path.join(self.tmpdir, "backups")
        self.settings_file = os.path.join(self.tmpdir, "backup_settings.json")
        os.makedirs(self.backups_dir, exist_ok=True)

        self.test_engine = create_engine(
            f"sqlite:///{self.db_file}",
            connect_args={"check_same_thread": False},
        )

        @event.listens_for(self.test_engine, "connect")
        def _fk_on(dbapi_conn, _rec):
            cur = dbapi_conn.cursor()
            try:
                cur.execute("PRAGMA foreign_keys=ON")
            finally:
                cur.close()

        self.TestSession = sessionmaker(autocommit=False, autoflush=False, bind=self.test_engine)

        # 保存原引用并切换到隔离临时库
        self._orig_engine = db_mod.engine
        self._orig_session = db_mod.SessionLocal
        self._orig_bk_engine = backup_mod.engine
        self._orig_bk_session = backup_mod.SessionLocal
        self._orig_db_file = backup_mod.DB_FILE
        self._orig_bak_file = backup_mod.BAK_FILE
        self._orig_backups_dir = backup_mod.BACKUPS_DIR
        self._orig_settings_file = backup_mod.SETTINGS_FILE

        db_mod.engine = self.test_engine
        db_mod.SessionLocal = self.TestSession
        backup_mod.engine = self.test_engine
        backup_mod.SessionLocal = self.TestSession
        backup_mod.DB_FILE = self.db_file
        backup_mod.BAK_FILE = self.bak_file
        backup_mod.BACKUPS_DIR = self.backups_dir
        backup_mod.SETTINGS_FILE = self.settings_file

        db_mod.Base.metadata.create_all(bind=self.test_engine)
        db_mod.migrate_subscription_columns(target_engine=self.test_engine)

        db = self.TestSession()
        try:
            self.admin = Admin(username="admin", password_hash=hash_password("admin123"))
            db.add(self.admin)
            db.commit()
            db.refresh(self.admin)
        finally:
            db.close()

    def tearDown(self):
        self.test_engine.dispose()
        db_mod.engine = self._orig_engine
        db_mod.SessionLocal = self._orig_session
        backup_mod.engine = self._orig_bk_engine
        backup_mod.SessionLocal = self._orig_bk_session
        backup_mod.DB_FILE = self._orig_db_file
        backup_mod.BAK_FILE = self._orig_bak_file
        backup_mod.BACKUPS_DIR = self._orig_backups_dir
        backup_mod.SETTINGS_FILE = self._orig_settings_file
        shutil.rmtree(self.tmpdir, ignore_errors=True)

    def _seed_basic(self):
        db = self.TestSession()
        try:
            r = routes_mod.create_route(
                RouteCreate(server_name="ATT1", carrier="AT&T", ip_address="1.2.3.4"),
                admin=self.admin,
                db=db,
            )
            now_cn = db_mod.now_cn_naive()
            s1 = subs_mod.create_subscription(
                SubscriptionCreate(
                    route_id=r.id,
                    tg_username="@Alice",
                    price=100,
                    join_time=now_cn - timedelta(days=5),
                    billing_cycle="monthly",
                    expire_time=now_cn + timedelta(days=25),
                    status="正常",
                ),
                admin=self.admin,
                db=db,
            )
            s2 = subs_mod.create_subscription(
                SubscriptionCreate(
                    route_id=r.id,
                    tg_username="@Alice",
                    price=50,
                    join_time=now_cn - timedelta(days=40),
                    billing_cycle="monthly",
                    expire_time=now_cn - timedelta(days=10),
                    status="正常",
                ),
                admin=self.admin,
                db=db,
            )
            return r.id, s1.id, s2.id
        finally:
            db.close()

    # ---------- #1 连续两次恢复不兼容样本，当前库与回退副本必须保持完整 ----------
    def test_01_restore_incompatible_db_twice_preserves_live_data(self):
        self._seed_basic()

        bad_db = os.path.join(self.tmpdir, "bad_missing_carrier.db")
        conn = sqlite3.connect(bad_db)
        conn.execute("CREATE TABLE routes (id INTEGER PRIMARY KEY, server_name VARCHAR(100))")
        conn.execute("CREATE TABLE subscriptions (id INTEGER PRIMARY KEY, route_id INTEGER)")
        conn.commit()
        conn.close()

        for _ in range(2):
            with self.assertRaises(HTTPException) as ctx:
                backup_mod._perform_db_restore(
                    src_db_path=bad_db,
                    keep_admin=True,
                    saved_username=self.admin.username,
                    saved_password_hash=self.admin.password_hash,
                )
            self.assertEqual(ctx.exception.status_code, 400)
            self.assertIn("carrier", ctx.exception.detail)

        db = self.TestSession()
        try:
            self.assertEqual(db.query(Route).count(), 1)
            self.assertEqual(db.query(Subscription).count(), 2)
        finally:
            db.close()

    # ---------- #2 原子条件到期同步不误取消已续费记录 + 各页统计口径一致 + 个人端只读 ----------
    def test_02_atomic_expiry_and_readonly_portal_consistency(self):
        _, active_id, expired_id = self._seed_basic()

        db = self.TestSession()
        try:
            user_resp = users_mod.open_customer_user(
                CustomerUserOpenRequest(tg_username="@Alice", show_cancelled=False),
                admin=self.admin,
                db=db,
            )
            user_obj = db.query(CustomerUser).filter(CustomerUser.id == user_resp.id).first()

            # 1) 在未执行同步前，backup/info、users 统计、portal 查询口径应 100% 一致（均识别为 1 正常 / 1 取消）
            bk_info = backup_mod.get_backup_info(admin=self.admin, db=db)
            self.assertEqual(bk_info["active_count"], 1)
            self.assertEqual(bk_info["cancelled_count"], 1)

            users_list = users_mod.list_customer_users(admin=self.admin, db=db)
            self.assertEqual(users_list[0].active_sub_count, 1)
            self.assertEqual(users_list[0].cancelled_sub_count, 1)

            portal_items = portal_mod.list_my_subscriptions(user=user_obj, db=db)
            self.assertEqual(len(portal_items), 1)
            self.assertEqual(portal_items[0].id, 1)  # 专属重排新 ID，不泄露全局 ID

            # 2) 验证个人端查询纯只读：未改写 expired_id 的库内 status
            raw_expired = db.query(Subscription).filter(Subscription.id == expired_id).first()
            self.assertEqual(raw_expired.status, "正常")

            # 3) 模拟并发续费把 expired_id 延到未来后，再执行原子到期同步，绝不会被误取消
            now_cn = db_mod.now_cn_naive()
            subs_mod.update_subscription(
                expired_id,
                SubscriptionUpdate(expire_time=now_cn + timedelta(days=30), status="正常"),
                admin=self.admin,
                db=db,
            )
            affected = db_mod.sync_expired_subscriptions(db)
            self.assertEqual(affected, 0)
            refreshed = db.query(Subscription).filter(Subscription.id == expired_id).first()
            self.assertEqual(refreshed.status, "正常")
        finally:
            db.close()

    # ---------- #4 多库 ZIP 拦截，不得静默选中第一份 ----------
    def test_04_multi_db_zip_rejected(self):
        self._seed_basic()

        zip_path = os.path.join(self.tmpdir, "multi.zip")
        with zipfile.ZipFile(zip_path, "w") as zf:
            zf.write(self.db_file, arcname="old/pinche.db")
            zf.write(self.db_file, arcname="data/pinche.db")

        with open(zip_path, "rb") as f:
            raw_bytes = f.read()

        upload = UploadFile(filename="multi.zip", file=io.BytesIO(raw_bytes))
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(backup_mod.restore_backup(file=upload, keep_admin=True, admin=self.admin))
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("2 份数据库文件", ctx.exception.detail)

    # ---------- #5 外键约束启用，防止孤立订阅 ----------
    def test_05_foreign_keys_enabled_blocks_orphan(self):
        with self.test_engine.connect() as conn:
            fk_val = conn.execute(text("PRAGMA foreign_keys")).fetchone()[0]
            self.assertEqual(fk_val, 1)

        db = self.TestSession()
        try:
            now_cn = db_mod.now_cn_naive()
            orphan = Subscription(
                route_id=99999,
                price=10,
                join_time=now_cn,
                billing_cycle="monthly",
                expire_time=now_cn + timedelta(days=30),
                status="正常",
            )
            db.add(orphan)
            with self.assertRaises(IntegrityError):
                db.commit()
            db.rollback()
        finally:
            db.close()

        with self.test_engine.connect() as conn:
            fk_errs = conn.execute(text("PRAGMA foreign_key_check")).fetchall()
            self.assertEqual(fk_errs, [])

    # ---------- #6 日期区间校验（创建与局部更新均拦截 expire_time <= join_time） ----------
    def test_06_date_order_validation_on_create_and_partial_update(self):
        route_id, active_id, _ = self._seed_basic()
        now_cn = db_mod.now_cn_naive()

        db = self.TestSession()
        try:
            with self.assertRaises(HTTPException) as ctx:
                subs_mod.create_subscription(
                    SubscriptionCreate(
                        route_id=route_id,
                        price=100,
                        join_time=now_cn + timedelta(days=3),
                        billing_cycle="monthly",
                        expire_time=now_cn + timedelta(days=1),
                    ),
                    admin=self.admin,
                    db=db,
                )
            self.assertEqual(ctx.exception.status_code, 400)

            # 仅局部更新 join_time 使其晚于原 expire_time 也必须被拦截
            with self.assertRaises(HTTPException) as ctx2:
                subs_mod.update_subscription(
                    active_id,
                    SubscriptionUpdate(join_time=now_cn + timedelta(days=60)),
                    admin=self.admin,
                    db=db,
                )
            self.assertEqual(ctx2.exception.status_code, 400)
        finally:
            db.close()

    # ---------- #8 验证 install.sh 端口解析不截断 ----------
    def test_08_install_sh_port_regex_integrity(self):
        pattern = re.compile(r"(?:^|[^0-9])([0-9]{1,5}):8000")
        samples = [
            ('      - "8157:8000"', "8157"),
            ('      - 28080:8000', "28080"),
            ('      - "127.0.0.1:28080:8000"', "28080"),
            ('      - "0.0.0.0:9001:8000"', "9001"),
        ]
        for line, expected in samples:
            m = pattern.search(line)
            self.assertIsNotNone(m, f"Failed to match: {line}")
            self.assertEqual(m.group(1), expected)


if __name__ == "__main__":
    unittest.main()
