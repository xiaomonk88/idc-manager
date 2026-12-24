// ========== 车友个人订阅只读查询页 ==========

let myProfile = null;
let mySubsData = [];

const CYCLE_LABEL = {
    'monthly': '月付',
    'quarterly': '季付',
    'semi_yearly': '半年付',
    'yearly': '年付'
};

const activeSort = { key: null, dir: 'asc' };
const cancelledSort = { key: null, dir: 'asc' };

function getToken() {
    return localStorage.getItem('token');
}

function logoutToLogin() {
    localStorage.removeItem('token');
    localStorage.removeItem('role');
    window.location.href = '/';
}

async function portalApi(url, options = {}) {
    const token = getToken();
    if (!token) {
        logoutToLogin();
        return null;
    }

    const res = await fetch(url, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
            ...(options.headers || {})
        }
    });

    if (res.status === 401 || res.status === 403) {
        // 若管理员误访问 /my，跳回 /dashboard；否则退出重新登录
        if (localStorage.getItem('role') === 'admin') {
            window.location.href = '/dashboard';
            return null;
        }
        logoutToLogin();
        return null;
    }

    return res;
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = type === 'success'
        ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>'
        : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>';
    toast.innerHTML = `${icon}<span>${esc(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.animation = 'toastOut 0.3s ease forwards';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

function esc(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

let confirmCallback = null;
function showConfirm(title, message, cb) {
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmMessage').textContent = message;
    document.getElementById('confirmOverlay').classList.add('show');
    confirmCallback = cb;
}

function closeConfirm() {
    document.getElementById('confirmOverlay').classList.remove('show');
    confirmCallback = null;
}

function parseCnDateTime(str) {
    if (!str) return new Date(NaN);
    const s = String(str).trim().replace(' ', 'T');
    if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) return new Date(s);
    const full = s.length === 16 ? `${s}:00` : s;
    return new Date(`${full}+08:00`);
}

function calcRemainingTime(expireTime, now, joinTime) {
    const diff = expireTime - now;
    if (diff <= 0) {
        return { text: '已过期', cssClass: 'time-expired' };
    }
    if (joinTime && !isNaN(joinTime.getTime()) && now < joinTime) {
        return { text: '未开始', cssClass: 'time-safe' };
    }
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    let cssClass = 'time-safe';
    if (days < 1) cssClass = 'time-danger';
    else if (days < 7) cssClass = 'time-warning';
    return { text: `${days}天${hours}小时`, cssClass };
}

function calcRemainingValue(price, expireTime, now, joinTime) {
    const p = Number(price) || 0;
    const diff = expireTime - now;
    if (diff <= 0 || p <= 0) return 0;
    const totalMs = expireTime - joinTime;
    if (totalMs <= 0) return 0;
    if (now <= joinTime) return Math.round(p);
    const ratio = Math.min(1, diff / totalMs);
    return Math.round(p * ratio);
}

const SORT_VALUES = {
    id: s => Number(s.id) || 0,
    route: s => s.route_name || '',
    price: s => Number(s.price) || 0,
    remain_time: s => {
        const t = parseCnDateTime(s.expire_time).getTime();
        return isNaN(t) ? 0 : t;
    },
    remain_value: s => calcRemainingValue(s.price, parseCnDateTime(s.expire_time), new Date(), parseCnDateTime(s.join_time))
};

function getCancelSortKey(sub) {
    const raw = sub.cancelled_at || sub.expire_time;
    const t = new Date(raw).getTime();
    return isNaN(t) ? 0 : t;
}

function sortItems(items, sortState, defaultCompare) {
    const list = items.slice();
    const getVal = sortState.key ? SORT_VALUES[sortState.key] : null;
    if (!getVal) return defaultCompare ? list.sort(defaultCompare) : list;

    const factor = sortState.dir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
        const va = getVal(a);
        const vb = getVal(b);
        if (typeof va === 'string' || typeof vb === 'string') {
            return String(va).localeCompare(String(vb), 'zh-CN') * factor;
        }
        return (va - vb) * factor;
    });
}

function bindSort(tableId, sortState) {
    const table = document.getElementById(tableId);
    if (!table) return;
    table.querySelectorAll('thead th.sortable').forEach(th => {
        th.addEventListener('click', () => {
            const key = th.dataset.sort;
            if (sortState.key !== key) {
                sortState.key = key;
                sortState.dir = 'asc';
            } else if (sortState.dir === 'asc') {
                sortState.dir = 'desc';
            } else {
                sortState.key = null;
                sortState.dir = 'asc';
            }
            renderPortalTables();
        });
    });
}

function updateSortArrows(tableId, sortState) {
    const table = document.getElementById(tableId);
    if (!table) return;
    table.querySelectorAll('thead th.sortable').forEach(th => {
        th.classList.remove('sort-asc', 'sort-desc');
        if (sortState.key && th.dataset.sort === sortState.key) {
            th.classList.add(sortState.dir === 'asc' ? 'sort-asc' : 'sort-desc');
        }
    });
}

async function loadPortalData() {
    try {
        const [profRes, subsRes] = await Promise.all([
            portalApi('/api/my/profile'),
            portalApi('/api/my/subscriptions')
        ]);
        if (!profRes || !subsRes) return false;
        if (!profRes.ok || !subsRes.ok) {
            showToast('刷新失败，当前显示的数据可能已过时', 'error');
            return false;
        }

        myProfile = await profRes.json();
        document.getElementById('portalTgBadge').textContent = myProfile.tg_username;
        mySubsData = await subsRes.json();
        renderPortalTables();
        return true;
    } catch (e) {
        showToast('加载订阅记录失败，数据可能已过时', 'error');
        return false;
    }
}

function renderPortalTables() {
    const now = new Date();
    const showCancelled = Boolean(myProfile && myProfile.show_cancelled);

    const activeSubs = [];
    const cancelledSubs = [];

    mySubsData.forEach(sub => {
        const exp = parseCnDateTime(sub.expire_time);
        const isExpired = isNaN(exp.getTime()) || exp <= now;
        if (sub.status === '正常' && !isExpired) {
            activeSubs.push(sub);
        } else if (showCancelled) {
            cancelledSubs.push({
                ...sub,
                status: '已取消'
            });
        }
    });

    const sortedActive = sortItems(activeSubs, activeSort, null);
    updateSortArrows('myActiveTable', activeSort);
    document.getElementById('myActiveCount').textContent = sortedActive.length;
    renderRows('myActiveTableBody', sortedActive, true);

    const cancelledCard = document.getElementById('myCancelledCard');
    if (showCancelled) {
        cancelledCard.style.display = 'block';
        const sortedCancelled = sortItems(cancelledSubs, cancelledSort, (a, b) => getCancelSortKey(b) - getCancelSortKey(a));
        updateSortArrows('myCancelledTable', cancelledSort);
        document.getElementById('myCancelledCount').textContent = sortedCancelled.length;
        renderRows('myCancelledTableBody', sortedCancelled, false);
    } else {
        cancelledCard.style.display = 'none';
    }
}

// 渲染 15 列记录（不带底部金额统计行、不展示备注与操作）
function renderRows(tbodyId, list, isActive) {
    const tbody = document.getElementById(tbodyId);
    if (!tbody) return;

    if (list.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="15">
                    <div class="empty-state">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                            <circle cx="9" cy="7" r="4"/>
                        </svg>
                        <p>${isActive ? '暂无正常订阅记录' : '暂无已取消记录'}</p>
                    </div>
                </td>
            </tr>`;
        return;
    }

    const now = new Date();
    tbody.innerHTML = list.map(sub => {
        const joinTimeStr = (sub.join_time || '').replace('T', ' ').slice(0, 16);
        const expireTimeStr = (sub.expire_time || '').replace('T', ' ').slice(0, 16);
        const expireTime = parseCnDateTime(sub.expire_time);
        const joinTime = parseCnDateTime(sub.join_time);
        const { text: remainText, cssClass: remainClass } = calcRemainingTime(expireTime, now, joinTime);
        const remainValue = calcRemainingValue(sub.price, expireTime, now, joinTime);

        let statusBadge;
        if (sub.no_renew) {
            statusBadge = '<span class="status-badge no-renew"><span class="dot"></span>不续</span>';
        } else if (sub.status === '正常') {
            statusBadge = '<span class="status-badge active"><span class="dot"></span>正常</span>';
        } else {
            statusBadge = '<span class="status-badge cancelled"><span class="dot"></span>已取消</span>';
        }

        return `
            <tr>
                <td><span class="id-badge">${sub.id}</span></td>
                <td><strong>${esc(sub.route_name)}</strong></td>
                <td>${esc(sub.tg_username || '-')}</td>
                <td>${esc(sub.ns_username || '-')}</td>
                <td>${esc(sub.ns_level || '-')}</td>
                <td class="td-config">${sub.config ? `<div class="config-cell" title="${esc(sub.config)}（点击展开/收起）" onclick="this.classList.toggle('expanded')">${esc(sub.config)}</div>` : '-'}</td>
                <td>${esc(sub.ip_address || '-')}</td>
                <td>¥${sub.price}</td>
                <td>${joinTimeStr}</td>
                <td>${CYCLE_LABEL[sub.billing_cycle] || sub.billing_cycle}</td>
                <td>${expireTimeStr}</td>
                <td><span class="${remainClass}">${remainText}</span></td>
                <td>¥${remainValue}</td>
                <td>${esc(sub.payment_method || '-')}</td>
                <td>${statusBadge}</td>
            </tr>`;
    }).join('');
}

document.addEventListener('DOMContentLoaded', () => {
    if (!getToken()) {
        logoutToLogin();
        return;
    }

    fetch('/api/version')
        .then(r => r.ok ? r.json() : null)
        .then(d => {
            const el = document.getElementById('appVersionBadge');
            if (el && d && d.version) el.textContent = `v${d.version}`;
        })
        .catch(() => {});

    bindSort('myActiveTable', activeSort);
    bindSort('myCancelledTable', cancelledSort);

    document.getElementById('btnRefreshMySubs').addEventListener('click', async () => {
        const ok = await loadPortalData();
        if (ok) showToast('已刷新最新记录');
    });

    const pwdModal = document.getElementById('myPwdModal');
    const closePwdModal = () => {
        pwdModal.classList.remove('show');
        document.getElementById('myPwdForm').reset();
    };

    document.getElementById('btnOpenPwdModal').addEventListener('click', () => {
        document.getElementById('myPwdForm').reset();
        pwdModal.classList.add('show');
    });
    document.getElementById('btnClosePwdModal').addEventListener('click', closePwdModal);
    document.getElementById('btnCancelPwdModal').addEventListener('click', closePwdModal);

    document.getElementById('myPwdForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const oldPassword = document.getElementById('myOldPassword').value;
        const newPassword = document.getElementById('myNewPassword').value.trim();
        const confirmPassword = document.getElementById('myConfirmPassword').value.trim();

        if (newPassword !== confirmPassword) {
            showToast('两次输入的新密码不一致', 'error');
            return;
        }
        if (newPassword.length < 6) {
            showToast('新密码至少 6 个字符', 'error');
            return;
        }

        try {
            const res = await portalApi('/api/my/change-password', {
                method: 'POST',
                body: JSON.stringify({ old_password: oldPassword, new_password: newPassword })
            });
            if (!res) return;
            const data = await res.json();
            if (res.ok) {
                showToast('密码修改成功');
                closePwdModal();
            } else {
                showToast(data.detail || '密码修改失败', 'error');
            }
        } catch (err) {
            showToast('密码修改失败', 'error');
        }
    });

    document.getElementById('btnCancelConfirm').addEventListener('click', closeConfirm);
    document.getElementById('confirmOkBtn').addEventListener('click', () => {
        const cb = confirmCallback;
        closeConfirm();
        if (cb) cb();
    });

    document.getElementById('btnPortalLogout').addEventListener('click', () => {
        showConfirm('退出登录', '确定要退出当前账号吗？', logoutToLogin);
    });

    loadPortalData();

    setInterval(() => {
        if (mySubsData.length > 0) renderPortalTables();
    }, 60000);
});
