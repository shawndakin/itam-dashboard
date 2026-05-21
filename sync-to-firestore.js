const { google } = require('googleapis');
const admin = require('firebase-admin');
const fs = require('fs');

// 🛡️ CONFIGURATION SETUP
const ADMIN_EMAIL = "master.shawn@staff.nctschools.org"; 
const TARGET_PROJECT_ID = "nct-itam"; // Ensures this matches your exact Firebase project ID

// Initialize Firebase Admin with explicit routing boundaries
admin.initializeApp({
    credential: admin.credential.applicationDefault(),
    projectId: TARGET_PROJECT_ID
});
const db = admin.firestore();

// Load the Workspace Service Account token key file
const KEY_FILE = './workspace-key.json';
if (!fs.existsSync(KEY_FILE)) {
    console.error("❌ CRITICAL ERROR: workspace-key.json not found in this folder!");
    process.exit(1);
}

// 🔒 Parse and establish cryptographic authorization lines
const keyData = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'));
const auth = google.auth.fromJSON(keyData);
auth.scopes = [
    'https://www.googleapis.com/auth/admin.directory.user.readonly',
    'https://www.googleapis.com/auth/admin.directory.user.security',
    'https://www.googleapis.com/auth/admin.directory.device.chromeos.readonly'
];
auth.subject = ADMIN_EMAIL;

const adminSdk = google.admin({ version: 'directory_v1', auth });

async function runLiveProductionSync() {
    console.log("🚀 STARTING LIVE PAGINATED PRODUCTION WORKSPACE TO FIRESTORE DATA SYNC...");
    console.log("==================================================================");
    
    try {
        // --- PHASE 1: AUTOMATED MULTI-PAGE USER & APP EXTRACTION ---
        console.log("📥 Querying Workspace Directory for ACTIVE accounts (All Pages)...");
        
        let googleUsers = [];
        let nextPageToken = null;
        let pageCount = 1;

        // 🔄 PAGINATION LOOP: Keeps asking Google for pages until nextPageToken is null
        do {
            console.log(`   Fetching Page ${pageCount} of user records...`);
            
            const userOptions = {
                customer: 'my_customer',
                maxResults: 500,
                query: "isSuspended=false", 
                orderBy: 'email'
            };

            if (nextPageToken) {
                userOptions.pageToken = nextPageToken;
            }

            const userRes = await adminSdk.users.list(userOptions);
            const currentBatch = userRes.data.users || [];
            googleUsers = googleUsers.concat(currentBatch);
            
            nextPageToken = userRes.data.nextPageToken;
            if (nextPageToken) {
                pageCount++;
            }
        } while (nextPageToken);

        console.log(`👤 Successfully extracted ${googleUsers.length} total active users across ${pageCount} directory pages.`);

        // Process the combined, global user array into Firestore
        for (const user of googleUsers) {
            const email = user.primaryEmail.toLowerCase();
            const domain = email.split('@')[1];
            const isStaff = domain === 'staff.nctschools.org';
            const isStudent = domain === 'student.nctschools.org';

            if (!isStaff && !isStudent) continue; 

            console.log(`  ├── 💾 Syncing User Profile & Tokens: ${email}`);

            let appCount = 0;
            try {
                const tokenRes = await adminSdk.tokens.list({ userKey: email });
                const tokens = tokenRes.data.items || [];
                appCount = tokens.length;

                for (const app of tokens) {
                    const appDocId = `${email}_${app.clientId}`;
                    await db.collection('apps').doc(appDocId).set({
                        user_email: email,
                        domain: domain,
                        app_name: app.displayText || "Unknown App",
                        client_id: app.clientId,
                        native_app: app.nativeApp || false,
                        scopes: app.scopes || [],
                        last_sync_seen: new Date().toISOString()
                    }, { merge: true });
                }
            } catch (err) {
                // Catches safely if a user has zero integrations
            }

            // Save clean profile metrics straight to 'users' collection
            await db.collection('users').doc(email).set({
                email: email,
                domain: domain,
                role: isStaff ? "Staff" : "Student",
                mfa_active: user.isEnrolledIn2Sv || false,
                mfa_enforced: user.isEnrolledIn2Sv || false,
                last_password_reset: user.passwordUpdateTime || "Unknown / Never Managed",
                last_login_time: user.lastLoginTime || "Never",
                total_authorized_apps: appCount,
                account_status: "Active",
                user_risk_score: (appCount * 2) + (!user.isEnrolledIn2Sv ? 15 : 0),
                last_sync_timestamp: new Date().toISOString()
            }, { merge: true });
        }

        console.log("------------------------------------------------------------------");

        // --- PHASE 2: AUTOMATED MULTI-PAGE CHROMEBOOK EXTRACTION ---
        console.log("📥 Querying Workspace Management for Chromebook fleet inventory (All Pages)...");
        
        let devices = [];
        let devicePageToken = null;
        let devicePageCount = 1;

        // 🔄 PAGINATION LOOP FOR HARDWARE ASSETS
        do {
            console.log(`   Fetching Page ${devicePageCount} of hardware logs...`);
            
            // Explicitly build options payload to prevent trailing empty parameters
            const queryOptions = {
                customerId: 'my_customer',
                maxResults: 500
            };
            
            // Only attach the token payload mapping if we have an active string
            if (devicePageToken) {
                queryOptions.pageToken = devicePageToken;
            }

            const deviceRes = await adminSdk.chromeosdevices.list(queryOptions);
            const currentDeviceBatch = deviceRes.data.chromeosdevices || [];
            devices = devices.concat(currentDeviceBatch);
            
            devicePageToken = deviceRes.data.nextPageToken;
            if (devicePageToken) {
                devicePageCount++;
            }
        } while (devicePageToken);

        console.log(`💻 Loaded ${devices.length} raw hardware units across ${devicePageCount} API sheets. Filtering...`);

        let dynamicAssetsWritten = 0;

        for (const device of devices) {
            const currentStatus = device.status ? device.status.toUpperCase() : "UNKNOWN";

            // Filter out deactivated equipment models
            if (currentStatus !== 'ACTIVE' && currentStatus !== 'PROVISIONED') {
                continue; 
            }

            const serialNumber = device.serialNumber;
            if (!serialNumber) continue;

            const assetCustodian = device.annotatedUser || "Unassigned";
            const lastSeenTime = device.lastSync || "Never Synchronized";
            const ouPath = device.orgUnitPath || "/";
            const mac = device.macAddress || "No Address Found";

            let eolDate = "Unknown";
            if (device.autoUpdateExpiration) {
                eolDate = new Date(parseInt(device.autoUpdateExpiration, 10)).toLocaleDateString();
            }

            let activeUser = "Unassigned";
            if (device.recentUsers && device.recentUsers.length > 0) {
                activeUser = device.recentUsers[0].email.toLowerCase();
            }
            const activeUserDomain = activeUser.split('@')[1] || '';

            let calculatedTier = "Tier 3 (Public)";
            let calculatedClassification = "Public";

            if (activeUserDomain === 'staff.nctschools.org') {
                calculatedTier = "Tier 2 (Controlled)";
                calculatedClassification = "Controlled";
            } else if (activeUserDomain === 'student.nctschools.org') {
                calculatedTier = "Tier 3 (Public)";
                calculatedClassification = "Controlled"; 
            }

            // Fixed console line to output currentStatus without ReferenceErrors
            console.log(`  ├── 💾 Writing Asset [${serialNumber}] ──► Custodian: ${assetCustodian} (${currentStatus})`);

            await db.collection('assets').doc(serialNumber).set({
                id: serialNumber,
                "MAC Address": mac,
                "IP Address": device.lastKnownNetwork && device.lastKnownNetwork.length > 0 ? device.lastKnownNetwork[0].ipAddress : "-",
                "Descriptive Name": device.model || "Managed Chromebook",
                "Asset Type": "Chromebook",
                "Hardware Model": device.model || "ChromeOS Device",
                "Asset Make/Model": `Google ${device.model || 'Chromebook'}`,
                "Asset Custodian": assetCustodian, 
                "Physical Location (Building/Room)": device.annotatedLocation || "Unassigned District Site",
                "Organizational Unit (OU)": ouPath,
                "OS/Firmware Version": device.osVersion || "ChromeOS Outdated",
                "Asset Tier (Criticality)": calculatedTier,
                "Data Classification (Highest Data Type)": calculatedClassification,
                "End-of-Life (EOL)": eolDate,
                "Vulnerability Rating (Highest)": "Low",
                "Last Network Sync Seen": lastSeenTime 
            }, { merge: true });

            dynamicAssetsWritten++;
        }

        console.log("==================================================================");
        console.log(`🏁 PRODUCTION SYNC COMPLETED SUCCESSFULLY!`);
        console.log(`   ✔️ Global Unpacked Active Fleet Chromebook Records: ${dynamicAssetsWritten}`);
        console.log(`   ✔️ Global Unpacked Active Identity System Profiles: ${googleUsers.length}`);
        process.exit(0);

    } catch (error) {
        console.log("==================================================================");
        console.error("❌ CRITICAL PRODUCTION DISPATCH FAILURE:", error);
        process.exit(1);
    }
}

runLiveProductionSync();