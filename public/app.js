let currentTab = 'hardware';
let currentPage = 1;
let totalPages = 1;
let activeHardwareCache = [];
let activeUsersCache = [];

// 👉 State Arrays for Bulk Checkboxes
let selectedHardware = [];
let selectedUsers = [];

function switchTab(targetTab) {
    currentTab = targetTab;
    currentPage = 1;
    selectedHardware = []; selectedUsers = [];
    updateBulkActionBar();
    
    document.getElementById('global-search').value = '';
    const hwFilters = document.getElementById('hardware-subfilters');
    const userFilters = document.getElementById('users-subfilters');
    const vulnFilters = document.getElementById('vulnerabilities-subfilters');

    hwFilters.style.display = currentTab === 'hardware' ? 'flex' : 'none';
    userFilters.style.display = currentTab === 'users' ? 'flex' : 'none';
    vulnFilters.style.display = currentTab === 'vulnerabilities' ? 'flex' : 'none';

    ['hardware', 'users', 'apps', 'vulnerabilities'].forEach(tab => {
        const btn = document.getElementById(`tab-${tab}`);
        const view = document.getElementById(`view-${tab}`);
        if (tab === targetTab) {
            btn.className = "flex-1 py-2 text-sm font-semibold rounded-lg transition-all text-cyan-400 bg-slate-700/80 shadow";
            view.classList.remove('hidden');
        } else {
            btn.className = "flex-1 py-2 text-sm font-semibold rounded-lg transition-all text-slate-400 hover:text-white flex items-center justify-center";
            view.classList.add('hidden');
        }
    });
    runRefresh();
}

// --- 👉 NEW: CHECKBOX & BULK LOGIC ---
function toggleSelectAll(type) {
    const isChecked = document.getElementById(`${type === 'hardware' ? 'hw' : 'user'}-select-all`).checked;
    const checkboxes = document.querySelectorAll(`.${type}-checkbox`);
    
    if (type === 'hardware') selectedHardware = [];
    if (type === 'users') selectedUsers = [];

    checkboxes.forEach(cb => {
        cb.checked = isChecked;
        if (isChecked) {
            if (type === 'hardware') selectedHardware.push(cb.value);
            if (type === 'users') selectedUsers.push(cb.value);
        }
    });
    updateBulkActionBar();
}

function toggleRow(type, id) {
    const list = type === 'hardware' ? selectedHardware : selectedUsers;
    const index = list.indexOf(id);
    if (index === -1) list.push(id); else list.splice(index, 1);
    updateBulkActionBar();
}

function updateBulkActionBar() {
    const bar = document.getElementById('bulk-action-bar');
    const countLabel = document.getElementById('bulk-count');
    const btn = document.getElementById('bulk-action-btn');
    
    let count = 0;
    if (currentTab === 'hardware') count = selectedHardware.length;
    if (currentTab === 'users') count = selectedUsers.length;

    if (count > 0) {
        bar.classList.remove('hidden');
        countLabel.innerText = `${count} rows selected`;
        btn.onclick = currentTab === 'hardware' ? () => { document.getElementById('bulk-hw-count').innerText = count; openModal('bulk-hw-modal'); } 
                                                : () => { document.getElementById('bulk-user-count').innerText = count; openModal('bulk-user-modal'); };
    } else {
        bar.classList.add('hidden');
    }
}

async function submitBulkHardware() {
    const tier = document.getElementById('bulk-tier').value;
    try {
        await fetch('/api/v1/assets/bulk-compliance', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: selectedHardware, tier })
        });
        closeModal('bulk-hw-modal');
        selectedHardware = []; document.getElementById('hw-select-all').checked = false;
        runRefresh(); updateBulkActionBar();
    } catch(e) {}
}

async function submitBulkUser() {
    const payload = {
        ids: selectedUsers,
        system_access: document.getElementById('bulk-access').value,
        data_classification: document.getElementById('bulk-data').value,
        financial_authority: document.getElementById('bulk-fin').value
    };
    try {
        await fetch('/api/v1/users/bulk-compliance', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        closeModal('bulk-user-modal');
        selectedUsers = []; document.getElementById('user-select-all').checked = false;
        runRefresh(); updateBulkActionBar();
    } catch(e) {}
}

// --- 👉 NEW: AUTOCOMPLETE CUSTODIAN PARSER ---
async function searchCustodian(val) {
    const list = document.getElementById('custodian-autocomplete');
    if (val.length < 2) { list.classList.add('hidden'); return; }
    try {
        const res = await fetch(`/api/v1/users/search?q=${encodeURIComponent(val)}`);
        const data = await res.json();
        if (data.success && data.data.length > 0) {
            list.innerHTML = data.data.map(u => `<li onclick="selectCustodian('${u.email}')" class="p-2 hover:bg-slate-700 cursor-pointer flex flex-col border-b border-slate-700"><span class="font-bold text-cyan-400 text-sm">${u.name}</span> <span class="text-slate-400 text-[10px]">${u.email}</span></li>`).join('');
            list.classList.remove('hidden');
        } else { list.classList.add('hidden'); }
    } catch(e) {}
}
function selectCustodian(email) {
    document.getElementById('add-custodian').value = email;
    document.getElementById('custodian-autocomplete').classList.add('hidden');
}

// --- CORE REFRESH LOOP ---
function resetPaginationAndRefresh() { currentPage = 1; runRefresh(); }
function changePage(dir) { if ((dir===-1 && currentPage>1) || (dir===1 && currentPage<totalPages)) { currentPage+=dir; runRefresh(); } }

async function runRefresh() {
    try {
        document.getElementById('status-badge').innerText = "Pipeline Active";
        document.getElementById('status-badge').className = "px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
        fetch('/api/v1/dashboard/summary').then(r=>r.json()).then(summary=>{
            if(summary.success) {
                document.getElementById('stat-total').innerText = summary.metrics.total_tracked_assets.toLocaleString();
                document.getElementById('stat-online').innerText = summary.metrics.online_assets_count.toLocaleString();
                document.getElementById('stat-users').innerText = summary.metrics.total_managed_users.toLocaleString();
                document.getElementById('sync-clock').innerText = `Last Refreshed: ${new Date().toLocaleTimeString()}`;
            }
        });

        const searchVal = document.getElementById('global-search').value;
        const limit = document.getElementById('limit-filter').value;

        if (currentTab === 'hardware') {
            let url = `/api/v1/assets?page=${currentPage}&limit=${limit}`;
            if (document.getElementById('type-filter').value !== 'All') url += `&asset_type=${encodeURIComponent(document.getElementById('type-filter').value)}`;
            if (searchVal) url += `&search=${encodeURIComponent(searchVal.trim())}`;

            const res = await fetch(url);
            const payload = await res.json();
            
            if (payload.success) {
                activeHardwareCache = payload.data;
                const tbody = document.getElementById('table-hardware-body');
                tbody.innerHTML = '';
                
                payload.data.forEach(item => {
                    let custodian = String(item.asset_custodian||'').split('@')[0].split(/[._-]/).map(w=>w.charAt(0).toUpperCase()+w.slice(1)).join(' ') || 'Unassigned';
                    
                    // 👉 Tier Logic & Badge
                    let tier = (item.compliance_framework && item.compliance_framework.tier) ? item.compliance_framework.tier : 3;
                    let tierBadge = tier === 1 ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/30">Tier 1 Critical</span>`
                                  : tier === 2 ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">Tier 2 Essential</span>`
                                  : `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-700 text-slate-400 border border-slate-600">Tier 3 Supporting</span>`;

                    let vulnHtml = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-700 text-slate-400">Unscanned</span>`;
                    
                    tbody.innerHTML += `
                        <tr class="hover:bg-slate-700/40 border-l-2 border-transparent hover:border-cyan-400 transition-all cursor-pointer" onclick="openDeviceModal('${item._id}')">
                            <td class="p-4 w-10" onclick="event.stopPropagation()"><input type="checkbox" class="hardware-checkbox w-4 h-4 rounded bg-slate-900 border-slate-700" value="${item._id}" onchange="toggleRow('hardware', '${item._id}')" ${selectedHardware.includes(item._id)?'checked':''}></td>
                            <td class="p-4 font-semibold text-slate-100">${item.descriptive_name || 'N/A'}</td>
                            <td class="p-4">${tierBadge}</td>
                            <td class="p-4 text-slate-300">${item.asset_type || 'Unclassified'}</td>
                            <td class="p-4 font-mono text-xs text-slate-400 leading-relaxed">IP: ${item.ip_address}</td>
                            <td class="p-4 font-mono text-xs text-cyan-400/90">${item.ip_address || 'N/A'}</td>
                            <td class="p-4">${vulnHtml}</td>
                        </tr>`;
                });
                renderPaginationInfo(payload.pagination);
            }
        } 
        else if (currentTab === 'users') {
            const role = document.getElementById('role-filter').value;
            let url = `/api/v1/users?page=${currentPage}&limit=15&role=${role}`;
            if (searchVal) url += `&search=${encodeURIComponent(searchVal.trim())}`;

            const res = await fetch(url);
            const payload = await res.json();
            if (payload.success) {
                activeUsersCache = payload.data; 
                const tbody = document.getElementById('table-users-body');
                tbody.innerHTML = '';
                
                payload.data.forEach(user => {
                    // 👉 Inversion Formula: Risk = 12 - (Access + Data + Fin)
                    let comp = user.compliance_framework || {};
                    let sys = comp.system_access || 3; let dat = comp.data_classification || 1; let fin = comp.financial_authority || 3;
                    let score = 12 - (sys + dat + fin);
                    
                    let riskBadge = score >= 8 ? `<span class="px-2 py-0.5 rounded text-xs font-bold bg-red-500/20 text-red-400 border border-red-500/30">${score} Critical</span>`
                                  : score >= 5 ? `<span class="px-2 py-0.5 rounded text-xs font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">${score} Elevated</span>`
                                  : `<span class="px-2 py-0.5 rounded text-xs font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">${score} Baseline</span>`;

                    tbody.innerHTML += `
                        <tr class="hover:bg-slate-700/40 border-l-2 border-transparent hover:border-blue-400 transition-all cursor-pointer" onclick="openUserModal('${user._id}')">
                            <td class="p-4 w-10" onclick="event.stopPropagation()"><input type="checkbox" class="users-checkbox w-4 h-4 rounded bg-slate-900 border-slate-700" value="${user._id}" onchange="toggleRow('users', '${user._id}')" ${selectedUsers.includes(user._id)?'checked':''}></td>
                            <td class="p-4 font-semibold text-slate-200">${user._id}</td>
                            <td class="p-4">${riskBadge}</td>
                            <td class="p-4"><span class="px-2 py-0.5 rounded text-xs font-medium bg-blue-500/10 text-blue-400">${user.role || 'User'}</span></td>
                            <td class="p-4 text-xs font-medium">${user.mfa_active ? '🟢 Active' : '🔴 Disabled'}</td>
                            <td class="p-4 text-cyan-400 font-semibold text-xs">${user.total_authorized_apps || 0} Apps</td>
                        </tr>`;
                });
                renderPaginationInfo(payload.pagination);
            }
        }
        // Vuln & Apps untouched
    } catch (err) {}
}

function renderPaginationInfo(p) {
    totalPages = p.totalPages;
    document.getElementById('pagination-info').innerText = `Showing page ${p.page} of ${p.totalPages}`;
    document.getElementById('prev-btn').disabled = currentPage === 1;
    document.getElementById('next-btn').disabled = currentPage >= totalPages;
}
function openAddAssetModal(ip='') { document.getElementById('add-ip').value = ip; openModal('add-asset-modal'); }
function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

runRefresh();