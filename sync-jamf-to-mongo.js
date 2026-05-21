require('dotenv').config();
const { MongoClient, ObjectId } = require('mongodb');

const MONGO_URI = process.env.MONGO_URI;
const JAMF_URL = "https://nctschools.jamfcloud.com/api"; 
const JAMF_NETWORK_ID = process.env.JAMF_NETWORK_ID;
const JAMF_API_KEY = process.env.JAMF_API_KEY;

const encodedCredentials = Buffer.from(`${JAMF_NETWORK_ID}:${JAMF_API_KEY}`).toString('base64');

async function runJamfSync() {
    console.log("--- Starting Native-Fetch Jamf School Sync to MongoDB Atlas ---");
    const mongoClient = new MongoClient(MONGO_URI);

    try {
        await mongoClient.connect();
        const db = mongoClient.db();
        const assetsColl = db.collection('assets');

        console.log("Downloading current inventory database keys from MongoDB...");
        const dbAssets = await assetsColl.find({}).toArray();
        
        let inventory = dbAssets.map(asset => ({
            id: asset._id,
            cleanMac: String(asset.mac_address || "").replace(/[:\-]/g, '').toUpperCase().trim(),
            serialNumber: String(asset.serial_number || "").toUpperCase().trim()
        })).filter(item => item.cleanMac !== "" || item.serialNumber !== "");

        console.log(`Cached ${inventory.length} cross-reference nodes from MongoDB.\n`);

        let assetOps = [];
        let updatedCount = 0;
        let addedCount = 0;

        console.log("--- Extracting Live Apple Fleet from Jamf School ---");
        console.log(`📡 Fetching endpoint: /devices...`);

        const response = await fetch(`${JAMF_URL}/devices`, {
            method: 'GET',
            headers: {
                'Authorization': `Basic ${encodedCredentials}`,
                'Accept': 'application/json',
                'X-Server-Protocol-Version': '3' 
            }
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(`Jamf School API Rejected Request: Status ${response.status} - ${JSON.stringify(data)}`);
        }

        const devices = data.devices || data || [];
        console.log(`   ✅ Success! Found ${devices.length} raw Apple devices in Jamf School.`);

        for (const device of devices) {
            // SAFEGUARD: Explicitly cast all extracted values to strings to prevent type errors
            const rawMac = String(device.WiFiMACAddress || device.macAddress || device.ethernetMACAddress || "");
            const serial = String(device.SerialNumber || device.serialNumber || "").toUpperCase().trim();
            
            if (!serial || serial === "UNDEFINED") continue; 

            const cleanMac = rawMac.replace(/[:\-]/g, '').toUpperCase().trim();

            const match = inventory.find(item => 
                (item.serialNumber && item.serialNumber === serial) ||
                (item.cleanMac && item.cleanMac === cleanMac && cleanMac !== "")
            );

            let hardwareType = "Apple Device";
            const modelName = String(device.modelName || device.model || "").toLowerCase();
            
            if (modelName.includes("ipad")) hardwareType = "iPad";
            else if (modelName.includes("mac") || modelName.includes("book")) hardwareType = "MacBook / Mac";
            else if (modelName.includes("apple tv")) hardwareType = "Apple TV";

            const appleDeviceData = {
                descriptive_name: String(device.name || device.deviceName || `${hardwareType} (${serial})`),
                device_status: "Managed", 
                ip_address: String(device.IPAddress || device.ipAddress || "N/A"),
                os: "Apple OS",
                os_version: String(device.OSVersion || device.osVersion || "N/A"),
                last_network_sync: new Date(),
                assigned_user: String(device.ownerName || device.username || "Unassigned"),
                storage_capacity: String(device.capacity || "Unknown"),
                battery_level: String(device.batteryLevel || "Unknown")
            };

            if (match) {
                assetOps.push({
                    updateOne: {
                        filter: { _id: match.id },
                        update: { $set: appleDeviceData },
                        upsert: false
                    }
                });
                updatedCount++;
            } else {
                const generatedId = new ObjectId().toString();
                const newAssetPayload = {
                    ...appleDeviceData,
                    id: serial || generatedId,
                    mac_address: rawMac || "Unknown",
                    serial_number: serial,
                    asset_type: hardwareType,
                    model: String(device.modelName || device.model || "Apple Hardware"),
                    tier: "Tier 2 (Endpoint)",
                    classification: "Standard"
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

        if (assetOps.length > 0) {
            console.log(`\n📦 Flushing ${assetOps.length} cumulative operations directly to MongoDB Atlas...`);
            await assetsColl.bulkWrite(assetOps);
        }

        console.log(`\n--- Jamf School Sync Complete ---`);
        console.log(`> Existing Apple Hardware Enrichments: ${updatedCount}`);
        console.log(`> New Apple Endpoints Auto-Added:      ${addedCount}`);

    } catch (error) {
        console.error("❌ Critical Jamf Sync Failure:", error.message);
    } finally {
        await mongoClient.close();
        process.exit(0);
    }
}

runJamfSync();