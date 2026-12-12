import logging
import asyncio
from datetime import datetime, timedelta
from weakref import WeakValueDictionary

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_USERNAME
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.util import dt as dt_util
from homeassistant.helpers import (
    config_validation as cv,
    device_registry as dr,
    entity_registry as er,
)
import voluptuous as vol
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .homeassistant_edupage import Edupage, EdupageSessionExpired
from .entity_helpers import student_device_info
from .overview_data import (
    summarize_arrivals,
    summarize_attendance,
    summarize_attendance_totals,
    summarize_text_assessments,
)
from edupage_api.lunches import MealType
from edupage_api.grades import Term
from .const import (
    DOMAIN,
    CONF_PHPSESSID,
    CONF_SUBDOMAIN,
    CONF_STUDENT_ID,
    CONF_STUDENT_NAME,
)

_LOGGER = logging.getLogger("custom_components.homeassistant_edupage")

async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    """Set up the integration (config-entry only)."""
    _LOGGER.debug("INIT called async_setup")
    return True


async def _collect_data(edupage, student, student_name):
    """Gather all EduPage data sections for a student.

    Each optional data source is fetched independently. A failure in one
    source (e.g. a ``get_grades()`` crash) must not discard the rest of the
    data; the failed section falls back to an empty list so timetable,
    calendar, meals and substitution data are still returned.

    Per-section freshness is recorded in the returned ``data_ok`` mapping so
    sensors can tell whether their own source data was actually refreshed this
    poll (rather than inferring it from ``coordinator.last_update_success``,
    which stays ``True`` when only one section fails).
    """
    data_ok = {}
    student_data = {"id": student.person_id, "name": student_name}
    if (class_id := getattr(student, "class_id", None)) is not None:
        student_data["class_id"] = class_id
        try:
            classes = await edupage.get_classes()
            student_class = next(
                (
                    item
                    for item in classes or []
                    if str(getattr(item, "class_id", "")) == str(class_id)
                ),
                None,
            )
            if student_class is not None:
                student_data["class_names"] = list(
                    dict.fromkeys(
                        value
                        for value in (
                            getattr(student_class, "short", None),
                            getattr(student_class, "name", None),
                        )
                        if value
                    )
                )
        except Exception as e:  # noqa: BLE001
            _LOGGER.warning("get_classes failed: %s", e)

    try:
        grades = await edupage.get_grades()
        data_ok["grades"] = True
    except Exception as e:  # noqa: BLE001
        _LOGGER.warning("get_grades failed: %s", e)
        grades = []
        data_ok["grades"] = False

    try:
        subjects = await edupage.get_subjects()
        data_ok["subjects"] = True
    except Exception as e:  # noqa: BLE001
        _LOGGER.warning("get_subjects failed: %s", e)
        subjects = []
        data_ok["subjects"] = False

    try:
        notifications = await edupage.get_notifications()
        data_ok["notifications"] = True
    except Exception as e:  # noqa: BLE001
        _LOGGER.warning("get_notifications failed: %s", e)
        notifications = []
        data_ok["notifications"] = False

    today = datetime.now().date()

    # Keep Monday's lessons when the coordinator refreshes mid-week so the
    # weekly sidebar timetable can render a complete Monday–Friday grid.
    timetable_start = today - timedelta(days=today.weekday())
    timetable_data = {}
    timetable_data_canceled = {}
    timetable_ok = False
    timetable_failed = False
    for offset in range(14):
        current_date = timetable_start + timedelta(days=offset)
        try:
            timetable = await edupage.get_timetable(
                student, current_date
            )
        except Exception as e:  # noqa: BLE001
            _LOGGER.warning(
                "Failed to fetch timetable data for %s: %s",
                current_date,
                e,
            )
            timetable_failed = True
            continue
        timetable_ok = True
        lessons_to_add = []
        canceled_lessons = []
        if timetable is not None:
            for lesson in timetable:
                if not lesson.is_cancelled:
                    lessons_to_add.append(lesson)
                else:
                    canceled_lessons.append(lesson)
        if lessons_to_add:
            timetable_data[current_date] = lessons_to_add
        if canceled_lessons:
            timetable_data_canceled[current_date] = canceled_lessons
    # Some child records omit their class label and get_classes() can fail to
    # resolve the matching object. Recover it from the child-targeted timetable
    # before filtering class-recipient assignments and messages.
    if not student_data.get("class_names") and student_data.get("class_id") is not None:
        for day_lessons in timetable_data.values():
            for lesson in day_lessons:
                matching_class = next(
                    (
                        item
                        for item in getattr(lesson, "classes", []) or []
                        if str(getattr(item, "class_id", ""))
                        == str(student_data["class_id"])
                    ),
                    None,
                )
                if matching_class is not None:
                    names = [
                        value
                        for value in (
                            getattr(matching_class, "short", None),
                            getattr(matching_class, "name", None),
                        )
                        if value
                    ]
                    if names:
                        student_data["class_names"] = list(dict.fromkeys(names))
                        break
            if student_data.get("class_names"):
                break
    data_ok["timetable"] = timetable_ok
    data_ok["timetable_partial"] = timetable_ok and timetable_failed

    canteen_menu_data = {}
    canteen_ok = False
    for offset in range(-today.weekday(), 14):
        current_date = today + timedelta(days=offset)
        if offset < 0 and current_date.weekday() > 4:
            continue
        try:
            meals = await (
                edupage.get_meals(current_date, cache_past=True)
                if offset < 0
                else edupage.get_meals(current_date)
            )
        except Exception as e:  # noqa: BLE001
            _LOGGER.warning(
                "Failed to fetch meals data for %s: %s",
                current_date,
                e,
            )
            continue
        canteen_ok = True
        meals_to_add = []
        if meals is not None:
            for meal in (meals.snack, meals.lunch, meals.afternoon_snack):
                if meal is not None and meal.menus:
                    meals_to_add.append(meal)
        if meals_to_add:
            canteen_menu_data[current_date] = meals_to_add
    data_ok["canteen_menu"] = canteen_ok

    # Substitution / ringing extras for sensors.
    try:
        timetable_changes = await edupage.get_timetable_changes(today)
        data_ok["timetable_changes"] = True
    except Exception as e:  # noqa: BLE001
        _LOGGER.warning(
            "get_timetable_changes failed for %s: %s", today, e
        )
        timetable_changes = []
        data_ok["timetable_changes"] = False

    try:
        missing_teachers = await edupage.get_missing_teachers(today)
        data_ok["missing_teachers"] = True
    except Exception as e:  # noqa: BLE001
        _LOGGER.warning(
            "get_missing_teachers failed for %s: %s", today, e
        )
        missing_teachers = []
        data_ok["missing_teachers"] = False

    try:
        next_ringing = await edupage.get_next_ringing_time(
            datetime.now()
        )
        data_ok["next_ringing"] = True
    except Exception as e:  # noqa: BLE001
        _LOGGER.warning("get_next_ringing_time failed: %s", e)
        next_ringing = None
        data_ok["next_ringing"] = False

    # Per-term grades for grade-average sensors.
    school_year = None
    grades_per_term = {}
    data_ok["grades_per_term"] = False
    try:
        school_year = await edupage.get_school_year()
        data_ok["school_year"] = school_year is not None
        term_map = {"first": Term.FIRST, "second": Term.SECOND}
        all_terms_ok = school_year is not None
        for term_key, term_enum in term_map.items():
            try:
                grades_per_term[
                    term_key
                ] = await edupage.get_grades_for_term(
                    school_year, term_enum
                )
            except Exception as e:  # noqa: BLE001
                _LOGGER.warning(
                    "get_grades_for_term(%s) failed: %s", term_key, e
                )
                grades_per_term[term_key] = []
                all_terms_ok = False
        data_ok["grades_per_term"] = all_terms_ok
    except Exception as e:  # noqa: BLE001
        _LOGGER.warning("get_school_year failed: %s", e)
        school_year = None
        data_ok["school_year"] = False

    return {
        "student": student_data,
        "grades": grades,
        "subjects": subjects,
        "timetable": timetable_data,
        "canteen_menu": canteen_menu_data,
        "cancelled_lessons": timetable_data_canceled,
        "notifications": notifications,
        "timetable_changes": timetable_changes,
        "timetable_change_date": today,
        "missing_teachers": missing_teachers,
        "next_ringing": next_ringing,
        "school_year": school_year,
        "grades_per_term": grades_per_term,
        "data_ok": data_ok,
        "last_updated": datetime.now().isoformat(),
    }

async def _async_update_listener(
        hass: HomeAssistant,
        entry: ConfigEntry,
) -> None:
    """Reload the config entry when its options change."""
    await hass.config_entries.async_reload(entry.entry_id)


def _async_group_config_entry_entities(
    hass: HomeAssistant,
    entry: ConfigEntry,
    student_id,
    student_name,
) -> None:
    """Attach all existing config-entry entities to the student's device.

    This explicitly migrates older and disabled entity-registry entries that
    are not instantiated during platform setup and therefore cannot acquire
    newly added ``device_info`` automatically.
    """
    if hass.config_entries.async_get_entry(entry.entry_id) is None:
        return

    device_info = student_device_info(student_id, student_name)
    as_dict = getattr(device_info, "as_dict", None)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id,
        **(as_dict() if callable(as_dict) else device_info),
    )
    entity_registry = er.async_get(hass)
    for entity in er.async_entries_for_config_entry(
        entity_registry, entry.entry_id
    ):
        if entity.device_id != device.id:
            entity_registry.async_update_entity(
                entity.entity_id, device_id=device.id
            )


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up EduPage integration and validate the stored session."""
    if DOMAIN not in hass.data:
        hass.data[DOMAIN] = {}

    username = entry.data[CONF_USERNAME]
    subdomain = entry.data[CONF_SUBDOMAIN]
    phpsessid = entry.data[CONF_PHPSESSID]
    student_id = entry.data[CONF_STUDENT_ID]
    stored_student_name = entry.data.get(CONF_STUDENT_NAME)
    edupage = Edupage(hass=hass, sessionid=phpsessid)
    coordinator = None

    try:
        # Session-only: loads the stored PHPSESSID, never prompts for 2FA again.
        await edupage.login(username, subdomain, phpsessid)
        _LOGGER.debug("INIT login_success (session reloaded)")
    except EdupageSessionExpired as e:
        _LOGGER.error("INIT stored session invalid/expired: %s", e)
        await entry.async_start_reauth(
            hass, context={"title_placeholders": {"name": entry.title}}
        )
        return False
    except Exception as e:  # noqa: BLE001
        raise ConfigEntryNotReady("Could not load stored EduPage session") from e

    # All children under the same school login can share server-side session
    # context. Hold one lock around selection plus reads, not just individual RPCs.
    locks = hass.data.setdefault(f"{DOMAIN}_login_locks", WeakValueDictionary())
    lock_key = (str(subdomain).strip().casefold(), str(username).strip().casefold())
    fetch_lock = locks.setdefault(lock_key, asyncio.Lock())
    last_school_work = []
    details_cache = {}

    async def fetch_data():
        """Fetch timetable, canteen and notification data for the student."""
        nonlocal last_school_work
        _LOGGER.debug("INIT called fetch_data")

        async with fetch_lock:
            try:
                await edupage.login(username, subdomain, phpsessid)

                students = await edupage.get_students()
                student = None
                if students:
                    student = next(
                        (s for s in students if s.person_id == student_id), None
                    )
                if student is None:
                    raise UpdateFailed("Configured pupil was not found in EduPage")

                student_name = student.name or stored_student_name or str(student.person_id)

                # Parent sessions default to the parent account, whose grades,
                # timeline and timetable can be empty or shared across children.
                # Student accounts raise NotParentException and remain unchanged.
                await edupage.switch_to_child(student)

                result = await _collect_data(edupage, student, student_name)
                today = dt_util.now().date()
                try:
                    school_work = await edupage.get_school_work(
                        student_id, today - timedelta(days=14), today + timedelta(days=14)
                    )
                    fresh_school_work = []
                    for row in school_work:
                        category = row.type.category
                        kind = category.value if category is not None else "other"
                        if kind == "present":
                            continue
                        due = row.date_to
                        if due is None and not row.due_next_lesson:
                            due = row.date_from
                        fresh_school_work.append({
                            "kind": kind,
                            "title": row.name or row.details or row.type.name or "",
                            "subject": getattr(row.subject, "name", None) or row.course_name,
                            "subject_id": getattr(row.subject, "subject_id", None),
                            "subject_short": getattr(row.subject, "short", None),
                            "date": due.isoformat() if due is not None else None,
                            "published": row.created.isoformat(),
                        })
                    fresh_school_work.sort(key=lambda item: item["published"], reverse=True)
                    last_school_work = fresh_school_work[:100]
                    result.setdefault("data_ok", {})["school_work"] = True
                except Exception as error:  # noqa: BLE001
                    # This optional source is independent of timeline and to-do.
                    _LOGGER.warning("EduPage school-work page unavailable (%s)", type(error).__name__)
                    result.setdefault("data_ok", {})["school_work"] = False
                result["school_work"] = last_school_work
                try:
                    attendance = await edupage.get_lesson_attendance(student_id)
                    result["lesson_attendance"] = summarize_attendance(attendance, today)
                    result["data_ok"]["lesson_attendance"] = True
                except Exception as error:  # noqa: BLE001
                    # An unsupported school/account must not appear to have zero absences.
                    _LOGGER.debug("EduPage lesson attendance unavailable (%s)", type(error).__name__)
                    result["data_ok"]["lesson_attendance"] = False
                # These sections are secondary. Limit extra calls and keep
                # each source independent if a particular school denies it.
                now = hass.loop.time()
                for key, getter, args, summarize in (
                    ("arrival_history", edupage.get_arrival_history, (student_id,),
                     lambda rows: summarize_arrivals(rows, today)),
                    ("attendance_totals", edupage.get_latest_attendance_totals,
                     (student_id, today), summarize_attendance_totals),
                    ("text_assessments", edupage.get_text_assessments,
                     (student_id,), summarize_text_assessments),
                ):
                    cached_at, cached_day, payload, ok = details_cache.get(
                        key, (-float("inf"), None, None, False)
                    )
                    if cached_day != today or now - cached_at >= 3600:
                        try:
                            payload = summarize(await getter(*args))
                            ok = payload is not None
                        except Exception as error:  # noqa: BLE001
                            _LOGGER.debug("EduPage %s unavailable (%s)", key, type(error).__name__)
                            ok = False
                        details_cache[key] = (now, today, payload, ok)
                    if payload is not None:
                        result[key] = payload
                    result["data_ok"][key] = ok
                return result

            except EdupageSessionExpired as e:
                _LOGGER.error("INIT session expired during update: %s", e)
                await entry.async_start_reauth(
                    hass, context={"title_placeholders": {"name": entry.title}}
                )
                raise
            except UpdateFailed:
                raise
            except Exception as e:  # noqa: BLE001
                raise UpdateFailed("EduPage refresh failed") from e

    coordinator = DataUpdateCoordinator(
        hass,
        _LOGGER,
        name="Edupage",
        update_method=fetch_data,
        update_interval=timedelta(minutes=30),
        config_entry=entry,
    )
    coordinator.edupage = edupage
    coordinator.fetch_lock = fetch_lock

    try:
        hass.data[DOMAIN][entry.entry_id] = coordinator
        await coordinator.async_config_entry_first_refresh()
        _LOGGER.debug("INIT Coordinator successfully initialized")
    except Exception as e:  # noqa: BLE001
        _LOGGER.error("INIT Error during async_setup_entry: %s", e)
        hass.data[DOMAIN].pop(entry.entry_id, None)
        raise

    current_student = coordinator.data.get("student", {}) if coordinator.data else {}
    _async_group_config_entry_entities(
        hass,
        entry,
        current_student.get("id", student_id),
        current_student.get("name") or stored_student_name or str(student_id),
    )

    await hass.config_entries.async_forward_entry_setups(
        entry, ["calendar", "sensor", "event", "todo"]
    )
    _LOGGER.debug("INIT forwarded")

    # The school board is a native custom sidebar panel, shared by all EduPage
    # config entries. Its payload is resolved from the entity registry at read
    # time so renamed entities keep working.
    from .panel import async_setup_panel

    await async_setup_panel(hass)

    await _setup_services(hass)

    entry.async_on_unload(entry.add_update_listener(_async_update_listener))

    return True

# ---------------------------------------------------------------------------
# Services
# ---------------------------------------------------------------------------

MEAL_TYPES = {
    "snack": MealType.SNACK,
    "lunch": MealType.LUNCH,
    "afternoon_snack": MealType.AFTERNOON_SNACK,
}

_services_ready = False


def _resolve_coordinator(hass, call: ServiceCall):
    """Resolve the coordinator targeted by a service call.

    Services are registered ONCE globally (not per config entry) so that
    multiple student/account entries no longer overwrite each other's handlers.
    The optional ``entry_id`` in the call data selects a specific entry;
    otherwise the current (usually single) entry is used. An ``entry_id`` that
    is supplied but not loaded always raises rather than falling back to
    another account.
    """
    entries = hass.data.get(DOMAIN, {})
    entry_id = (call.data or {}).get("entry_id")
    if entry_id and entry_id in entries:
        return entries[entry_id]
    if entry_id and entry_id not in entries:
        raise vol.Invalid(f"EduPage entry_id {entry_id} is not loaded")
    if not entries:
        raise vol.Invalid("No EduPage config entry is loaded")
    if len(entries) > 1 and not entry_id:
        raise vol.Invalid(
            "Multiple EduPage entries are loaded; specify 'entry_id' to choose one"
        )
    return next(iter(entries.values()))


def _find_meal(coordinator, meal_date: str, meal_type: str):
    """Locate a Meal object from the coordinator's cached canteen data."""
    try:
        day = datetime.strptime(meal_date, "%Y-%m-%d").date()
    except (TypeError, ValueError) as e:
        raise vol.Invalid("Invalid date, expected YYYY-MM-DD") from e

    meal_type_enum = MEAL_TYPES.get(meal_type.lower())
    if meal_type_enum is None:
        raise vol.Invalid(
            f"Invalid meal_type, expected one of {', '.join(MEAL_TYPES)}"
        )

    day_meals = coordinator.data.get("canteen_menu", {}).get(day, [])
    for meal in day_meals:
        if meal.meal_type == meal_type_enum:
            return meal
    raise vol.Invalid(
        f"No {meal_type} meal found in the canteen data for {meal_date}"
    )


def _find_menu(meal, menu_number):
    """Locate a Menu (by number) inside a Meal for rating purposes."""
    for menu in meal.menus or []:
        if menu.number == str(menu_number):
            return menu
    raise vol.Invalid(f"Menu number {menu_number} not found for the given meal")


async def _setup_services(hass: HomeAssistant):
    """Register EduPage services once, globally.

    Registration happens a single time (guarded) so that loading a second
    config entry cannot replace the handlers of the first. Each service call
    resolves its target coordinator from the optional ``entry_id``.
    """
    global _services_ready
    if _services_ready:
        return
    _services_ready = True

    async def async_choose_meal(call: ServiceCall):
        coordinator = _resolve_coordinator(hass, call)
        meal = _find_meal(coordinator, call.data.get("date"), call.data.get("meal_type"))
        number = call.data.get("number")
        async with coordinator.fetch_lock:
            await coordinator.edupage.choose_meal(meal, number)
        await coordinator.async_request_refresh()

    async def async_sign_off_meal(call: ServiceCall):
        coordinator = _resolve_coordinator(hass, call)
        meal = _find_meal(coordinator, call.data.get("date"), call.data.get("meal_type"))
        async with coordinator.fetch_lock:
            await coordinator.edupage.sign_off_meal(meal)
        await coordinator.async_request_refresh()

    async def async_rate_meal(call: ServiceCall):
        coordinator = _resolve_coordinator(hass, call)
        meal = _find_meal(coordinator, call.data.get("date"), call.data.get("meal_type"))
        menu = _find_menu(meal, call.data.get("menu_number"))
        if menu.rating is None:
            raise vol.Invalid(
                "This menu has no rating object; it may not be rateable yet"
            )
        quantity = call.data.get("quantity")
        quality = call.data.get("quality")
        async with coordinator.fetch_lock:
            await coordinator.edupage.rate_meal(menu.rating, quantity, quality)
        await coordinator.async_request_refresh()

    async def async_send_message(call: ServiceCall):
        coordinator = _resolve_coordinator(hass, call)
        recipients_raw = call.data.get("recipients")
        body = call.data.get("body")
        if isinstance(recipients_raw, str):
            recipients_raw = [r.strip() for r in recipients_raw.split(",") if r.strip()]
        if not recipients_raw:
            raise vol.Invalid("At least one recipient is required")
        async with coordinator.fetch_lock:
            await coordinator.edupage.send_message(recipients_raw, body)

    entry_opt = {vol.Optional("entry_id"): cv.string}

    hass.services.async_register(
        DOMAIN,
        "choose_meal",
        async_choose_meal,
        vol.Schema(
            {
                **entry_opt,
                vol.Required("date"): cv.string,
                vol.Required("meal_type"): vol.In(list(MEAL_TYPES)),
                vol.Required("number"): vol.All(
                    vol.Coerce(int), vol.Range(min=1, max=8)
                ),
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        "sign_off_meal",
        async_sign_off_meal,
        vol.Schema(
            {
                **entry_opt,
                vol.Required("date"): cv.string,
                vol.Required("meal_type"): vol.In(list(MEAL_TYPES)),
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        "rate_meal",
        async_rate_meal,
        vol.Schema(
            {
                **entry_opt,
                vol.Required("date"): cv.string,
                vol.Required("meal_type"): vol.In(list(MEAL_TYPES)),
                vol.Required("menu_number"): cv.string,
                vol.Required("quantity"): vol.All(
                    vol.Coerce(int), vol.Range(min=1, max=10)
                ),
                vol.Required("quality"): vol.All(
                    vol.Coerce(int), vol.Range(min=1, max=10)
                ),
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        "send_message",
        async_send_message,
        vol.Schema(
            {
                **entry_opt,
                vol.Required("recipients"): cv.ensure_list,
                vol.Required("body"): cv.string,
            }
        ),
    )


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload ConfigEntry."""
    _LOGGER.debug("INIT called async_unload_entry")

    unload_results = await asyncio.gather(
        *(
            hass.config_entries.async_forward_entry_unload(entry, platform)
            for platform in ("calendar", "sensor", "event", "todo")
        )
    )
    unload_ok = all(unload_results)

    if unload_ok:
        hass.data[DOMAIN].pop(entry.entry_id, None)
        if not hass.data[DOMAIN]:
            from .panel import async_unsetup_panel

            async_unsetup_panel(hass)

    return unload_ok
