let currentTab = 'hardware';
let currentPage = 1;
let totalPages = 1;
let activeHardwareCache = [];
let activeUsersCache = [];
let activeAppsCache = []; 
let currentAppUsersCache = []; // 👉 NEW: Cache for instantly filtering app users

function switchTab(targetTab) {
    currentTab = targetTab;
    currentPage = 1;
    document.getElementById('global-search').value = '';

    const hwFilters = document.getElementById('hardware-subfilters');
    const userFilters = document.getElementById('users-subfilters');

    if (currentTab === 'hardware') { hwFilters.style.display = 'flex'; userFilters.style.display = 'none'; }
    else if (currentTab === 'users') { hwFilters.style.display = 'none'; userFilters.style.display = 'flex'; }
    else { hwFilters.style.display = 'none'; userFilters.style.display = 'none'; }

    ['hardware', 'users', 'apps'].forEach(tab => {
        const btn = document.getElementById(`tab-${tab}`);
        const view = document.getElementById(`view-${tab}`);
        if (tab === targetTab) {
            btn.className = "flex-1 py-2 text-sm font-semibold rounded-lg transition-all text-cyan-400 bg-slate-700/80 shadow";
            view.classList.remove('hidden');
        } else {
            btn.className = "flex-1 py-2 text-sm font-semibold rounded-lg transition-all text-slate-400 hover:text-white";
            view.classList.add('hidden');
        }
    });
    runRefresh();
}

function resetPaginationAndRefresh() { currentPage = 1; runRefresh(); }
function changePage(dir) { if ((dir===-1 && currentPage>1) || (dir===1 && currentPage<totalPages)) { currentPage+=dir; runRefresh(); } }

async function uploadNessusData() {
    const fileInput = document.getElementById('nessus-file');
    const statusDiv = document.getElementById('upload-status');
    
    if (!fileInput.files[0]) {
        statusDiv.innerText = '❌ Please select a CSV file first.';
        statusDiv.className = "text-xs text-center font-bold mt-3 text-red-400";
        return;
    }

    const formData = new FormData();
    formData.append('nessus_csv', fileInput.files[0]);
    
    statusDiv.innerText = '⏳ Uploading and processing data. Please wait...';
    statusDiv.className = "text-xs text-center font-mono mt-3 text-cyan-400 animate-pulse";
    
    try {
        const res = await fetch('/api/v1/upload/nessus', { method: 'POST', body: formData });
        const payload = await res.json();
        
        if (payload.success) {
            statusDiv.innerText = `✅ ${payload.message}`;
            statusDiv.className = "text-xs text-center font-bold mt-3 text-emerald-400";
            fileInput.value = ''; 
            runRefresh(); 
        } else {
            statusDiv.innerText = `❌ Error: ${payload.error}`;
            statusDiv.className = "text-xs text-center font-bold mt-3 text-red-400";
        }
    } catch (e) {
        statusDiv.innerText = `❌ Upload failed: ${e.message}`;
        statusDiv.className = "text-xs text-center font-bold mt-3 text-red-400";
    }
}

async function runRefresh() {
    try {
        document.getElementById('status-badge').innerText = "Pipeline Active";
        document.getElementById('status-badge').className = "px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";

        const sumRes = await fetch('/api/v1/dashboard/summary');
        const summary = await sumRes.json();
        if (summary.success) {
            document.getElementById('stat-total').innerText = summary.metrics.total_tracked_assets.toLocaleString();
            document.getElementById('stat-online').innerText = summary.metrics.online_assets_count.toLocaleString();
            document.getElementById('stat-users').innerText = summary.metrics.total_managed_users.toLocaleString();
            document.getElementById('sync-clock').innerText = `Last Refreshed: ${new Date().toLocaleTimeString()}`;
        }

        const searchVal = document.getElementById('global-search').value;
        const limit = document.getElementById('limit-filter').value;

        if (currentTab === 'hardware') {
            let url = `/api/v1/assets?page=${currentPage}&limit=${limit}`;
            const type = document.getElementById('type-filter').value;
            if (type !== 'All') url += `&asset_type=${encodeURIComponent(type)}`;
            if (searchVal) url += `&search=${encodeURIComponent(searchVal.trim())}`;

            const res = await fetch(url);
            const payload = await res.json();
            
            if (payload.success && Array.isArray(payload.data)) {
                activeHardwareCache = payload.data;
                const tbody = document.getElementById('table-hardware-body');
                tbody.innerHTML = payload.data.length === 0 ? `<tr><td colspan="7" class="p-8 text-center text-slate-500">No matching assets found.</td></tr>` : '';
                
                payload.data.forEach(item => {
                    let rawCustodian = String(item.asset_custodian || 'Unassigned');
                    let custodian = rawCustodian.includes('@') ? rawCustodian.split('@')[0].split(/[\._\-]/).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ') : rawCustodian;
                    let rawSerial = String(item.serial_number || 'Unknown');
                    let displaySerial = (rawSerial.length !== 24 && rawSerial !== 'Unknown') ? rawSerial : 'Unknown';

                    let vulnHtml = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-700 text-slate-400 border border-slate-600">Unscanned</span>`;
                    if (item.vulnerabilities && item.vulnerabilities.length > 0) {
                        let criticals = item.vulnerabilities.filter(v => v.risk === 'Critical').length;
                        let highs = item.vulnerabilities.filter(v => v.risk === 'High').length;
                        let mediums = item.vulnerabilities.filter(v => v.risk === 'Medium').length;
                        
                        if (criticals > 0) vulnHtml = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/30 animate-pulse">${criticals} Critical</span>`;
                        else if (highs > 0) vulnHtml = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">${highs} High</span>`;
                        else if (mediums > 0) vulnHtml = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-yellow-500/20 text-yellow-400 border border-yellow-500/30">${mediums} Medium</span>`;
                        else vulnHtml = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">Secure</span>`;
                    }

                    tbody.innerHTML += `
                        <tr class="hover:bg-slate-700/40 cursor-pointer border-l-2 border-transparent hover:border-cyan-400 transition-all duration-150" onclick="openDeviceModal('${item._id}')">
                            <td class="p-4 font-semibold text-slate-100">${item.descriptive_name || 'N/A'}</td>
                            <td class="p-4 text-emerald-400 text-sm font-medium">${custodian}</td>
                            <td class="p-4 text-slate-300">${item.asset_type || 'Unclassified'}</td>
                            <td class="p-4 text-slate-300">${item.model || 'Unknown'}</td>
                            <td class="p-4 font-mono text-xs text-slate-400 leading-relaxed"><span class="text-slate-500">S/N:</span> ${displaySerial}<br><span class="text-slate-500">MAC:</span> ${item.mac_address || 'N/A'}</td>
                            <td class="p-4 font-mono text-xs text-cyan-400/90">${item.ip_address || 'N/A'}</td>
                            <td class="p-4">${vulnHtml}</td>
                        </tr>`;
                });
                renderPaginationInfo(payload.pagination);
            }
        } 
        else if (currentTab === 'users') {
            const selectedRole = document.getElementById('role-filter').value;
            const selectedMfa = document.getElementById('mfa-filter').value;
            
            let url = `/api/v1/users?page=${currentPage}&limit=15&role=${selectedRole}&mfa=${selectedMfa}`;
            if (searchVal) url += `&search=${encodeURIComponent(searchVal.trim())}`;

            const res = await fetch(url);
            const payload = await res.json();
            if (payload.success && Array.isArray(payload.data)) {
                activeUsersCache = payload.data; 
                const tbody = document.getElementById('table-users-body');
                tbody.innerHTML = payload.data.length === 0 ? `<tr><td colspan="6" class="p-8 text-center text-slate-500">No matching directory rows found.</td></tr>` : '';
                
                payload.data.forEach(user => {
                    tbody.innerHTML += `
                        <tr class="hover:bg-slate-700/40 cursor-pointer border-l-2 border-transparent hover:border-blue-400 transition-all duration-150" onclick="openUserModal('${user._id}')">
                            <td class="p-4 font-semibold text-slate-200 select-all">${user._id}</td>
                            <td class="p-4 text-slate-400 text-xs font-mono">${user.domain || 'N/A'}</td>
                            <td class="p-4"><span class="px-2 py-0.5 rounded text-xs font-medium ${user.role==='Staff'?'bg-blue-500/10 text-blue-400':'bg-purple-500/10 text-purple-400'}">${user.role || 'User'}</span></td>
                            <td class="p-4 text-xs font-medium">${user.mfa_active ? '🟢 Active (Enforced)' : '🔴 Disabled'}</td>
                            <td class="p-4 text-cyan-400 font-semibold text-xs">${user.total_authorized_apps || 0} Apps Associated</td>
                            <td class="p-4 text-slate-400 text-xs">${user.last_sync_timestamp ? new Date(user.last_sync_timestamp).toLocaleDateString() : 'N/A'}</td>
                        </tr>`;
                });
                renderPaginationInfo(payload.pagination);
            }
        } 
        else if (currentTab === 'apps') {
            let url = `/api/v1/apps?page=${currentPage}&limit=15`;
            if (searchVal) url += `&search=${encodeURIComponent(searchVal.trim())}`;

            const res = await fetch(url);
            const payload = await res.json();
            if (payload.success && Array.isArray(payload.data)) {
                activeAppsCache = payload.data;
                const tbody = document.getElementById('table-apps-body');
                tbody.innerHTML = payload.data.length === 0 ? `<tr><td colspan="5" class="p-8 text-center text-slate-500">No matching application keys found.</td></tr>` : '';
                
                payload.data.forEach(app => {
                    let identifier = app.client_id || app.app_name;
                    tbody.innerHTML += `
                        <tr class="hover:bg-slate-700/40 cursor-pointer border-l-2 border-transparent hover:border-emerald-400 transition-all duration-150" onclick="openAppModal('${identifier}')">
                            <td class="p-4 font-bold text-slate-200">${app.app_name || app.name || 'Unknown Software'}</td>
                            <td class="p-4 text-slate-300 text-sm">${app.vendor || 'Third-Party Entity'}</td>
                            <td class="p-4"><span class="px-2 py-0.5 bg-slate-800 rounded text-xs text-slate-400 border border-slate-700">${app.classification || 'Productivity'}</span></td>
                            <td class="p-4 font-semibold text-xs text-emerald-400">${app.active_installations || 1} Active Links</td>
                            <td class="p-4 text-slate-500 text-xs">${app.last_sync_timestamp ? new Date(app.last_sync_timestamp).toLocaleDateString() : 'Current'}</td>
                        </tr>`;
                });
                renderPaginationInfo(payload.pagination);
            }
        }
    } catch (err) { 
        console.error("Refresh sequence halted:", err); 
        document.getElementById('status-badge').innerText = "Data Fetch Failed";
        document.getElementById('status-badge').className = "px-3 py-1 rounded-full text-xs font-semibold bg-red-500/10 text-red-400 border border-red-500/20 animate-pulse";
    }
}

function renderPaginationInfo(pagination) {
    totalPages = pagination.totalPages;
    const start = pagination.total === 0 ? 0 : ((pagination.page - 1) * pagination.limit) + 1;
    const end = Math.min(pagination.page * pagination.limit, pagination.total);
    document.getElementById('pagination-info').innerText = `Showing ${start} to ${end} of ${pagination.total.toLocaleString()} entries`;
    document.getElementById('prev-btn').disabled = currentPage === 1;
    document.getElementById('next-btn').disabled = currentPage >= totalPages || totalPages === 0;
}

function jumpToUser(userId) {
    closeModal('detail-modal');
    setTimeout(() => { openUserModal(userId); }, 250);
}

function jumpToUserFromApp(userId) {
    closeModal('app-modal');
    setTimeout(() => { openUserModal(userId); }, 250);
}

// --- HARDWARE MODAL ---
function openDeviceModal(assetId) {
    const asset = activeHardwareCache.find(item => item._id === assetId);
    if (!asset) return;

    document.getElementById('modal-title').innerText = asset.descriptive_name || 'Asset Specifications';
    const statusNode = document.getElementById('modal-status');
    statusNode.innerText = asset.device_status || 'Unknown';
    statusNode.className = String(asset.device_status).toLowerCase() === 'online' ? 'text-sm font-bold text-emerald-400' : 'text-sm font-bold text-slate-400';
    
    document.getElementById('modal-ip').innerText = asset.ip_address || 'N/A';
    document.getElementById('modal-parent').innerText = asset.network_switch_ap || 'Direct Interface / Unknown';
    document.getElementById('modal-sync').innerText = asset.last_network_sync ? new Date(asset.last_network_sync).toLocaleString() : 'Never';

    let rawSerial = String(asset.serial_number || 'Unknown');
    document.getElementById('modal-sn').innerText = (rawSerial.length !== 24 && rawSerial !== 'Unknown') ? rawSerial : 'Unknown';
    document.getElementById('modal-mac').innerText = asset.mac_address || 'N/A';
    document.getElementById('modal-type').innerText = asset.asset_type || 'Unclassified';
    document.getElementById('modal-model').innerText = asset.model || 'Unknown Model Configuration';
    document.getElementById('modal-os').innerText = asset.os_version && asset.os_version !== 'N/A' ? `${asset.os} (${asset.os_version})` : (asset.os || 'Unknown OS Platform');

    let rawCustodian = String(asset.asset_custodian || 'Unassigned');
    let custodianLabel = rawCustodian.includes('@') ? rawCustodian.split('@')[0].split(/[\._\-]/).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ') : rawCustodian;
    if (asset.extension) custodianLabel += ` (Ext. ${asset.extension})`;
    
    const custodianNode = document.getElementById('modal-custodian');
    const box1 = document.getElementById('modal-extra-box-1');
    const box2 = document.getElementById('modal-extra-box-2');
    
    if (asset.custodian_profile && asset.custodian_profile._id) {
        const profile = asset.custodian_profile;
        document.getElementById('modal-os').innerText += ` [Class: ${profile.role || 'User'}]`;
        
        custodianNode.innerHTML = `<span onclick="jumpToUser('${profile._id}')" class="text-sm font-semibold text-cyan-400 cursor-pointer hover:text-cyan-300 hover:underline transition-all flex items-center">${custodianLabel} <svg class="w-4 h-4 ml-1.5 opacity-80" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"></path></svg></span>`;
        
        box1.classList.remove('hidden'); box2.classList.remove('hidden');
        document.getElementById('modal-extra-label-1').innerText = "Google MFA state";
        document.getElementById('modal-extra-val-1').innerText = profile.mfa_active ? "🟢 Enforced (Active)" : "🔴 Vulnerable (Disabled)";
        document.getElementById('modal-extra-label-2').innerText = "Google Connected Applications";
        document.getElementById('modal-extra-val-2').innerText = `${profile.total_authorized_apps || 0} Apps Associated`;
    } else {
        custodianNode.className = "text-sm font-semibold text-emerald-400";
        custodianNode.innerHTML = `<span>${custodianLabel}</span>`;

        if (asset.asset_type === 'VoIP Phone' || asset.asset_type === 'Conference Phone') {
            box1.classList.remove('hidden'); box2.classList.remove('hidden');
            document.getElementById('modal-extra-label-1').innerText = "Inbound DID Profile";
            document.getElementById('modal-extra-val-1').innerText = asset.incoming_did || 'None';
            document.getElementById('modal-extra-label-2').innerText = "Outbound DID Profile";
            document.getElementById('modal-extra-val-2').innerText = asset.outgoing_did || 'None';
        } else if (asset.battery_level && asset.battery_level !== 'Unknown' && asset.battery_level !== '0.02') {
            box1.classList.remove('hidden'); box2.classList.remove('hidden');
            document.getElementById('modal-extra-label-1').innerText = "Battery Capacity State";
            document.getElementById('modal-extra-val-1').innerText = `${Math.round(parseFloat(asset.battery_level) * 100)}% Available`;
            document.getElementById('modal-extra-label-2').innerText = "Storage Capacity Flag";
            document.getElementById('modal-extra-val-2').innerText = asset.storage_capacity ? `${asset.storage_capacity} GB` : 'Unknown';
        } else { box1.classList.add('hidden'); box2.classList.add('hidden'); }
    }

    const vulnLoading = document.getElementById('modal-vuln-loading');
    const vulnContainer = document.getElementById('modal-vuln-container');
    const vulnEmpty = document.getElementById('modal-vuln-empty');
    
    vulnLoading.style.display = 'block';
    vulnContainer.innerHTML = '';
    vulnContainer.classList.add('hidden');
    vulnEmpty.classList.add('hidden');
    vulnEmpty.classList.remove('flex');

    if (asset.ip_address && asset.ip_address !== 'N/A') {
        fetch(`/api/v1/vulnerabilities/${encodeURIComponent(asset.ip_address)}`)
            .then(res => res.json())
            .then(vulnPayload => {
                vulnLoading.style.display = 'none';
                
                if (vulnPayload.success && vulnPayload.data.length > 0) {
                    vulnContainer.classList.remove('hidden');
                    
                    vulnPayload.data.sort((a, b) => b.cvss - a.cvss).forEach(v => {
                        let badgeColor = "bg-slate-700 text-slate-300 border-slate-600";
                        if (v.risk === 'Critical') badgeColor = "bg-red-500/20 text-red-400 border-red-500/30";
                        else if (v.risk === 'High') badgeColor = "bg-orange-500/20 text-orange-400 border-orange-500/30";
                        else if (v.risk === 'Medium') badgeColor = "bg-yellow-500/20 text-yellow-400 border-yellow-500/30";
                        
                        vulnContainer.innerHTML += `
                            <div class="p-3 bg-slate-900/40 rounded-xl border border-slate-800 flex flex-col">
                                <div class="flex justify-between items-start mb-1">
                                    <span class="text-sm font-bold text-slate-200 pr-2">${v.vulnerability_name || 'Vulnerability'}</span>
                                    <span class="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded border whitespace-nowrap ${badgeColor}">${v.risk}</span>
                                </div>
                                <span class="text-xs text-slate-400 font-mono mb-2">${v.cve !== 'None' ? v.cve : 'Plugin ID: ' + v.plugin_id} • CVSS: ${v.cvss}</span>
                                <span class="text-xs text-slate-500 line-clamp-2 hover:line-clamp-none cursor-pointer transition-all" title="Click to expand full synopsis">${v.synopsis}</span>
                            </div>
                        `;
                    });
                } else {
                    vulnEmpty.classList.remove('hidden');
                    vulnEmpty.classList.add('flex');
                    vulnEmpty.className = "text-xs text-emerald-400 p-3 bg-emerald-500/10 rounded-xl border border-emerald-500/20 hidden items-center";
                    vulnEmpty.innerHTML = `<svg class="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg> No known vulnerabilities detected for this IP address.`;
                }
            })
            .catch(e => { vulnLoading.innerText = 'Error loading security data.'; });
    } else {
        vulnLoading.style.display = 'none';
        vulnEmpty.classList.remove('hidden');
        vulnEmpty.classList.add('flex');
        vulnEmpty.className = "text-xs text-slate-400 p-3 bg-slate-800/50 rounded-xl border border-slate-700 hidden items-center";
        vulnEmpty.innerHTML = `<svg class="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg> IP Address required for vulnerability mapping.`;
    }

    openModal('detail-modal');
}

// --- USER PROFILE MODAL ---
async function openUserModal(userId) {
    let user = activeUsersCache.find(u => u._id === userId);
    
    if (!user) {
        try {
            const res = await fetch(`/api/v1/users/${encodeURIComponent(userId)}`);
            const payload = await res.json();
            if (payload.success) user = payload.data;
        } catch (e) { console.error("Dynamic user fetch failed:", e); }
    }

    if (!user) {
        alert("Directory profile data could not be found for this user.");
        return;
    }

    document.getElementById('user-modal-title').innerText = user._id;
    document.getElementById('u-modal-domain').innerText = user.domain || 'N/A';
    
    const mfaNode = document.getElementById('u-modal-mfa');
    mfaNode.innerText = user.mfa_active ? "🟢 Enforced (Active)" : "🔴 Vulnerable (Disabled)";
    mfaNode.className = user.mfa_active ? "text-sm font-semibold text-emerald-400" : "text-sm font-semibold text-red-400";
    
    document.getElementById('u-modal-sync').innerText = user.last_sync_timestamp ? new Date(user.last_sync_timestamp).toLocaleString() : 'N/A';
    
    let loginStr = 'Unknown';
    if (user.last_login && user.last_login !== 'Unknown') loginStr = new Date(user.last_login).toLocaleString();
    else if (user.last_password_reset && user.last_password_reset !== 'Unknown') loginStr = `Reset on ${new Date(user.last_password_reset).toLocaleString()}`;
    document.getElementById('u-modal-login').innerText = loginStr;

    openModal('user-modal');

    const devicesList = document.getElementById('u-modal-devices-list');
    const appsList = document.getElementById('u-modal-apps-list');
    document.getElementById('u-modal-devices-loading').style.display = 'block';
    document.getElementById('u-modal-apps-loading').style.display = 'block';
    devicesList.innerHTML = '';
    appsList.innerHTML = '';

    try {
        const devRes = await fetch(`/api/v1/users/${encodeURIComponent(userId)}/devices`);
        const devPayload = await devRes.json();
        document.getElementById('u-modal-devices-loading').style.display = 'none';

        if (devPayload.success && devPayload.data.length > 0) {
            devPayload.data.forEach(device => {
                if (!activeHardwareCache.find(a => a._id === device._id)) activeHardwareCache.push(device);
                
                let vulnBadge = "";
                if (device.vulnerabilities && device.vulnerabilities.length > 0) {
                    let crits = device.vulnerabilities.filter(v => v.risk === 'Critical').length;
                    if (crits > 0) vulnBadge = `<span class="px-2 py-0.5 ml-2 text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/30 rounded animate-pulse">${crits} Critical</span>`;
                }

                devicesList.innerHTML += `
                    <li onclick="closeModal('user-modal'); setTimeout(() => openDeviceModal('${device._id}'), 250);" 
                        class="p-3 bg-slate-800/50 hover:bg-slate-700/80 border border-slate-700 rounded-lg cursor-pointer transition-colors flex justify-between items-center group">
                        <div>
                            <div class="flex items-center">
                                <span class="block text-sm font-bold text-cyan-400 group-hover:text-cyan-300">${device.descriptive_name || 'Unnamed Device'}</span>
                                ${vulnBadge}
                            </div>
                            <span class="block text-xs text-slate-400 mt-1">${device.asset_type || 'Unknown Type'} • S/N: ${(device.serial_number && device.serial_number.length !== 24) ? device.serial_number : 'N/A'}</span>
                        </div>
                        <svg class="w-4 h-4 text-slate-500 group-hover:text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>
                    </li>
                `;
            });
        } else {
            devicesList.innerHTML = `<li class="text-xs text-slate-500 p-2 bg-slate-800/20 rounded border border-slate-700/50">No hardware assigned to this profile.</li>`;
        }

        const appRes = await fetch(`/api/v1/users/${encodeURIComponent(userId)}/apps`);
        const appPayload = await appRes.json();
        document.getElementById('u-modal-apps-loading').style.display = 'none';

        if (appPayload.success && appPayload.data.length > 0) {
            appPayload.data.forEach(app => {
                const scopeCount = app.scopes ? app.scopes.length : 0;
                let identifier = app.client_id || app.app_name;
                
                appsList.innerHTML += `
                    <li onclick="closeModal('user-modal'); setTimeout(() => openAppModal('${identifier}'), 250);" 
                        class="p-3 bg-slate-800/50 hover:bg-slate-700/80 border border-slate-700 rounded-lg cursor-pointer transition-colors flex justify-between items-center group">
                        <div>
                            <span class="block text-sm font-bold text-emerald-400 group-hover:text-emerald-300">${app.app_name || app.name || 'Unknown Application'}</span>
                            <span class="block text-xs text-slate-400">Google Workspace OAuth • ${scopeCount} Active API Scopes</span>
                        </div>
                        <svg class="w-4 h-4 text-slate-500 group-hover:text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>
                    </li>
                `;
            });
        } else {
            appsList.innerHTML = `<li class="text-xs text-slate-500 p-2 bg-slate-800/20 rounded border border-slate-700/50">No enterprise software linked to this profile.</li>`;
        }
    } catch (e) {
        console.error("Failed to load user sub-resources", e);
        document.getElementById('u-modal-devices-loading').innerText = "Connection error while loading devices.";
        document.getElementById('u-modal-apps-loading').innerText = "Connection error while loading applications.";
    }
}

// --- 👉 APP DETAIL MODAL (UPDATED WITH INSTANT FILTERING) ---
async function openAppModal(appId) {
    const app = activeAppsCache.find(a => a.client_id === appId || a.app_name === appId);
    if (!app) return;

    document.getElementById('a-modal-name').innerText = app.app_name || app.name || 'Unknown Software';
    document.getElementById('a-modal-vendor').innerText = app.vendor || 'Third-Party Entity';
    
    // Reset the filter dropdown to "All Users" every time the modal opens
    document.getElementById('app-user-role-filter').value = 'All';

    openModal('app-modal');

    const usersList = document.getElementById('a-modal-users-list');
    const loading = document.getElementById('a-modal-users-loading');
    
    loading.style.display = 'block';
    usersList.innerHTML = '';
    currentAppUsersCache = []; // Clear the old cache

    try {
        const res = await fetch(`/api/v1/apps/${encodeURIComponent(appId)}/users`);
        const payload = await res.json();
        loading.style.display = 'none';

        if (payload.success && payload.data.length > 0) {
            currentAppUsersCache = payload.data; // Store the users in memory
            renderAppUsers(); // Call the renderer to draw them to the screen
        } else {
            usersList.innerHTML = `<li class="text-xs text-slate-500 p-2 bg-slate-800/20 rounded border border-slate-700/50">No users found for this application.</li>`;
        }
    } catch (e) {
        loading.innerText = "Connection error while fetching users.";
    }
}

// 👉 NEW: The instant rendering function that reads the dropdown
function renderAppUsers() {
    const usersList = document.getElementById('a-modal-users-list');
    const filterVal = document.getElementById('app-user-role-filter').value;
    
    usersList.innerHTML = '';
    
    // Filter the cached array instantly
    const filteredUsers = currentAppUsersCache.filter(grant => {
        if (filterVal === 'All') return true;
        const role = (grant.user_profile && grant.user_profile.role) ? grant.user_profile.role : 'User';
        return role === filterVal;
    });

    if (filteredUsers.length === 0) {
        usersList.innerHTML = `<li class="text-xs text-slate-500 p-2 bg-slate-800/20 rounded border border-slate-700/50">No ${filterVal.toLowerCase()} users found.</li>`;
        return;
    }

    filteredUsers.forEach(grant => {
        const email = grant.user_email || 'Unknown User';
        const profile = grant.user_profile || {};
        const role = profile.role || 'User';
        const roleStyle = role === 'Staff' ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' : 'bg-purple-500/10 text-purple-400 border border-purple-500/20';

        usersList.innerHTML += `
            <li onclick="jumpToUserFromApp('${email}')" class="p-3 bg-slate-800/50 hover:bg-slate-700/80 border border-slate-700 rounded-lg cursor-pointer transition-colors flex justify-between items-center group">
                <div>
                    <span class="block text-sm font-bold text-blue-400 group-hover:text-blue-300">${email}</span>
                    <span class="inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-medium ${roleStyle}">${role}</span>
                </div>
                <svg class="w-4 h-4 text-slate-500 group-hover:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>
            </li>
        `;
    });
}

function openModal(modalId) {
    const targetModal = document.getElementById(modalId);
    targetModal.classList.remove('hidden');
    setTimeout(() => { targetModal.firstElementChild.className = targetModal.firstElementChild.className.replace('scale-95', 'scale-100'); }, 10);
}

function closeModal(modalId) {
    const tm = document.getElementById(modalId);
    tm.firstElementChild.className = tm.firstElementChild.className.replace('scale-100', 'scale-95');
    setTimeout(() => { tm.classList.add('hidden'); }, 150);
}

runRefresh();
setInterval(runRefresh, 30000);