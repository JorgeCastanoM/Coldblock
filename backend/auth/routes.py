from datetime import datetime, timedelta, timezone

import jwt
from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel

from auth.dependencies import is_executive_user
from core.config import settings

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginRequest(BaseModel):
    username: str
    password: str


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest) -> LoginResponse:
    wanted = payload.username.strip().lower()
    match = next(
        (user for user in settings.dashboard_users if user.username.lower() == wanted),
        None,
    )
    if match is None or match.password != payload.password:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect username or password")

    restricted = {"monthly_report", "qualified_opportunities", "post_sale"}
    sections = [section for section in match.sections if section not in restricted]
    if is_executive_user(match.username):
        sections.extend(["qualified_opportunities", "post_sale", "monthly_report"])

    expires_at = datetime.now(timezone.utc) + timedelta(minutes=settings.jwt_expire_minutes)
    token = jwt.encode(
        {"sub": match.username, "sections": sections, "exp": expires_at},
        settings.jwt_secret,
        algorithm="HS256",
    )
    return LoginResponse(access_token=token)
