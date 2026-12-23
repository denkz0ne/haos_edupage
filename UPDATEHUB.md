# UpdateHub compatibility tracking

Status: planned, not enabled. Profile: Home Assistant/HACS.

[Implementation and acceptance criteria](https://github.com/denkz0ne/haos_edupage/issues/19).

- Before every release, review the shared UHDS protocol, SDK/adapter, supported schema and security requirements, pin the tested revision, and record compatibility test results.
- Preserve native installation/update policy and stable application identity; use immutable verified full packages and approved adapter.
- Automatic updates must be independently disableable, persist across upgrade and reboot, and leave manual updates available; no server override.
- No production automatic update until the shared security/recovery and platform acceptance gates pass. Public installations must not depend on a private update service.
- Catalog/approved native release adapter; preserve config entries and entity IDs; no access to school/user credentials or data, no automatic HA restart.

Internal service details, credentials and private repository URLs are intentionally not published.
