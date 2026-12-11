"""Who receives the Monday task-report PDF, and whether this run may send it.

The recipient file is the contract. Matching looks at every assignee email on
the tasks, because one person can show up under a different address in HubSpot
and in Planner, but the message always goes to the address written in the file.
"""

import html
import json
from pathlib import Path

RECIPIENTS_PATH = Path(__file__).resolve().parents[1] / "config" / "weekly_report_recipients.json"

# The Monday job needs both halves. A Planner outage must not go out as a
# report that simply looks like the person had no Planner tasks.
_REQUIRED_SOURCES = ("hubspot", "planner")


def load_recipients(path: Path = RECIPIENTS_PATH) -> list[dict]:
    recipients = json.loads(path.read_text(encoding="utf-8"))
    cleaned = []
    for entry in recipients:
        email = str(entry.get("email") or "").strip()
        name = str(entry.get("name") or "").strip()
        if not email or not name:
            raise ValueError(f"Recipient entries need a name and an email: {entry!r}")
        cleaned.append({"name": name, "email": email})
    return cleaned


def select_recipients(recipients: list[dict], only: list[str]) -> tuple[list[dict], list[str]]:
    """Narrow the file to the requested addresses. Unknown addresses come back
    separately so a typo in --only fails instead of sending the wrong set."""
    if not only:
        return list(recipients), []
    wanted = [(email.strip(), email.strip().lower()) for email in only if email.strip()]
    by_email = {entry["email"].lower(): entry for entry in recipients}
    chosen = []
    missing = []
    seen: set[str] = set()
    for raw, key in wanted:
        if key in seen:
            continue
        seen.add(key)
        entry = by_email.get(key)
        if entry is None:
            missing.append(raw)
        else:
            chosen.append(entry)
    return chosen, missing


def _person_key(person: dict) -> str:
    email = (person.get("email") or "").strip().lower()
    return person.get("key") or email or f"id:{person.get('id')}"


def match_recipients(recipients: list[dict], tasks: list[dict]) -> tuple[list[dict], list[str]]:
    """Pair each recipient with the person key that owns one of their addresses.

    The returned email is the one from the recipient file, not whichever
    address happened to be stored on the roster row.
    """
    key_by_email: dict[str, str] = {}
    for task in tasks:
        for person in task.get("assigned_to") or []:
            email = (person.get("email") or "").strip().lower()
            if email:
                key_by_email[email] = _person_key(person)

    matched = []
    missing = []
    for entry in recipients:
        email = entry["email"].strip().lower()
        key = key_by_email.get(email)
        if not key:
            missing.append(entry["email"])
            continue
        matched.append({"name": entry["name"], "email": entry["email"], "key": key})
    return matched, missing


def source_errors(sources: dict) -> list[str]:
    errors = []
    for name in _REQUIRED_SOURCES:
        info = sources.get(name) or {}
        if info.get("ok") is True:
            continue
        reason = info.get("reason") or "unavailable"
        errors.append(f"{name}: {reason}")
    return errors


def _task_count(count: int) -> str:
    return "1 task" if count == 1 else f"{count} tasks"


def report_email(item: dict) -> tuple[str, str]:
    """Subject and HTML body for one person's PDF. The numbers match the report."""
    name = str(item.get("name") or "").strip()
    first = html.escape(name.split()[0] if name else "there")
    counts = item.get("counts") or {}
    done = int(counts.get("done") or 0)
    overdue = int(counts.get("overdue") or 0)
    due = int(counts.get("due_next_week") or 0)
    older = int(item.get("olderOverdue") or 0)
    undated = int(item.get("noDueDate") or 0)

    notes = []
    if older:
        verb = "is" if older == 1 else "are"
        notes.append(f"{_task_count(older)} {verb} still open from before this window")
    if undated:
        verb = "has" if undated == 1 else "have"
        notes.append(f"{_task_count(undated)} {verb} no due date")
    extra = ""
    if notes:
        joined = ", and ".join(notes)
        extra = (
            f'<p style="margin:18px 0 0;font-size:14px;line-height:1.55;color:#475569;">'
            f"{joined[:1].upper()}{joined[1:]}. "
            f"{'That is' if len(notes) == 1 else 'Those are'} noted in the attached PDF."
            f"</p>"
        )

    def cell(value: int, label: str, detail: str, color: str) -> str:
        return (
            '<td width="33%" style="width:33%;padding:8px;vertical-align:top;">'
            '<div style="border:1px solid #e2e8f0;border-radius:10px;padding:14px 12px;text-align:center;">'
            f'<div style="font-size:26px;font-weight:650;line-height:1;color:{color};">{value}</div>'
            f'<div style="margin-top:8px;font-size:13px;font-weight:600;color:#0f172a;">{label}</div>'
            f'<div style="margin-top:2px;font-size:12px;color:#64748b;">{detail}</div>'
            "</div></td>"
        )

    body = f"""\
<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#f4f6f8;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;">
    <tr><td align="center" style="padding:24px 12px;">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:560px;max-width:560px;background:#ffffff;border-radius:12px;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#0f172a;">
        <tr>
          <td style="background:#0f172a;padding:22px 28px;border-radius:12px 12px 0 0;">
            <div style="font-size:12px;letter-spacing:0.16em;text-transform:uppercase;color:#94a3b8;">ColdBlock</div>
            <div style="margin-top:6px;font-size:22px;font-weight:600;color:#ffffff;">Weekly task report</div>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 28px 8px;">
            <p style="margin:0 0 12px;font-size:16px;">Hi {first},</p>
            <p style="margin:0;font-size:15px;line-height:1.55;color:#334155;">
              Your report for the last 7 days is attached. It lists the tasks assigned to you
              in HubSpot and Planner. Automated reminders are left out.
            </p>
          </td>
        </tr>
        <tr>
          <td style="padding:8px 20px 4px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              <tr>
                {cell(done, "Completed", "last 7 days", "#047857")}
                {cell(overdue, "Overdue", "still open", "#b91c1c")}
                {cell(due, "Coming up", "this week &amp; next 7 days", "#0369a1")}
              </tr>
            </table>
            {extra}
          </td>
        </tr>
        <tr>
          <td style="padding:8px 28px 26px;">
            <p style="margin:16px 0 0;font-size:14px;line-height:1.55;color:#334155;">
              Open the PDF for the task list, sorted by importance.
            </p>
            <p style="margin:22px 0 0;font-size:14px;line-height:1.5;color:#64748b;">
              ColdBlock Intelligence
            </p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
"""
    subject = f"Your ColdBlock task report — {name}" if name else "Your ColdBlock task report"
    return subject, body


def report_tasks(report: dict) -> list[dict]:
    tasks: list[dict] = []
    for key in ("done", "overdue", "due_next_week"):
        tasks.extend((report.get("buckets") or {}).get(key) or [])
    tasks.extend(report.get("later") or [])
    tasks.extend(report.get("no_due_date") or [])
    return tasks
