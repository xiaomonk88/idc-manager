// ========== 全局工具函数 ==========

// 获取 Token
function getToken() {
    return localStorage.getItem('token');
}

// 带认证的 API 请求
async function apiRequest(url, options = {}) {
    const token = getToken();
    if (!token) {
        window.location.href = '/';
        return;
    }
    if (localStorage.getItem('role') === 'user') {
        window.location.href = '/my';
        return;
    }

    const config = {
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
            ...options.headers
        },
        ...options
    };

    const res = await fetch(url, config);

    if (res.status === 401) {
        if (localStorage.getItem('role') === 'user') {
            window.location.href = '/my';
            return;
        }
        localStorage.removeItem('token');
        localStorage.removeItem('role');
        window.location.href = '/';
        return;
    }

    return res;
}

// Toast 提示
function showToast(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icon = type === 'success'
        ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>'
        : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>';

    toast.innerHTML = `${icon}<span>${message}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
        toast.style.animation = 'toastOut 0.3s ease forwards';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

// 确认对话框
let confirmCallback = null;

function showConfirm(title, message, callback, okBtnClass = 'btn-danger') {
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmMessage').textContent = message;
    const okBtn = document.getElementById('confirmOkBtn');
    okBtn.className = `btn ${okBtnClass}`;
    document.getElementById('confirmOverlay').classList.add('show');
    confirmCallback = callback;
}

function closeConfirm() {
    document.getElementById('confirmOverlay').classList.remove('show');
    confirmCallback = null;
}

document.getElementById('confirmOkBtn').addEventListener('click', () => {
    const cb = confirmCallback;
    closeConfirm();
    if (cb) cb();
});

// 侧边栏选中的线路 ID 集合（支持点击单选与复选框多选）
const sidebarSelectedRouteIds = new Set();
let currentSelectedRouteId = null;

function syncCurrentSelectedRouteId() {
    currentSelectedRouteId = sidebarSelectedRouteIds.size === 1
        ? Array.from(sidebarSelectedRouteIds)[0]
        : null;
}

// ========== 页面初始化 ==========
document.addEventListener('DOMContentLoaded', () => {
    const token = getToken();
    if (!token) {
        window.location.href = '/';
        return;
    }
    if (localStorage.getItem('role') === 'user') {
        window.location.href = '/my';
        return;
    }

    // 加载用户信息与版本号
    loadUserInfo();
    loadAppVersion();

    // 导航切换
    initNavigation();

    // 桌面端侧边栏收缩/展开与移动端菜单
    initSidebarCollapse();
    initMobileMenu();

    // 退出登录
    document.getElementById('btnLogout').addEventListener('click', () => {
        showConfirm('退出登录', '确定要退出登录吗？', () => {
            localStorage.removeItem('token');
            localStorage.removeItem('role');
            window.location.href = '/';
        });
    });

    // 账号设置
    initSettings();

    // 加载线路、车友账号与订阅数据
    loadRoutes();
    if (typeof loadCustomerUsers === 'function') {
        loadCustomerUsers();
    }
    if (typeof loadSubscriptions === 'function') {
        loadSubscriptions();
    }
});

// 加载应用版本号
async function loadAppVersion() {
    try {
        const res = await fetch('/api/version');
        if (res && res.ok) {
            const data = await res.json();
            const badge = document.getElementById('appVersionBadge');
            if (badge && data.version) {
                badge.textContent = `v${data.version}`;
            }
        }
    } catch (e) {
        // 保持静态回退显示
    }
}

// 加载用户信息
async function loadUserInfo() {
    try {
        const res = await apiRequest('/api/auth/me');
        if (res && res.ok) {
            const data = await res.json();
            document.getElementById('userName').textContent = data.username;
            document.getElementById('userAvatar').textContent = data.username.charAt(0).toUpperCase();
        }
    } catch (e) {
        console.error('加载用户信息失败', e);
    }
}

// ========== 导航切换 ==========
function initNavigation() {
    const navItems = document.querySelectorAll('.nav-item[data-page]');
    const pages = document.querySelectorAll('.page-section');
    const titleMap = {
        'routes': '线路管理',
        'subscriptions': '数据管理',
        'users': '用户账号',
        'backup': '数据备份',
        'settings': '账户设置'
    };

    navItems.forEach(item => {
        item.addEventListener('click', () => {
            const page = item.dataset.page;

            // 切回主导航时清空侧边栏线路选中状态
            sidebarSelectedRouteIds.clear();
            syncCurrentSelectedRouteId();
            if (typeof renderSidebarRoutes === 'function') {
                renderSidebarRoutes();
            }

            // 更新导航高亮
            navItems.forEach(n => n.classList.remove('active'));
            item.classList.add('active');

            // 切换页面
            pages.forEach(p => p.classList.remove('active'));
            document.getElementById('page' + capitalize(page)).classList.add('active');

            // 更新标题
            document.getElementById('pageTitle').textContent = titleMap[page] || '';

            // 移动端关闭侧边栏
            closeMobileMenu();

            // 加载对应数据
            if (page === 'routes') loadRoutes();
            if (page === 'subscriptions') {
                const filterRouteEl = document.getElementById('filterRoute');
                if (filterRouteEl) filterRouteEl.value = '';
                if (typeof renderRouteContextCard === 'function') renderRouteContextCard();
                loadSubscriptions();
            }
            if (page === 'users' && typeof loadCustomerUsers === 'function') loadCustomerUsers();
            if (page === 'backup' && typeof loadBackupInfo === 'function') loadBackupInfo();
        });
    });
}

function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

// ========== 桌面端侧边栏收缩 ==========
function initSidebarCollapse() {
    const layout = document.getElementById('appLayout');
    const toggleBtn = document.getElementById('sidebarToggle');
    if (!layout || !toggleBtn) return;

    const applyState = (collapsed) => {
        layout.classList.toggle('sidebar-collapsed', collapsed);
        toggleBtn.title = collapsed ? '展开侧边栏' : '收起侧边栏';
    };

    applyState(localStorage.getItem('sidebar_collapsed') === '1');

    toggleBtn.addEventListener('click', () => {
        const nextCollapsed = !layout.classList.contains('sidebar-collapsed');
        applyState(nextCollapsed);
        localStorage.setItem('sidebar_collapsed', nextCollapsed ? '1' : '0');
    });
}

// ========== 移动端菜单 ==========
function initMobileMenu() {
    const toggle = document.getElementById('mobileToggle');
    const sidebar = document.getElementById('sidebar');
    const backdrop = document.getElementById('sidebarBackdrop');

    toggle.addEventListener('click', () => {
        sidebar.classList.toggle('open');
        backdrop.classList.toggle('show');
    });

    backdrop.addEventListener('click', closeMobileMenu);
}

function closeMobileMenu() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarBackdrop').classList.remove('show');
}

// ========== 账号设置 ==========
function initSettings() {
    // 修改用户名
    document.getElementById('formChangeUsername').addEventListener('submit', async (e) => {
        e.preventDefault();
        const newUsername = document.getElementById('newUsername').value.trim();
        const password = document.getElementById('usernamePassword').value;

        if (!newUsername || !password) return;

        try {
            const res = await apiRequest('/api/auth/change-username', {
                method: 'POST',
                body: JSON.stringify({ new_username: newUsername, password })
            });
            const data = await res.json();
            if (res.ok) {
                // 更新 token
                if (data.access_token) {
                    localStorage.setItem('token', data.access_token);
                }
                showToast('用户名修改成功');
                loadUserInfo();
                document.getElementById('formChangeUsername').reset();
            } else {
                showToast(data.detail || '修改失败', 'error');
            }
        } catch (e) {
            showToast('操作失败', 'error');
        }
    });

    // 修改密码
    document.getElementById('formChangePassword').addEventListener('submit', async (e) => {
        e.preventDefault();
        const oldPassword = document.getElementById('oldPassword').value;
        const newPassword = document.getElementById('newPassword').value;
        const confirmPassword = document.getElementById('confirmPassword').value;

        if (newPassword !== confirmPassword) {
            showToast('两次输入的密码不一致', 'error');
            return;
        }

        if (newPassword.length < 6) {
            showToast('新密码至少 6 个字符', 'error');
            return;
        }

        try {
            const res = await apiRequest('/api/auth/change-password', {
                method: 'POST',
                body: JSON.stringify({ old_password: oldPassword, new_password: newPassword })
            });
            const data = await res.json();
            if (res.ok) {
                showToast('密码修改成功');
                document.getElementById('formChangePassword').reset();
            } else {
                showToast(data.detail || '修改失败', 'error');
            }
        } catch (e) {
            showToast('操作失败', 'error');
        }
    });
}
