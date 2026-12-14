from api.hubspot import (
    _is_active_post_sale_deal,
    _is_pre_pipeline_deal,
    _normalize_conference_contact,
    _normalize_deal,
    _normalize_qualified_lead_contact,
)


_PIPELINES = {
    "82088336": {
        "label": "Active Sales Pipeline",
        "stages": {
            "154790192": {
                "label": "Confirmed Interest - expect PO wi 60 days",
                "is_closed": False,
                "is_won": False,
                "order": 5,
            },
            "216815184": {
                "label": "Closed Won - sale, trial, subscription",
                "is_closed": True,
                "is_won": True,
                "order": 7,
            },
            "154790194": {"label": "Closed lost", "is_closed": True, "is_won": False, "order": 8},
            "1349181552": {"label": "Ready to ship", "is_closed": True, "is_won": True, "order": 9},
            "1349179276": {"label": "Installation/Technical Follow up", "is_closed": True, "is_won": True, "order": 13},
            "1349170959": {"label": "Monthly Followup", "is_closed": True, "is_won": True, "order": 15},
            "1349170960": {"label": "Completed", "is_closed": True, "is_won": True, "order": 16},
        },
    },
}


def test_normalize_deal_resolves_pipeline_and_stage_labels():
    deal = {
        "id": "123",
        "properties": {
            "dealname": "Acme Corp",
            "amount": "15000",
            "deal_currency_code": None,
            "dealstage": "154790192",
            "pipeline": "82088336",
            "closedate": "",
            "createdate": "2026-07-01T00:00:00.000Z",
        },
    }
    companies_by_id = {"c1": {"name": "Acme Corp Inc."}}
    line_items_by_id = {"li1": {"hs_sku": "CB-VALVE-100", "name": "Valve", "quantity": "10", "price": "50"}}

    result = _normalize_deal(deal, _PIPELINES, ["c1"], ["li1"], companies_by_id, line_items_by_id)

    assert result["pipeline"] == "Active Sales Pipeline"
    assert result["stage"] == "Confirmed Interest - expect PO wi 60 days"
    assert result["is_closed"] is False
    assert result["company"] == "Acme Corp Inc."
    assert result["amount"] == 15000.0
    # HubSpot's portal home currency is USD (confirmed via account-info), unlike
    # Fishbowl where it's CAD — a null deal_currency_code must default to USD.
    assert result["currency"] == "USD"
    assert result["items"] == [{"sku": "CB-VALVE-100", "name": "Valve", "quantity": "10", "price": "50"}]


def test_normalize_deal_closed_won_stage_flagged():
    deal = {"id": "124", "properties": {"dealstage": "216815184", "pipeline": "82088336"}}
    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {})
    assert result["is_closed"] is True
    assert result["is_won"] is True
    assert result["amount"] is None


def test_normalize_deal_closed_lost_stage_is_not_won():
    # isClosed alone doesn't distinguish won from lost — a lost deal is also
    # "closed" but must not count as revenue.
    deal = {"id": "127", "properties": {"dealstage": "154790194", "pipeline": "82088336"}}
    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {})
    assert result["is_closed"] is True
    assert result["is_won"] is False


def test_normalize_deal_falls_back_to_raw_ids_for_unknown_pipeline():
    deal = {"id": "125", "properties": {"dealstage": "999", "pipeline": "888"}}
    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {})
    assert result["pipeline"] == "888"
    assert result["stage"] == "999"


def test_normalize_deal_skips_company_with_no_name_and_uses_next():
    deal = {"id": "126", "properties": {"dealstage": "999", "pipeline": "888"}}
    companies_by_id = {"c1": {"name": None}, "c2": {"name": "Real Co"}}
    result = _normalize_deal(deal, _PIPELINES, ["c1", "c2"], [], companies_by_id, {})
    assert result["company"] == "Real Co"


def test_normalize_deal_resolves_stage_history_labels_in_chronological_order():
    # _batch_stage_history already reverses HubSpot's newest-first order before
    # this point, so _normalize_deal must preserve the given order, not re-sort.
    deal = {"id": "128", "properties": {"dealstage": "216815184", "pipeline": "82088336"}}
    stage_history_raw = [
        {"stage_id": "154790192", "changed_at": "2026-06-20T00:00:00Z"},
        {"stage_id": "216815184", "changed_at": "2026-07-01T00:00:00Z"},
    ]

    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {}, stage_history_raw)

    assert result["stage_history"] == [
        {"stage": "Confirmed Interest - expect PO wi 60 days", "stage_order": 5, "changed_at": "2026-06-20T00:00:00Z"},
        {"stage": "Closed Won - sale, trial, subscription", "stage_order": 7, "changed_at": "2026-07-01T00:00:00Z"},
    ]


def test_normalize_deal_stage_history_falls_back_to_raw_id_for_unknown_stage():
    deal = {"id": "129", "properties": {"dealstage": "154790192", "pipeline": "82088336"}}
    stage_history_raw = [{"stage_id": "999", "changed_at": "2026-01-01T00:00:00Z"}]

    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {}, stage_history_raw)

    assert result["stage_history"] == [{"stage": "999", "stage_order": 0, "changed_at": "2026-01-01T00:00:00Z"}]


def test_normalize_deal_defaults_to_empty_stage_history():
    deal = {"id": "130", "properties": {"dealstage": "154790192", "pipeline": "82088336"}}
    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {})
    assert result["stage_history"] == []


def test_normalize_deal_resolves_owner():
    deal = {
        "id": "131",
        "properties": {"dealstage": "154790192", "pipeline": "82088336", "hubspot_owner_id": "555"},
    }
    owners_by_id = {"555": {"name": "Sierra Quon", "email": "squon@coldblock.ca"}}

    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {}, None, owners_by_id)

    assert result["owner"] == {"id": "555", "name": "Sierra Quon", "email": "squon@coldblock.ca"}


def test_normalize_deal_with_no_owner_id_is_unassigned():
    deal = {"id": "132", "properties": {"dealstage": "154790192", "pipeline": "82088336"}}
    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {}, None, {"555": {"name": "Sierra Quon"}})
    assert result["owner"] is None


def test_normalize_deal_owner_id_not_resolved_keeps_id():
    # A departed owner not covered by either the active or archived owners
    # call must still be distinguishable from a deal with no owner at all.
    deal = {
        "id": "133",
        "properties": {"dealstage": "154790192", "pipeline": "82088336", "hubspot_owner_id": "999"},
    }
    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {}, None, {})
    assert result["owner"] == {"id": "999", "name": None, "email": None}


_PROPERTY_LABELS = {
    "sector": {"Mining": "Mining", "Petrochem": "Petrochemical"},
    "deal_purchase_type": {"90 Day Trial": "90 Day Trial"},
    "dealtype": {"Distrib Agent - Sale": "Agent Purchase"},
    "expected_product_s_": {"CBM": "CBM", "Chiller": "Chiller 120V"},
}


def test_normalize_deal_translates_enum_values_to_labels():
    deal = {
        "id": "140",
        "properties": {
            "dealstage": "154790192",
            "pipeline": "82088336",
            "sector": "Mining;Petrochem",
            "deal_purchase_type": "90 Day Trial",
            "dealtype": "Distrib Agent - Sale",
            "expected_product_s_": "CBM;Chiller",
            "deal_country": " Peru ",
            "hs_next_step": "Waiting for contract award\n",
            "notes_last_updated": "2026-07-10T12:00:00Z",
        },
    }
    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {}, None, None, _PROPERTY_LABELS)
    assert result["sectors"] == ["Mining", "Petrochemical"]
    assert result["purchase_type"] == "90 Day Trial"
    assert result["deal_type"] == "Agent Purchase"
    assert result["expected_products"] == ["CBM", "Chiller 120V"]
    assert result["country"] == "Peru"
    assert result["next_step"] == "Waiting for contract award"
    assert result["last_activity_date"] == "2026-07-10T12:00:00Z"


def test_normalize_deal_keeps_unknown_enum_value_raw():
    # An option since removed from the property still has a value on old deals.
    deal = {"id": "141", "properties": {"dealstage": "154790192", "pipeline": "82088336", "dealtype": "Legacy Type"}}
    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {}, None, None, _PROPERTY_LABELS)
    assert result["deal_type"] == "Legacy Type"


def test_normalize_deal_review_fields_empty_when_unset():
    deal = {"id": "142", "properties": {"dealstage": "154790192", "pipeline": "82088336", "hs_next_step": "  "}}
    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {})
    assert result["sectors"] == []
    assert result["expected_products"] == []
    assert result["purchase_type"] is None
    assert result["deal_type"] is None
    assert result["country"] is None
    assert result["next_step"] is None
    assert result["last_activity_date"] is None


def test_normalize_conference_contact_joins_first_and_last_name():
    row = {
        "id": "c1",
        "properties": {
            "firstname": "Jane",
            "lastname": "Prospect",
            "company": "Example Labs",
            "conference_name": "Analytica Germany 2026",
            "contact_source": "CONFERENCE",
            "createdate": "2026-06-15T00:00:00Z",
        },
    }
    result = _normalize_conference_contact(row)
    assert result == {
        "contact_id": "c1",
        "name": "Jane Prospect",
        "company": "Example Labs",
        "conference": "Analytica Germany 2026",
        "source": "CONFERENCE",
        "create_date": "2026-06-15T00:00:00Z",
    }


def test_normalize_conference_contact_handles_missing_name_parts():
    row = {"id": "c2", "properties": {"firstname": None, "lastname": None}}
    result = _normalize_conference_contact(row)
    assert result["name"] is None


def test_is_active_post_sale_deal_matches_ready_to_ship_through_monthly_followup():
    ready = {"id": "1", "properties": {"pipeline": "82088336", "dealstage": "1349181552"}}
    install = {"id": "2", "properties": {"pipeline": "82088336", "dealstage": "1349179276"}}
    monthly = {"id": "3", "properties": {"pipeline": "82088336", "dealstage": "1349170959"}}
    completed = {"id": "4", "properties": {"pipeline": "82088336", "dealstage": "1349170960"}}
    pre_sale = {"id": "5", "properties": {"pipeline": "82088336", "dealstage": "154790192"}}

    assert _is_active_post_sale_deal(ready, _PIPELINES) is True
    assert _is_active_post_sale_deal(install, _PIPELINES) is True
    assert _is_active_post_sale_deal(monthly, _PIPELINES) is True
    assert _is_active_post_sale_deal(completed, _PIPELINES) is False
    assert _is_active_post_sale_deal(pre_sale, _PIPELINES) is False


def test_normalize_deal_includes_post_sale_fields_contacts_and_meetings():
    deal = {
        "id": "200",
        "properties": {
            "dealname": "Andes Mining CBM",
            "dealstage": "1349179276",
            "pipeline": "82088336",
            "hubspot_owner_id": "10",
            "onboarding_owner": "20",
            "notes_last_contacted": "2026-11-20T12:00:00Z",
            "hs_latest_meeting_activity": "2026-11-18T14:00:00Z",
            "hs_number_of_overdue_tasks": "3",
            "installation_date": "2026-12-01",
            "followup_date": "2026-12-15",
            "trial_start_date": "2026-11-01",
            "trial_end_date": "2027-01-30",
            "shipping_address": " Av. El Derby 250, Lima ",
        },
    }
    owners = {
        "10": {"name": "Sales Rep", "email": "sales@coldblock.ca"},
        "20": {"name": "Tech Trainer", "email": "tech@coldblock.ca"},
    }
    contacts = {
        "ct1": {
            "firstname": "Camila",
            "lastname": "Rojas",
            "email": "crojas@andes.pe",
            "phone": None,
            "mobilephone": "+51 999 000",
            "jobtitle": "Lab Manager",
        },
        "ct2": {"firstname": None, "lastname": None, "email": None, "phone": None},
    }
    meetings = {
        "m2": {
            "hs_meeting_title": "Operator Training",
            "hs_meeting_start_time": "2026-12-20T15:00:00Z",
            "hs_meeting_outcome": None,
        },
        "m1": {
            "hs_meeting_title": "Kickoff Call",
            "hs_meeting_start_time": None,
            "hs_timestamp": "2026-11-18T14:00:00Z",
            "hs_meeting_outcome": "COMPLETED",
        },
    }

    result = _normalize_deal(
        deal,
        _PIPELINES,
        [],
        [],
        {},
        {},
        None,
        owners,
        None,
        contact_ids=["ct1", "ct2"],
        meeting_ids=["m2", "m1"],
        contacts_by_id=contacts,
        meetings_by_id=meetings,
    )

    assert result["onboarding_owner"] == {"id": "20", "name": "Tech Trainer", "email": "tech@coldblock.ca"}
    assert result["last_contacted_date"] == "2026-11-20T12:00:00Z"
    assert result["last_meeting_date"] == "2026-11-18T14:00:00Z"
    assert result["overdue_tasks_count"] == 3
    assert result["installation_date"] == "2026-12-01"
    assert result["followup_date"] == "2026-12-15"
    assert result["trial_start_date"] == "2026-11-01"
    assert result["trial_end_date"] == "2027-01-30"
    assert result["shipping_address"] == "Av. El Derby 250, Lima"
    assert result["contacts"] == [
        {
            "id": "ct1",
            "name": "Camila Rojas",
            "email": "crojas@andes.pe",
            "phone": "+51 999 000",
            "job_title": "Lab Manager",
        }
    ]
    assert result["meetings"] == [
        {"id": "m1", "title": "Kickoff Call", "start_time": "2026-11-18T14:00:00Z", "outcome": "COMPLETED"},
        {"id": "m2", "title": "Operator Training", "start_time": "2026-12-20T15:00:00Z", "outcome": None},
    ]


def test_normalize_deal_post_sale_fields_default_cleanly_when_absent():
    deal = {"id": "201", "properties": {"dealstage": "1349181552", "pipeline": "82088336"}}
    result = _normalize_deal(deal, _PIPELINES, [], [], {}, {})
    assert result["onboarding_owner"] is None
    assert result["last_contacted_date"] is None
    assert result["last_meeting_date"] is None
    assert result["overdue_tasks_count"] == 0
    assert result["installation_date"] is None
    assert result["followup_date"] is None
    assert result["trial_start_date"] is None
    assert result["trial_end_date"] is None
    assert result["shipping_address"] is None
    assert result["contacts"] == []
    assert result["meetings"] == []


def test_is_pre_pipeline_deal_matches_only_pre_dialogue_and_deferred_stages():
    pipes = {
        "82088336": {
            "label": "Active Sales Pipeline",
            "stages": {
                "154790189": {"label": "Qualified Opportunity - uncontacted", "is_closed": False, "is_won": False, "order": 0},
                "1058413495": {"label": "Outreach Underway - attempting initial contact", "is_closed": False, "is_won": False, "order": 1},
                "1083976705": {"label": "Deferred Dialogue", "is_closed": False, "is_won": False, "order": 2},
                "154790191": {"label": "Active Dialogue", "is_closed": False, "is_won": False, "order": 3},
                "193013936": {"label": "Deferred Confirmed Interest", "is_closed": False, "is_won": False, "order": 4},
            },
        }
    }
    assert _is_pre_pipeline_deal({"properties": {"pipeline": "82088336", "dealstage": "154790189"}}, pipes) is True
    assert _is_pre_pipeline_deal({"properties": {"pipeline": "82088336", "dealstage": "1058413495"}}, pipes) is True
    assert _is_pre_pipeline_deal({"properties": {"pipeline": "82088336", "dealstage": "1083976705"}}, pipes) is True
    assert _is_pre_pipeline_deal({"properties": {"pipeline": "82088336", "dealstage": "193013936"}}, pipes) is True
    assert _is_pre_pipeline_deal({"properties": {"pipeline": "82088336", "dealstage": "154790191"}}, pipes) is False


def test_normalize_deal_includes_pre_pipeline_qualification_and_contact_enrichment():
    deal = {
        "id": "300",
        "properties": {
            "dealname": "Nordic Battery Inquiry",
            "dealstage": "154790192",
            "pipeline": "82088336",
            "ideal_customer_profile_tier": "tier_1",
            "customer_type": "Mid Commercial",
            "current_average_samples_per_day": "150",
            "hs_object_source": "AUTOMATION_PLATFORM",
            "hs_object_source_detail_1": "Create Deal from Website Form Submission",
            "hs_analytics_source": "ORGANIC_SEARCH",
        },
    }
    prop_labels = {"ideal_customer_profile_tier": {"tier_1": "Tier 1"}, "customer_type": {"Mid Commercial": "Mid Commercial"}}
    contact_labels = {
        "contact_source": {"SOCIAL_MEDIA": "Web Page Contact Us"},
        "ideal_customer_profile_tier": {"tier_1": "Tier 1"},
        "subsector_where_contact_is_active": {"Recycling / Black Mass": "Recycling / Black Mass"},
        "digestion_systems": {"Microwave": "Microwave"},
    }
    contacts = {
        "c1": {
            "firstname": "Astrid",
            "lastname": "Lindholm",
            "email": "alindholm@nordic.se",
            "jobtitle": "Lab Director",
            "country": "Sweden",
            "contact_source": "SOCIAL_MEDIA",
            "subsector_where_contact_is_active": "Recycling / Black Mass",
            "digestion_systems": "Microwave",
            "ideal_customer_profile_tier": "tier_1",
        }
    }
    result = _normalize_deal(
        deal,
        _PIPELINES,
        [],
        [],
        {},
        {},
        None,
        None,
        prop_labels,
        contact_ids=["c1"],
        contacts_by_id=contacts,
        contact_labels=contact_labels,
    )
    assert result["icp_tier"] == "Tier 1"
    assert result["samples_per_day"] == 150.0
    assert result["source_detail"] == "Create Deal from Website Form Submission"
    assert result["contact_enrichment"]["country"] == "Sweden"
    assert result["contact_enrichment"]["source"] == "Web Page Contact Us"
    assert result["contact_enrichment"]["subsectors"] == ["Recycling / Black Mass"]
    assert result["contact_enrichment"]["digestion_systems"] == ["Microwave"]


def test_normalize_qualified_lead_contact():
    row = {
        "id": "501",
        "properties": {
            "firstname": "Elena",
            "lastname": "Vance",
            "email": "evance@boreal.ca",
            "company": "Boreal Recycling",
            "country": "Canada",
            "hubspot_owner_id": "10",
            "contact_source": "CONFERENCE",
            "conference_name": "PDAC 2026",
            "lifecyclestage": "salesqualifiedlead",
            "hs_lead_status": "CONNECTED",
            "subsector_where_contact_is_active": "Recycling / Black Mass",
        },
    }
    owners = {"10": {"name": "Kathy Moffatt", "email": "kmoffatt@coldblock.ca"}}
    clabels = {
        "contact_source": {"CONFERENCE": "Conference"},
        "lifecyclestage": {"salesqualifiedlead": "Engaged Target"},
        "hs_lead_status": {"CONNECTED": "Meeting Booked/Connected"},
    }
    lead = _normalize_qualified_lead_contact(row, owners, clabels, is_engaged_target=True)
    assert lead["contact_id"] == "501"
    assert lead["name"] == "Elena Vance"
    assert lead["owner"]["name"] == "Kathy Moffatt"
    assert lead["source"] == "Conference"
    assert lead["conference"] == "PDAC 2026"
    assert lead["is_engaged_target"] is True
    assert lead["is_conference_lead"] is True
