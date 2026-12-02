"""Authentication and session endpoints (R12)."""

import sqlite3
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.config import Settings
from app.deps import get_app_settings, get_current_user, get_db
from app.security import (
    ValidationError,
    append_audit_log,
    create_signed_token,
    hash_password,
    validate_username,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginRequest(BaseModel):
    username: str
    password: str


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


@router.post("/login")
def login(
    body: LoginRequest,
    conn: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    try:
        username = validate_username(body.username)
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    user = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
    if user is None or not verify_password(body.password, user["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )

    token = create_signed_token(
        {
            "typ": "access",
            "sub": user["username"],
            "role": user["role"],
            "office": user["office"] or "",
            "student_id": user["student_id"] or "",
            "full_name": user["full_name"],
        },
        secret_key=settings.app_secret_key,
        ttl_seconds=settings.token_ttl_seconds,
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": settings.token_ttl_seconds,
        "user": {
            "username": user["username"],
            "role": user["role"],
            "office": user["office"],
            "student_id": user["student_id"],
            "full_name": user["full_name"],
        },
    }


@router.get("/me")
def me(user: dict = Depends(get_current_user)):
    return {
        "username": user["sub"],
        "role": user["role"],
        "office": user.get("office") or None,
        "student_id": user.get("student_id") or None,
        "full_name": user.get("full_name", ""),
    }


@router.post("/change-password")
def change_password(
    body: ChangePasswordRequest,
    user: dict = Depends(get_current_user),
    conn: sqlite3.Connection = Depends(get_db),
):
    username = user["sub"]
    row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
    if row is None or not verify_password(body.current_password, row["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Current password is incorrect",
        )
    try:
        new_hash = hash_password(body.new_password)
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    conn.execute(
        "UPDATE users SET password_hash = ? WHERE username = ?",
        (new_hash, username),
    )
    append_audit_log(
        conn,
        actor_username=username,
        actor_role=user["role"],
        actor_office=user.get("office") or "",
        action="PASSWORD_CHANGED",
        target_student_id=user.get("student_id") or "",
        details="Account password updated by user",
    )
    return {"updated": True}
