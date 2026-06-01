# ITAM Enterprise Hub: Operations & User Manual

## 1. Platform Overview & Purpose
The modern IT infrastructure is heavily fragmented. Device data lives in Jamf, network data in ExtremeCloud IQ, physical security in Verkada, telephony in GoTo, and identity in Google Workspace. 

The **ITAM (IT Asset Management) Enterprise Hub** aggregates this multi-vendor telemetry into a single, unified database. By mapping network IP addresses to specific hardware, and hardware to specific human identities, the platform automatically surfaces catastrophic security risks—known as *Toxic Combinations*—that would be completely invisible if looking at any single vendor's dashboard in isolation.

---

## 2. Data Sources & Integrations
The platform does not generate telemetry; it aggregates it. Understanding where your data comes from is critical for troubleshooting.

* **Google Workspace:** Provides User Identities, Roles (Staff/Student), MFA enforcement state, Last Login timestamps, and active Third-Party OAuth App authorizations.
* **Jamf School:** Provides Apple hardware inventory, Serial Numbers, MAC addresses, OS versions, and storage/battery health.
* **ExtremeCloud IQ (XIQ):** Provides real-time network telemetry, mapping device MAC addresses to live internal IP addresses and their parent Network Switches or Access Points.
* **Verkada Command:** Provides physical security camera inventory, models, MAC addresses, and online/offline statuses.
* **GoToConnect:** Provides VoIP telephony hardware, assigned user extensions, and Inbound/Outbound DID routing profiles.
* **Tenable/Nessus:** Provides vulnerability intelligence via manual CSV uploads.

---

## 3. The GRC Framework (Governance, Risk, Compliance)
The platform relies on two foundational rating systems to evaluate organizational risk.

### A. Asset Criticality Tiers
Every hardware device is assigned a Criticality Tier to dictate its impact if compromised.
* **Tier 1 (Critical):** High business impact (e.g., Domain Controllers, Core Switches, Superintendent Laptops).
* **Tier 2 (Essential):** Moderate business impact (e.g., Standard staff endpoints, VoIP phones, Security Cameras).
* **Tier 3 (Supporting):** Low business impact (e.g., Student Chromebooks, Guest Access Points).

### B. User Privilege Risk (The Inversion Formula)
User risk is calculated mathematically based on three vectors. Each vector is scored from `1` (Highest Privilege) to `3` (Lowest Privilege):
1. **System Access:** (1) Administrator, (2) Power User, (3) Standard User
2. **Data Classification:** (1) Confidential, (2) Controlled, (3) Public
3. **Financial Authority:** (1) Fiduciary, (2) Operational, (3) None

**The Formula:** `12 - (System Access + Data Class + Financial Authority)`
* **Score 8 - 9 (Critical):** E.g., A Superintendent (1 + 1 + 1) = 3. `12 - 3 = 9`. 
* **Score 5 - 7 (Elevated):** E.g., A Department Head (3 + 2 + 2) = 7. `12 - 7 = 5`.
* **Score 3 - 4 (Baseline):** E.g., A standard student (3 + 3 + 3) = 9. `12 - 9 = 3`.

---

## 4. UI Navigation & Data Grids
The dashboard features an advanced, unified filtering system to sift through thousands of records instantly.

* **Global Search:** The search bar evaluates multiple fields simultaneously. Searching "Smith" in the Hardware tab will return devices named "Smith", devices assigned to "Smith@nctschools", or devices with "Smith" in the serial number.
* **Dynamic Sub-Filters:** Each tab reveals context-specific dropdowns (e.g., filtering hardware by "Type" or users by "MFA State").
* **Bulk Action Checkboxes:** Click the checkboxes on the left side of the data grids to reveal the cyan **Bulk Action Bar**. This allows you to apply GRC compliance frameworks to 50 items at once.

---

## 5. Dashboard Modules & Workflows

### The Executive Dashboard (Landing Page)
This tab surfaces the most urgent infrastructure threats requiring immediate intervention.
* **Toxic Combinations:** The perfect storm of risk. Surfaces `Tier 1 Assets` assigned to `Risk Score 8+ Users` carrying `Critical Vulnerabilities`. **Workflow:** Click the device, review the Nessus vulnerability, and dispatch a technician to patch the machine immediately.
* **Identity Violations:** Surfaces high-privilege users (Admins/Fiduciaries) missing MFA. **Workflow:** Click the user, identify their account, and enforce 2-Step Verification in Google Workspace.
* **Shadow IT & Rogues:** Unmanaged IPs with known threats. **Workflow:** Click the "Promote to Managed" button. This automatically opens the "New Device" modal and pre-fills the IP address so you can properly classify the rogue device.

### Hardware Assets Tab
* **Global Telemetry Document:** Click any row to open the modal. This combines the Jamf hardware data, the XIQ network IP data, and the Nessus vulnerability data into one unified view.
* **Manual Additions:** Use the "New Device" button to track infrastructure not managed by cloud MDMs (e.g., legacy printers, local servers). The Custodian field features an auto-complete search against your Google directory.

### Users Tab
* **Directory Profile:** Click any user to view their Account Telemetry. 
* **Modifying Risk:** Click the cyan "Modify Risk Profile" button inside a user's modal to adjust their System, Data, and Financial authority.

### Apps Tab
* **OAuth Auditing:** Click an app to see exactly which users have granted it access to their Google Workspace data. Use the inner dropdown to filter by "Staff" or "Students" to quickly find policy violations (e.g., Students playing unauthorized browser games).

### Vulnerabilities Tab
* **Threat Specification:** Click a vulnerability to view the CVSS score, detailed synopsis, and remediation steps. The modal splits affected targets into two lists: "Managed Hardware" (known devices) and "Rogue Devices" (unmanaged IPs).

---

## 6. Administration & Automation

### Managing API Pipelines (Settings)
Click the **Settings** button in the top right to manage background syncs.
* **Enable/Disable:** Toggle integrations on/off. Disabled scripts are ignored by the server.
* **Cron Scheduling:** Use the Hourly/Daily/Weekly dropdowns to set frequency. Note: The server evaluates time based on UTC.
* **Force Sync:** Click to manually execute an API pull. 
* **Error Handling:** If an API fails (e.g., Jamf changes their API token requirements), the status will change to "Error" with the exact failure message, and a persistent Red Banner will appear at the top of the dashboard until it is resolved.

### Importing Security Data (Nessus)
The platform does not actively scan your network for threats; it ingests `.csv` exports from Tenable/Nessus.
1. Run a vulnerability scan in Nessus.
2. Export the results as a CSV.
3. In the ITAM Hub, click **Import Tools**.
4. Click **⚠️ Purge Old Security Data** (Crucial: If you do not purge old data, patched devices will still show as vulnerable based on previous uploads).
5. Select your CSV and click **Upload & Process**. The server will map the threats to IPs automatically.

---

## 7. Security & Access Control
This platform is protected by a strict Zero-Trust perimeter. If a user receives a **403 Forbidden** error, they have failed one of the following checks:
1. **SSO Requirement:** They must log in using Google.
2. **Domain Lock:** Their email must end in `@nctschools.org` (or student/staff subdomains).
3. **The Whitelist:** Their exact email address must be hardcoded into the `AUTHORIZED_USERS` environment variable on the hosting server (Render). To grant a new technician access, an infrastructure engineer must add their email to the server's `.env` configuration.