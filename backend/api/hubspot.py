import asyncio
import html
import re

import httpx
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential

from core.config import settings

# This portal has 6 deal pipelines; "OLD - ARCHIVE Sales Pipeline" is explicitly
# labeled archived and its sample deals are all from 2022 (dealstage=LOST), so
# it's excluded from the live Sales view rather than cluttering it with history.
_ARCHIVED_PIPELINE_ID = "36187665"

_DEAL_PROPERTIES = [
    "dealname",
    "amount",
    "deal_currency_code",
    "dealstage",
    "pipeline",
    "closedate",
    "createdate",
    "hs_lastmodifieddate",
    "notes_last_updated",
    "hubspot_owner_id",
    "hs_next_step",
    # Custom properties backing the Quarterly review sheet's columns (Country,
    # Application, Transaction, Channel, Unit).
    "deal_country",
    "sector",
    "deal_purchase_type",
    "dealtype",
    "expected_product_s_",
    # Post-sale pipeline properties (onboarding handoff, training/follow-up
    # tracking, trial countdown, shipping address, and overdue tasks rollup).
    "onboarding_owner",
    "notes_last_contacted",
    "hs_latest_meeting_activity",
    "hs_number_of_overdue_tasks",
    "installation_date",
    "followup_date",
    "trial_start_date",
    "trial_end_date",
    "shipping_address",
    # Monthly report fields (lost deal breakdown & competitor/digestion method).
    "closed_lost_reason",
    "current_digestion_method",
    # Pre-pipeline / Qualified Opportunity qualification & inbound source fields.
    "ideal_customer_profile_tier",
    "customer_type",
    "current_average_samples_per_day",
    "est_po_timing",
    "introduction_call_date",
    "samples_received_date",
    "lab_report_ready_date",
    "hs_object_source",
    "hs_object_source_detail_1",
    "hs_analytics_source",
    "num_associated_contacts",
]

# Active post-sale & pre-pipeline stages in Active Sales Pipeline; contact and
# meeting batch reads are scoped to deals in these buckets (~160 records total)
# so /dashboard/summary stays fast while enriching both worksheets.
_POST_SALE_PIPELINE = "Active Sales Pipeline"
_POST_SALE_STAGES = frozenset(
    {
        "ready to ship",
        "shipped",
        "customer received",
        "installation/technical follow up",
        "2 week follow up",
        "monthly followup",
    }
)
_PRE_PIPELINE_STAGES = frozenset(
    {
        "qualified opportunity - uncontacted",
        "outreach underway - attempting initial contact",
        "deferred dialogue",
        "deferred confirmed interest",
    }
)

# Enumeration properties whose stored values differ from the labels the CRM
# shows (verified live: dealtype "Distrib Agent - Sale" is labeled "Agent
# Purchase", sector "Petrochem" is "Petrochemical"), so they're translated
# through the property definitions rather than shown raw.
_DEAL_ENUM_PROPERTIES = [
    "sector",
    "deal_purchase_type",
    "dealtype",
    "expected_product_s_",
    "current_digestion_method",
    "ideal_customer_profile_tier",
    "customer_type",
]

_CONTACT_ENUM_PROPERTIES = [
    "contact_source",
    "lifecyclestage",
    "hs_lead_status",
    "ideal_customer_profile_tier",
    "subsector_where_contact_is_active",
    "digestion_systems",
]

_ENRICHED_CONTACT_PROPERTIES = [
    "firstname",
    "lastname",
    "email",
    "phone",
    "mobilephone",
    "jobtitle",
    "company",
    "country",
    "contact_source",
    "conference_name",
    "subsector_where_contact_is_active",
    "sectors___forminator",
    "digestion_systems",
    "ideal_customer_profile_tier",
    "lifecyclestage",
    "hs_lead_status",
    "createdate",
    "hubspot_owner_id",
    "notes_last_contacted",
    "notes_last_updated",
]

# HubSpot's batch/read and batch-associations endpoints cap at 100 inputs per
# request; 100 deals can easily reference more than 100 unique line items.
_BATCH_SIZE = 100

# batch/read with propertiesWithHistory has its own, stricter cap — confirmed via
# a live 400 ("The maximum number of inputs supported in a batch request for
# property histories is 50") when a full 100-deal page was sent in one call.
_HISTORY_BATCH_SIZE = 50


def _chunks(items: list, size: int) -> list[list]:
    return [items[i : i + size] for i in range(0, len(items), size)]


_CONTACT_PROPERTIES = ["firstname", "lastname", "email", "company", "conference_name", "contact_source", "createdate"]

_TASK_PROPERTIES = [
    "hs_task_subject",
    "hs_task_body",
    "hs_task_status",
    "hs_task_priority",
    "hs_task_type",
    "hs_timestamp",
    "hs_task_completion_date",
    "hubspot_owner_id",
    "hs_created_by_user_id",
    # Where the task came from. Verified live: ~83% of open tasks are created
    # by workflows, which leave hs_created_by_user_id empty — these two are the
    # only record of which workflow made them.
    "hs_object_source",
    "hs_object_source_detail_1",
]

# hs_object_source values that mean no person typed the task in. Recurring
# tasks (TASK, from RecurringTaskEvaluatorWorker) are still a person's plan,
# so only WORKFLOW is treated as an automated reminder downstream.
_TASK_AUTOMATION_KINDS = {
    "AUTOMATION_PLATFORM": "workflow",
    "TASK": "recurring",
    "INTEGRATION": "integration",
}

# HubSpot's own status vocabulary. DEFERRED is deliberately NOT treated as done —
# it's a task someone pushed out, so it still belongs in overdue/upcoming.
_OPEN_TASK_STATUSES = ["NOT_STARTED", "IN_PROGRESS", "WAITING", "DEFERRED"]

_TASK_STATUS_MAP = {
    "NOT_STARTED": "not_started",
    "IN_PROGRESS": "in_progress",
    "WAITING": "waiting",
    "COMPLETED": "completed",
    "DEFERRED": "deferred",
}

_MOCK_TASKS = [
    {
        "task_id": "hubspot:TASK-1",
        "source": "hubspot",
        "name": "Follow up on Acme quote",
        "description": "Customer asked for revised pricing on the CBM package.",
        "status": "not_started",
        "is_done": False,
        "due_date": "2026-07-20T13:00:00Z",
        "completed_date": None,
        "created_by": {"id": "USER-1", "name": "Sample Rep", "email": "rep@coldblock.ca"},
        "assigned_to": [{"id": "OWNER-1", "name": "Sample Rep", "email": "rep@coldblock.ca"}],
        "priority": "HIGH",
        "automation": None,
        "company": {"id": "C1", "name": "Acme Corp"},
        "contact": {"id": "P1", "name": "Giel Eussen"},
        "deal": {"id": "D1", "name": "Acme Corp Q3 Order", "amount": 15000.0, "currency": "USD"},
    },
    {
        # Workflow-created reminder: no creator id at all, only the workflow's
        # name — the shape of most open tasks in this portal.
        "task_id": "hubspot:TASK-4",
        "source": "hubspot",
        "name": "Lets turn this into active dialogue",
        "description": "Lets turn this into active dialogue! Deal Name: Acme Corp Q3 Order",
        "status": "not_started",
        "is_done": False,
        "due_date": "2026-07-18T13:00:00Z",
        "completed_date": None,
        "created_by": None,
        "assigned_to": [{"id": "OWNER-1", "name": "Sample Rep", "email": "rep@coldblock.ca"}],
        "priority": "NONE",
        "automation": {"kind": "workflow", "name": "Qualified Opportunity : Task Reminders"},
        "company": {"id": "C1", "name": "Acme Corp"},
        "contact": None,
        "deal": {"id": "D1", "name": "Acme Corp Q3 Order", "amount": 15000.0, "currency": "USD"},
    },
    {
        # Creator id that resolves to nothing — a real case (deleted/non-owner
        # users), so the UI has to render the gap rather than assume a name.
        "task_id": "hubspot:TASK-2",
        "source": "hubspot",
        "name": "Send North Lab the revised SOW",
        "description": None,
        "status": "completed",
        "is_done": True,
        "due_date": "2026-07-10T13:00:00Z",
        "completed_date": "2026-07-09T18:22:00Z",
        "created_by": {"id": "45578187", "name": None, "email": None},
        "assigned_to": [{"id": "OWNER-2", "name": "Another Rep", "email": "another@coldblock.ca"}],
        "priority": "NONE",
        "automation": None,
        "company": {"id": "C2", "name": "North Lab"},
        "contact": None,
        "deal": None,
    },
    {
        # No due date at all — can't be overdue or due-next-week, so it would
        # vanish from a three-bucket view if that case weren't handled.
        "task_id": "hubspot:TASK-3",
        "source": "hubspot",
        "name": "Tidy up the sample tracker",
        "description": "Ongoing, no hard deadline.",
        "status": "deferred",
        "is_done": False,
        "due_date": None,
        "completed_date": None,
        "created_by": None,
        "assigned_to": [],
        "priority": "LOW",
        "automation": None,
        "company": None,
        "contact": None,
        "deal": None,
    },
]


def _strip_html(value: str | None) -> str | None:
    """hs_task_body is HTML authored in the CRM. Flatten it to plain text here
    so the frontend never has to consider rendering it as markup."""
    if not value:
        return None
    text = re.sub(r"<br\s*/?>|</p>|</div>|</li>", " ", value, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    return text or None

_MOCK_CONFERENCE_CONTACTS = [
    {
        "contact_id": "CONTACT-1",
        "name": "Jane Prospect",
        "company": "Example Labs",
        "conference": "Analytica Germany 2026",
        "source": "CONFERENCE",
        "create_date": "2026-06-15",
    },
]

_MOCK_DEALS = [
    {
        "deal_id": "DEAL-1",
        "name": "Acme Corp Q3 Order",
        "company": "Acme Corp",
        "pipeline": "Active Sales Pipeline",
        "stage": "Confirmed Interest - expect PO wi 60 days",
        "stage_order": 5,
        "is_closed": False,
        "is_won": False,
        "amount": 15000.0,
        "currency": "USD",
        "close_date": "2026-11-20T17:00:00Z",
        "create_date": "2026-07-01",
        "last_activity_date": "2026-11-18T14:30:00Z",
        "owner": {"id": "OWNER-1", "name": "Sample Rep", "email": "rep@coldblock.ca"},
        "items": [
            {"sku": "CB-VALVE-100", "name": "Valve 100", "quantity": 10, "price": 500.0},
        ],
        "stage_history": [
            {"stage": "Qualified Opportunity - uncontacted", "stage_order": 0, "changed_at": "2026-06-20T00:00:00Z"},
            {"stage": "Confirmed Interest - expect PO wi 60 days", "stage_order": 5, "changed_at": "2026-07-01T00:00:00Z"},
        ],
        "next_step": "Samples done, meeting booked next week",
        "country": "Australia",
        "sectors": ["Mining", "Metals"],
        "purchase_type": "Purchase",
        "deal_type": "Direct Purchase",
        "expected_products": ["CBM"],
    },
    {
        "deal_id": "DEAL-2",
        "name": "North Lab Package",
        "company": "North Lab",
        "pipeline": "Active Sales Pipeline",
        "stage": "Closed Won - sale, trial, subscription",
        "stage_order": 7,
        "is_closed": True,
        "is_won": True,
        "amount": 42000.0,
        "currency": "USD",
        "close_date": "2025-11-15",
        "create_date": "2025-10-01",
        "last_activity_date": None,
        "owner": {"id": "OWNER-2", "name": "Another Rep", "email": "another@coldblock.ca"},
        "items": [],
        "stage_history": [
            {"stage": "Qualified Opportunity - uncontacted", "stage_order": 0, "changed_at": "2025-10-01T00:00:00Z"},
            {"stage": "Closed Won - sale, trial, subscription", "stage_order": 7, "changed_at": "2025-11-15T00:00:00Z"},
        ],
        "next_step": None,
        "country": "Canada",
        "sectors": ["Environmental"],
        "purchase_type": "90 Day Trial",
        "deal_type": "Agent Purchase",
        "expected_products": ["2xCBL"],
    },
    {
        "deal_id": "DEAL-3",
        "name": "Andes Mining Lab — CBM System",
        "company": "Andes Mining Labs",
        "pipeline": "Active Sales Pipeline",
        "stage": "Installation/Technical Follow up",
        "stage_order": 13,
        "is_closed": True,
        "is_won": True,
        "amount": 38500.0,
        "currency": "USD",
        "close_date": "2026-10-15T12:00:00Z",
        "create_date": "2026-08-01",
        "last_activity_date": "2026-11-28T15:00:00Z",
        "last_contacted_date": "2026-11-25T15:00:00Z",
        "last_meeting_date": None,
        "owner": {"id": "OWNER-1", "name": "Sample Rep", "email": "rep@coldblock.ca"},
        "onboarding_owner": {"id": "OWNER-2", "name": "Another Rep", "email": "another@coldblock.ca"},
        "items": [
            {"sku": "L3CBM001", "name": "CBM Lid Assembly", "quantity": 1, "price": 38500.0},
        ],
        "stage_history": [
            {"stage": "Ready to ship", "stage_order": 9, "changed_at": "2026-10-15T12:00:00Z"},
            {"stage": "Shipped", "stage_order": 10, "changed_at": "2026-10-22T12:00:00Z"},
            {"stage": "Installation/Technical Follow up", "stage_order": 13, "changed_at": "2026-11-05T12:00:00Z"},
        ],
        "next_step": "Schedule remote operator training session",
        "country": "Peru",
        "sectors": ["Mining", "Metals"],
        "purchase_type": "90 Day Trial",
        "deal_type": "Direct Purchase",
        "expected_products": ["CBM"],
        "installation_date": None,
        "followup_date": None,
        "trial_start_date": "2026-11-01",
        "trial_end_date": "2027-01-30",
        "shipping_address": "Av. El Derby 250, Lima, Peru",
        "overdue_tasks_count": 2,
        "contacts": [
            {
                "id": "CONTACT-10",
                "name": "Camila Rojas",
                "email": "crojas@andesmining.pe",
                "phone": "+51 1 555 0199",
                "job_title": "Lab Manager",
            }
        ],
        "meetings": [],
    },
    {
        "deal_id": "DEAL-4",
        "name": "Pacific Enviro — CBL Package",
        "company": "Pacific Enviro Testing",
        "pipeline": "Active Sales Pipeline",
        "stage": "Ready to ship",
        "stage_order": 9,
        "is_closed": True,
        "is_won": True,
        "amount": 52000.0,
        "currency": "USD",
        "close_date": "2026-12-01T12:00:00Z",
        "create_date": "2026-09-10",
        "last_activity_date": "2026-12-10T16:00:00Z",
        "last_contacted_date": "2026-12-10T16:00:00Z",
        "last_meeting_date": "2026-12-09T14:00:00Z",
        "owner": {"id": "OWNER-1", "name": "Sample Rep", "email": "rep@coldblock.ca"},
        "onboarding_owner": None,
        "items": [],
        "stage_history": [
            {"stage": "Ready to ship", "stage_order": 9, "changed_at": "2026-12-01T12:00:00Z"},
        ],
        "next_step": "Confirm crate pickup and book kickoff call",
        "country": "Canada",
        "sectors": ["Environmental"],
        "purchase_type": "Purchase",
        "deal_type": "Direct Purchase",
        "expected_products": ["CBL"],
        "installation_date": "2026-12-22",
        "followup_date": None,
        "trial_start_date": None,
        "trial_end_date": None,
        "shipping_address": "410 West Georgia St, Vancouver, BC",
        "overdue_tasks_count": 0,
        "contacts": [
            {
                "id": "CONTACT-11",
                "name": "David Chen",
                "email": "dchen@pacificenviro.ca",
                "phone": "+1 604-555-0142",
                "job_title": "Director of Operations",
            }
        ],
        "meetings": [
            {
                "id": "MTG-1",
                "title": "Pre-shipment Installation Prep",
                "start_time": "2026-12-18T17:00:00Z",
                "outcome": None,
            }
        ],
    },
    {
        "deal_id": "DEAL-5",
        "name": "Nordic Battery Metals — Website Inquiry",
        "company": "Nordic Battery Metals",
        "pipeline": "Active Sales Pipeline",
        "stage": "Qualified Opportunity - uncontacted",
        "stage_order": 0,
        "stage_probability": 0.1,
        "is_closed": False,
        "is_won": False,
        "amount": None,
        "currency": "USD",
        "close_date": None,
        "create_date": "2026-12-01T14:00:00Z",
        "last_activity_date": "2026-12-01T14:00:00Z",
        "last_contacted_date": None,
        "last_meeting_date": None,
        "owner": None,
        "onboarding_owner": None,
        "items": [],
        "stage_history": [
            {"stage": "Qualified Opportunity - uncontacted", "stage_order": 0, "changed_at": "2026-12-01T14:00:00Z"},
        ],
        "next_step": None,
        "country": None,
        "sectors": [],
        "purchase_type": None,
        "deal_type": None,
        "expected_products": [],
        "icp_tier": None,
        "customer_type": None,
        "samples_per_day": None,
        "object_source": "AUTOMATION_PLATFORM",
        "source_detail": "Create Deal from Website Form Submission",
        "analytics_source": "ORGANIC_SEARCH",
        "associated_contacts_count": 1,
        "overdue_tasks_count": 1,
        "contacts": [
            {
                "id": "CONTACT-20",
                "name": "Astrid Lindholm",
                "email": "alindholm@nordicbm.se",
                "phone": "+46 8 555 0144",
                "job_title": "Head of Analytical Lab",
            }
        ],
        "contact_enrichment": {
            "country": "Sweden",
            "source": "Web Page Contact Us",
            "conference": None,
            "icp_tier": "Tier 1",
            "lifecycle_stage": "Engaged Target - inbound?, responsive?, receiving marketing?",
            "lead_status": "New Lead",
            "subsectors": ["Recycling / Black Mass"],
            "digestion_systems": ["Microwave"],
        },
        "meetings": [],
    },
    {
        "deal_id": "DEAL-6",
        "name": "Atacama Assay Lab — CBM Interest",
        "company": "Atacama Assay Lab",
        "pipeline": "Active Sales Pipeline",
        "stage": "Outreach Underway - attempting initial contact",
        "stage_order": 1,
        "stage_probability": 0.1,
        "is_closed": False,
        "is_won": False,
        "amount": 42000.0,
        "currency": "USD",
        "close_date": "2027-02-15",
        "create_date": "2026-11-10T14:00:00Z",
        "last_activity_date": "2026-11-22T14:00:00Z",
        "last_contacted_date": "2026-11-22T14:00:00Z",
        "last_meeting_date": None,
        "owner": {"id": "OWNER-1", "name": "Sample Rep", "email": "rep@coldblock.ca"},
        "onboarding_owner": None,
        "items": [],
        "stage_history": [
            {"stage": "Qualified Opportunity - uncontacted", "stage_order": 0, "changed_at": "2026-11-10T14:00:00Z"},
            {"stage": "Outreach Underway - attempting initial contact", "stage_order": 1, "changed_at": "2026-11-14T14:00:00Z"},
        ],
        "next_step": "Follow up after PDAC intro email",
        "country": "Chile",
        "sectors": ["Mining"],
        "purchase_type": "Purchase",
        "deal_type": "Direct Purchase",
        "expected_products": ["CBM"],
        "icp_tier": "Tier 1",
        "customer_type": "Mid Commercial",
        "samples_per_day": 120.0,
        "current_digestion_methods": ["hot block"],
        "object_source": "CRM_UI",
        "source_detail": None,
        "analytics_source": "OFFLINE",
        "associated_contacts_count": 1,
        "overdue_tasks_count": 0,
        "contacts": [
            {
                "id": "CONTACT-21",
                "name": "Mateo Silva",
                "email": "msilva@atacamaassay.cl",
                "phone": None,
                "job_title": "Chief Chemist",
            }
        ],
        "contact_enrichment": {
            "country": "Chile",
            "source": "Conference",
            "conference": "PDAC 2026",
            "icp_tier": "Tier 1",
            "lifecycle_stage": "Engaged Target - inbound?, responsive?, receiving marketing?",
            "lead_status": "Attempted to Contact",
            "subsectors": ["Precious Metal Mining"],
            "digestion_systems": ["Hotblock/Hotplate"],
        },
        "meetings": [],
    },
    {
        "deal_id": "DEAL-7",
        "name": "Kalgoorlie Minerals — 2xCBL",
        "company": "Kalgoorlie Minerals",
        "pipeline": "Active Sales Pipeline",
        "stage": "Deferred Dialogue",
        "stage_order": 2,
        "stage_probability": 0.2,
        "is_closed": False,
        "is_won": False,
        "amount": 95000.0,
        "currency": "AUD",
        "close_date": "2027-04-01",
        "create_date": "2026-08-15T14:00:00Z",
        "last_activity_date": "2026-10-01T14:00:00Z",
        "last_contacted_date": "2026-10-01T14:00:00Z",
        "last_meeting_date": None,
        "owner": {"id": "OWNER-2", "name": "Another Rep", "email": "another@coldblock.ca"},
        "onboarding_owner": None,
        "items": [],
        "stage_history": [
            {"stage": "Deferred Dialogue", "stage_order": 2, "changed_at": "2026-09-15T14:00:00Z"},
        ],
        "next_step": "Revisit in Q1 when new budget opens",
        "country": "Australia",
        "sectors": ["Mining", "Metals"],
        "purchase_type": "Purchase",
        "deal_type": "Direct Purchase",
        "expected_products": ["2xCBL"],
        "icp_tier": "Tier 2",
        "customer_type": "Large Industrial",
        "samples_per_day": 250.0,
        "current_digestion_methods": ["fire assay"],
        "object_source": "CRM_UI",
        "source_detail": None,
        "analytics_source": "OFFLINE",
        "associated_contacts_count": 0,
        "overdue_tasks_count": 1,
        "contacts": [],
        "contact_enrichment": None,
        "meetings": [],
    },
]

_MOCK_QUALIFIED_LEADS = [
    {
        "contact_id": "QL-1",
        "name": "Elena Vance",
        "email": "evance@borealbattery.ca",
        "phone": "+1 416-555-0192",
        "company": "Boreal Battery Recycling",
        "job_title": "Lab Director",
        "country": "Canada",
        "owner": {"id": "OWNER-1", "name": "Sample Rep", "email": "rep@coldblock.ca"},
        "source": "Conference",
        "conference": "Battery Recycling Detroit 2026",
        "lifecycle_stage": "Engaged Target - inbound?, responsive?, receiving marketing?",
        "lead_status": "Meeting Booked/Connected",
        "icp_tier": "Tier 1",
        "subsectors": ["Recycling / Black Mass"],
        "digestion_systems": ["Microwave"],
        "create_date": "2026-11-15T15:00:00Z",
        "last_contacted_date": "2026-11-28T15:00:00Z",
        "last_activity_date": "2026-11-28T15:00:00Z",
        "is_engaged_target": True,
        "is_conference_lead": True,
    },
    {
        "contact_id": "QL-2",
        "name": "Carlos Mendez",
        "email": "cmendez@sierrageochem.pe",
        "phone": None,
        "company": "Sierra Geochem",
        "job_title": "Chief Chemist",
        "country": "Peru",
        "owner": None,
        "source": "Conference",
        "conference": "PDAC 2026",
        "lifecycle_stage": "Contacted Target - recipient of emails/calls",
        "lead_status": "New Lead",
        "icp_tier": "Tier 2",
        "subsectors": ["Precious Metal Mining"],
        "digestion_systems": ["Hotblock/Hotplate"],
        "create_date": "2026-03-08T15:00:00Z",
        "last_contacted_date": None,
        "last_activity_date": "2026-03-08T15:00:00Z",
        "is_engaged_target": False,
        "is_conference_lead": True,
    },
]


def _should_retry_hubspot(exc: BaseException) -> bool:
    """Retry transient transport, rate-limit (429), and 5xx errors only.
    Permanent client errors (400/401/403/404, e.g. missing Private App scope)
    must fail fast instead of burning seconds on retries."""
    if isinstance(exc, httpx.TransportError):
        return True
    if isinstance(exc, httpx.HTTPStatusError):
        return exc.response.status_code == 429 or exc.response.status_code >= 500
    return False


def _format_hubspot_error(exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        status_code = exc.response.status_code
        try:
            payload = exc.response.json()
        except Exception:
            payload = None
        if isinstance(payload, dict):
            scopes: list[str] = []
            for err in payload.get("errors") or []:
                scopes.extend((err.get("context") or {}).get("requiredGranularScopes") or [])
            if scopes:
                return f"Missing HubSpot scope ({', '.join(scopes)})"
            if payload.get("message"):
                return f"HTTP {status_code}: {payload['message']}"
        return f"HTTP {status_code}"
    return str(exc) or type(exc).__name__


class HubspotClient:
    def __init__(self) -> None:
        self._base_url = settings.hubspot_base_url
        self._headers = {"Authorization": f"Bearer {settings.hubspot_api_token}"}

    @retry(
        retry=retry_if_exception(_should_retry_hubspot),
        wait=wait_exponential(multiplier=1, min=1, max=10),
        stop=stop_after_attempt(3),
    )
    async def _get(self, client: httpx.AsyncClient, path: str, params: dict | None = None) -> dict:
        response = await client.get(f"{self._base_url}{path}", headers=self._headers, params=params)
        response.raise_for_status()
        return response.json()

    @retry(
        retry=retry_if_exception(_should_retry_hubspot),
        wait=wait_exponential(multiplier=1, min=1, max=10),
        stop=stop_after_attempt(3),
    )
    async def _post(self, client: httpx.AsyncClient, path: str, json_body: dict) -> dict:
        response = await client.post(f"{self._base_url}{path}", headers=self._headers, json=json_body)
        response.raise_for_status()
        return response.json()

    async def get_deal_pipelines(self, client: httpx.AsyncClient) -> dict[str, dict]:
        """{pipeline_id: {"label": ..., "stages": {stage_id: {"label", "is_closed", "is_won", "probability", "order"}}}}"""
        data = await self._get(client, "/crm/v3/pipelines/deals")
        pipelines: dict[str, dict] = {}
        for pipeline in data.get("results", []):
            pipelines[pipeline["id"]] = {
                "label": pipeline["label"],
                "stages": {
                    stage["id"]: {
                        "label": stage["label"],
                        "is_closed": stage["metadata"].get("isClosed") == "true",
                        # "isClosed" alone doesn't distinguish won from lost — a
                        # closed deal at probability 0.0 is lost, not revenue.
                        # Confirmed consistent across all 5 non-archived pipelines.
                        "is_won": float(stage["metadata"].get("probability") or 0) >= 1.0,
                        "probability": float(stage["metadata"].get("probability") or 0.0),
                        "order": stage["displayOrder"],
                    }
                    for stage in pipeline["stages"]
                },
            }
        return pipelines

    async def get_deal_property_labels(self, client: httpx.AsyncClient) -> dict[str, dict[str, str]]:
        """{property_name: {stored_value: label}} for the enumeration deal properties."""
        data = await self._post(
            client,
            "/crm/v3/properties/deals/batch/read",
            {"inputs": [{"name": name} for name in _DEAL_ENUM_PROPERTIES]},
        )
        return {
            prop["name"]: {option["value"]: option["label"] for option in prop.get("options", [])}
            for prop in data.get("results", [])
        }

    async def get_owner_indexes(self, client: httpx.AsyncClient) -> dict[str, dict[str, dict]]:
        """Owners indexed two ways: {"by_id": ..., "by_user_id": ...}.

        Both are needed because HubSpot uses two different id spaces for people.
        A record's *owner* (hubspot_owner_id, e.g. on a deal or task assignee)
        keys off owner.id, but a task's *creator* (hs_created_by_user_id) keys
        off owner.userId — verified live, where creator ids matched nothing in
        the by_id index. Not every owner has a userId, so by_user_id is smaller.

        Two calls are required either way — the owners endpoint defaults to
        active-only and there's no single query that returns both active and
        deactivated owners. Skipping the archived call would leave every record
        still attributed to a departed rep resolving to a bare, unlabeled id.
        """
        by_id: dict[str, dict] = {}
        by_user_id: dict[str, dict] = {}
        for params in ({"limit": 100}, {"limit": 100, "archived": "true"}):
            data = await self._get(client, "/crm/v3/owners/", params=params)
            for owner in data.get("results", []):
                name = " ".join(filter(None, [owner.get("firstName"), owner.get("lastName")])).strip() or None
                entry = {"name": name, "email": owner.get("email")}
                by_id[str(owner["id"])] = entry
                if owner.get("userId") is not None:
                    by_user_id[str(owner["userId"])] = entry
        return {"by_id": by_id, "by_user_id": by_user_id}

    async def get_owners(self, client: httpx.AsyncClient) -> dict[str, dict]:
        """{owner_id: {"name": ..., "email": ...}} — the by_id half of get_owner_indexes."""
        return (await self.get_owner_indexes(client))["by_id"]

    async def _batch_read(
        self, client: httpx.AsyncClient, object_type: str, ids: set[str], properties: list[str]
    ) -> dict[str, dict]:
        results: dict[str, dict] = {}
        for chunk in _chunks(list(ids), _BATCH_SIZE):
            data = await self._post(
                client,
                f"/crm/v3/objects/{object_type}/batch/read",
                {"inputs": [{"id": object_id} for object_id in chunk], "properties": properties},
            )
            results.update({result["id"]: result["properties"] for result in data.get("results", [])})
        return results

    async def _batch_associations(
        self, client: httpx.AsyncClient, from_type: str, to_type: str, from_ids: list[str]
    ) -> dict[str, list[str]]:
        """{from_id: [associated object ids]}. Search endpoints don't support an
        `associations` field (that's list-endpoint-only), so this is a separate
        v4 batch-associations call per object type."""
        results: dict[str, list[str]] = {}
        for chunk in _chunks(from_ids, _BATCH_SIZE):
            data = await self._post(
                client,
                f"/crm/v4/associations/{from_type}/{to_type}/batch/read",
                {"inputs": [{"id": object_id} for object_id in chunk]},
            )
            results.update(
                {
                    result["from"]["id"]: [str(item["toObjectId"]) for item in result.get("to", [])]
                    for result in data.get("results", [])
                }
            )
        return results

    async def _safe_batch_associations(
        self, client: httpx.AsyncClient, from_type: str, to_type: str, from_ids: list[str]
    ) -> dict[str, list[str]]:
        """Optional association read (e.g. meetings): degrade to empty if a token
        lacks the object scope instead of failing the whole dashboard snapshot."""
        try:
            return await self._batch_associations(client, from_type, to_type, from_ids)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in (401, 403):
                return {}
            raise

    async def _safe_batch_read(
        self, client: httpx.AsyncClient, object_type: str, ids: set[str], properties: list[str]
    ) -> dict[str, dict]:
        try:
            return await self._batch_read(client, object_type, ids, properties)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in (401, 403):
                return {}
            raise

    async def _batch_stage_history(self, client: httpx.AsyncClient, deal_ids: list[str]) -> dict[str, list[dict]]:
        """{deal_id: [{"stage_id": ..., "changed_at": ...}, ...]} in chronological
        order. HubSpot's search/list endpoints don't support propertiesWithHistory
        (list-endpoint limitation, same class of issue as `associations`), but
        the batch/read endpoint does — verified live before building this."""
        results: dict[str, list[dict]] = {}
        for chunk in _chunks(deal_ids, _HISTORY_BATCH_SIZE):
            data = await self._post(
                client,
                "/crm/v3/objects/deals/batch/read",
                {"inputs": [{"id": deal_id} for deal_id in chunk], "propertiesWithHistory": ["dealstage"]},
            )
            for result in data.get("results", []):
                history = result.get("propertiesWithHistory", {}).get("dealstage", [])
                # HubSpot returns newest-first; reverse for chronological order.
                results[result["id"]] = [
                    {"stage_id": entry["value"], "changed_at": entry["timestamp"]} for entry in reversed(history)
                ]
        return results

    async def _search_all_deals(self, client: httpx.AsyncClient) -> list[dict]:
        """deals/search caps at 100 results per page. This portal has hundreds of
        non-archived deals, so a single page silently dropped every deal older
        than the 100 most-recently-modified — paginate via the `after` cursor
        to fetch all of them instead."""
        results: list[dict] = []
        after: str | None = None
        while True:
            search_body = {
                "filterGroups": [
                    {"filters": [{"propertyName": "pipeline", "operator": "NEQ", "value": _ARCHIVED_PIPELINE_ID}]}
                ],
                "sorts": [{"propertyName": "hs_lastmodifieddate", "direction": "DESCENDING"}],
                "properties": _DEAL_PROPERTIES,
                "limit": 100,
            }
            if after:
                search_body["after"] = after
            data = await self._post(client, "/crm/v3/objects/deals/search", search_body)
            results.extend(data.get("results", []))
            after = data.get("paging", {}).get("next", {}).get("after")
            if not after:
                return results

    async def get_contact_property_labels(self, client: httpx.AsyncClient) -> dict[str, dict[str, str]]:
        """{property_name: {stored_value: label}} for contact enum properties."""
        try:
            data = await self._post(
                client,
                "/crm/v3/properties/contacts/batch/read",
                {"inputs": [{"name": name} for name in _CONTACT_ENUM_PROPERTIES]},
            )
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in (401, 403):
                return {}
            raise
        return {
            prop["name"]: {option["value"]: option["label"] for option in prop.get("options", [])}
            for prop in data.get("results", [])
        }

    async def get_deals(self) -> list[dict]:
        if settings.use_mock_data:
            return _MOCK_DEALS
        if not settings.hubspot_api_token:
            return []

        async with httpx.AsyncClient(timeout=30) as client:
            # None depend on deal_ids, unlike the batch group below — fetch concurrently.
            pipelines, owners_by_id, property_labels, contact_labels = await asyncio.gather(
                self.get_deal_pipelines(client),
                self.get_owners(client),
                self.get_deal_property_labels(client),
                self.get_contact_property_labels(client),
            )

            deals_raw = await self._search_all_deals(client)
            deal_ids = [deal["id"] for deal in deals_raw]
            enriched_deal_ids = [
                deal["id"]
                for deal in deals_raw
                if _is_active_post_sale_deal(deal, pipelines) or _is_pre_pipeline_deal(deal, pipelines)
            ]

            # Contacts and meetings are scoped strictly to post-sale (~55) and
            # pre-pipeline (~105) deals so they finish inside stage_history's latency.
            company_assoc, line_item_assoc, stage_history, contact_assoc, meeting_assoc = await asyncio.gather(
                self._batch_associations(client, "deals", "companies", deal_ids),
                self._batch_associations(client, "deals", "line_items", deal_ids),
                self._batch_stage_history(client, deal_ids),
                self._batch_associations(client, "deals", "contacts", enriched_deal_ids),
                self._safe_batch_associations(client, "deals", "meetings", enriched_deal_ids),
            )

            company_ids = {cid for ids in company_assoc.values() for cid in ids}
            line_item_ids = {lid for ids in line_item_assoc.values() for lid in ids}
            contact_ids = {cid for ids in contact_assoc.values() for cid in ids}
            meeting_ids = {mid for ids in meeting_assoc.values() for mid in ids}

            companies_by_id, line_items_by_id, contacts_by_id, meetings_by_id = await asyncio.gather(
                self._batch_read(client, "companies", company_ids, ["name"]),
                self._batch_read(client, "line_items", line_item_ids, ["name", "quantity", "price", "hs_sku"]),
                self._batch_read(
                    client,
                    "contacts",
                    contact_ids,
                    _ENRICHED_CONTACT_PROPERTIES,
                ),
                self._safe_batch_read(
                    client,
                    "meetings",
                    meeting_ids,
                    ["hs_meeting_title", "hs_meeting_start_time", "hs_meeting_outcome", "hs_timestamp"],
                ),
            )

            return [
                _normalize_deal(
                    deal,
                    pipelines,
                    company_assoc.get(deal["id"], []),
                    line_item_assoc.get(deal["id"], []),
                    companies_by_id,
                    line_items_by_id,
                    stage_history.get(deal["id"], []),
                    owners_by_id,
                    property_labels,
                    contact_assoc.get(deal["id"], []),
                    meeting_assoc.get(deal["id"], []),
                    contacts_by_id,
                    meetings_by_id,
                    contact_labels,
                )
                for deal in deals_raw
            ]

    async def _search_all_tasks(self, client: httpx.AsyncClient, filter_groups: list[dict]) -> list[dict]:
        """Cursor-paginated task search. Same shape as _search_all_deals, but the
        caller supplies the filters so the date/status window is applied
        server-side — this portal has ~1800 tasks and the actionable window is
        ~360, so filtering here rather than in Python is most of the speed."""
        results: list[dict] = []
        after: str | None = None
        while True:
            body = {
                "filterGroups": filter_groups,
                "sorts": [{"propertyName": "hs_timestamp", "direction": "ASCENDING"}],
                "properties": _TASK_PROPERTIES,
                "limit": 100,
            }
            if after:
                body["after"] = after
            data = await self._post(client, "/crm/v3/objects/tasks/search", body)
            results.extend(data.get("results", []))
            after = data.get("paging", {}).get("next", {}).get("after")
            if not after:
                return results

    async def get_tasks(self, *, overdue_since_ms: int | None, due_until_ms: int, completed_since_ms: int) -> list[dict]:
        """Tasks in the reporting window, normalized. Three separate searches
        rather than one — HubSpot filterGroups are OR'd together but each group's
        filters are AND'd, and "open and overdue" vs "completed recently" need
        different property filters entirely.

        overdue_since_ms=None means "no lower bound" (the show-everything view).
        """
        if settings.use_mock_data:
            return _MOCK_TASKS
        if not settings.hubspot_api_token:
            return []

        overdue_due_filter = (
            {"propertyName": "hs_timestamp", "operator": "LT", "value": str(due_until_ms)}
            if overdue_since_ms is None
            else {
                "propertyName": "hs_timestamp",
                "operator": "BETWEEN",
                "value": str(overdue_since_ms),
                "highValue": str(due_until_ms),
            }
        )
        filter_groups = [
            # Open tasks inside the due-date window (covers overdue + upcoming).
            {"filters": [{"propertyName": "hs_task_status", "operator": "IN", "values": _OPEN_TASK_STATUSES}, overdue_due_filter]},
            # Open tasks with no due date at all — they'd be invisible otherwise.
            {
                "filters": [
                    {"propertyName": "hs_task_status", "operator": "IN", "values": _OPEN_TASK_STATUSES},
                    {"propertyName": "hs_timestamp", "operator": "NOT_HAS_PROPERTY"},
                ]
            },
            # Recently completed.
            {
                "filters": [
                    {"propertyName": "hs_task_status", "operator": "EQ", "value": "COMPLETED"},
                    {"propertyName": "hs_task_completion_date", "operator": "GTE", "value": str(completed_since_ms)},
                ]
            },
        ]

        async with httpx.AsyncClient(timeout=45) as client:
            indexes, tasks_raw = await asyncio.gather(
                self.get_owner_indexes(client),
                self._search_all_tasks(client, filter_groups),
            )
            related_by_id = await self._task_associations(client, [task["id"] for task in tasks_raw])
            return [
                _normalize_task(
                    task,
                    indexes["by_id"],
                    indexes["by_user_id"],
                    related_by_id.get(task["id"]),
                )
                for task in tasks_raw
            ]

    async def _task_associations(self, client: httpx.AsyncClient, task_ids: list[str]) -> dict[str, dict]:
        """Company / contact / deal names keyed by HubSpot task id.

        Tasks/search can't return associations, so this is three v4 batch reads
        plus three object batch-reads — same pattern as deals. First named
        association of each type is enough for the meeting row.
        """
        if not task_ids:
            return {}

        contact_assoc, company_assoc, deal_assoc = await asyncio.gather(
            self._batch_associations(client, "tasks", "contacts", task_ids),
            self._batch_associations(client, "tasks", "companies", task_ids),
            self._batch_associations(client, "tasks", "deals", task_ids),
        )

        contact_ids = {cid for ids in contact_assoc.values() for cid in ids}
        company_ids = {cid for ids in company_assoc.values() for cid in ids}
        deal_ids = {did for ids in deal_assoc.values() for did in ids}

        contacts, companies, deals = await asyncio.gather(
            self._batch_read(client, "contacts", contact_ids, ["firstname", "lastname", "email", "company"]),
            self._batch_read(client, "companies", company_ids, ["name"]),
            self._batch_read(client, "deals", deal_ids, ["dealname", "amount", "deal_currency_code"]),
        )

        return {
            task_id: _task_related(
                task_id,
                contact_assoc,
                company_assoc,
                deal_assoc,
                contacts,
                companies,
                deals,
            )
            for task_id in task_ids
        }

    async def count_open_tasks_before(self, cutoff_ms: int) -> int:
        """How many open tasks are due *before* the window starts — the ones the
        default view leaves out. Surfaced as a count so the omission is visible
        rather than silent."""
        if settings.use_mock_data or not settings.hubspot_api_token:
            return 0
        body = {
            "filterGroups": [
                {
                    "filters": [
                        {"propertyName": "hs_task_status", "operator": "IN", "values": _OPEN_TASK_STATUSES},
                        {"propertyName": "hs_timestamp", "operator": "LT", "value": str(cutoff_ms)},
                    ]
                }
            ],
            "limit": 1,
            "properties": ["hs_task_subject"],
        }
        async with httpx.AsyncClient(timeout=30) as client:
            data = await self._post(client, "/crm/v3/objects/tasks/search", body)
            return int(data.get("total") or 0)

    async def get_owner_directory(self, client: httpx.AsyncClient) -> dict[str, dict]:
        """Full owner metadata including HubSpot teams (Sales Team, Lab Team, etc.)
        for both active and archived owners."""
        directory: dict[str, dict] = {}
        for archived in (False, True):
            params: dict = {"limit": 100}
            if archived:
                params["archived"] = "true"
            data = await self._get(client, "/crm/v3/owners/", params=params)
            for owner in data.get("results", []):
                owner_id = str(owner["id"])
                name = " ".join(filter(None, [owner.get("firstName"), owner.get("lastName")])).strip() or None
                directory[owner_id] = {
                    "id": owner_id,
                    "user_id": str(owner["userId"]) if owner.get("userId") is not None else None,
                    "name": name,
                    "email": owner.get("email"),
                    "archived": archived,
                    "teams": [
                        {
                            "id": str(team.get("id") or ""),
                            "name": team.get("name"),
                            "primary": bool(team.get("primary")),
                        }
                        for team in (owner.get("teams") or [])
                    ],
                }
        return directory

    async def _search_all_objects(
        self,
        client: httpx.AsyncClient,
        object_type: str,
        filter_groups: list[dict],
        properties: list[str],
        sorts: list[dict] | None = None,
        semaphore: asyncio.Semaphore | None = None,
    ) -> list[dict]:
        """Cursor-paginated CRM search with optional concurrency cap to stay
        within HubSpot's 4–5 req/s search burst limit."""
        results: list[dict] = []
        after: str | None = None
        while True:
            body: dict = {
                "filterGroups": filter_groups,
                "properties": properties,
                "limit": 100,
            }
            if sorts:
                body["sorts"] = sorts
            if after:
                body["after"] = after
            if semaphore is not None:
                async with semaphore:
                    data = await self._post(client, f"/crm/v3/objects/{object_type}/search", body)
            else:
                data = await self._post(client, f"/crm/v3/objects/{object_type}/search", body)
            results.extend(data.get("results", []))
            after = data.get("paging", {}).get("next", {}).get("after")
            if not after:
                return results

    async def get_monthly_report_sources(
        self,
        *,
        month_start_ms: int,
        month_end_ms: int,
        quote_windows: list[tuple[int, int]],
    ) -> dict:
        """Fetch every HubSpot object needed by the Monthly Sales Report.

        Runs engagement/quote searches concurrently under a tight semaphore and
        isolates per-object failures (such as a missing `sales-email-read` scope
        returning 403) so the report still renders with a clear source notice.
        """
        if settings.use_mock_data:
            return _mock_monthly_report_sources(month_start_ms, month_end_ms)
        if not settings.hubspot_api_token:
            empty_sources = {
                key: {"ok": False, "reason": "HUBSPOT_API_TOKEN is not configured"}
                for key in ("deals", "contacts", "emails", "calls", "meetings", "notes", "quotes")
            }
            return {
                "deals": [],
                "pipelines": {},
                "owners": {},
                "contacts": [],
                "emails": [],
                "calls": [],
                "meetings": [],
                "notes": [],
                "quotes": [],
                "deal_contact_subsectors": {},
                "sources": empty_sources,
            }

        month_filter = lambda prop: [
            {
                "filters": [
                    {
                        "propertyName": prop,
                        "operator": "BETWEEN",
                        "value": str(month_start_ms),
                        "highValue": str(month_end_ms),
                    }
                ]
            }
        ]
        quote_filter_groups = [
            {
                "filters": [
                    {
                        "propertyName": "hs_createdate",
                        "operator": "BETWEEN",
                        "value": str(start_ms),
                        "highValue": str(end_ms),
                    }
                ]
            }
            for start_ms, end_ms in quote_windows
        ]

        semaphore = asyncio.Semaphore(3)
        async with httpx.AsyncClient(timeout=45) as client:
            (
                pipelines,
                owner_directory,
                property_labels,
                deals_raw,
                contacts_res,
                emails_res,
                calls_res,
                meetings_res,
                notes_res,
                quotes_res,
            ) = await asyncio.gather(
                self.get_deal_pipelines(client),
                self.get_owner_directory(client),
                self.get_deal_property_labels(client),
                self._search_all_deals(client),
                self._search_all_objects(
                    client,
                    "contacts",
                    month_filter("createdate"),
                    ["createdate", "hubspot_owner_id", "hs_merged_object_ids"],
                    semaphore=semaphore,
                ),
                self._search_all_objects(
                    client,
                    "emails",
                    month_filter("hs_timestamp"),
                    ["hs_timestamp", "hubspot_owner_id", "hs_email_direction", "hs_email_status"],
                    semaphore=semaphore,
                ),
                self._search_all_objects(
                    client,
                    "calls",
                    month_filter("hs_timestamp"),
                    [
                        "hs_timestamp",
                        "hubspot_owner_id",
                        "hs_call_status",
                        "hs_call_disposition",
                        "hs_activity_type",
                        "hs_call_title",
                        "hs_call_body",
                        "hs_has_call_notes",
                        "hs_at_mentioned_owner_ids",
                        "hs_all_owner_ids",
                    ],
                    semaphore=semaphore,
                ),
                self._search_all_objects(
                    client,
                    "meetings",
                    month_filter("hs_timestamp"),
                    [
                        "hs_timestamp",
                        "hs_meeting_start_time",
                        "hubspot_owner_id",
                        "hs_meeting_outcome",
                        "hs_activity_type",
                        "hs_attendee_owner_ids",
                        "hs_all_attendee_emails",
                        "hs_meeting_title",
                        "hs_meeting_body",
                        "hs_internal_meeting_notes",
                        "hs_meeting_source",
                    ],
                    semaphore=semaphore,
                ),
                self._search_all_objects(
                    client,
                    "notes",
                    month_filter("hs_timestamp"),
                    ["hs_timestamp", "hs_createdate", "hubspot_owner_id", "hs_note_body"],
                    semaphore=semaphore,
                ),
                self._search_all_objects(
                    client,
                    "quotes",
                    quote_filter_groups,
                    [
                        "hs_createdate",
                        "hs_lastmodifieddate",
                        "hubspot_owner_id",
                        "hs_status",
                        "hs_quote_status",
                        "hs_currency",
                        "hs_quote_amount",
                        "hs_sender_email",
                        "hs_title",
                    ],
                    semaphore=semaphore,
                ),
                return_exceptions=True,
            )

            sources: dict[str, dict] = {}
            if isinstance(pipelines, Exception):
                raise pipelines
            if isinstance(owner_directory, Exception):
                raise owner_directory
            if isinstance(property_labels, Exception):
                property_labels = {}

            owners_by_id = {
                oid: {"name": info["name"], "email": info["email"]}
                for oid, info in owner_directory.items()
            }

            deals: list[dict] = []
            deal_contact_subsectors: dict[str, list[str]] = {}
            if isinstance(deals_raw, Exception):
                sources["deals"] = {"ok": False, "reason": _format_hubspot_error(deals_raw)}
            else:
                sources["deals"] = {"ok": True}
                deal_ids = [deal["id"] for deal in deals_raw]
                company_assoc, stage_history = await asyncio.gather(
                    self._batch_associations(client, "deals", "companies", deal_ids),
                    self._batch_stage_history(client, deal_ids),
                )
                company_ids = {cid for ids in company_assoc.values() for cid in ids}
                companies_by_id = await self._batch_read(client, "companies", company_ids, ["name"]) if company_ids else {}

                deals = [
                    _normalize_deal(
                        deal,
                        pipelines,
                        company_assoc.get(deal["id"], []),
                        [],
                        companies_by_id,
                        {},
                        stage_history.get(deal["id"], []),
                        owners_by_id,
                        property_labels,
                    )
                    for deal in deals_raw
                ]

                # Look up contact subsectors for won deals only so D1 can detect
                # "Recycling / Black Mass" even though deals.sector lacks that option.
                won_deal_ids = [d["deal_id"] for d in deals if d.get("is_won") and d.get("deal_id")]
                if won_deal_ids:
                    won_contact_assoc = await self._safe_batch_associations(
                        client, "deals", "contacts", won_deal_ids
                    )
                    won_contact_ids = {cid for ids in won_contact_assoc.values() for cid in ids}
                    if won_contact_ids:
                        won_contacts = await self._safe_batch_read(
                            client,
                            "contacts",
                            won_contact_ids,
                            ["subsector_where_contact_is_active", "sectors___forminator"],
                        )
                        for did, cids in won_contact_assoc.items():
                            subsectors: list[str] = []
                            for cid in cids:
                                cprops = won_contacts.get(cid) or {}
                                for field in ("subsector_where_contact_is_active", "sectors___forminator"):
                                    raw_val = cprops.get(field) or ""
                                    for part in raw_val.split(";"):
                                        cleaned = part.strip()
                                        if cleaned and cleaned not in subsectors:
                                            subsectors.append(cleaned)
                            if subsectors:
                                deal_contact_subsectors[did] = subsectors

            def _unwrap(name: str, result, normalizer):
                if isinstance(result, Exception):
                    sources[name] = {"ok": False, "reason": _format_hubspot_error(result)}
                    return []
                sources[name] = {"ok": True}
                return [normalizer(row) for row in result]

            return {
                "deals": deals,
                "pipelines": pipelines,
                "owners": owner_directory,
                "contacts": _unwrap("contacts", contacts_res, _normalize_monthly_contact),
                "emails": _unwrap("emails", emails_res, _normalize_monthly_email),
                "calls": _unwrap("calls", calls_res, _normalize_monthly_call),
                "meetings": _unwrap("meetings", meetings_res, _normalize_monthly_meeting),
                "notes": _unwrap("notes", notes_res, _normalize_monthly_note),
                "quotes": _unwrap("quotes", quotes_res, _normalize_monthly_quote),
                "deal_contact_subsectors": deal_contact_subsectors,
                "sources": sources,
            }

    async def get_conference_contacts(self) -> list[dict]:
        if settings.use_mock_data:
            return _MOCK_CONFERENCE_CONTACTS
        if not settings.hubspot_api_token:
            return []

        async with httpx.AsyncClient(timeout=30) as client:
            search_body = {
                "filterGroups": [{"filters": [{"propertyName": "conference_name", "operator": "HAS_PROPERTY"}]}],
                "sorts": [{"propertyName": "createdate", "direction": "DESCENDING"}],
                "properties": _CONTACT_PROPERTIES,
                "limit": 100,
            }
            data = await self._post(client, "/crm/v3/objects/contacts/search", search_body)
            return [_normalize_conference_contact(row) for row in data.get("results", [])]

    async def get_qualified_contacts_without_deals(self) -> dict:
        """Engaged Targets (salesqualifiedlead) and current-year conference leads
        that do not yet have any associated HubSpot Deal."""
        from datetime import datetime, timezone

        now = datetime.now(timezone.utc)
        if settings.use_mock_data:
            return {
                "contacts": _MOCK_QUALIFIED_LEADS,
                "counts": {
                    "total": len(_MOCK_QUALIFIED_LEADS),
                    "engaged_targets": sum(1 for c in _MOCK_QUALIFIED_LEADS if c["is_engaged_target"]),
                    "conference_leads": sum(1 for c in _MOCK_QUALIFIED_LEADS if c["is_conference_lead"]),
                },
                "year": now.year,
                "generated_at": now.isoformat(),
            }
        if not settings.hubspot_api_token:
            return {
                "contacts": [],
                "counts": {"total": 0, "engaged_targets": 0, "conference_leads": 0},
                "year": now.year,
                "generated_at": now.isoformat(),
            }

        year_start_ms = int(datetime(now.year, 1, 1, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)

        sql_filter_groups = [
            {
                "filters": [
                    {"propertyName": "lifecyclestage", "operator": "EQ", "value": "salesqualifiedlead"},
                    {"propertyName": "num_associated_deals", "operator": "NOT_HAS_PROPERTY"},
                ]
            },
            {
                "filters": [
                    {"propertyName": "lifecyclestage", "operator": "EQ", "value": "salesqualifiedlead"},
                    {"propertyName": "num_associated_deals", "operator": "EQ", "value": "0"},
                ]
            },
        ]
        conf_filter_groups = [
            {
                "filters": [
                    {"propertyName": "conference_name", "operator": "HAS_PROPERTY"},
                    {"propertyName": "createdate", "operator": "GTE", "value": str(year_start_ms)},
                    {"propertyName": "num_associated_deals", "operator": "NOT_HAS_PROPERTY"},
                ]
            },
            {
                "filters": [
                    {"propertyName": "conference_name", "operator": "HAS_PROPERTY"},
                    {"propertyName": "createdate", "operator": "GTE", "value": str(year_start_ms)},
                    {"propertyName": "num_associated_deals", "operator": "EQ", "value": "0"},
                ]
            },
        ]

        semaphore = asyncio.Semaphore(3)
        async with httpx.AsyncClient(timeout=45) as client:
            owners_by_id, contact_labels, sql_rows, conf_rows = await asyncio.gather(
                self.get_owners(client),
                self.get_contact_property_labels(client),
                self._search_all_objects(
                    client,
                    "contacts",
                    sql_filter_groups,
                    _ENRICHED_CONTACT_PROPERTIES,
                    sorts=[{"propertyName": "createdate", "direction": "DESCENDING"}],
                    semaphore=semaphore,
                ),
                self._search_all_objects(
                    client,
                    "contacts",
                    conf_filter_groups,
                    _ENRICHED_CONTACT_PROPERTIES,
                    sorts=[{"propertyName": "createdate", "direction": "DESCENDING"}],
                    semaphore=semaphore,
                ),
            )

        by_id: dict[str, dict] = {}
        for row in sql_rows:
            item = _normalize_qualified_lead_contact(row, owners_by_id, contact_labels, is_engaged_target=True)
            by_id[item["contact_id"]] = item
        for row in conf_rows:
            cid = row.get("id")
            if cid in by_id:
                by_id[cid]["is_conference_lead"] = True
            else:
                item = _normalize_qualified_lead_contact(row, owners_by_id, contact_labels, is_conference_lead=True)
                by_id[item["contact_id"]] = item

        contacts_sorted = sorted(by_id.values(), key=lambda c: c.get("create_date") or "", reverse=True)
        return {
            "contacts": contacts_sorted,
            "counts": {
                "total": len(contacts_sorted),
                "engaged_targets": sum(1 for c in contacts_sorted if c["is_engaged_target"]),
                "conference_leads": sum(1 for c in contacts_sorted if c["is_conference_lead"]),
            },
            "year": now.year,
            "generated_at": now.isoformat(),
        }


def _person(person_id: str | None, index: dict[str, dict]) -> dict | None:
    """Resolve a person id against an owner index, keeping the raw id when it
    doesn't resolve. A deleted or non-owner user is a real, permanent case here
    (verified live), and showing the bare id is more honest than a blank."""
    if not person_id:
        return None
    resolved = index.get(str(person_id)) or {}
    return {"id": str(person_id), "name": resolved.get("name"), "email": resolved.get("email")}


def _contact_name(props: dict) -> str | None:
    name = " ".join(filter(None, [props.get("firstname"), props.get("lastname")])).strip()
    return name or props.get("email") or None


def _task_related(
    task_id: str,
    contact_assoc: dict[str, list[str]],
    company_assoc: dict[str, list[str]],
    deal_assoc: dict[str, list[str]],
    contacts: dict[str, dict],
    companies: dict[str, dict],
    deals: dict[str, dict],
) -> dict:
    contact = None
    contact_company = None
    for contact_id in contact_assoc.get(task_id, []):
        props = contacts.get(contact_id)
        if not props:
            continue
        if props.get("company") and not contact_company:
            contact_company = props["company"]
        name = _contact_name(props)
        if name and contact is None:
            contact = {"id": contact_id, "name": name}

    company = None
    for company_id in company_assoc.get(task_id, []):
        props = companies.get(company_id)
        if props and props.get("name"):
            company = {"id": company_id, "name": props["name"]}
            break
    if company is None and contact_company:
        company = {"id": None, "name": contact_company}

    deal = None
    for deal_id in deal_assoc.get(task_id, []):
        props = deals.get(deal_id)
        if not props or not props.get("dealname"):
            continue
        amount = props.get("amount")
        deal = {
            "id": deal_id,
            "name": props["dealname"],
            "amount": float(amount) if amount not in (None, "") else None,
            "currency": props.get("deal_currency_code") or "USD",
        }
        break

    return {"company": company, "contact": contact, "deal": deal}


def _normalize_task(
    task: dict,
    owners_by_id: dict[str, dict],
    owners_by_user_id: dict[str, dict],
    related: dict | None = None,
) -> dict:
    props = task.get("properties", {})
    raw_status = (props.get("hs_task_status") or "").upper()
    status = _TASK_STATUS_MAP.get(raw_status, "not_started")
    related = related or {}

    return {
        "task_id": f"hubspot:{task.get('id')}",
        "source": "hubspot",
        "name": props.get("hs_task_subject") or None,
        "description": _strip_html(props.get("hs_task_body")),
        "status": status,
        # is_done is the field the UI branches on; DEFERRED is open, not done.
        "is_done": status == "completed",
        "due_date": props.get("hs_timestamp") or None,
        "completed_date": props.get("hs_task_completion_date") or None,
        # Assignee keys off owner.id; creator keys off owner.userId — different
        # HubSpot id spaces, hence the two indexes.
        "created_by": _person(props.get("hs_created_by_user_id"), owners_by_user_id),
        "assigned_to": [p for p in [_person(props.get("hubspot_owner_id"), owners_by_id)] if p],
        "priority": props.get("hs_task_priority") or None,
        "automation": _task_automation(props),
        "company": related.get("company"),
        "contact": related.get("contact"),
        "deal": related.get("deal"),
    }


def _task_automation(props: dict) -> dict | None:
    """What made the task when no person did, or None for a hand-made task.
    Workflow tasks carry the workflow's name in hs_object_source_detail_1
    (e.g. "Qualified Opportunity : Task Reminders"), which is the closest thing
    to a creator they have."""
    kind = _TASK_AUTOMATION_KINDS.get((props.get("hs_object_source") or "").upper())
    if kind is None:
        return None
    name = (props.get("hs_object_source_detail_1") or "").strip() or None
    return {"kind": kind, "name": name if kind == "workflow" else None}


def _normalize_conference_contact(row: dict) -> dict:
    props = row.get("properties", {})
    name = " ".join(filter(None, [props.get("firstname"), props.get("lastname")])).strip() or None
    return {
        "contact_id": row.get("id"),
        "name": name,
        "company": props.get("company"),
        "conference": props.get("conference_name"),
        "source": props.get("contact_source"),
        "create_date": props.get("createdate"),
    }


def _is_active_post_sale_deal(deal: dict, pipelines: dict[str, dict]) -> bool:
    props = deal.get("properties", {})
    pipeline_info = pipelines.get(props.get("pipeline"), {})
    if pipeline_info.get("label") != _POST_SALE_PIPELINE:
        return False
    stage_label = pipeline_info.get("stages", {}).get(props.get("dealstage"), {}).get("label", "")
    return stage_label.lower() in _POST_SALE_STAGES


def _is_pre_pipeline_deal(deal: dict, pipelines: dict[str, dict]) -> bool:
    props = deal.get("properties", {})
    pipeline_info = pipelines.get(props.get("pipeline"), {})
    if pipeline_info.get("label") != _POST_SALE_PIPELINE:
        return False
    stage_label = pipeline_info.get("stages", {}).get(props.get("dealstage"), {}).get("label", "")
    return stage_label.lower() in _PRE_PIPELINE_STAGES


def _merge_contact_enrichment(
    contact_ids: list[str] | None,
    contacts_by_id: dict[str, dict] | None,
    contact_labels: dict[str, dict[str, str]] | None,
) -> dict | None:
    """Merge qualification metadata from associated contacts (country, source,
    conference, subsectors, digestion systems, ICP tier) without mutating the
    compact `contacts` list shape expected by post-sale components/tests."""
    if not contact_ids or not contacts_by_id:
        return None
    clabels = contact_labels or {}
    country = None
    source = None
    conference = None
    icp_tier = None
    lifecycle_stage = None
    lead_status = None
    subsectors: list[str] = []
    digestion_systems: list[str] = []

    for cid in contact_ids:
        cprops = contacts_by_id.get(cid)
        if not cprops:
            continue
        if not country:
            country = (cprops.get("country") or "").strip() or None
        if not source:
            source = next(iter(_enum_labels(cprops.get("contact_source"), clabels.get("contact_source"))), None)
        if not conference:
            conference = (cprops.get("conference_name") or "").strip() or None
        if not icp_tier:
            icp_tier = next(
                iter(_enum_labels(cprops.get("ideal_customer_profile_tier"), clabels.get("ideal_customer_profile_tier"))),
                None,
            )
        if not lifecycle_stage:
            lifecycle_stage = next(iter(_enum_labels(cprops.get("lifecyclestage"), clabels.get("lifecyclestage"))), None)
        if not lead_status:
            lead_status = next(iter(_enum_labels(cprops.get("hs_lead_status"), clabels.get("hs_lead_status"))), None)
        for field in ("subsector_where_contact_is_active", "sectors___forminator"):
            for label in _enum_labels(cprops.get(field), clabels.get(field)):
                if label not in subsectors:
                    subsectors.append(label)
        for label in _enum_labels(cprops.get("digestion_systems"), clabels.get("digestion_systems")):
            if label not in digestion_systems:
                digestion_systems.append(label)

    if not any([country, source, conference, icp_tier, lifecycle_stage, lead_status, subsectors, digestion_systems]):
        return None
    return {
        "country": country,
        "source": source,
        "conference": conference,
        "icp_tier": icp_tier,
        "lifecycle_stage": lifecycle_stage,
        "lead_status": lead_status,
        "subsectors": subsectors,
        "digestion_systems": digestion_systems,
    }


def _normalize_qualified_lead_contact(
    row: dict,
    owners_by_id: dict[str, dict],
    contact_labels: dict[str, dict[str, str]],
    *,
    is_engaged_target: bool = False,
    is_conference_lead: bool = False,
) -> dict:
    props = row.get("properties") or {}
    subsectors: list[str] = []
    for field in ("subsector_where_contact_is_active", "sectors___forminator"):
        for label in _enum_labels(props.get(field), contact_labels.get(field)):
            if label not in subsectors:
                subsectors.append(label)
    return {
        "contact_id": row.get("id"),
        "name": _contact_name(props),
        "email": (props.get("email") or "").strip() or None,
        "phone": (props.get("phone") or props.get("mobilephone") or "").strip() or None,
        "company": (props.get("company") or "").strip() or None,
        "job_title": (props.get("jobtitle") or "").strip() or None,
        "country": (props.get("country") or "").strip() or None,
        "owner": _person(props.get("hubspot_owner_id"), owners_by_id),
        "source": next(iter(_enum_labels(props.get("contact_source"), contact_labels.get("contact_source"))), None),
        "conference": (props.get("conference_name") or "").strip() or None,
        "lifecycle_stage": next(iter(_enum_labels(props.get("lifecyclestage"), contact_labels.get("lifecyclestage"))), None),
        "lead_status": next(iter(_enum_labels(props.get("hs_lead_status"), contact_labels.get("hs_lead_status"))), None),
        "icp_tier": next(
            iter(_enum_labels(props.get("ideal_customer_profile_tier"), contact_labels.get("ideal_customer_profile_tier"))),
            None,
        ),
        "subsectors": subsectors,
        "digestion_systems": _enum_labels(props.get("digestion_systems"), contact_labels.get("digestion_systems")),
        "create_date": props.get("createdate") or None,
        "last_contacted_date": props.get("notes_last_contacted") or None,
        "last_activity_date": props.get("notes_last_updated") or None,
        "is_engaged_target": is_engaged_target or props.get("lifecyclestage") == "salesqualifiedlead",
        "is_conference_lead": is_conference_lead or bool((props.get("conference_name") or "").strip()),
    }


def _normalize_deal(
    deal: dict,
    pipelines: dict[str, dict],
    company_ids: list[str],
    line_item_ids: list[str],
    companies_by_id: dict[str, dict],
    line_items_by_id: dict[str, dict],
    stage_history_raw: list[dict] | None = None,
    owners_by_id: dict[str, dict] | None = None,
    property_labels: dict[str, dict[str, str]] | None = None,
    contact_ids: list[str] | None = None,
    meeting_ids: list[str] | None = None,
    contacts_by_id: dict[str, dict] | None = None,
    meetings_by_id: dict[str, dict] | None = None,
    contact_labels: dict[str, dict[str, str]] | None = None,
) -> dict:
    props = deal.get("properties", {})
    labels = property_labels or {}
    pipeline_info = pipelines.get(props.get("pipeline"), {})
    stage_info = pipeline_info.get("stages", {}).get(props.get("dealstage"), {})

    stage_history = [
        {
            "stage": pipeline_info.get("stages", {}).get(event["stage_id"], {}).get("label", event["stage_id"]),
            "stage_order": pipeline_info.get("stages", {}).get(event["stage_id"], {}).get("order", 0),
            "changed_at": event["changed_at"],
        }
        for event in (stage_history_raw or [])
    ]

    company_name = None
    for company_id in company_ids:
        company = companies_by_id.get(company_id)
        if company and company.get("name"):
            company_name = company["name"]
            break

    owner = _person(props.get("hubspot_owner_id"), owners_by_id or {})
    onboarding_owner = _person(props.get("onboarding_owner"), owners_by_id or {})

    items = []
    for item_id in line_item_ids:
        line_item = line_items_by_id.get(item_id)
        if not line_item:
            continue
        items.append(
            {
                "sku": line_item.get("hs_sku"),
                "name": line_item.get("name"),
                "quantity": line_item.get("quantity"),
                "price": line_item.get("price"),
            }
        )

    contacts = []
    for contact_id in contact_ids or []:
        cprops = (contacts_by_id or {}).get(contact_id)
        if not cprops:
            continue
        name = _contact_name(cprops)
        email = (cprops.get("email") or "").strip() or None
        phone = (cprops.get("phone") or cprops.get("mobilephone") or "").strip() or None
        job_title = (cprops.get("jobtitle") or "").strip() or None
        if not any([name, email, phone]):
            continue
        contacts.append(
            {
                "id": contact_id,
                "name": name,
                "email": email,
                "phone": phone,
                "job_title": job_title,
            }
        )

    meetings = []
    for meeting_id in meeting_ids or []:
        mprops = (meetings_by_id or {}).get(meeting_id)
        if not mprops:
            continue
        start_time = mprops.get("hs_meeting_start_time") or mprops.get("hs_timestamp") or None
        title = (mprops.get("hs_meeting_title") or "").strip() or None
        outcome = (mprops.get("hs_meeting_outcome") or "").strip() or None
        if not start_time and not title:
            continue
        meetings.append(
            {
                "id": meeting_id,
                "title": title,
                "start_time": start_time,
                "outcome": outcome,
            }
        )
    meetings.sort(key=lambda m: m.get("start_time") or "")

    raw_overdue = props.get("hs_number_of_overdue_tasks")
    try:
        overdue_tasks_count = int(float(raw_overdue)) if raw_overdue not in (None, "") else 0
    except (TypeError, ValueError):
        overdue_tasks_count = 0

    raw_samples = props.get("current_average_samples_per_day")
    try:
        samples_per_day = float(raw_samples) if raw_samples not in (None, "") else None
    except (TypeError, ValueError):
        samples_per_day = None

    raw_num_contacts = props.get("num_associated_contacts")
    try:
        associated_contacts_count = int(float(raw_num_contacts)) if raw_num_contacts not in (None, "") else len(contacts)
    except (TypeError, ValueError):
        associated_contacts_count = len(contacts)

    contact_enrichment = _merge_contact_enrichment(contact_ids, contacts_by_id, contact_labels)

    amount = props.get("amount")
    return {
        "deal_id": deal.get("id"),
        "name": props.get("dealname"),
        "company": company_name,
        "pipeline": pipeline_info.get("label", props.get("pipeline") or "Unknown"),
        "stage": stage_info.get("label", props.get("dealstage") or "Unknown"),
        # Different pipelines have entirely different stage sets (unlike Fishbowl's
        # single status enum), so column order can't be hardcoded on the frontend —
        # it has to come from HubSpot's own displayOrder for this deal's stage.
        "stage_order": stage_info.get("order", 0),
        "stage_probability": float(stage_info.get("probability", 1.0 if stage_info.get("is_won") else 0.0)),
        "is_closed": stage_info.get("is_closed", False),
        "is_won": stage_info.get("is_won", False),
        "amount": float(amount) if amount not in (None, "") else None,
        # HubSpot's own portal home currency is USD (confirmed via account-info),
        # unlike Fishbowl where the home currency is CAD — don't cross the wires.
        "currency": props.get("deal_currency_code") or "USD",
        "close_date": props.get("closedate") or None,
        "create_date": props.get("createdate"),
        "last_activity_date": props.get("notes_last_updated") or None,
        "last_contacted_date": props.get("notes_last_contacted") or None,
        "last_meeting_date": props.get("hs_latest_meeting_activity") or None,
        "owner": owner,
        "onboarding_owner": onboarding_owner,
        "items": items,
        "stage_history": stage_history,
        "next_step": (props.get("hs_next_step") or "").strip() or None,
        "country": (props.get("deal_country") or "").strip() or None,
        "sectors": _enum_labels(props.get("sector"), labels.get("sector")),
        "purchase_type": next(iter(_enum_labels(props.get("deal_purchase_type"), labels.get("deal_purchase_type"))), None),
        "deal_type": next(iter(_enum_labels(props.get("dealtype"), labels.get("dealtype"))), None),
        "expected_products": _enum_labels(props.get("expected_product_s_"), labels.get("expected_product_s_")),
        "lost_reason": (props.get("closed_lost_reason") or "").strip() or None,
        "current_digestion_methods": _enum_labels(
            props.get("current_digestion_method"), labels.get("current_digestion_method")
        ),
        "icp_tier": next(
            iter(_enum_labels(props.get("ideal_customer_profile_tier"), labels.get("ideal_customer_profile_tier"))),
            None,
        ),
        "customer_type": next(iter(_enum_labels(props.get("customer_type"), labels.get("customer_type"))), None),
        "samples_per_day": samples_per_day,
        "est_po_timing": props.get("est_po_timing") or None,
        "introduction_call_date": props.get("introduction_call_date") or None,
        "samples_received_date": props.get("samples_received_date") or None,
        "lab_report_ready_date": props.get("lab_report_ready_date") or None,
        "object_source": (props.get("hs_object_source") or "").strip() or None,
        "source_detail": (props.get("hs_object_source_detail_1") or "").strip() or None,
        "analytics_source": (props.get("hs_analytics_source") or "").strip() or None,
        "associated_contacts_count": associated_contacts_count,
        "contact_enrichment": contact_enrichment,
        "installation_date": props.get("installation_date") or None,
        "followup_date": props.get("followup_date") or None,
        "trial_start_date": props.get("trial_start_date") or None,
        "trial_end_date": props.get("trial_end_date") or None,
        "shipping_address": (props.get("shipping_address") or "").strip() or None,
        "overdue_tasks_count": overdue_tasks_count,
        "contacts": contacts,
        "meetings": meetings,
    }


def _enum_labels(raw: str | None, value_labels: dict[str, str] | None) -> list[str]:
    """Stored enum value(s) → CRM labels. Checkbox properties pack several
    values into one ";"-joined string. A value with no matching option (e.g.
    one since removed from the property) keeps its raw form rather than vanishing."""
    if not raw:
        return []
    value_labels = value_labels or {}
    return [value_labels.get(value, value) for value in (part.strip() for part in raw.split(";")) if value]


def _split_semicolon(raw: str | None) -> list[str]:
    if not raw:
        return []
    return [part.strip() for part in str(raw).split(";") if part.strip()]


def _normalize_monthly_contact(row: dict) -> dict:
    props = row.get("properties") or {}
    return {
        "id": row.get("id"),
        "owner_id": str(props["hubspot_owner_id"]) if props.get("hubspot_owner_id") else None,
        "create_date": props.get("createdate") or None,
        "merged_ids": _split_semicolon(props.get("hs_merged_object_ids")),
    }


def _normalize_monthly_email(row: dict) -> dict:
    props = row.get("properties") or {}
    return {
        "id": row.get("id"),
        "owner_id": str(props["hubspot_owner_id"]) if props.get("hubspot_owner_id") else None,
        "timestamp": props.get("hs_timestamp") or None,
        "direction": (props.get("hs_email_direction") or "").upper() or None,
        "status": (props.get("hs_email_status") or "").upper() or None,
    }


def _normalize_monthly_call(row: dict) -> dict:
    props = row.get("properties") or {}
    body = _strip_html(props.get("hs_call_body"))
    has_notes_flag = str(props.get("hs_has_call_notes") or "").lower() == "true"
    return {
        "id": row.get("id"),
        "owner_id": str(props["hubspot_owner_id"]) if props.get("hubspot_owner_id") else None,
        "timestamp": props.get("hs_timestamp") or None,
        "status": (props.get("hs_call_status") or "").upper() or None,
        "disposition": props.get("hs_call_disposition") or None,
        "activity_type": (props.get("hs_activity_type") or "").strip() or None,
        "title": (props.get("hs_call_title") or "").strip() or None,
        "has_notes": bool(body) or has_notes_flag,
        "mentioned_owner_ids": _split_semicolon(props.get("hs_at_mentioned_owner_ids")),
        "all_owner_ids": _split_semicolon(props.get("hs_all_owner_ids")),
    }


def _normalize_monthly_meeting(row: dict) -> dict:
    props = row.get("properties") or {}
    body = _strip_html(props.get("hs_meeting_body"))
    internal_notes = _strip_html(props.get("hs_internal_meeting_notes"))
    return {
        "id": row.get("id"),
        "owner_id": str(props["hubspot_owner_id"]) if props.get("hubspot_owner_id") else None,
        "timestamp": props.get("hs_meeting_start_time") or props.get("hs_timestamp") or None,
        "outcome": (props.get("hs_meeting_outcome") or "").upper() or None,
        "activity_type": (props.get("hs_activity_type") or "").strip() or None,
        "source": (props.get("hs_meeting_source") or "").upper() or None,
        "title": (props.get("hs_meeting_title") or "").strip() or None,
        "attendee_owner_ids": _split_semicolon(props.get("hs_attendee_owner_ids")),
        "attendee_emails": [e.lower() for e in _split_semicolon(props.get("hs_all_attendee_emails"))],
        "has_internal_notes": bool(internal_notes),
        "has_body": bool(body),
    }


def _normalize_monthly_note(row: dict) -> dict:
    props = row.get("properties") or {}
    return {
        "id": row.get("id"),
        "owner_id": str(props["hubspot_owner_id"]) if props.get("hubspot_owner_id") else None,
        "timestamp": props.get("hs_timestamp") or props.get("hs_createdate") or None,
        "has_body": bool(_strip_html(props.get("hs_note_body"))),
    }


def _normalize_monthly_quote(row: dict) -> dict:
    props = row.get("properties") or {}
    amount = props.get("hs_quote_amount")
    return {
        "id": row.get("id"),
        "owner_id": str(props["hubspot_owner_id"]) if props.get("hubspot_owner_id") else None,
        "sender_email": (props.get("hs_sender_email") or "").strip().lower() or None,
        "create_date": props.get("hs_createdate") or props.get("hs_lastmodifieddate") or None,
        "status": (props.get("hs_status") or "").upper() or None,
        "quote_status": (props.get("hs_quote_status") or "").upper() or None,
        "currency": props.get("hs_currency") or "USD",
        "amount": float(amount) if amount not in (None, "") else None,
        "title": (props.get("hs_title") or "").strip() or None,
    }


def _mock_monthly_report_sources(month_start_ms: int, month_end_ms: int) -> dict:
    """Realistic multi-rep USD+CAD mock dataset used when USE_MOCK_DATA=true."""
    from datetime import datetime, timedelta, timezone

    start_dt = datetime.fromtimestamp(month_start_ms / 1000, tz=timezone.utc)
    yr = start_dt.year
    mo = start_dt.month
    prev_mo = 12 if mo == 1 else mo - 1
    prev_yr = yr - 1 if mo == 1 else yr
    next_mo = 1 if mo == 12 else mo + 1
    next_yr = yr + 1 if mo == 12 else yr

    def iso(y: int, m: int, d: int) -> str:
        safe_day = min(d, 28)
        return f"{y:04d}-{m:02d}-{safe_day:02d}T15:00:00Z"

    pipelines = {
        "82088336": {
            "label": "Active Sales Pipeline",
            "stages": {
                "154790189": {"label": "Qualified Opportunity - uncontacted", "is_closed": False, "is_won": False, "probability": 0.1, "order": 0},
                "154790191": {"label": "Active Dialogue", "is_closed": False, "is_won": False, "probability": 0.5, "order": 3},
                "154790192": {"label": "Confirmed Interest - expect PO wi 60 days", "is_closed": False, "is_won": False, "probability": 0.8, "order": 5},
                "1391115807": {"label": "In Purchasing - close in 30 days", "is_closed": False, "is_won": False, "probability": 0.9, "order": 6},
                "216815184": {"label": "Closed Won - sale, trial, subscription", "is_closed": True, "is_won": True, "probability": 1.0, "order": 7},
                "154790194": {"label": "Closed lost", "is_closed": True, "is_won": False, "probability": 0.0, "order": 8},
                "1349181552": {"label": "Ready to ship", "is_closed": True, "is_won": True, "probability": 1.0, "order": 9},
                "1349181553": {"label": "Shipped", "is_closed": True, "is_won": True, "probability": 1.0, "order": 10},
                "1349170960": {"label": "Completed", "is_closed": True, "is_won": True, "probability": 1.0, "order": 16},
            },
        }
    }
    owners = {
        "81689721": {"id": "81689721", "user_id": "81689721", "name": "Kathy Moffatt", "email": "kmoffatt@coldblock.ca", "archived": False, "teams": [{"id": "6544928", "name": "Sales Team", "primary": True}]},
        "693065605": {"id": "693065605", "user_id": "63207877", "name": "Quinn Stevens", "email": "qstevens@coldblock.ca", "archived": False, "teams": [{"id": "6544928", "name": "Sales Team", "primary": True}]},
        "549851682": {"id": "549851682", "user_id": "64961580", "name": "Stephen Varty", "email": "steve@rapid-sci.co.za", "archived": False, "teams": [{"id": "6544928", "name": "Sales Team", "primary": True}]},
        "98295170": {"id": "98295170", "user_id": "25974760", "name": "Craig West", "email": "craig.west@coldblock.ca", "archived": False, "teams": [{"id": "6544928", "name": "Sales Team", "primary": True}]},
        "141393055": {"id": "141393055", "user_id": "3280986", "name": "Lorie-Anne Doig", "email": "ladoig@coldblock.ca", "archived": False, "teams": [{"id": "6544929", "name": "Lab Team", "primary": True}]},
        "142256810": {"id": "142256810", "user_id": "28277149", "name": "Matthew Palomba", "email": "mpalomba@coldblock.ca", "archived": False, "teams": [{"id": "6544929", "name": "Lab Team", "primary": True}]},
    }
    kathy = {"id": "81689721", "name": "Kathy Moffatt", "email": "kmoffatt@coldblock.ca"}
    quinn = {"id": "693065605", "name": "Quinn Stevens", "email": "qstevens@coldblock.ca"}
    stephen = {"id": "549851682", "name": "Stephen Varty", "email": "steve@rapid-sci.co.za"}

    stale_created = (start_dt - timedelta(days=145)).strftime("%Y-%m-%dT12:00:00Z")
    deals = [
        {
            "deal_id": "M-1", "name": "Boreal Assay Services — CBM", "company": "Boreal Assay Services",
            "pipeline": "Active Sales Pipeline", "stage": "Ready to ship", "stage_order": 9, "stage_probability": 1.0,
            "is_closed": True, "is_won": True, "amount": 148000.0, "currency": "USD",
            "close_date": iso(yr, mo, 6), "create_date": iso(yr, mo, 2), "last_activity_date": iso(yr, mo, 7),
            "owner": kathy, "sectors": ["Mining"], "expected_products": ["CBM"], "purchase_type": "Purchase",
            "deal_type": "Direct Purchase", "lost_reason": None, "current_digestion_methods": [],
            "trial_start_date": None,
            "stage_history": [
                {"stage": "Closed Won - sale, trial, subscription", "stage_order": 7, "changed_at": iso(yr, mo, 4)},
                {"stage": "Ready to ship", "stage_order": 9, "changed_at": iso(yr, mo, 6)},
            ],
        },
        {
            "deal_id": "M-2", "name": "Cobalt Loop Recycling — CBL", "company": "Cobalt Loop Recycling",
            "pipeline": "Active Sales Pipeline", "stage": "Shipped", "stage_order": 10, "stage_probability": 1.0,
            "is_closed": True, "is_won": True, "amount": 126500.0, "currency": "CAD",
            "close_date": iso(yr, mo, 18), "create_date": iso(prev_yr, prev_mo, 12), "last_activity_date": iso(yr, mo, 19),
            "owner": kathy, "sectors": ["Metals"], "expected_products": ["CBL"], "purchase_type": "Purchase",
            "deal_type": "Direct Purchase", "lost_reason": None, "current_digestion_methods": [],
            "trial_start_date": None,
            "stage_history": [
                {"stage": "Closed Won - sale, trial, subscription", "stage_order": 7, "changed_at": iso(yr, mo, 15)},
                {"stage": "Ready to ship", "stage_order": 9, "changed_at": iso(yr, mo, 18)},
            ],
        },
        {
            "deal_id": "M-3", "name": "Kirkland Geochem — Consumables", "company": "Kirkland Geochem",
            "pipeline": "Active Sales Pipeline", "stage": "Closed Won - sale, trial, subscription", "stage_order": 7, "stage_probability": 1.0,
            "is_closed": True, "is_won": True, "amount": 54300.0, "currency": "CAD",
            "close_date": iso(yr, mo, 21), "create_date": iso(yr, mo, 10), "last_activity_date": iso(yr, mo, 22),
            "owner": kathy, "sectors": ["Mining"], "expected_products": ["Extra Tubes/Trays/Stands"], "purchase_type": "Purchase",
            "deal_type": "Direct Purchase", "lost_reason": None, "current_digestion_methods": [],
            "trial_start_date": None,
            "stage_history": [
                {"stage": "Closed Won - sale, trial, subscription", "stage_order": 7, "changed_at": iso(yr, mo, 21)},
            ],
        },
        {
            "deal_id": "M-4", "name": "Prairie Battery Metals", "company": "Prairie Battery Metals",
            "pipeline": "Active Sales Pipeline", "stage": "Closed lost", "stage_order": 8, "stage_probability": 0.0,
            "is_closed": True, "is_won": False, "amount": 132000.0, "currency": "USD",
            "close_date": iso(yr, mo, 14), "create_date": iso(prev_yr, prev_mo, 5), "last_activity_date": iso(yr, mo, 14),
            "owner": kathy, "sectors": ["Metals"], "expected_products": ["CBM"], "purchase_type": "Purchase",
            "deal_type": "Direct Purchase", "lost_reason": "Budget deferred", "current_digestion_methods": ["microwave"],
            "trial_start_date": None,
            "stage_history": [
                {"stage": "Active Dialogue", "stage_order": 3, "changed_at": iso(prev_yr, prev_mo, 5)},
                {"stage": "Closed lost", "stage_order": 8, "changed_at": iso(yr, mo, 14)},
            ],
        },
        {
            "deal_id": "M-5", "name": "Atlantic Core Labs", "company": "Atlantic Core Labs",
            "pipeline": "Active Sales Pipeline", "stage": "Confirmed Interest - expect PO wi 60 days", "stage_order": 5, "stage_probability": 0.8,
            "is_closed": False, "is_won": False, "amount": 195000.0, "currency": "USD",
            "close_date": iso(next_yr, next_mo, 15), "create_date": stale_created, "last_activity_date": iso(prev_yr, prev_mo, 12),
            "owner": kathy, "sectors": ["Mining"], "expected_products": ["2xCBM"], "purchase_type": "90 Day Trial",
            "deal_type": "Direct Trial", "lost_reason": None, "current_digestion_methods": ["hot block"],
            "trial_start_date": iso(yr, mo, 5)[:10],
            "stage_history": [
                {"stage": "Active Dialogue", "stage_order": 3, "changed_at": stale_created},
                {"stage": "Confirmed Interest - expect PO wi 60 days", "stage_order": 5, "changed_at": iso(prev_yr, prev_mo, 10)},
            ],
        },
        {
            "deal_id": "M-6", "name": "Andes Geochem — 2xCBL", "company": "Andes Geochem",
            "pipeline": "Active Sales Pipeline", "stage": "Completed", "stage_order": 16, "stage_probability": 1.0,
            "is_closed": True, "is_won": True, "amount": 215000.0, "currency": "USD",
            "close_date": iso(yr, mo, 11), "create_date": iso(yr, mo, 3), "last_activity_date": iso(yr, mo, 12),
            "owner": quinn, "sectors": ["Mining"], "expected_products": ["2xCBL"], "purchase_type": "Purchase",
            "deal_type": "Direct Purchase", "lost_reason": None, "current_digestion_methods": [],
            "trial_start_date": None,
            "stage_history": [
                {"stage": "Closed Won - sale, trial, subscription", "stage_order": 7, "changed_at": iso(yr, mo, 9)},
                {"stage": "Ready to ship", "stage_order": 9, "changed_at": iso(yr, mo, 11)},
            ],
        },
        {
            "deal_id": "M-7", "name": "Prior Month Win", "company": "Red Lake Minerals",
            "pipeline": "Active Sales Pipeline", "stage": "Completed", "stage_order": 16, "stage_probability": 1.0,
            "is_closed": True, "is_won": True, "amount": 98000.0, "currency": "USD",
            "close_date": iso(prev_yr, prev_mo, 18), "create_date": iso(prev_yr, prev_mo, 2), "last_activity_date": iso(prev_yr, prev_mo, 18),
            "owner": kathy, "sectors": ["Mining"], "expected_products": ["CBM"], "purchase_type": "Purchase",
            "deal_type": "Direct Purchase", "lost_reason": None, "current_digestion_methods": [],
            "trial_start_date": None,
            "stage_history": [
                {"stage": "Ready to ship", "stage_order": 9, "changed_at": iso(prev_yr, prev_mo, 18)},
            ],
        },
        {
            "deal_id": "M-8", "name": "Last Year Win", "company": "Sudbury Labs",
            "pipeline": "Active Sales Pipeline", "stage": "Completed", "stage_order": 16, "stage_probability": 1.0,
            "is_closed": True, "is_won": True, "amount": 112000.0, "currency": "USD",
            "close_date": iso(yr - 1, mo, 15), "create_date": iso(yr - 1, mo, 1), "last_activity_date": iso(yr - 1, mo, 15),
            "owner": kathy, "sectors": ["Mining"], "expected_products": ["CBL"], "purchase_type": "Purchase",
            "deal_type": "Direct Purchase", "lost_reason": None, "current_digestion_methods": [],
            "trial_start_date": None,
            "stage_history": [
                {"stage": "Ready to ship", "stage_order": 9, "changed_at": iso(yr - 1, mo, 15)},
            ],
        },
        {
            "deal_id": "M-9", "name": "Cape Town Assay Lab", "company": "Cape Town Assay",
            "pipeline": "Active Sales Pipeline", "stage": "In Purchasing - close in 30 days", "stage_order": 6, "stage_probability": 0.9,
            "is_closed": False, "is_won": False, "amount": 88000.0, "currency": "USD",
            "close_date": iso(next_yr, next_mo, 10), "create_date": stale_created, "last_activity_date": iso(yr, mo, 20),
            "owner": stephen, "sectors": ["Mining"], "expected_products": ["CBS"], "purchase_type": "Purchase",
            "deal_type": "Agent Purchase", "lost_reason": None, "current_digestion_methods": [],
            "trial_start_date": None,
            "stage_history": [
                {"stage": "In Purchasing - close in 30 days", "stage_order": 6, "changed_at": iso(yr, mo, 10)},
            ],
        },
    ]

    return {
        "deals": deals,
        "pipelines": pipelines,
        "owners": owners,
        "contacts": [
            {"id": "C-1", "owner_id": "81689721", "create_date": iso(yr, mo, 3), "merged_ids": []},
            {"id": "C-2", "owner_id": "81689721", "create_date": iso(yr, mo, 12), "merged_ids": []},
            {"id": "C-3", "owner_id": "693065605", "create_date": iso(yr, mo, 9), "merged_ids": []},
            {"id": "C-4", "owner_id": "549851682", "create_date": iso(yr, mo, 17), "merged_ids": []},
        ],
        "emails": [
            {"id": "E-1", "owner_id": "81689721", "timestamp": iso(yr, mo, 4), "direction": "EMAIL", "status": "SENT"},
            {"id": "E-2", "owner_id": "81689721", "timestamp": iso(yr, mo, 11), "direction": "EMAIL", "status": "SENT"},
            {"id": "E-3", "owner_id": "693065605", "timestamp": iso(yr, mo, 6), "direction": "EMAIL", "status": "SENT"},
        ],
        "calls": [
            {"id": "CL-1", "owner_id": "81689721", "timestamp": iso(yr, mo, 5), "status": "COMPLETED", "disposition": "f240bbac-87c9-4f6e-bf70-924b57d47db7", "activity_type": "Technical Q&A", "title": "Tech call", "has_notes": True, "mentioned_owner_ids": ["141393055"], "all_owner_ids": ["81689721"]},
            {"id": "CL-2", "owner_id": "81689721", "timestamp": iso(yr, mo, 16), "status": "COMPLETED", "disposition": "f240bbac-87c9-4f6e-bf70-924b57d47db7", "activity_type": "Follow Up Call", "title": "Follow up", "has_notes": True, "mentioned_owner_ids": [], "all_owner_ids": ["81689721"]},
            {"id": "CL-3", "owner_id": "549851682", "timestamp": iso(yr, mo, 8), "status": "COMPLETED", "disposition": "f240bbac-87c9-4f6e-bf70-924b57d47db7", "activity_type": "Follow Up Call", "title": "Check-in", "has_notes": False, "mentioned_owner_ids": [], "all_owner_ids": ["549851682"]},
        ],
        "meetings": [
            {"id": "MT-1", "owner_id": "81689721", "timestamp": iso(yr, mo, 6), "outcome": "COMPLETED", "activity_type": "Technical Q&A", "source": "BIDIRECTIONAL_SYNC", "title": "Lab review", "attendee_owner_ids": ["81689721", "141393055"], "attendee_emails": ["ladoig@coldblock.ca"], "has_internal_notes": False, "has_body": True},
            {"id": "MT-2", "owner_id": "81689721", "timestamp": iso(yr, mo, 20), "outcome": None, "activity_type": None, "source": "BIDIRECTIONAL_SYNC", "title": "Commercial call", "attendee_owner_ids": ["81689721"], "attendee_emails": [], "has_internal_notes": False, "has_body": True},
            {"id": "MT-3", "owner_id": "693065605", "timestamp": iso(yr, mo, 14), "outcome": None, "activity_type": None, "source": "BIDIRECTIONAL_SYNC", "title": "Demo prep", "attendee_owner_ids": ["693065605", "142256810"], "attendee_emails": ["mpalomba@coldblock.ca"], "has_internal_notes": False, "has_body": True},
        ],
        "notes": [
            {"id": "N-1", "owner_id": "81689721", "timestamp": iso(yr, mo, 6), "has_body": True},
            {"id": "N-2", "owner_id": "81689721", "timestamp": iso(yr, mo, 16), "has_body": True},
            {"id": "N-3", "owner_id": "81689721", "timestamp": iso(yr, mo, 20), "has_body": True},
            {"id": "N-4", "owner_id": "693065605", "timestamp": iso(yr, mo, 14), "has_body": True},
        ],
        "quotes": [
            {"id": "Q-1", "owner_id": "81689721", "sender_email": "kmoffatt@coldblock.ca", "create_date": iso(yr, mo, 4), "status": "APPROVAL_NOT_NEEDED", "quote_status": "PUBLISHED", "currency": "USD", "amount": 148000.0, "title": "Boreal Quote"},
            {"id": "Q-2", "owner_id": "81689721", "sender_email": "kmoffatt@coldblock.ca", "create_date": iso(prev_yr, prev_mo, 12), "status": "APPROVAL_NOT_NEEDED", "quote_status": "PUBLISHED", "currency": "USD", "amount": 98000.0, "title": "Prior Quote"},
            {"id": "Q-3", "owner_id": "693065605", "sender_email": "qstevens@coldblock.ca", "create_date": iso(yr, mo, 9), "status": "APPROVAL_NOT_NEEDED", "quote_status": "PUBLISHED", "currency": "USD", "amount": 215000.0, "title": "Andes Quote"},
        ],
        "deal_contact_subsectors": {"M-2": ["Recycling / Black Mass"]},
        "sources": {
            key: {"ok": True}
            for key in ("deals", "contacts", "emails", "calls", "meetings", "notes", "quotes")
        },
    }


hubspot_client = HubspotClient()
