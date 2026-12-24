// ========== 数据备份、每日定时备份与一键恢复 ==========

let selectedBackupFile = null;
let backupFilesData = [];
const BACKUP_PAGE_SIZE = 20;
let backupCurrentPage = 1;

function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function updateScheduleStatusBadge(enabled, dailyTime) {
    const badge = document.getElementById('autoBackupStatusBadge');
    if (!badge) return;
    if (enabled) {
        badge.className = 'status-badge active';
        badge.innerHTML = `<span class="dot"></span>已开启 · ${esc(dailyTime || '03:00')}`;
    } else {
        badge.className = 'status-badge cancelled';
        badge.innerHTML = '<span class="dot"></span>未开启';
    }
}

async function loadBackupInfo() {
    let infoOk = false;
    try {
        const res = await apiRequest('/api/backup/info');
        if (res && res.ok) {
            infoOk = true;
            const data = await res.json();

            document.getElementById('bkRoutesCount').textContent = `${data.routes_count} 条`;
            document.getElementById('bkSubsCount').textContent =
                `${data.active_count} 正常 / ${data.cancelled_count} 取消（共 ${data.subscriptions_count}）`;
            document.getElementById('bkDbSize').textContent = formatBytes(data.db_size_bytes);
            document.getElementById('bkLastModified').textContent = data.last_modified || '-';

            const notice = document.getElementById('preRestoreNotice');
            if (data.has_pre_restore_bak && data.pre_restore_bak_time) {
                notice.innerHTML =
                    `提示：恢复前会自动在服务器保留唯一时间戳快照及 <code>data/pinche.db.bak</code>（最近备份：${esc(data.pre_restore_bak_time)}）。`;
            }

            if (data.schedule) {
                const sch = data.schedule;
                document.getElementById('autoBackupEnabled').checked = Boolean(sch.enabled);
                document.getElementById('autoBackupTime').value = sch.daily_time || '03:00';

                const keepSelect = document.getElementById('autoBackupKeepCount');
                const keepVal = String(sch.keep_count ?? 30);
                if ([...keepSelect.options].some(o => o.value === keepVal)) {
                    keepSelect.value = keepVal;
                }

                document.getElementById('lastAutoBackupTime').textContent =
                    sch.last_auto_backup_time || '暂无记录';
                updateScheduleStatusBadge(Boolean(sch.enabled), sch.daily_time);
            }
        } else {
            showToast('获取数据库概览失败，当前数据可能已过时', 'error');
        }
    } catch (e) {
        showToast('获取数据库概览失败，当前数据可能已过时', 'error');
    }

    const filesOk = await loadBackupFiles();
    return infoOk && filesOk;
}

async function loadBackupFiles() {
    try {
        const res = await apiRequest('/api/backup/files');
        if (!res || !res.ok) {
            showToast('获取备份文件列表失败，当前列表可能已过时', 'error');
            return false;
        }
        backupFilesData = await res.json();
        renderBackupFilesTable();
        return true;
    } catch (e) {
        showToast('获取备份文件列表失败，当前列表可能已过时', 'error');
        return false;
    }
}

function renderBackupFilesTable() {
    const tbody = document.getElementById('backupFilesTableBody');
    const countEl = document.getElementById('backupFilesCount');
    const paginationEl = document.getElementById('backupPagination');
    if (!tbody) return;

    const total = backupFilesData.length;
    if (countEl) countEl.textContent = total;

    if (total === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="6">
                    <div class="empty-state">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                            <ellipse cx="12" cy="5" rx="9" ry="3"/>
                            <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/>
                            <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>
                        </svg>
                        <p>暂无备份文件，点击上方「立即备份到列表」或开启「每日定时备份」生成</p>
                    </div>
                </td>
            </tr>`;
        if (paginationEl) paginationEl.style.display = 'none';
        return;
    }

    const totalPages = Math.max(1, Math.ceil(total / BACKUP_PAGE_SIZE));
    if (backupCurrentPage > totalPages) backupCurrentPage = totalPages;
    if (backupCurrentPage < 1) backupCurrentPage = 1;

    const startIdx = (backupCurrentPage - 1) * BACKUP_PAGE_SIZE;
    const endIdx = Math.min(startIdx + BACKUP_PAGE_SIZE, total);
    const pageItems = backupFilesData.slice(startIdx, endIdx);

    tbody.innerHTML = pageItems.map((item, localIdx) => {
        const globalIdx = startIdx + localIdx;
        let kindBadge;
        if (item.kind === 'auto') {
            kindBadge = '<span class="backup-kind-badge auto">自动备份</span>';
        } else if (item.kind === 'pre_restore') {
            kindBadge = '<span class="backup-kind-badge manual">恢复前快照</span>';
        } else {
            kindBadge = '<span class="backup-kind-badge manual">手动备份</span>';
        }

        const contentSummary = (item.routes_count !== null && item.subscriptions_count !== null)
            ? `${item.routes_count} 条线路 / ${item.subscriptions_count} 条订阅`
            : '-';

        return `
            <tr>
                <td><span class="backup-filename">${esc(item.filename)}</span></td>
                <td>${kindBadge}</td>
                <td>${esc(item.created_at || '-')}</td>
                <td>${esc(contentSummary)}</td>
                <td>${formatBytes(item.size_bytes)}</td>
                <td class="td-actions">
                    <button type="button" class="btn btn-success btn-sm btn-text-action" onclick="restoreServerBackupFile(${globalIdx})" title="使用该备份一键恢复">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
                        一键恢复
                    </button>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="downloadServerBackupFile(${globalIdx})" title="下载此备份到本地">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    </button>
                    <button type="button" class="btn btn-danger btn-sm" onclick="deleteServerBackupFile(${globalIdx})" title="删除此备份文件">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                    </button>
                </td>
            </tr>`;
    }).join('');

    renderBackupPagination(total, totalPages, startIdx + 1, endIdx);
}

function renderBackupPagination(total, totalPages, fromNum, toNum) {
    const paginationEl = document.getElementById('backupPagination');
    const infoEl = document.getElementById('backupPaginationInfo');
    const controlsEl = document.getElementById('backupPaginationControls');
    if (!paginationEl || !infoEl || !controlsEl) return;

    paginationEl.style.display = 'flex';
    infoEl.textContent = `显示第 ${fromNum} - ${toNum} 条，共 ${total} 条（每页 ${BACKUP_PAGE_SIZE} 条）`;

    const pages = [];
    if (totalPages <= 7) {
        for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
        pages.push(1);
        if (backupCurrentPage > 3) pages.push('...');
        const start = Math.max(2, backupCurrentPage - 1);
        const end = Math.min(totalPages - 1, backupCurrentPage + 1);
        for (let i = start; i <= end; i++) pages.push(i);
        if (backupCurrentPage < totalPages - 2) pages.push('...');
        pages.push(totalPages);
    }

    const pageBtnsHtml = pages.map(p => {
        if (p === '...') return '<span class="page-ellipsis">…</span>';
        return `<button type="button" class="page-btn ${p === backupCurrentPage ? 'active' : ''}" onclick="goToBackupPage(${p})">${p}</button>`;
    }).join('');

    controlsEl.innerHTML = `
        <button type="button" class="page-btn" onclick="goToBackupPage(${backupCurrentPage - 1})" ${backupCurrentPage <= 1 ? 'disabled' : ''}>上一页</button>
        ${pageBtnsHtml}
        <button type="button" class="page-btn" onclick="goToBackupPage(${backupCurrentPage + 1})" ${backupCurrentPage >= totalPages ? 'disabled' : ''}>下一页</button>
    `;
}

function goToBackupPage(page) {
    const totalPages = Math.max(1, Math.ceil(backupFilesData.length / BACKUP_PAGE_SIZE));
    const next = Math.min(Math.max(1, Number(page) || 1), totalPages);
    if (next === backupCurrentPage) return;
    backupCurrentPage = next;
    renderBackupFilesTable();
}

// 立即创建服务器备份（带弹框确认）
document.getElementById('btnCreateServerBackup').addEventListener('click', () => {
    showConfirm(
        '确认立即备份',
        '确定要立即生成一份当前数据库快照并保存到下方备份列表吗？',
        async () => {
            const btn = document.getElementById('btnCreateServerBackup');
            btn.disabled = true;
            try {
                const res = await apiRequest('/api/backup/files/create', { method: 'POST' });
                if (!res) return;
                const data = await res.json();
                if (res.ok) {
                    backupCurrentPage = 1;
                    showToast(data.message || '备份已创建');
                    await loadBackupInfo();
                } else {
                    showToast(data.detail || '创建备份失败', 'error');
                }
            } catch (e) {
                showToast('创建备份失败', 'error');
            } finally {
                btn.disabled = false;
            }
        },
        'btn-primary'
    );
});

// 保存每日定时自动备份设置（带弹框确认）
document.getElementById('btnSaveSchedule').addEventListener('click', () => {
    const enabled = document.getElementById('autoBackupEnabled').checked;
    const dailyTime = (document.getElementById('autoBackupTime').value || '').trim();
    const keepSelect = document.getElementById('autoBackupKeepCount');
    const keepCount = parseInt(keepSelect.value, 10) || 0;
    const keepLabel = keepSelect.options[keepSelect.selectedIndex]?.textContent || '';

    if (!dailyTime) {
        showToast('请先选择每日备份时间', 'error');
        return;
    }

    const msg = enabled
        ? `确定要开启每日自动备份（每天北京时间 ${dailyTime} 执行，${keepLabel}）吗？`
        : '确定要关闭每日自动备份吗？';

    showConfirm(
        '确认保存定时设置',
        msg,
        async () => {
            try {
                const res = await apiRequest('/api/backup/schedule', {
                    method: 'PUT',
                    body: JSON.stringify({
                        enabled,
                        daily_time: dailyTime,
                        keep_count: keepCount
                    })
                });
                if (!res) return;
                const data = await res.json();
                if (res.ok) {
                    showToast(data.message || '定时备份设置已保存');
                    await loadBackupInfo();
                } else {
                    showToast(data.detail || '保存设置失败', 'error');
                }
            } catch (e) {
                showToast('保存设置失败', 'error');
            }
        },
        'btn-primary'
    );
});

// 刷新备份列表按钮
document.getElementById('btnRefreshBackupList').addEventListener('click', async () => {
    const ok = await loadBackupInfo();
    if (ok) showToast('备份列表已刷新');
});

// 恢复完成后彻底清理旧页面内存状态并整页重载，杜绝旧缓存同 ID 误操作新库
function finalizeRestoreReload(data) {
    if (data && data.access_token) {
        localStorage.setItem('token', data.access_token);
    }
    if (typeof selectedRouteIds !== 'undefined') selectedRouteIds.clear();
    if (typeof selectedActiveSubIds !== 'undefined') selectedActiveSubIds.clear();
    if (typeof selectedCancelledSubIds !== 'undefined') selectedCancelledSubIds.clear();
    if (typeof sidebarSelectedRouteIds !== 'undefined') sidebarSelectedRouteIds.clear();
    showToast((data && data.message ? data.message : '数据恢复成功') + '，正在刷新页面...');
    setTimeout(() => {
        window.location.reload();
    }, 500);
}

// 从备份列表一键恢复（带弹框确认）
function restoreServerBackupFile(idx) {
    const item = backupFilesData[idx];
    if (!item) return;

    const keepAdmin = document.getElementById('listKeepAdminCheckbox').checked;
    const extraTip = keepAdmin
        ? '当前登录管理员账号与密码将保持不变。'
        : '注意：当前管理员账号与密码也将被该备份文件中的管理员覆盖。';

    showConfirm(
        '确认一键恢复数据',
        `确定要用备份「${item.filename}」（${item.created_at}）覆盖恢复当前数据吗？${extraTip}`,
        async () => {
            window.__isRestoringBackup = true;
            try {
                const res = await apiRequest(`/api/backup/files/${encodeURIComponent(item.filename)}/restore`, {
                    method: 'POST',
                    body: JSON.stringify({ keep_admin: keepAdmin })
                });
                if (!res) {
                    window.__isRestoringBackup = false;
                    return;
                }
                const data = await res.json();
                if (!res.ok) {
                    window.__isRestoringBackup = false;
                    showToast(data.detail || '一键恢复失败', 'error');
                    return;
                }

                finalizeRestoreReload(data);
            } catch (e) {
                window.__isRestoringBackup = false;
                showToast('恢复数据失败，请稍后重试', 'error');
            }
        }
    );
}

// 从备份列表下载指定文件（带弹框确认）
function downloadServerBackupFile(idx) {
    const item = backupFilesData[idx];
    if (!item) return;

    showConfirm(
        '确认下载备份文件',
        `确定要将备份文件「${item.filename}」下载到本地电脑吗？`,
        async () => {
            await triggerAuthenticatedDownload(
                `/api/backup/files/${encodeURIComponent(item.filename)}/download`,
                item.filename
            );
        },
        'btn-primary'
    );
}

// 从备份列表删除指定文件（带弹框确认）
function deleteServerBackupFile(idx) {
    const item = backupFilesData[idx];
    if (!item) return;

    showConfirm(
        '确认删除备份文件',
        `确定要永久删除备份文件「${item.filename}」吗？此操作不可恢复。`,
        async () => {
            try {
                const res = await apiRequest(`/api/backup/files/${encodeURIComponent(item.filename)}`, {
                    method: 'DELETE'
                });
                if (!res) return;
                const data = await res.json();
                if (res.ok) {
                    showToast(data.message || '备份文件已删除');
                    await loadBackupFiles();
                } else {
                    showToast(data.detail || '删除失败', 'error');
                }
            } catch (e) {
                showToast('删除备份文件失败', 'error');
            }
        }
    );
}

async function triggerAuthenticatedDownload(url, fallbackFilename) {
    try {
        const token = getToken();
        if (!token) {
            window.location.href = '/';
            return;
        }

        const res = await fetch(url, {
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
        let filename = fallbackFilename;
        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="?([^"]+)"?/i);
        if (match && match[1]) {
            filename = match[1];
        }

        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(blobUrl);

        showToast('备份文件已开始下载');
    } catch (e) {
        showToast('下载备份失败', 'error');
    }
}

// 导出直接下载当前数据库备份到本地（带弹框确认）
document.getElementById('btnDownloadBackup').addEventListener('click', () => {
    showConfirm(
        '确认导出下载备份',
        '确定要生成当前数据库快照并下载到本地电脑吗？',
        async () => {
            const btn = document.getElementById('btnDownloadBackup');
            btn.disabled = true;
            try {
                const fallbackName = `pinche_backup_${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}.db`;
                await triggerAuthenticatedDownload('/api/backup/download', fallbackName);
            } finally {
                btn.disabled = false;
            }
        },
        'btn-primary'
    );
});

// 选择 / 拖拽本地备份文件上传恢复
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

// 上传并恢复备份（带弹框确认）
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
            window.__isRestoringBackup = true;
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
                    window.__isRestoringBackup = false;
                    showToast(data.detail || '恢复备份失败', 'error');
                    restoreBtn.disabled = false;
                    return;
                }

                fileInput.value = '';
                setSelectedBackupFile(null);
                finalizeRestoreReload(data);
            } catch (e) {
                window.__isRestoringBackup = false;
                showToast('上传恢复失败，请检查文件或网络', 'error');
                restoreBtn.disabled = false;
            }
        }
    );
});
