# ITAM Enterprise Hub

A unified Multi-Vendor Endpoint Infrastructure & GRC (Governance, Risk, and Compliance) Dashboard designed to aggregate hardware, identity, and vulnerability telemetry into a single pane of glass.

## 🚀 Core Features
* **Executive Dashboard:** Instantly surfaces Toxic Combinations (Critical Vuln + High Risk User + Tier 1 Asset), Identity Violations (Admins lacking MFA), and Shadow IT (unmanaged rogue IPs).
* **Automated Sync Engine:** Built-in dynamic cron scheduling allows administrators to enable, disable, and schedule background API integrations (Google, Jamf, Verkada, ExtremeIQ) directly from the UI without touching code.
* **GRC Risk Matrix:** Calculates user risk automatically using the Inversion Formula: `12 - (System Access + Data Class + Fin. Authority)`.
* **Vulnerability Mapping:** Ingests raw Nessus CSV scans, parses CVEs/CVSS scores, and maps threats to known assets and rogue network devices.
* **Zero-Trust SSO:** Protected by Google Workspace Single Sign-On (OAuth 2.0). Access is strictly limited to authorized administrator emails defined in the environment variables.

---

## 🛠️ Tech Stack
* **Backend:** Node.js, Express.js
* **Database:** MongoDB
* **Authentication:** Passport.js (Google OAuth 2.0)
* **Automation:** `node-cron`, `child_process`
* **Frontend:** Vanilla JS, Tailwind CSS, HTML5

---

## 🔐 Environment Variables (.env)
To run this application locally or in production (e.g., Render), you must provide the following environment variables:

| Key | Description | Example |
| :--- | :--- | :--- |
| `MONGO_URI` | Connection string for MongoDB database. | `mongodb+srv://user:pass@cluster.mongodb.net/itam` |
| `GOOGLE_CLIENT_ID` | OAuth Client ID from Google Cloud Console. | `12345-abcde.apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET`| OAuth Client Secret from Google Cloud Console. | `GOCSPX-12345abcdef` |
| `SESSION_SECRET` | A random string used to encrypt login cookies. | `nct-auth-secret-993847` |
| `BASE_URL` | The URL of your application **(No trailing slash!)**. | `https://itam-dashboard.onrender.com` |
| `AUTHORIZED_USERS` | Comma-separated list of admin emails allowed in. | `admin1@staff.nctschools.org,admin2@...` |

---

## 💻 Local Installation & Setup

1. **Clone the repository:**
   ```bash
   git clone [https://github.com/your-org/itam-hub.git](https://github.com/your-org/itam-hub.git)
   cd itam-hub
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure Environment:**
   Create a `.env` file in the root directory and populate it with the keys listed in the table above.

4. **Start the server:**
   ```bash
   node server.js
   ```
   The dashboard will be available at `http://localhost:3000`.

---

## ⚙️ Architecture & Sync Scripts
The platform's background automation relies on standalone Node scripts. The internal cron engine executes these scripts via `child_process`. 

To add a new integration, place the script in the root directory and ensure it matches the filenames expected by the `system_settings` database configuration (e.g., `sync-google-to-mongo.js`).