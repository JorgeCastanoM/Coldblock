"""Monthly Sales Report calculation engine backed by HubSpot CRM data.

Design rules confirmed with stakeholders:
- Currencies stay strictly separated (USD and CAD primary, plus any other
  currency such as AUD surfaced explicitly rather than blended or guessed).
- "Closed Won - sale, trial, subscription" is the pre-PO commitment stage
  (counts in A4 Deals won); PO received (A1/A2/C1/D1/D2) requires reaching a
  post-PO fulfillment stage (Ready to ship -> Completed, including Trial Buyout).
- Historical month-end open pipeline (B1), next-month forecast (B2), and stuck
  deals (H) are reconstructed from HubSpot deal `stage_history` + `create_date`.
"""

from __future__ import annotations

import calendar
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from api.hubspot import hubspot_client

CONFIG_PATH = Path(__file__).resolve().parents[1] / "config" / "monthly_report_config.json"

try:
    _LOCAL_TZ = ZoneInfo("America/Toronto")
except ZoneInfoNotFoundError:
    _LOCAL_TZ = timezone(timedelta(hours=-5))

_MONTH_RE = re.compile(r"^(\d{4})-(\d{2})$")
_MONTH_ABBR = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
_MONTH_LETTERS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"]
_MONTH_NAMES = [
    "",
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
]

_PRIMARY_CURRENCIES = ("USD", "CAD")

# HubSpot standard "Connected" call disposition GUID (verified in Phase 0).
_CONNECTED_CALL_DISPOSITION_ID = "f240bbac-87c9-4f6e-bf70-924b57d47db7"
_EXCLUDED_MEETING_OUTCOMES = frozenset({"CANCELED", "NO_SHOW", "RESCHEDULED"})
_EXCLUDED_QUOTE_STATUSES = frozenset({"DRAFT", "VOID", "ARCHIVED"})
_OUTBOUND_EMAIL_DIRECTIONS = frozenset({"EMAIL", "FORWARDED_EMAIL", "OUTBOUND"})
_DEMO_PURCHASE_TYPES = frozenset({"90 day trial", "demo"})

_INSTRUMENT_TOKENS = ("cbl", "cbm", "cbs", "cb12", "cb15", "chiller")
_CONSUMABLE_TOKENS = ("tubes", "trays", "stands", "shaker", "liner", "consumable")
_SERVICE_PARTS_TOKENS = ("lid", "service", "warranty", "part")

_COUNT_SUM_METRICS = frozenset({"A1", "A2_USD", "A2_CAD", "A3", "A4"})


def load_monthly_report_config(path: Path = CONFIG_PATH) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def parse_month(month: str | None, now: datetime | None = None) -> tuple[int, int]:
    """Parse `YYYY-MM`, defaulting to the previous completed calendar month in Toronto."""
    if not month:
        ref = (now or datetime.now(timezone.utc)).astimezone(_LOCAL_TZ)
        return (ref.year - 1, 12) if ref.month == 1 else (ref.year, ref.month - 1)
    match = _MONTH_RE.match(month.strip())
    if not match:
        raise ValueError("month must be in YYYY-MM format (e.g. 2026-11)")
    year, mo = int(match.group(1)), int(match.group(2))
    if not (2020 <= year <= 2100) or not (1 <= mo <= 12):
        raise ValueError("month must be a valid calendar month (YYYY-MM)")
    return year, mo


def shift_month(year: int, month: int, delta: int) -> tuple[int, int]:
    total = year * 12 + (month - 1) + delta
    return divmod(total, 12)[0], divmod(total, 12)[1] + 1


def month_bounds(year: int, month: int) -> tuple[datetime, datetime, int]:
    days = calendar.monthrange(year, month)[1]
    start = datetime(year, month, 1, 0, 0, 0, tzinfo=_LOCAL_TZ)
    next_y, next_m = shift_month(year, month, 1)
    end = datetime(next_y, next_m, 1, 0, 0, 0, tzinfo=_LOCAL_TZ) - timedelta(milliseconds=1)
    return start, end, days


def week_blocks(year: int, month: int) -> list[dict]:
    """7-day calendar blocks from the 1st: 1–7, 8–14, 15–21, 22–28, and 29–end."""
    days = calendar.monthrange(year, month)[1]
    abbr = _MONTH_ABBR[month]
    ranges = [(1, 7), (8, 14), (15, 21), (22, 28)]
    if days > 28:
        ranges.append((29, days))
    return [
        {
            "start_day": s,
            "end_day": e,
            "label": f"{abbr} {s}" if s == e else f"{abbr} {s}–{e}",
        }
        for s, e in ranges
    ]


def _parse_dt(value) -> datetime | None:
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value / 1000, tz=timezone.utc).astimezone(_LOCAL_TZ)
    text = str(value).strip()
    if not text:
        return None
    if text.isdigit():
        return datetime.fromtimestamp(int(text) / 1000, tz=timezone.utc).astimezone(_LOCAL_TZ)
    # Date-only strings (e.g. trial_start_date "2026-11-05") stay in local Toronto date.
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        y, m, d = (int(part) for part in text.split("-"))
        return datetime(y, m, d, 12, 0, 0, tzinfo=_LOCAL_TZ)
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=_LOCAL_TZ)
    return parsed.astimezone(_LOCAL_TZ)


def _in_range(dt: datetime | None, start: datetime, end: datetime) -> bool:
    return dt is not None and start <= dt <= end


def _week_index(dt: datetime, block_count: int) -> int:
    return min(max((dt.day - 1) // 7, 0), block_count - 1)


def _ms(dt: datetime) -> int:
    return int(dt.astimezone(timezone.utc).timestamp() * 1000)


def _format_short_date(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return f"{_MONTH_ABBR[dt.month]} {dt.day}"


def _build_stage_lookup(pipelines: dict[str, dict]) -> dict[tuple[str, str], dict]:
    lookup: dict[tuple[str, str], dict] = {}
    for pinfo in pipelines.values():
        plabel = (pinfo.get("label") or "").strip().lower()
        for stage in (pinfo.get("stages") or {}).values():
            slabel = (stage.get("label") or "").strip().lower()
            lookup[(plabel, slabel)] = stage
    return lookup


def _resolve_target(config: dict, rep_id: str, month_key: str, metric_key: str) -> float | None:
    month_override = ((config.get("targets_by_month") or {}).get(month_key) or {}).get(rep_id) or {}
    if metric_key in month_override:
        return month_override[metric_key]
    rep_override = (config.get("targets_by_rep") or {}).get(rep_id) or {}
    if metric_key in rep_override:
        return rep_override[metric_key]
    return (config.get("default_targets") or {}).get(metric_key)


def _resolve_ytd_target(config: dict, rep_id: str, year: int, month: int, metric_key: str) -> float | None:
    if metric_key not in _COUNT_SUM_METRICS:
        return _resolve_target(config, rep_id, f"{year:04d}-{month:02d}", metric_key)
    values = []
    for m in range(1, month + 1):
        val = _resolve_target(config, rep_id, f"{year:04d}-{m:02d}", metric_key)
        if val is None:
            return None
        values.append(float(val))
    return sum(values)


def _po_received_date(deal: dict, po_stages: frozenset[str]) -> datetime | None:
    """When a deal confirmed its PO by entering Ready to ship or a later
    fulfillment stage. Deals still sitting in Closed Won (pre-PO) return None."""
    current_stage = (deal.get("stage") or "").strip().lower()
    if current_stage not in po_stages:
        return None
    for entry in deal.get("stage_history") or []:
        if (entry.get("stage") or "").strip().lower() in po_stages:
            dt = _parse_dt(entry.get("changed_at"))
            if dt is not None:
                return dt
    return _parse_dt(deal.get("close_date"))


def _won_date(deal: dict) -> datetime | None:
    if not deal.get("is_won"):
        return None
    dt = _parse_dt(deal.get("close_date"))
    if dt is not None:
        return dt
    for entry in deal.get("stage_history") or []:
        if (entry.get("stage_order") or 0) >= 7:
            hist_dt = _parse_dt(entry.get("changed_at"))
            if hist_dt is not None:
                return hist_dt
    return None


def _lost_date(deal: dict) -> datetime | None:
    if not (deal.get("is_closed") and not deal.get("is_won")):
        return None
    dt = _parse_dt(deal.get("close_date"))
    if dt is not None:
        return dt
    for entry in reversed(deal.get("stage_history") or []):
        if "lost" in (entry.get("stage") or "").lower():
            hist_dt = _parse_dt(entry.get("changed_at"))
            if hist_dt is not None:
                return hist_dt
    return None


def _deal_state_at(deal: dict, cutoff: datetime, stage_lookup: dict[tuple[str, str], dict]) -> dict | None:
    """Reconstruct a deal's stage/openness/probability at a historical cutoff."""
    created = _parse_dt(deal.get("create_date"))
    if created is None or created > cutoff:
        return None

    plabel = (deal.get("pipeline") or "").strip().lower()
    history = deal.get("stage_history") or []

    latest_entry = None
    for entry in history:
        changed = _parse_dt(entry.get("changed_at"))
        if changed is not None and changed <= cutoff:
            latest_entry = entry

    if latest_entry is not None:
        stage_label = latest_entry.get("stage") or deal.get("stage") or "Unknown"
        meta = stage_lookup.get((plabel, stage_label.strip().lower()))
        if meta:
            return {
                "stage": stage_label,
                "is_closed": bool(meta.get("is_closed")),
                "is_won": bool(meta.get("is_won")),
                "probability": float(meta.get("probability") or 0.0),
            }
        lower = stage_label.lower()
        is_lost = "lost" in lower
        is_won = "closed won" in lower or (latest_entry.get("stage_order") or 0) >= 7 and not is_lost
        return {
            "stage": stage_label,
            "is_closed": is_lost or is_won,
            "is_won": is_won,
            "probability": 1.0 if is_won else (0.0 if is_lost else float(deal.get("stage_probability") or 0.1)),
        }

    if history:
        # Deal was created before the first recorded stage transition in HubSpot.
        first_stage = history[0].get("stage") or deal.get("stage") or "Unknown"
        meta = stage_lookup.get((plabel, first_stage.strip().lower()))
        return {
            "stage": first_stage,
            "is_closed": False,
            "is_won": False,
            "probability": float(meta.get("probability") or 0.1) if meta else 0.1,
        }

    return {
        "stage": deal.get("stage") or "Unknown",
        "is_closed": bool(deal.get("is_closed")),
        "is_won": bool(deal.get("is_won")),
        "probability": float(deal.get("stage_probability") or 0.0),
    }


def _classify_sector(deal: dict, contact_subsectors: list[str] | None = None) -> str:
    tokens = [*(deal.get("sectors") or []), *(contact_subsectors or [])]
    joined = " ".join(tokens).lower()
    if "black mass" in joined or "recycl" in joined:
        return "Black mass & recycling"
    if "mining" in joined:
        return "Mining"
    return "Other"


def _classify_product(deal: dict) -> str:
    products = deal.get("expected_products") or []
    if not products:
        return "Unspecified"

    has_instrument = False
    has_consumable = False
    has_service_parts = False
    for label in products:
        low = label.lower()
        if "lid" in low:
            has_service_parts = True
        elif any(tok in low for tok in _CONSUMABLE_TOKENS):
            has_consumable = True
        elif any(tok in low for tok in _SERVICE_PARTS_TOKENS):
            has_service_parts = True
        elif any(tok in low for tok in _INSTRUMENT_TOKENS):
            has_instrument = True

    if has_instrument:
        return "Instruments"
    if has_consumable:
        return "Consumables"
    if has_service_parts:
        return "Service & parts"
    return "Instruments"


def _sum_by_currency(items: list[tuple[str, float | None]]) -> dict[str, float]:
    totals: dict[str, float] = {curr: 0.0 for curr in _PRIMARY_CURRENCIES}
    for currency, amount in items:
        if amount is None:
            continue
        code = (currency or "USD").upper()
        totals[code] = round(totals.get(code, 0.0) + float(amount), 2)
    return totals


def _split_primary_and_other(
    actual_map: dict[str, float],
    prior_map: dict[str, float],
    last_year_map: dict[str, float],
    ytd_map: dict[str, float] | None = None,
    *,
    targets: dict[str, float | None] | None = None,
    ytd_targets: dict[str, float | None] | None = None,
) -> tuple[dict[str, dict], dict[str, dict]]:
    by_currency: dict[str, dict] = {}
    for curr in _PRIMARY_CURRENCIES:
        entry: dict = {
            "actual": actual_map.get(curr, 0.0),
            "target": (targets or {}).get(curr),
            "prior": prior_map.get(curr, 0.0),
            "lastYear": last_year_map.get(curr, 0.0),
        }
        if ytd_map is not None:
            entry["ytd"] = ytd_map.get(curr, 0.0)
            entry["ytdTarget"] = (ytd_targets or {}).get(curr)
        by_currency[curr] = entry

    all_other = sorted(
        {
            code
            for m in (actual_map, prior_map, last_year_map, ytd_map or {})
            for code, val in m.items()
            if code not in _PRIMARY_CURRENCIES and val
        }
    )
    other_currencies: dict[str, dict] = {}
    for curr in all_other:
        entry = {
            "actual": actual_map.get(curr, 0.0),
            "prior": prior_map.get(curr, 0.0),
            "lastYear": last_year_map.get(curr, 0.0),
        }
        if ytd_map is not None:
            entry["ytd"] = ytd_map.get(curr, 0.0)
        other_currencies[curr] = entry

    return by_currency, other_currencies


def _avg_by_currency(deals: list[dict]) -> dict[str, float | None]:
    buckets: dict[str, list[float]] = {curr: [] for curr in _PRIMARY_CURRENCIES}
    for deal in deals:
        amount = deal.get("amount")
        if amount is None:
            continue
        code = (deal.get("currency") or "USD").upper()
        buckets.setdefault(code, []).append(float(amount))
    return {
        curr: (round(sum(vals) / len(vals), 2) if vals else None)
        for curr, vals in buckets.items()
    }


def _demo_or_trial_in_range(deal: dict, start: datetime, end: datetime) -> bool:
    trial_dt = _parse_dt(deal.get("trial_start_date"))
    if trial_dt is not None:
        return _in_range(trial_dt, start, end)
    purchase_type = (deal.get("purchase_type") or "").strip().lower()
    if purchase_type in _DEMO_PURCHASE_TYPES:
        close_dt = _parse_dt(deal.get("close_date"))
        return _in_range(close_dt, start, end)
    return False


def _is_completed_call(call: dict) -> bool:
    return call.get("status") == "COMPLETED" or call.get("disposition") == _CONNECTED_CALL_DISPOSITION_ID


def _call_with_lab(call: dict, lab_owner_ids: set[str]) -> bool:
    if (call.get("activity_type") or "").strip().lower() == "technical q&a":
        return True
    mentioned = set(call.get("mentioned_owner_ids") or [])
    all_owners = set(call.get("all_owner_ids") or [])
    return bool((mentioned | all_owners) & lab_owner_ids)


def _is_completed_meeting(meeting: dict, cutoff_now: datetime) -> bool:
    outcome = meeting.get("outcome")
    if outcome in _EXCLUDED_MEETING_OUTCOMES:
        return False
    dt = _parse_dt(meeting.get("timestamp"))
    if dt is None:
        return False
    return dt <= cutoff_now


def _meeting_with_lab(meeting: dict, lab_owner_ids: set[str], lab_emails: set[str]) -> bool:
    attendee_ids = set(meeting.get("attendee_owner_ids") or [])
    if attendee_ids & lab_owner_ids:
        return True
    attendee_emails = set(meeting.get("attendee_emails") or [])
    return bool(attendee_emails & lab_emails)


def _is_sent_quote(quote: dict) -> bool:
    if quote.get("status") in _EXCLUDED_QUOTE_STATUSES:
        return False
    if quote.get("quote_status") in _EXCLUDED_QUOTE_STATUSES:
        return False
    return True


def _quote_belongs_to_rep(quote: dict, rep_id: str, rep_email: str | None) -> bool:
    if quote.get("owner_id"):
        return str(quote["owner_id"]) == str(rep_id)
    if rep_email and quote.get("sender_email"):
        return quote["sender_email"].lower() == rep_email.lower()
    return False


def _status_steps(year: int, month: int, generated_dt: datetime) -> list[dict]:
    next_y, next_m = shift_month(year, month, 1)
    next_abbr = _MONTH_ABBR[next_m]
    return [
        {"key": "generated", "step": "Report generated", "note": _format_short_date(generated_dt) or f"{next_abbr} 1", "done": True},
        {"key": "rep_input", "step": "Rep input", "note": f"due {next_abbr} 5", "done": False},
        {"key": "manager_review", "step": "Manager review", "note": f"due {next_abbr} 10", "done": False},
        {"key": "sent_execs", "step": "Sent to executive team", "note": f"due {next_abbr} 12", "done": False},
    ]


def compute_monthly_report(
    bundle: dict,
    *,
    year: int,
    month: int,
    config: dict | None = None,
    now: datetime | None = None,
) -> dict:
    """Pure computation layer (easily unit-tested without network calls)."""
    cfg = config or load_monthly_report_config()
    now_local = (now or datetime.now(timezone.utc)).astimezone(_LOCAL_TZ)
    month_key = f"{year:04d}-{month:02d}"

    cur_start, cur_end, days_in_month = month_bounds(year, month)
    prior_y, prior_m = shift_month(year, month, -1)
    prior_start, prior_end, _ = month_bounds(prior_y, prior_m)
    ly_start, ly_end, _ = month_bounds(year - 1, month)
    ytd_start = datetime(year, 1, 1, 0, 0, 0, tzinfo=_LOCAL_TZ)

    next_y, next_m = shift_month(year, month, 1)
    next_start, next_end, _ = month_bounds(next_y, next_m)
    prior_next_start, prior_next_end = cur_start, cur_end
    ly_next_y, ly_next_m = shift_month(year - 1, month, 1)
    ly_next_start, ly_next_end, _ = month_bounds(ly_next_y, ly_next_m)

    blocks = week_blocks(year, month)
    weeks_in_month = days_in_month / 7.0

    pipelines = bundle.get("pipelines") or {}
    stage_lookup = _build_stage_lookup(pipelines)
    owners = bundle.get("owners") or {}
    subsectors_by_deal = bundle.get("deal_contact_subsectors") or {}
    sources = bundle.get("sources") or {}

    # Detect Lab Team members dynamically from HubSpot teams (Lab Team id 6544929).
    lab_owner_ids: set[str] = set()
    lab_emails: set[str] = set()
    for oid, info in owners.items():
        if any(
            (t.get("name") or "").strip().lower() == "lab team" or str(t.get("id")) == "6544929"
            for t in (info.get("teams") or [])
        ):
            lab_owner_ids.add(str(oid))
            if info.get("email"):
                lab_emails.add(info["email"].strip().lower())

    sales_pipeline = (cfg.get("sales_pipeline") or "Active Sales Pipeline").strip().lower()
    po_stages = frozenset(s.strip().lower() for s in (cfg.get("po_received_stages") or []))

    all_deals = [
        d for d in (bundle.get("deals") or []) if (d.get("pipeline") or "").strip().lower() == sales_pipeline
    ]

    contacts = bundle.get("contacts") or []
    emails = bundle.get("emails") or []
    calls = bundle.get("calls") or []
    meetings = bundle.get("meetings") or []
    notes = bundle.get("notes") or []
    quotes = [q for q in (bundle.get("quotes") or []) if _is_sent_quote(q)]

    reps_cfg = cfg.get("reps") or []
    default_manager = cfg.get("default_manager") or "Craig West"

    rep_reports: list[dict] = []
    team_rows: list[dict] = []

    team_po_by_curr: dict[str, float] = {c: 0.0 for c in _PRIMARY_CURRENCIES}
    team_po_target_by_curr: dict[str, float | None] = {c: 0.0 for c in _PRIMARY_CURRENCIES}
    team_po_target_any: dict[str, bool] = {c: False for c in _PRIMARY_CURRENCIES}
    team_pipeline_by_curr: dict[str, float] = {c: 0.0 for c in _PRIMARY_CURRENCIES}
    team_pipeline_target_by_curr: dict[str, float | None] = {c: 0.0 for c in _PRIMARY_CURRENCIES}
    team_pipeline_target_any: dict[str, bool] = {c: False for c in _PRIMARY_CURRENCIES}
    team_won_total = 0
    team_won_target_sum = 0.0
    team_won_target_any = False
    team_calls_meet_total = 0
    team_calls_meet_target_sum = 0.0
    team_calls_meet_target_any = False

    # Precompute 12-month windows for C1 (this year & last year)
    month_windows_ty = {m: month_bounds(year, m)[:2] for m in range(1, month + 1)}
    month_windows_ly = {m: month_bounds(year - 1, m)[:2] for m in range(1, 13)}

    for rep_entry in reps_cfg:
        rep_id = str(rep_entry["owner_id"])
        owner_meta = owners.get(rep_id) or {}
        rep_name = owner_meta.get("name") or rep_entry.get("name") or f"Owner {rep_id}"
        rep_email = (owner_meta.get("email") or rep_entry.get("email") or "").strip().lower() or None
        rep_manager = rep_entry.get("manager") or default_manager

        rep_deals = [d for d in all_deals if str((d.get("owner") or {}).get("id") or "") == rep_id]

        # Precompute deal dates once per rep
        po_dated = [(d, _po_received_date(d, po_stages)) for d in rep_deals]
        won_dated = [(d, _won_date(d)) for d in rep_deals]
        lost_dated = [(d, _lost_date(d)) for d in rep_deals]
        created_dated = [(d, _parse_dt(d.get("create_date"))) for d in rep_deals]

        def filter_deals(dated_list, s, e):
            return [d for d, dt in dated_list if _in_range(dt, s, e)]

        # A1 / A2 — POs received (post-PO stages Ready to ship -> Completed)
        po_cur = filter_deals(po_dated, cur_start, cur_end)
        po_prior = filter_deals(po_dated, prior_start, prior_end)
        po_ly = filter_deals(po_dated, ly_start, ly_end)
        po_ytd = filter_deals(po_dated, ytd_start, cur_end)

        po_val_cur = _sum_by_currency([(d.get("currency"), d.get("amount")) for d in po_cur])
        po_val_prior = _sum_by_currency([(d.get("currency"), d.get("amount")) for d in po_prior])
        po_val_ly = _sum_by_currency([(d.get("currency"), d.get("amount")) for d in po_ly])
        po_val_ytd = _sum_by_currency([(d.get("currency"), d.get("amount")) for d in po_ytd])

        a2_by_curr, a2_other = _split_primary_and_other(
            po_val_cur,
            po_val_prior,
            po_val_ly,
            po_val_ytd,
            targets={
                "USD": _resolve_target(cfg, rep_id, month_key, "A2_USD"),
                "CAD": _resolve_target(cfg, rep_id, month_key, "A2_CAD"),
            },
            ytd_targets={
                "USD": _resolve_ytd_target(cfg, rep_id, year, month, "A2_USD"),
                "CAD": _resolve_ytd_target(cfg, rep_id, year, month, "A2_CAD"),
            },
        )

        # A3 — New deals created
        new_cur = filter_deals(created_dated, cur_start, cur_end)
        new_prior = filter_deals(created_dated, prior_start, prior_end)
        new_ly = filter_deals(created_dated, ly_start, ly_end)
        new_ytd = filter_deals(created_dated, ytd_start, cur_end)

        # A4 — Deals won (Closed Won + later stages, closed in period)
        won_cur = filter_deals(won_dated, cur_start, cur_end)
        won_prior = filter_deals(won_dated, prior_start, prior_end)
        won_ly = filter_deals(won_dated, ly_start, ly_end)
        won_ytd = filter_deals(won_dated, ytd_start, cur_end)

        # Lost deals (for A5 win rate and G list)
        lost_cur = filter_deals(lost_dated, cur_start, cur_end)
        lost_prior = filter_deals(lost_dated, prior_start, prior_end)
        lost_ly = filter_deals(lost_dated, ly_start, ly_end)
        lost_ytd = filter_deals(lost_dated, ytd_start, cur_end)

        def win_rate(w: list, l: list) -> float | None:
            denom = len(w) + len(l)
            return round(len(w) / denom * 100.0, 1) if denom > 0 else None

        # A6 — Average deal size (separated by currency)
        avg_cur = _avg_by_currency(won_cur)
        avg_prior = _avg_by_currency(won_prior)
        avg_ly = _avg_by_currency(won_ly)
        avg_ytd = _avg_by_currency(won_ytd)
        a6_by_curr = {
            curr: {
                "actual": avg_cur.get(curr),
                "target": _resolve_target(cfg, rep_id, month_key, f"A6_{curr}"),
                "prior": avg_prior.get(curr),
                "lastYear": avg_ly.get(curr),
                "ytd": avg_ytd.get(curr),
                "ytdTarget": _resolve_ytd_target(cfg, rep_id, year, month, f"A6_{curr}"),
            }
            for curr in _PRIMARY_CURRENCIES
        }

        sales_rows = [
            {
                "id": "A1",
                "label": "POs received",
                "unit": "n",
                "actual": len(po_cur),
                "target": _resolve_target(cfg, rep_id, month_key, "A1"),
                "prior": len(po_prior),
                "lastYear": len(po_ly),
                "ytd": len(po_ytd),
                "ytdTarget": _resolve_ytd_target(cfg, rep_id, year, month, "A1"),
            },
            {
                "id": "A2",
                "label": "PO value",
                "unit": "money",
                "by_currency": a2_by_curr,
                "other_currencies": a2_other,
            },
            {
                "id": "A3",
                "label": "New deals created",
                "unit": "n",
                "actual": len(new_cur),
                "target": _resolve_target(cfg, rep_id, month_key, "A3"),
                "prior": len(new_prior),
                "lastYear": len(new_ly),
                "ytd": len(new_ytd),
                "ytdTarget": _resolve_ytd_target(cfg, rep_id, year, month, "A3"),
            },
            {
                "id": "A4",
                "label": "Deals won",
                "unit": "n",
                "actual": len(won_cur),
                "target": _resolve_target(cfg, rep_id, month_key, "A4"),
                "prior": len(won_prior),
                "lastYear": len(won_ly),
                "ytd": len(won_ytd),
                "ytdTarget": _resolve_ytd_target(cfg, rep_id, year, month, "A4"),
            },
            {
                "id": "A5",
                "label": "Win rate",
                "unit": "pct",
                "actual": win_rate(won_cur, lost_cur),
                "target": _resolve_target(cfg, rep_id, month_key, "A5"),
                "prior": win_rate(won_prior, lost_prior),
                "lastYear": win_rate(won_ly, lost_ly),
                "ytd": win_rate(won_ytd, lost_ytd),
                "ytdTarget": _resolve_ytd_target(cfg, rep_id, year, month, "A5"),
            },
            {
                "id": "A6",
                "label": "Average deal size",
                "unit": "money",
                "by_currency": a6_by_curr,
                "other_currencies": {},
            },
        ]

        # B1 & B2 — Pipeline at month-end cutoffs (reconstructed via stage_history)
        def pipeline_snapshot(cutoff: datetime, f_start: datetime, f_end: datetime):
            open_items = []
            forecast_items = []
            open_deals_at_cutoff = []
            for d in rep_deals:
                state = _deal_state_at(d, cutoff, stage_lookup)
                if state is None or state["is_closed"]:
                    continue
                open_deals_at_cutoff.append((d, state))
                open_items.append((d.get("currency"), d.get("amount")))
                close_dt = _parse_dt(d.get("close_date"))
                if _in_range(close_dt, f_start, f_end) and d.get("amount") is not None:
                    forecast_items.append((d.get("currency"), float(d["amount"]) * state["probability"]))
            return _sum_by_currency(open_items), _sum_by_currency(forecast_items), open_deals_at_cutoff

        # Cap current cutoff to `now_local` if viewing an in-progress month
        effective_cur_cutoff = min(cur_end, now_local)
        b1_cur, b2_cur, open_at_cur = pipeline_snapshot(effective_cur_cutoff, next_start, next_end)
        b1_prior, b2_prior, _ = pipeline_snapshot(prior_end, prior_next_start, prior_next_end)
        b1_ly, b2_ly, _ = pipeline_snapshot(ly_end, ly_next_start, ly_next_end)

        b1_by_curr, b1_other = _split_primary_and_other(
            b1_cur,
            b1_prior,
            b1_ly,
            targets={
                "USD": _resolve_target(cfg, rep_id, month_key, "B1_USD"),
                "CAD": _resolve_target(cfg, rep_id, month_key, "B1_CAD"),
            },
        )
        b2_by_curr, b2_other = _split_primary_and_other(
            b2_cur,
            b2_prior,
            b2_ly,
            targets={
                "USD": _resolve_target(cfg, rep_id, month_key, "B2_USD"),
                "CAD": _resolve_target(cfg, rep_id, month_key, "B2_CAD"),
            },
        )

        # B3 — Quotes sent
        rep_quotes = [q for q in quotes if _quote_belongs_to_rep(q, rep_id, rep_email)]
        q_cur = sum(1 for q in rep_quotes if _in_range(_parse_dt(q.get("create_date")), cur_start, cur_end))
        q_prior = sum(1 for q in rep_quotes if _in_range(_parse_dt(q.get("create_date")), prior_start, prior_end))
        q_ly = sum(1 for q in rep_quotes if _in_range(_parse_dt(q.get("create_date")), ly_start, ly_end))

        # B4 — Demos / trials run
        demos_cur = sum(1 for d in rep_deals if _demo_or_trial_in_range(d, cur_start, cur_end))
        demos_prior = sum(1 for d in rep_deals if _demo_or_trial_in_range(d, prior_start, prior_end))
        demos_ly = sum(1 for d in rep_deals if _demo_or_trial_in_range(d, ly_start, ly_end))

        pipeline_rows = [
            {
                "id": "B1",
                "label": "Open pipeline value",
                "unit": "money",
                "by_currency": b1_by_curr,
                "other_currencies": b1_other,
            },
            {
                "id": "B2",
                "label": "Forecast, next month",
                "unit": "money",
                "by_currency": b2_by_curr,
                "other_currencies": b2_other,
            },
            {
                "id": "B3",
                "label": "Quotes sent",
                "unit": "n",
                "actual": q_cur,
                "target": _resolve_target(cfg, rep_id, month_key, "B3"),
                "prior": q_prior,
                "lastYear": q_ly,
            },
            {
                "id": "B4",
                "label": "Demos / trials run",
                "unit": "n",
                "actual": demos_cur,
                "target": _resolve_target(cfg, rep_id, month_key, "B4"),
                "prior": demos_prior,
                "lastYear": demos_ly,
            },
        ]

        # C1 — PO value by month (12 months this year & last year, separated by currency)
        trend_by_currency: dict[str, dict] = {}
        for curr in _PRIMARY_CURRENCIES:
            ty_series: list[float | None] = []
            for m in range(1, 13):
                if m > month:
                    ty_series.append(None)
                else:
                    ms_start, ms_end = month_windows_ty[m]
                    total = sum(
                        float(d["amount"])
                        for d, dt in po_dated
                        if _in_range(dt, ms_start, ms_end)
                        and (d.get("currency") or "USD").upper() == curr
                        and d.get("amount") is not None
                    )
                    ty_series.append(round(total, 2))
            ly_series: list[float] = []
            for m in range(1, 13):
                ms_start, ms_end = month_windows_ly[m]
                total = sum(
                    float(d["amount"])
                    for d, dt in po_dated
                    if _in_range(dt, ms_start, ms_end)
                    and (d.get("currency") or "USD").upper() == curr
                    and d.get("amount") is not None
                )
                ly_series.append(round(total, 2))
            trend_by_currency[curr] = {
                "thisYear": ty_series,
                "lastYear": ly_series,
                "target": _resolve_target(cfg, rep_id, month_key, f"A2_{curr}"),
            }

        # D1 & D2 — Sales mix by sector & product (A2 split, separated by currency)
        sector_buckets = ("Mining", "Black mass & recycling", "Other")
        product_buckets = ("Instruments", "Consumables", "Service & parts")
        mix_by_currency: dict[str, dict] = {}
        for curr in _PRIMARY_CURRENCIES:
            sec_totals = {name: 0.0 for name in sector_buckets}
            prod_totals = {name: 0.0 for name in product_buckets}
            unspecified_prod = 0.0
            for d in po_cur:
                if (d.get("currency") or "USD").upper() != curr or d.get("amount") is None:
                    continue
                amt = float(d["amount"])
                sec = _classify_sector(d, subsectors_by_deal.get(d.get("deal_id")))
                sec_totals[sec] = round(sec_totals[sec] + amt, 2)
                prod = _classify_product(d)
                if prod in prod_totals:
                    prod_totals[prod] = round(prod_totals[prod] + amt, 2)
                else:
                    unspecified_prod = round(unspecified_prod + amt, 2)
            prod_rows = [{"name": k, "value": prod_totals[k]} for k in product_buckets]
            if unspecified_prod > 0:
                prod_rows.append({"name": "Unspecified", "value": unspecified_prod})
            mix_by_currency[curr] = {
                "sector": [{"name": k, "value": sec_totals[k]} for k in sector_buckets],
                "product": prod_rows,
            }

        # E1–E6 — Activity in HubSpot
        n_weeks = len(blocks)

        def bucket_weekly(items: list[dict], date_key: str) -> list[int]:
            counts = [0] * n_weeks
            for item in items:
                dt = _parse_dt(item.get(date_key))
                if _in_range(dt, cur_start, cur_end):
                    counts[_week_index(dt, n_weeks)] += 1
            return counts

        rep_contacts = [
            c
            for c in contacts
            if str(c.get("owner_id") or "") == rep_id and _in_range(_parse_dt(c.get("create_date")), cur_start, cur_end)
        ]
        e1_weekly = bucket_weekly(rep_contacts, "create_date")

        emails_available = bool((sources.get("emails") or {}).get("ok", True))
        rep_emails = [
            em
            for em in emails
            if str(em.get("owner_id") or "") == rep_id
            and (em.get("direction") in _OUTBOUND_EMAIL_DIRECTIONS or em.get("direction") is None)
            and _in_range(_parse_dt(em.get("timestamp")), cur_start, cur_end)
        ]
        e2_weekly = bucket_weekly(rep_emails, "timestamp") if emails_available else [None] * n_weeks

        rep_calls = [
            cl
            for cl in calls
            if str(cl.get("owner_id") or "") == rep_id
            and _is_completed_call(cl)
            and _in_range(_parse_dt(cl.get("timestamp")), cur_start, cur_end)
        ]
        e3_weekly = bucket_weekly(rep_calls, "timestamp")
        e3_with_lab = sum(1 for cl in rep_calls if _call_with_lab(cl, lab_owner_ids))
        e3_without_lab = len(rep_calls) - e3_with_lab
        e3_call_notes = sum(1 for cl in rep_calls if cl.get("has_notes"))

        rep_meetings = [
            mt
            for mt in meetings
            if str(mt.get("owner_id") or "") == rep_id
            and _is_completed_meeting(mt, now_local)
            and _in_range(_parse_dt(mt.get("timestamp")), cur_start, cur_end)
        ]
        e4_weekly = bucket_weekly(rep_meetings, "timestamp")
        e4_with_lab = sum(1 for mt in rep_meetings if _meeting_with_lab(mt, lab_owner_ids, lab_emails))
        e4_without_lab = len(rep_meetings) - e4_with_lab
        e4_strict_completed = sum(1 for mt in rep_meetings if mt.get("outcome") == "COMPLETED")

        rep_notes = [
            nt
            for nt in notes
            if str(nt.get("owner_id") or "") == rep_id and _in_range(_parse_dt(nt.get("timestamp")), cur_start, cur_end)
        ]
        e5_weekly = bucket_weekly(rep_notes, "timestamp")

        calls_plus_meetings = len(rep_calls) + len(rep_meetings)
        e6_total = round(len(rep_notes) / calls_plus_meetings * 100.0, 1) if calls_plus_meetings > 0 else None
        e6_weekly = [
            round(e5_weekly[i] / (e3_weekly[i] + e4_weekly[i]) * 100.0, 1)
            if (e3_weekly[i] + e4_weekly[i]) > 0
            else None
            for i in range(n_weeks)
        ]

        activity_rows = [
            {
                "id": "E1",
                "label": "Net new contacts",
                "unit": "n",
                "available": bool((sources.get("contacts") or {}).get("ok", True)),
                "total": len(rep_contacts),
                "weeklyAvg": round(len(rep_contacts) / weeks_in_month, 1),
                "target": _resolve_target(cfg, rep_id, month_key, "E1"),
                "weekly": e1_weekly,
            },
            {
                "id": "E2",
                "label": "Outbound emails",
                "unit": "n",
                "available": emails_available,
                "unavailableReason": None if emails_available else (sources.get("emails") or {}).get("reason"),
                "total": len(rep_emails) if emails_available else None,
                "weeklyAvg": round(len(rep_emails) / weeks_in_month, 1) if emails_available else None,
                "target": _resolve_target(cfg, rep_id, month_key, "E2"),
                "weekly": e2_weekly,
            },
            {
                "id": "E3",
                "label": "Calls completed",
                "unit": "n",
                "available": bool((sources.get("calls") or {}).get("ok", True)),
                "total": len(rep_calls),
                "weeklyAvg": round(len(rep_calls) / weeks_in_month, 1),
                "target": _resolve_target(cfg, rep_id, month_key, "E3"),
                "weekly": e3_weekly,
                "withLab": e3_with_lab,
                "withoutLab": e3_without_lab,
                "callNotesCount": e3_call_notes,
            },
            {
                "id": "E4",
                "label": "Meetings completed",
                "unit": "n",
                "available": bool((sources.get("meetings") or {}).get("ok", True)),
                "total": len(rep_meetings),
                "weeklyAvg": round(len(rep_meetings) / weeks_in_month, 1),
                "target": _resolve_target(cfg, rep_id, month_key, "E4"),
                "weekly": e4_weekly,
                "withLab": e4_with_lab,
                "withoutLab": e4_without_lab,
                "strictCompletedCount": e4_strict_completed,
            },
            {
                "id": "E5",
                "label": "Notes logged",
                "unit": "n",
                "available": bool((sources.get("notes") or {}).get("ok", True)),
                "total": len(rep_notes),
                "weeklyAvg": round(len(rep_notes) / weeks_in_month, 1),
                "target": _resolve_target(cfg, rep_id, month_key, "E5"),
                "weekly": e5_weekly,
            },
            {
                "id": "E6",
                "label": "Notes compliance",
                "unit": "pct",
                "available": bool((sources.get("notes") or {}).get("ok", True)),
                "total": e6_total,
                "weeklyAvg": None,
                "target": _resolve_target(cfg, rep_id, month_key, "E6") or 100,
                "weekly": e6_weekly,
            },
        ]

        # F — Deals won (all closed won in month; includes poReceived flag)
        po_cur_ids = {d.get("deal_id") for d in po_cur}
        won_list = [
            {
                "dealId": d.get("deal_id"),
                "customer": d.get("company") or d.get("name") or "Untitled deal",
                "dealName": d.get("name"),
                "sector": _classify_sector(d, subsectors_by_deal.get(d.get("deal_id"))),
                "rawSectors": d.get("sectors") or [],
                "product": ", ".join(d.get("expected_products") or []) or _classify_product(d),
                "productCategory": _classify_product(d),
                "value": d.get("amount"),
                "currency": (d.get("currency") or "USD").upper(),
                "closed": _format_short_date(_won_date(d)),
                "stage": d.get("stage"),
                "poReceived": (d.get("stage") or "").strip().lower() in po_stages or d.get("deal_id") in po_cur_ids,
            }
            for d in sorted(won_cur, key=lambda x: _won_date(x) or cur_start)
        ]

        # G — Deals lost (all closed lost in month)
        lost_list = [
            {
                "dealId": d.get("deal_id"),
                "customer": d.get("company") or d.get("name") or "Untitled deal",
                "dealName": d.get("name"),
                "sector": _classify_sector(d),
                "product": ", ".join(d.get("expected_products") or []) or _classify_product(d),
                "value": d.get("amount"),
                "currency": (d.get("currency") or "USD").upper(),
                "reason": d.get("lost_reason") or "—",
                "competitor": ", ".join(d.get("current_digestion_methods") or []) or "—",
            }
            for d in sorted(lost_cur, key=lambda x: _lost_date(x) or cur_start)
        ]

        # H — Stuck deals (open at month-end and created > 90 days before cutoff)
        stuck_list = []
        for d, state in open_at_cur:
            created_dt = _parse_dt(d.get("create_date"))
            if created_dt is None:
                continue
            days_open = (effective_cur_cutoff - created_dt).days
            if days_open <= 90:
                continue
            stuck_list.append(
                {
                    "dealId": d.get("deal_id"),
                    "customer": d.get("company") or d.get("name") or "Untitled deal",
                    "dealName": d.get("name"),
                    "stage": state["stage"],
                    "value": d.get("amount"),
                    "currency": (d.get("currency") or "USD").upper(),
                    "days": days_open,
                    "lastActivity": _format_short_date(_parse_dt(d.get("last_activity_date"))) or "—",
                }
            )
        stuck_list.sort(key=lambda item: -item["days"])

        rep_reports.append(
            {
                "repId": rep_id,
                "meta": {
                    "rep": rep_name,
                    "email": rep_email,
                    "manager": rep_manager,
                    "month": f"{_MONTH_NAMES[month]} {year}",
                    "monthKey": month_key,
                    "year": year,
                    "monthNumber": month,
                    "daysInMonth": days_in_month,
                    "weeksInMonth": round(weeks_in_month, 2),
                    "weeks": [b["label"] for b in blocks],
                    "generated": f"{_MONTH_ABBR[now_local.month]} {now_local.day}, {now_local.year}",
                },
                "status": _status_steps(year, month, now_local),
                "sales": sales_rows,
                "pipeline": pipeline_rows,
                "trend": {
                    "months": _MONTH_LETTERS,
                    "year": year,
                    "lastYearNumber": year - 1,
                    "by_currency": trend_by_currency,
                },
                "mix": {"by_currency": mix_by_currency},
                "activity": activity_rows,
                "won": won_list,
                "lost": lost_list,
                "stuck": stuck_list,
            }
        )

        # Accumulate Team summary (X1 & X2)
        e3_t = _resolve_target(cfg, rep_id, month_key, "E3")
        e4_t = _resolve_target(cfg, rep_id, month_key, "E4")
        cm_target = (float(e3_t) + float(e4_t)) if (e3_t is not None and e4_t is not None) else None

        a4_t = _resolve_target(cfg, rep_id, month_key, "A4")
        if a4_t is not None:
            team_won_target_sum += float(a4_t)
            team_won_target_any = True
        if cm_target is not None:
            team_calls_meet_target_sum += cm_target
            team_calls_meet_target_any = True

        for curr in _PRIMARY_CURRENCIES:
            team_po_by_curr[curr] = round(team_po_by_curr[curr] + po_val_cur.get(curr, 0.0), 2)
            t_po = a2_by_curr[curr]["target"]
            if t_po is not None:
                team_po_target_by_curr[curr] = round((team_po_target_by_curr[curr] or 0.0) + float(t_po), 2)
                team_po_target_any[curr] = True

            team_pipeline_by_curr[curr] = round(team_pipeline_by_curr[curr] + b1_cur.get(curr, 0.0), 2)
            t_pipe = b1_by_curr[curr]["target"]
            if t_pipe is not None:
                team_pipeline_target_by_curr[curr] = round((team_pipeline_target_by_curr[curr] or 0.0) + float(t_pipe), 2)
                team_pipeline_target_any[curr] = True

        for curr, val in po_val_cur.items():
            if curr not in _PRIMARY_CURRENCIES and val:
                team_po_by_curr[curr] = round(team_po_by_curr.get(curr, 0.0) + val, 2)
        for curr, val in b1_cur.items():
            if curr not in _PRIMARY_CURRENCIES and val:
                team_pipeline_by_curr[curr] = round(team_pipeline_by_curr.get(curr, 0.0) + val, 2)

        team_won_total += len(won_cur)
        team_calls_meet_total += calls_plus_meetings

        team_rows.append(
            {
                "repId": rep_id,
                "rep": rep_name,
                "poValue": {k: v for k, v in po_val_cur.items() if k in _PRIMARY_CURRENCIES or v},
                "poTarget": {curr: a2_by_curr[curr]["target"] for curr in _PRIMARY_CURRENCIES},
                "won": len(won_cur),
                "winRate": win_rate(won_cur, lost_cur),
                "pipeline": {k: v for k, v in b1_cur.items() if k in _PRIMARY_CURRENCIES or v},
                "callsMeet": calls_plus_meetings,
                "callsMeetTarget": cm_target,
                "notesPct": e6_total,
                "stuck": len(stuck_list),
                "rating": None,
                "status": "Rep input",
            }
        )

    team_kpis = [
        {
            "id": "X1_PO",
            "label": "PO value",
            "unit": "money",
            "by_currency": {
                curr: {
                    "actual": team_po_by_curr.get(curr, 0.0),
                    "target": team_po_target_by_curr[curr] if team_po_target_any[curr] else None,
                }
                for curr in _PRIMARY_CURRENCIES
            },
            "other_currencies": {
                k: v for k, v in team_po_by_curr.items() if k not in _PRIMARY_CURRENCIES and v
            },
        },
        {
            "id": "X1_WON",
            "label": "Deals won",
            "unit": "n",
            "actual": team_won_total,
            "target": team_won_target_sum if team_won_target_any else None,
        },
        {
            "id": "X1_CM",
            "label": "Calls + meetings",
            "unit": "n",
            "actual": team_calls_meet_total,
            "target": team_calls_meet_target_sum if team_calls_meet_target_any else None,
        },
        {
            "id": "X1_PIPE",
            "label": "Open pipeline",
            "unit": "money",
            "by_currency": {
                curr: {
                    "actual": team_pipeline_by_curr.get(curr, 0.0),
                    "target": team_pipeline_target_by_curr[curr] if team_pipeline_target_any[curr] else None,
                }
                for curr in _PRIMARY_CURRENCIES
            },
            "other_currencies": {
                k: v for k, v in team_pipeline_by_curr.items() if k not in _PRIMARY_CURRENCIES and v
            },
        },
    ]

    return {
        "meta": {
            "month": f"{_MONTH_NAMES[month]} {year}",
            "monthKey": month_key,
            "year": year,
            "monthNumber": month,
            "daysInMonth": days_in_month,
            "weeksInMonth": round(weeks_in_month, 2),
            "weeks": [b["label"] for b in blocks],
            "manager": default_manager,
            "generated": f"{_MONTH_ABBR[now_local.month]} {now_local.day}, {now_local.year}",
            "generatedAt": now_local.isoformat(),
            "currencies": list(_PRIMARY_CURRENCIES),
            "labTeam": sorted(
                (owners[oid].get("name") or oid) for oid in lab_owner_ids if oid in owners
            ),
            "definitions": {
                "poReceived": "Active Sales Pipeline deals in Ready to ship → Completed (including Trial Buyout)",
                "dealsWon": "Active Sales Pipeline deals in Closed Won (pre-PO) or later stages",
                "meetings": "Past meetings in month excluding Canceled, No Show, and Rescheduled (calendar-synced meetings often leave outcome blank)",
                "notes": "Standalone HubSpot Note engagements owned by the rep",
            },
        },
        "reps": rep_reports,
        "team": {
            "kpis": team_kpis,
            "byRep": team_rows,
        },
        "sources": sources,
    }


async def build_monthly_report(month: str | None = None, now: datetime | None = None) -> dict:
    year, mo = parse_month(month, now=now)
    cur_start, cur_end, _ = month_bounds(year, mo)
    prior_y, prior_m = shift_month(year, mo, -1)
    prior_start, prior_end, _ = month_bounds(prior_y, prior_m)
    ly_start, ly_end, _ = month_bounds(year - 1, mo)

    bundle = await hubspot_client.get_monthly_report_sources(
        month_start_ms=_ms(cur_start),
        month_end_ms=_ms(cur_end),
        quote_windows=[
            (_ms(cur_start), _ms(cur_end)),
            (_ms(prior_start), _ms(prior_end)),
            (_ms(ly_start), _ms(ly_end)),
        ],
    )
    return compute_monthly_report(bundle, year=year, month=mo, now=now)
