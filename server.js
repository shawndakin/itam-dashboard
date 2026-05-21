require('dotenv').config();
const express = require('express');
const { MongoClient } = require('mongodb');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 8080;
const MONGO_URI = process.env.MONGO_URI;

if (!MONGO_URI) {
    console.error("❌ CRITICAL ERROR: MONGO_URI environment variable is missing!");
    process.exit(1);
}

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const mongoClient = new MongoClient(MONGO_URI);
let db;

async function startServer() {
    try {
        await mongoClient.connect();
        db = mongoClient.db();
        console.log("🔌 Successfully connected to cloud MongoDB Atlas Instance.");

        // API A: Top Level Metrics
        app.get('/api/v1/dashboard/summary', async (req, res) => {
            try {
                const usersColl = db.collection('users');
                const assetsColl = db.collection('assets');

                const totalUsers = await usersColl.countDocuments();
                const totalAssets = await assetsColl.countDocuments();
                const onlineAssets = await assetsColl.countDocuments({ device_status: { $in: ["Online", "Managed"] } });

                res.json({
                    success: true,
                    metrics: {
                        total_managed_users: totalUsers,
                        total_tracked_assets: totalAssets,
                        online_assets_count: onlineAssets
                    }
                });
            } catch (err) {
                res.status(500).json({ success: false, error: err.message });
            }
        });

        // API B: Live Asset Stream (Upgraded with Pagination & Dynamic Limits)
        app.get('/api/v1/assets', async (req, res) => {
            try {
                const assetsColl = db.collection('assets');
                
                // 1. Parse Pagination Parameters
                const page = parseInt(req.query.page, 10) || 1;
                // If 'All' is passed, set limit to 0 (MongoDB's code for "no limit")
                const limit = req.query.limit === 'All' ? 0 : (parseInt(req.query.limit, 10) || 15);
                const filterType = req.query.asset_type;
                
                // 2. Build Query
                let query = {};
                if (filterType && filterType !== 'All') {
                    query.asset_type = filterType;
                }

                // 3. Count total matching documents for frontend math
                const totalCount = await assetsColl.countDocuments(query);
                
                // 4. Calculate records to skip
                const skip = limit === 0 ? 0 : (page - 1) * limit;

                // 5. Execute paginated query
                let cursor = assetsColl.find(query).sort({ last_network_sync: -1 });
                if (skip > 0) cursor = cursor.skip(skip);
                if (limit > 0) cursor = cursor.limit(limit);

                const results = await cursor.toArray();
                
                // 6. Return payload with pagination metadata
                res.json({ 
                    success: true, 
                    data: results,
                    pagination: {
                        total: totalCount,
                        page: page,
                        limit: limit === 0 ? totalCount : limit,
                        totalPages: limit === 0 ? 1 : Math.ceil(totalCount / limit)
                    }
                });
            } catch (err) {
                res.status(500).json({ success: false, error: err.message });
            }
        });

        app.get('/', (req, res) => {
            res.sendFile(path.join(__dirname, 'public', 'index.html'));
        });

        app.listen(PORT, () => {
            console.log(`🚀 ITAM Engine live on port: ${PORT}`);
        });

    } catch (error) {
        console.error("❌ Failed to connect to MongoDB:", error.message);
        process.exit(1);
    }
}

startServer();