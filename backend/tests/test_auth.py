from unittest.mock import AsyncMock, patch

import jwt
from fastapi.testclient import TestClient

from auth.dependencies import is_monthly_report_user
from core.config import DashboardUser, settings
from main import app

client = TestClient(app)


def test_login_rejects_wrong_password():
    username = settings.dashboard_users[0].username
    response = client.post("/auth/login", json={"username": username, "password": "wrong"})
    assert response.status_code == 401


def test_login_rejects_unknown_username():
    response = client.post("/auth/login", json={"username": "nobody", "password": "wrong"})
    assert response.status_code == 401


def test_login_issues_token_and_dashboard_requires_it():
    user = settings.dashboard_users[0]
    response = client.post("/auth/login", json={"username": user.username, "password": user.password})
    assert response.status_code == 200
    token = response.json()["access_token"]
    claims = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
    expected_sections = [s for s in user.sections if s != "monthly_report"]
    if is_monthly_report_user(user.username):
        expected_sections.append("monthly_report")
    assert claims["sections"] == expected_sections

    unauthorized = client.get("/dashboard/summary")
    assert unauthorized.status_code in (401, 403)

    authorized = client.get("/dashboard/summary", headers={"Authorization": f"Bearer {token}"})
    assert authorized.status_code == 200


def test_second_user_can_also_log_in():
    user = settings.dashboard_users[1]
    response = client.post("/auth/login", json={"username": user.username, "password": user.password})
    assert response.status_code == 200


def test_monthly_report_restricted_to_craig_akash_and_jorge():
    test_users = [
        DashboardUser(username="craig.west@coldblock.ca", password="pw1"),
        DashboardUser(username="akapoor@coldblock.ca", password="pw2"),
        DashboardUser(username="jcastano@coldblock.ca", password="pw3"),
        DashboardUser(
            username="kmoffatt@coldblock.ca",
            password="pw4",
            # Even if misconfigured with monthly_report in DASHBOARD_USERS, login must strip it.
            sections=["overview", "deals", "monthly_report"],
        ),
    ]
    fake_report = {"meta": {"monthKey": "2026-11"}, "reps": [], "team": {"kpis": [], "byRep": []}, "sources": {}}

    with (
        patch.object(settings, "dashboard_users", test_users),
        patch("routers.monthly_report.build_monthly_report", new=AsyncMock(return_value=fake_report)),
    ):
        for allowed_user in test_users[:3]:
            login_resp = client.post(
                "/auth/login",
                json={"username": allowed_user.username, "password": allowed_user.password},
            )
            assert login_resp.status_code == 200
            token = login_resp.json()["access_token"]
            claims = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
            assert "monthly_report" in claims["sections"]

            report_resp = client.get(
                "/dashboard/monthly-report?month=2026-11",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert report_resp.status_code == 200

        blocked_login = client.post(
            "/auth/login",
            json={"username": "kmoffatt@coldblock.ca", "password": "pw4"},
        )
        assert blocked_login.status_code == 200
        blocked_token = blocked_login.json()["access_token"]
        blocked_claims = jwt.decode(blocked_token, settings.jwt_secret, algorithms=["HS256"])
        assert "monthly_report" not in blocked_claims["sections"]

        blocked_resp = client.get(
            "/dashboard/monthly-report?month=2026-11",
            headers={"Authorization": f"Bearer {blocked_token}"},
        )
        assert blocked_resp.status_code == 403

        # Even a token carrying the section claim for a non-allowlisted user is rejected.
        forged_section_token = jwt.encode(
            {"sub": "kmoffatt@coldblock.ca", "sections": ["overview", "monthly_report"]},
            settings.jwt_secret,
            algorithm="HS256",
        )
        forged_resp = client.get(
            "/dashboard/monthly-report?month=2026-11",
            headers={"Authorization": f"Bearer {forged_section_token}"},
        )
        assert forged_resp.status_code == 403
