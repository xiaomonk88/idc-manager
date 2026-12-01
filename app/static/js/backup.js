// ========== 数据备份与恢复 ==========

let selectedBackupFile = null;

function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

async function loadBackupInfo() {
    try {
        const res = await apiRequest('/api/backup/info');
        if (!res || !res.ok) return;
        const data = await res.json();

        document.getElementById('bkRoutesCount').textContent = `${data.routes_count} 条`;
        document.getElementById('bkSubsCount').textContent =
            `${data.active_count} 正常 / ${data.cancelled_count} 取消（共 ${data.subscriptions_count}）`;
        document.getElementById('bkDbSize').textContent = formatBytes(data.db_size_bytes);
        document.getElementById('bkLastModified').textContent = data.last_modified || '-';

        const notice = document.getElementById('preRestoreNotice');
        if (data.has_pre_restore_bak && data.pre_restore_bak_time) {
            notice.innerHTML =
                `提示：恢复操作会覆盖当前数据，并在覆盖前自动备份至 <code>data/pinche.db.bak</code>（最近自动备份时间：${esc(data.pre_restore_bak_time)}）。`;
        }
    } catch (e) {
        showToast('获取数据库概览失败', 'error');
    }
}

// 下载备份
document.getElementById('btnDownloadBackup').addEventListener('click', async () => {
    const btn = document.getElementById('btnDownloadBackup');
    const origHtml = btn.innerHTML;
    btn.disabled = true;

    try {
        const token = getToken();
        if (!token) {
            window.location.href = '/';
            return;
        }

        const res = await fetch('/api/backup/download', {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (res.status === 401) {
            localStorage.removeItem('token');
            window.location.href = '/';
            return;
        }

        if (!res.ok) {
            let detail = '下载备份失败';
            try {
                const err = await res.json();
                detail = err.detail || detail;
            } catch (_) {}
            showToast(detail, 'error');
            return;
        }

        const blob = await res.blob();
        let filename = `pinche_backup_${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}.db`;
        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="?([^"]+)"?/i);
        if (match && match[1]) {
            filename = match[1];
        }

        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);

        showToast('备份文件已开始下载');
    } catch (e) {
        showToast('下载备份失败', 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = origHtml;
    }
});

// 选择 / 拖拽备份文件
const dropzone = document.getElementById('backupDropzone');
const fileInput = document.getElementById('backupFileInput');
const restoreBtn = document.getElementById('btnRestoreBackup');

function setSelectedBackupFile(file) {
    selectedBackupFile = file || null;
    const nameEl = document.getElementById('uploadFileName');
    const metaEl = document.getElementById('uploadFileMeta');

    if (!selectedBackupFile) {
        nameEl.textContent = '点击选择或拖拽备份文件到此处';
        metaEl.textContent = '支持 .db / .bak / .zip，最大 100MB';
        dropzone.classList.remove('has-file');
        restoreBtn.disabled = true;
        return;
    }

    nameEl.textContent = selectedBackupFile.name;
    metaEl.textContent = `文件大小：${formatBytes(selectedBackupFile.size)}（点击可重新选择）`;
    dropzone.classList.add('has-file');
    restoreBtn.disabled = false;
}

dropzone.addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) setSelectedBackupFile(file);
});

dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
});

dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragover');
});

dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) {
        fileInput.value = '';
        setSelectedBackupFile(file);
    }
});

// 上传并恢复备份
restoreBtn.addEventListener('click', () => {
    if (!selectedBackupFile) return;

    const keepAdmin = document.getElementById('keepAdminCheckbox').checked;
    const extraTip = keepAdmin
        ? '当前登录账号与密码将保持不变。'
        : '注意：当前管理员账号与密码也将被备份文件中的管理员覆盖。';

    showConfirm(
        '确认恢复备份',
        `确定要用「${selectedBackupFile.name}」覆盖当前数据吗？${extraTip}`,
        async () => {
            restoreBtn.disabled = true;
            try {
                const token = getToken();
                if (!token) {
                    window.location.href = '/';
                    return;
                }

                const formData = new FormData();
                formData.append('file', selectedBackupFile);
                formData.append('keep_admin', keepAdmin ? 'true' : 'false');

                const res = await fetch('/api/backup/restore', {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${token}`
                    },
                    body: formData
                });

                if (res.status === 401) {
                    localStorage.removeItem('token');
                    window.location.href = '/';
                    return;
                }

                const data = await res.json();
                if (!res.ok) {
                    showToast(data.detail || '恢复备份失败', 'error');
                    restoreBtn.disabled = false;
                    return;
                }

                if (data.access_token) {
                    localStorage.setItem('token', data.access_token);
                }

                showToast(data.message || '数据恢复成功');
                fileInput.value = '';
                setSelectedBackupFile(null);

                // 刷新当前用户信息、备份统计以及内存中的线路与订阅数据
                await loadUserInfo();
                await loadBackupInfo();
                await loadRoutes();
                if (typeof loadSubscriptions === 'function') {
                    await loadSubscriptions();
                }
            } catch (e) {
                showToast('上传恢复失败，请检查文件或网络', 'error');
                restoreBtn.disabled = false;
            }
        }
    );
});
