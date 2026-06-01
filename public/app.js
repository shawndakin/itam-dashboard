let currentTab = 'executive';
let currentPage = 1;
let totalPages = 1;
let activeHardwareCache = [];
let activeUsersCache = [];
let activeAppsCache = []; 
let currentAppUsersCache = [];
let localSyncSettings = {};

let selectedHardware = [];
let selectedUsers = [];

const infoData = {
    'toxic': { title: 'Toxic Combinations', desc: 'Identifies Tier 1 (Critical) Assets that are assigned to High-Risk Users (Privilege Risk Score 8+) and are currently carrying Critical vulnerabilities. These require immediate patching to prevent high-impact breaches.' },
    'identity': { title: 'Identity Risks', desc: 'Identifies users holding Administrator (Level 1) or Fiduciary (Level 1) authority who currently have Multi-Factor Authentication (MFA) disabled. This represents a severe risk to organizational security.' },
    'shadow': { title: 'Shadow IT Watchlist', desc: 'Identifies unmanaged IP addresses broadcasting on the network that have known vulnerabilities but are completely missing from your ITAM managed asset inventory.' },
    'risk': { title: 'Privilege Risk Score', desc: 'Calculated using The Inversion Formula:<br><br><b>12 - (System Access + Data Class + Fin. Authority)</b><br><br>• <b class="text-red-400">8-9:</b> Critical Impact<br>• <b class="text-orange-400">5-7:</b> Elevated Impact<br>• <b class="text-emerald-400">3-4:</b> Baseline Impact' },
    'sys': { title: 'System Access Level', desc: '• <b>Level 1: Administrator</b> (Full global control)<br>• <b>Level 2: Power User</b> (Advanced operational access)<br>• <b>Level 3: Standard User</b> (Baseline day-to-day access)' },
    'data': { title: 'Data Classification', desc: '• <b>Level 1: CONFIDENTIAL</b> (Protected/Highly Sensitive PII, Financials)<br>• <b>Level 2: CONTROLLED</b> (Internal Use Only)<br>• <b>Level 3: PUBLIC</b> (Directory/Unclassified)' },
    'fin': { title: 'Financial Authority', desc: '• <b>Level 1: Fiduciary</b> (Strategic/High-Value Authority)<br>• <b>Level 2: Operational</b> (Tactical/Departmental Authority)<br>• <b>Level 3: None</b> (Zero Financial Authority)' },
    'telemetry': { title: 'Account Telemetry & Privilege Risk', desc: 'A consolidated view of the user\'s Google Workspace identity status, MFA enforcement, and their calculated Governance, Risk, and Compliance (GRC) privilege profile.' },
    'tier': { title: 'Asset Criticality Tier', desc: 'Maps the potential business impact if the device is compromised:<br><br>• <b class="text-red-400">Tier 1: Critical</b> (High Business Impact)<br>• <b class="text-orange-400">Tier 2: Essential</b> (Moderate Impact)<br>• <b class="text-slate-400">Tier 3: Supporting</b> (Low Impact)' }
};

function showInfo(type) {
    if(infoData[type]) {
        document.getElementById('info-modal-title').innerHTML = infoData[type].title;
        document.getElementById('info-modal-desc').innerHTML = infoData[type].desc;
        openModal('info-modal');
    }
}

function switchTab(targetTab) {
    currentTab = targetTab;
    currentPage = 1;
    selectedHardware = []; 
    selectedUsers = [];
    updateBulkActionBar();
    
    document.getElementById('global-search').value = '';

    const mainFilterBar = document.getElementById('main-filter-bar');
    const paginationFooter = document.getElementById('pagination-footer');
    
    const hwFilters = document.getElementById('hardware-subfilters');
    const userFilters = document.getElementById('users-subfilters');
    const vulnFilters = document.getElementById('vulnerabilities-subfilters');

    if (currentTab === 'executive') {
        mainFilterBar.style.display = 'none';
        paginationFooter.style.display = 'none';
    } else {
        mainFilterBar.style.display = 'flex';
        paginationFooter.style.display = 'flex';
        hwFilters.style.display = currentTab === 'hardware' ? 'flex' : 'none';
        userFilters.style.display = currentTab === 'users' ? 'flex' : 'none';
        vulnFilters.style.display = currentTab === 'vulnerabilities' ? 'flex' : 'none';
    }

    ['executive', 'hardware', 'users', 'apps', 'vulnerabilities'].forEach(tab => {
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

function resetPaginationAndRefresh() { currentPage = 1; runRefresh(); }
function changePage(dir) { if ((dir===-1 && currentPage>1) || (dir===1 && currentPage<totalPages)) { currentPage+=dir; runRefresh(); } }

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

function openSingleHwEdit(id, currentTier) {
    selectedHardware = [id];
    document.getElementById('bulk-hw-count').innerText = "1";
    document.getElementById('bulk-tier').value = currentTier;
    openModal('bulk-hw-modal');
}

function openSingleUserEdit(id, sys, dat, fin) {
    selectedUsers = [id];
    document.getElementById('bulk-user-count').innerText = "1";
    document.getElementById('bulk-access').value = sys;
    document.getElementById('bulk-data').value = dat;
    document.getElementById('bulk-fin').value = fin;
    openModal('bulk-user-modal');
}

async function submitBulkHardware() {
    const tier = document.getElementById('bulk-tier').value;
    try {
        await fetch('/api/v1/assets/bulk-compliance', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: selectedHardware, tier })
        });
        
        let idToRefresh = selectedHardware.length === 1 ? selectedHardware[0] : null;
        closeModal('bulk-hw-modal');
        selectedHardware = []; 
        if(document.getElementById('hw-select-all')) document.getElementById('hw-select-all').checked = false;
        
        runRefresh(); updateBulkActionBar();
        if (idToRefresh) openDeviceModal(idToRefresh);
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
        
        let idToRefresh = selectedUsers.length === 1 ? selectedUsers[0] : null;
        closeModal('bulk-user-modal');
        selectedUsers = []; 
        if(document.getElementById('user-select-all')) document.getElementById('user-select-all').checked = false;
        
        runRefresh(); updateBulkActionBar();
        if (idToRefresh) openUserModal(idToRefresh); 
    } catch(e) {}
}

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

// 👉 NEW: Cron String Parser & UI Builder
function parseCron(cronStr) {
    const parts = cronStr.split(' ');
    if (parts.length !== 5) return { freq: 'daily', min: '0', hr: '2', day: '0' }; 
    const min = parts[0];
    const hr = parts[1];
    const day = parts[4];

    if (hr === '*' && day === '*') return { freq: 'hourly', min, hr: '0', day: '0' };
    if (hr !== '*' && day === '*') return { freq: 'daily', min, hr, day: '0' };
    if (hr !== '*' && day !== '*') return { freq: 'weekly', min, hr, day };
    
    return { freq: 'daily', min: '0', hr: '2', day: '0' }; 
}

function updateCronUI(key) {
    const freq = document.getElementById(`freq-${key}`).value;
    const minSelect = document.getElementById(`min-${key}`);
    const hrSelect = document.getElementById(`hr-${key}`);
    const daySelect = document.getElementById(`day-${key}`);
    
    let hr = hrSelect.value;
    let day = daySelect.value;
    let min = minSelect.value;

    if (freq === 'hourly') {
        hrSelect.classList.add('hidden');
        daySelect.classList.add('hidden');
        hr = '*';
        day = '*';
    } else if (freq === 'daily') {
        hrSelect.classList.remove('hidden');
        daySelect.classList.add('hidden');
        day = '*';
    } else if (freq === 'weekly') {
        hrSelect.classList.remove('hidden');
        daySelect.classList.remove('hidden');
    }

    localSyncSettings[key].cron = `${min} ${hr} * * ${day}`;
}

async function loadSyncSettings() {
    try {
        const res = await fetch('/api/v1/settings/sync');
        const payload = await res.json();
        if (payload.success) {
            localSyncSettings = payload.data;
            renderSyncSettings();
            
            let hasError = false;
            let errorNames = [];
            for(let key in localSyncSettings) {
                if(localSyncSettings[key].status === 'Error') {
                    hasError = true;
                    errorNames.push(localSyncSettings[key].name);
                }
            }
            const banner = document.getElementById('global-error-banner');
            if(hasError) {
                document.getElementById('global-error-text').innerText = `Failed integrations: ${errorNames.join(', ')}. Please check settings for details.`;
                banner.classList.remove('hidden');
            } else {
                banner.classList.add('hidden');
            }
        }
    } catch (e) {}
}

function renderSyncSettings() {
    const container = document.getElementById('settings-scripts-container');
    container.innerHTML = '';
    
    for (const key in localSyncSettings) {
        const script = localSyncSettings[key];
        
        let statusHtml = '';
        if (script.status === 'Running') {
            statusHtml = `<span class="px-2 py-1 bg-blue-500/20 text-blue-400 text-[10px] font-bold rounded flex items-center w-max"><svg class="animate-spin -ml-1 mr-2 h-3 w-3 text-blue-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg> Executing API Pull...</span>`;
        } else if (script.status === 'Success') {
            statusHtml = `<span class="px-2 py-1 bg-emerald-500/20 text-emerald-400 text-[10px] font-bold rounded flex items-center w-max"><svg class="w-3 h-3 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg> Synchronized</span>`;
        } else if (script.status === 'Error') {
            statusHtml = `<span class="px-2 py-1 bg-red-500/20 text-red-400 text-[10px] font-bold rounded flex items-center w-max" title="${script.error_msg}"><svg class="w-3 h-3 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg> Script Failure</span><span class="block text-[9px] text-red-400/70 mt-1 truncate max-w-[150px]" title="${script.error_msg}">${script.error_msg}</span>`;
        } else {
            statusHtml = `<span class="px-2 py-1 bg-slate-700 text-slate-400 text-[10px] font-bold rounded flex items-center w-max">Awaiting Execution</span>`;
        }

        const lastRunStr = script.last_run ? new Date(script.last_run).toLocaleString() : 'Never';

        // 👉 NEW: Dynamic UI Parsing
        const parsed = parseCron(script.cron);
        
        let minOptions = '';
        for(let i=0; i<60; i++) { 
            let val = i.toString();
            minOptions += `<option value="${val}" ${parsed.min === val ? 'selected' : ''}>:${i.toString().padStart(2, '0')}</option>`;
        }

        let hrOptions = '';
        for(let i=0; i<24; i++) {
            let val = i.toString();
            let display = i === 0 ? '12 AM' : i < 12 ? `${i} AM` : i === 12 ? '12 PM' : `${i-12} PM`;
            hrOptions += `<option value="${val}" ${parsed.hr === val ? 'selected' : ''}>${display}</option>`;
        }

        const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        let dayOptions = '';
        days.forEach((d, i) => {
            let val = i.toString();
            dayOptions += `<option value="${val}" ${parsed.day === val ? 'selected' : ''}>${d}</option>`;
        });

        const hrHidden = parsed.freq === 'hourly' ? 'hidden' : '';
        const dayHidden = parsed.freq !== 'weekly' ? 'hidden' : '';

        const uiControls = `
            <div class="flex space-x-1 w-full">
                <select id="freq-${key}" onchange="updateCronUI('${key}')" class="bg-slate-900 text-slate-200 text-[10px] rounded px-1 py-1 border border-slate-700 focus:outline-none focus:border-cyan-500 cursor-pointer">
                    <option value="hourly" ${parsed.freq === 'hourly' ? 'selected' : ''}>Hourly</option>
                    <option value="daily" ${parsed.freq === 'daily' ? 'selected' : ''}>Daily</option>
                    <option value="weekly" ${parsed.freq === 'weekly' ? 'selected' : ''}>Weekly</option>
                </select>
                <select id="day-${key}" onchange="updateCronUI('${key}')" class="${dayHidden} bg-slate-900 text-slate-200 text-[10px] rounded px-1 py-1 border border-slate-700 focus:outline-none focus:border-cyan-500 cursor-pointer">
                    ${dayOptions}
                </select>
                <select id="hr-${key}" onchange="updateCronUI('${key}')" class="${hrHidden} bg-slate-900 text-slate-200 text-[10px] rounded px-1 py-1 border border-slate-700 focus:outline-none focus:border-cyan-500 cursor-pointer">
                    ${hrOptions}
                </select>
                <select id="min-${key}" onchange="updateCronUI('${key}')" class="bg-slate-900 text-slate-200 text-[10px] rounded px-1 py-1 border border-slate-700 focus:outline-none focus:border-cyan-500 cursor-pointer">
                    ${minOptions}
                </select>
            </div>
        `;

        container.innerHTML += `
            <div class="grid grid-cols-12 gap-4 items-center bg-slate-900/40 border border-slate-800 p-3 rounded-lg hover:border-slate-700 transition-colors">
                <div class="col-span-3">
                    <span class="block text-sm font-bold text-cyan-400">${script.name}</span>
                    <span class="block text-[10px] text-slate-500 font-mono mt-0.5">${script.filename}</span>
                </div>
                <div class="col-span-1 flex justify-center">
                    <div class="relative inline-block w-8 mr-2 align-middle select-none transition duration-200 ease-in">
                        <input type="checkbox" id="toggle-${key}" class="toggle-checkbox absolute block w-4 h-4 rounded-full bg-white border-4 appearance-none cursor-pointer" ${script.enabled ? 'checked' : ''} onchange="updateLocalSetting('${key}', 'enabled', this.checked)"/>
                        <label for="toggle-${key}" class="toggle-label block overflow-hidden h-4 rounded-full bg-slate-700 cursor-pointer"></label>
                    </div>
                </div>
                <div class="col-span-4 pl-2">
                    ${uiControls}
                </div>
                <div class="col-span-2">
                    ${statusHtml}
                    <span class="block text-[9px] text-slate-500 mt-1 uppercase tracking-wider">Last: ${lastRunStr}</span>
                </div>
                <div class="col-span-2 text-right">
                    <button onclick="forceSync('${key}')" class="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 border border-slate-600 text-white rounded text-[10px] font-bold uppercase tracking-wider transition-colors ${script.status === 'Running' ? 'opacity-50 cursor-not-allowed' : ''}" ${script.status === 'Running' ? 'disabled' : ''}>Force Sync</button>
                </div>
            </div>
        `;
    }
}

function updateLocalSetting(key, field, value) {
    if(localSyncSettings[key]) localSyncSettings[key][field] = value;
}

async function saveSyncSettings() {
    try {
        await fetch('/api/v1/settings/sync', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(localSyncSettings)
        });
        closeModal('settings-modal');
        loadSyncSettings(); 
    } catch(e) { alert("Failed to save settings."); }
}

async function forceSync(key) {
    if(!confirm(`Are you sure you want to manually trigger the ${localSyncSettings[key].name} integration script now?`)) return;
    try {
        await fetch(`/api/v1/settings/sync/force/${key}`, { method: 'POST' });
        setTimeout(() => { loadSyncSettings(); }, 500);
    } catch(e) {}
}

async function runRefresh() {
    try {
        document.getElementById('status-badge').innerText = "Pipeline Active";
        document.getElementById('status-badge').className = "px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";

        loadSyncSettings();

        const sumRes = await fetch('/api/v1/dashboard/summary');
        const summary = await sumRes.json();
        if (summary.success) {
            document.getElementById('stat-total').innerText = summary.metrics.total_tracked_assets.toLocaleString();
            document.getElementById('stat-online').innerText = summary.metrics.online_assets_count.toLocaleString();
            document.getElementById('stat-users').innerText = summary.metrics.total_managed_users.toLocaleString();
            document.getElementById('sync-clock').innerText = `Last Refreshed: ${new Date().toLocaleTimeString()}`;
        }

        const searchVal = document.getElementById('global-search').value;
        const limitFilterEl = document.getElementById('limit-filter');
        const limit = limitFilterEl ? limitFilterEl.value : 15; 

        if (currentTab === 'executive') {
            const res = await fetch('/api/v1/dashboard/executive');
            const payload = await res.json();
            
            if (payload.success) {
                const data = payload.data;
                document.getElementById('exec-toxic-count').innerText = data.toxic_assets.length;
                document.getElementById('exec-mfa-count').innerText = data.mfa_violations.length;
                document.getElementById('exec-rogue-count').innerText = data.rogue_devices.length;

                const toxicList = document.getElementById('exec-toxic-list');
                if (data.toxic_assets.length === 0) {
                    toxicList.innerHTML = '<li class="text-xs text-emerald-400 bg-emerald-900/10 border border-emerald-500/20 p-3 rounded-lg italic">No toxic combinations detected. Great job.</li>';
                } else {
                    toxicList.innerHTML = data.toxic_assets.map(a => {
                        let crits = a.vulns.filter(v => v.risk === 'Critical').length;
                        return `
                        <li onclick="openDeviceModal('${a._id}')" class="p-3 bg-red-900/10 border border-red-500/20 rounded-lg cursor-pointer hover:bg-red-900/20 flex justify-between items-center group transition-colors">
                            <div>
                                <span class="block text-sm font-bold text-red-400">${a.descriptive_name || 'Unnamed Device'}</span>
                                <span class="block text-xs text-slate-400 mt-1">Custodian Risk: ${a.user_risk_score} • IP: ${a.ip_address}</span>
                            </div>
                            <span class="px-2 py-1 bg-red-500/20 text-red-400 text-[10px] font-bold rounded animate-pulse">${crits} Critical Vulns</span>
                        </li>`;
                    }).join('');
                }

                const mfaList = document.getElementById('exec-mfa-list');
                if (data.mfa_violations.length === 0) {
                    mfaList.innerHTML = '<li class="text-xs text-emerald-400 bg-emerald-900/10 border border-emerald-500/20 p-3 rounded-lg italic">No high-privilege MFA violations detected.</li>';
                } else {
                    mfaList.innerHTML = data.mfa_violations.map(u => {
                        let comp = u.compliance_framework || {};
                        let sys = comp.system_access || 3;
                        let fin = comp.financial_authority || 3;
                        let riskStr = [];
                        if (sys === 1) riskStr.push("Admin Access");
                        if (fin === 1) riskStr.push("Fiduciary Auth");
                        
                        return `
                        <li onclick="openUserModal('${u._id}')" class="p-3 bg-orange-900/10 border border-orange-500/20 rounded-lg cursor-pointer hover:bg-orange-900/20 flex justify-between items-center group transition-colors">
                            <div>
                                <span class="block text-sm font-bold text-orange-400">${u._id}</span>
                                <span class="block text-[10px] text-slate-400 uppercase tracking-wider mt-1 font-bold">${riskStr.join(" + ")}</span>
                            </div>
                            <span class="px-2 py-1 bg-orange-500/20 text-orange-400 text-[10px] font-bold rounded">MFA Disabled</span>
                        </li>`;
                    }).join('');
                }

                const rogueList = document.getElementById('exec-rogue-list');
                if (data.rogue_devices.length === 0) {
                    rogueList.innerHTML = '<li class="text-xs text-emerald-400 bg-emerald-900/10 border border-emerald-500/20 p-3 rounded-lg italic">No unmanaged network devices detected.</li>';
                } else {
                    rogueList.innerHTML = data.rogue_devices.slice(0,10).map(r => {
                        return `
                        <li class="p-3 bg-yellow-900/10 border border-yellow-500/20 rounded-lg flex justify-between items-center group">
                            <div>
                                <span class="block text-sm font-mono font-bold text-yellow-400">${r._id}</span>
                                <span class="block text-[10px] text-slate-400 uppercase tracking-wider mt-1">Carrying ${r.vulnCount} total vulnerabilities</span>
                            </div>
                            <button onclick="jumpToPromoteRogue('${r._id}')" class="px-2 py-1 bg-cyan-500/20 text-cyan-400 hover:bg-cyan-500/40 rounded text-[10px] border border-cyan-500/30 font-bold uppercase transition-colors opacity-0 group-hover:opacity-100 flex items-center">
                                Promote to Managed <svg class="w-3 h-3 ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg>
                            </button>
                        </li>`;
                    }).join('');
                }
            }
        }
        else if (currentTab === 'hardware') {
            let url = `/api/v1/assets?page=${currentPage}&limit=${limit}`;
            
            const typeFilter = document.getElementById('type-filter');
            if (typeFilter && typeFilter.value !== 'All') url += `&asset_type=${encodeURIComponent(typeFilter.value)}`;
            
            const assignFilter = document.getElementById('assignment-filter');
            if (assignFilter && assignFilter.value !== 'All') url += `&custodian_role=${encodeURIComponent(assignFilter.value)}`;

            if (searchVal) url += `&search=${encodeURIComponent(searchVal.trim())}`;

            const res = await fetch(url);
            const payload = await res.json();
            
            if (payload.success && Array.isArray(payload.data)) {
                activeHardwareCache = payload.data;
                const tbody = document.getElementById('table-hardware-body');
                tbody.innerHTML = payload.data.length === 0 ? `<tr><td colspan="8" class="p-8 text-center text-slate-500">No matching assets found.</td></tr>` : '';
                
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

                    let comp = item.compliance_framework || {};
                    let tier = comp.tier || 3;
                    let tierBadge = tier === 1 ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/30">Tier 1 Critical</span>`
                                  : tier === 2 ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">Tier 2 Essential</span>`
                                  : `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-700 text-slate-400 border border-slate-600">Tier 3 Supporting</span>`;

                    let nameDisplay = item.descriptive_name || 'N/A';
                    if (item.source === 'manual') nameDisplay += ` <span title="Manually Entered Asset" class="ml-1 text-[10px] bg-slate-700 px-1 py-0.5 rounded border border-slate-600">✋</span>`;

                    tbody.innerHTML += `
                        <tr class="hover:bg-slate-700/40 border-l-2 border-transparent hover:border-cyan-400 transition-all duration-150 cursor-pointer" onclick="openDeviceModal('${item._id}')">
                            <td class="p-4 w-10" onclick="event.stopPropagation()"><input type="checkbox" class="hardware-checkbox w-4 h-4 rounded bg-slate-900 border-slate-700 cursor-pointer" value="${item._id}" onchange="toggleRow('hardware', '${item._id}')" ${selectedHardware.includes(item._id)?'checked':''}></td>
                            <td class="p-4 font-semibold text-slate-100 flex items-center">${nameDisplay}</td>
                            <td class="p-4 text-emerald-400 text-sm font-medium">${custodian}</td>
                            <td class="p-4">${tierBadge}</td>
                            <td class="p-4 text-slate-300">${item.asset_type || 'Unclassified'}</td>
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
            const mfaFilterEl = document.getElementById('mfa-filter');
            const selectedMfa = mfaFilterEl ? mfaFilterEl.value : 'All'; 
            
            let url = `/api/v1/users?page=${currentPage}&limit=${limit}&role=${selectedRole}&mfa=${selectedMfa}`;
            if (searchVal) url += `&search=${encodeURIComponent(searchVal.trim())}`;

            const res = await fetch(url);
            const payload = await res.json();
            if (payload.success && Array.isArray(payload.data)) {
                activeUsersCache = payload.data; 
                const tbody = document.getElementById('table-users-body');
                tbody.innerHTML = payload.data.length === 0 ? `<tr><td colspan="6" class="p-8 text-center text-slate-500">No matching directory rows found.</td></tr>` : '';
                
                payload.data.forEach(user => {
                    let comp = user.compliance_framework || {};
                    let sys = comp.system_access || 3; 
                    let dat = comp.data_classification || 1; 
                    let fin = comp.financial_authority || 3;
                    let score = 12 - (sys + dat + fin);
                    
                    let riskBadge = score >= 8 ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/30">Risk: ${score} (Critical)</span>`
                                  : score >= 5 ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">Risk: ${score} (Elevated)</span>`
                                  : `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">Risk: ${score} (Baseline)</span>`;

                    tbody.innerHTML += `
                        <tr class="hover:bg-slate-700/40 border-l-2 border-transparent hover:border-blue-400 transition-all duration-150 cursor-pointer" onclick="openUserModal('${user._id}')">
                            <td class="p-4 w-10" onclick="event.stopPropagation()"><input type="checkbox" class="users-checkbox w-4 h-4 rounded bg-slate-900 border-slate-700 cursor-pointer" value="${user._id}" onchange="toggleRow('users', '${user._id}')" ${selectedUsers.includes(user._id)?'checked':''}></td>
                            <td class="p-4 font-semibold text-slate-200 select-all">${user._id}</td>
                            <td class="p-4">${riskBadge}</td>
                            <td class="p-4"><span class="px-2 py-0.5 rounded text-xs font-medium ${user.role==='Staff'?'bg-blue-500/10 text-blue-400':'bg-purple-500/10 text-purple-400'}">${user.role || 'User'}</span></td>
                            <td class="p-4 text-xs font-medium">${user.mfa_active ? '🟢 Active' : '🔴 Disabled'}</td>
                            <td class="p-4 text-cyan-400 font-semibold text-xs">${user.total_authorized_apps || 0} Apps</td>
                        </tr>`;
                });
                renderPaginationInfo(payload.pagination);
            }
        } 
        else if (currentTab === 'apps') {
            let url = `/api/v1/apps?page=${currentPage}&limit=${limit}`;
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
        else if (currentTab === 'vulnerabilities') {
            const riskLevel = document.getElementById('risk-filter').value;
            let url = `/api/v1/vulnerabilities/grouped?page=${currentPage}&limit=${limit}&risk=${riskLevel}`;
            if (searchVal) url += `&search=${encodeURIComponent(searchVal.trim())}`;

            const res = await fetch(url);
            const payload = await res.json();
            
            if (payload.success && Array.isArray(payload.data)) {
                const tbody = document.getElementById('table-vulnerabilities-body');
                tbody.innerHTML = payload.data.length === 0 ? `<tr><td colspan="4" class="p-8 text-center text-slate-500">No matching threats found.</td></tr>` : '';
                
                payload.data.forEach(vuln => {
                    let badgeColor = "bg-slate-700 text-slate-300 border-slate-600";
                    let riskName = vuln.risk;
                    
                    if (vuln.risk === 'Critical') badgeColor = "bg-red-500/20 text-red-400 border-red-500/30 font-extrabold";
                    else if (vuln.risk === 'High') badgeColor = "bg-orange-500/20 text-orange-400 border-orange-500/30 font-bold";
                    else if (vuln.risk === 'Medium') badgeColor = "bg-yellow-500/20 text-yellow-400 border-yellow-500/30 font-bold";
                    
                    tbody.innerHTML += `
                        <tr class="hover:bg-slate-700/40 cursor-pointer border-l-2 border-transparent hover:border-red-400 transition-all duration-150" onclick="openVulnDetailModal('${vuln._id}')">
                            <td class="p-4">
                                <span class="block font-bold text-slate-200">${vuln.vulnerability_name}</span>
                                <span class="block text-xs font-mono text-slate-400 mt-1">${vuln.cve !== 'None' ? vuln.cve : 'Plugin ID: ' + vuln._id}</span>
                            </td>
                            <td class="p-4">
                                <span class="px-2 py-1 text-[10px] uppercase tracking-wider rounded border ${badgeColor}">${riskName}</span>
                                <span class="block text-xs font-mono text-slate-400 mt-2">CVSS: ${vuln.cvss}</span>
                            </td>
                            <td class="p-4 text-xs text-slate-400 leading-relaxed line-clamp-2">${vuln.synopsis}</td>
                            <td class="p-4">
                                <span class="font-bold text-sm text-red-400">${vuln.host_count}</span> <span class="text-xs text-slate-500">IPs Affected</span>
                            </td>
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

function jumpToUser(userId) { closeModal('detail-modal'); setTimeout(() => { openUserModal(userId); }, 250); }
function jumpToUserFromApp(userId) { closeModal('app-modal'); setTimeout(() => { openUserModal(userId); }, 250); }
function jumpToDeviceFromVuln(assetId) { closeModal('vuln-modal'); setTimeout(() => { openDeviceModal(assetId); }, 250); }
function jumpToVulnFromDevice(pluginId) { closeModal('detail-modal'); setTimeout(() => { openVulnDetailModal(pluginId); }, 250); }
function jumpToPromoteRogue(ip) { closeModal('vuln-modal'); setTimeout(() => { openAddAssetModal(ip); }, 250); }

function openAddAssetModal(prefillIp = '') {
    document.getElementById('add-name').value = ''; document.getElementById('add-ip').value = prefillIp;
    document.getElementById('add-mac').value = ''; document.getElementById('add-type').value = 'Unclassified';
    document.getElementById('add-custodian').value = ''; document.getElementById('add-sn').value = '';
    document.getElementById('add-model').value = ''; document.getElementById('add-os').value = '';
    openModal('add-asset-modal');
}

async function saveAsset(event) {
    event.preventDefault();
    const payload = {
        descriptive_name: document.getElementById('add-name').value, ip_address: document.getElementById('add-ip').value,
        mac_address: document.getElementById('add-mac').value, asset_type: document.getElementById('add-type').value,
        asset_custodian: document.getElementById('add-custodian').value, serial_number: document.getElementById('add-sn').value,
        model: document.getElementById('add-model').value, os: document.getElementById('add-os').value
    };
    try {
        const res = await fetch('/api/v1/assets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if ((await res.json()).success) { closeModal('add-asset-modal'); runRefresh(); }
    } catch(e) { alert("Network error."); }
}

async function deleteAsset(assetId) {
    if (!confirm("Are you sure you want to permanently delete this manual asset?")) return;
    try {
        const res = await fetch(`/api/v1/assets/${encodeURIComponent(assetId)}`, { method: 'DELETE' });
        if ((await res.json()).success) { closeModal('detail-modal'); runRefresh(); }
    } catch(e) { alert("Network error."); }
}

async function uploadNessusData() {
    const fileInput = document.getElementById('nessus-file');
    const statusDiv = document.getElementById('upload-status');
    if (!fileInput.files[0]) { statusDiv.innerText = '❌ Select CSV first.'; return; }
    const formData = new FormData(); formData.append('nessus_csv', fileInput.files[0]);
    statusDiv.innerText = '⏳ Processing...';
    try {
        const res = await fetch('/api/v1/upload/nessus', { method: 'POST', body: formData });
        const p = await res.json();
        if (p.success) { statusDiv.innerText = `✅ ${p.message}`; fileInput.value = ''; runRefresh(); }
    } catch (e) { statusDiv.innerText = `❌ Failed.`; }
}

async function purgeNessusData() {
    if(!confirm("Are you sure you want to delete all Vulnerability data?")) return;
    const statusDiv = document.getElementById('upload-status');
    try {
        const res = await fetch('/api/v1/vulnerabilities', { method: 'DELETE' });
        if ((await res.json()).success) { statusDiv.innerText = `✅ Purged.`; runRefresh(); }
    } catch(e) {}
}

async function openDeviceModal(assetId) {
    let asset = activeHardwareCache.find(item => item._id === assetId);
    if (!asset) {
        try {
            const res = await fetch(`/api/v1/assets/${encodeURIComponent(assetId)}`);
            const payload = await res.json();
            if (payload.success) asset = payload.data;
        } catch(e) {}
    }
    if (!asset) return alert("Hardware details could not be found.");

    document.getElementById('modal-title').innerText = asset.descriptive_name || 'Asset Specifications';
    
    let hwComp = asset.compliance_framework || {};
    let hwTier = hwComp.tier || 3;
    let hwTierBadge = hwTier === 1 ? `<span class="px-2 py-0.5 rounded text-xs font-bold bg-red-500/20 text-red-400 border border-red-500/30">Tier 1 Critical</span>`
                  : hwTier === 2 ? `<span class="px-2 py-0.5 rounded text-xs font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">Tier 2 Essential</span>`
                  : `<span class="px-2 py-0.5 rounded text-xs font-bold bg-slate-700 text-slate-400 border border-slate-600">Tier 3 Supporting</span>`;
    
    document.getElementById('modal-hw-tier').innerHTML = hwTierBadge;
    document.getElementById('hw-modify-tier-btn').onclick = () => openSingleHwEdit(asset._id, hwTier);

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
    const riskBox = document.getElementById('modal-cust-risk-box');
    
    if (asset.custodian_profile && asset.custodian_profile._id) {
        const profile = asset.custodian_profile;
        document.getElementById('modal-os').innerText += ` [Class: ${profile.role || 'User'}]`;
        custodianNode.innerHTML = `<span onclick="jumpToUser('${profile._id}')" class="text-sm font-semibold text-cyan-400 cursor-pointer hover:text-cyan-300 hover:underline transition-all flex items-center">${custodianLabel} <svg class="w-4 h-4 ml-1.5 opacity-80" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"></path></svg></span>`;
        
        let comp = profile.compliance_framework || {};
        let sys = comp.system_access || 3; 
        let dat = comp.data_classification || 1; 
        let fin = comp.financial_authority || 3;
        let score = 12 - (sys + dat + fin);
        
        document.getElementById('modal-cust-risk').innerText = score >= 8 ? `${score} (Critical)` : score >= 5 ? `${score} (Elevated)` : `${score} (Baseline)`;
        document.getElementById('modal-cust-risk').className = score >= 8 ? "text-sm font-bold text-red-400" : score >= 5 ? "text-sm font-bold text-orange-400" : "text-sm font-bold text-emerald-400";
        
        document.getElementById('modal-cust-sys').innerText = sys === 1 ? 'Administrator' : sys === 2 ? 'Power User' : 'Standard User';
        document.getElementById('modal-cust-data').innerText = dat === 1 ? 'Confidential' : dat === 2 ? 'Controlled' : 'Public';
        document.getElementById('modal-cust-fin').innerText = fin === 1 ? 'Fiduciary' : fin === 2 ? 'Operational' : 'None';
        riskBox.classList.remove('hidden');

        box1.classList.add('hidden'); box2.classList.add('hidden');
    } else {
        custodianNode.className = "text-sm font-semibold text-emerald-400";
        custodianNode.innerHTML = `<span>${custodianLabel}</span>`;
        riskBox.classList.add('hidden');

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

    const delBtn = document.getElementById('delete-device-btn');
    if (asset.source === 'manual') { delBtn.classList.remove('hidden'); delBtn.onclick = () => deleteAsset(asset._id); } else { delBtn.classList.add('hidden'); }

    const vulnLoading = document.getElementById('modal-vuln-loading');
    const vulnContainer = document.getElementById('modal-vuln-container');
    const vulnEmpty = document.getElementById('modal-vuln-empty');
    
    vulnLoading.style.display = 'block'; vulnContainer.innerHTML = ''; vulnContainer.classList.add('hidden'); vulnEmpty.classList.add('hidden'); vulnEmpty.classList.remove('flex');

    if (asset.ip_address && asset.ip_address !== 'N/A') {
        fetch(`/api/v1/vulnerabilities/${encodeURIComponent(asset.ip_address)}`).then(res => res.json()).then(vulnPayload => {
            vulnLoading.style.display = 'none';
            if (vulnPayload.success && vulnPayload.data.length > 0) {
                vulnContainer.classList.remove('hidden');
                vulnPayload.data.sort((a, b) => b.cvss - a.cvss).forEach(v => {
                    let badgeColor = "bg-slate-700 text-slate-300 border-slate-600";
                    if (v.risk === 'Critical') badgeColor = "bg-red-500/20 text-red-400 border-red-500/30";
                    else if (v.risk === 'High') badgeColor = "bg-orange-500/20 text-orange-400 border-orange-500/30";
                    else if (v.risk === 'Medium') badgeColor = "bg-yellow-500/20 text-yellow-400 border-yellow-500/30";
                    
                    vulnContainer.innerHTML += `
                        <div onclick="jumpToVulnFromDevice('${v.plugin_id}')" class="p-3 bg-slate-900/40 hover:bg-slate-800/80 rounded-xl border border-slate-800 flex flex-col cursor-pointer transition-colors group">
                            <div class="flex justify-between items-start mb-1">
                                <span class="text-sm font-bold text-slate-200 group-hover:text-red-400 transition-colors pr-2 flex items-center">
                                    ${v.vulnerability_name || 'Vulnerability'}
                                    <svg class="w-3.5 h-3.5 ml-1.5 opacity-0 group-hover:opacity-100 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"></path></svg>
                                </span>
                                <span class="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded border whitespace-nowrap ${badgeColor}">${v.risk}</span>
                            </div>
                            <span class="text-xs text-slate-400 font-mono mb-2">${v.cve !== 'None' ? v.cve : 'Plugin ID: ' + v.plugin_id} • CVSS: ${v.cvss}</span>
                            <span class="text-xs text-slate-500 line-clamp-2 hover:line-clamp-none transition-all">${v.synopsis}</span>
                        </div>
                    `;
                });
            } else {
                vulnEmpty.classList.remove('hidden'); vulnEmpty.classList.add('flex');
                vulnEmpty.innerHTML = `<svg class="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg> No known vulnerabilities detected for this IP address.`;
            }
        }).catch(e => { vulnLoading.innerText = 'Error loading security data.'; });
    } else {
        vulnLoading.style.display = 'none'; vulnEmpty.classList.remove('hidden'); vulnEmpty.classList.add('flex');
        vulnEmpty.innerHTML = `<svg class="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg> IP Address required for vulnerability mapping.`;
    }
    openModal('detail-modal');
}

async function openUserModal(userId) {
    let user = activeUsersCache.find(u => u._id === userId);
    if (!user) {
        try {
            const res = await fetch(`/api/v1/users/${encodeURIComponent(userId)}`);
            const payload = await res.json();
            if (payload.success) user = payload.data;
        } catch (e) { }
    }
    if (!user) return alert("Directory profile data could not be found for this user.");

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

    let comp = user.compliance_framework || {};
    let sys = comp.system_access || 3; 
    let dat = comp.data_classification || 1; 
    let fin = comp.financial_authority || 3;
    let score = 12 - (sys + dat + fin);
    
    document.getElementById('u-modal-risk').innerText = score >= 8 ? `${score} (Critical)` : score >= 5 ? `${score} (Elevated)` : `${score} (Baseline)`;
    document.getElementById('u-modal-risk').className = score >= 8 ? "text-sm font-bold text-red-400" : score >= 5 ? "text-sm font-bold text-orange-400" : "text-sm font-bold text-emerald-400";
    
    document.getElementById('u-modal-sys').innerText = sys === 1 ? 'Administrator' : sys === 2 ? 'Power User' : 'Standard User';
    document.getElementById('u-modal-data').innerText = dat === 1 ? 'Confidential' : dat === 2 ? 'Controlled' : 'Public';
    document.getElementById('u-modal-fin').innerText = fin === 1 ? 'Fiduciary' : fin === 2 ? 'Operational' : 'None';
    
    document.getElementById('user-modify-risk-btn').onclick = () => openSingleUserEdit(user._id, sys, dat, fin);

    openModal('user-modal');

    const devicesList = document.getElementById('u-modal-devices-list');
    const appsList = document.getElementById('u-modal-apps-list');
    document.getElementById('u-modal-devices-loading').style.display = 'block'; document.getElementById('u-modal-apps-loading').style.display = 'block';
    devicesList.innerHTML = ''; appsList.innerHTML = '';

    try {
        const devRes = await fetch(`/api/v1/users/${encodeURIComponent(userId)}/devices`);
        const devPayload = await devRes.json();
        document.getElementById('u-modal-devices-loading').style.display = 'none';

        if (devPayload.success && devPayload.data.length > 0) {
            devPayload.data.forEach(device => {
                let vulnBadge = "";
                if (device.vulnerabilities && device.vulnerabilities.length > 0) {
                    let crits = device.vulnerabilities.filter(v => v.risk === 'Critical').length;
                    if (crits > 0) vulnBadge = `<span class="px-2 py-0.5 ml-2 text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/30 rounded animate-pulse">${crits} Critical</span>`;
                }

                let devComp = device.compliance_framework || {};
                let dTier = devComp.tier || 3;
                let tierClass = dTier === 1 ? 'bg-red-900/10 hover:bg-red-900/20 border-red-500/30' : 
                                dTier === 2 ? 'bg-orange-900/10 hover:bg-orange-900/20 border-orange-500/30' : 
                                'bg-slate-800/50 hover:bg-slate-700/80 border-slate-700';
                
                let tierLabel = dTier === 1 ? '<span class="px-1.5 py-0.5 ml-2 text-[9px] font-bold bg-red-500/20 text-red-400 border border-red-500/30 rounded uppercase">Tier 1 Critical</span>' :
                                dTier === 2 ? '<span class="px-1.5 py-0.5 ml-2 text-[9px] font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 rounded uppercase">Tier 2 Essential</span>' :
                                '<span class="px-1.5 py-0.5 ml-2 text-[9px] font-bold bg-slate-700 text-slate-400 border border-slate-600 rounded uppercase">Tier 3</span>';

                devicesList.innerHTML += `
                    <li onclick="closeModal('user-modal'); setTimeout(() => openDeviceModal('${device._id}'), 250);" class="p-3 ${tierClass} rounded-lg cursor-pointer transition-colors flex justify-between items-center group border">
                        <div>
                            <div class="flex items-center"><span class="block text-sm font-bold text-cyan-400 group-hover:text-cyan-300">${device.descriptive_name || 'Unnamed Device'}</span>${tierLabel}${vulnBadge}</div>
                            <span class="block text-xs text-slate-400 mt-1">${device.asset_type || 'Unknown Type'} • S/N: ${(device.serial_number && device.serial_number.length !== 24) ? device.serial_number : 'N/A'}</span>
                        </div>
                        <svg class="w-4 h-4 text-slate-500 group-hover:text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>
                    </li>`;
            });
        } else { devicesList.innerHTML = `<li class="text-xs text-slate-500 p-2 bg-slate-800/20 rounded border border-slate-700/50">No hardware assigned to this profile.</li>`; }

        const appRes = await fetch(`/api/v1/users/${encodeURIComponent(userId)}/apps`);
        const appPayload = await appRes.json();
        document.getElementById('u-modal-apps-loading').style.display = 'none';

        if (appPayload.success && appPayload.data.length > 0) {
            appPayload.data.forEach(app => {
                let identifier = app.client_id || app.app_name;
                appsList.innerHTML += `
                    <li onclick="closeModal('user-modal'); setTimeout(() => openAppModal('${identifier}'), 250);" class="p-3 bg-slate-800/50 hover:bg-slate-700/80 border border-slate-700 rounded-lg cursor-pointer transition-colors flex justify-between items-center group">
                        <div>
                            <span class="block text-sm font-bold text-emerald-400 group-hover:text-emerald-300">${app.app_name || app.name || 'Unknown Application'}</span>
                            <span class="block text-xs text-slate-400">Google Workspace OAuth • ${(app.scopes?app.scopes.length:0)} Active API Scopes</span>
                        </div>
                        <svg class="w-4 h-4 text-slate-500 group-hover:text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>
                    </li>`;
            });
        } else { appsList.innerHTML = `<li class="text-xs text-slate-500 p-2 bg-slate-800/20 rounded border border-slate-700/50">No enterprise software linked to this profile.</li>`; }
    } catch (e) { }
}

async function openAppModal(appId) {
    const app = activeAppsCache.find(a => a.client_id === appId || a.app_name === appId);
    if (!app) return;
    document.getElementById('a-modal-name').innerText = app.app_name || app.name || 'Unknown Software';
    document.getElementById('a-modal-vendor').innerText = app.vendor || 'Third-Party Entity';
    document.getElementById('app-user-role-filter').value = 'All';
    openModal('app-modal');

    const usersList = document.getElementById('a-modal-users-list');
    const loading = document.getElementById('a-modal-users-loading');
    loading.style.display = 'block'; usersList.innerHTML = ''; currentAppUsersCache = [];

    try {
        const res = await fetch(`/api/v1/apps/${encodeURIComponent(appId)}/users`);
        const payload = await res.json();
        loading.style.display = 'none';

        if (payload.success && payload.data.length > 0) {
            currentAppUsersCache = payload.data; renderAppUsers();
        } else { usersList.innerHTML = `<li class="text-xs text-slate-500 p-2 bg-slate-800/20 rounded border border-slate-700/50">No users found for this application.</li>`; }
    } catch (e) { loading.innerText = "Connection error while fetching users."; }
}

function renderAppUsers() {
    const usersList = document.getElementById('a-modal-users-list');
    const filterVal = document.getElementById('app-user-role-filter').value;
    usersList.innerHTML = '';
    
    const filteredUsers = currentAppUsersCache.filter(grant => {
        if (filterVal === 'All') return true;
        const role = (grant.user_profile && grant.user_profile.role) ? grant.user_profile.role : 'User';
        return role === filterVal;
    });

    if (filteredUsers.length === 0) {
        usersList.innerHTML = `<li class="text-xs text-slate-500 p-2 bg-slate-800/20 rounded border border-slate-700/50">No ${filterVal.toLowerCase()} users found.</li>`; return;
    }

    filteredUsers.forEach(grant => {
        const email = grant.user_email || 'Unknown User';
        const role = (grant.user_profile && grant.user_profile.role) ? grant.user_profile.role : 'User';
        const roleStyle = role === 'Staff' ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' : 'bg-purple-500/10 text-purple-400 border border-purple-500/20';

        usersList.innerHTML += `
            <li onclick="jumpToUserFromApp('${email}')" class="p-3 bg-slate-800/50 hover:bg-slate-700/80 border border-slate-700 rounded-lg cursor-pointer transition-colors flex justify-between items-center group">
                <div>
                    <span class="block text-sm font-bold text-blue-400 group-hover:text-blue-300">${email}</span>
                    <span class="inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-medium ${roleStyle}">${role}</span>
                </div>
                <svg class="w-4 h-4 text-slate-500 group-hover:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>
            </li>`;
    });
}

async function openVulnDetailModal(pluginId) {
    openModal('vuln-modal');
    document.getElementById('v-modal-name').innerText = "Loading Threat Data...";
    document.getElementById('v-modal-cve').innerText = `Plugin ID: ${pluginId}`;
    
    document.getElementById('v-modal-managed-list').innerHTML = `<li class="text-xs text-slate-500 italic">Scanning network...</li>`;
    document.getElementById('v-modal-rogue-list').innerHTML = `<li class="text-xs text-slate-500 italic">Scanning network...</li>`;

    try {
        const res = await fetch(`/api/v1/vulnerabilities/plugin/${encodeURIComponent(pluginId)}`);
        const payload = await res.json();
        
        if (payload.success && payload.data.length > 0) {
            const threat = payload.data[0]; 
            let badgeColor = threat.risk === 'Critical' ? "text-red-400" : threat.risk === 'High' ? "text-orange-400" : "text-yellow-400";

            document.getElementById('v-modal-name').innerText = threat.vulnerability_name || 'Unknown Threat';
            document.getElementById('v-modal-name').className = `text-xl font-bold ${badgeColor}`;
            document.getElementById('v-modal-cve').innerText = threat.cve !== 'None' ? `CVE: ${threat.cve} (Plugin: ${pluginId})` : `Plugin ID: ${pluginId}`;
            document.getElementById('v-modal-risk').innerText = threat.risk;
            document.getElementById('v-modal-risk').className = `text-sm font-bold mt-0.5 block ${badgeColor}`;
            document.getElementById('v-modal-cvss').innerText = threat.cvss;
            document.getElementById('v-modal-synopsis').innerText = threat.synopsis || "No synopsis provided.";
            document.getElementById('v-modal-desc').innerText = threat.description || "No detailed description provided.";
            document.getElementById('v-modal-solution').innerText = threat.solution || "No remediation steps provided.";

            let linksHtml = '';
            if (threat.see_also) {
                const urls = threat.see_also.split('\n').map(u => u.trim()).filter(u => u.startsWith('http'));
                if (urls.length > 0) {
                    urls.forEach(u => { linksHtml += `<a href="${u}" target="_blank" class="inline-flex items-center px-2 py-1 mr-2 mb-2 bg-slate-800 text-cyan-400 hover:bg-slate-700 hover:text-cyan-300 rounded border border-slate-700 text-[10px] uppercase font-bold tracking-wider transition-colors"><svg class="w-3 h-3 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"></path></svg> Reference</a>`; });
                } else { linksHtml = '<span class="text-xs text-slate-500 italic">No external references</span>'; }
            } else { linksHtml = '<span class="text-xs text-slate-500 italic">No external references</span>'; }
            document.getElementById('v-modal-links').innerHTML = linksHtml;

            const managed = []; const rogue = [];
            payload.data.forEach(row => {
                if (row.asset_details && row.asset_details._id) { if (!managed.find(h => h.host_ip === row.host_ip)) managed.push(row); } 
                else { if (!rogue.find(h => h.host_ip === row.host_ip)) rogue.push(row); }
            });

            document.getElementById('v-modal-managed-count').innerText = `${managed.length} IPs`;
            document.getElementById('v-modal-rogue-count').innerText = `${rogue.length} IPs`;

            const mList = document.getElementById('v-modal-managed-list'); mList.innerHTML = '';
            if (managed.length === 0) { mList.innerHTML = `<li class="text-xs text-slate-500 p-2 bg-slate-800/20 rounded border border-slate-700/50">No managed hardware affected.</li>`; } 
            else {
                managed.forEach(m => {
                    let asset = m.asset_details;
                    mList.innerHTML += `
                        <li onclick="jumpToDeviceFromVuln('${asset._id}')" class="p-3 bg-slate-800/50 hover:bg-slate-700/80 border border-slate-700 rounded-lg cursor-pointer transition-colors flex justify-between items-center group">
                            <div><span class="block text-sm font-bold text-cyan-400 group-hover:text-cyan-300">${asset.descriptive_name || 'Unnamed Device'}</span><span class="block text-xs font-mono text-slate-400 mt-0.5">${m.host_ip} • ${asset.asset_type || 'Hardware'}</span></div>
                            <svg class="w-4 h-4 text-slate-500 group-hover:text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>
                        </li>`;
                });
            }

            const rList = document.getElementById('v-modal-rogue-list'); rList.innerHTML = '';
            if (rogue.length === 0) { rList.innerHTML = `<li class="text-xs text-slate-500 p-2 bg-slate-800/20 rounded border border-slate-700/50">No unmanaged devices detected.</li>`; } 
            else {
                rogue.forEach(r => {
                    rList.innerHTML += `
                        <li class="p-3 bg-orange-900/10 border border-orange-500/20 rounded-lg flex justify-between items-center group">
                            <div><span class="block text-sm font-mono font-bold text-orange-400">${r.host_ip}</span><span class="block text-[10px] uppercase tracking-wider text-slate-500 mt-0.5">Not found in ITAM Asset DB</span></div>
                            <button onclick="jumpToPromoteRogue('${r.host_ip}')" class="px-2 py-1 bg-cyan-500/20 text-cyan-400 hover:bg-cyan-500/40 rounded text-[10px] border border-cyan-500/30 font-bold uppercase transition-colors opacity-0 group-hover:opacity-100 flex items-center">Promote <svg class="w-3 h-3 ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg></button>
                        </li>`;
                });
            }
        } else { document.getElementById('v-modal-name').innerText = "Data missing from DB"; }
    } catch(e) { document.getElementById('v-modal-name').innerText = "Network Error"; }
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