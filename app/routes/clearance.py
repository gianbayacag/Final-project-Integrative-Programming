"""Student clearance status, signed QR slip generation, and slip verification endpoints (R7, R15)."""

import base64
import io
import sqlite3
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
import qrcode

from app.clients.holidays_client import get_or_refresh_deadline
from app.config import Settings
from app.deps import get_app_settings, get_current_user, get_db, require_roles
from app.security import (
    AuthError,
    ValidationError,
    append_audit_log,
    issue_clearance_slip,
    utc_now_iso,
    verify_clearance_slip_token,
    validate_student_id,
)
from app.services.clearance_service import get_student_clearance_summary

router = APIRouter(prefix="/api/clearance", tags=["clearance"])


class VerifySlipRequest(BaseModel):
    token: str


def _render_qr_base64(data: str) -> str:
    img = qrcode.make(data, box_size=6, border=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


@router.get("/deadline")
def clearance_deadline(
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    return get_or_refresh_deadline(
        conn,
        api_url=settings.holidays_api_url,
        working_days=settings.clearance_working_days,
        timeout_seconds=settings.registrar_timeout_seconds,
    )


@router.get("/me")
def my_clearance(
    student_id: str | None = None,
    user: dict = Depends(get_current_user),
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    role = user.get("role")
    if role == "student":
        target_id = user.get("student_id") or user.get("sub")
        if student_id and student_id != target_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Students may only view their own clearance status",
            )
    else:
        if not student_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="student_id query parameter is required for staff/admin",
            )
        target_id = student_id

    try:
        clean_id = validate_student_id(str(target_id))
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    summary = get_student_clearance_summary(conn, clean_id)
    if summary is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found")

    deadline = get_or_refresh_deadline(
        conn,
        api_url=settings.holidays_api_url,
        working_days=settings.clearance_working_days,
        timeout_seconds=settings.registrar_timeout_seconds,
    )
    return {**summary, "deadline": deadline}


@router.get("/slip")
def get_clearance_slip(
    student_id: str | None = None,
    user: dict = Depends(get_current_user),
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    role = user.get("role")
    if role == "student":
        target_id = user.get("student_id") or user.get("sub")
        if student_id and student_id != target_id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot issue slip for another student")
    else:
        if not student_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="student_id is required")
        target_id = student_id

    try:
        clean_id = validate_student_id(str(target_id))
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    summary = get_student_clearance_summary(conn, clean_id)
    if summary is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found")

    if summary["overall_status"] != "CLEARED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="QR clearance slip turns on only when all four offices are cleared.",
        )

    deadline = get_or_refresh_deadline(
        conn,
        api_url=settings.holidays_api_url,
        working_days=settings.clearance_working_days,
        timeout_seconds=settings.registrar_timeout_seconds,
    )
    slip = issue_clearance_slip(
        student_id=clean_id,
        overall_status=summary["overall_status"],
        deadline_date=deadline["deadline_date"],
        slip_hmac_key=settings.slip_hmac_key,
        ttl_seconds=settings.slip_ttl_seconds,
    )
    conn.execute(
        """
        INSERT OR REPLACE INTO issued_slips
            (short_code, student_id, token, overall_status, deadline_date, issued_at, revoked, revoked_at, revoke_reason)
        VALUES (?, ?, ?, ?, ?, ?, 0, '', '')
        """,
        (
            slip["short_code"],
            clean_id,
            slip["token"],
            slip["overall_status"],
            slip["deadline_date"],
            utc_now_iso(),
        ),
    )
    return {
        **slip,
        "full_name": summary["full_name"],
        "program_code": summary["program_code"],
        "year_level": summary["year_level"],
        "offices": summary["offices"],
        "qr_image_data_url": _render_qr_base64(slip["token"]),
    }


@router.post("/verify")
def verify_slip(
    body: VerifySlipRequest,
    user: dict = Depends(require_roles("staff", "admin")),
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    raw_input = (body.token or "").strip()
    if not raw_input:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Slip token or short code is required")

    resolved_token = raw_input
    stored = None
    if raw_input.upper().startswith("DNSC-") and "." not in raw_input:
        short_code_used = raw_input.upper()
        stored = conn.execute(
            "SELECT token, revoked, revoke_reason FROM issued_slips WHERE short_code = ?",
            (short_code_used,),
        ).fetchone()
        if stored is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid slip: short code '{short_code_used}' not recognized",
            )
        resolved_token = stored["token"]
    else:
        stored = conn.execute(
            "SELECT token, revoked, revoke_reason FROM issued_slips WHERE token = ?",
            (resolved_token,),
        ).fetchone()

    try:
        payload = verify_clearance_slip_token(resolved_token, settings.slip_hmac_key)
    except AuthError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid slip: {exc}") from exc

    summary = get_student_clearance_summary(conn, payload["student_id"])
    if summary is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student no longer in Hub")

    db_revoked = stored is not None and int(stored["revoked"]) == 1
    live_held = summary["overall_status"] != "CLEARED"
    is_revoked = db_revoked or live_held
    revoke_reason = ""
    if is_revoked:
        revoke_reason = (
            (stored["revoke_reason"] if stored and stored["revoke_reason"] else "")
            or "; ".join(summary["hold_reasons"])
            or "Student clearance is currently on HOLD"
        )
        append_audit_log(
            conn,
            actor_username=user["sub"],
            actor_role=user["role"],
            actor_office=user.get("office", ""),
            action="SLIP_VERIFICATION_REVOKED",
            target_student_id=payload["student_id"],
            office=user.get("office", ""),
            details=f"Rejected revoked slip: {revoke_reason}",
        )
    else:
        append_audit_log(
            conn,
            actor_username=user["sub"],
            actor_role=user["role"],
            actor_office=user.get("office", ""),
            action="SLIP_VERIFIED",
            target_student_id=payload["student_id"],
            office=user.get("office", ""),
            details=f"Verified active cleared slip for {payload['student_id']}",
        )

    return {
        "valid": not is_revoked,
        "revoked": is_revoked,
        "revoke_reason": revoke_reason,
        "issued_status": payload["overall_status"],
        "current_status": summary["overall_status"],
        "deadline_date": payload["deadline_date"],
        "student": {
            "student_id": summary["student_id"],
            "full_name": summary["full_name"],
            "program_code": summary["program_code"],
            "year_level": summary["year_level"],
            "offices": summary["offices"],
        },
    }
