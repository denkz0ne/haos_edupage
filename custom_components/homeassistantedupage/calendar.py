import logging
from datetime import date, datetime, time, timedelta
from typing import Any, Optional

from homeassistant.components.calendar import CalendarEntity, CalendarEvent
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from .assignment_helpers import event_matches_student
from .const import CONF_STUDENT_ID, CONF_STUDENT_NAME, DOMAIN
from .entity_helpers import compact_entity_name, student_device_info
from .event import _event_type_value
from zoneinfo import ZoneInfo
from edupage_api.timetables import Lesson
from edupage_api.lunches import Meal

_LOGGER = logging.getLogger("custom_components.homeassistant_edupage")

_MEAL_TYPE_LABELS = {
    "SNACK": "Desiata",
    "LUNCH": "Obed",
    "AFTERNOON_SNACK": "Olovrant",
}


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    """Set up EduPage calendar entities."""
    _LOGGER.debug("CALENDAR called async_setup_entry")

    coordinator = hass.data[DOMAIN][entry.entry_id]

    calendars = []

    edupage_calendar = EdupageCalendar(coordinator, entry.data)
    calendars.append(edupage_calendar)

    edupage_canteen_calendar = EdupageCanteenCalendar(coordinator, entry.data)
    calendars.append(edupage_canteen_calendar)

    edupage_assignments_calendar = EduPageAssignmentsCalendar(
        coordinator, entry.data
    )
    calendars.append(edupage_assignments_calendar)

    async_add_entities(calendars)

    _LOGGER.debug("CALENDAR async_setup_entry finished.")


class EdupageCalendar(CoordinatorEntity, CalendarEntity):
    """Representation of an EduPage timetable calendar entity."""

    def __init__(self, coordinator, data):
        super().__init__(coordinator)
        self._data = data
        self._events = []
        student = coordinator.data.get("student", {}) if coordinator.data else {}
        self._student_id = student.get("id", data.get(CONF_STUDENT_ID, "unknown"))
        self._student_name = student.get("name") or data.get(
            CONF_STUDENT_NAME, "Neznámy žiak"
        )
        self._attr_name = compact_entity_name(self._student_name, "Rozvrh")
        self._attr_device_info = student_device_info(
            self._student_id, self._student_name
        )

    @property
    def unique_id(self):
        """Return a unique ID for this calendar."""
        return f"edupage_calendar_{self._student_id}"

    @property
    def name(self):
        """Return the name of the calendar."""
        return compact_entity_name(self._student_name, "Rozvrh")

    @property
    def available(self) -> bool:
        """Return True if the calendar is available."""
        return True

    @property
    def event(self):
        """Return the next upcoming event or None if no event exists."""
        return self.find_lesson_now_or_next_across_days()

    async def async_get_events(self, hass, start_date: datetime, end_date: datetime):
        """Return events in a specific date range."""
        events = []

        timetable = self.coordinator.data.get("timetable", {})
        timetable_canceled = self.coordinator.data.get("cancelled_lessons", {})

        if not timetable:
            _LOGGER.warning("CALENDAR Timetable data is missing.")
            return events

        current_date = start_date.date()
        while current_date <= end_date.date():
            events.extend(self.get_events(timetable, current_date))
            events.extend(self.get_events(timetable_canceled, current_date))
            current_date += timedelta(days=1)

        return events

    def get_events(self, timetable, current_date):
        events = []
        day_timetable = timetable.get(current_date)
        if day_timetable:
            for lesson in day_timetable:
                events.append(
                    self.map_lesson_to_calender_event(lesson, current_date)
                )
        return events

    def map_lesson_to_calender_event(self, lesson: Lesson, day: date) -> CalendarEvent:
        teacher_names = [teacher.name for teacher in lesson.teachers] if lesson.teachers else []
        teachers = ", ".join(teacher_names) if teacher_names else "Neznámy učiteľ"
        description = f"Vyučujúci: {teachers}"
        if lesson.classes:
            class_names = ", ".join(
                dict.fromkeys(
                    str(getattr(item, "short", None) or getattr(item, "name", ""))
                    for item in lesson.classes
                    if getattr(item, "short", None) or getattr(item, "name", None)
                )
            )
            if class_names:
                description += f"\nTriedy/skupiny: {class_names}"
        if lesson.groups:
            group_names = ", ".join(str(group) for group in lesson.groups if group)
            if group_names:
                description += f"\nSkupina: {group_names}"
        room = None
        if lesson.classrooms:
            room = lesson.classrooms[0].name
            description += f"\nUčebňa: {room}"
        substitution = self._substitution_for_lesson(lesson, day)
        if substitution is not None:
            substitute_title = str(getattr(substitution, "title", "") or "").strip()
            if substitute_title:
                description += f"\nSuplovanie: {substitute_title}"
            if teacher_names:
                description += f"\nUčiteľ/ka podľa rozvrhu: {', '.join(teacher_names)}"
        local_tz = ZoneInfo(self.hass.config.time_zone)
        start_time = datetime.combine(day, lesson.start_time).astimezone(local_tz)
        end_time = datetime.combine(day, lesson.end_time).astimezone(local_tz)
        if lesson.subject:
            subject_id = getattr(lesson.subject, "subject_id", None)
            if isinstance(subject_id, int):
                description += f"\nEduPage Subject ID: {subject_id}"
            lesson_subject = (
                getattr(lesson.subject, "short", None) or lesson.subject.name
            )
        else:
            lesson_subject = "Neznámy predmet"
        period = getattr(lesson, "period", None)
        if type(period) is int and period >= 0:
            description += f"\nEduPage Period: {period}"
        lesson_subject_prefix = "[Odpadlo] " if lesson.is_cancelled else ""

        cal_event = CalendarEvent(
            start=start_time,
            end=end_time,
            summary=lesson_subject_prefix + lesson_subject,
            description=description,
            location=room,
        )
        return cal_event

    def _substitution_for_lesson(self, lesson: Lesson, day: date):
        """Return the API substitution matching this class, date, and period."""
        data = self.coordinator.data or {}
        if data.get("timetable_change_date") != day:
            return None

        period = getattr(lesson, "period", None)
        if period is None:
            return None

        def normalize_class(value):
            return "".join(char for char in str(value or "").casefold() if char.isalnum())

        lesson_classes = {
            normalize_class(getattr(item, "short", None) or getattr(item, "name", None))
            for item in (getattr(lesson, "classes", None) or [])
        }
        student_classes = {
            normalize_class(value)
            for value in data.get("student", {}).get("class_names", [])
        }
        for change in data.get("timetable_changes", []) or []:
            change_class = normalize_class(getattr(change, "change_class", None))
            if not change_class:
                continue
            if lesson_classes and change_class not in lesson_classes:
                continue
            if student_classes and change_class not in student_classes:
                continue
            change_period = getattr(change, "lesson_n", None)
            affected_periods = (
                change_period
                if isinstance(change_period, (tuple, list))
                else (change_period,)
            )
            if period in affected_periods:
                return change
        return None

    def find_lesson_now_or_next_across_days(self) -> Optional[CalendarEvent]:
        lessons_by_day = self.coordinator.data.get("timetable", {})
        current_time = datetime.now().time()
        current_day = datetime.now().date()

        # Step 1: look for a lesson currently in progress.
        lessons_today = lessons_by_day.get(current_day, [])
        current_lesson = next(
            (
                lesson
                for lesson in lessons_today
                if lesson.start_time <= current_time <= lesson.end_time
            ),
            None,
        )
        if current_lesson:
            return self.map_lesson_to_calender_event(current_lesson, current_day)

        # Step 2: find the next lesson today or on a future day.
        # Compare full datetimes (day + start_time) so a lesson today at 10:00
        # is always selected ahead of a lesson tomorrow at 08:00.
        next_lesson_day = None
        next_lesson = None
        next_lesson_start = None
        for day, lessons in sorted(lessons_by_day.items(), key=lambda x: x[0]):
            if day < current_day:
                continue
            future_lessons = [
                lesson
                for lesson in lessons
                if day > current_day or lesson.start_time > current_time
            ]
            if not future_lessons:
                continue
            candidate_start = min(
                (datetime.combine(day, lesson.start_time) for lesson in future_lessons)
            )
            if next_lesson_start is None or candidate_start < next_lesson_start:
                next_lesson_start = candidate_start
                next_lesson = next(
                    lesson
                    for lesson in future_lessons
                    if datetime.combine(day, lesson.start_time) == candidate_start
                )
                next_lesson_day = day

        if next_lesson and next_lesson_day:
            return self.map_lesson_to_calender_event(next_lesson, next_lesson_day)

        return None


class EdupageCanteenCalendar(CoordinatorEntity, CalendarEntity):
    """Representation of an EduPage canteen calendar entity."""

    def __init__(self, coordinator, data):
        super().__init__(coordinator)
        self._data = data
        self._events = []
        student = coordinator.data.get("student", {}) if coordinator.data else {}
        self._student_id = student.get("id", data.get(CONF_STUDENT_ID, "unknown"))
        self._student_name = student.get("name") or data.get(
            CONF_STUDENT_NAME, "Neznámy žiak"
        )
        self._attr_name = compact_entity_name(self._student_name, "Jedálny lístok")
        self._attr_device_info = student_device_info(
            self._student_id, self._student_name
        )

    @property
    def unique_id(self):
        """Return a unique ID for this calendar."""
        return f"edupage_canteen_calendar_{self._student_id}"

    @property
    def name(self):
        """Return the name of the calendar."""
        return compact_entity_name(self._student_name, "Jedálny lístok")

    @property
    def available(self) -> bool:
        """Return True if the calendar is available."""
        return True

    @property
    def event(self):
        """Return the next upcoming meal event or None if none exists."""
        return self.find_meal_now_or_next_across_days()

    async def async_get_events(self, hass, start_date: datetime, end_date: datetime):
        """Return canteen meal events in a specific date range."""
        events = []

        canteen_menu = self.coordinator.data.get("canteen_menu", {})

        if not canteen_menu:
            _LOGGER.warning("CALENDAR Canteen menu data is missing.")
            return events

        current_date = start_date.date()
        while current_date <= end_date.date():
            events.extend(self.get_events(canteen_menu, current_date))
            current_date += timedelta(days=1)

        return events

    def get_events(self, canteen_menu, current_date):
        events = []
        daily_menu = canteen_menu.get(current_date)
        if daily_menu:
            for meal in daily_menu:
                events.append(self.map_meal_to_calender_event(meal, current_date))
        return events

    def map_meal_to_calender_event(self, meal: Meal, day: date) -> Optional[CalendarEvent]:
        local_tz = ZoneInfo(self.hass.config.time_zone)
        if meal.served_from is None or meal.served_to is None:
            # No serving window exposed by EduPage; show an all-event-day slot.
            start_time = datetime.combine(day, datetime.min.time()).astimezone(local_tz)
            end_time = start_time + timedelta(days=1)
        else:
            start_time = datetime.combine(day, meal.served_from.time()).astimezone(local_tz)
            end_time = datetime.combine(day, meal.served_to.time()).astimezone(local_tz)
            if end_time <= start_time:
                end_time = end_time + timedelta(days=1)

        summary = _MEAL_TYPE_LABELS.get(
            meal.meal_type.name,
            meal.meal_type.name.replace("_", " ").capitalize(),
        )
        description = meal.title

        return CalendarEvent(
            start=start_time,
            end=end_time,
            summary=summary,
            description=description,
        )

    def find_meal_now_or_next_across_days(self) -> Optional[CalendarEvent]:
        canteen_menu = self.coordinator.data.get("canteen_menu", {})
        now = datetime.now()
        today = now.date()

        # Each entry is (day, meal, start_datetime_or_None, end_datetime_or_None).
        # All values are datetimes (or None) so they can be compared against
        # ``now`` without mixing ``datetime.time`` and ``datetime.datetime``.
        meals_by_time = []
        for day, meals in canteen_menu.items():
            for meal in meals:
                if day < today:
                    continue
                if meal.served_from is None:
                    # No serving window exposed by EduPage: the meal occupies
                    # the whole day (midnight -> next midnight).
                    start_dt = datetime.combine(day, datetime.min.time())
                    end_dt = start_dt + timedelta(days=1)
                    meals_by_time.append((day, meal, start_dt, end_dt))
                    continue
                start_dt = datetime.combine(day, meal.served_from.time())
                end_dt = (
                    datetime.combine(day, meal.served_to.time())
                    if meal.served_to
                    else None
                )
                meals_by_time.append((day, meal, start_dt, end_dt))

        # A meal currently being served is the "event" right now.
        for day, meal, start_dt, end_dt in meals_by_time:
            if day == today and start_dt is not None and end_dt is not None:
                if start_dt <= now <= end_dt:
                    return self.map_meal_to_calender_event(meal, day)

        # Otherwise the next future meal.
        next_meal = None
        next_day = None
        next_start = None
        for day, meal, start_dt, end_dt in meals_by_time:
            candidate = start_dt or datetime.combine(day, datetime.min.time())
            if candidate > now:
                if next_start is None or candidate < next_start:
                    next_start = candidate
                    next_meal = meal
                    next_day = day

        if next_meal and next_day:
            return self.map_meal_to_calender_event(next_meal, next_day)

        return None


_HOMEWORK_TYPE = "homework"
_EXAM_TYPES = {
    "bexam",
    "oexam",
    "rexam",
    "pexam",
    "sexam",
    "testing",
    "testpridelenie",
}


def _parse_notification_date(value: Any) -> date | None:
    """Parse the date portion of an EduPage notification deadline."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if not value:
        return None
    try:
        return date.fromisoformat(str(value).strip()[:10])
    except (TypeError, ValueError):
        return None


class EduPageAssignmentsCalendar(CoordinatorEntity, CalendarEntity):
    """Expose homework deadlines and exams as an EduPage calendar."""

    def __init__(self, coordinator, data):
        """Initialize the assignments calendar."""
        super().__init__(coordinator)
        self._data = data
        student = coordinator.data.get("student", {}) if coordinator.data else {}
        self._student_id = student.get("id", data.get(CONF_STUDENT_ID, "unknown"))
        self._student_name = student.get("name") or data.get(
            CONF_STUDENT_NAME, "Neznámy žiak"
        )
        self._student_class_names = student.get("class_names", [])
        self._attr_name = compact_entity_name(self._student_name, "DÚ a písomky")
        self._attr_unique_id = f"edupage_assignments_{self._student_id}"
        self._attr_device_info = student_device_info(
            self._student_id, self._student_name
        )

    @property
    def available(self) -> bool:
        """Return True because an empty assignments calendar is valid."""
        return True

    def _subject_name(self, subject_id: Any) -> str | None:
        """Resolve a subject ID through the coordinator's subject list."""
        if subject_id is None or not self.coordinator.data:
            return None
        for subject in self.coordinator.data.get("subjects", []) or []:
            if str(getattr(subject, "subject_id", "")) == str(subject_id):
                return getattr(subject, "name", None)
        return None

    def _map_notification(self, notification: Any) -> CalendarEvent | None:
        """Map a supported EduPage notification to an all-day event."""
        raw_type = _event_type_value(notification)
        if raw_type != _HOMEWORK_TYPE and raw_type not in _EXAM_TYPES:
            return None
        if not event_matches_student(
            notification,
            self._student_id,
            self._student_name,
            self._student_class_names,
        ):
            return None

        additional_data = getattr(notification, "additional_data", None) or {}
        event_date = _parse_notification_date(additional_data.get("date"))
        if event_date is None:
            return None

        subject = self._subject_name(additional_data.get("predmetid"))
        text = str(getattr(notification, "text", None) or "Úloha")
        author = getattr(notification, "author", None)
        author_name = getattr(author, "name", None) or author

        kind = "DÚ" if raw_type == _HOMEWORK_TYPE else "Písomka/skúšanie"
        completed = raw_type == _HOMEWORK_TYPE and bool(
            getattr(notification, "is_done", False)
        )
        summary_parts = []
        if completed:
            summary_parts.append("[Splnené]")
        summary_parts.append(f"[{kind}]")
        if subject:
            summary_parts.append(f"{subject}:")
        summary_parts.append(text)

        description_parts = [f"Typ: {kind}"]
        if subject:
            description_parts.append(f"Predmet: {subject}")
        if author_name:
            description_parts.append(f"Zadal: {author_name}")

        return CalendarEvent(
            start=event_date,
            end=event_date + timedelta(days=1),
            summary=" ".join(summary_parts),
            description="\n".join(description_parts),
        )

    def _calendar_events(self) -> list[CalendarEvent]:
        """Return all supported dated notifications in stable order."""
        if not self.coordinator.data:
            return []
        events = [
            event
            for notification in self.coordinator.data.get("notifications", []) or []
            if (event := self._map_notification(notification)) is not None
        ]
        return sorted(events, key=lambda event: (event.start, event.summary))

    @property
    def event(self) -> CalendarEvent | None:
        """Return today's or the next assignment or exam."""
        today = datetime.now(ZoneInfo(self.hass.config.time_zone)).date()
        return next(
            (event for event in self._calendar_events() if event.end > today),
            None,
        )

    async def async_get_events(
        self, hass, start_date: datetime, end_date: datetime
    ) -> list[CalendarEvent]:
        """Return assignments and exams overlapping the requested range."""
        start_day = start_date.date()
        end_day = end_date.date()
        if end_date.time() != time.min:
            end_day += timedelta(days=1)
        return [
            event
            for event in self._calendar_events()
            if event.end > start_day and event.start < end_day
        ]
