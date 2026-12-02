"""Admin endpoints for Registrar sync, drop-folder import trigger, reject log, and hash-chain audit log."""

import sqlite3
from fastapi import APIRouter, Depends, HTTPException, status

from app.clients.holidays_client import get_or_refresh_deadline
from app.clients.registrar_client import RegistrarClient, RegistrarClientError, sync_students_to_db
from app.config import Settings
from app.deps import get_app_settings, get_db, require_roles
from app.security import verify_audit_chain
from scripts.process_drop_folder import process_drop_folder
from scripts.seed_demo import seed_users
import os

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.post("/sync-registrar")
def sync_registrar(
    user: dict = Depends(require_roles("admin")),
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    if not settings.registrar_api_key:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="REGISTRAR_API_KEY is not configured in environment",
        )
    client = RegistrarClient(
        base_url=settings.registrar_base_url,
        api_key=settings.registrar_api_key,
        timeout_seconds=settings.registrar_timeout_seconds,
        max_retries=settings.registrar_max_retries,
    )
    try:
        students = client.fetch_all_students(page_size=10)
    except RegistrarClientError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Registrar sync failed: {exc}",
        ) from exc

    sync_stats = sync_students_to_db(conn, students, actor_username=user["sub"], actor_role=user["role"])
    seed_pw = os.environ.get("SEED_DEFAULT_PASSWORD", "")
    seeded = seed_users(conn, seed_pw) if seed_pw else {"staff_admin_created": 0, "students_created": 0}
    deadline = get_or_refresh_deadline(
        conn,
        api_url=settings.holidays_api_url,
        working_days=settings.clearance_working_days,
        timeout_seconds=settings.registrar_timeout_seconds,
        force_refresh=True,
    )
    return {"sync": sync_stats, "accounts_seeded": seeded, "deadline": deadline}


@router.post("/run-imports")
def run_imports(
    user: dict = Depends(require_roles("admin")),
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    result = process_drop_folder(
        drop_dir=settings.drop_folder_path,
        conn=conn,
        hmac_key=settings.import_hmac_key,
        log_dir=settings.log_dir,
        actor_username=user["sub"],
    )
    return result


@router.get("/audit-log")
def get_audit_log(
    limit: int = 100,
    _user: dict = Depends(require_roles("staff", "admin")),
    conn: sqlite3.Connection = Depends(get_db),
):
    safe_limit = max(1, min(limit, 500))
    rows = conn.execute(
        "SELECT * FROM audit_log ORDER BY seq_no DESC LIMIT ?",
        (safe_limit,),
    ).fetchall()
    chain_check = verify_audit_chain(conn)
    return {
        "chain_integrity": chain_check,
        "count": len(rows),
        "entries": [dict(r) for r in rows],
    }


@router.get("/reject-log")
def get_reject_log(
    _user: dict = Depends(require_roles("staff", "admin")),
    conn: sqlite3.Connection = Depends(get_db),
):
    rejects = conn.execute(
        "SELECT * FROM reject_log ORDER BY id DESC LIMIT 200"
    ).fetchall()
    manifests = conn.execute(
        "SELECT * FROM processed_manifests ORDER BY id DESC LIMIT 50"
    ).fetchall()
    return {
        "reject_count": len(rejects),
        "rejects": [dict(r) for r in rejects],
        "manifests": [dict(m) for m in manifests],
    }
