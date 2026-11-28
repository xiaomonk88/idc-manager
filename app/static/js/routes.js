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
            renderRouteTable();
        }
    } catch (e) {
        showToast('加载线路失败', 'error');
    }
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
            <td><strong>${esc(r.server_name)}</strong></td>
            <td>${esc(r.carrier)}</td>
            <td><code style="background:rgba(99,102,241,0.1);padding:2px 8px;border-radius:4px;font-size:12px">${esc(r.ip_address)}</code></td>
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
            loadRoutes();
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
