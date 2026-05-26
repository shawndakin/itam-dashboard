require('dotenv').config();
const express = require('express');
const { MongoClient } = require('mongodb');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI;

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
            { $unwind: { path: "$custodian_profile", preserveNullAndEmptyArrays: true } }
        ];

        if (limit > 0) pipeline.push({ $skip: skip }, { $limit: limit });

        const data = await db.collection('assets').aggregate(pipeline).toArray();
        const total = await db.collection('assets').countDocuments(matchStage);

        res.json({ success: true, pagination: { total, page, limit: limit || total, totalPages: limit > 0 ? Math.ceil(total / limit) : 1 }, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- ENDPOINT: TABS -> USER DIRECTORY STREAM ---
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

// --- ENDPOINT: TABS -> APPLICATION FOOTPRINT STREAM ---
app.get('/api/v1/apps', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 15;
        const skip = (page - 1) * limit;

        let query = {};
        if (req.query.search) {
            const searchRegex = new RegExp(req.query.search, 'i');
            query.$or = [{ app_name: searchRegex }, { name: searchRegex }, { vendor: searchRegex }, { classification: searchRegex }];
        }

        const db = mongoClient.db();
        const data = await db.collection('apps').find(query).skip(skip).limit(limit).toArray();
        const total = await db.collection('apps').countDocuments(query);

        res.json({ success: true, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- NEW ENDPOINT: GET SINGLE DIRECTORY USER BY EMAIL ---
app.get('/api/v1/users/:id', async (req, res) => {
    try {
        const targetUser = String(req.params.id).toLowerCase();
        const db = mongoClient.db();
        const data = await db.collection('users').findOne({ _id: targetUser });
        
        if (data) res.json({ success: true, data });
        else res.json({ success: false, error: 'User profile not found in directory.' });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- ENDPOINT: GET ASSETS BY USER EMAIL ---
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
            { $match: { normalized_lookup_emails: targetUser } }
        ];

        const data = await db.collection('assets').aggregate(pipeline).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- ENDPOINT: GET APPS BY USER EMAIL ---
app.get('/api/v1/users/:id/apps', async (req, res) => {
    try {
        const targetUser = String(req.params.id).toLowerCase();
        const db = mongoClient.db();
        const data = await db.collection('apps').find({ user_email: targetUser }).toArray();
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

startServer();require('dotenv').config();
const express = require('express');
const { MongoClient } = require('mongodb');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI;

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
            { $unwind: { path: "$custodian_profile", preserveNullAndEmptyArrays: true } }
        ];

        if (limit > 0) pipeline.push({ $skip: skip }, { $limit: limit });

        const data = await db.collection('assets').aggregate(pipeline).toArray();
        const total = await db.collection('assets').countDocuments(matchStage);

        res.json({ success: true, pagination: { total, page, limit: limit || total, totalPages: limit > 0 ? Math.ceil(total / limit) : 1 }, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- ENDPOINT: TABS -> USER DIRECTORY STREAM ---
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

// --- ENDPOINT: TABS -> APPLICATION FOOTPRINT STREAM ---
app.get('/api/v1/apps', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 15;
        const skip = (page - 1) * limit;

        let query = {};
        if (req.query.search) {
            const searchRegex = new RegExp(req.query.search, 'i');
            query.$or = [{ app_name: searchRegex }, { name: searchRegex }, { vendor: searchRegex }, { classification: searchRegex }];
        }

        const db = mongoClient.db();
        const data = await db.collection('apps').find(query).skip(skip).limit(limit).toArray();
        const total = await db.collection('apps').countDocuments(query);

        res.json({ success: true, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- NEW ENDPOINT: GET SINGLE DIRECTORY USER BY EMAIL ---
app.get('/api/v1/users/:id', async (req, res) => {
    try {
        const targetUser = String(req.params.id).toLowerCase();
        const db = mongoClient.db();
        const data = await db.collection('users').findOne({ _id: targetUser });
        
        if (data) res.json({ success: true, data });
        else res.json({ success: false, error: 'User profile not found in directory.' });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- ENDPOINT: GET ASSETS BY USER EMAIL ---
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
            { $match: { normalized_lookup_emails: targetUser } }
        ];

        const data = await db.collection('assets').aggregate(pipeline).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- ENDPOINT: GET APPS BY USER EMAIL ---
app.get('/api/v1/users/:id/apps', async (req, res) => {
    try {
        const targetUser = String(req.params.id).toLowerCase();
        const db = mongoClient.db();
        const data = await db.collection('apps').find({ user_email: targetUser }).toArray();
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