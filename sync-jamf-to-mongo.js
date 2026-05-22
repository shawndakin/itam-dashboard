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
            
            // 1. SURGICAL MAC EXTRACTION (Digging into the networkInformation object!)
            let rawMac = "";
            if (device.networkInformation) {
                rawMac = device.networkInformation.WiFiMAC || device.networkInformation.ethernetMAC || "";
            }
            if (!rawMac) {
                rawMac = device.wifiMacAddress || device.macAddress || device.WiFiMACAddress || device.ethernetMACAddress || "";
            }
            const cleanMac = String(rawMac).replace(/[:\-]/g, '').toUpperCase().trim();
            
            // 2. SAFE SERIAL EXTRACTION
            const serial = String(device.serialNumber || device.SerialNumber || "").toUpperCase().trim();
            if (!serial || serial === "UNDEFINED") continue; 

            // 3. SURGICAL IP EXTRACTION
            let ipAddr = "N/A";
            if (device.networkInformation && device.networkInformation.IPAddress) {
                ipAddr = device.networkInformation.IPAddress;
            } else if (device.ipAddress || device.IPAddress) {
                ipAddr = device.ipAddress || device.IPAddress;
            }

            // 4. SAFE MODEL EXTRACTION
            let rawModel = device.modelName || device.model || device.deviceModel || "Apple Hardware";
            if (rawModel !== null && typeof rawModel === 'object') {
                rawModel = rawModel.name || rawModel.identifier || rawModel.description || "Apple Hardware";
            }
            const cleanModel = String(rawModel);
            const modelNameLower = cleanModel.toLowerCase();

            // 5. SAFE CUSTODIAN EXTRACTION
            let custodian = "Unassigned";
            if (device.owner && typeof device.owner === 'object') {
                custodian = device.owner.email || device.owner.username || device.owner.fullName || "Unassigned";
            } else if (device.ownerName || device.username || device.emailAddress) {
                custodian = device.ownerName || device.username || device.emailAddress;
            }

            // Assign Device Type
            let hardwareType = "Apple Device";
            if (modelNameLower.includes("ipad")) hardwareType = "iPad";
            else if (modelNameLower.includes("mac") || modelNameLower.includes("book")) hardwareType = "MacBook / Mac";
            else if (modelNameLower.includes("apple tv")) hardwareType = "Apple TV";

            // Match based on Serial OR the newly extracted clean MAC
            const match = inventory.find(item => 
                (item.serialNumber && item.serialNumber === serial) ||
                (item.cleanMac && item.cleanMac === cleanMac && cleanMac !== "")
            );

            // 👉 FIX: Added authoritative 'serial_number' to the base payload to overwrite bad DB entries
            const appleDeviceData = {
                descriptive_name: String(device.name || device.deviceName || `${hardwareType} (${serial})`),
                mac_address: rawMac || "Unknown", 
                serial_number: serial, // Forces MongoDB to absorb the true Jamf serial!
                model: cleanModel,
                asset_custodian: String(custodian),
                device_status: "Managed", 
                ip_address: String(ipAddr), // Pushes the newly discovered nested IP
                os: "Apple OS",
                os_version: String(device.osVersion || device.OSVersion || "N/A"),
                last_network_sync: new Date(),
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
                    asset_type: hardwareType,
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