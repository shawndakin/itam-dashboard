require('dotenv').config();
const express = require('express');
const { MongoClient, ObjectId } = require('mongodb');
const path = require('path');
const multer = require('multer');
const fs = require('fs');
const csv = require('csv-parser');

const app = express();
const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI;

const upload = multer({ dest: 'uploads/' });

if (!MONGO_URI) {
    console.error("❌ CRITICAL ERROR: MONGO_URI is missing from your environment configuration.");
    process.exit(1);
}

const mongoClient = new MongoClient(MONGO_URI);

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// --- ENDPOINT: DASHBOARD SUMMARY METRICS ---
app.get('/api/v1/dashboard/summary', async (req, res) => {
    try {
        const db = mongoClient.db();
        const totalTrackedAssets = await db.collection('assets').countDocuments({});
        const onlineAssetsCount = await db.collection('assets').countDocuments({ device_status: "Online" });
        const totalManagedUsers = await db.collection('users').countDocuments({});

        res.json({ success: true, metrics: { total_tracked_assets: totalTrackedAssets, online_assets_count: onlineAssetsCount, total_managed_users: totalManagedUsers } });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- ENDPOINT: NESSUS WEB UPLOADER & PARSER ---
app.post('/api/v1/upload/nessus', upload.single('nessus_csv'), async (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, error: "No file was uploaded." });

    const results = [];
    fs.createReadStream(req.file.path)
        .pipe(csv())
        .on('data', (data) => {
            if (data['Host'] && data['Plugin ID']) {
                results.push({
                    plugin_id: data['Plugin ID'],
                    cve: data['CVE'] || 'None',
                    cvss: parseFloat(data['CVSS']) || 0,
                    risk: data['Risk'],
                    host_ip: data['Host'],
                    protocol: data['Protocol'],
                    port: data['Port'],
                    vulnerability_name: data['Name'],
                    synopsis: data['Synopsis'],
                    description: data['Description'],
                    solution: data['Solution'],
                    see_also: data['See Also'] || '',
                    last_seen: new Date()
                });
            }
        })
        .on('end', async () => {
            try {
                const db = mongoClient.db();
                const vulnsColl = db.collection('vulnerabilities');
                let newCount = 0, updateCount = 0;

                for (const item of results) {
                    const filter = { host_ip: item.host_ip, plugin_id: item.plugin_id, port: item.port };
                    const result = await vulnsColl.updateOne(filter, { $set: item }, { upsert: true });
                    if (result.upsertedCount > 0) newCount++;
                    else if (result.modifiedCount > 0) updateCount++;
                }

                fs.unlinkSync(req.file.path);
                res.json({ success: true, message: `Successfully processed ${results.length} vulnerability records! (New: ${newCount}, Updated: ${updateCount})` });
            } catch (err) {
                fs.unlinkSync(req.file.path);
                res.status(500).json({ success: false, error: err.message });
            }
        });
});

app.delete('/api/v1/vulnerabilities', async (req, res) => {
    try {
        const db = mongoClient.db();
        const result = await db.collection('vulnerabilities').deleteMany({});
        res.json({ success: true, message: `Purged ${result.deletedCount} old vulnerability records.` });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/vulnerabilities/grouped', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 15;
        const skip = (page - 1) * limit;

        let matchStage = {};
        if (req.query.risk && req.query.risk !== 'All') matchStage.risk = req.query.risk;
        if (req.query.search) {
            const searchRegex = new RegExp(req.query.search, 'i');
            matchStage.$or = [{ vulnerability_name: searchRegex }, { cve: searchRegex }];
        }

        const db = mongoClient.db();
        const pipeline = [
            { $match: matchStage },
            {
                $group: {
                    _id: "$plugin_id",
                    vulnerability_name: { $first: "$vulnerability_name" },
                    cve: { $first: "$cve" },
                    cvss: { $first: "$cvss" },
                    risk: { $first: "$risk" },
                    synopsis: { $first: "$synopsis" },
                    host_count: { $sum: 1 }
                }
            },
            { $sort: { cvss: -1, host_count: -1 } },
            { $skip: skip },
            { $limit: limit }
        ];

        const data = await db.collection('vulnerabilities').aggregate(pipeline).toArray();
        const countPipeline = [ { $match: matchStage }, { $group: { _id: "$plugin_id" } }, { $count: "total" } ];
        const totalResult = await db.collection('vulnerabilities').aggregate(countPipeline).toArray();
        const total = totalResult.length > 0 ? totalResult[0].total : 0;

        res.json({ success: true, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/vulnerabilities/plugin/:id', async (req, res) => {
    try {
        const targetPlugin = req.params.id;
        const db = mongoClient.db();
        const pipeline = [
            { $match: { plugin_id: targetPlugin } },
            { $lookup: { from: "assets", localField: "host_ip", foreignField: "ip_address", as: "asset_details" } },
            { $unwind: { path: "$asset_details", preserveNullAndEmptyArrays: true } }
        ];

        const data = await db.collection('vulnerabilities').aggregate(pipeline).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- ENDPOINT: TABS -> HARDWARE STREAM ---
app.get('/api/v1/assets', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = req.query.limit === 'All' ? 0 : (parseInt(req.query.limit) || 15);
        const skip = (page - 1) * (limit || 0);

        let matchStage = {};
        if (req.query.asset_type) matchStage.asset_type = req.query.asset_type;
        if (req.query.search) {
            const searchRegex = new RegExp(req.query.search, 'i');
            matchStage.$or = [{ descriptive_name: searchRegex }, { asset_custodian: searchRegex }, { serial_number: searchRegex }, { mac_address: searchRegex }, { ip_address: searchRegex }, { model: searchRegex }];
        }

        const db = mongoClient.db();
        const pipeline = [
            { $match: matchStage },
            {
                $addFields: {
                    normalized_lookup_emails: {
                        $cond: {
                            if: { $regexMatch: { input: { $ifNull: ["$asset_custodian", ""] }, regex: /@/ } },
                            then: [{ $toLower: "$asset_custodian" }],
                            else: {
                                $let: {
                                    vars: { dotted: { $replaceAll: { input: { $toLower: { $ifNull: ["$asset_custodian", ""] } }, find: " ", replacement: "." } } },
                                    in: [ { $concat: ["$$dotted", "@staff.nctschools.org"] }, { $concat: ["$$dotted", "@student.nctschools.org"] } ]
                                }
                            }
                        }
                    }
                }
            },
            { $lookup: { from: "users", localField: "normalized_lookup_emails", foreignField: "_id", as: "custodian_profile" } },
            { $unwind: { path: "$custodian_profile", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: "vulnerabilities", localField: "ip_address", foreignField: "host_ip", as: "vulnerabilities" } }
        ];

        if (limit > 0) pipeline.push({ $skip: skip }, { $limit: limit });

        const data = await db.collection('assets').aggregate(pipeline).toArray();
        const total = await db.collection('assets').countDocuments(matchStage);

        res.json({ success: true, pagination: { total, page, limit: limit || total, totalPages: limit > 0 ? Math.ceil(total / limit) : 1 }, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- 👉 NEW: ADD A MANUAL HARDWARE ASSET ---
app.post('/api/v1/assets', async (req, res) => {
    try {
        const db = mongoClient.db();
        const newAsset = {
            descriptive_name: req.body.descriptive_name || 'Manual Device',
            asset_type: req.body.asset_type || 'Unclassified',
            model: req.body.model || 'Unknown',
            asset_custodian: req.body.asset_custodian || '',
            serial_number: req.body.serial_number || '',
            mac_address: req.body.mac_address || '',
            ip_address: req.body.ip_address || '',
            device_status: 'Online', 
            source: 'manual', // 👉 CRUCIAL: Protects it from sync overrides and allows safe deletion
            created_at: new Date()
        };
        const result = await db.collection('assets').insertOne(newAsset);
        res.json({ success: true, data: result });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- 👉 NEW: DELETE A MANUAL HARDWARE ASSET ---
app.delete('/api/v1/assets/:id', async (req, res) => {
    try {
        const db = mongoClient.db();
        const queryId = req.params.id;
        
        let matchConditions = [{ _id: queryId }];
        if (ObjectId.isValid(queryId)) matchConditions.push({ _id: new ObjectId(queryId) });

        // Verify it exists and is allowed to be deleted
        const asset = await db.collection('assets').findOne({ $or: matchConditions });
        if (!asset) return res.status(404).json({ success: false, error: 'Asset not found.' });
        
        if (asset.source !== 'manual') {
            return res.status(403).json({ success: false, error: 'Cannot delete automated system assets.' });
        }

        await db.collection('assets').deleteOne({ $or: matchConditions });
        res.json({ success: true, message: 'Device successfully deleted.' });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/assets/:id', async (req, res) => {
    try {
        const db = mongoClient.db();
        const queryId = req.params.id;
        let matchConditions = [{ _id: queryId }];
        if (ObjectId.isValid(queryId)) {
            matchConditions.push({ _id: new ObjectId(queryId) });
        }

        const pipeline = [
            { $match: { $or: matchConditions } },
            {
                $addFields: {
                    normalized_lookup_emails: {
                        $cond: {
                            if: { $regexMatch: { input: { $ifNull: ["$asset_custodian", ""] }, regex: /@/ } },
                            then: [{ $toLower: "$asset_custodian" }],
                            else: {
                                $let: {
                                    vars: { dotted: { $replaceAll: { input: { $toLower: { $ifNull: ["$asset_custodian", ""] } }, find: " ", replacement: "." } } },
                                    in: [ { $concat: ["$$dotted", "@staff.nctschools.org"] }, { $concat: ["$$dotted", "@student.nctschools.org"] } ]
                                }
                            }
                        }
                    }
                }
            },
            { $lookup: { from: "users", localField: "normalized_lookup_emails", foreignField: "_id", as: "custodian_profile" } },
            { $unwind: { path: "$custodian_profile", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: "vulnerabilities", localField: "ip_address", foreignField: "host_ip", as: "vulnerabilities" } }
        ];

        const data = await db.collection('assets').aggregate(pipeline).toArray();
        if(data.length > 0) res.json({ success: true, data: data[0] });
        else res.json({ success: false, error: 'Asset not found in database.' });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/users', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 15;
        const skip = (page - 1) * limit;

        let query = {};
        if (req.query.role && req.query.role !== 'All') query.role = req.query.role; 
        if (req.query.mfa && req.query.mfa !== 'All') query.mfa_active = req.query.mfa === 'Active'; 
        if (req.query.search) {
            const searchRegex = new RegExp(req.query.search, 'i');
            query.$or = [{ _id: searchRegex }, { role: searchRegex }, { domain: searchRegex }];
        }

        const db = mongoClient.db();
        const data = await db.collection('users').find(query).skip(skip).limit(limit).toArray();
        const total = await db.collection('users').countDocuments(query);

        res.json({ success: true, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/apps', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 15;
        const skip = (page - 1) * limit;

        let matchStage = {};
        if (req.query.search) {
            const searchRegex = new RegExp(req.query.search, 'i');
            matchStage.$or = [{ app_name: searchRegex }, { name: searchRegex }, { vendor: searchRegex }, { classification: searchRegex }];
        }

        const db = mongoClient.db();
        const pipeline = [
            { $match: matchStage },
            {
                $group: {
                    _id: { $ifNull: ["$client_id", "$app_name"] },
                    app_name: { $first: "$app_name" },
                    client_id: { $first: "$client_id" },
                    vendor: { $first: "$vendor" },
                    classification: { $first: "$classification" },
                    last_sync_timestamp: { $max: "$last_sync_seen" },
                    active_installations: { $sum: 1 }
                }
            },
            { $sort: { active_installations: -1 } },
            { $skip: skip },
            { $limit: limit }
        ];

        const data = await db.collection('apps').aggregate(pipeline).toArray();
        const countPipeline = [ { $match: matchStage }, { $group: { _id: { $ifNull: ["$client_id", "$app_name"] } } }, { $count: "total" } ];
        const totalResult = await db.collection('apps').aggregate(countPipeline).toArray();
        const total = totalResult.length > 0 ? totalResult[0].total : 0;

        res.json({ success: true, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/users/:id', async (req, res) => {
    try {
        const targetUser = String(req.params.id).toLowerCase();
        const db = mongoClient.db();
        const data = await db.collection('users').findOne({ _id: targetUser });
        if (data) res.json({ success: true, data });
        else res.json({ success: false, error: 'User profile not found.' });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/users/:id/devices', async (req, res) => {
    try {
        const targetUser = String(req.params.id).toLowerCase();
        const db = mongoClient.db();
        const pipeline = [
            {
                $addFields: {
                    normalized_lookup_emails: {
                        $cond: {
                            if: { $regexMatch: { input: { $ifNull: ["$asset_custodian", ""] }, regex: /@/ } },
                            then: [{ $toLower: "$asset_custodian" }],
                            else: {
                                $let: {
                                    vars: { dotted: { $replaceAll: { input: { $toLower: { $ifNull: ["$asset_custodian", ""] } }, find: " ", replacement: "." } } },
                                    in: [ { $concat: ["$$dotted", "@staff.nctschools.org"] }, { $concat: ["$$dotted", "@student.nctschools.org"] } ]
                                }
                            }
                        }
                    }
                }
            },
            { $match: { normalized_lookup_emails: targetUser } },
            { $lookup: { from: "users", localField: "normalized_lookup_emails", foreignField: "_id", as: "custodian_profile" } },
            { $unwind: { path: "$custodian_profile", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: "vulnerabilities", localField: "ip_address", foreignField: "host_ip", as: "vulnerabilities" } }
        ];

        const data = await db.collection('assets').aggregate(pipeline).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/users/:id/apps', async (req, res) => {
    try {
        const targetUser = String(req.params.id).toLowerCase();
        const db = mongoClient.db();
        const data = await db.collection('apps').find({ user_email: targetUser }).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/apps/:id/users', async (req, res) => {
    try {
        const targetApp = req.params.id;
        const db = mongoClient.db();
        const pipeline = [
            { $match: { $or: [{ client_id: targetApp }, { app_name: targetApp }] } },
            { $lookup: { from: "users", localField: "user_email", foreignField: "_id", as: "user_profile" } },
            { $unwind: { path: "$user_profile", preserveNullAndEmptyArrays: true } }
        ];

        const data = await db.collection('apps').aggregate(pipeline).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/vulnerabilities/:ip', async (req, res) => {
    try {
        const targetIp = req.params.ip;
        const db = mongoClient.db();
        const data = await db.collection('vulnerabilities').find({ host_ip: targetIp }).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

async function startServer() {
    try {
        await mongoClient.connect();
        console.log("✅ Database Engine Linked Successfully.");
        app.listen(PORT, () => console.log(`🚀 ITAM Unified Hub Active on port ${PORT}`));
    } catch (err) {
        console.error("❌ App initialization aborted:", err.message);
        process.exit(1);
    }
}

startServer();