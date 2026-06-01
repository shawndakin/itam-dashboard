require('dotenv').config();
const express = require('express');
const { MongoClient, ObjectId } = require('mongodb');
const path = require('path');
const multer = require('multer');
const fs = require('fs');
const csv = require('csv-parser');

const session = require('express-session');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;

const app = express();
const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI;
const upload = multer({ dest: 'uploads/' });

if (!MONGO_URI) {
    console.error("❌ CRITICAL ERROR: MONGO_URI is missing from your environment configuration.");
    process.exit(1);
}

const mongoClient = new MongoClient(MONGO_URI);

app.use(express.json());

// ==========================================
// 👉 SECURITY & AUTHENTICATION BOUNCER
// ==========================================

// Trust the Render load balancers
app.set('trust proxy', 1);

app.use(session({
    secret: process.env.SESSION_SECRET || 'nct-fallback-secret-key-1029384756',
    resave: true, 
    saveUninitialized: true,
    cookie: { 
        maxAge: 24 * 60 * 60 * 1000 // 24 hour session
    }
}));

app.use(passport.initialize());
app.use(passport.session());

passport.use(new GoogleStrategy({
    clientID: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackURL: '/auth/google/callback', 
    proxy: true 
  },
  function(accessToken, refreshToken, profile, cb) {
      // 👉 FIXED: Grab email, force lowercase, and strip out any hidden white space
      const email = profile.emails && profile.emails[0] ? profile.emails[0].value.toLowerCase().trim() : '';
      
      // Console log so you can monitor logins in your Render Logs tab
      console.log(`✉️ Google Auth attempt from email: "${email}"`);
      
      // 👉 FIXED: Explicitly check for staff and student subdomain structures
      if (email.endsWith('@staff.nctschools.org') || email.endsWith('@student.nctschools.org') || email.endsWith('@nctschools.org')) {
          console.log(`✅ Access granted for: "${email}"`);
          return cb(null, profile);
      } else {
          console.log(`❌ Access denied (unauthorized domain) for: "${email}"`);
          return cb(null, false, { message: 'Unauthorized domain. NCT Schools accounts only.' });
      }
  }
));

passport.serializeUser((user, cb) => cb(null, user));
passport.deserializeUser((obj, cb) => cb(null, obj));

// Auth Routes
app.get('/auth/google', passport.authenticate('google', { scope: ['profile', 'email'] }));

app.get('/auth/google/callback', 
  passport.authenticate('google', { failureRedirect: '/unauthorized' }),
  (req, res) => { 
      // Force the session to save to memory before redirecting to the dashboard
      req.session.save(() => {
          res.redirect('/');
      });
  }
);

app.get('/unauthorized', (req, res) => {
    res.status(403).send('<div style="font-family:sans-serif;text-align:center;padding:50px;"><h2>403 Forbidden</h2><p>You must use an @staff.nctschools.org Google Workspace account to access this tool.</p><br><a href="/auth/google" style="padding:10px 20px;background:#0ea5e9;color:white;text-decoration:none;border-radius:5px;">Try Again</a></div>');
});

app.get('/logout', (req, res) => {
    req.logout(() => { res.redirect('/auth/google'); });
});

// THE WALL: Protect everything below this line
app.use((req, res, next) => {
    if (req.isAuthenticated()) return next();
    res.redirect('/auth/google');
});

// Serve frontend HTML/JS *only* if they passed the wall
app.use(express.static(path.join(__dirname, 'public')));

// ==========================================
// END SECURITY BLOCK
// ==========================================

// --- CORE DASHBOARD & IMPORT METRICS ---
app.get('/api/v1/dashboard/summary', async (req, res) => {
    try {
        const db = mongoClient.db();
        const totalTrackedAssets = await db.collection('assets').countDocuments({});
        const onlineAssetsCount = await db.collection('assets').countDocuments({ device_status: "Online" });
        const totalManagedUsers = await db.collection('users').countDocuments({});
        res.json({ success: true, metrics: { total_tracked_assets: totalTrackedAssets, online_assets_count: onlineAssetsCount, total_managed_users: totalManagedUsers } });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- EXECUTIVE POSTURE DASHBOARD ---
app.get('/api/v1/dashboard/executive', async (req, res) => {
    try {
        const db = mongoClient.db();

        const mfaViolations = await db.collection('users').find({
            $and: [
                { $or: [{ mfa_active: false }, { mfa_active: null }, { mfa_active: "Disabled" }, { mfa_active: { $exists: false } }] },
                { $or: [ { "compliance_framework.system_access": 1 }, { "compliance_framework.financial_authority": 1 } ] }
            ]
        }).toArray();

        const toxicPipeline = [
            { $match: { "compliance_framework.tier": 1 } },
            { $addFields: { normalized_lookup_emails: { $cond: { if: { $regexMatch: { input: { $ifNull: ["$asset_custodian", ""] }, regex: /@/ } }, then: [{ $toLower: "$asset_custodian" }], else: { $let: { vars: { dotted: { $replaceAll: { input: { $toLower: { $ifNull: ["$asset_custodian", ""] } }, find: " ", replacement: "." } } }, in: [ { $concat: ["$$dotted", "@staff.nctschools.org"] }, { $concat: ["$$dotted", "@student.nctschools.org"] } ] } } } } } },
            { $lookup: { from: "users", localField: "normalized_lookup_emails", foreignField: "_id", as: "user" } },
            { $unwind: "$user" },
            { $addFields: {
                user_sys: { $ifNull: ["$user.compliance_framework.system_access", 3] },
                user_dat: { $ifNull: ["$user.compliance_framework.data_classification", 1] },
                user_fin: { $ifNull: ["$user.compliance_framework.financial_authority", 3] }
            }},
            { $addFields: { user_risk_score: { $subtract: [12, { $add: ["$user_sys", "$user_dat", "$user_fin"] }] } } },
            { $match: { user_risk_score: { $gte: 8 } } },
            { $lookup: { from: "vulnerabilities", localField: "ip_address", foreignField: "host_ip", as: "vulns" } },
            { $match: { "vulns.risk": "Critical" } }
        ];
        const toxicAssets = await db.collection('assets').aggregate(toxicPipeline).toArray();

        const roguePipeline = [
            { $group: { _id: "$host_ip", vulnCount: { $sum: 1 }, criticals: { $sum: { $cond: [{ $eq: ["$risk", "Critical"] }, 1, 0] } } } },
            { $lookup: { from: "assets", localField: "_id", foreignField: "ip_address", as: "asset" } },
            { $match: { asset: { $size: 0 } } },
            { $sort: { criticals: -1, vulnCount: -1 } }
        ];
        const rogueDevices = await db.collection('vulnerabilities').aggregate(roguePipeline).toArray();

        res.json({ success: true, data: { mfa_violations: mfaViolations, toxic_assets: toxicAssets, rogue_devices: rogueDevices } });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.post('/api/v1/upload/nessus', upload.single('nessus_csv'), async (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, error: "No file was uploaded." });
    const results = [];
    fs.createReadStream(req.file.path).pipe(csv())
        .on('data', (data) => {
            if (data['Host'] && data['Plugin ID']) {
                results.push({
                    plugin_id: data['Plugin ID'], cve: data['CVE'] || 'None', cvss: parseFloat(data['CVSS']) || 0,
                    risk: data['Risk'], host_ip: data['Host'], protocol: data['Protocol'], port: data['Port'],
                    vulnerability_name: data['Name'], synopsis: data['Synopsis'], description: data['Description'],
                    solution: data['Solution'], see_also: data['See Also'] || '', last_seen: new Date()
                });
            }
        })
        .on('end', async () => {
            try {
                const db = mongoClient.db();
                let newCount = 0, updateCount = 0;
                for (const item of results) {
                    const result = await db.collection('vulnerabilities').updateOne(
                        { host_ip: item.host_ip, plugin_id: item.plugin_id, port: item.port },
                        { $set: item }, { upsert: true }
                    );
                    if (result.upsertedCount > 0) newCount++; else if (result.modifiedCount > 0) updateCount++;
                }
                fs.unlinkSync(req.file.path);
                res.json({ success: true, message: `Processed ${results.length} vulnerability records! (New: ${newCount}, Updated: ${updateCount})` });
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
            const regex = new RegExp(req.query.search, 'i');
            matchStage.$or = [{ vulnerability_name: regex }, { cve: regex }];
        }

        const db = mongoClient.db();
        const pipeline = [
            { $match: matchStage },
            { $group: { _id: "$plugin_id", vulnerability_name: { $first: "$vulnerability_name" }, cve: { $first: "$cve" }, cvss: { $first: "$cvss" }, risk: { $first: "$risk" }, synopsis: { $first: "$synopsis" }, host_count: { $sum: 1 } } },
            { $sort: { cvss: -1, host_count: -1 } }, { $skip: skip }, { $limit: limit }
        ];

        const data = await db.collection('vulnerabilities').aggregate(pipeline).toArray();
        const countPipeline = [ { $match: matchStage }, { $group: { _id: "$plugin_id" } }, { $count: "total" } ];
        const totalResult = await db.collection('vulnerabilities').aggregate(countPipeline).toArray();
        res.json({ success: true, pagination: { total: totalResult.length ? totalResult[0].total : 0, page, limit, totalPages: Math.ceil((totalResult.length ? totalResult[0].total : 0) / limit) }, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/vulnerabilities/plugin/:id', async (req, res) => {
    try {
        const db = mongoClient.db();
        const data = await db.collection('vulnerabilities').aggregate([
            { $match: { plugin_id: req.params.id } },
            { $lookup: { from: "assets", localField: "host_ip", foreignField: "ip_address", as: "asset_details" } },
            { $unwind: { path: "$asset_details", preserveNullAndEmptyArrays: true } }
        ]).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- HARDWARE ASSETS ---
app.get('/api/v1/assets', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = req.query.limit === 'All' ? 0 : (parseInt(req.query.limit) || 15);
        const skip = (page - 1) * (limit || 0);

        let matchStage = {};
        if (req.query.asset_type && req.query.asset_type !== 'All') matchStage.asset_type = req.query.asset_type;
        if (req.query.search) {
            const regex = new RegExp(req.query.search, 'i');
            matchStage.$or = [{ descriptive_name: regex }, { asset_custodian: regex }, { serial_number: regex }, { ip_address: regex }];
        }

        const db = mongoClient.db();
        const pipeline = [
            { $match: matchStage },
            { $addFields: { normalized_lookup_emails: { $cond: { if: { $regexMatch: { input: { $ifNull: ["$asset_custodian", ""] }, regex: /@/ } }, then: [{ $toLower: "$asset_custodian" }], else: { $let: { vars: { dotted: { $replaceAll: { input: { $toLower: { $ifNull: ["$asset_custodian", ""] } }, find: " ", replacement: "." } } }, in: [ { $concat: ["$$dotted", "@staff.nctschools.org"] }, { $concat: ["$$dotted", "@student.nctschools.org"] } ] } } } } } },
            { $lookup: { from: "users", localField: "normalized_lookup_emails", foreignField: "_id", as: "custodian_profile" } },
            { $unwind: { path: "$custodian_profile", preserveNullAndEmptyArrays: true } }
        ];

        if (req.query.custodian_role && req.query.custodian_role !== 'All') {
            if (req.query.custodian_role === 'Unassigned') {
                pipeline.push({ $match: { $or: [{ custodian_profile: { $exists: false } }, { "custodian_profile": null }] } });
            } else {
                pipeline.push({ $match: { "custodian_profile.role": req.query.custodian_role } });
            }
        }

        pipeline.push({ $lookup: { from: "vulnerabilities", localField: "ip_address", foreignField: "host_ip", as: "vulnerabilities" } });

        const countPipeline = [...pipeline, { $count: "total" }];
        const totalResult = await db.collection('assets').aggregate(countPipeline).toArray();
        const total = totalResult.length > 0 ? totalResult[0].total : 0;

        if (limit > 0) pipeline.push({ $skip: skip }, { $limit: limit });
        const data = await db.collection('assets').aggregate(pipeline).toArray();

        res.json({ success: true, pagination: { total, page, limit: limit || total, totalPages: limit > 0 ? Math.ceil(total / limit) : 1 }, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.post('/api/v1/assets', async (req, res) => {
    try {
        const db = mongoClient.db();
        const newAsset = {
            descriptive_name: req.body.descriptive_name || 'Manual Device', asset_type: req.body.asset_type || 'Unclassified',
            model: req.body.model || 'Unknown', asset_custodian: req.body.asset_custodian || '',
            serial_number: req.body.serial_number || '', mac_address: req.body.mac_address || '',
            ip_address: req.body.ip_address || '', os: req.body.os || 'Unknown',
            device_status: 'Online', source: 'manual', created_at: new Date(),
            compliance_framework: { tier: 3 }
        };
        const result = await db.collection('assets').insertOne(newAsset);
        res.json({ success: true, data: result });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.delete('/api/v1/assets/:id', async (req, res) => {
    try {
        const db = mongoClient.db();
        const queryId = req.params.id;
        let matchConditions = [{ _id: queryId }];
        if (ObjectId.isValid(queryId)) matchConditions.push({ _id: new ObjectId(queryId) });
        const asset = await db.collection('assets').findOne({ $or: matchConditions });
        if (!asset) return res.status(404).json({ success: false, error: 'Asset not found.' });
        if (asset.source !== 'manual') return res.status(403).json({ success: false, error: 'Cannot delete automated system assets.' });
        await db.collection('assets').deleteOne({ $or: matchConditions });
        res.json({ success: true, message: 'Device deleted.' });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/assets/:id', async (req, res) => {
    try {
        const db = mongoClient.db();
        let matchConditions = [{ _id: req.params.id }];
        if (ObjectId.isValid(req.params.id)) matchConditions.push({ _id: new ObjectId(req.params.id) });
        const data = await db.collection('assets').aggregate([{ $match: { $or: matchConditions } }]).toArray();
        if(data.length > 0) res.json({ success: true, data: data[0] }); else res.json({ success: false, error: 'Asset not found.' });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.put('/api/v1/assets/bulk-compliance', async (req, res) => {
    try {
        const { ids, tier } = req.body;
        const db = mongoClient.db();
        const objectIds = []; const stringIds = [];
        ids.forEach(id => { if (ObjectId.isValid(id) && String(new ObjectId(id)) === id) objectIds.push(new ObjectId(id)); stringIds.push(id); });
        await db.collection('assets').updateMany( { $or: [{ _id: { $in: objectIds } }, { _id: { $in: stringIds } }] }, { $set: { "compliance_framework.tier": parseInt(tier) } });
        res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- USERS & COMPLIANCE ---
app.get('/api/v1/users', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 15;
        const skip = (page - 1) * limit;

        let query = {};
        if (req.query.role && req.query.role !== 'All') query.role = req.query.role; 
        if (req.query.mfa && req.query.mfa !== 'All') query.mfa_active = req.query.mfa === 'Active'; 
        if (req.query.search) {
            const regex = new RegExp(req.query.search, 'i');
            query.$or = [{ _id: regex }, { role: regex }, { domain: regex }];
        }

        const db = mongoClient.db();
        const data = await db.collection('users').find(query).skip(skip).limit(limit).toArray();
        const total = await db.collection('users').countDocuments(query);
        res.json({ success: true, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/users/search', async (req, res) => {
    try {
        const q = req.query.q;
        const db = mongoClient.db();
        const users = await db.collection('users').find({ _id: new RegExp(q, 'i') }).limit(5).toArray();
        
        const results = users.map(u => {
            const email = u._id;
            const parts = email.split('@')[0].split(/[._-]/);
            const name = parts.map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
            return { email, name };
        });
        res.json({ success: true, data: results });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.put('/api/v1/users/bulk-compliance', async (req, res) => {
    try {
        const { ids, system_access, data_classification, financial_authority } = req.body;
        const db = mongoClient.db();
        await db.collection('users').updateMany(
            { _id: { $in: ids } },
            { $set: { 
                "compliance_framework.system_access": parseInt(system_access),
                "compliance_framework.data_classification": parseInt(data_classification),
                "compliance_framework.financial_authority": parseInt(financial_authority)
            }}
        );
        res.json({ success: true });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/users/:id', async (req, res) => {
    try {
        const db = mongoClient.db();
        const data = await db.collection('users').findOne({ _id: String(req.params.id).toLowerCase() });
        if (data) res.json({ success: true, data }); else res.json({ success: false, error: 'User not found.' });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/users/:id/devices', async (req, res) => {
    try {
        const db = mongoClient.db();
        const targetUser = String(req.params.id).toLowerCase();
        const data = await db.collection('assets').aggregate([
            { $addFields: { normalized_lookup_emails: { $cond: { if: { $regexMatch: { input: { $ifNull: ["$asset_custodian", ""] }, regex: /@/ } }, then: [{ $toLower: "$asset_custodian" }], else: { $let: { vars: { dotted: { $replaceAll: { input: { $toLower: { $ifNull: ["$asset_custodian", ""] } }, find: " ", replacement: "." } } }, in: [ { $concat: ["$$dotted", "@staff.nctschools.org"] } ] } } } } } },
            { $match: { normalized_lookup_emails: targetUser } },
            { $lookup: { from: "vulnerabilities", localField: "ip_address", foreignField: "host_ip", as: "vulnerabilities" } }
        ]).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

// --- APPS & SUB-RESOURCES ---
app.get('/api/v1/apps', async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 15;
        const skip = (page - 1) * limit;

        let matchStage = {};
        if (req.query.search) matchStage.$or = [{ app_name: new RegExp(req.query.search, 'i') }, { client_id: new RegExp(req.query.search, 'i') }];

        const db = mongoClient.db();
        const pipeline = [
            { $match: matchStage },
            { $group: { _id: { $ifNull: ["$client_id", "$app_name"] }, app_name: { $first: "$app_name" }, client_id: { $first: "$client_id" }, vendor: { $first: "$vendor" }, classification: { $first: "$classification" }, active_installations: { $sum: 1 } } },
            { $sort: { active_installations: -1 } }, { $skip: skip }, { $limit: limit }
        ];
        const data = await db.collection('apps').aggregate(pipeline).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/users/:id/apps', async (req, res) => {
    try {
        const db = mongoClient.db();
        const data = await db.collection('apps').find({ user_email: String(req.params.id).toLowerCase() }).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/apps/:id/users', async (req, res) => {
    try {
        const db = mongoClient.db();
        const data = await db.collection('apps').aggregate([
            { $match: { $or: [{ client_id: req.params.id }, { app_name: req.params.id }] } },
            { $lookup: { from: "users", localField: "user_email", foreignField: "_id", as: "user_profile" } },
            { $unwind: { path: "$user_profile", preserveNullAndEmptyArrays: true } }
        ]).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

app.get('/api/v1/vulnerabilities/:ip', async (req, res) => {
    try {
        const db = mongoClient.db();
        const data = await db.collection('vulnerabilities').find({ host_ip: req.params.ip }).toArray();
        res.json({ success: true, data });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

async function startServer() {
    try {
        await mongoClient.connect();
        console.log("✅ Database Engine Linked Successfully.");
        app.listen(PORT, () => console.log(`🚀 ITAM Unified Hub Active on port ${PORT}`));
    } catch (err) { process.exit(1); }
}
startServer();