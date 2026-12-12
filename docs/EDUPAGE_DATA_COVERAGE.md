# EduPage API 0.15.0: dashboard and entity coverage

The panel is a family overview, not a copy of the full EduPage website. The
library is unofficial; some methods and fields depend on each school and
account. An inaccessible or missing section must not be displayed as zero.

| Source | Home Assistant | Dashboard |
| --- | --- | --- |
| Timetable, cancellations, substitutions | Timetable calendar and substitution sensors | Timetable unchanged, substitution numbers in school details |
| Canteen and available menus | Canteen calendar; existing guarded services | Top-bar meal list |
| Grades and period averages | Per-subject and term sensors | Main grades card and term averages in details |
| Notifications and messages | Notification sensor and normalized event entity | Compact expandable messages, newest first |
| Notification-derived homework and completion | Read-only to-do list, due-date, open and overdue sensors | Homework status shown separately from the dedicated EduPage list |
| Dedicated homework, projects and exams | Bounded read-only school-work sensor | Existing tasks card, by publication date |
| Attendance check-in/out notifications | Existing entry/exit sensor | School details |
| Lesson-level attendance | Absence record sensor, with 30-day counts and up to 20 recent records | School details; no inferred hour count from whole-day entries |
| School and user identifiers, teacher/classroom dictionaries | Used where needed; no separate public directory entity | Useful labels only |
| Official attendance totals and sparse arrival/exit history | Separate optional entities; totals as of latest reported date; arrivals limited to 30 days | Expandable school details |
| Commendations/text assessments | Separate optional entity; at most 20 detailed rows | Expandable school details |
| Deep notification archive | Not imported automatically; the existing recent feed remains | Available on EduPage itself |
| Login, sending messages, meal actions and file upload | Operations, not dashboard data | No new actions added |

## Layout rules

Use the same order for each pupil: timetable, tasks and grades, messages,
then school details. Messages expand individually; the complete text stays
available without making all rows tall. The details section holds extras.
Never expose attendance excuse notes or raw school/user directory data.
Avoid persisting new high-cardinality detail lists in the Recorder.
