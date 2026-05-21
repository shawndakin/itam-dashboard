require('dotenv').config();
const { MongoClient, ObjectId } = require('mongodb');

const MONGO_URI = process.env.MONGO_URI;
const VERKADA_API_KEY = process.env.VERKADA_API_KEY;
const BASE_URL = "https://api.verkada.com";

async function getVerkadaSessionToken() {
    console.log("🔒 Requesting short-lived session token from Verkada Command...");
    try {
        const response = await fetch(`${BASE_URL}/token`, {
            method: 'POST',
            headers: {
                'x-api-key': VERKADA_API_KEY,
                'accept': 'application/json'
            }
        });

        const data = await response.json();
        if (!response.ok || !data.token) {
            throw new Error(`Handshake failed with status ${response.status}: ${JSON.stringify(data)}`);
        }
        return data.token;
    } catch (error) {
        console.error("❌ Critical Authentication Handshake Blocked:", error.message);
        throw error;
    }
}

async function runVerkadaSync() {
    console.log("--- Starting Deep Paginated Verkada Sync to MongoDB Atlas ---");
    const mongoClient = new MongoClient(MONGO_URI);

    try {
        // 1. GENERATE THE ACTIVE V2 SESSION TOKEN
        const SESSION_TOKEN = await getVerkadaSessionToken();
        console.log(`🔑 Token initialized successfully: ${SESSION_TOKEN.substring(0, 10)}...`);

        // 2. CONNECT TO MONGO DB & CACHE INVENTORY
        await mongoClient.connect();
        const db = mongoClient.db();
        const assetsColl = db.collection('assets');

        console.log("\nDownloading current inventory database keys from MongoDB...");
        const dbAssets = await assetsColl.find({}).toArray();
        
        let inventory = dbAssets.map(asset => ({
            id: asset._id,
            cleanMac: (asset.mac_address || "").replace(/[:\-]/g, '').toUpperCase().trim(),
            serialNumber: (asset.serial_number || "").toUpperCase().trim()
        })).filter(item => item.cleanMac !== "" || item.serialNumber !== "");

        console.log(`Cached ${inventory.length} cross-reference nodes from MongoDB.\n`);

        const endpoints = [
            { type: 'Verkada Camera', url: '/cameras/v1/devices', dataSelector: 'cameras' },
            { type: 'Verkada Access Control', url: '/access/v1/doors', dataSelector: 'doors' }
        ];

        let assetOps = [];
        let updatedCount = 0;
        let addedCount = 0;

        console.log("--- Extracting Live Hardware Infrastructure from Verkada ---");

        for (const endpoint of endpoints) {
            let pageToken = "";
            let hasMorePages = true;
            let pageNumber = 1;

            while (hasMorePages) {
                let targetUrl = `${BASE_URL}${endpoint.url}?page_size=100`;
                if (pageToken) {
                    targetUrl += `&page_token=${pageToken}`;
                }

                console.log(`📡 Fetching ${endpoint.type} page ${pageNumber}...`);
                
                try {
                    const response = await fetch(targetUrl, {
                        method: 'GET',
                        headers: {
                            'x-verkada-auth': SESSION_TOKEN,
                            'accept': 'application/json'
                        }
                    });

                    const data = await response.json();

                    if (!response.ok) {
                        console.error(`⚠️  Failed to download metrics at ${endpoint.url}: Status ${response.status}`);
                        hasMorePages = false;
                        continue;
                    }

                    const devices = data[endpoint.dataSelector] || data.items || data.devices || [];
                    console.log(`   ✅ Success! Found ${devices.length} raw ${endpoint.type} nodes on page ${pageNumber}.`);

                    for (const device of devices) {
                        const rawMac = device.mac_address || device.mac || "";
                        if (!rawMac) continue;

                        const cleanMac = rawMac.replace(/[:\-]/g, '').toUpperCase().trim();
                        const serial = (device.serial_number || device.serial || "").toUpperCase().trim();

                        const match = inventory.find(item => 
                            (item.cleanMac && item.cleanMac === cleanMac) || 
                            (item.serialNumber && item.serialNumber === serial)
                        );

                        let status = "Unknown";
                        if (device.status) {
                            status = device.status.toLowerCase() === 'online' ? 'Online' : 'Offline';
                        } else if (device.is_online !== undefined) {
                            status = device.is_online ? 'Online' : 'Offline';
                        }

                        const securityDeviceData = {
                            descriptive_name: device.name || device.camera_name || device.id || "Unnamed Verkada Device",
                            physical_location: device.site_name || device.site || "Physical Campus",
                            device_status: status,
                            ip_address: device.local_ip || device.ip_address || "N/A",
                            os: "Verkada OS Embedded",
                            os_version: device.firmware_version || device.firmware || "N/A",
                            last_network_sync: new Date()
                        };

                        if (match) {
                            assetOps.push({
                                updateOne: {
                                    filter: { _id: match.id },
                                    update: { $set: securityDeviceData },
                                    upsert: false
                            }
                        });
                        updatedCount++;
                    } else {
                        const generatedId = new ObjectId().toString();
                        const newAssetPayload = {
                            ...securityDeviceData,
                            id: serial || generatedId,
                            mac_address: rawMac,
                            serial_number: serial || "Unknown",
                            asset_type: endpoint.type,
                            model: device.model || "Verkada Hardware",
                            tier: "Tier 1 (Core)",
                            classification: "Restricted"
                        };

                        assetOps.push({
                            updateOne: {
                                filter: { _id: generatedId },
                                update: { $set: newAssetPayload },
                                upsert: true
                            }
                        });

                            inventory.push({
                                id: generatedId,
                                cleanMac: cleanMac,
                                serialNumber: serial
                            });
                            addedCount++;
                        }
                    }

                    // 🔄 FIXED AUTOMATED MULTI-SCHEMA PAGINATION HOOKS
                    // Dynamically checks every variation of Verkada's pagination naming schemas
                    const nextToken = data.next_page_token || data.page_token || data.backend_token;
                    
                    if (nextToken) {
                        pageToken = nextToken;
                        pageNumber++;
                    } else if (data.has_more === true && devices.length === 100) {
                        // Fallback fallback guardrail logic if keys are completely omitted
                        pageNumber++;
                    } else {
                        hasMorePages = false; 
                    }

                } catch (endpointError) {
                    console.error(`⚠️  Runtime parsing error during page traversal:`, endpointError.message);
                    hasMorePages = false;
                }
            }
        }

        if (assetOps.length > 0) {
            console.log(`\n📦 Flushing ${assetOps.length} total operations to MongoDB Atlas across all pages...`);
            await assetsColl.bulkWrite(assetOps);
        }

        console.log(`\n--- Verkada Sync Complete ---`);
        console.log(`> Total Managed Safety Hardware Enrichments: ${updatedCount}`);
        console.log(`> New Security Infrastructure Auto-Added:   ${addedCount}`);

    } catch (error) {
        console.error("❌ Critical Verkada Sync Failure:", error.message);
    } finally {
        await mongoClient.close();
        process.exit(0);
    }
}

runVerkadaSync();