// ========== 线路管理 ==========

let routesData = [];
const selectedRouteIds = new Set();
const routeSort = { key: null, dir: 'asc' };

const ROUTE_SORT_VALUES = {
    id: r => Number(r.id) || 0,
    server_name: r => r.server_name || '',
    carrier: r => r.carrier || ''
};

// 加载线路列表
async function loadRoutes() {
    try {
        const res = await apiRequest('/api/routes/');
        if (res && res.ok) {
            routesData = await res.json();
            const validIds = new Set(routesData.map(r => r.id));
            Array.from(selectedRouteIds).forEach(id => {
                if (!validIds.has(id)) selectedRouteIds.delete(id);
            });
            Array.from(sidebarSelectedRouteIds).forEach(id => {
                if (!validIds.has(id)) sidebarSelectedRouteIds.delete(id);
            });
            syncCurrentSelectedRouteId();
            renderRouteTable();
            renderSidebarRoutes();
            if (typeof updateFilterRouteOptions === 'function') updateFilterRouteOptions();
            if (typeof renderRouteContextCard === 'function') renderRouteContextCard();
        }
    } catch (e) {
        showToast('加载线路失败', 'error');
    }
}

function syncSidebarCheckAllUI() {
    const checkAll = document.getElementById('checkAllSidebarRoutes');
    const clearBtn = document.getElementById('btnClearSidebarRoutes');
    const total = routesData.length;
    const selectedCount = sidebarSelectedRouteIds.size;

    if (checkAll) {
        checkAll.disabled = total === 0;
        checkAll.checked = total > 0 && selectedCount === total;
        checkAll.indeterminate = selectedCount > 0 && selectedCount < total;
    }
    if (clearBtn) {
        clearBtn.style.display = selectedCount > 0 ? 'inline-flex' : 'none';
        clearBtn.textContent = selectedCount > 1 ? `清空(${selectedCount})` : '清空';
    }
}

// 动态渲染左侧边栏的线路列表（带多选框）
function renderSidebarRoutes() {
    const listEl = document.getElementById('sidebarRouteList');
    const totalEl = document.getElementById('sidebarRouteTotal');
    if (!listEl) return;

    if (totalEl) totalEl.textContent = routesData.length;

    if (routesData.length === 0) {
        listEl.innerHTML = '<div class="sidebar-route-empty">暂无线路</div>';
        syncSidebarCheckAllUI();
        return;
    }

    // 统计每条线路的正常与总记录数
    const countMap = new Map();
    const now = new Date();
    if (typeof subsData !== 'undefined' && Array.isArray(subsData)) {
        subsData.forEach(sub => {
            const rid = sub.route_id;
            if (!countMap.has(rid)) countMap.set(rid, { active: 0, total: 0 });
            const item = countMap.get(rid);
            item.total += 1;
            const expTime = typeof parseCnDateTime === 'function'
                ? parseCnDateTime(sub.expire_time)
                : new Date(sub.expire_time);
            if (sub.status === '正常' && expTime > now) {
                item.active += 1;
            }
        });
    }

    listEl.innerHTML = routesData.map(r => {
        const counts = countMap.get(r.id) || { active: 0, total: 0 };
        const isSelected = sidebarSelectedRouteIds.has(r.id);
        const tooltip = [
            r.server_name,
            r.carrier,
            r.ip_address || '',
            `正常 ${counts.active} / 共 ${counts.total} 条记录`
        ].filter(Boolean).join(' · ');

        return `
            <div class="nav-item nav-route-item ${isSelected ? 'active' : ''}"
                 data-route-id="${r.id}"
                 onclick="selectSidebarRoute(${r.id})"
                 title="${esc(tooltip)}">
                <input type="checkbox"
                       class="sidebar-route-checkbox"
                       ${isSelected ? 'checked' : ''}
                       onclick="toggleSidebarRouteCheck(event, ${r.id})"
                       title="勾选以多选查看该线路数据">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="2" y="3" width="20" height="7" rx="2" ry="2"/>
                    <rect x="2" y="14" width="20" height="7" rx="2" ry="2"/>
                    <line x1="6" y1="6.5" x2="6.01" y2="6.5"/>
                    <line x1="6" y1="17.5" x2="6.01" y2="17.5"/>
                </svg>
                <span class="nav-route-name">${esc(r.server_name)}</span>
                <span class="nav-route-count ${counts.active > 0 ? 'has-active' : ''}">${counts.active}</span>
            </div>`;
    }).join('');

    syncSidebarCheckAllUI();
}

// 将侧边栏当前选中的线路集合同步到右侧数据视图
function applySidebarRouteSelectionToView(shouldReload = false) {
    syncCurrentSelectedRouteId();

    // 切换右侧视图到数据记录页
    document.querySelectorAll('.page-section').forEach(p => p.classList.remove('active'));
    document.getElementById('pageSubscriptions').classList.add('active');

    document.querySelectorAll('.nav-item[data-page]').forEach(n => n.classList.remove('active'));

    const selectedCount = sidebarSelectedRouteIds.size;
    if (selectedCount === 0) {
        const navSub = document.getElementById('navSubscriptions');
        if (navSub) navSub.classList.add('active');
        document.getElementById('pageTitle').textContent = '数据管理';
        const filterRouteEl = document.getElementById('filterRoute');
        if (filterRouteEl) filterRouteEl.value = '';
    } else if (selectedCount === 1) {
        const onlyId = Array.from(sidebarSelectedRouteIds)[0];
        const route = routesData.find(r => r.id === onlyId);
        document.getElementById('pageTitle').textContent = `${route ? route.server_name : ''} · 线路记录`;
        if (typeof updateFilterRouteOptions === 'function') updateFilterRouteOptions();
        const filterRouteEl = document.getElementById('filterRoute');
        if (filterRouteEl) filterRouteEl.value = String(onlyId);
    } else {
        document.getElementById('pageTitle').textContent = `已选 ${selectedCount} 条线路 · 线路记录`;
        if (typeof updateFilterRouteOptions === 'function') updateFilterRouteOptions();
    }

    renderSidebarRoutes();
    if (typeof renderRouteContextCard === 'function') renderRouteContextCard();
    if (typeof renderSubscriptionTables === 'function') renderSubscriptionTables();

    if ((shouldReload || (typeof subsData !== 'undefined' && subsData.length === 0)) && typeof loadSubscriptions === 'function') {
        loadSubscriptions();
    }
}

// 点击线路名称行：单选查看该条线路的所有记录
function selectSidebarRoute(routeId) {
    const id = Number(routeId);
    const route = routesData.find(r => r.id === id);
    if (!route) return;

    sidebarSelectedRouteIds.clear();
    sidebarSelectedRouteIds.add(id);

    if (typeof closeMobileMenu === 'function') closeMobileMenu();

    const cycleEl = document.getElementById('filterCycle');
    if (cycleEl) cycleEl.value = '';
    const tgEl = document.getElementById('filterTg');
    if (tgEl) tgEl.value = '';
    const nsEl = document.getElementById('filterNs');
    if (nsEl) nsEl.value = '';

    applySidebarRouteSelectionToView(true);
}

// 点击线路前方的复选框：累加/移除多选并实时合并展示所选线路的数据
function toggleSidebarRouteCheck(event, routeId) {
    if (event) event.stopPropagation();
    const id = Number(routeId);
    if (sidebarSelectedRouteIds.has(id)) {
        sidebarSelectedRouteIds.delete(id);
    } else {
        sidebarSelectedRouteIds.add(id);
    }
    applySidebarRouteSelectionToView(false);
}

// 从顶部已选标签移出某条线路
function removeSidebarRouteSelection(routeId) {
    sidebarSelectedRouteIds.delete(Number(routeId));
    applySidebarRouteSelectionToView(false);
}

const checkAllSidebarEl = document.getElementById('checkAllSidebarRoutes');
if (checkAllSidebarEl) {
    checkAllSidebarEl.addEventListener('change', (e) => {
        const checked = e.target.checked;
        sidebarSelectedRouteIds.clear();
        if (checked) {
            routesData.forEach(r => sidebarSelectedRouteIds.add(r.id));
        }
        applySidebarRouteSelectionToView(false);
    });
}

const btnClearSidebarEl = document.getElementById('btnClearSidebarRoutes');
if (btnClearSidebarEl) {
    btnClearSidebarEl.addEventListener('click', (e) => {
        e.stopPropagation();
        sidebarSelectedRouteIds.clear();
        applySidebarRouteSelectionToView(false);
    });
}

function getSortedRoutes() {
    const list = routesData.slice();
    const getValue = routeSort.key ? ROUTE_SORT_VALUES[routeSort.key] : null;
    if (!getValue) return list;

    const factor = routeSort.dir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
        const va = getValue(a);
        const vb = getValue(b);
        if (typeof va === 'string' || typeof vb === 'string') {
            return String(va).localeCompare(String(vb), 'zh-CN') * factor;
        }
        return (va - vb) * factor;
    });
}

function updateRouteSortIndicators() {
    const table = document.getElementById('routeTable');
    if (!table) return;
    table.querySelectorAll('thead th.sortable').forEach(th => {
        th.classList.remove('sort-asc', 'sort-desc');
        if (routeSort.key && th.dataset.sort === routeSort.key) {
            th.classList.add(routeSort.dir === 'asc' ? 'sort-asc' : 'sort-desc');
        }
    });
}

// 绑定线路表头点击排序：升序 → 降序 → 默认
document.getElementById('routeTable').querySelectorAll('thead th.sortable').forEach(th => {
    th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (routeSort.key !== key) {
            routeSort.key = key;
            routeSort.dir = 'asc';
        } else if (routeSort.dir === 'asc') {
            routeSort.dir = 'desc';
        } else {
            routeSort.key = null;
            routeSort.dir = 'asc';
        }
        renderRouteTable();
    });
});

function syncRouteSelectionUI() {
    const checkAll = document.getElementById('checkAllRoutes');
    const batchBtn = document.getElementById('btnBatchDeleteRoutes');
    const countEl = document.getElementById('selectedRouteCount');

    const total = routesData.length;
    const selectedCount = selectedRouteIds.size;

    if (checkAll) {
        checkAll.disabled = total === 0;
        checkAll.checked = total > 0 && selectedCount === total;
        checkAll.indeterminate = selectedCount > 0 && selectedCount < total;
    }

    if (countEl) countEl.textContent = selectedCount;
    if (batchBtn) batchBtn.style.display = selectedCount > 0 ? 'inline-flex' : 'none';
}

function toggleRouteSelect(id, checked) {
    if (checked) {
        selectedRouteIds.add(id);
    } else {
        selectedRouteIds.delete(id);
    }
    const row = document.querySelector(`#routeTableBody tr[data-id="${id}"]`);
    if (row) row.classList.toggle('row-selected', checked);
    syncRouteSelectionUI();
}

document.getElementById('checkAllRoutes').addEventListener('change', (e) => {
    const checked = e.target.checked;
    routesData.forEach(r => {
        if (checked) selectedRouteIds.add(r.id);
        else selectedRouteIds.delete(r.id);
    });
    renderRouteTable();
});

// 批量删除线路
document.getElementById('btnBatchDeleteRoutes').addEventListener('click', () => {
    const ids = Array.from(selectedRouteIds);
    if (ids.length === 0) return;

    showConfirm(
        '批量删除线路',
        `确定要永久删除选中的 ${ids.length} 条线路吗？此操作不可恢复。`,
        async () => {
            try {
                const res = await apiRequest('/api/routes/batch-delete', {
                    method: 'POST',
                    body: JSON.stringify({ ids })
                });
                const data = await res.json();
                if (res && res.ok) {
                    ids.forEach(id => selectedRouteIds.delete(id));
                    showToast(data.message || '批量删除成功');
                    loadRoutes();
                } else {
                    showToast(data.detail || '批量删除失败', 'error');
                }
            } catch (e) {
                showToast('批量删除失败', 'error');
            }
        }
    );
});

// 渲染线路表格
function renderRouteTable() {
    const tbody = document.getElementById('routeTableBody');
    const sorted = getSortedRoutes();
    document.getElementById('routeCount').textContent = sorted.length;
    updateRouteSortIndicators();

    if (sorted.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="11">
                    <div class="empty-state">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                            <path d="M22 12h-4l-3 9L9 3l-3 9H2"/>
                        </svg>
                        <p>暂无线路数据，点击上方按钮添加</p>
                    </div>
                </td>
            </tr>`;
        syncRouteSelectionUI();
        return;
    }

    tbody.innerHTML = sorted.map(r => {
        const checked = selectedRouteIds.has(r.id);
        return `
        <tr data-id="${r.id}" class="${checked ? 'row-selected' : ''}">
            <td class="td-check">
                <input type="checkbox" class="row-checkbox" ${checked ? 'checked' : ''} onchange="toggleRouteSelect(${r.id}, this.checked)">
            </td>
            <td><span class="id-badge">${r.id}</span></td>
            <td><span class="route-name-link" onclick="selectSidebarRoute(${r.id})" title="查看和修改该线路的所有记录">${esc(r.server_name)}</span></td>
            <td>${esc(r.carrier)}</td>
            <td>${esc(r.ip_address || '-')}</td>
            <td>${esc(r.protocol_type || '-')}</td>
            <td>${esc(r.network_type || '-')}</td>
            <td>${esc(r.speed || '-')}</td>
            <td>${esc(r.location || '-')}</td>
            <td>${r.vendor_url ? `<a href="${esc(r.vendor_url)}" target="_blank" rel="noopener" class="link-url" title="${esc(r.vendor_url)}">${truncateUrl(r.vendor_url)}</a>` : '-'}</td>
            <td class="td-actions">
                <button class="btn btn-secondary btn-sm" onclick="editRoute(${r.id})" title="编辑">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </button>
                <button class="btn btn-danger btn-sm" onclick="deleteRoute(${r.id})" title="删除">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>
            </td>
        </tr>`;
    }).join('');

    syncRouteSelectionUI();
}

// 截断 URL 显示
function truncateUrl(url) {
    try {
        const u = new URL(url);
        return u.hostname;
    } catch {
        return url.length > 24 ? url.substring(0, 24) + '...' : url;
    }
}

// 转义 HTML
function esc(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

// 打开添加线路弹窗
document.getElementById('btnAddRoute').addEventListener('click', () => {
    document.getElementById('routeModalTitle').textContent = '添加线路';
    document.getElementById('routeForm').reset();
    document.getElementById('routeId').value = '';
    document.getElementById('routeModal').classList.add('show');
});

// 关闭线路弹窗
function closeRouteModal() {
    document.getElementById('routeModal').classList.remove('show');
}

// 编辑线路
function editRoute(id) {
    const route = routesData.find(r => r.id === id);
    if (!route) return;

    document.getElementById('routeModalTitle').textContent = '编辑线路';
    document.getElementById('routeId').value = route.id;
    document.getElementById('serverName').value = route.server_name || '';
    document.getElementById('carrier').value = route.carrier || '';
    document.getElementById('ipAddress').value = route.ip_address || '';
    document.getElementById('protocolType').value = route.protocol_type || '';
    document.getElementById('networkType').value = route.network_type || '';
    document.getElementById('speed').value = route.speed || '';
    document.getElementById('location').value = route.location || '';
    document.getElementById('vendorUrl').value = route.vendor_url || '';

    document.getElementById('routeModal').classList.add('show');
}

// 保存线路（新增/编辑）
document.getElementById('routeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('routeId').value;
    const data = {
        server_name: document.getElementById('serverName').value.trim(),
        carrier: document.getElementById('carrier').value.trim(),
        ip_address: document.getElementById('ipAddress').value.trim(),
        protocol_type: document.getElementById('protocolType').value.trim() || null,
        network_type: document.getElementById('networkType').value.trim() || null,
        speed: document.getElementById('speed').value.trim() || null,
        location: document.getElementById('location').value.trim() || null,
        vendor_url: document.getElementById('vendorUrl').value.trim() || null
    };

    try {
        const url = id ? `/api/routes/${id}` : '/api/routes/';
        const method = id ? 'PUT' : 'POST';
        const res = await apiRequest(url, {
            method,
            body: JSON.stringify(data)
        });

        if (res && res.ok) {
            showToast(id ? '线路已更新' : '线路已添加');
            closeRouteModal();
            await loadRoutes();
            if (id && typeof loadSubscriptions === 'function') {
                loadSubscriptions();
            }
        } else {
            const err = await res.json();
            showToast(err.detail || '操作失败', 'error');
        }
    } catch (e) {
        showToast('操作失败', 'error');
    }
});

// 删除线路
function deleteRoute(id) {
    const route = routesData.find(r => r.id === id);
    showConfirm(
        '删除线路',
        `确定要删除线路「${route ? route.server_name : ''}」吗？此操作不可恢复。`,
        async () => {
            try {
                const res = await apiRequest(`/api/routes/${id}`, { method: 'DELETE' });
                if (res && res.ok) {
                    selectedRouteIds.delete(id);
                    showToast('线路已删除');
                    loadRoutes();
                } else {
                    const err = await res.json();
                    showToast(err.detail || '删除失败', 'error');
                }
            } catch (e) {
                showToast('删除失败', 'error');
            }
        }
    );
}
