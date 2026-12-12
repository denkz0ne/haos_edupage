"""Compact, read-only projections of school data for Home Assistant."""

from datetime import date, timedelta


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
