# Data Mapping Specification (Appendix F — R9)

## Common Target Schema (`clearances` table)
Every external data source maps into:
- `student_id` (`YYYY-NNNNN`, must exist in Registrar `students` table)
- `office` (`registrar` | `library` | `accounting` | `student_affairs`)
- `status` (`CLEARED` | `HOLD`)
- `reason` (normalized text)
- `source_ref` (card ID, CSV row reference, or API/form identifier)

---

## 1. Registrar Masterlist (`JSON` REST API -> `students` & `registrar` clearance)
| Source Field | Target Field | Rule / Transformation | Reject / Hold Condition |
|---|---|---|---|
| `student_id` | `students.student_id` | Trim, validate `^\d{4}-\d{5}$` | Reject if malformed |
| `last_name`, `first_name`, `middle_initial` | `students.*` | Trim whitespace | Reject if missing |
| `program_code`, `program_name` | `students.program_*` | Uppercase code | — |
| `year_level` | `students.year_level` | Parse integer | Reject if non-integer |
| `email` | `students.email` | Lowercase | — |
| `status` | `clearances.status` (`registrar`) | `ENROLLED` -> `CLEARED`; `LOA`/other -> `HOLD` | Placed on `HOLD` if not `ENROLLED` |

---

## 2. Library Nightly Export (`XML` -> `library` clearance)
| Source Field | Target Field | Rule / Transformation | Reject Condition |
|---|---|---|---|
| `@card` | `source_ref` | Borrow card attribute (`LIB-XXXX`) | Defaults to `row-N` if absent |
| `<studentNo>` | `student_id` | Validate `^\d{4}-\d{5}$` and existence in `students`; track seen IDs per file | Reject if malformed, unknown student, or duplicate card for same student (`LIB-0026`, `LIB-0027`, `LIB-0029`) |
| `<name>` | *(validated)* | Must match `"LAST, First M."` | Reject if missing comma (`LIB-0026`) |
| `<program>` | *(validated)* | Map `BSA->AGRI`, `BSCRIM->CRIM`, `BSED-MATH->EDMATH`, `BSIS->IS`, `BSIT->IT` | Reject unknown code e.g. `BSHM` (`LIB-0028`) |
| `<yearLevel>` | *(validated)* | Integer `1..6` | Reject if outside `1..6` or non-integer |
| `<email>` | *(validated)* | Email regex validation | Reject if malformed |
| `<lastBorrowed>` | *(validated)* | Parse `MM/DD/YYYY` calendar date | Reject impossible dates e.g. `31/09/2026` (`LIB-0028`) |
| `<unreturnedBooks>` & `<unpaidFines>` | `status`, `reason` | Integer `>= 0` & Decimal `>= 0.00`; `0` & `0.00` -> `CLEARED`, else `HOLD` | Reject negative counts or negative fines e.g. `-5.00` (`LIB-0029`) |

---

## 3. Accounting Daily Export (`CSV` -> `accounting` clearance)
| Source Field | Target Field | Rule / Transformation | Reject Condition |
|---|---|---|---|
| `StudentNo` | `student_id` | Validate `^\d{4}-\d{5}$`, Registrar lookup, per-file uniqueness | Reject unknown student (`2023-55555`) or duplicate (`2024-45481` row 42) |
| `Name` | *(validated)* | Must match `"Last, First"` format | Reject invalid names e.g. `dup row` (row 42) |
| `Term` | `reason` | Safe text `<= 40` chars | Reject empty |
| `Assessed`, `Paid`, `Balance` | `status`, `reason` | Strip thousands commas (e.g. `"10,450.50"` -> `10450.50`), `Decimal >= 0`; `Balance == 0` -> `CLEARED`, `Balance > 0` -> `HOLD` | Reject non-numeric (`abc`, `x`) or negative values, or rows with extra columns |
| `LastPaymentDate` | *(validated)* | Optional when empty; if present must parse `YYYY-MM-DD` | Reject invalid calendar date e.g. `2026-13-01` (row 42) |

---

## 4. Student Affairs (OSA) Manual Web Form (`student_affairs` clearance)
| Source Field | Target Field | Rule / Transformation | Reject Condition |
|---|---|---|---|
| `student_id` | `student_id` | Validate `^\d{4}-\d{5}$` & student existence | `400` / `404` if invalid or missing |
| `org_memberships` | `student_affairs_records.org_memberships` | Sanitized text `<= 200` chars | `400` if over limit |
| `unreturned_equipment` | `status`, `reason` | `0` -> `CLEARED`; `> 0` -> `HOLD` | `400` if `< 0` or `> 100` |
| `notes` | `reason` | Sanitized text `<= 250` chars | `400` if over limit |
