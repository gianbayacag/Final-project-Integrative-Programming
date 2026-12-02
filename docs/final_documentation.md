# Final Project Documentation Template (Chapters 1–5 & Appendices A–I)

> **Instructions for Group Submission:** Export this document (together with your completed LMS Appendices A–D, scanned signed rating sheets, and 30 captioned photos) to a single PDF on short bond paper (`8.5 x 11 in`, 1-inch margins) for Week 18.

---

## Title Page
- **Project Title:** DNSC e-Clearance Hub
- **Track:** Track A — Assigned Case (Group of 5)
- **Team Members & Roles:**
  1. *(Member 1)* — Project Lead / Solution Architect (`R3, R4`)
  2. *(Member 2)* — API Developer (`R5, R6, R7`)
  3. *(Member 3)* — Data Integration Engineer (`R1, R2, R9, R10`)
  4. *(Member 4)* — Security Engineer (`R11–R16`)
  5. *(Member 5)* — Front-end / QA Developer (`R8, R17`)
- **Set & Instructor:** *(Fill in Set A–D and Instructor Name)*
- **Date of Submission:** *(Week 18 Date)*

---

## Abstract
*(<= 250 words)*  
The DNSC e-Clearance Hub replaces paper-based end-of-semester student clearance at Davao del Norte State College with a unified, security-hardened integration platform. Instead of requiring separate offices to abandon their existing tools, the Hub connects four distinct systems—the Registrar JSON REST API, nightly Library XML exports, daily Accounting CSV spreadsheets, and manual Office of Student Affairs (OSA) entries—alongside the Nager.Date Philippine Public Holidays API. An automated script verifies HMAC-SHA256 signed manifests with anti-replay nonces before translating XML and CSV records into a common SQLite schema and logging invalid rows to a persistent reject log. All clients (students, office staff, and administrators) interact exclusively through a secured FastAPI REST API enforced with salted PBKDF2 authentication, signed bearer tokens, role-based access control, allow-list validation, and parameterized queries. To improve campus accessibility and record integrity, the system introduces two emerging technologies: a mobile-friendly Progressive Web App (PWA) with offline slip caching and a tamper-evident SHA-256 hash-chain audit ledger paired with verifiable QR clearance slips. Automated testing confirms accurate data mapping, external API fault recovery, and resilience against SQL injection, tampered imports, replayed manifests, unauthorized roles, and expired tokens.

---

## Chapter 1 – Introduction
- **Problem Statement:** End-of-semester paper clearance forces students to queue at multiple offices, risk losing physical forms, and encounter unexpected holiday closures while offices lack shared data formats.
- **Stakeholders:** Students, Registrar, Library, Accounting/Cashier, Office of Student Affairs (OSA), and Hub Administrators.
- **Objectives:** Integrate all 4 office data sources + Nager.Date PH holidays API; enforce R11–R16 security controls; expose an 8+ endpoint REST API; deliver a mobile-friendly PWA and verifiable QR clearance slip.
- **Scope and Limitations:** Uses synthetic starter-kit student data; mock Registrar API runs locally; HTTPS termination is handled by a reverse proxy when deployed to cloud hosting.

## Chapter 2 – Solution Design (R3, R4)
*(Include contents of `docs/solution_design.md`: architecture diagram, data flow, LOA policy, and justification for Mobile-Friendly PWA + Hash-Chain Audit Ledger.)*

## Chapter 3 – Implementation
- **Module 1 (Automation — R1, R2):** `scripts/process_drop_folder.py` & `scripts/daily_hold_summary.py`
- **Module 3 (APIs & Integration — R5–R8):** `app/clients/registrar_client.py`, `app/clients/holidays_client.py`, `app/routes/*`, `app/static/*`
- **Module 4 (Data Mapping & Security — R9–R16):** `app/importers/*`, `app/exporters/reports.py`, `app/security.py`, `app/db.py`

## Chapter 4 – Testing and Evaluation (R17, R18)
- **Automated Testing Summary (R17):** Summary of `pytest -v` mapping, API, and security test results (Appendix G).
- **External Rater Evaluation (R18):** Insert mean rating per item per group (15 students from other IT312 sets, 3 instructors, 12 students from other year levels/institutes), overall weighted mean, verbal interpretation, and discussion of rater comments.

## Chapter 5 – Conclusion and Recommendations
- Summarize achievements across Modules 1–4 and describe concrete improvements suggested by the 30 raters.

---

## References
- FastAPI Documentation, Python `sqlite3` / `hmac` / `hashlib` Standard Library Docs, Nager.Date Public Holidays API (`https://date.nager.at`), ISO/IEC 25010 Software Quality Standard, Republic Act No. 10173 (Data Privacy Act of 2012).

---

## Appendices
- **Appendix A – Summary of Ratings** *(from LMS Evaluation Forms)*
- **Appendix B – Accomplished Rating Sheets** *(B-1: 15 other IT312 sets, B-2: 3 instructors, B-3: 12 other year levels/institutes)*
- **Appendix C – Photo Documentation** *(30 captioned photos, 2–4 per page)*
- **Appendix D – Rater Masterlist** *(30 raters with sheet & photo numbers and signatures)*
- **Appendix E – API Specification** *(see `docs/api_specification.md`)*
- **Appendix F – Data Mapping Specification** *(see `docs/mapping_specification.md`)*
- **Appendix G – Test Report** *(populate from `pytest -v` test table)*
- **Appendix H – User Guide** *(attach screenshots of Student, Staff, OSA, QR Slip Verification, and Admin views)*
- **Appendix I – Team Contributions** *(each member's role, owned requirements, and `git log` commit summary)*
