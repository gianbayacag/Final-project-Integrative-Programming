# Hub REST API Specification (Appendix E — R7)

Base URL: `http://127.0.0.1:8000`  
Authentication: `Authorization: Bearer <signed_token>` (except `/api/health`, `/api/auth/login`, `/api/clearance/deadline`)

| # | Method | Path | Required Role | Request / Query | Success Status & Response Summary | Error Codes |
|---|---|---|---|---|---|---|
| 1 | `GET` | `/api/health` | Public | — | `200` `{status, students_synced, audit_chain_valid}` | — |
| 2 | `POST` | `/api/auth/login` | Public | `{username, password}` | `200` `{access_token, token_type, expires_in, user}` | `400`, `401` |
| 3 | `GET` | `/api/auth/me` | Any authenticated | — | `200` `{username, role, office, student_id, full_name}` | `401` |
| 4 | `GET` | `/api/clearance/deadline` | Public | — | `200` `{term, start_date, working_days, deadline_date, holidays_in_window}` | — |
| 5 | `GET` | `/api/clearance/me` | `student` (own) / `staff` / `admin` | Optional `?student_id=` (required for staff/admin) | `200` `{student_id, full_name, overall_status, offices[], deadline}` | `400`, `401`, `403`, `404` |
| 6 | `GET` | `/api/clearance/slip` | `student` (own) / `staff` / `admin` | Optional `?student_id=` | `200` `{token, short_code, overall_status, deadline_date, qr_image_data_url}` | `400`, `401`, `403`, `404` |
| 7 | `POST` | `/api/clearance/verify` | `staff`, `admin` | `{token}` | `200` `{valid, issued_status, current_status, deadline_date, student}` | `400`, `401`, `403`, `404` |
| 8 | `GET` | `/api/staff/students` | `staff`, `admin` | `?office=&status=&program=` | `200` `{count, students[]}` | `400`, `401`, `403` |
| 9 | `POST` | `/api/staff/clearances/{student_id}` | `staff` (own office), `admin` | `{office, status, reason}` | `200` Updated student clearance summary | `400`, `401`, `403`, `404` |
| 10 | `POST` | `/api/staff/student-affairs/{student_id}` | `staff` (`student_affairs`), `admin` | `{org_memberships, unreturned_equipment, notes}` | `200` Updated student clearance summary | `400`, `401`, `403`, `404` |
| 11 | `GET` | `/api/reports/export` | `staff`, `admin` | `?format=csv\|json\|xml&masked=true\|false` | `200` Downloadable CSV, JSON, or XML file | `400`, `401`, `403` |
| 12 | `GET` | `/api/reports/public` | Any authenticated | — | `200` `{masked_ids: true, total_students, cleared_count, hold_count, records[]}` | `401` |
| 13 | `POST` | `/api/admin/sync-registrar` | `admin` | — | `200` `{sync, accounts_seeded, deadline}` | `401`, `403`, `502` |
| 14 | `POST` | `/api/admin/run-imports` | `admin` | — | `200` `{batch_id, processed[], rejected_files[], log_file}` | `401`, `403` |
| 15 | `GET` | `/api/admin/audit-log` | `staff`, `admin` | `?limit=100` | `200` `{chain_integrity, count, entries[]}` | `401`, `403` |
| 16 | `GET` | `/api/admin/reject-log` | `staff`, `admin` | — | `200` `{reject_count, rejects[], manifests[]}` | `401`, `403` |
