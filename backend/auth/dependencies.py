import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from core.config import settings

bearer_scheme = HTTPBearer()


def is_monthly_report_user(username: str | None) -> bool:
    if not username:
        return False
    allowed = {entry.strip().lower() for entry in settings.monthly_report_allowed_users if entry.strip()}
    return username.strip().lower() in allowed


def verify_token_claims(credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme)) -> dict:
    try:
        payload = jwt.decode(credentials.credentials, settings.jwt_secret, algorithms=["HS256"])
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    return payload


def verify_token(claims: dict = Depends(verify_token_claims)) -> str:
    return claims["sub"]


def require_monthly_report_access(claims: dict = Depends(verify_token_claims)) -> str:
    username = claims.get("sub") or ""
    if not is_monthly_report_user(username):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access is restricted to authorized executive users.",
        )
    return username


is_executive_user = is_monthly_report_user
require_executive_access = require_monthly_report_access
