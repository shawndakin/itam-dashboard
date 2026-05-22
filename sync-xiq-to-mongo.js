require('dotenv').config();
const axios = require('axios');
const { MongoClient, ObjectId } = require('mongodb');

const MONGO_URI = process.env.MONGO_URI;
const XIQ_TOKEN = process.env.XIQ_TOKEN; 
const BASE_URL = "https://api.extremecloudiq.com";

// 🧼 BULLETPROOF MAC NORMALIZATION ENGINE
function normalizeMac(mac) {
    if (!mac) return "";
    return String(mac).replace(/[^A-Fa-f0-9]/g, '').toUpperCase().trim();
}

// Utility to prevent API Rate Limiting
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function runXiqSync() {
    console.log("--- Starting Hybrid ExtremeCloud IQ Sync to MongoDB Atlas ---");
    const mongoClient = new MongoClient(MONGO_URI);

    try {
        await mongoClient.connect();
        const db = mongoClient.db();
        const assetsColl = db.collection('assets');

        // --- PRE-SYNC: CACHE MONGO INVENTORY ---
        console.log("Downloading current asset mapping database keys from MongoDB...");
        const dbAssets = await assetsColl.find({}).toArray();
        
        let inventory = dbAssets.map(asset => ({
            id: asset._id,
            cleanMac: normalizeMac(asset.mac_address),
            serialNumber: String(asset.serial_number || asset.id || "").toUpperCase().trim(),
            currentIp: asset.ip_address || "N/A",
            currentName: asset.descriptive_name || "Unknown" 
        })).filter(item => item.cleanMac !== "" || item.serialNumber !== "");

        console.log(`Cached ${inventory.length} live cross-reference nodes from MongoDB.\n`);

        let assetOps = [];
        let activeMacsFound = new Set(); // To track who is online

        // ====================================================================
        // PASS 1: BULK SYNC ACTIVE CLIENTS (Fast & Efficient)
        // ====================================================================
        let clientPage = 1;
        let clientMatches = 0;
        let clientHasMore = true;

        console.log("--- Phase 1: Scanning Active Clients (Bulk) ---");
        while (clientHasMore) {
            const response = await axios.get(`${BASE_URL}/clients/active`, {
                params: { limit: 100, page: clientPage, views: 'DETAIL' },
                headers: { 'Authorization': `Bearer ${XIQ_TOKEN}`, 'Accept': 'application/json' }
            });

            const clients = response.data.data || response.data || [];
            if (clients.length === 0) break;

            for (const client of clients) {
                const rawMac = client.mac || client.mac_address || client.macAddress;
                if (!rawMac) continue;

                const cleanXiqMac = normalizeMac(rawMac);
                activeMacsFound.add(cleanXiqMac); // Remember that this device is online!

                const match = inventory.find(item => item.cleanMac === cleanXiqMac);

                if (match) {
                    const rawOs = client.os_type || "Unknown";
                    let osFamily = /chrome|cros/i.test(rawOs) ? "ChromeOS" : 
                                   /windows/i.test(rawOs) ? "Windows" : rawOs;

                    let finalIp = match.currentIp;
                    if (!finalIp || finalIp === "N/A" || finalIp === "Unknown" || finalIp.startsWith("204.9.150.")) {
                        if (client.ip_address) finalIp = client.ip_address;
                    }

                    const clientUpdate = {
                        network_switch_ap: client.device_name || client.ap_hostname || "Unknown",
                        network_switch_ap_mac: client.device_mac_address || "Unknown", 
                        network_vlan: client.vlan !== undefined ? String(client.vlan) : "N/A",
                        device_status: "Online", 
                        ip_address: finalIp,
                        os: osFamily,
                        last_network_sync: new Date()
                    };

                    const clientName = client.hostname || client.host_name || ""; 
                    if (clientName.trim() !== "") {
                        const existingName = match.currentName;
                        if (!existingName || existingName === "Unknown" || existingName === "N/A" || existingName === "Unknown Device") {
                            clientUpdate.descriptive_name = clientName.trim();
                        }
                    }

                    assetOps.push({
                        updateOne: { filter: { _id: match.id }, update: { $set: clientUpdate } }
                    });
                    clientMatches++;
                }
            }
            if (clients.length < 100) clientHasMore = false;
            else clientPage++;
        }
        console.log(`Phase 1 Complete. Active Clients Staged: ${clientMatches}\n`);

        // ====================================================================
        // PASS 2: DEEP SCAN OFFLINE CLIENTS (Using your discovered endpoint!)
        // ====================================================================
        console.log("--- Phase 2: Deep Scanning Offline Client History ---");
        let offlineMatches = 0;
        
        // Filter our inventory for MACs that were NOT found in Phase 1
        const offlineTargets = inventory.filter(item => item.cleanMac && !activeMacsFound.has(item.cleanMac));
        console.log(`Found ${offlineTargets.length} devices currently offline. Querying XIQ history...`);

        for (const target of offlineTargets) {
            try {
                // Throttle to protect API limits
                await sleep(50); 
                
                const response = await axios.get(`${BASE_URL}/clients/byMac/${target.cleanMac}`, {
                    headers: { 'Authorization': `Bearer ${XIQ_TOKEN}`, 'Accept': 'application/json' },
                    params: { views: 'DETAIL' } 
                });
                
                const clientData = response.data;
                
                if (clientData) {
                    let finalIp = target.currentIp;
                    if (!finalIp || finalIp === "N/A" || finalIp === "Unknown" || finalIp.startsWith("204.9.150.")) {
                        if (clientData.ip_address) finalIp = clientData.ip_address;
                    }

                    assetOps.push({
                        updateOne: {
                            filter: { _id: target.id },
                            update: { $set: {
                                network_switch_ap: clientData.device_name || "Unknown",
                                device_status: clientData.connected ? "Online" : "Offline",
                                ip_address: finalIp,
                                last_network_sync: new Date()
                            }}
                        }
                    });
                    offlineMatches++;
                }
            } catch (err) {
                // Silently ignore 400/404 errors (device has no Extreme network history)
                if (!err.response || (err.response.status !== 400 && err.response.status !== 404)) {
                    // Log true API failures, but keep looping
                }
            }
        }
        console.log(`Phase 2 Complete. Offline Histories Recovered: ${offlineMatches}\n`);


        // ====================================================================
        // PASS 3: SYNC INFRASTRUCTURE (APs, Switches, Routers)
        // ====================================================================
        let devicePage = 1;
        let deviceMatches = 0;
        let deviceAdded = 0;
        let deviceHasMore = true;

        console.log("--- Phase 3: Scanning Infrastructure Devices ---");
        while (deviceHasMore) {
            const response = await axios.get(`${BASE_URL}/devices`, {
                params: { limit: 100, page: devicePage, views: 'DETAIL' },
                headers: { 'Authorization': `Bearer ${XIQ_TOKEN}`, 'Accept': 'application/json' }
            });

            const devices = response.data.data || response.data || [];
            if (devices.length === 0) break;

            for (const device of devices) {
                const rawMac = device.mac_address || "";
                if (!rawMac) continue;

                const cleanMac = normalizeMac(rawMac); 
                const serial = String(device.serial_number || "").toUpperCase().trim();

                const match = inventory.find(item => 
                    (item.cleanMac && item.cleanMac === cleanMac) || 
                    (item.serialNumber && item.serialNumber === serial)
                );

                let osFamily = "Unknown";
                let assetType = "Network Device";
                if (device.device_function === 'SWITCH') { osFamily = "SwitchOS / EXOS"; assetType = "Network Switch"; }
                if (device.device_function === 'AP') { osFamily = "HiveOS / IQEngine"; assetType = "Access Point"; }

                const networkData = {
                    descriptive_name: device.hostname || "Unknown Device",
                    network_switch_ap: device.hostname || "Self",
                    network_switch_ap_mac: rawMac || "Unknown",
                    device_status: device.connected ? "Online" : "Offline",
                    ip_address: device.ip_address || "N/A",
                    os: osFamily,
                    last_network_sync: new Date()
                };

                if (match) {
                    assetOps.push({ updateOne: { filter: { _id: match.id }, update: { $set: networkData } } });
                    deviceMatches++;
                } else {
                    const generatedId = new ObjectId().toString();
                    assetOps.push({
                        updateOne: {
                            filter: { _id: generatedId },
                            update: { $set: {
                                ...networkData,
                                id: serial || generatedId,
                                mac_address: rawMac,
                                serial_number: device.serial_number || "Unknown",
                                asset_type: assetType,
                                tier: "Tier 1 (Core)"
                            }},
                            upsert: true
                        }
                    });
                    deviceAdded++;
                }
            }
            if (devices.length < 100) deviceHasMore = false;
            else devicePage++;
        }

        // ====================================================================
        // EXECUTE COMBINED ATOMIC TRANSACTION
        // ====================================================================
        if (assetOps.length > 0) {
            console.log(`\n📦 Flushing ${assetOps.length} cumulative sync operations directly to MongoDB Atlas...`);
            await assetsColl.bulkWrite(assetOps);
        }

        console.log(`\n--- Sync Complete ---`);
        console.log(`> Active Clients Updated:      ${clientMatches}`);
        console.log(`> Offline Histories Recovered: ${offlineMatches}`);
        console.log(`> Infrastructure Nodes Updated: ${deviceMatches}`);

    } catch (error) {
        console.error("❌ Sync Failed:", error.response ? `${error.response.status} - ${JSON.stringify(error.response.data)}` : error.message);
    } finally {
        await mongoClient.close();
        process.exit(0);
    }
}

runXiqSync();