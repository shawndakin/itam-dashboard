require('dotenv').config();
const axios = require('axios');
const { MongoClient, ObjectId } = require('mongodb');

const MONGO_URI = process.env.MONGO_URI;
const ACCOUNT_KEY = process.env.GOTO_ACCOUNT_KEY; 
const CLIENT_ID = process.env.GOTO_CLIENT_ID;
const CLIENT_SECRET = process.env.GOTO_CLIENT_SECRET;
const REFRESH_TOKEN = process.env.GOTO_REFRESH_TOKEN;

async function getValidToken() {
    console.log("Generating fresh GoToConnect token...");
    const base64Auth = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
    try {
        const response = await axios.post('https://authentication.logmeininc.com/oauth/token', 
            `grant_type=refresh_token&refresh_token=${REFRESH_TOKEN}`, 
            { headers: { 'Authorization': `Basic ${base64Auth}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' } }
        );
        return response.data.access_token;
    } catch (error) {
        console.error("❌ Failed to refresh token.", error.message);
        throw error;
    }
}

// Helper to paginate and download EVERYTHING
async function fetchAllGoToData(endpoint, token, logName) {
    let allItems = [];
    let pageMarker = null;
    const pageSize = 50; 
    
    console.log(`Downloading ${logName}...`);
    while (true) {
        const params = { accountKey: ACCOUNT_KEY, pageSize: pageSize };
        if (pageMarker) params.pageMarker = pageMarker;

        const response = await axios.get(`https://api.goto.com${endpoint}`, {
            params: params,
            headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json' }
        });

        const items = response.data.items || [];
        allItems = allItems.concat(items);
        pageMarker = response.data.nextPageMarker;

        if (!pageMarker || items.length === 0) break;
    }
    return allItems;
}

async function runGoToSync() {
    console.log("\n--- Starting GoToConnect Full Sync to MongoDB Atlas ---");
    const mongoClient = new MongoClient(MONGO_URI);

    try {
        const GOTO_TOKEN = await getValidToken();

        // 1. ESTABLISH MONGO CONNECTION & CACHE INVENTORY
        await mongoClient.connect();
        const db = mongoClient.db();
        const assetsColl = db.collection('assets');

        console.log("\nCaching ITAM asset inventory from MongoDB...");
        // Query current phone models stored within the unified assets list
        const knownPhones = await assetsColl.find({ 
            asset_type: { $in: ['VoIP Phone', 'Conference Phone'] } 
        }).toArray();

        const inventory = knownPhones.map(phone => ({
            id: phone._id,
            cleanMac: (phone.mac_address || "").replace(/[:\-]/g, '').toUpperCase().trim()
        }));
        console.log(`Loaded ${inventory.length} known phones from MongoDB database records.`);

        // 2. FETCH ALL PBX DATA
        console.log("\nPulling full PBX database...");
        const allExtensions = await fetchAllGoToData('/voice-admin/v1/extensions', GOTO_TOKEN, 'Extensions (Summaries)');
        const allDevices = await fetchAllGoToData('/voice-admin/v1/devices', GOTO_TOKEN, 'Devices');
        const allPhoneNumbers = await fetchAllGoToData('/voice-admin/v1/phone-numbers', GOTO_TOKEN, 'Phone Numbers (DIDs)');

        // 3. DEEP FETCH EXTENSIONS
        console.log(`\nDeep-fetching ${allExtensions.length} extension profiles (This takes ~15 seconds)...`);
        const deepExtensions = [];
        for (let i = 0; i < allExtensions.length; i++) {
            try {
                const res = await axios.get(`https://api.goto.com/voice-admin/v1/extensions/${allExtensions[i].id}`, {
                    params: { accountKey: ACCOUNT_KEY },
                    headers: { 'Authorization': `Bearer ${GOTO_TOKEN}`, 'Accept': 'application/json' }
                });
                deepExtensions.push(res.data);
            } catch (e) {
                // Silently skip failed individual network requests
            }
        }

        // 4. STITCH AND PREPARE BULK OPS
        console.log("\nStaging Enriched Telephony Data Profiles for MongoDB Bulk Write...");
        let assetOps = [];
        let updatedCount = 0;
        let addedCount = 0;

        for (const device of allDevices) {
            const rawMac = device.macAddress || "";
            if (!rawMac) continue;

            let extNumber = "";
            let incomingDID = "";
            let outgoingDID = "";
            let custodian = device.name || "Unassigned";

            // Clean up UUIDs posing as names
            if (custodian.length > 25 && custodian.includes("-")) {
                custodian = "Unassigned";
            }

            // Cross-reference against the DEEP extensions array
            if (device.assignedUserKey && device.assignedUserKey.trim() !== "") {
                const matchedExt = deepExtensions.find(ext => ext.assignedPrimaryUserKey === device.assignedUserKey);
                
                if (matchedExt) {
                    extNumber = matchedExt.number || "";

                    if (matchedExt.callerId && matchedExt.callerId.phoneNumberId) {
                        const outPhone = allPhoneNumbers.find(p => p.id === matchedExt.callerId.phoneNumberId);
                        if (outPhone) outgoingDID = outPhone.number;
                    }

                    const inPhone = allPhoneNumbers.find(p => p.routeTo && p.routeTo.id === matchedExt.id);
                    if (inPhone) incomingDID = inPhone.number;
                }
            }

            const cleanMac = rawMac.replace(/[:\-]/g, '').toUpperCase().trim();
            const match = inventory.find(item => item.cleanMac === cleanMac);

            // Dynamic Device Naming Engine
            let generatedDeviceName = "VoIP Phone";
            if (extNumber) {
                generatedDeviceName = `Ext. ${extNumber}`;
            } else if (custodian !== "Unassigned") {
                generatedDeviceName = `VoIP (${custodian})`;
            } else {
                // Fallback to last 4 of MAC address if totally blank
                generatedDeviceName = `VoIP Phone (${cleanMac.slice(-4)})`;
            }

            // Moved descriptive_name into the universal payload so it updates existing DB records!
            const devicePayload = {
                descriptive_name: generatedDeviceName,
                mac_address: rawMac,
                asset_type: device.modelName && device.modelName.includes("CP") ? "Conference Phone" : "VoIP Phone",
                model: device.modelName || "Unknown GoTo Device", 
                asset_custodian: custodian,
                extension: extNumber,
                incoming_did: incomingDID,
                outgoing_did: outgoingDID,
                ip_address: device.ipAddress || "N/A", // 👉 Pull the IP directly from GoTo
                last_network_sync: new Date(),
                tier: "Tier 3 (Public)",
                classification: "Public"
            };

            if (match) {
                // Update existing record
                assetOps.push({
                    updateOne: {
                        filter: { _id: match.id },
                        update: { $set: devicePayload },
                        upsert: false
                    }
                });
                updatedCount++;
            } else {
                // Generate a brand new clean database tracking record
                assetOps.push({
                    updateOne: {
                        filter: { _id: new ObjectId().toString() }, 
                        update: { $set: {
                            ...devicePayload,
                            physical_location: "Unknown"
                        }},
                        upsert: true
                    }
                });
                addedCount++;
            }
        }

        // 5. EXECUTE BULK TRANSACTION
        if (assetOps.length > 0) {
            console.log(`   📦 Flushing ${assetOps.length} atomic telephony logs directly to Atlas...`);
            await assetsColl.bulkWrite(assetOps);
        }

        console.log(`\n--- Sync Complete ---`);
        console.log(`> Phones Enriched & Updated: ${updatedCount}`);
        console.log(`> New Assets Added to Inventory: ${addedCount}`);

    } catch (error) {
        console.error("❌ Sync Failed:", error.response ? `${error.response.status} - ${JSON.stringify(error.response.data)}` : error.message);
    } finally {
        await mongoClient.close();
        process.exit(0);
    }
}

runGoToSync();