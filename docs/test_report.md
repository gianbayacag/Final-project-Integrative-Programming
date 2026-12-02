# Test Report (Appendix G — R17)

Executed command: `.\.venv\Scripts\python.exe -m pytest -v`  
Result: **24 passed in 12.23s** (Group requirement: 20+ test cases).

| # | Test Case | Category | Input / Action | Expected Result | Actual Result | Status |
|---|---|---|---|---|---|---|
| 1 | `test_registrar_client_paging_and_503_retry` | API (R5) | Paginate 40 students (`size=10`), inject HTTP 503 + `Retry-After` on request 2 | Retries and returns all 40 students | Returned 40 students across 5 calls | PASS |
| 2 | `test_registrar_client_handles_errors_and_bad_json[401]` | API (R5) | Mock HTTP 401 bad key | Raises `RegistrarClientError` | Raised `RegistrarClientError` | PASS |
| 3 | `test_registrar_client_handles_errors_and_bad_json[404]` | API (R5) | Mock HTTP 404 unknown student | Raises `RegistrarNotFoundError` | Raised `RegistrarNotFoundError` | PASS |
| 4 | `test_registrar_client_handles_errors_and_bad_json[400]` | API (R5) | Mock HTTP 400 bad paging | Raises `RegistrarClientError` | Raised `RegistrarClientError` | PASS |
| 5 | `test_registrar_client_handles_errors_and_bad_json[200-NOT_JSON]` | API (R5) | Mock HTTP 200 with invalid JSON | Raises `RegistrarClientError` | Raised `RegistrarClientError` | PASS |
| 6 | `test_registrar_client_handles_timeout` | API (R5) | Mock `httpx.ReadTimeout` | Retries then raises timeout error | Raised timeout `RegistrarClientError` | PASS |
| 7 | `test_holidays_client_and_deadline_skips_weekends_and_ph_holidays` | API (R6) | Start `2026-11-27`, 5 working days, PH holidays (`2026-11-30`) | Skips Sat/Sun + Bonifacio Day -> `2026-12-07` | Computed `2026-12-07` | PASS |
| 8 | `test_student_views_own_clearance_and_loa_student_is_held` | API (R7/R8) | Login as LOA student `2025-81367`, `GET /api/clearance/me` | `registrar_status=LOA`, `overall_status=HOLD` | Returned `HOLD` on registrar | PASS |
| 9 | `test_staff_signoff_and_student_affairs_manual_entry` | API (R7/OSA) | OSA staff logs 2 unreturned items -> then 0 items | `HOLD` then `CLEARED` for `student_affairs` | Updated `HOLD` then `CLEARED` | PASS |
| 10 | `test_process_drop_folder_archives_and_writes_log` | Automation (R1) | Run drop-folder script on signed starter XML + CSV | Imports both, archives files, writes `.log` | 2 processed, archived, log written | PASS |
| 11 | `test_program_code_mapping_rules` | Mapping (R9) | Map `BSA`, `BSCRIM`, `BSED-MATH`, `BSIS`, `BSIT`, `BSHM` | Canonical codes; `BSHM` -> `None` | Exact canonical mapping; `BSHM` rejected | PASS |
| 12 | `test_library_xml_import_and_reject_log` | Mapping (R9) | Starter `library_export_2026-11-20.xml` (29 rows) | 25 accepted, 4 rejected (`LIB-0026`..`0029`) | 25 accepted, 4 logged in `reject_log` | PASS |
| 13 | `test_accounting_csv_import_and_reject_log` | Mapping (R9) | Starter `accounting_balances_2026-11-20.csv` (42 rows) | 40 accepted, 2 rejected (`2023-55555`, row 42) | 40 accepted, 2 logged in `reject_log` | PASS |
| 14 | `test_export_reports_csv_json_xml_with_masking` | Formats (R10) | Export CSV, JSON, XML with `masked=True` | 40 records in all 3 formats with masked IDs | Valid CSV, JSON, XML with `***` IDs | PASS |
| 15 | `test_daily_hold_summary_script` | Automation (R2) | Run `generate_hold_summary` | Generates JSON & TXT per-office HOLD summary | Generated summary files with counts | PASS |
| 16 | `test_salted_password_hashing_and_wrong_password` | Security (R12) | Check DB hash prefix + wrong password login | Salted PBKDF2 hash; `401` on bad password | `pbkdf2_sha256$...`; `401` returned | PASS |
| 17 | `test_expired_and_tampered_tokens_rejected` | Security (R12) | Send expired token (`ttl=-10`) and invalid sig `abc.def` | `401 Unauthorized` | `401` on both | PASS |
| 18 | `test_rbac_wrong_role_and_wrong_office_blocked` | Security (R12) | Student hits staff/admin routes; `lib_staff` signs `accounting` | `403 Forbidden` | `403` on all unauthorized requests | PASS |
| 19 | `test_sql_injection_inputs_rejected_safely` | Security (R11/R13) | `' OR 1=1--` in username, path ID, query filter | `400 Bad Request` via allow-list validation | `400` on all 3 payloads | PASS |
| 20 | `test_tampered_drop_file_rejected_before_import` | Security (R14) | Starter `tamper_tests/accounting_balances_2026-11-20.csv` | Rejected before import, moved to `rejected/` | Rejected (SHA-256 mismatch) | PASS |
| 21 | `test_replayed_manifest_rejected` | Security (R14) | Resubmit already-processed signed drop files | Rejected due to duplicate manifest `nonce` | Both rejected as replayed | PASS |
| 22 | `test_clearance_slip_issuance_and_verification` | Security (R15) | Issue QR slip, verify via API, then verify tampered token | Valid slip `200`; tampered slip `400` | `200 valid=True`; `400` on tamper | PASS |
| 23 | `test_public_report_masks_student_ids` | Security (R16) | `GET /api/reports/public` as student | All 40 student IDs masked (`YYYY-***NN`) | All 40 IDs masked | PASS |
| 24 | `test_hash_chain_audit_ledger_detects_tampering` | Security/M2 (R4/R16) | Mutate `audit_log` row directly in SQLite | `verify_audit_chain` returns `valid=False` | Tampering detected at `seq_no 1` | PASS |
