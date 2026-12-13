import httpx
from fastapi import APIRouter, Depends, HTTPException, status

from auth.dependencies import require_monthly_report_access
from services.monthly_report import build_monthly_report

router = APIRouter(
    prefix="/dashboard",
    tags=["monthly-report"],
    dependencies=[Depends(require_monthly_report_access)],
)


@router.get("/monthly-report")
async def get_monthly_report(month: str | None = None) -> dict:
    """Sales Monthly Report (all reps + executive team summary) backed by HubSpot.

    Restricted to Craig West, Akash Kapoor, and Jorge Castaño via
    `require_monthly_report_access` (403 for any other authenticated user).
    """
    try:
        return await build_monthly_report(month=month)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"HubSpot request failed: {exc}",
        ) from exc
