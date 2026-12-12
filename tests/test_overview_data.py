"""Regression tests for the new, read-only EduPage entities."""
from datetime import date
from types import SimpleNamespace

from custom_components.homeassistantedupage.overview_data import summarize_attendance
from custom_components.homeassistantedupage.sensor import EduPageOverviewSensor


def test_attendance_summary_counts_records_and_never_exposes_excuse_notes():
    records = [
        SimpleNamespace(date=date(2026, 12, 10), presence="A", period=1, is_whole_day=False,
                        subject=SimpleNamespace(name="Math"), absence_type=SimpleNamespace(category="o"),
                        note="not for HA", excuse_note="not for HA either"),
        SimpleNamespace(date=date(2026, 12, 9), presence="L", period=2, is_whole_day=False),
        SimpleNamespace(date=date(2026, 10, 1), presence="A", period=1, is_whole_day=False),
    ]
    info = summarize_attendance(records, date(2026, 12, 12))
    assert info["absent_records"] == 1
    assert info["excused_records"] == 1
    assert info["late_records"] == 1
    assert "not for HA" not in repr(info)


def test_overview_entity_distinguishes_unavailable_events_from_confirmed_empty():
    c = SimpleNamespace(last_update_success=True, data={"school_work": [], "data_ok": {"school_work": True}})
    entity = EduPageOverviewSensor(c, 42, "Pupil", "school_work")
    assert entity.available and entity.native_value == 0
    c.data["data_ok"]["school_work"] = False
    assert entity.available is False


def test_sparse_arrivals_are_bounded_and_do_not_invent_departures():
    from datetime import datetime
    from custom_components.homeassistantedupage.overview_data import summarize_arrivals

    entries = {"2026-12-10": SimpleNamespace(
        date=date(2026, 12, 10), arrival=datetime(2026, 12, 10, 8, 5), departure=None,
    ), "2026-10-10": SimpleNamespace(date=date(2026, 10, 10), arrival=None, departure=None)}
    summary = summarize_arrivals(entries, date(2026, 12, 12))
    assert summary == {"count": 1, "items": [{"date": "2026-12-10", "arrival": "08:05", "departure": None}]}


def test_official_counts_are_not_replaced_with_zero_if_missing():
    from custom_components.homeassistantedupage.overview_data import summarize_attendance_totals

    raw = SimpleNamespace(total_lessons_absent=SimpleNamespace(count=None, excused=0, unexcused=None))
    summary = summarize_attendance_totals((date(2026, 12, 11), raw))
    assert summary["count"] is None
    assert summary["excused_lessons"] == 0
    assert summary["as_of"] == "2026-12-11"


def test_meal_pickups_only_include_matching_pupil_and_confirmed_collection():
    from datetime import datetime
    from custom_components.homeassistantedupage.overview_data import meal_pickup_stamps

    def event(kind, recipient, time):
        return SimpleNamespace(event_type=kind, recipient=recipient, timestamp=time)

    morning = datetime(2026, 12, 9, 11, 40)
    noon = datetime(2026, 12, 10, 12, 7)
    assert meal_pickup_stamps([
        event("strava_vydaj", "Test Pupil", morning),
        event("strava_vydaj", "Test Pupil", noon),
        event("strava_vydaj", "Test Pupil", noon),
        event("strava_vydaj", "Different Pupil", datetime(2026, 12, 11, 11, 10)),
        event("strava_vydaj", None, datetime(2026, 12, 11, 11, 11)),
        event("strava_kredit", "Test Pupil", datetime(2026, 12, 11, 11, 12)),
    ], 42, "Test Pupil") == ["2026-12-10T12:07:00", "2026-12-09T11:40:00"]
