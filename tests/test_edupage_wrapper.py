"""Regression tests for the EduPage session-expiration handling.

When the stored PHPSESSID is expired, ``Edupage.login()`` must surface an
``EdupageSessionExpired`` (not a generic ``UpdateFailed``) so the integration's
reauthentication flow is started. Covers the two real-world cases from
homeassistantedupage#70 / #95:

* ``LoginSession.reload_data()`` completes but the api reports ``is_logged_in is False``;
* ``LoginSession.reload_data()`` raises ``IndexError``.
"""

from unittest.mock import MagicMock, patch

import pytest
from edupage_api import LoginSession
from edupage_api.exceptions import NotParentException
from homeassistant.helpers.update_coordinator import UpdateFailed
from custom_components.homeassistantedupage.homeassistant_edupage import (
    Edupage,
    EdupageSessionExpired,
)


class _FakeHass:
    """Minimal hass whose async_add_executor_job runs the sync callable inline."""

    async def async_add_executor_job(self, func, *args, **kwargs):
        return func(*args, **kwargs)


def _wrapper(api):
    wrapper = Edupage(_FakeHass(), sessionid="sess")
    wrapper.api = api
    return wrapper


def test_pinned_api_exposes_session_loader():
    """The pinned edupage-api restores sessions through LoginSession."""
    assert callable(LoginSession.reload_data)


async def test_login_raises_session_expired_when_not_logged_in():
    """reload_data() completes but the session is still not logged in."""
    api = MagicMock()
    api.is_logged_in = False

    with patch(
        "custom_components.homeassistantedupage.homeassistant_edupage.LoginSession",
        return_value=MagicMock(),
    ):
        with pytest.raises(EdupageSessionExpired):
            await _wrapper(api).login("user", "mshviezdoslavova1", "sess")


async def test_login_raises_session_expired_on_index_error():
    """reload_data() raises IndexError (expired session, homeassistantedupage#70)."""
    api = MagicMock()
    api.is_logged_in = True
    login_mock = MagicMock()
    login_mock.reload_data.side_effect = IndexError("list index out of range")

    with patch(
        "custom_components.homeassistantedupage.homeassistant_edupage.LoginSession",
        return_value=login_mock,
    ):
        with pytest.raises(EdupageSessionExpired):
            await _wrapper(api).login("user", "mshviezdoslavova1", "sess")


async def test_login_returns_true_on_valid_session():
    """A healthy reloaded session logs in successfully."""
    api = MagicMock()
    api.is_logged_in = True

    with patch(
        "custom_components.homeassistantedupage.homeassistant_edupage.LoginSession",
        return_value=MagicMock(),
    ):
        result = await _wrapper(api).login("user", "mshviezdoslavova1", "sess")
    assert result is True


async def test_get_meals_returns_none_on_index_error():
    """Empty meal data represented by IndexError is treated as unavailable."""
    api = MagicMock()
    api.get_meals.side_effect = IndexError("list index out of range")

    result = await _wrapper(api).get_meals("2026-09-04")

    assert result is None


async def test_get_meals_returns_none_on_attribute_error():
    """Unsupported meal data represented by AttributeError is treated as unavailable."""
    api = MagicMock()
    api.get_meals.side_effect = AttributeError(
        "'list' object has no attribute 'keys'"
    )

    result = await _wrapper(api).get_meals("2026-09-04")

    assert result is None


async def test_get_meals_raises_update_failed_on_unexpected_error():
    """Unexpected meal API failures remain visible to the coordinator."""
    api = MagicMock()
    api.get_meals.side_effect = RuntimeError("connection failed")

    with pytest.raises(UpdateFailed, match="connection failed"):
        await _wrapper(api).get_meals("2026-09-04")


# ---------------------------------------------------------------------------
# Wrapper methods must surface API failures as UpdateFailed
# ---------------------------------------------------------------------------


async def test_get_grades_raises_update_failed_on_api_error():
    api = MagicMock()
    api.get_grades.side_effect = RuntimeError("non-numeric grade")
    with pytest.raises(UpdateFailed, match="get_grades"):
        await _wrapper(api).get_grades()


async def test_get_subjects_raises_update_failed_on_api_error():
    api = MagicMock()
    api.get_subjects.side_effect = IndexError("empty subjects")
    with pytest.raises(UpdateFailed, match="get_subjects"):
        await _wrapper(api).get_subjects()


async def test_get_notifications_raises_update_failed_on_api_error():
    api = MagicMock()
    api.get_notifications.side_effect = AttributeError("missing field")
    with pytest.raises(UpdateFailed, match="get_notifications"):
        await _wrapper(api).get_notifications()


async def test_switch_to_child_uses_student_person_id():
    api = MagicMock()
    wrapper = _wrapper(api)
    student = type("Student", (), {"person_id": 42})()

    switched = await wrapper.switch_to_child(student)

    api.switch_to_child.assert_called_once_with(42)
    assert switched is True


async def test_switch_to_child_is_noop_for_non_parent_accounts():
    api = MagicMock()
    api.switch_to_child.side_effect = NotParentException()

    switched = await _wrapper(api).switch_to_child(42)

    assert switched is False

async def test_school_work_does_not_read_an_unverified_pupil():
    from datetime import date
    from types import SimpleNamespace
    api = MagicMock()
    api.subdomain = "test-school"
    api.get_selected_child.return_value = SimpleNamespace(person_id=12, subdomain="test-school")
    wrapper = _wrapper(api)
    with pytest.raises(UpdateFailed, match="pupil"):
        await wrapper.get_school_work(42, date(2026, 12, 12), date(2026, 12, 26))
    api.get_homework.assert_not_called()


async def test_school_work_uses_the_bounded_range_for_verified_pupil():
    from datetime import date
    from types import SimpleNamespace
    api = MagicMock()
    api.subdomain = "test-school"
    api.get_selected_child.return_value = SimpleNamespace(person_id=42, subdomain="test-school")
    api.get_homework.return_value = []
    start, end = date(2026, 12, 12), date(2026, 12, 26)
    assert await _wrapper(api).get_school_work(42, start, end) == []
    api.get_homework.assert_called_once_with(start, end)


async def test_text_assessments_never_read_another_pupils_context():
    from types import SimpleNamespace
    api = MagicMock()
    api.subdomain = "test-school"
    api.get_selected_child.return_value = SimpleNamespace(person_id=99, subdomain="test-school")
    wrapper = _wrapper(api)
    with pytest.raises(UpdateFailed):
        await wrapper.get_text_assessments(42)
    api.get_text_grades.assert_not_called()
    api.get_selected_child.return_value.person_id = 42
    await wrapper.get_text_assessments(42)
    api.get_text_grades.assert_called_once_with()


async def test_official_totals_target_latest_non_future_day_and_requested_pupil():
    from datetime import date
    api = MagicMock()
    api.get_days_with_available_attendance.return_value = [
        date(2026, 12, 31), date(2026, 12, 10), date(2026, 12, 11),
    ]
    latest, _ = await _wrapper(api).get_latest_attendance_totals(42, date(2026, 12, 12))
    assert latest == date(2026, 12, 11)
    api.get_days_with_available_attendance.assert_called_once_with("Student42")
    api.get_attendance_statistics.assert_called_once_with(latest, "Student42")


async def test_historical_canteen_pages_are_reused_without_caching_live_days():
    from datetime import date
    api = MagicMock()
    api.get_meals.return_value = object()
    wrapper = _wrapper(api)
    old_day, current = date(2026, 12, 8), date(2026, 12, 10)
    await wrapper.get_meals(old_day, cache_past=True)
    await wrapper.get_meals(old_day, cache_past=True)
    await wrapper.get_meals(current)
    await wrapper.get_meals(current)
    assert [call.args[0] for call in api.get_meals.call_args_list] == [old_day, current, current]
