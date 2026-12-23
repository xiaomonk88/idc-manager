// ========== 车友账号与权限管理（管理员侧） ==========

let customerUsersData = [];
const customerUsersMap = new Map(); // tg_key -> user 对象

const FRONT_PWD_CHARS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function normalizeTgKey(raw) {
    return String(raw || '').trim().replace(/^@+/, '').trim().toLowerCase();
}

function generateClientRandomPwd(len = 8) {
    let out = '';
    for (let i = 0; i < len; i++) {
        out += FRONT_PWD_CHARS.charAt(Math.floor(Math.random() * FRONT_PWD_CHARS.length));
    }
    return out;
}

function getPortalLoginUrl() {
    return `${window.location.origin}/`;
}

function buildCredentialShareText(tgUsername, password) {
    return [
        `查询网址：${getPortalLoginUrl()}`,
        `登录账号：${tgUsername}`,
        `登录密码：${password}`
    ].join('\n');
}

async function copyTextToClipboard(text, okMsg = '已复制到剪贴板') {
    try {
        await navigator.clipboard.writeText(text);
        showToast(okMsg);
    } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        showToast(ok ? okMsg : '复制失败', ok ? 'success' : 'error');
    }
}

async function loadCustomerUsers() {
    try {
        const res = await apiRequest('/api/users/');
        if (!res || !res.ok) return;
        customerUsersData = await res.json();
        customerUsersMap.clear();
        customerUsersData.forEach(u => {
            customerUsersMap.set(u.tg_key, u);
        });
        renderCustomerUsersTable();
        if (typeof renderSubscriptionTables === 'function' && typeof subsData !== 'undefined' && subsData.length > 0) {
            renderSubscriptionTables();
        }
    } catch (e) {
        showToast('加载用户账号列表失败', 'error');
    }
}

// 供订阅表格每行渲染「开户 / 账号 / 已停用」按钮调用
function getSubAccountButtonHtml(sub) {
    const tgKey = normalizeTgKey(sub.tg_username);
    if (!tgKey) {
        return `<button type="button" class="btn btn-secondary btn-sm btn-open-acc muted" onclick="handleSubAccountClick(${sub.id})" title="需先填写 TG 用户名才可开户">开户</button>`;
    }

    const existing = customerUsersMap.get(tgKey);
    if (!existing) {
        return `<button type="button" class="btn btn-secondary btn-sm btn-open-acc" onclick="handleSubAccountClick(${sub.id})" title="为 ${esc(sub.tg_username)} 开通登录权限并生成随机密码">开户</button>`;
    }

    if (existing.is_enabled) {
        const visTip = existing.show_cancelled ? '可见正常+已取消记录' : '仅见正常记录';
        return `<button type="button" class="btn btn-secondary btn-sm btn-open-acc opened" onclick="handleSubAccountClick(${sub.id})" title="已开通（${visTip}），点击查看/修改账密与权限">账号</button>`;
    }

    return `<button type="button" class="btn btn-secondary btn-sm btn-open-acc disabled-acc" onclick="handleSubAccountClick(${sub.id})" title="该账号已停用，点击重新启用或管理">已停用</button>`;
}

// 点击订阅记录行上的「开户 / 账号」按钮
function handleSubAccountClick(subId) {
    if (typeof subsData === 'undefined') return;
    const sub = subsData.find(s => s.id === subId);
    if (!sub) return;

    const tgKey = normalizeTgKey(sub.tg_username);
    if (!tgKey) {
        showToast('该记录尚未填写 TG 用户名，请先点编辑补充 TG 用户名后再开户', 'error');
        return;
    }

    const existing = customerUsersMap.get(tgKey);
    if (existing) {
        openUserAccountModal(existing);
        return;
    }

    showConfirm(
        '确认开通用户查询权限',
        `确定为 TG 用户「${sub.tg_username}」开通登录查询账号并自动生成随机密码吗？`,
        async () => {
            try {
                const res = await apiRequest('/api/users/open', {
                    method: 'POST',
                    body: JSON.stringify({
                        tg_username: sub.tg_username,
                        show_cancelled: false
                    })
                });
                if (!res) return;
                const data = await res.json();
                if (!res.ok) {
                    showToast(data.detail || '开户失败', 'error');
                    return;
                }
                showToast(`已为 ${data.tg_username} 开通账号`);
                await loadCustomerUsers();
                openUserAccountModal(data);
            } catch (e) {
                showToast('开户失败', 'error');
            }
        },
        'btn-primary'
    );
}

// 打开账号详情与权限弹窗
function openUserAccountModal(user) {
    document.getElementById('uaUserId').value = user.id;
    document.getElementById('uaLoginUrl').value = getPortalLoginUrl();
    document.getElementById('uaTgUsername').value = user.tg_username;
    document.getElementById('uaPassword').value = user.password_plain || '';
    document.getElementById('uaIsEnabled').checked = Boolean(user.is_enabled);
    document.getElementById('uaShowCancelled').checked = Boolean(user.show_cancelled);
    updateUaSharePreview();
    document.getElementById('userAccountModal').classList.add('show');
}

function openUserAccountModalById(userId) {
    const user = customerUsersData.find(u => u.id === userId);
    if (user) openUserAccountModal(user);
}

function closeUserAccountModal() {
    document.getElementById('userAccountModal').classList.remove('show');
}

function updateUaSharePreview() {
    const tg = document.getElementById('uaTgUsername').value;
    const pwd = document.getElementById('uaPassword').value.trim();
    const preview = document.getElementById('uaSharePreview');
    if (preview) {
        preview.textContent = buildCredentialShareText(tg, pwd || '(请输入密码)');
    }
}

document.getElementById('uaPassword').addEventListener('input', updateUaSharePreview);

document.getElementById('btnRandomizeUaPwd').addEventListener('click', () => {
    document.getElementById('uaPassword').value = generateClientRandomPwd(8);
    updateUaSharePreview();
});

async function saveUaFormSettings(copyAfterSave = false) {
    const userId = document.getElementById('uaUserId').value;
    const tgUsername = document.getElementById('uaTgUsername').value;
    const password = document.getElementById('uaPassword').value.trim();
    const isEnabled = document.getElementById('uaIsEnabled').checked;
    const showCancelled = document.getElementById('uaShowCancelled').checked;

    if (!password || password.length < 4) {
        showToast('密码长度不能少于 4 位', 'error');
        return;
    }

    try {
        const res = await apiRequest(`/api/users/${userId}`, {
            method: 'PUT',
            body: JSON.stringify({
                password,
                is_enabled: isEnabled,
                show_cancelled: showCancelled
            })
        });
        if (!res) return;
        const data = await res.json();
        if (!res.ok) {
            showToast(data.detail || '保存失败', 'error');
            return;
        }

        await loadCustomerUsers();
        if (copyAfterSave) {
            const shareText = buildCredentialShareText(tgUsername, password);
            await copyTextToClipboard(shareText, '已保存并复制网址、账号与密码');
        } else {
            showToast('用户账号设置已保存');
        }
        closeUserAccountModal();
    } catch (e) {
        showToast('保存账号设置失败', 'error');
    }
}

document.getElementById('userAccountForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveUaFormSettings(false);
});

document.getElementById('btnSaveAndCopyUa').addEventListener('click', async () => {
    await saveUaFormSettings(true);
});

// ========== 「用户账号」汇总管理页 ==========

function renderCustomerUsersTable() {
    const tbody = document.getElementById('customerUsersTableBody');
    const countEl = document.getElementById('customerUserCount');
    if (!tbody) return;

    const kwEl = document.getElementById('filterCustomerTg');
    const kw = normalizeTgKey(kwEl ? kwEl.value : '');
    const filtered = kw
        ? customerUsersData.filter(u => u.tg_key.includes(kw) || u.tg_username.toLowerCase().includes(kw))
        : customerUsersData;

    if (countEl) countEl.textContent = filtered.length;

    if (filtered.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="9">
                    <div class="empty-state">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                            <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                            <circle cx="8.5" cy="7" r="4"/>
                            <polyline points="17 11 19 13 23 9"/>
                        </svg>
                        <p>${kw ? '未找到匹配的已开户 TG 用户' : '暂未给任何用户开通查询权限，可在「数据管理」操作列点「开户」或点击右上角「手动开户」'}</p>
                    </div>
                </td>
            </tr>`;
        return;
    }

    tbody.innerHTML = filtered.map(u => {
        const createdStr = (u.created_at || '').replace('T', ' ').slice(0, 16) || '-';
        const lastLoginStr = u.last_login_at
            ? u.last_login_at.replace('T', ' ').slice(0, 16)
            : '从未登录';
        const subStats = `${u.active_sub_count} 正常 / ${u.cancelled_sub_count} 已取消`;

        const showCancelledBtn = u.show_cancelled
            ? `<button type="button" class="toggle-pill-btn on" onclick="quickToggleShowCancelled(${u.id})" title="点击切换为隐藏已取消记录">● 允许查看（2张表）</button>`
            : `<button type="button" class="toggle-pill-btn off" onclick="quickToggleShowCancelled(${u.id})" title="点击开启查看已取消记录">○ 默认隐藏（仅正常）</button>`;

        const enabledBtn = u.is_enabled
            ? `<button type="button" class="toggle-pill-btn on" onclick="quickToggleUserEnabled(${u.id})" title="点击停用该用户登录权限">● 已开通</button>`
            : `<button type="button" class="toggle-pill-btn off" onclick="quickToggleUserEnabled(${u.id})" title="点击恢复该用户登录权限">○ 已停用</button>`;

        return `
            <tr>
                <td><span class="id-badge">${u.id}</span></td>
                <td><strong>${esc(u.tg_username)}</strong></td>
                <td><span class="user-pwd-pill">${esc(u.password_plain)}</span></td>
                <td>${esc(subStats)}</td>
                <td>${showCancelledBtn}</td>
                <td>${enabledBtn}</td>
                <td>${esc(lastLoginStr)}</td>
                <td>${esc(createdStr)}</td>
                <td class="td-actions">
                    <button type="button" class="btn btn-secondary btn-sm btn-text-action" onclick="copyUserCredentialsById(${u.id})" title="复制登录网址、账号和密码">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                        复制账密
                    </button>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="openUserAccountModalById(${u.id})" title="查看/修改密码与权限">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    </button>
                    <button type="button" class="btn btn-danger btn-sm" onclick="deleteCustomerUserById(${u.id})" title="删除该登录账号">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                    </button>
                </td>
            </tr>`;
    }).join('');
}

document.getElementById('filterCustomerTg').addEventListener('input', renderCustomerUsersTable);

function copyUserCredentialsById(userId) {
    const user = customerUsersData.find(u => u.id === userId);
    if (!user) return;
    const text = buildCredentialShareText(user.tg_username, user.password_plain);
    copyTextToClipboard(text, `已复制 ${user.tg_username} 的网址与账密`);
}

function quickToggleShowCancelled(userId) {
    const user = customerUsersData.find(u => u.id === userId);
    if (!user) return;
    const nextVal = !user.show_cancelled;
    const tip = nextVal
        ? `确定允许「${user.tg_username}」登录后查看「已取消记录」（同时展示正常与已取消 2 张表）吗？`
        : `确定关闭「${user.tg_username}」查看已取消记录的权限（恢复为仅展示正常订阅）吗？`;

    showConfirm(
        '确认切换可见权限',
        tip,
        async () => {
            try {
                const res = await apiRequest(`/api/users/${userId}`, {
                    method: 'PUT',
                    body: JSON.stringify({ show_cancelled: nextVal })
                });
                if (res && res.ok) {
                    showToast(nextVal ? '已开启查看已取消记录' : '已隐藏已取消记录');
                    await loadCustomerUsers();
                } else {
                    showToast('操作失败', 'error');
                }
            } catch (e) {
                showToast('操作失败', 'error');
            }
        },
        'btn-primary'
    );
}

function quickToggleUserEnabled(userId) {
    const user = customerUsersData.find(u => u.id === userId);
    if (!user) return;
    const nextVal = !user.is_enabled;
    const tip = nextVal
        ? `确定重新启用「${user.tg_username}」的登录查询权限吗？`
        : `确定停用「${user.tg_username}」的登录查询权限吗？停用后该用户将立即无法访问。`;

    showConfirm(
        nextVal ? '确认启用账号' : '确认停用账号',
        tip,
        async () => {
            try {
                const res = await apiRequest(`/api/users/${userId}`, {
                    method: 'PUT',
                    body: JSON.stringify({ is_enabled: nextVal })
                });
                if (res && res.ok) {
                    showToast(nextVal ? '账号已启用' : '账号已停用');
                    await loadCustomerUsers();
                } else {
                    showToast('操作失败', 'error');
                }
            } catch (e) {
                showToast('操作失败', 'error');
            }
        },
        nextVal ? 'btn-primary' : 'btn-danger'
    );
}

function deleteCustomerUserById(userId) {
    const user = customerUsersData.find(u => u.id === userId);
    if (!user) return;

    showConfirm(
        '删除用户登录账号',
        `确定要删除「${user.tg_username}」的登录权限账号吗？（仅收回登录权限，不会删除该用户的订阅记录）`,
        async () => {
            try {
                const res = await apiRequest(`/api/users/${userId}`, { method: 'DELETE' });
                if (res && res.ok) {
                    showToast(`已删除 ${user.tg_username} 的登录账号`);
                    await loadCustomerUsers();
                } else {
                    showToast('删除失败', 'error');
                }
            } catch (e) {
                showToast('删除失败', 'error');
            }
        }
    );
}

// 手动输入 TG 用户名开户弹窗
document.getElementById('btnOpenManualUserModal').addEventListener('click', () => {
    document.getElementById('manualOpenUserForm').reset();
    document.getElementById('manualOpenUserModal').classList.add('show');
});

function closeManualOpenUserModal() {
    document.getElementById('manualOpenUserModal').classList.remove('show');
}

document.getElementById('manualOpenUserForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const tgRaw = document.getElementById('manualOpenTgInput').value.trim();
    const showCancelled = document.getElementById('manualOpenShowCancelled').checked;
    if (!normalizeTgKey(tgRaw)) {
        showToast('请输入有效的 TG 用户名', 'error');
        return;
    }

    try {
        const res = await apiRequest('/api/users/open', {
            method: 'POST',
            body: JSON.stringify({
                tg_username: tgRaw,
                show_cancelled: showCancelled
            })
        });
        if (!res) return;
        const data = await res.json();
        if (!res.ok) {
            showToast(data.detail || '开户失败', 'error');
            return;
        }
        closeManualOpenUserModal();
        showToast(`账号 ${data.tg_username} 已就绪`);
        await loadCustomerUsers();
        openUserAccountModal(data);
    } catch (err) {
        showToast('开户失败', 'error');
    }
});
