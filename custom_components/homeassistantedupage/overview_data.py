"""Compact, read-only projections of school data for Home Assistant."""

from datetime import date, datetime, timedelta

from homeassistant.util import dt as dt_util

from .assignment_helpers import _normalize_name, event_recipient


def _code(value):
    return getattr(value, "value", value)


def summarize_attendance(records, today: date) -> dict:
    """Summarize records, not inferred lesson counts. Omit private note fields."""
    start = today - timedelta(days=29)
    counters = dict.fromkeys(
        ("absent_records", "excused_records", "unexcused_records", "late_records", "left_early_records"),
        0,
    )
    recent = []
    for row in records:
        day = row.date
        if not start <= day <= today:
            continue
        presence = _code(row.presence)
        category = _code(getattr(getattr(row, "absence_type", None), "category", None))
        if presence == "A":
            counters["absent_records"] += 1
            if category == "o":
                counters["excused_records"] += 1
            elif category == "n":
                counters["unexcused_records"] += 1
        elif presence == "L":
            counters["late_records"] += 1
        elif presence == "E":
            counters["left_early_records"] += 1
        else:
            continue
        recent.append({
            "date": day.isoformat(),
            "period": getattr(row, "period", None),
            "whole_day": bool(getattr(row, "is_whole_day", False)),
            "presence": presence,
            "absence_category": category,
            "subject": getattr(getattr(row, "subject", None), "name", None),
        })
    recent.sort(key=lambda row: (row["date"], row["period"] or 0), reverse=True)
    return {
        "from_date": start.isoformat(),
        "to_date": today.isoformat(),
        **counters,
        "recent_records": recent[:20],
    }


def summarize_arrivals(records, today: date) -> dict:
    """The attendance page supplies times on some days only."""
    start = today - timedelta(days=29)
    items = [
        {"date": row.date.isoformat(),
         "arrival": row.arrival.strftime("%H:%M") if row.arrival else None,
         "departure": row.departure.strftime("%H:%M") if row.departure else None}
        for row in records.values()
        if start <= row.date <= today and (row.arrival or row.departure)
    ]
    items.sort(key=lambda row: row["date"], reverse=True)
    return {"count": len(items), "items": items[:20]}


def summarize_attendance_totals(source) -> dict | None:
    """Copy the school's reported totals, without estimating missing values."""
    if source is None:
        return None
    day, stats = source
    missed = stats.total_lessons_absent
    return {
        "as_of": day.isoformat(),
        "count": missed.count,
        "excused_lessons": missed.excused,
        "unexcused_lessons": missed.unexcused,
    }


def summarize_text_assessments(records) -> dict:
    """Flatten the separate commendations feed, excluding internal identifiers."""
    items = [
        {"date": row.date.date().isoformat() if row.date else None,
         "text": (row.comment or "").strip()[:1000],
         "subject": row.subject_name,
         "kind": row.grade_type}
        for row in records
    ]
    items.sort(key=lambda row: row["date"] or "", reverse=True)
    return {"count": len(items), "items": items[:20]}

def meal_pickup_stamps(notifications, student_id, student_name) -> list[str]:
    """Report only pupil-addressed canteen collection events, not serving hours."""
    stamps = set()
    for event in notifications:
        stamp = getattr(event, "timestamp", None)
        if (
            _code(getattr(event, "event_type", None)) != "strava_vydaj"
            or not isinstance(stamp, datetime)
            or not _pickup_for_student(event, student_id, student_name)
        ):
            continue
        local = dt_util.as_local(stamp).replace(tzinfo=None) if stamp.tzinfo else stamp
        stamps.add(local.isoformat(timespec="seconds"))
    return sorted(stamps, reverse=True)[:62]

def _pickup_for_student(event, student_id, student_name) -> bool:
    recipient = getattr(event, "recipient", None)
    person_id = getattr(recipient, "person_id", None)
    if person_id is not None:
        return str(person_id) == str(student_id)
    name = event_recipient(event)
    return bool(name and student_name and _normalize_name(name) == _normalize_name(student_name))
