// ========== 拼车管理 ==========

let subsData = [];

// 周期月数映射（用于计算到期时间）
const CYCLE_MONTHS = {
    'monthly': 1,
    'quarterly': 3,
    'semi_yearly': 6,
    'yearly': 12
};

const CYCLE_LABEL = {
    'monthly': '月付',
    'quarterly': '季付',
    'semi_yearly': '半年付',
    'yearly': '年付'
};

// 加载订阅列表
async function loadSubscriptions() {
    try {
        const res = await apiRequest('/api/subscriptions/');
        if (res && res.ok) {
            subsData = await res.json();
            updateFilterRouteOptions();
            renderRouteContextCard();
            renderSubscriptionTables();
        }
    } catch (e) {
        showToast('加载订阅数据失败', 'error');
    }
}

// ========== 筛选与单/多线路详情头 ==========

// 渲染当前选中线路（单条或多条）的顶部概览卡片
function renderRouteContextCard() {
    const card = document.getElementById('routeContextCard');
    if (!card) return;

    const carrierEl = document.getElementById('rcCarrier');
    const editBtn = document.getElementById('btnEditCurrentRoute');
    const selectedIds = Array.from(sidebarSelectedRouteIds);

    // 多选模式（勾选了 2 条及以上线路）
    if (selectedIds.length > 1) {
        const selectedRoutes = routesData.filter(r => sidebarSelectedRouteIds.has(r.id));
        card.style.display = 'flex';
        document.getElementById('rcRouteId').textContent = `已选 ${selectedRoutes.length}`;
        document.getElementById('rcServerName').textContent = '多线路组合视图';
        if (carrierEl) carrierEl.style.display = 'none';
        if (editBtn) editBtn.style.display = 'none';

        document.getElementById('rcMetaList').innerHTML = selectedRoutes.map(r => `
            <span class="rc-chip rc-chip-route">
                ${esc(r.server_name)}
                <button type="button" class="rc-chip-remove" onclick="removeSidebarRouteSelection(${r.id})" title="移出当前组合">×</button>
            </span>
        `).join('');

        const subPage = document.getElementById('pageSubscriptions');
        if (subPage && subPage.classList.contains('active')) {
            document.getElementById('pageTitle').textContent = `已选 ${selectedRoutes.length} 条线路 · 线路记录`;
        }
        return;
    }

    // 单选模式
    const filterVal = document.getElementById('filterRoute').value;
    const singleId = selectedIds.length === 1
        ? selectedIds[0]
        : (filterVal && filterVal !== '__multi__' ? Number(filterVal) : null);
    const route = singleId ? routesData.find(r => r.id === singleId) : null;

    if (!route) {
        card.style.display = 'none';
        return;
    }

    card.style.display = 'flex';
    document.getElementById('rcRouteId').textContent = `#${route.id}`;
    document.getElementById('rcServerName').textContent = route.server_name || '-';
    if (carrierEl) {
        carrierEl.style.display = 'inline-flex';
        carrierEl.textContent = route.carrier || '-';
    }
    if (editBtn) editBtn.style.display = 'inline-flex';

    const chips = [];
    if (route.ip_address) chips.push(`<span class="rc-chip">IP <strong>${esc(route.ip_address)}</strong></span>`);
    if (route.protocol_type) chips.push(`<span class="rc-chip">网络 <strong>${esc(route.protocol_type)}</strong></span>`);
    if (route.network_type) chips.push(`<span class="rc-chip">类型 <strong>${esc(route.network_type)}</strong></span>`);
    if (route.speed) chips.push(`<span class="rc-chip">网速 <strong>${esc(route.speed)}</strong></span>`);
    if (route.location) chips.push(`<span class="rc-chip">位置 <strong>${esc(route.location)}</strong></span>`);
    if (route.vendor_url) {
        chips.push(`<span class="rc-chip">商家 <a href="${esc(route.vendor_url)}" target="_blank" rel="noopener" class="link-url" title="${esc(route.vendor_url)}">${esc(truncateUrl(route.vendor_url))}</a></span>`);
    }
    document.getElementById('rcMetaList').innerHTML = chips.join('');

    const subPage = document.getElementById('pageSubscriptions');
    if (subPage && subPage.classList.contains('active')) {
        document.getElementById('pageTitle').textContent = `${route.server_name} · 线路记录`;
    }
}

// 更新筛选栏线路下拉选项
function updateFilterRouteOptions() {
    const select = document.getElementById('filterRoute');
    const currentVal = select.value;
    select.innerHTML = '<option value="">全部线路</option>';

    if (sidebarSelectedRouteIds.size > 1) {
        const multiOpt = document.createElement('option');
        multiOpt.value = '__multi__';
        multiOpt.textContent = `已选 ${sidebarSelectedRouteIds.size} 条线路`;
        select.appendChild(multiOpt);
    }

    const routeMap = new Map();
    routesData.forEach(r => {
        routeMap.set(r.id, `${r.server_name} - ${r.carrier}`);
    });
    subsData.forEach(sub => {
        if (sub.route && !routeMap.has(sub.route_id)) {
            routeMap.set(sub.route_id, `${sub.route.server_name} - ${sub.route.carrier}`);
        }
    });

    routeMap.forEach((label, id) => {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = label;
        select.appendChild(opt);
    });

    if (sidebarSelectedRouteIds.size > 1) {
        select.value = '__multi__';
    } else if (sidebarSelectedRouteIds.size === 1) {
        select.value = String(Array.from(sidebarSelectedRouteIds)[0]);
    } else if (currentVal && currentVal !== '__multi__') {
        select.value = currentVal;
    } else {
        select.value = '';
    }
}

// 获取当前筛选条件
function getFilterValues() {
    const selectVal = document.getElementById('filterRoute').value;
    const tgEl = document.getElementById('filterTg');
    const nsEl = document.getElementById('filterNs');
    return {
        routeId: selectVal,
        cycle: document.getElementById('filterCycle').value,
        tgKeyword: tgEl ? tgEl.value.trim().toLowerCase() : '',
        nsKeyword: nsEl ? nsEl.value.trim().toLowerCase() : ''
    };
}

// 应用筛选（优先按侧边栏单选/多选线路集合过滤，TG/NS 支持非必填安全模糊搜索）
function applyFilter(subs) {
    const { routeId, cycle, tgKeyword, nsKeyword } = getFilterValues();
    const tgClean = tgKeyword.replace(/^@+/, '');

    return subs.filter(sub => {
        if (sidebarSelectedRouteIds.size > 0) {
            if (!sidebarSelectedRouteIds.has(Number(sub.route_id))) return false;
        } else if (routeId && routeId !== '__multi__') {
            if (String(sub.route_id) !== routeId) return false;
        }
        if (cycle && sub.billing_cycle !== cycle) return false;

        if (tgKeyword) {
            const rawTg = String(sub.tg_username || '').trim().toLowerCase();
            if (!rawTg) return false;
            const rawTgClean = rawTg.replace(/^@+/, '');
            const matched = rawTg.includes(tgKeyword) || (tgClean && rawTgClean.includes(tgClean));
            if (!matched) return false;
        }

        if (nsKeyword) {
            const rawNs = String(sub.ns_username || '').trim().toLowerCase();
            if (!rawNs || !rawNs.includes(nsKeyword)) return false;
        }

        return true;
    });
}

function resetToAllSubscriptions() {
    document.getElementById('filterRoute').value = '';
    document.getElementById('filterCycle').value = '';
    const tgEl = document.getElementById('filterTg');
    const nsEl = document.getElementById('filterNs');
    if (tgEl) tgEl.value = '';
    if (nsEl) nsEl.value = '';
    sidebarSelectedRouteIds.clear();
    syncCurrentSelectedRouteId();

    document.querySelectorAll('.nav-item[data-page]').forEach(n => n.classList.remove('active'));
    const navSub = document.getElementById('navSubscriptions');
    if (navSub) navSub.classList.add('active');
    document.getElementById('pageTitle').textContent = '数据管理';

    updateFilterRouteOptions();
    if (typeof renderSidebarRoutes === 'function') renderSidebarRoutes();
    renderRouteContextCard();
    renderSubscriptionTables();
}

// 绑定筛选与线路详情卡片事件
document.getElementById('filterRoute').addEventListener('change', (e) => {
    const val = e.target.value;
    if (val === '__multi__') return;

    sidebarSelectedRouteIds.clear();
    if (val) {
        sidebarSelectedRouteIds.add(Number(val));
    }
    syncCurrentSelectedRouteId();
    updateFilterRouteOptions();

    document.querySelectorAll('.nav-item[data-page]').forEach(n => n.classList.remove('active'));
    if (sidebarSelectedRouteIds.size === 0) {
        const navSub = document.getElementById('navSubscriptions');
        if (navSub) navSub.classList.add('active');
        document.getElementById('pageTitle').textContent = '数据管理';
    }

    if (typeof renderSidebarRoutes === 'function') renderSidebarRoutes();
    renderRouteContextCard();
    renderSubscriptionTables();
});
document.getElementById('filterCycle').addEventListener('change', renderSubscriptionTables);
document.getElementById('filterTg').addEventListener('input', renderSubscriptionTables);
document.getElementById('filterNs').addEventListener('input', renderSubscriptionTables);
document.getElementById('btnResetFilter').addEventListener('click', resetToAllSubscriptions);

const btnShowAllSubs = document.getElementById('btnShowAllSubs');
if (btnShowAllSubs) {
    btnShowAllSubs.addEventListener('click', resetToAllSubscriptions);
}

const btnEditCurrentRoute = document.getElementById('btnEditCurrentRoute');
if (btnEditCurrentRoute) {
    btnEditCurrentRoute.addEventListener('click', () => {
        const rid = currentSelectedRouteId || Number(document.getElementById('filterRoute').value);
        if (rid && typeof editRoute === 'function') {
            editRoute(rid);
        }
    });
}

// ========== 表格排序 ==========

// 排序状态，key 为 null 表示走各表的默认排序
const activeSubSort = { key: null, dir: 'asc' };
const cancelledSubSort = { key: null, dir: 'asc' };

// 多选状态与当前可见行 ID 集合
const selectedActiveSubIds = new Set();
const selectedCancelledSubIds = new Set();
let visibleActiveSubIds = [];
let visibleCancelledSubIds = [];

// 可排序列的取值函数
const SUB_SORT_VALUES = {
    id: sub => Number(sub.id) || 0,
    route: sub => sub.route ? `${sub.route.server_name} ${sub.route.carrier}` : '',
    price: sub => Number(sub.price) || 0,
    // 剩余时间随到期时间单调递增，按到期时间排即可
    remain_time: sub => {
        const t = new Date(sub.expire_time).getTime();
        return isNaN(t) ? 0 : t;
    },
    remain_value: sub => getRemainingValue(sub)
};

// 已取消列表的默认排序：最近被取消的排最上面
function compareByCancelTime(a, b) {
    return getCancelSortKey(b) - getCancelSortKey(a);
}

// 返回排好序的新数组；未指定排序列时走 defaultCompare
function sortSubs(subs, sortState, defaultCompare) {
    const list = subs.slice();
    const getValue = sortState.key ? SUB_SORT_VALUES[sortState.key] : null;

    if (!getValue) {
        return defaultCompare ? list.sort(defaultCompare) : list;
    }

    const factor = sortState.dir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
        const va = getValue(a);
        const vb = getValue(b);
        if (typeof va === 'string' || typeof vb === 'string') {
            return String(va).localeCompare(String(vb), 'zh-CN') * factor;
        }
        return (va - vb) * factor;
    });
}

// 绑定表头点击：升序 → 降序 → 默认
function bindTableSort(tableId, sortState) {
    document.getElementById(tableId).querySelectorAll('thead th.sortable').forEach(th => {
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
            renderSubscriptionTables();
        });
    });
}

// 同步表头箭头状态
function updateSortIndicators(tableId, sortState) {
    document.getElementById(tableId).querySelectorAll('thead th.sortable').forEach(th => {
        th.classList.remove('sort-asc', 'sort-desc');
        if (sortState.key && th.dataset.sort === sortState.key) {
            th.classList.add(sortState.dir === 'asc' ? 'sort-asc' : 'sort-desc');
        }
    });
}

bindTableSort('activeSubTable', activeSubSort);
bindTableSort('cancelledSubTable', cancelledSubSort);

// 统一按北京时间（UTC+8）解析服务端返回的 naive 时间字符串，消除跨时区浏览器偏差
function parseCnDateTime(str) {
    if (!str) return new Date(NaN);
    const s = String(str).trim().replace(' ', 'T');
    if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) return new Date(s);
    const full = s.length === 16 ? `${s}:00` : s;
    return new Date(`${full}+08:00`);
}

// 获取当前北京时间的 datetime-local 字符串（YYYY-MM-DDTHH:mm）
function nowCnInputStr() {
    const cn = new Date(Date.now() + 8 * 60 * 60 * 1000);
    const y = cn.getUTCFullYear();
    const m = String(cn.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cn.getUTCDate()).padStart(2, '0');
    const h = String(cn.getUTCHours()).padStart(2, '0');
    const min = String(cn.getUTCMinutes()).padStart(2, '0');
    return `${y}-${m}-${d}T${h}:${min}`;
}

// 自然月加月并截断到目标月最后一天（如 1月31日 + 1月 → 2月28/29日，2月29日 + 12月 → 次年2月28日）
function addMonthsClampedStr(dateTimeStr, monthsToAdd) {
    const match = String(dateTimeStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (!match) return '';
    const year = parseInt(match[1], 10);
    const monthIdx = parseInt(match[2], 10) - 1;
    const day = parseInt(match[3], 10);
    const hh = match[4];
    const mm = match[5];

    const totalMonths = year * 12 + monthIdx + monthsToAdd;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonthIdx = totalMonths % 12;
    const maxDay = new Date(Date.UTC(targetYear, targetMonthIdx + 1, 0)).getUTCDate();
    const clampedDay = Math.min(day, maxDay);

    return `${targetYear}-${String(targetMonthIdx + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}T${hh}:${mm}`;
}

// 渲染订阅表格（纯只读展示：分成正常和已取消两个表，绝不在前端渲染时自动发起写库取消请求）
function renderSubscriptionTables() {
    if (window.__isRestoringBackup) return;
    const now = new Date();

    const activeSubs = [];
    const cancelledSubs = [];

    subsData.forEach(sub => {
        const expireTime = parseCnDateTime(sub.expire_time);
        const isEffectiveActive = sub.status === '正常' && !isNaN(expireTime.getTime()) && expireTime > now;
        if (isEffectiveActive) {
            activeSubs.push(sub);
        } else {
            cancelledSubs.push(sub.status === '正常' ? { ...sub, status: '已取消' } : sub);
        }
    });

    // 应用筛选
    const filteredActive = applyFilter(activeSubs);
    const filteredCancelled = applyFilter(cancelledSubs);

    // 排序：正常表默认保持后端的 ID 倒序，已取消表默认按取消时刻倒序
    const sortedActive = sortSubs(filteredActive, activeSubSort, null);
    const sortedCancelled = sortSubs(filteredCancelled, cancelledSubSort, compareByCancelTime);

    updateSortIndicators('activeSubTable', activeSubSort);
    updateSortIndicators('cancelledSubTable', cancelledSubSort);

    // 更新当前可见 ID 列表并清理不在可见列表中的勾选状态
    visibleActiveSubIds = sortedActive.map(s => s.id);
    visibleCancelledSubIds = sortedCancelled.map(s => s.id);
    const activeSet = new Set(visibleActiveSubIds);
    const cancelledSet = new Set(visibleCancelledSubIds);
    Array.from(selectedActiveSubIds).forEach(id => {
        if (!activeSet.has(id)) selectedActiveSubIds.delete(id);
    });
    Array.from(selectedCancelledSubIds).forEach(id => {
        if (!cancelledSet.has(id)) selectedCancelledSubIds.delete(id);
    });

    // 更新数量（显示筛选后的数量）
    document.getElementById('activeCount').textContent = sortedActive.length;
    document.getElementById('cancelledCount').textContent = sortedCancelled.length;

    // 渲染正常用户表
    renderSubTable('activeSubTableBody', sortedActive, true);
    // 渲染已取消用户表
    renderSubTable('cancelledSubTableBody', sortedCancelled, false);

    syncSubSelectionUI(true);
    syncSubSelectionUI(false);

    if (typeof renderSidebarRoutes === 'function') {
        renderSidebarRoutes();
    }
}

function syncSubSelectionUI(isActive) {
    const selectedSet = isActive ? selectedActiveSubIds : selectedCancelledSubIds;
    const visibleIds = isActive ? visibleActiveSubIds : visibleCancelledSubIds;
    const checkAll = document.getElementById(isActive ? 'checkAllActiveSubs' : 'checkAllCancelledSubs');
    const batchBtn = document.getElementById(isActive ? 'btnBatchDeleteActiveSubs' : 'btnBatchDeleteCancelledSubs');
    const countEl = document.getElementById(isActive ? 'selectedActiveSubCount' : 'selectedCancelledSubCount');

    const total = visibleIds.length;
    const selectedCount = selectedSet.size;

    if (checkAll) {
        checkAll.disabled = total === 0;
        checkAll.checked = total > 0 && selectedCount === total;
        checkAll.indeterminate = selectedCount > 0 && selectedCount < total;
    }

    if (countEl) countEl.textContent = selectedCount;
    if (batchBtn) batchBtn.style.display = selectedCount > 0 ? 'inline-flex' : 'none';
}

function toggleSubSelect(id, checked, isActive) {
    const selectedSet = isActive ? selectedActiveSubIds : selectedCancelledSubIds;
    const tbodyId = isActive ? 'activeSubTableBody' : 'cancelledSubTableBody';

    if (checked) selectedSet.add(id);
    else selectedSet.delete(id);

    const row = document.querySelector(`#${tbodyId} tr[data-id="${id}"]`);
    if (row) row.classList.toggle('row-selected', checked);
    syncSubSelectionUI(isActive);
}

document.getElementById('checkAllActiveSubs').addEventListener('change', (e) => {
    const checked = e.target.checked;
    visibleActiveSubIds.forEach(id => {
        if (checked) selectedActiveSubIds.add(id);
        else selectedActiveSubIds.delete(id);
    });
    renderSubscriptionTables();
});

document.getElementById('checkAllCancelledSubs').addEventListener('change', (e) => {
    const checked = e.target.checked;
    visibleCancelledSubIds.forEach(id => {
        if (checked) selectedCancelledSubIds.add(id);
        else selectedCancelledSubIds.delete(id);
    });
    renderSubscriptionTables();
});

function batchDeleteSubs(isActive) {
    const selectedSet = isActive ? selectedActiveSubIds : selectedCancelledSubIds;
    const ids = Array.from(selectedSet);
    if (ids.length === 0) return;

    const label = isActive ? '正常订阅记录' : '已取消订阅记录';
    showConfirm(
        '批量删除订阅',
        `确定要永久删除选中的 ${ids.length} 条${label}吗？此操作不可恢复。`,
        async () => {
            try {
                const res = await apiRequest('/api/subscriptions/batch-delete', {
                    method: 'POST',
                    body: JSON.stringify({ ids })
                });
                const data = await res.json();
                if (res && res.ok) {
                    ids.forEach(id => selectedSet.delete(id));
                    showToast(data.message || '批量删除成功');
                    loadSubscriptions();
                } else {
                    showToast(data.detail || '批量删除失败', 'error');
                }
            } catch (e) {
                showToast('批量删除失败', 'error');
            }
        }
    );
}

document.getElementById('btnBatchDeleteActiveSubs').addEventListener('click', () => batchDeleteSubs(true));
document.getElementById('btnBatchDeleteCancelledSubs').addEventListener('click', () => batchDeleteSubs(false));

// 已取消列表的排序键：优先用取消时刻，历史数据缺失时退回更新时间、到期时间
function getCancelSortKey(sub) {
    const raw = sub.cancelled_at || sub.updated_at || sub.expire_time;
    const t = new Date(raw).getTime();
    return isNaN(t) ? 0 : t;
}

// 渲染单个表格
function renderSubTable(tbodyId, subs, isActive) {
    const tbody = document.getElementById(tbodyId);

    if (subs.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="18">
                    <div class="empty-state">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                            <circle cx="9" cy="7" r="4"/>
                        </svg>
                        <p>${isActive ? '暂无正常订阅用户' : '暂无已取消用户'}</p>
                    </div>
                </td>
            </tr>`;
        renderSubSummary(tbody, subs);
        return;
    }

    tbody.innerHTML = subs.map(sub => {
        const route = sub.route;
        const routeLabel = route ? `${route.server_name} - ${route.carrier}` : '未知线路';

        const joinTimeStr = (sub.join_time || '').replace('T', ' ').slice(0, 16);
        const expireTimeStr = (sub.expire_time || '').replace('T', ' ').slice(0, 16);

        // 统一按北京时间对比剩余时间与剩余价值
        const now = new Date();
        const expireTime = parseCnDateTime(sub.expire_time);
        const joinTime = parseCnDateTime(sub.join_time);

        const { text: remainText, cssClass: remainClass } = calcRemainingTime(expireTime, now, joinTime);
        const remainValue = calcRemainingValue(sub.price, sub.billing_cycle, expireTime, now, joinTime);

        const isNoRenew = Boolean(sub.no_renew);

        // 状态标签：勾选「不续」时仅在状态栏显示黄色标记，再点复原
        let statusBadge;
        if (isNoRenew) {
            statusBadge = '<span class="status-badge no-renew"><span class="dot"></span>不续</span>';
        } else if (sub.status === '正常') {
            statusBadge = '<span class="status-badge active"><span class="dot"></span>正常</span>';
        } else {
            statusBadge = '<span class="status-badge cancelled"><span class="dot"></span>已取消</span>';
        }

        const noRenewBtn = `
            <button type="button" class="btn btn-secondary btn-sm btn-no-renew ${isNoRenew ? 'active' : ''}" onclick="toggleNoRenew(${sub.id})" title="${isNoRenew ? '再次点击取消不续标记' : '标记状态为不续（黄色）'}">不续</button>`;
        const accountBtn = typeof getSubAccountButtonHtml === 'function'
            ? getSubAccountButtonHtml(sub)
            : '';

        // 操作按钮
        let actions = '';
        if (isActive) {
            actions = `
                ${accountBtn}
                ${noRenewBtn}
                <button class="btn btn-secondary btn-sm" onclick="copySub(${sub.id})" title="复制">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                </button>
                <button class="btn btn-secondary btn-sm" onclick="editSub(${sub.id})" title="编辑">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </button>
                <button class="btn btn-danger btn-sm" onclick="cancelSub(${sub.id})" title="取消">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
                </button>`;
        } else {
            actions = `
                ${accountBtn}
                ${noRenewBtn}
                <button class="btn btn-secondary btn-sm" onclick="copySub(${sub.id})" title="复制">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                </button>
                <button class="btn btn-secondary btn-sm" onclick="editSub(${sub.id})" title="编辑">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </button>
                <button class="btn btn-success btn-sm" onclick="restoreSub(${sub.id})" title="恢复">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
                </button>
                <button class="btn btn-danger btn-sm" onclick="deleteSub(${sub.id})" title="删除">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>`;
        }

        const selectedSet = isActive ? selectedActiveSubIds : selectedCancelledSubIds;
        const checked = selectedSet.has(sub.id);

        return `
            <tr data-id="${sub.id}" class="${checked ? 'row-selected' : ''}">
                <td class="td-check">
                    <input type="checkbox" class="row-checkbox" ${checked ? 'checked' : ''} onchange="toggleSubSelect(${sub.id}, this.checked, ${isActive})">
                </td>
                <td><span class="id-badge">${sub.id}</span></td>
                <td><strong>${esc(routeLabel)}</strong></td>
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
                <td class="td-remark">${sub.remark ? `<div class="remark-cell">${esc(sub.remark)}</div>` : '-'}</td>
                <td class="td-actions">${actions}</td>
            </tr>`;
    }).join('');
    renderSubSummary(tbody, subs);
}

function formatMoney(value) {
    const num = Number(value) || 0;
    return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, '');
}

function getRemainingValue(sub) {
    return calcRemainingValue(
        sub.price,
        sub.billing_cycle,
        parseCnDateTime(sub.expire_time),
        new Date(),
        parseCnDateTime(sub.join_time)
    );
}

function renderSubSummary(tbody, subs) {
    const table = tbody.closest('table');
    let tfoot = table.querySelector('tfoot');
    if (!tfoot) {
        tfoot = document.createElement('tfoot');
        table.appendChild(tfoot);
    }

    const totalPrice = subs.reduce((sum, sub) => sum + (Number(sub.price) || 0), 0);
    const totalRemainValue = subs.reduce((sum, sub) => sum + getRemainingValue(sub), 0);

    tfoot.innerHTML = `
        <tr class="summary-row">
            <td colspan="2"><strong>合计</strong></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td><strong>¥${formatMoney(totalPrice)}</strong></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td><strong>¥${formatMoney(totalRemainValue)}</strong></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
        </tr>`;
}

function getSubscriptionCopyText(sub) {
    const route = sub.route;
    const routeLabel = route ? `${route.server_name} - ${route.carrier}` : '未知线路';
    const joinTimeStr = (sub.join_time || '').replace('T', ' ').slice(0, 16);
    const expireTimeStr = (sub.expire_time || '').replace('T', ' ').slice(0, 16);
    const now = new Date();
    const expireTime = new Date(sub.expire_time);
    const joinTime = new Date(sub.join_time);
    const remainTime = calcRemainingTime(expireTime, now).text;
    const remainValue = calcRemainingValue(sub.price, sub.billing_cycle, expireTime, now, joinTime);

    return [
        `ID：${sub.id}`,
        `线路：${routeLabel}`,
        `TG 用户名：${sub.tg_username || '-'}`,
        `NS 用户名：${sub.ns_username || '-'}`,
        `NS 等级：${sub.ns_level || '-'}`,
        `配置：${sub.config || '-'}`,
        `IP 地址：${sub.ip_address || '-'}`,
        `价格：¥${sub.price}`,
        `加入时间：${joinTimeStr || '-'}`,
        `周期：${CYCLE_LABEL[sub.billing_cycle] || sub.billing_cycle || '-'}`,
        `到期时间：${expireTimeStr || '-'}`,
        `剩余时间：${remainTime}`,
        `剩余价值：¥${remainValue}`,
        `付款方式：${sub.payment_method || '-'}`,
        `状态：${sub.status || '-'}`,
        `备注：${sub.remark || '-'}`
    ].join('\n');
}

async function copySub(id) {
    const sub = subsData.find(s => s.id === id);
    if (!sub) return;

    const text = getSubscriptionCopyText(sub);
    try {
        await navigator.clipboard.writeText(text);
        showToast('订阅信息已复制');
    } catch (e) {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand('copy');
        textarea.remove();
        showToast(ok ? '订阅信息已复制' : '复制失败', ok ? 'success' : 'error');
    }
}

// 计算剩余时间（支持未开始的未来订阅）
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

// 计算剩余价值（保留整数；未开始时封顶为实付金额 price）
function calcRemainingValue(price, cycle, expireTime, now, joinTime) {
    const p = Number(price) || 0;
    const diff = expireTime - now;
    if (diff <= 0 || p <= 0) return 0;

    const totalMs = expireTime - joinTime;
    if (totalMs <= 0) return 0;

    // 尚未开始生效时，未消耗价值上限为实付金额
    if (now <= joinTime) return Math.round(p);

    const ratio = Math.min(1, diff / totalMs);
    return Math.round(p * ratio);
}

// 格式化日期时间
function formatDateTime(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    const h = String(date.getHours()).padStart(2, '0');
    const min = String(date.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${d} ${h}:${min}`;
}

// ========== 添加订阅弹窗 ==========

// 加入时间和周期变化时自动算到期时间
document.getElementById('joinTime').addEventListener('change', calcExpireTime);
document.getElementById('billingCycle').addEventListener('change', calcExpireTime);

// 手动把到期时间改到未来时，自动把状态切回「正常」，保存后即回到正常用户列表
document.getElementById('expireTime').addEventListener('change', () => {
    const statusSelect = document.getElementById('subStatus');
    if (statusSelect.value !== '已取消') return;

    const val = document.getElementById('expireTime').value;
    if (!val || parseCnDateTime(val) <= new Date()) return;

    statusSelect.value = '正常';
    setSubModalHint(
        '到期时间已改到当前时间之后，状态已自动切换为「正常」，保存后会回到正常用户列表。<br>'
        + '如需保持已取消，请手动把下方状态改回「已取消」。',
        'info'
    );
});

// 恢复/续期时到期时间的计算基准（原到期时间）；为 null 时按加入时间算
let renewBaseExpire = null;

function calcExpireTime() {
    const cycle = document.getElementById('billingCycle').value;
    if (!cycle) return;

    const baseStr = renewBaseExpire || document.getElementById('joinTime').value;
    if (!baseStr) return;

    const months = CYCLE_MONTHS[cycle] || 1;
    const nextStr = addMonthsClampedStr(baseStr, months);
    if (nextStr) {
        document.getElementById('expireTime').value = nextStr;
    }
}

function resetRenewFromNow() {
    renewBaseExpire = null;
    const nowStr = nowCnInputStr();
    document.getElementById('joinTime').value = nowStr;
    calcExpireTime();
    setSubModalHint(
        '已切换为从当前北京时间重新起算并顺延 1 个周期，确认价格与时间后保存即可。',
        'info'
    );
}

// 打开添加订阅弹窗
document.getElementById('btnAddSub').addEventListener('click', () => {
    document.getElementById('subModalTitle').textContent = '添加订阅';
    document.getElementById('subForm').reset();
    document.getElementById('subId').value = '';
    document.getElementById('subStatus').value = '正常';
    setSubModalHint('');
    renewBaseExpire = null;

    // 设置默认加入时间为当前北京时间
    document.getElementById('joinTime').value = nowCnInputStr();

    // 加载线路选项，若当前正在查看单条或多条线路则自动预选首条线路
    loadRouteOptions();
    const filterVal = document.getElementById('filterRoute').value;
    const preselectRouteId = currentSelectedRouteId
        || (sidebarSelectedRouteIds.size > 0 ? Array.from(sidebarSelectedRouteIds)[0] : null)
        || (filterVal !== '__multi__' ? filterVal : '');
    if (preselectRouteId) {
        document.getElementById('subRouteId').value = String(preselectRouteId);
    }

    // 自动算到期时间
    calcExpireTime();

    document.getElementById('subModal').classList.add('show');
});

// 加载线路下拉选项
function loadRouteOptions() {
    const select = document.getElementById('subRouteId');
    const currentVal = select.value;

    // 清空除第一项外的选项
    select.innerHTML = '<option value="">请选择线路</option>';

    routesData.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r.id;
        opt.textContent = `${r.server_name} - ${r.carrier} - ${r.ip_address}`;
        select.appendChild(opt);
    });

    // 恢复选中值
    if (currentVal) select.value = currentVal;
}

// 关闭订阅弹窗
function closeSubModal() {
    document.getElementById('subModal').classList.remove('show');
    setSubModalHint('');
    renewBaseExpire = null;
}

// 设置弹窗顶部提示（传空字符串则隐藏）；type 为 'info' 时用中性样式
function setSubModalHint(html, type) {
    const hint = document.getElementById('subModalHint');
    hint.innerHTML = html || '';
    hint.classList.toggle('show', !!html);
    hint.classList.toggle('info', type === 'info');
}

// 把订阅数据填入表单
function fillSubForm(sub) {
    document.getElementById('subId').value = sub.id;

    // 先加载线路选项
    loadRouteOptions();

    document.getElementById('subRouteId').value = sub.route_id;
    document.getElementById('tgUsername').value = sub.tg_username || '';
    document.getElementById('nsUsername').value = sub.ns_username || '';
    document.getElementById('nsLevel').value = sub.ns_level || '';
    document.getElementById('subConfig').value = sub.config || '';
    document.getElementById('subIpAddress').value = sub.ip_address || '';
    document.getElementById('subPrice').value = sub.price;

    // 日期格式化（直接用服务器返回的时间字符串，不做时区转换）
    document.getElementById('joinTime').value = (sub.join_time || '').slice(0, 16);
    document.getElementById('expireTime').value = (sub.expire_time || '').slice(0, 16);

    document.getElementById('billingCycle').value = sub.billing_cycle;
    document.getElementById('paymentMethod').value = sub.payment_method || '';
    document.getElementById('subStatus').value = sub.status;
    document.getElementById('subRemark').value = sub.remark || '';
}

// 编辑订阅（正常和已取消的都可以编辑）
function editSub(id) {
    const sub = subsData.find(s => s.id === id);
    if (!sub) return;

    document.getElementById('subModalTitle').textContent = '编辑订阅';
    setSubModalHint('');
    renewBaseExpire = null;
    fillSubForm(sub);

    document.getElementById('subModal').classList.add('show');
}

// 恢复订阅：弹出编辑框确认时间
function restoreSub(id) {
    const sub = subsData.find(s => s.id === id);
    if (!sub) return;

    document.getElementById('subModalTitle').textContent = '恢复订阅';
    fillSubForm(sub);
    document.getElementById('subStatus').value = '正常';

    const now = new Date();
    if (parseCnDateTime(sub.expire_time) > now) {
        // 尚未到期（手动取消的）：时间和价格都不动，直接恢复
        renewBaseExpire = null;
        setSubModalHint(
            '该订阅尚未到期，时间和价格保持不变，确认后保存即可回到正常用户列表。',
            'info'
        );
    } else {
        // 已到期：按「原到期时间 + 周期」自然月顺延续期
        renewBaseExpire = sub.expire_time;
        calcExpireTime();
        const extendedExp = parseCnDateTime(document.getElementById('expireTime').value);
        if (extendedExp <= now) {
            setSubModalHint(
                '注意：该订阅已过期较久，按原到期日顺延 1 个周期后仍早于当前时间（直接保存仍会被视为已过期）。'
                + '<br>请手动调大到期时间，或直接点击：'
                + '<button type="button" class="btn btn-secondary btn-sm" style="margin-left:6px;height:24px;padding:0 8px" onclick="resetRenewFromNow()">从当前时间起算</button>'
            );
        } else {
            setSubModalHint(
                '该订阅已到期。到期时间已按「原到期时间 + 周期」顺延，加入时间保持不变，可手动调整。<br>'
                + '记得把价格改成累计总额（如原 120 + 续费 120 = 240），剩余价值才算得准。'
            );
        }
    }

    document.getElementById('subModal').classList.add('show');
}

function toLocalDateTimeStr(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    const h = String(date.getHours()).padStart(2, '0');
    const min = String(date.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${d}T${h}:${min}`;
}

// 保存订阅
document.getElementById('subForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('subId').value;

    const joinTimeVal = document.getElementById('joinTime').value;
    const expireTimeVal = document.getElementById('expireTime').value;

    if (parseCnDateTime(expireTimeVal) <= parseCnDateTime(joinTimeVal)) {
        showToast('到期时间必须晚于加入时间', 'error');
        return;
    }

    const data = {
        route_id: parseInt(document.getElementById('subRouteId').value),
        tg_username: document.getElementById('tgUsername').value.trim() || null,
        ns_username: document.getElementById('nsUsername').value.trim() || null,
        ns_level: document.getElementById('nsLevel').value.trim() || null,
        config: document.getElementById('subConfig').value.trim() || null,
        ip_address: document.getElementById('subIpAddress').value.trim() || null,
        price: parseFloat(document.getElementById('subPrice').value),
        join_time: joinTimeVal + ':00',
        billing_cycle: document.getElementById('billingCycle').value,
        expire_time: expireTimeVal + ':00',
        payment_method: document.getElementById('paymentMethod').value || null,
        status: document.getElementById('subStatus').value,
        remark: document.getElementById('subRemark').value.trim() || null
    };

    try {
        const url = id ? `/api/subscriptions/${id}` : '/api/subscriptions/';
        const method = id ? 'PUT' : 'POST';
        const res = await apiRequest(url, {
            method,
            body: JSON.stringify(data)
        });

        if (res && res.ok) {
            showToast(id ? '订阅已更新' : '订阅已添加');
            closeSubModal();
            loadSubscriptions();
        } else {
            const err = await res.json();
            showToast(err.detail || '操作失败', 'error');
        }
    } catch (e) {
        showToast('操作失败', 'error');
    }
});

// 切换「不续」标记（弹框确认防误触，确认后更新状态并持久化到数据库）
function toggleNoRenew(id) {
    const sub = subsData.find(s => s.id === id);
    if (!sub) return;

    const prev = Boolean(sub.no_renew);
    const userLabel = sub.tg_username || sub.ns_username || ('ID:' + sub.id);
    const title = prev ? '取消不续标记' : '确认标记不续';
    const message = prev
        ? `确定要取消「${userLabel}」的「不续」标记并恢复原状态吗？`
        : `确定要将「${userLabel}」标记为「不续」吗？`;

    showConfirm(title, message, async () => {
        sub.no_renew = !prev;
        renderSubscriptionTables();

        try {
            const res = await apiRequest(`/api/subscriptions/${id}/toggle-no-renew`, { method: 'POST' });
            if (res && res.ok) {
                showToast(sub.no_renew ? '已标记为不续' : '已恢复原状态');
            } else {
                sub.no_renew = prev;
                renderSubscriptionTables();
                showToast('更新不续状态失败', 'error');
            }
        } catch (e) {
            sub.no_renew = prev;
            renderSubscriptionTables();
            showToast('更新不续状态失败', 'error');
        }
    });
}

// 取消订阅
function cancelSub(id) {
    const sub = subsData.find(s => s.id === id);
    showConfirm(
        '取消订阅',
        `确定要取消「${sub ? (sub.tg_username || sub.ns_username || 'ID:' + sub.id) : ''}」的订阅吗？`,
        async () => {
            try {
                const res = await apiRequest(`/api/subscriptions/${id}/cancel`, { method: 'POST' });
                if (res && res.ok) {
                    showToast('订阅已取消');
                    loadSubscriptions();
                } else {
                    showToast('操作失败', 'error');
                }
            } catch (e) {
                showToast('操作失败', 'error');
            }
        }
    );
}

// 恢复订阅的实现见上方 restoreSub（弹出编辑面板确认时间）

// 删除订阅
function deleteSub(id) {
    showConfirm('删除订阅', '确定要永久删除此订阅记录吗？此操作不可恢复。', async () => {
        try {
            const res = await apiRequest(`/api/subscriptions/${id}`, { method: 'DELETE' });
            if (res && res.ok) {
                showToast('订阅已删除');
                loadSubscriptions();
            } else {
                showToast('删除失败', 'error');
            }
        } catch (e) {
            showToast('删除失败', 'error');
        }
    });
}

// 定时刷新剩余时间（每分钟；恢复备份期间暂停）
setInterval(() => {
    if (window.__isRestoringBackup) return;
    const activePage = document.getElementById('pageSubscriptions');
    if (activePage && activePage.classList.contains('active')) {
        renderSubscriptionTables();
    }
}, 60000);
