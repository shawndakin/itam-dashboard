require('dotenv').config();
const { google } = require('googleapis');
const { MongoClient } = require('mongodb');
const fs = require('fs');

// 🛡️ SECURITY POSTURE CONFIGURATION: Pulling from .env vault
const ADMIN_EMAIL = process.env.GOOGLE_ADMIN_EMAIL; 
const MONGO_URI = process.env.MONGO_URI;

const KEY_FILE = './workspace-key.json';
if (!fs.existsSync(KEY_FILE)) {
    console.error("❌ ERROR: No Google Workspace identity credentials found (workspace-key.json missing)!");
    process.exit(1);
}
const keyData = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'));

// Initialize Auth via structural JSON extraction mapping
const auth = google.auth.fromJSON(keyData);
auth.scopes = [
    'https://www.googleapis.com/auth/admin.directory.user.readonly',
    'https://www.googleapis.com/auth/admin.directory.user.security',
    'https://www.googleapis.com/auth/admin.directory.device.chromeos.readonly'
];
auth.subject = ADMIN_EMAIL;

const adminSdk = google.admin({ version: 'directory_v1', auth });

// 🧼 DATA REFINERY ENGINE: Automated converter for string scrubbing
function cleanEmailToName(rawString) {
    if (!rawString || rawString.trim() === "" || rawString.toLowerCase() === "unassigned") {
        return "Unassigned";
    }
    // If it doesn't look like an email address, return it exactly as it is
    if (!rawString.includes('@')) {
        return rawString.trim();
    }
    try {
        let username = rawString.split('@')[0];
        let words = username.split(/[\._\-]/);
        return words.map(word => {
            if (!word) return '';
            return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
        }).join(' ').trim() || "Unassigned";
    } catch (err) {
        return rawString;
    }
}

async function runProductionMongoSync() {
    console.log("🚀 STARTING CLOUD-NATIVE MONGO DATABASE FLEET SYNCHRONIZATION...");
    console.log("==================================================================");
    
    const mongoClient = new MongoClient(MONGO_URI);
    
    try {
        await mongoClient.connect();
        const db = mongoClient.db(); 
        
        const usersColl = db.collection('users');
        const appsColl = db.collection('apps');
        const assetsColl = db.collection('assets');

        // --- PHASE 1: PAGINATED USER EXTRACTION ---
        console.log("📥 Querying Workspace Directory for ACTIVE accounts (All Pages)...");
        let googleUsers = [];
        let nextPageToken = null;

        do {
            const userOptions = { customer: 'my_customer', maxResults: 500, query: "isSuspended=false", orderBy: 'email' };
            if (nextPageToken) userOptions.pageToken = nextPageToken;

            const userRes = await adminSdk.users.list(userOptions);
            googleUsers = googleUsers.concat(userRes.data.users || []);
            nextPageToken = userRes.data.nextPageToken;
        } while (nextPageToken);

        console.log(`👤 Processing ${googleUsers.length} user profiles into MongoDB upload pipelines...`);

        let userOps = [];
        let appOps = [];

        for (const user of googleUsers) {
            const email = user.primaryEmail.toLowerCase();
            const domain = email.split('@')[1];
            if (domain !== 'staff.nctschools.org' && domain !== 'student.nctschools.org') continue;

            let appCount = 0;
            try {
                const tokenRes = await adminSdk.tokens.list({ userKey: email });
                const tokens = tokenRes.data.items || [];
                appCount = tokens.length;

                for (const app of tokens) {
                    appOps.push({
                        updateOne: {
                            filter: { _id: `${email}_${app.clientId}` },
                            update: { $set: {
                                user_email: email,
                                domain,
                                app_name: app.displayText || "Unknown App",
                                client_id: app.clientId,
                                scopes: app.scopes || [],
                                last_sync_seen: new Date()
                            }},
                            upsert: true
                        }
                    });
                }
            } catch (err) {}

            userOps.push({
                updateOne: {
                    filter: { _id: email },
                    update: { $set: {
                        email,
                        domain,
                        role: domain === 'staff.nctschools.org' ? "Staff" : "Student",
                        mfa_active: user.isEnrolledIn2Sv || false,
                        total_authorized_apps: appCount,
                        last_sync_timestamp: new Date()
                    }},
                    upsert: true
                }
            });
        }

        if (userOps.length > 0) await usersColl.bulkWrite(userOps);
        if (appOps.length > 0) await appsColl.bulkWrite(appOps);

        console.log("------------------------------------------------------------------");

        // --- PHASE 2: CHROMEBOOK EXTRACTION ---
        console.log("📥 Querying Workspace Management for Chromebook fleet inventory (All Pages)...");
        let devices = [];
        let devicePageToken = null;

        do {
            const queryOptions = { customerId: 'my_customer', maxResults: 500 };
            if (devicePageToken) queryOptions.pageToken = devicePageToken;

            const deviceRes = await adminSdk.chromeosdevices.list(queryOptions);
            devices = devices.concat(deviceRes.data.chromeosdevices || []);
            devicePageToken = deviceRes.data.nextPageToken;
        } while (devicePageToken);

        console.log(`💻 Loaded ${devices.length} raw devices. Applying filters...`);
        let assetOps = [];

        for (const device of devices) {
            const currentStatus = device.status ? device.status.toUpperCase() : "UNKNOWN";
            if (currentStatus !== 'ACTIVE' && currentStatus !== 'PROVISIONED') continue;

            const serialNumber = device.serialNumber;
            if (!serialNumber) continue;

            let eolDate = "Unknown";
            if (device.autoUpdateExpiration) {
                eolDate = new Date(parseInt(device.autoUpdateExpiration, 10)).toLocaleDateString();
            }

            let activeUser = "Unassigned";
            if (device.recentUsers && device.recentUsers.length > 0 && device.recentUsers[0].email) {
                activeUser = device.recentUsers[0].email.toLowerCase();
            }
            const activeUserDomain = activeUser.split('@')[1] || '';

            // Handle clean conversion of annotated user input context
            let cleanCustodianName = cleanEmailToName(device.annotatedUser || activeUser);

            assetOps.push({
                updateOne: {
                    filter: { _id: serialNumber },
                    update: { $set: {
                        id: serialNumber,
                        serial_number: serialNumber, // 👉 COGNITIVE FIX: Added explicit serial number mapping property
                        asset_type: "Chromebook", 
                        mac_address: device.macAddress || "No Address",
                        model: device.model || "Managed Chromebook",
                        asset_custodian: cleanCustodianName, // 👉 COGNITIVE FIX: Pushed cleanly standardized name string
                        ou_path: device.orgUnitPath || "/",
                        end_of_life: eolDate,
                        last_network_sync: device.lastSync || "Unknown",
                        tier: activeUserDomain === 'staff.nctschools.org' ? "Tier 2 (Controlled)" : "Tier 3 (Public)",
                        classification: "Controlled"
                    }},
                    upsert: true
                }
            });
        }

        if (assetOps.length > 0) await assetsColl.bulkWrite(assetOps);

        console.log("==================================================================");
        console.log("🏁 CLOUD MIGRATION SUCCESSFUL: All active entities pushed cleanly.");
        
    } catch (error) {
        console.error("❌ CRITICAL DISPATCH FAILURE:", error);
    } finally {
        await mongoClient.close();
        process.exit(0);
    }
}

runProductionMongoSync();