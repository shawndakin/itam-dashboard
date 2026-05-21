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

// 1. MIDDLEWARE PIPELINE
app.use(cors());
app.use(express.json());

// SECURE STATIC ROUTING: Serve files only from the 'public' directory
app.use(express.static(path.join(__dirname, 'public')));

// 2. DATABASE SETUP
const mongoClient = new MongoClient(MONGO_URI);
let db;

async function startServer() {
    try {
        await mongoClient.connect();
        db = mongoClient.db();
        console.log("🔌 Successfully connected to cloud MongoDB Atlas Instance.");

        // 3. API ENDPOINTS

        // API A: Top Level Metrics (Dashboard Summary)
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

        // API B: Live Asset Stream (Now supports 'asset_type' filtering)
        app.get('/api/v1/assets', async (req, res) => {
            try {
                const assetsColl = db.collection('assets');
                const limit = parseInt(req.query.limit, 10) || 15;
                const filterType = req.query.asset_type;
                
                // Build the database query dynamically based on the frontend dropdown
                let query = {};
                if (filterType && filterType !== 'All') {
                    query.asset_type = filterType;
                }

                const results = await assetsColl.find(query)
                                                .sort({ last_network_sync: -1 })
                                                .limit(limit)
                                                .toArray();
                
                res.json({ success: true, data: results });
            } catch (err) {
                res.status(500).json({ success: false, error: err.message });
            }
        });

        // FRONTEND ROUTE: Explicitly target the index.html inside the 'public' folder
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