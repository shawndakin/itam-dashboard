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

async function runXiqSync() {
    console.log("--- Starting Dual-Pass ExtremeCloud IQ Sync to MongoDB Atlas ---");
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
            serialNumber: String(asset.id || "").toUpperCase().trim(),
            currentIp: asset.ip_address || "N/A",
            currentName: asset.descriptive_name || "Unknown" // 👉 MEMORIZE EXISTING NAME
        })).filter(item => item.cleanMac !== "" || item.serialNumber !== "");

        console.log(`Cached ${inventory.length} live cross-reference nodes from MongoDB.\n`);

        let assetOps = [];

        // ====================================================================
        // PASS 1: SYNC CLIENTS (Chromebooks, VoIP, Laptops roaming on Wi-Fi/Ethernet)
        // ====================================================================
        let clientPage = 1;
        let clientMatches = 0;
        let clientHasMore = true;

        console.log("--- Phase 1: Scanning Active Clients ---");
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
                const match = inventory.find(item => item.cleanMac === cleanXiqMac);

                if (match) {
                    const rawOs = client.os_type || "Unknown";
                    let osFamily = /chrome|cros/i.test(rawOs) ? "ChromeOS" : 
                                   /windows/i.test(rawOs) ? "Windows" : rawOs;

                    // 👉 SMART IP GATE
                    let finalIp = match.currentIp;
                    if (!finalIp || finalIp === "N/A" || finalIp === "Unknown") {
                        finalIp = client.ip_address || match.currentIp;
                    }

                    const clientUpdate = {
                        network_switch_ap: client.device_name || client.ap_hostname || "Unknown",
                        network_switch_ap_mac: client.device_mac_address || "Unknown", 
                        network_ssid: client.ssid || "N/A",
                        network_port: client.port || "N/A",
                        network_vlan: client.vlan !== undefined ? String(client.vlan) : "N/A",
                        device_status: "Online",
                        ip_address: finalIp,
                        os: osFamily,
                        last_network_sync: new Date()
                    };

                    // 👉 SMART NAME GATE: Only overwrite if existing name is useless
                    const clientName = client.hostname || client.host_name || ""; 
                    if (clientName.trim() !== "") {
                        const existingName = match.currentName;
                        if (!existingName || existingName === "Unknown" || existingName === "N/A" || existingName === "Unknown Device") {
                            clientUpdate.descriptive_name = clientName.trim();
                        }
                    }

                    assetOps.push({
                        updateOne: {
                            filter: { _id: match.id },
                            update: { $set: clientUpdate },
                            upsert: false
                        }
                    });
                    clientMatches++;
                }
            }
            if (clients.length < 100) clientHasMore = false;
            else clientPage++;
        }
        console.log(`Phase 1 Complete. Client Updates Staged: ${clientMatches}\n`);

        // ====================================================================
        // PASS 2: SYNC INFRASTRUCTURE (APs, Switches, Routers)
        // ====================================================================
        let devicePage = 1;
        let deviceMatches = 0;
        let deviceAdded = 0;
        let deviceHasMore = true;

        console.log("--- Phase 2: Scanning Infrastructure Devices ---");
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
                if (device.device_function === 'ROUTER') { osFamily = "RouterOS"; assetType = "Router"; }

                const networkData = {
                    descriptive_name: device.hostname || "Unknown Device",
                    network_switch_ap: device.hostname || "Self",
                    network_switch_ap_mac: rawMac || "Unknown",
                    network_ssid: "N/A", 
                    network_port: "Management", 
                    network_vlan: device.mgt_vlan !== undefined ? String(device.mgt_vlan) : "N/A",
                    device_status: device.connected ? "Online" : "Offline",
                    ip_address: device.ip_address || "N/A",
                    os: osFamily,
                    os_version: device.software_version || "N/A", 
                    last_network_sync: new Date()
                };

                if (match) {
                    assetOps.push({
                        updateOne: {
                            filter: { _id: match.id },
                            update: { $set: networkData },
                            upsert: false
                        }
                    });
                    deviceMatches++;
                } else {
                    const generatedId = new ObjectId().toString();
                    const newAssetData = {
                        ...networkData,
                        id: serial || generatedId,
                        mac_address: rawMac,
                        serial_number: device.serial_number || "Unknown",
                        asset_type: assetType,
                        model: device.product_type || "Unknown",
                        physical_location: "Network Infrastructure",
                        tier: "Tier 1 (Core)",
                        classification: "Restricted"
                    };

                    assetOps.push({
                        updateOne: {
                            filter: { _id: generatedId },
                            update: { $set: newAssetData },
                            upsert: true
                        }
                    });

                    inventory.push({
                        id: generatedId,
                        cleanMac: cleanMac,
                        serialNumber: serial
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
        console.log(`> Total Clients Stitched & Appended: ${clientMatches}`);
        console.log(`> Infrastructure Nodes Updated:      ${deviceMatches}`);
        console.log(`> New Infrastructure Devices Added: ${deviceAdded}`);

    } catch (error) {
        console.error("❌ Sync Failed:", error.response ? `${error.response.status} - ${JSON.stringify(error.response.data)}` : error.message);
    } finally {
        await mongoClient.close();
        process.exit(0);
    }
}

runXiqSync();