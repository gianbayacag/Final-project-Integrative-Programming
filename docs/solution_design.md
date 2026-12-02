# Solution Design Document (R3 & R4) — DNSC e-Clearance Hub

## 1. Problem Statement
At the end of each semester at Davao del Norte State College (DNSC), students carry a physical paper clearance form from office to office (Registrar, Library, Accounting/Cashier, and Office of Student Affairs) to collect signatures before examinations or graduation. Because each office keeps separate records in incompatible formats (REST JSON, nightly XML exports, daily CSV spreadsheets, and manual OSA records), students face long queues, unexpected holiday closures, and full restarts when forms are lost.

## 2. Stakeholders
- **Students**: View unified per-office and overall clearance status from any phone, check the clearance deadline, and present a verifiable QR clearance slip.
- **Office Staff (Registrar, Library, Accounting, Student Affairs)**: View filtered student lists, verify QR slips, manually update OSA equipment/org records, and issue sign-offs or holds.
- **Hub Administrator / Registrar**: Syncs the Registrar masterlist, triggers/monitors automated drop-folder imports, audits the hash-chained ledger, and downloads CSV/JSON/XML reports.

## 3. Architecture & Data Flow
```mermaid
flowchart LR
    REG["Registrar Mock REST API (JSON)"] -->|HTTP GET + X-API-Key + Retry on 503| RC["Registrar Client (M3)"]
    LIB["Library Nightly Export (XML + .manifest.json)"] --> AUTO["Automation Script (M1)"]
    ACC["Accounting Daily Export (CSV + .manifest.json)"] --> AUTO
    NAGER["Nager.Date Public Holidays API (JSON)"] --> DL["Deadline Service (M3)"]

    AUTO -->|HMAC-SHA256 + Anti-Replay Check| IMP["XML & CSV Importers + Mappers (M4)"]
    RC --> DB[("SQLite DB (Parameterized Queries)")]
    IMP --> DB
    IMP -->|Invalid Rows| REJ["Reject Log + Timestamped Log"]
    DL --> DB

    DB <--> SEC["Security Layer: PBKDF2, Signed Tokens, RBAC, Masking, Hash-Chain Audit (M4)"]
    SEC <--> API["Hub FastAPI REST API (15+ Endpoints, M3)"]

    API --> PWA["Mobile-Friendly PWA Client + QR Slip (M2/M3)"]
    API --> STAFF["Office Staff Web View + Slip Verifier"]
    API --> REP["Registrar Exports (CSV, JSON, XML) & Masked Public Report"]
```

## 4. Emerging Technology Justification (M2 — R4)
1. **Mobile-Friendly Progressive Web App (PWA)**:
   - *Why it fits*: The core problem happens when students line up across campus without knowing their clearance status. A PWA provides an installable, responsive mobile experience without app-store friction and caches the app shell and last-checked status/QR slip via a Service Worker for flaky campus Wi-Fi.
2. **Tamper-Evident Hash-Chain Audit Ledger (paired with QR Clearance Slip)**:
   - *Why it fits*: Clearance sign-offs and financial holds are high-integrity records. Linking every `audit_log` entry with `prev_hash` -> `SHA-256(entry_hash)` makes unauthorized database edits immediately detectable via `/api/admin/audit-log`, while HMAC-signed QR slips allow instant offline-safe verification at office counters.

## 5. LOA Student Policy
Students marked `LOA` in the Registrar masterlist (e.g., `2025-81367`) are synchronized into the Hub and automatically placed on `HOLD` at the Registrar office (`Registrar status is LOA; Registrar clearance required`) so they cannot obtain an overall `CLEARED` slip without explicit Registrar staff clearance.
