from datetime import datetime, timezone

import pytest

from services.monthly_report import compute_monthly_report, parse_month, week_blocks

_PIPELINES = {
    "82088336": {
        "label": "Active Sales Pipeline",
        "stages": {
            "154790191": {"label": "Active Dialogue", "is_closed": False, "is_won": False, "probability": 0.5, "order": 3},
            "154790192": {"label": "Confirmed Interest - expect PO wi 60 days", "is_closed": False, "is_won": False, "probability": 0.8, "order": 5},
            "216815184": {"label": "Closed Won - sale, trial, subscription", "is_closed": True, "is_won": True, "probability": 1.0, "order": 7},
            "154790194": {"label": "Closed lost", "is_closed": True, "is_won": False, "probability": 0.0, "order": 8},
            "1349181552": {"label": "Ready to ship", "is_closed": True, "is_won": True, "probability": 1.0, "order": 9},
            "1479994113": {"label": "Trial Buyout", "is_closed": True, "is_won": True, "probability": 1.0, "order": 11},
            "1349170960": {"label": "Completed", "is_closed": True, "is_won": True, "probability": 1.0, "order": 16},
        },
    },
    "718205519": {
        "label": "Lab Activity - Samples",
        "stages": {
            "1047803956": {"label": "Closed Won", "is_closed": True, "is_won": True, "probability": 1.0, "order": 5},
        },
    },
}

_OWNERS = {
    "81689721": {
        "id": "81689721",
        "name": "Kathy Moffatt",
        "email": "kmoffatt@coldblock.ca",
        "teams": [{"id": "6544928", "name": "Sales Team", "primary": True}],
    },
    "141393055": {
        "id": "141393055",
        "name": "Lorie-Anne Doig",
        "email": "ladoig@coldblock.ca",
        "teams": [{"id": "6544929", "name": "Lab Team", "primary": True}],
    },
}

_CONFIG = {
    "sales_pipeline": "Active Sales Pipeline",
    "default_manager": "Craig West",
    "po_received_stages": [
        "ready to ship",
        "shipped",
        "trial buyout",
        "customer received",
        "installation/technical follow up",
        "2 week follow up",
        "monthly followup",
        "completed",
    ],
    "reps": [
        {"owner_id": "81689721", "name": "Kathy Moffatt", "email": "kmoffatt@coldblock.ca", "manager": "Craig West"},
    ],
    "default_targets": {
        "A1": 4,
        "A2_USD": 200000,
        "A2_CAD": 100000,
        "A4": 5,
        "E3": 10,
        "E4": 5,
        "E6": 100,
    },
    "targets_by_rep": {},
    "targets_by_month": {},
}


def test_parse_month_defaults_to_previous_completed_month():
    assert parse_month(None, now=datetime(2026, 12, 12, 18, 0, tzinfo=timezone.utc)) == (2026, 11)
    assert parse_month(None, now=datetime(2027, 1, 5, 18, 0, tzinfo=timezone.utc)) == (2026, 12)
    assert parse_month("2026-06") == (2026, 6)
    with pytest.raises(ValueError):
        parse_month("2026-13")


def test_week_blocks_handles_28_29_and_30_day_months():
    feb_non_leap = week_blocks(2026, 2)
    assert len(feb_non_leap) == 4
    assert feb_non_leap[-1]["label"] == "Feb 22–28"

    feb_leap = week_blocks(2028, 2)
    assert len(feb_leap) == 5
    assert feb_leap[-1]["label"] == "Feb 29"

    nov = week_blocks(2026, 11)
    assert [b["label"] for b in nov] == ["Nov 1–7", "Nov 8–14", "Nov 15–21", "Nov 22–28", "Nov 29–30"]


def test_monthly_report_separates_currencies_and_distinguishes_closed_won_vs_po():
    kathy = {"id": "81689721", "name": "Kathy Moffatt", "email": "kmoffatt@coldblock.ca"}
    bundle = {
        "pipelines": _PIPELINES,
        "owners": _OWNERS,
        "deals": [
            # Confirmed PO in USD (Ready to ship entered in Nov 2026) -> counts in A1, A2(USD), and A4
            {
                "deal_id": "D1",
                "name": "Boreal USD PO",
                "company": "Boreal Mining",
                "pipeline": "Active Sales Pipeline",
                "stage": "Ready to ship",
                "stage_order": 9,
                "stage_probability": 1.0,
                "is_closed": True,
                "is_won": True,
                "amount": 150000.0,
                "currency": "USD",
                "close_date": "2026-11-06T16:00:00Z",
                "create_date": "2026-11-01T16:00:00Z",
                "owner": kathy,
                "sectors": ["Mining"],
                "expected_products": ["CBM"],
                "stage_history": [
                    {"stage": "Closed Won - sale, trial, subscription", "stage_order": 7, "changed_at": "2026-11-04T16:00:00Z"},
                    {"stage": "Ready to ship", "stage_order": 9, "changed_at": "2026-11-06T16:00:00Z"},
                ],
            },
            # Confirmed PO in CAD (Trial Buyout) + Black mass subsector on contact -> counts in A1, A2(CAD), D1 Black Mass
            {
                "deal_id": "D2",
                "name": "Cobalt Loop CAD PO",
                "company": "Cobalt Loop",
                "pipeline": "Active Sales Pipeline",
                "stage": "Trial Buyout",
                "stage_order": 11,
                "stage_probability": 1.0,
                "is_closed": True,
                "is_won": True,
                "amount": 90000.0,
                "currency": "CAD",
                "close_date": "2026-11-18T16:00:00Z",
                "create_date": "2026-10-10T16:00:00Z",
                "owner": kathy,
                "sectors": ["Metals"],
                "expected_products": ["Extra Tubes/Trays/Stands"],
                "stage_history": [
                    {"stage": "Trial Buyout", "stage_order": 11, "changed_at": "2026-11-18T16:00:00Z"},
                ],
            },
            # Pre-PO Closed Won deal -> counts in A4 Deals Won, MUST NOT count in A1/A2 POs Received!
            {
                "deal_id": "D3",
                "name": "Pre-PO Commitment",
                "company": "Pending PO Lab",
                "pipeline": "Active Sales Pipeline",
                "stage": "Closed Won - sale, trial, subscription",
                "stage_order": 7,
                "stage_probability": 1.0,
                "is_closed": True,
                "is_won": True,
                "amount": 50000.0,
                "currency": "USD",
                "close_date": "2026-11-22T16:00:00Z",
                "create_date": "2026-11-10T16:00:00Z",
                "owner": kathy,
                "sectors": ["Mining"],
                "expected_products": ["CBL"],
                "stage_history": [
                    {"stage": "Closed Won - sale, trial, subscription", "stage_order": 7, "changed_at": "2026-11-22T16:00:00Z"},
                ],
            },
            # Deal that was OPEN on Nov 30, 2026 (created >90d ago, close_date in Dec 2026) and closed later on Dec 5
            # -> MUST count as open in Nov B1, weighted in Nov B2 (0.8 * 100k = 80k), and appear in H Stuck deals!
            {
                "deal_id": "D4",
                "name": "Closed In Dec After Nov Cutoff",
                "company": "Stuck Then Won Co",
                "pipeline": "Active Sales Pipeline",
                "stage": "Ready to ship",
                "stage_order": 9,
                "stage_probability": 1.0,
                "is_closed": True,
                "is_won": True,
                "amount": 100000.0,
                "currency": "USD",
                "close_date": "2026-12-05T16:00:00Z",
                "create_date": "2026-07-01T16:00:00Z",
                "last_activity_date": "2026-11-20T16:00:00Z",
                "owner": kathy,
                "sectors": ["Mining"],
                "expected_products": ["CBM"],
                "stage_history": [
                    {"stage": "Confirmed Interest - expect PO wi 60 days", "stage_order": 5, "changed_at": "2026-08-01T16:00:00Z"},
                    {"stage": "Ready to ship", "stage_order": 9, "changed_at": "2026-12-05T16:00:00Z"},
                ],
            },
            # Lab Activity pipeline deal -> MUST be ignored completely!
            {
                "deal_id": "D_LAB",
                "name": "Sample Run",
                "company": "Lab Sample",
                "pipeline": "Lab Activity - Samples",
                "stage": "Closed Won",
                "stage_order": 5,
                "stage_probability": 1.0,
                "is_closed": True,
                "is_won": True,
                "amount": 999999.0,
                "currency": "USD",
                "close_date": "2026-11-15T16:00:00Z",
                "create_date": "2026-11-01T16:00:00Z",
                "owner": kathy,
                "sectors": [],
                "expected_products": [],
                "stage_history": [],
            },
            # Lost deal in AUD -> checks A5 win rate and G columns
            {
                "deal_id": "D_LOST",
                "name": "Lost Opportunity",
                "company": "Aussie Lab",
                "pipeline": "Active Sales Pipeline",
                "stage": "Closed lost",
                "stage_order": 8,
                "stage_probability": 0.0,
                "is_closed": True,
                "is_won": False,
                "amount": 75000.0,
                "currency": "AUD",
                "close_date": "2026-11-12T16:00:00Z",
                "create_date": "2026-09-01T16:00:00Z",
                "owner": kathy,
                "sectors": ["Mining"],
                "expected_products": ["CBL"],
                "lost_reason": "Budget deferred",
                "current_digestion_methods": ["microwave"],
                "stage_history": [
                    {"stage": "Closed lost", "stage_order": 8, "changed_at": "2026-11-12T16:00:00Z"},
                ],
            },
        ],
        "contacts": [
            {"id": "C1", "owner_id": "81689721", "create_date": "2026-11-02T16:00:00Z", "merged_ids": []},
            {"id": "C2", "owner_id": "81689721", "create_date": "2026-11-16T16:00:00Z", "merged_ids": []},
        ],
        "emails": [],
        "calls": [
            {"id": "CL1", "owner_id": "81689721", "timestamp": "2026-11-05T16:00:00Z", "status": "COMPLETED", "disposition": None, "activity_type": "Technical Q&A", "has_notes": True, "mentioned_owner_ids": [], "all_owner_ids": ["81689721"]},
            {"id": "CL2", "owner_id": "81689721", "timestamp": "2026-11-10T16:00:00Z", "status": "NO_ANSWER", "disposition": None, "activity_type": "Follow Up Call", "has_notes": False, "mentioned_owner_ids": [], "all_owner_ids": ["81689721"]},
        ],
        "meetings": [
            # Calendar-synced meeting with empty outcome and Lab Team attendee -> counts as E4 & E4a!
            {"id": "MT1", "owner_id": "81689721", "timestamp": "2026-11-08T16:00:00Z", "outcome": None, "source": "BIDIRECTIONAL_SYNC", "attendee_owner_ids": ["81689721", "141393055"], "attendee_emails": []},
            # Canceled meeting -> excluded!
            {"id": "MT2", "owner_id": "81689721", "timestamp": "2026-11-09T16:00:00Z", "outcome": "CANCELED", "source": "BIDIRECTIONAL_SYNC", "attendee_owner_ids": ["81689721"], "attendee_emails": []},
        ],
        "notes": [
            {"id": "N1", "owner_id": "81689721", "timestamp": "2026-11-08T17:00:00Z", "has_body": True},
        ],
        "quotes": [
            {"id": "Q1", "owner_id": "81689721", "create_date": "2026-11-04T16:00:00Z", "status": "APPROVAL_NOT_NEEDED", "quote_status": "PUBLISHED"},
            {"id": "Q2", "owner_id": "81689721", "create_date": "2026-11-05T16:00:00Z", "status": "DRAFT", "quote_status": "DRAFT"},
        ],
        "deal_contact_subsectors": {"D2": ["Recycling / Black Mass"]},
        "sources": {
            "deals": {"ok": True},
            "contacts": {"ok": True},
            "emails": {"ok": False, "reason": "Missing HubSpot scope (sales-email-read)"},
            "calls": {"ok": True},
            "meetings": {"ok": True},
            "notes": {"ok": True},
            "quotes": {"ok": True},
        },
    }

    result = compute_monthly_report(
        bundle,
        year=2026,
        month=11,
        config=_CONFIG,
        now=datetime(2026, 12, 12, 18, 0, tzinfo=timezone.utc),
    )

    rep = result["reps"][0]
    sales = {row["id"]: row for row in rep["sales"]}
    pipe = {row["id"]: row for row in rep["pipeline"]}
    act = {row["id"]: row for row in rep["activity"]}

    # A1: only D1 & D2 received PO (D3 is pre-PO Closed Won, D_LAB is excluded)
    assert sales["A1"]["actual"] == 2
    # A2: USD and CAD strictly separate!
    assert sales["A2"]["by_currency"]["USD"]["actual"] == 150000.0
    assert sales["A2"]["by_currency"]["CAD"]["actual"] == 90000.0
    # A4: D1, D2, and D3 are all won in Nov
    assert sales["A4"]["actual"] == 3
    # A5: 3 won / (3 won + 1 lost) = 75.0%
    assert sales["A5"]["actual"] == 75.0

    # B1 & B2: D4 was still open on Nov 30 with prob 0.8 and close_date in Dec 2026
    assert pipe["B1"]["by_currency"]["USD"]["actual"] == 100000.0
    assert pipe["B2"]["by_currency"]["USD"]["actual"] == 80000.0
    # B3: draft quote Q2 excluded -> only Q1
    assert pipe["B3"]["actual"] == 1

    # D1/D2: USD PO is Mining/Instruments; CAD PO is Black mass & recycling/Consumables
    assert {r["name"]: r["value"] for r in rep["mix"]["by_currency"]["USD"]["sector"]}["Mining"] == 150000.0
    assert {r["name"]: r["value"] for r in rep["mix"]["by_currency"]["CAD"]["sector"]}["Black mass & recycling"] == 90000.0
    assert {r["name"]: r["value"] for r in rep["mix"]["by_currency"]["CAD"]["product"]}["Consumables"] == 90000.0

    # E2 degrades gracefully when scope missing
    assert act["E2"]["available"] is False
    assert act["E2"]["total"] is None
    # E3: 1 completed call (Technical Q&A -> withLab=1), NO_ANSWER excluded
    assert act["E3"]["total"] == 1
    assert act["E3"]["withLab"] == 1
    # E4: calendar-synced meeting counted with Lab Team member Lorie-Anne; CANCELED excluded
    assert act["E4"]["total"] == 1
    assert act["E4"]["withLab"] == 1
    # E5 & E6: 1 note / (1 call + 1 meeting) = 50%
    assert act["E5"]["total"] == 1
    assert act["E6"]["total"] == 50.0

    # F: D3 flagged as poReceived=False while D1/D2 are poReceived=True
    won_by_id = {d["dealId"]: d for d in rep["won"]}
    assert won_by_id["D1"]["poReceived"] is True
    assert won_by_id["D3"]["poReceived"] is False

    # G: lost deal includes lost_reason and current_digestion_method
    assert rep["lost"][0]["reason"] == "Budget deferred"
    assert rep["lost"][0]["competitor"] == "microwave"

    # H: D4 was open > 90 days at Nov 30 cutoff
    assert len(rep["stuck"]) == 1
    assert rep["stuck"][0]["dealId"] == "D4"
    assert rep["stuck"][0]["days"] > 90
