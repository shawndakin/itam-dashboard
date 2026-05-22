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

// --- ENDPOINT: DASHBOARD CUMULATIVE METRICS SUMMARY ---
app.get('/api/v1/dashboard/summary', async (req, res) => {
    try {
        const db = mongoClient.db();
        const totalTrackedAssets = await db.collection('assets').countDocuments({});
        const onlineAssetsCount = await db.collection('assets').countDocuments({ device_status: "Online" });
        const totalManagedUsers = await db.collection('users').countDocuments({});

        res.json({
            success: true,
            metrics: {
                total_tracked_assets: totalTrackedAssets,
                online_assets_count: onlineAssetsCount,
                total_managed_users: totalManagedUsers
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// --- ENDPOINT: SEARCH, FILTER, AND SELF-HEALING USER STITCHING ---
app.get('/api/v1/assets', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = req.query.limit === 'All' ? 0 : (parseInt(req.query.limit) || 15);
        const skip = (page - 1) * (limit || 0);

        let matchStage = {};
        if (req.query.asset_type) {
            matchStage.asset_type = req.query.asset_type;
        }
        if (req.query.search) {
            const searchRegex = new RegExp(req.query.search, 'i');
            matchStage.$or = [
                { descriptive_name: searchRegex },
                { asset_custodian: searchRegex },
                { serial_number: searchRegex },
                { mac_address: searchRegex },
                { ip_address: searchRegex },
                { model: searchRegex }
            ];
        }

        const db = mongoClient.db();
        const assetsColl = db.collection('assets');

        // Dynamic Aggregation Engine with Identity Matching Fallbacks
        const pipeline = [
            { $match: matchStage },
            
            // 🧠 PHASE 1: SELF-HEALING STRING NORMALIZATION
            {
                $addFields: {
                    normalized_lookup_emails: {
                        $cond: {
                            // Check if the custodian string contains an email symbol
                            if: { $regexMatch: { input: { $ifNull: ["$asset_custodian", ""] }, regex: /@/ } },
                            // If it does, simply lowercase it to fix capitalization differences
                            then: [{ $toLower: "$asset_custodian" }],
                            // If it's just "First Last", convert space to dot and generate domain guesses
                            else: {
                                $let: {
                                    vars: {
                                        dotted: { $replaceAll: { input: { $toLower: { $ifNull: ["$asset_custodian", ""] } }, find: " ", replacement: "." } }
                                    },
                                    in: [
                                        { $concat: ["$$dotted", "@staff.nctschools.org"] },
                                        { $concat: ["$$dotted", "@student.nctschools.org"] }
                                    ]
                                }
                            }
                        }
                    }
                }
            },

            // 👥 PHASE 2: STREAMLINED DATA JOIN
            {
                $lookup: {
                    from: "users",
                    localField: "normalized_lookup_emails", // Matches against our clean array of options
                    foreignField: "_id",
                    as: "custodian_profile"
                }
            },
            {
                $unwind: {
                    path: "$custodian_profile",
                    preserveNullAndEmptyArrays: true
                }
            }
        ];

        if (limit > 0) {
            pipeline.push({ $skip: skip }, { $limit: limit });
        }

        const data = await assetsColl.aggregate(pipeline).toArray();
        const total = await assetsColl.countDocuments(matchStage);

        res.json({
            success: true,
            pagination: {
                total,
                page,
                limit: limit || total,
                totalPages: limit > 0 ? Math.ceil(total / limit) : 1
            },
            data
        });

    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

async function startServer() {
    try {
        console.log("Connecting to MongoDB Atlas Cluster Node...");
        await mongoClient.connect();
        console.log("✅ Database Engine Linked Successfully.");
        
        app.listen(PORT, () => {
            console.log(`🚀 ITAM Unified Application Active on port ${PORT}`);
        });
    } catch (err) {
        console.error("❌ App initialization aborted:", err.message);
        process.exit(1);
    }
}

startServer();