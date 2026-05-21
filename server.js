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
app.use(express.static(path.join(__dirname, 'public')));

// 2. DATABASE SETUP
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

        // API B: Live Asset Stream (Pagination, Type Filters, & Global Multi-Field Search)
        app.get('/api/v1/assets', async (req, res) => {
            try {
                const assetsColl = db.collection('assets');
                
                // Parse Pagination parameters
                const page = parseInt(req.query.page, 10) || 1;
                const limit = req.query.limit === 'All' ? 0 : (parseInt(req.query.limit, 10) || 15);
                
                const filterType = req.query.asset_type;
                const searchKeyword = req.query.search;
                
                // Initialize clean MongoDB compound query architecture
                let query = {};

                // 1. Apply asset_type dropdown filtering
                if (filterType && filterType !== 'All') {
                    query.asset_type = filterType;
                }

                // 2. Apply dynamic Multi-Field Wildcard Text Query
                if (searchKeyword && searchKeyword.trim() !== "") {
                    const cleanKeyword = searchKeyword.trim();
                    
                    // Force MongoDB to run case-insensitive regex patterns matching any of the 5 key targets
                    query.$or = [
                        { descriptive_name: { $regex: cleanKeyword, $options: 'i' } },
                        { asset_custodian: { $regex: cleanKeyword, $options: 'i' } },
                        { _id: { $regex: cleanKeyword, $options: 'i' } }, // Chromebook Serial Numbers are stored in _id
                        { mac_address: { $regex: cleanKeyword, $options: 'i' } },
                        { ip_address: { $regex: cleanKeyword, $options: 'i' } }
                    ];
                }

                // Run Paginated Math
                const totalCount = await assetsColl.countDocuments(query);
                const skip = limit === 0 ? 0 : (page - 1) * limit;

                let cursor = assetsColl.find(query).sort({ last_network_sync: -1 });
                if (skip > 0) cursor = cursor.skip(skip);
                if (limit > 0) cursor = cursor.limit(limit);

                const results = await cursor.toArray();
                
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