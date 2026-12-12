"""The custom WebSocket mapping must not bypass HA entity read policy."""
from types import SimpleNamespace
from unittest.mock import Mock

from custom_components.homeassistantedupage import panel
from custom_components.homeassistantedupage.const import DOMAIN


def test_panel_hides_unreadable_pupil_and_entity_ids(monkeypatch):
    entries = [
        SimpleNamespace(entry_id="a", data={"subdomain": "school"}, title="A"),
        SimpleNamespace(entry_id="b", data={"subdomain": "school"}, title="B"),
    ]
    hass = SimpleNamespace(
        config_entries=SimpleNamespace(async_entries=Mock(return_value=entries)),
        data={DOMAIN: {
            "a": SimpleNamespace(data={"student": {"name": "Pupil A"}}),
            "b": SimpleNamespace(data={"student": {"name": "Pupil B"}}),
        }},
    )
    mappings = {
        "a": {"todo": "todo.a", "timetable": "calendar.a", "subjects": [
            {"entity_id": "sensor.a1", "name": "Allowed"},
            {"entity_id": "sensor.a2", "name": "Denied"},
        ]},
        "b": {"todo": "todo.b", "subjects": []},
    }
    monkeypatch.setattr(panel, "_student_entities", lambda _, entry_id: mappings[entry_id])
    user = SimpleNamespace(permissions=SimpleNamespace(
        check_entity=lambda entity_id, _: entity_id in {"calendar.a", "sensor.a1"},
    ))

    result = panel.serialize_students(hass, user)

    assert [student["key"] for student in result] == ["a"]
    assert result[0]["entities"] == {
        "todo": None,
        "timetable": "calendar.a",
        "subjects": [{"entity_id": "sensor.a1", "name": "Allowed"}],
    }

def test_panel_only_shares_school_work_with_assignment_calendar_permission(monkeypatch):
    entry = SimpleNamespace(entry_id="a", data={}, title="A")
    hass = SimpleNamespace(
        config_entries=SimpleNamespace(async_entries=Mock(return_value=[entry])),
        data={DOMAIN: {"a": SimpleNamespace(data={
            "student": {"name": "Pupil A"},
            "school_work": [{"kind": "exam", "title": "Sample test", "date": "2026-12-14"}],
            "data_ok": {"school_work": True},
        })}},
    )
    monkeypatch.setattr(panel, "_student_entities", lambda *_: {
        "todo": "todo.a", "assignments": "calendar.a", "subjects": [],
    })
    user = SimpleNamespace(permissions=SimpleNamespace(
        check_entity=lambda entity_id, _: entity_id == "todo.a",
    ))
    assert "school_work" not in panel.serialize_students(hass, user)[0]
    user.permissions.check_entity = lambda *_: True
    assert panel.serialize_students(hass, user)[0]["school_work"]["items"][0]["kind"] == "exam"
