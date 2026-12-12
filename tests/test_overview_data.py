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
