/* Native, single-page EduPage school board. */
const REFRESH_MS = 15 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20000;
// Reuse data only within the same authenticated HA connection; never persist it.
const CONNECTION_CACHE = new WeakMap();
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const eventDate = (value) => new Date(value?.dateTime || value?.date || value);
const PART_FORMATTERS = new Map();
const parts = (value, timeZone) => {
  if (!PART_FORMATTERS.has(timeZone)) PART_FORMATTERS.set(timeZone, new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
    minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }));
  return Object.fromEntries(PART_FORMATTERS.get(timeZone).formatToParts(eventDate(value))
    .filter((part) => part.type !== 'literal').map(({ type, value: v }) => [type, Number(v)]));
};
const dateKey = (p) => `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
const fmtDate = (value, timeZone, options = { day: 'numeric', month: 'numeric' }) => {
  const date = eventDate(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('sk-SK', { ...options, timeZone }).format(date);
};
const fmtTime = (value, timeZone) => fmtDate(value, timeZone, { hour: '2-digit', minute: '2-digit' });
const clock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const attributes = (hass, id) => (id && hass.states[id]?.attributes) || {};
const textState = (hass, id, fallback = '—') => {
  const value = id && hass.states[id]?.state;
  return value != null && !['unknown', 'unavailable', 'none', ''].includes(String(value)) ? String(value) : fallback;
};
const plainText = (value) => {
  const text = String(value ?? '');
  if (!/<[a-z/]|&(?:[a-z]+|#\d+);/i.test(text)) return text;
  const template = document.createElement('template');
  template.innerHTML = text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(?:p|div)>/gi, '\n');
  return template.content.textContent.trim();
};
const assessmentLabel = (record, labels) => {
  const text = String(record.text || '').trim();
  const kind = String(record.kind || '').trim();
  if (text && !Object.hasOwn(labels, text) && text !== kind) return text;
  return (Object.hasOwn(labels, text) ? labels[text] : null)
    || (Object.hasOwn(labels, kind) ? labels[kind] : null) || 'Slovné hodnotenie';
};
const noticeType = (item) => String(item.type || item.event_type || '').trim().toLowerCase();
const isBoardNotice = (item) => !/(?:homework|grade|mark|test|exam|znamk)/i.test(noticeType(item)) && noticeType(item) !== 'vcelicka';
const messageGroup = (item) => {
  const type = noticeType(item);
  if (!type || ['sprava', 'chat', 'message', 'konzultaciemsg'].includes(type)) {
    const title = plainText(item.title || item.text || item.description || '').trim();
    if (/^(?:oznam\b|oznámenie\b)/i.test(title)) return 'operational';
    return 'personal';
  }
  return 'operational';
};
const noticePresentation = (item, group) => {
  const type = noticeType(item);
  const title = plainText(item.title || item.text || item.description || '').trim().normalize('NFD')
    .replace(/\p{M}/gu, '').toLowerCase();
  if (group === 'personal') return ['mail', 'person', 'Správa'];
  if (type === 'pipnutie') return ['door', 'entry', 'Dochádzka'];
  if (/^(?:dieta ide na vratnicu|odchod na vratnicu)/.test(title)) return ['gate', 'gate', 'Vrátnica'];
  if (type === 'substitution') return ['people', 'change', 'Suplovanie'];
  if (/changeroom|ttcancel|timetable/.test(type)) return ['swap', 'change', 'Zmena rozvrhu'];
  if (type.startsWith('strava') || type === 'h_stravamenu') return ['food', 'food', 'Jedáleň'];
  if (/document|dokument|zapisnic|payment/.test(type) || /^(?:zapisnic|dokument)/.test(title)) return ['document', 'document', 'Školský dokument'];
  if (/^prehlad uloh/.test(title)) return ['clock', 'digest', 'Prehľad úloh'];
  if (/^(?:oznam|oznamenie)\b/.test(title) && ['sprava', 'message'].includes(type)) return ['priority-mail', 'priority', 'Oznam zo školy'];
  return ['notice', 'notice', 'Oznam zo školy'];
};
const subjectLabel = (name) => ({
  'slovenský jazyk a literatúra': 'SJL', 'slovenský jazyk': 'SJ',
  'matematika': 'MAT', 'anglický jazyk': 'AJ', 'nemecký jazyk': 'NJ',
  'telesná a športová výchova': 'TSV', 'telesná výchova': 'TV',
  'výtvarná výchova': 'VV', 'hudobná výchova': 'HV', 'náboženská výchova': 'NV',
  'etická výchova': 'EV', 'informatika': 'INF', 'prírodoveda': 'PRI',
  'dejepis': 'DEJ', 'fyzika': 'FYZ', 'chémia': 'CHE', 'biológia': 'BIO',
  'geografia': 'GEO', 'občianska náuka': 'OBN', 'technika': 'TECH',
  'človek a príroda': 'ČaP', 'človek a spoločnosť': 'ČaS', 'človek a svet práce': 'ČaSP',
}[name.toLocaleLowerCase('sk')] || (name.length > 14 ? name.split(/\s+/).filter((word) => word.length > 1).slice(0, 5).map((word) => word[0]).join('').toLocaleUpperCase('sk') : name));
const icon = (name) => {
  const paths = {
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M8 15h2M14 15h2"/>',
    food: '<path d="M7 3v7M4 3v4a3 3 0 0 0 6 0V3M7 10v11M17 3c-2 2-3 5-3 8h3v10M17 3v8"/>',
    gate: '<path d="M3 12h15m-5-5 5 5-5 5"/>',
    'priority-mail': '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 8 7 3-3m3-2v4m0 3h.1"/>',
    door: '<path d="M5 21h14M7 21V4h10v17M11 4l5 2v13l-5 2zM13 13h.1"/>',
    document: '<path d="M6 3h8l4 4v14H6zM14 3v5h5M9 12h6m-6 4h6"/>',
    notice: '<path d="M4 10v4h4l8 4V6l-8 4zM8 14l2 5h3l-2-4m9-6 2-1m-2 7 2 1"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/>',
    tasks: '<rect x="4" y="4" width="16" height="17" rx="2"/><path d="M9 4V2h6v2M8 12l2 2 5-5M8 18h8"/>',
    grades: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z"/>',
    swap: '<path d="M4 7h15l-3-3M20 17H5l3 3M19 7l-3 3M5 17l3-3"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    people: '<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M17 4a3 3 0 0 1 0 6M21 21v-3a6 6 0 0 0-4-5"/>',
    chart: '<path d="M4 21V10M10 21V3M16 21v-8M22 21H2"/>',
    refresh: '<path d="M20 8V3l-3 3a9 9 0 1 0 3 12M20 8h-5"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.calendar}</svg>`;
};
const localMidnightISO = (year, month, day, timeZone) => {
  const wall = Date.UTC(year, month - 1, day);
  const sample = new Date(wall + 12 * 60 * 60 * 1000);
  const p = parts(sample, timeZone);
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - sample.getTime();
  return new Date(wall - offset).toISOString();
};
const schoolWeek = (now, timeZone, offset = 0) => {
  const p = parts(now, timeZone);
  const monday = new Date(Date.UTC(p.year, p.month - 1, p.day));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) + 7 * offset);
  const days = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(monday);
    d.setUTCDate(d.getUTCDate() + i);
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
  });
  return {
    days: days.slice(0, 5).map((day) => ({ ...day, key: dateKey(day) })),
    start: localMidnightISO(days[0].year, days[0].month, days[0].day, timeZone),
    end: localMidnightISO(days[5].year, days[5].month, days[5].day, timeZone),
    key: dateKey(days[0]),
  };
};
const withTimeout = (promise) => new Promise((resolve, reject) => {
  const timeout = window.setTimeout(() => reject(new Error('Odpoveď Home Assistanta trvá príliš dlho. Skúste obnoviť údaje.')), REQUEST_TIMEOUT_MS);
  promise.then(resolve, reject).finally(() => window.clearTimeout(timeout));
});

const STYLES = `
  :host{display:block;min-height:100%;background:var(--primary-background-color,#f5f7fa);color:var(--primary-text-color,#1f2937);font-family:var(--paper-font-body1_-_font-family,Roboto,Arial,sans-serif);font-size:15px;--surface:var(--card-background-color,#fff);--text:var(--primary-text-color,#1f2937);--muted:var(--secondary-text-color,#64748b);--line:var(--divider-color,#e4e8ee);--accent:var(--primary-color,#0288d1);--soft:color-mix(in srgb,var(--text) 4%,var(--surface));--danger:color-mix(in srgb,var(--error-color,#db454f) 75%,var(--text));--success:color-mix(in srgb,#228b55 70%,var(--text));--warning:color-mix(in srgb,#c59121 70%,var(--text))}
  *{box-sizing:border-box}button,summary{font:inherit}button{color:inherit;cursor:pointer}button:disabled{cursor:wait}button:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
  svg{height:21px;width:21px;flex-shrink:0}.topbar{min-height:56px;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 16px;background:var(--surface);border-bottom:1px solid var(--line)}
  .page-title,.top-actions{display:flex;align-items:center;gap:12px}.page-title h1{font-size:22px;line-height:1.2;margin:0;font-weight:700;letter-spacing:-.4px}.top-meta{display:grid;gap:3px;text-align:right;font-size:13px;color:var(--muted)}.top-meta time{font-size:14px;color:var(--text)}.icon-button{display:grid;place-items:center;width:36px;height:36px;border:1px solid var(--line);border-radius:9px;background:var(--surface)}.icon-button.busy svg{animation:spin 1.3s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
  .board{padding:12px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}.board.single{grid-template-columns:minmax(0,1fr);max-width:1100px;margin:auto}.student{min-width:0;display:grid;gap:9px;padding:9px;border:1px solid var(--line);border-radius:14px;background:color-mix(in srgb,#ec669d 4%,var(--surface));--tone:#d8568d}.student:nth-child(even){background:color-mix(in srgb,#399ad6 4%,var(--surface));--tone:#368cc4}
  .student-head{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:64px;padding:3px 10px}.student-id h2{font-size:24px;line-height:1.15;letter-spacing:-.5px;margin:0 0 4px}.student-id p{margin:0;font-size:15px;line-height:1.4}.school-domain{font-size:13px;color:var(--muted);overflow-wrap:anywhere}.summary-chips{display:flex;gap:7px;flex-wrap:wrap;justify-content:flex-end}.summary-chip{display:flex;align-items:center;gap:7px;border:1px solid color-mix(in srgb,var(--tone) 24%,var(--line));border-radius:9px;padding:7px 9px;background:var(--surface);font-size:12px;line-height:1.25}.summary-chip strong{font-size:19px}.summary-chip.homework{color:var(--danger)}.summary-chip.exam{color:var(--warning)}.summary-chip.change{color:var(--accent)}
  .section{min-width:0;background:var(--surface);border:1px solid color-mix(in srgb,var(--line) 65%,transparent);border-radius:10px;overflow:hidden}.section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 11px;border-bottom:1px solid var(--line);min-height:36px}.section-head h3{display:flex;align-items:center;gap:8px;margin:0;font-size:17px;line-height:1.25}.section-head h3 svg{color:var(--accent);width:20px;height:20px}.section-head small{font-size:12px;color:var(--muted);text-align:right}.messages-section h3 svg{color:#e35e76}.tasks-section h3 svg{color:#289c74}.grades-section h3 svg{color:#d3a226}.section-body{padding:3px 10px 5px}
  .timetable-scroll{overflow-x:auto;padding:4px 6px 6px}.timetable{width:100%;min-width:480px;table-layout:fixed;border-collapse:separate;border-spacing:3px}.timetable th,.timetable td{padding:0}.timetable col.day-col{width:35px}.period-head{text-align:center;height:35px;font-size:14px;font-weight:700;color:var(--text)}.period-head span{display:block;font-size:11px;font-weight:400;color:var(--muted);margin-top:3px;white-space:nowrap}.day-label{text-align:center;font-size:14px;color:var(--muted)}.day-label span{display:block;font-size:10px;font-weight:400;margin-top:2px}.day-label.today{color:var(--accent);font-weight:800}.timetable td{height:44px;background:var(--soft);border:1px solid color-mix(in srgb,var(--line) 70%,transparent);border-radius:6px;vertical-align:middle}.timetable td.empty{background:color-mix(in srgb,var(--text) 1.5%,var(--surface));border-color:color-mix(in srgb,var(--line) 45%,transparent)}
  .timetable tr.today td:not(.active){background:color-mix(in srgb,#58a8ef 12%,var(--surface));border-color:color-mix(in srgb,#58a8ef 24%,var(--line))}.timetable tr.today td.empty{background:color-mix(in srgb,#58a8ef 8%,var(--surface))}.lesson{display:grid;justify-items:center;align-content:center;padding:2px 3px;gap:1px;position:relative;height:42px;min-height:42px;line-height:1.2}.lesson abbr{font-size:16px;font-weight:700;text-decoration:none;text-align:center;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.lesson small{font-size:12px;color:var(--muted);text-align:center}.timetable td.active{border:2px solid var(--accent);background:color-mix(in srgb,var(--accent) 24%,var(--surface));box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 26%,transparent)}.lesson.cancelled abbr{text-decoration:line-through;color:var(--muted)}.lesson:has(.lesson-flags) small{justify-self:start;max-width:calc(100% - 32px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lesson-flags{position:absolute;bottom:2px;top:auto;right:2px;left:auto;display:flex;gap:3px;flex-wrap:wrap;justify-content:center}.tag{font-size:8px;font-weight:700;border-radius:4px;padding:1px 2px;background:var(--soft);color:var(--muted)}.tag.now{background:var(--accent);color:var(--text-primary-color,#fff)}.tag.amber{background:color-mix(in srgb,#f6be37 20%,var(--surface));color:var(--warning)}.tag.homework,.tag.substitution{font-size:12px;line-height:1;padding:3px 5px;border-radius:5px;letter-spacing:.1px}.tag.red{background:color-mix(in srgb,var(--danger) 10%,var(--surface));color:var(--danger)}
  .message{display:grid;grid-template-columns:7px 112px minmax(0,1fr) 74px;column-gap:8px;padding:3px 0;border-bottom:1px solid var(--line)}.message:last-child{border:0}.message-dot{width:6px;height:6px;margin-top:7px;background:var(--tone);border-radius:50%}.message-author{font-size:13px;line-height:1.4}.message time{font-size:11px;color:var(--muted);text-align:right;line-height:1.5}.message p{margin:0;white-space:pre-line;overflow-wrap:anywhere;font-size:14px;line-height:1.45}.message-title{display:block;font-size:14px;margin-bottom:3px}
  .two-panels{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;align-items:start}.task{display:grid;grid-template-columns:16px minmax(0,1fr);gap:8px;padding:3px 0;border-bottom:1px solid var(--line)}.task-source{grid-template-columns:minmax(0,1fr)}.task:last-child{border:0}.checkbox{width:15px;height:15px;border:1.5px solid var(--muted);border-radius:3px;margin-top:2px;display:grid;place-items:center;font-size:11px}.task.done .checkbox{background:#279467;border-color:#279467;color:white}.task.done{color:var(--muted)}.task.done .task-text{text-decoration:line-through}.task-main{display:flex;justify-content:space-between;align-items:baseline;gap:6px;margin-bottom:3px;font-size:14px}.task-main strong{font-weight:700}.task-main time{font-size:12px;white-space:nowrap;color:var(--muted)}.task-text{font-size:13px;line-height:1.4;white-space:pre-line;overflow-wrap:anywhere}.task.overdue .task-main{color:var(--danger)}.task.overdue .checkbox{border-color:var(--danger)}.task-status{font-size:11px;margin-top:3px;color:var(--muted)}.task.overdue .task-status{color:var(--danger)}
  .grade-row{display:grid;grid-template-columns:minmax(0,1fr) 29px 42px;align-items:center;gap:7px;padding:5px 0;border-bottom:1px solid var(--line);min-height:36px}.grade-row-text{grid-template-columns:minmax(0,1fr) 42px}.grade-row .grade-text{display:block;white-space:pre-line;overflow-wrap:anywhere;font-size:13px;font-weight:600;line-height:1.35;margin-top:3px}.grade-row:last-child{border:0}.grade-row b{font-size:14px;line-height:1.25;font-weight:600;overflow-wrap:anywhere}.grade-row small{display:block;font-size:12px;line-height:1.3;color:var(--muted);margin-top:3px}.grade-row time{font-size:12px;color:var(--muted);text-align:right}.grade{display:grid;place-items:center;width:27px;height:27px;border-radius:50%;font-size:16px;font-weight:700;background:var(--soft);color:var(--text)}.grade.good{background:color-mix(in srgb,#38ab73 18%,var(--surface));color:var(--success)}.grade.warning{background:color-mix(in srgb,#f6be37 23%,var(--surface));color:var(--warning)}.grade.bad{background:color-mix(in srgb,var(--danger) 16%,var(--surface));color:var(--danger)}
  .extras{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.metric{display:flex;align-items:center;gap:7px;min-width:0;padding:8px;border-radius:9px;background:var(--surface);border:1px solid color-mix(in srgb,var(--line) 65%,transparent)}.metric>svg{color:var(--accent);width:20px;height:20px}.metric-content{flex:1;min-width:0}.metric-label{font-size:12px;color:var(--muted);margin-bottom:3px}.metric-value{font-size:16px;line-height:1.25;font-weight:700;overflow-wrap:anywhere}.term-values{display:flex;gap:3px 8px;flex-wrap:wrap;font-size:15px}.term-values small{font-size:11px;color:var(--muted);font-weight:400;margin-left:4px}.empty-state{padding:13px 11px;color:var(--muted);font-size:14px;line-height:1.5}.schedule-empty{min-height:278px;display:grid;align-content:center;text-align:center;gap:6px}.schedule-empty strong{font-size:16px;color:var(--text)}.error{color:var(--danger)}.board-notice{grid-column:1/-1;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:18px}.all-records{margin-top:4px}.all-records summary{cursor:pointer;color:var(--accent);font-size:12px;padding:5px 0;list-style-position:inside}.all-records[open] summary{border-bottom:1px solid var(--line)}.data-note{font-size:12px;color:var(--muted);padding:5px 10px}.spinner{display:inline-block;width:12px;height:12px;border:2px solid var(--line);border-top-color:var(--accent);border-radius:50%;animation:spin 1s linear infinite;margin-right:6px;vertical-align:middle}
  @media(min-width:1900px){.board{gap:18px;padding:16px}.lesson abbr{font-size:18px}.lesson small{font-size:13px}.timetable td{height:53px}.message p{font-size:15px}}
  .attendance-times{display:block;font-size:11px;line-height:1.35;color:var(--muted);margin-top:3px;white-space:nowrap}.menu-button{width:auto;padding:0 10px;display:flex;gap:6px;align-items:center;color:var(--accent);font-size:13px}.menu-button svg{width:18px;height:18px}.menu-modal{position:fixed;inset:0;z-index:20;display:grid;place-items:center;padding:18px;background:rgba(15,23,42,.48)}.menu-dialog{width:min(680px,100%);max-height:min(80vh,760px);overflow:auto;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:14px;box-shadow:0 18px 55px rgba(15,23,42,.25)}.menu-dialog-head{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;background:var(--surface);border-bottom:1px solid var(--line)}.menu-dialog-head h2{margin:0;font-size:20px}.menu-days{padding:4px 16px 14px}.menu-day{padding:12px 0;border-bottom:1px solid var(--line)}.menu-day:last-child{border:0}.menu-day h3{margin:0 0 7px;font-size:16px;text-transform:capitalize}.menu-meal{display:grid;grid-template-columns:96px 1fr;gap:8px;padding:4px 0;line-height:1.4}.menu-meal strong{font-size:13px}.menu-meal span{white-space:pre-line;font-size:14px}
  .extras{grid-template-columns:repeat(5,minmax(0,1fr))}
  @media(max-width:1200px){.extras{grid-template-columns:repeat(2,minmax(0,1fr))}.message{grid-template-columns:7px 93px minmax(0,1fr) 62px}.message time{font-size:10px}}
  @media(max-width:980px){.board{grid-template-columns:minmax(0,1fr);padding:10px;gap:12px}.student-head{min-height:64px}.student-id h2{font-size:23px}}
  @media(max-width:540px){.topbar{padding:8px 10px;min-height:54px}.message{grid-template-columns:7px minmax(0,1fr) auto}.message .message-text{grid-column:2/-1;grid-row:2}.message time{font-size:11px}.page-title h1{font-size:19px}.top-meta time{font-size:12px}.top-meta span{display:none}.board{padding:8px}.student{padding:6px;gap:7px}.student-head{flex-wrap:wrap;padding:6px}.summary-chips{justify-content:flex-start}.summary-chip{padding:5px 7px}.student-id h2{font-size:23px}.two-panels{grid-template-columns:minmax(0,1fr)}.section-head h3{font-size:17px}.extras{gap:6px}.metric{padding:8px}.metric-label{font-size:12px}.timetable-scroll{padding:3px}.schedule-empty{min-height:180px}}
  details.message{display:block;padding:0}
  .message>summary{display:grid;grid-template-columns:7px minmax(60px,112px) minmax(0,1fr) 64px;gap:8px;align-items:baseline;cursor:pointer;padding:5px 0;list-style:none}
  .message>summary::-webkit-details-marker{display:none}
  .message>summary:focus-visible,.school-details>summary:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
  .message-preview{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px}
  .message[open] .message-text{padding:2px 6px 10px 15px}
  .school-details>summary{cursor:pointer;padding:8px 11px;font-size:14px;font-weight:600}
  .school-details[open]>summary{border-bottom:1px solid var(--line)}
  .source-detail{margin:0 10px 8px;min-width:0}.source-detail>summary{cursor:pointer;padding:7px 10px;font-size:13px;font-weight:600}.school-fact{padding:5px 0;overflow-wrap:anywhere}.school-fact small{display:block;color:var(--muted)}
  @media(max-width:540px){.message>summary{grid-template-columns:7px minmax(0,1fr) auto;gap:3px 7px}.message-preview{grid-column:2/-1;grid-row:2}.message>summary time{grid-column:3;grid-row:1}}
  .pupil-navigation{display:flex;gap:6px;flex-wrap:wrap;padding:6px 12px 0;max-width:1800px;margin:auto}
  .pupil-link{border:0;border-radius:7px;background:var(--surface);padding:6px 11px;font-size:13px;font-weight:600;min-height:32px}
  .pupil-link:hover{background:var(--soft)}
  .board{max-width:1800px;margin:auto}
  .student,.student:nth-child(even){container-type:inline-size;background:var(--soft);--tone:var(--accent);scroll-margin-top:12px}
  .student-head{min-height:56px}.student-id h2{margin-bottom:2px}.student-id p,.school-domain{display:inline;font-size:12px}.student-id p+.school-domain{margin-left:7px}
  .section-head h3{font-size:16px}.section-head h3 svg{color:var(--accent)}
  .summary-chip{border-color:var(--line)}
  .tracked-tasks{margin-block:5px}
  .school-details .extras{padding:8px;grid-template-columns:repeat(3,minmax(0,1fr))}
  .source-detail{background:var(--soft)}
  @container (max-width:535px){.two-panels{grid-template-columns:minmax(0,1fr)}.school-details .extras{grid-template-columns:repeat(2,minmax(0,1fr))}}
  @media(max-width:1100px){.board{grid-template-columns:minmax(0,1fr)}}
  .topbar{flex-wrap:wrap}.topbar .pupil-navigation{margin:0 0 0 auto;padding:3px;gap:3px;border-radius:9px;background:var(--soft)}
  .topbar .pupil-link{background:transparent;overflow-wrap:anywhere;white-space:normal}.topbar .pupil-link[aria-pressed=true]{color:var(--accent);background:var(--surface);box-shadow:0 1px 3px #162b4626}
  .board{display:block;width:100%;max-width:1450px;padding:18px;container-type:inline-size}
  .student,.student:nth-child(even){display:grid;grid-template-columns:minmax(0,1.9fr) minmax(290px,1fr);grid-template-areas:"schedule tasks" "messages details";grid-template-rows:auto 1fr;align-items:start;gap:15px;background:transparent;border:0;border-radius:0;padding:0;container-type:normal}
  .timetable-section{grid-area:schedule}.tasks-section{grid-area:tasks}.messages-section{grid-area:messages}.school-details{grid-area:details}
  .stale-note{grid-column:1/-1;margin:0}.week-controls{display:flex;align-items:center;gap:6px;white-space:nowrap}.week-controls button{border:1px solid var(--line);border-radius:6px;background:var(--surface);min-width:28px;min-height:28px;padding:0 6px}
  .timetable-mobile{display:none}.weekdays{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;padding:8px 8px 5px}
  .weekday{min-width:0;border:1px solid var(--line);border-radius:6px;background:var(--soft);padding:4px 1px;min-height:42px;font-weight:650}.weekday small{display:block;font-weight:400;font-size:10px}
  .weekday[aria-pressed=true]{border-color:var(--accent);color:var(--accent);background:color-mix(in srgb,var(--accent) 10%,var(--surface))}
  .day-lessons{padding:3px 8px 8px}.mobile-period{display:grid;grid-template-columns:minmax(60px,auto) minmax(0,1fr);gap:8px;margin-top:3px;align-items:center;padding:4px 6px;background:var(--soft);border-radius:6px}
  .mobile-period.active{outline:1px solid var(--accent)}.mobile-period-label{font-size:11px;color:var(--muted);white-space:nowrap}.mobile-period-label strong{display:block;color:var(--text);font-size:13px}
  .mobile-period .lesson{display:flex;gap:4px 8px;align-items:center;flex-wrap:wrap;justify-content:flex-start;min-height:24px;height:auto;padding:2px 0}
  .mobile-period .lesson abbr{text-align:left;font-size:14px}.mobile-period .lesson small{max-width:none}.mobile-period .lesson-flags{position:static}.mobile-period .lesson .tag{font-size:10px;padding:2px 4px}
  .detail-group{border-bottom:1px solid var(--line)}.detail-group:last-child{border:0}.detail-group>summary{cursor:pointer;display:flex;align-items:center;gap:8px;padding:11px 12px;font-weight:600;list-style:none}
  .detail-group>summary::after{content:'›';margin-left:auto;color:var(--muted)}.detail-group[open]>summary::after{content:'⌄'}.detail-group>summary svg{width:17px;height:17px;color:var(--accent)}
  .detail-content{padding:0 10px 8px}.detail-content .metric{margin:4px 0}.detail-content .source-detail{margin:5px 0}.detail-content .term-values{margin:10px 0}.school-fact small{display:block;color:var(--muted)}
  @container (max-width:790px){.student,.student:nth-child(even){grid-template-columns:minmax(0,1fr);grid-template-areas:"schedule" "tasks" "messages" "details"}.timetable-scroll{display:none}.timetable-mobile{display:block}}
  @media(max-width:540px){.board{padding:9px}.topbar{gap:6px}.top-meta{display:none}.topbar .pupil-navigation{order:2;width:100%;margin:0}.pupil-link{flex:1}.topbar .top-actions{margin-left:auto;gap:5px}.page-title h1{font-size:16px}.page-title{gap:5px}}
  .student,.student:nth-child(even){grid-template-areas:none;grid-template-rows:auto;align-items:start}
  .board-column{display:grid;min-width:0;gap:15px;align-content:start}
  .board-left{grid-column:1}.board-right{grid-column:2}
  .board-column>.section{grid-area:auto}
  .stale-note{margin:0}
  .message>summary{grid-template-columns:22px minmax(70px,112px) minmax(0,1fr) 64px;align-items:center}
  .message-icon{display:grid;place-items:center;background:#566875;color:#fff;width:21px;height:21px;border-radius:50%}
  .message-icon svg{width:13px;height:13px}
  .message-icon.person{background:#f17d0e}.message-icon.entry{background:#27ae61}.message-icon.change{background:#d25400}.message-icon.document{background:#dc1e5e}
  .message-icon.digest{background:#8d44ad}.message-icon.priority{background:#f44236}.message-icon.gate{background:#eb4b3b;border-radius:4px}.message-icon.food{background:#356e85}
  .message[open] .message-text{padding-left:30px}
  .school-details .detail-group{border:0}.school-details .detail-group>summary{padding:10px 12px}
  .always-visible .metric{border:0;border-bottom:1px solid var(--line);border-radius:0;padding:7px 4px;box-shadow:none}.always-visible .metric:last-child{border-bottom:0}
  .always-visible .metric-value{font-size:14px}.always-visible .metric-label{margin-bottom:2px}.always-visible .section-body{padding-bottom:8px}
  .timetable-section{border:0}.timetable-section .section-head{border:0}
  .timetable{border-spacing:3px}.timetable td,.timetable td.empty,.timetable td.active,.timetable tr.today td:not(.active){border:0;border-radius:4px;box-shadow:none}
  .timetable td{height:56px;background:color-mix(in srgb,var(--text) 6%,var(--surface))}
  .timetable td.active{background:color-mix(in srgb,var(--accent) 23%,var(--surface))}
  .timetable td .lesson,.mobile-period .lesson{position:relative;display:grid;justify-items:center;justify-content:stretch;align-content:center;min-height:56px;height:auto;padding:0 3px;gap:0}
  .timetable td .lesson abbr,.mobile-period .lesson abbr{font-size:17px;font-weight:750;line-height:1.04;text-align:center;max-width:100%}
  .timetable td .lesson .lesson-room,.mobile-period .lesson .lesson-room{position:absolute;bottom:3px;left:4px;max-width:calc(100% - 8px);text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px}
  .timetable td .lesson:has(.lesson-flags) .lesson-room,.mobile-period .lesson:has(.lesson-flags) .lesson-room{max-width:42%}
  .timetable td .lesson .lesson-flags,.mobile-period .lesson .lesson-flags{position:absolute;left:auto;top:auto;bottom:3px;right:3px;flex-wrap:nowrap;gap:2px}
  .timetable td .lesson .lesson-flags .tag,.mobile-period .lesson .lesson-flags .tag{font-size:9px;padding:2px 3px}
  .mobile-period{border-radius:4px;padding-block:0}.mobile-period.active{outline:0;background:color-mix(in srgb,var(--accent) 18%,var(--surface))}
  @container (max-width:790px){
    .student,.student:nth-child(even){grid-template-areas:"schedule" "canteen" "tasks" "messages" "attendance" "substitutions" "details";reading-flow:grid-rows}
    .board-column{display:contents}.board-left>.timetable-section{grid-area:schedule}.board-left>.messages-section{grid-area:messages}.board-left>.canteen-section{grid-area:canteen}
    .board-right>.tasks-section{grid-area:tasks}.board-right>.attendance-section{grid-area:attendance}.board-right>.substitutions-section{grid-area:substitutions}.board-right>.school-details{grid-area:details}
    .mobile-period .lesson{min-height:46px}.mobile-period .lesson abbr{font-size:15px}
  }
  @media(max-width:540px){.message>summary{grid-template-columns:22px minmax(0,1fr) auto;gap:3px 7px}.message-icon{grid-row:1/3}}
  .inline-source{padding:7px 4px}.inline-source h4{margin:0;font-size:12px;color:var(--muted);font-weight:600}.always-visible .source-detail{margin:3px 0 0}
  .canteen-heading{display:flex;align-items:center;gap:8px;cursor:pointer;list-style:none;padding:12px 14px;font-weight:650;font-size:16px}
  .canteen-heading svg{width:20px;height:20px;color:var(--accent)}
  .canteen-heading::after{content:'›';margin-left:auto;color:var(--muted)}.canteen-section[open]>.canteen-heading::after{content:'⌄'}
  .canteen-body{padding:0 12px 10px}.canteen-eyebrow{margin:0 0 5px;color:var(--muted);font-size:12px}
  .canteen-day{background:var(--soft);border-radius:8px;margin:0 0 6px;padding:8px 10px}
  .canteen-day-heading{display:flex;align-items:center;justify-content:space-between;gap:5px 8px;flex-wrap:wrap}
  .canteen-menu-row{display:flex;flex-wrap:wrap;gap:3px 8px;padding:6px 0 1px;overflow-wrap:anywhere;white-space:pre-line}
  .canteen-menu-row>b{color:var(--muted);font-size:12px}
  .canteen-pickup{font-size:12px;color:var(--success);font-weight:600}
  .canteen-record{margin:5px 0;font-size:12px;color:var(--muted)}
  .canteen-week>summary,.canteen-history>summary{cursor:pointer;padding:7px 0;font-weight:600;color:var(--accent)}
  .canteen-week>summary small{font-weight:400;color:var(--muted);margin-left:5px}
  @media(prefers-reduced-motion:reduce){.spinner,.icon-button.busy svg{animation:none}}
`;

class EduPageSchoolBoardPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._generation = 0;
    this._weekOffset = 0;
    this._calendarRequest = 0;
    this._dayIndex = null;
    this._students = [];
    this._events = {};
    this._todos = {};
    this._calendarErrors = {};
    this._todoErrors = {};
    this._pendingCalendars = new Set();
    this._pendingTodos = new Set();
    this._localCache = { students: null, mappingAt: 0, records: new Map() };
    this._seenStates = new Map();
    this._mappingLoading = false;
    this._menuEntity = null;
    this._menuDate = '';
    this._menuRequest = 0;
    this._menuLoading = false;
    this._menuItems = null;
    this._menuError = '';
  }

  connectedCallback() {
    this._timer = window.setInterval(() => this.queueRender(), 60000);
    this._refreshTimer = window.setInterval(() => this.load(true), REFRESH_MS);
  }

  disconnectedCallback() {
    window.clearInterval(this._timer);
    window.clearInterval(this._refreshTimer);
    if (this._frame != null) window.cancelAnimationFrame?.(this._frame);
    this._frame = null;
  }

  set narrow(value) { this._narrow = value; this.render(); }

  set hass(value) {
    if (!value) { this._hass = value; return; }
    if (this._loaded && this._connection !== value.connection) {
      this._generation += 1;
      this._weekOffset = 0;
      this._dayIndex = null;
      this._loaded = false;
      this._mappingLoading = false;
      this._students = [];
      this._events = {};
      this._todos = {};
      this._calendarErrors = {};
      this._todoErrors = {};
      this._pendingCalendars = new Set();
      this._pendingTodos = new Set();
      this._seenStates = new Map();
      this._menuEntity = null;
      this._menuDate = '';
      this._menuRequest = 0;
      this._menuLoading = false;
      this._menuItems = null;
      this._menuError = '';
      this._localCache = { students: null, mappingAt: 0, records: new Map() };
    }
    const previousStates = this._hass?.states;
    this._connection = value.connection;
    this._hass = value;
    if (this._loaded && this._students.some((student) => {
      const id = student.entities?.todo;
      const state = id && value.states[id]?.state;
      return state && state !== 'unavailable' && previousStates?.[id]?.state === 'unavailable';
    })) this.loadTodos(true);
    if (!this._loaded) {
      this._loaded = true;
      this.load();
    } else if (this._timeZone !== value.config.time_zone || this.relevantIds().some((id) => this._seenStates.get(id) !== value.states[id])) {
      this.queueRender();
    }
  }

  queueRender(schedule = window.requestAnimationFrame?.bind(window)) {
    if (!schedule) return this.render();
    if (this._frame != null) return;
    this._frame = schedule(() => {
      this._frame = null;
      this.render();
    });
  }

  cache() {
    const connection = this._hass?.connection;
    if (!connection || typeof connection !== 'object') return this._localCache;
    if (!CONNECTION_CACHE.has(connection)) CONNECTION_CACHE.set(connection, { students: null, mappingAt: 0, records: new Map() });
    return CONNECTION_CACHE.get(connection);
  }

  relevantIds() {
    return this._students.flatMap((student) => Object.values(student.entities || {}).flatMap((value) => (
      Array.isArray(value) ? value.map((subject) => subject.entity_id) : [value]
    ))).filter(Boolean);
  }

  async load(force = false) {
    if (!this._hass || this._mappingLoading) return;
    const generation = this._generation;
    const hass = this._hass;
    const cache = this.cache();
    this._error = '';
    if (!force && cache.students && Date.now() - cache.mappingAt < REFRESH_MS) {
      this._students = cache.students;
    } else {
      this._mappingLoading = true;
      this.render();
      try {
        const result = await withTimeout(hass.callWS({ type: 'homeassistantedupage/panel' }));
        if (generation !== this._generation) return;
        this._students = Array.isArray(result.students) ? result.students : [];
        cache.students = this._students;
        cache.mappingAt = Date.now();
      } catch (error) {
        if (generation === this._generation) this._error = error?.message || 'Účty EduPage sa nepodarilo načítať.';
      } finally {
        if (generation === this._generation) this._mappingLoading = false;
      }
    }
    if (generation !== this._generation) return;
    // State-backed sections appear before any calendar/todo response arrives.
    this.render();
    await Promise.allSettled([this.loadCalendars(force), this.loadTodos(force)]);
  }

  async readRecord(key, request, force, cache = this.cache()) {
    let record = cache.records.get(key);
    if (!record) {
      record = { data: undefined, fetchedAt: 0, pending: null };
      cache.records.set(key, record);
    }
    if (!force && record.data !== undefined && Date.now() - record.fetchedAt < REFRESH_MS) return record.data;
    if (!record.pending) {
      record.pending = withTimeout(Promise.resolve().then(request)).then((data) => {
        record.data = data;
        record.fetchedAt = Date.now();
        return data;
      }).finally(() => { record.pending = null; });
    }
    return record.pending;
  }

  async loadCalendars(force = false) {
    const generation = this._generation;
    const hass = this._hass;
    const cache = this.cache();
    const request = ++this._calendarRequest;
    const current = () => generation === this._generation && request === this._calendarRequest;
    const week = schoolWeek(new Date(), hass.config.time_zone || 'UTC', this._weekOffset);
    const ids = [...new Set(this._students.flatMap((student) => [student.entities?.timetable, student.entities?.assignments]).filter(Boolean))];
    await Promise.allSettled(ids.map(async (id) => {
      const key = `calendar:${id}:${week.start}:${week.end}`;
      const cached = cache.records.get(key)?.data;
      if (cached !== undefined) this._events[id] = cached;
      this._pendingCalendars.add(id);
      this._calendarErrors[id] = '';
      this.render();
      try {
        const data = await this.readRecord(key, async () => {
          const result = await hass.callWS({
            type: 'call_service', domain: 'calendar', service: 'get_events',
            target: { entity_id: id }, return_response: true,
            service_data: { start_date_time: week.start, end_date_time: week.end },
          });
          const response = result?.response || result || {};
          const items = response[id];
          if (!Array.isArray(items) && !Array.isArray(items?.events)) throw new Error('Home Assistant nevrátil údaje kalendára.');
          return Array.isArray(items) ? items : items.events;
        }, force, cache);
        if (current()) this._events[id] = data;
      } catch (error) {
        if (current()) this._calendarErrors[id] = error?.message || 'Rozvrh sa nepodarilo načítať.';
      } finally {
        if (current()) {
          this._pendingCalendars.delete(id);
          this.render();
        }
      }
    }));
  }

  async loadTodos(force = false) {
    const generation = this._generation;
    const hass = this._hass;
    const cache = this.cache();
    const ids = [...new Set(this._students.map((student) => student.entities?.todo).filter(Boolean))];
    await Promise.allSettled(ids.map(async (id) => {
      if (hass.states[id]?.state === 'unavailable') {
        this._todoErrors[id] = 'Stav splnenia úloh sa z EduPage zatiaľ nenačítal.';
        return;
      }
      const key = `todo:${id}`;
      const cached = cache.records.get(key)?.data;
      if (cached !== undefined) this._todos[id] = cached;
      this._pendingTodos.add(id);
      this._todoErrors[id] = '';
      this.render();
      try {
        const data = await this.readRecord(key, async () => {
          const result = await hass.callWS({
            type: 'call_service', domain: 'todo', service: 'get_items',
            target: { entity_id: id }, return_response: true,
            service_data: { status: ['needs_action', 'completed'] },
          });
          const response = result?.response || result || {};
          const items = response[id];
          if (!Array.isArray(items) && !Array.isArray(items?.items)) throw new Error('Home Assistant nevrátil zoznam úloh.');
          return Array.isArray(items) ? items : items.items;
        }, force, cache);
        if (generation === this._generation) this._todos[id] = data;
      } catch (error) {
        if (generation === this._generation) this._todoErrors[id] = 'Stav splnenia úloh sa z EduPage zatiaľ nenačítal.';
      } finally {
        if (generation === this._generation) {
          this._pendingTodos.delete(id);
          this.render();
        }
      }
    }));
  }

  eventList(id) { return this._events[id] || []; }

  schedule(student) {
    const id = student.entities?.timetable;
    const timeZone = this._hass.config.time_zone || 'UTC';
    const now = new Date();
    const week = schoolWeek(now, timeZone, this._weekOffset);
    const events = this.eventList(id).map((event) => {
      const start = eventDate(event.start);
      const end = eventDate(event.end);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return null;
      const p = parts(start, timeZone);
      return { ...event, start, end, day: dateKey(p), minute: p.hour * 60 + p.minute };
    }).filter((event) => event && week.days.some((day) => day.key === event.day));
    if (!events.length) {
      const error = this._calendarErrors[id];
      if (error) return `<div class="empty-state schedule-empty error" role="status">${esc(error)}</div>`;
      if (id && (this._pendingCalendars.has(id) || this._events[id] === undefined)) return '<div class="empty-state schedule-empty" role="status"><span><i class="spinner"></i>Načítavam rozvrh…</span></div>';
      return `<div class="empty-state schedule-empty"><strong>${id ? 'Rozvrh nie je k dispozícii' : 'Kalendár rozvrhu nie je dostupný'}</strong><span>${id ? 'EduPage pre tento týždeň neposkytlo žiadne hodiny.' : 'Skontrolujte načítanie integrácie EduPage.'}</span></div>`;
    }
    // Each pupil has their own bell times. Group nearby starts (e.g. 11:45/11:50)
    // instead of mixing both schools into one set of columns.
    const starts = [...new Set(events.map((event) => event.minute))].sort((a, b) => a - b);
    const numbersByTime = new Map();
    for (const event of events) {
      const match = String(event.description || '').match(/^EduPage Period: (\d+)\r?$/m);
      if (!match) continue;
      if (!numbersByTime.has(event.minute)) numbersByTime.set(event.minute, new Set());
      numbersByTime.get(event.minute).add(Number(match[1]));
    }
    const periods = [];
    for (const start of starts) {
      const previous = periods[periods.length - 1];
      const numbers = numbersByTime.get(start) || new Set();
      const differentPeriod = previous?.numbers.size && numbers.size &&
        ![...numbers].some((number) => previous.numbers.has(number));
      if (previous && start - previous.start <= 10 && !differentPeriod) {
        previous.starts.push(start);
        numbers.forEach((number) => previous.numbers.add(number));
      } else {
        periods.push({ start, starts: [start], numbers: new Set(numbers) });
      }
    }
    periods.forEach((period) => {
      const group = events.filter((event) => period.starts.includes(event.minute));
      const durations = group.map((event) => Math.round((event.end - event.start) / 60000)).sort((a, b) => a - b);
      period.end = period.start + Math.min(45, durations[Math.floor(durations.length / 2)] || 45);
    });
    const assignments = this.eventList(student.entities?.assignments);
    const today = dateKey(parts(now, timeZone));
    const mobileRows = week.days.map(() => []);
    const rows = week.days.map((day, dayIndex) => {
      const dayEvents = events.filter((event) => event.day === day.key);
      let cells = '';
      for (let i = 0; i < periods.length;) {
        const period = periods[i];
        const group = dayEvents.filter((event) => period.starts.includes(event.minute));
        if (!group.length) {
          cells += '<td class="empty"></td>';
          i += 1;
          continue;
        }
        // A double lesson occupies both periods. Concurrent clubs share one cell.
        let span = 1;
        const latestEnd = Math.max(...group.map((event) => {
          const p = parts(event.end, timeZone);
          return p.hour * 60 + p.minute;
        }));
        while (i + span < periods.length && periods[i + span].start < latestEnd
          && !dayEvents.some((event) => periods[i + span].starts.includes(event.minute))) span += 1;
        const inProgress = (event) => !/^\[Odpadlo\]/i.test(event.summary || '') && now >= event.start && now < event.end;
        const active = group.some(inProgress);
        const bySubject = new Map();
        group.forEach((event) => {
          const subject = plainText(event.summary || event.message || 'Hodina').replace(/^\[Odpadlo\]\s*/i, '');
          const cancelled = /^\[Odpadlo\]/i.test(event.summary || '');
          const key = `${subject}:${cancelled}`;
          if (!bySubject.has(key)) bySubject.set(key, { subject, cancelled, events: [] });
          bySubject.get(key).events.push(event);
        });
        const lessons = [...bySubject.values()].map(({ subject, cancelled, events: same }) => {
          const matches = cancelled ? [] : this.lessonWork(student, day.key, subject, same, assignments, timeZone);
          const homework = matches.find((task) => task.kind === 'hw');
          const exam = matches.find((task) => ['exam', 'test'].includes(task.kind));
          const project = matches.find((task) => task.kind === 'project');
          const substitutionText = same.map((event) => String(event.description || '').split('\n')
            .filter((line) => /^(?:Suplovanie|Správa suplovania|Učiteľ\/ka podľa rozvrhu):/i.test(line.trim()))
            .join('\n')).filter(Boolean).join('\n');
          const flags = [
            !cancelled && same.some(inProgress) ? '<span class="tag now">TERAZ</span>' : '',
            cancelled ? '<span class="tag red">ODPADLO</span>' : '',
            exam ? `<span class="tag amber" title="${esc(exam.title)}">TEST</span>` : '',
            project ? `<span class="tag amber" title="${esc(project.title)}">PROJ</span>` : '',
            substitutionText ? `<span class="tag amber substitution" title="${esc(substitutionText)}">SUPL</span>` : '',
            homework ? `<span class="tag amber homework" title="${esc(homework.title)}">DÚ</span>` : '',
          ].join('');
          const rooms = [...new Set(same.map((event) => event.location).filter(Boolean))].join(', ');
          const tooltip = same.map((event) => `${subject}\n${fmtTime(event.start, timeZone)}–${fmtTime(event.end, timeZone)}\n${plainText(String(event.description || '').replace(/^EduPage (?:Subject ID|Period): -?\d+\r?$/gm, '').trim())}`).join('\n\n');
          return `<div class="lesson ${cancelled ? 'cancelled' : ''}" title="${esc(tooltip)}"><abbr title="${esc(subject)}">${esc(subjectLabel(subject))}</abbr><small class="lesson-room">${esc(rooms || (same.length > 1 ? `${same.length} skupiny` : ''))}</small>${flags ? `<span class="lesson-flags">${flags}</span>` : ''}</div>`;
        }).join('');
        cells += `<td colspan="${span}" class="${active ? 'active' : ''}">${lessons}</td>`;
        const number = period.numbers.size ? [...period.numbers].sort((a,b) => a-b).join('/') : numbersByTime.size ? '—' : i + 1;
        mobileRows[dayIndex].push(`<div class="mobile-period${active ? ' active' : ''}"><div class="mobile-period-label"><strong>${number === '—' ? 'Hodina' : number + '. hodina'}</strong>${clock(group[0].minute)}–${esc(fmtTime(new Date(Math.max(...group.map((entry) => entry.end))), timeZone))}</div><div>${lessons}</div></div>`);
        i += span;
      }
      return `<tr class="${day.key === today ? 'today' : ''}"><th scope="row" class="day-label ${day.key === today ? 'today' : ''}">${['Po', 'Ut', 'St', 'Št', 'Pi'][dayIndex]}<span>${day.day}. ${day.month}.</span></th>${cells}</tr>`;
    }).join('');
    const dayIndex = this._dayIndex ?? Math.max(0, week.days.findIndex((date) => date.key === today));
    const dayButtons = week.days.map((day, i) => `<button type="button" class="weekday" data-day="${i}" aria-pressed="${i === dayIndex}" aria-label="${['Pondelok','Utorok','Streda','Štvrtok','Piatok'][i]} ${day.day}. ${day.month}.">${['Po','Ut','St','Št','Pi'][i]}<small>${day.day}. ${day.month}.</small></button>`).join('');
    const dayView = `<div class="timetable-mobile"><div class="weekdays" role="group" aria-label="Deň rozvrhu">${dayButtons}</div><div class="day-lessons">${mobileRows[dayIndex].join('') || '<p class="empty-state">Na tento deň nie sú v rozvrhu žiadne hodiny.</p>'}</div></div>`;
    return `<div class="timetable-scroll" data-scroll-key="${esc(student.key)}"><table class="timetable" aria-label="Týždenný rozvrh: ${esc(student.name)}"><colgroup><col class="day-col">${periods.map(() => '<col>').join('')}</colgroup><thead><tr><th scope="col" aria-label="Deň"></th>${periods.map((period, i) => `<th scope="col" class="period-head">${period.numbers.size ? [...period.numbers].sort((a, b) => a - b).join('/') : numbersByTime.size ? '—' : i + 1}<span>${clock(period.start)}–${clock(period.end)}</span></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>${dayView}${this._calendarErrors[id] ? `<p class="data-note error">${esc(this._calendarErrors[id])} Zobrazený je posledný načítaný rozvrh.</p>` : ''}`;
  }

  lessonWork(student, day, subject, lessons, timeline, timeZone) {
    const normalize = (value) => String(value ?? '').normalize('NFD')
      .replace(/\p{M}/gu, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
    const alias = (a, b) => !!normalize(a) && !!normalize(b) &&
      (normalize(a) === normalize(b) || normalize(subjectLabel(String(a))) === normalize(subjectLabel(String(b))));
    const ids = new Set(lessons.map((event) => String(event.description || '').match(/^EduPage Subject ID: (-?\d+)$/m)?.[1]).filter(Boolean));
    const direct = (student.school_work?.fresh ? student.school_work.items || [] : [])
      .filter((task) => task.date === day && (
        task.subject_id != null && ids.size ? ids.has(String(task.subject_id)) :
          [task.subject_short, task.subject].some((label) => alias(label, subject))
      ))
      .map((task) => ({ kind: task.kind, title: plainText(task.title) }));
    const old = timeline.flatMap((task) => {
      const start = eventDate(task.start);
      const eventDay = typeof task.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(task.start)
        ? task.start : !Number.isNaN(start.getTime()) ? dateKey(parts(start, timeZone)) : '';
      const summary = plainText(task.summary);
      const match = summary.match(/^(\[Splnené\]\s*)?\[(DÚ|Písomka(?:\/skúšanie)?|Test|Skúšanie)\]\s*([^:]+):\s*(.+)$/is);
      if (!match || eventDay !== day || !alias(match[3], subject)) return [];
      return [{ kind: match[2].toLocaleUpperCase('sk') === 'DÚ' ? 'hw' : 'exam', title: summary, text: match[4], done: !!match[1] }];
    });
    const directOpen = direct.filter((row) => !old.some((prior) => prior.done && prior.kind === row.kind &&
      normalize(prior.text) && normalize(prior.text) === normalize(row.title)));
    return [...directOpen, ...old.filter((row) => !row.done)];
  }


  inlineRows(rows, key, limit) {
    if (rows.length <= limit) return rows.join('');
    return `${rows.slice(0, limit).join('')}<details class="all-records" data-section="${esc(key)}"><summary>Ďalšie položky (${rows.length - limit})</summary>${rows.slice(limit).join('')}</details>`;
  }

  messages(student, limit = 10) {
    const events = attributes(this._hass, student.entities?.notifications).events || [];
    const items = (Array.isArray(events) ? events : []).filter((item) => (
      (item.text || item.description || item.title || item.name)
      && isBoardNotice(item)
    )).map((item, index) => ({ item, index, time: eventDate(item.timestamp || item.date).getTime() }))
      .sort((a, b) => {
        const aValid = Number.isFinite(a.time);
        const bValid = Number.isFinite(b.time);
        if (aValid !== bValid) return bValid - aValid;
        if (aValid && a.time !== b.time) return b.time - a.time;
        const aId = String(a.item.id ?? a.item.event_id ?? '');
        const bId = String(b.item.id ?? b.item.event_id ?? '');
        return aId.localeCompare(bId, undefined, { numeric: true }) || a.index - b.index;
      }).map(({ item }) => item);
    const timeZone = this._hass.config.time_zone || 'UTC';
    const rows = items.map((item, index) => {
      const text = plainText(item.text || item.description || item.title || item.name);
      const title = plainText(item.title);
      const authorValue = item.author || item.from;
      const author = typeof authorValue === 'object' ? authorValue?.name : authorValue;
      const group = messageGroup(item);
      const [glyph, tone, fallback] = noticePresentation(item, group);
      const when = item.timestamp || item.date;
      const whenDate = eventDate(when);
      const whenLabel = !Number.isNaN(whenDate.getTime()) && dateKey(parts(whenDate, timeZone)) === dateKey(parts(new Date(), timeZone)) ? fmtTime(when, timeZone) : fmtDate(when, timeZone);
      const preview = (title || text).replace(/\s+/g, ' ').trim();
      const clipped = preview.length > 105 ? preview.slice(0, 105).trimEnd() + '…' : preview;
      const id = item.id ?? item.event_id ?? `${when || ''}-${index}`;
      const date = when ? `<time title="${esc(fmtDate(when, timeZone))} ${esc(fmtTime(when, timeZone))}">${esc(whenLabel)}</time>` : '<span></span>';
      return `<details class="message" data-section="${esc(`${student.key}:message:${id}`)}"><summary><span class="message-icon ${tone}" title="${esc(fallback)}">${icon(glyph)}</span><strong class="message-author">${esc(group === 'personal' ? author || fallback : fallback)}</strong><span class="message-preview">${esc(clipped)}</span>${date}</summary><div class="message-text">${title && title !== text ? `<b class="message-title">${esc(title)}</b>` : ''}<p>${esc(text)}</p></div></details>`;
    });
    return this.inlineRows(rows, `${student.key}:messages`, limit) || '<div class="empty-state">Žiadne príspevky na zobrazenie.</div>';
  }

  schoolWork(student) {
    const work = student.school_work;
    if (!work) return '';
    const labels = {hw: 'Domáca úloha', exam: 'Písomka', test: 'Test', project: 'Projekt', other: 'Zadanie'};
    const timeZone = this._hass.config.time_zone || 'UTC';
    const today = dateKey(parts(new Date(), timeZone));
    const priority = (item) => !item.date ? 1 : item.date < today ? 2 : 0;
    const items = (work.items || []).filter((item) => item.title).sort((a, b) =>
      priority(a) - priority(b) || (priority(a) === 0 ? a.date.localeCompare(b.date) : 0));
    const rows = items.map((item) => {
      const due = item.date ? fmtDate(`${item.date}T12:00:00`, timeZone) : 'Bez pevného termínu';
      return `<article class="task task-source"><div><div class="task-main"><strong>${esc(labels[item.kind] || labels.other)}${item.subject ? ` · ${esc(item.subject)}` : ''}</strong><time>${esc(due)}</time></div><div class="task-text">${esc(item.title)}</div></div></article>`;
    });
    const stale = work.fresh ? '' : '<p class="data-note" role="status">Zoznam z EduPage sa nepodarilo obnoviť.</p>';
    return rows.length
      ? this.inlineRows(rows, `${student.key}:school-work`, 3) + stale
      : stale;
  }

  todos(student) {
    const id = student.entities?.todo;
    if (this._todos[id] === undefined) {
      if (this._todoErrors[id]) return `<div class="empty-state">${esc(this._todoErrors[id])}</div>`;
      return `<div class="empty-state" role="status">${id ? '<i class="spinner"></i>Načítavam úlohy…' : 'Zoznam úloh nie je dostupný.'}</div>`;
    }
    const timeZone = this._hass.config.time_zone || 'UTC';
    const today = dateKey(parts(new Date(), timeZone));
    const items = this._todos[id].map((item) => {
      const summary = plainText(item.summary || item.title || 'Domáca úloha');
      const description = plainText(item.description);
      const subject = description.match(/(?:^|\n)Predmet:\s*(.+)/i)?.[1] || (summary.includes(':') ? summary.split(':')[0] : '');
      const due = item.due ? (String(item.due).includes('T') ? dateKey(parts(item.due, timeZone)) : String(item.due).slice(0, 10)) : '';
      const published = description.match(/(?:^|\n)Zadan\u00e9:\s*(\d{4}-\d{2}-\d{2}T[^\s]+)/i)?.[1];
      const recorded = published ? Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(published) ? published : published + 'Z') : NaN;
      const sortDate = Number.isFinite(recorded) ? recorded : (Date.parse(due) || 0);
      return { ...item, sortDate, subject, text: subject && summary.startsWith(`${subject}:`) ? summary.slice(subject.length + 1).trim() : summary, due, done: item.status === 'completed' };
    }).sort((a, b) => b.sortDate - a.sortDate);
    const rows = items.map((item) => {
      const overdue = !item.done && item.due && item.due < today;
      const due = item.due === today ? 'Dnes' : item.due ? fmtDate(`${item.due}T12:00:00`, timeZone) : 'Bez termínu';
      return `<article class="task ${overdue ? 'overdue' : ''} ${item.done ? 'done' : ''}"><span class="checkbox" aria-label="${item.done ? 'Splnené' : 'Nesplnené'}">${item.done ? '✓' : ''}</span><div><div class="task-main"><strong>${esc(item.subject || 'Domáca úloha')}</strong><time>${esc(due)}</time></div><div class="task-text">${esc(item.text)}</div>${overdue || item.done ? `<div class="task-status">${overdue ? 'Po termíne' : 'Splnené'}</div>` : ''}</div></article>`;
    });
    const note = this._todoErrors[id] ? `<p class="data-note error">${esc(this._todoErrors[id])} Zobrazené sú posledné načítané úlohy.</p>` : '';
    if (student.school_work?.items?.some((item) => item.title && item.kind === 'hw')) {
      if (!rows.length) return note;
      const key = esc(`${student.key}:timeline-homework`);
      return `<details class="all-records" data-section="${key}"><summary>Úlohy z oznámení so stavom splnenia (${rows.length})</summary>${rows.join('')}</details>` + note;
    }
    return (this.inlineRows(rows, `${student.key}:tasks`, 4) || '<div class="empty-state">Žiadne úlohy na zobrazenie.</div>') + note;
  }

  grades(student) {
    const timeZone = this._hass.config.time_zone || 'UTC';
    const items = (student.entities?.subjects || []).map(({ entity_id: id, name }) => {
      const attrs = attributes(this._hass, id);
      const grade = attrs.latest_grade ?? attrs.last_grade ?? attrs.grade;
      return grade == null || grade === '' ? null : { name, grade, date: attrs.latest_grade_date || attrs.last_grade_date || '', title: attrs.latest_grade_title || '' };
    }).filter(Boolean).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const rows = items.map((item) => {
      const numeric = Number(item.grade);
      const color = numeric > 0 && numeric <= 2 ? 'good' : numeric >= 4 ? 'bad' : numeric === 3 ? 'warning' : '';
      const heading = `<b>${esc(item.name)}</b>${item.title ? `<small>${esc(item.title)}</small>` : ''}`;
      const date = `<time>${esc(fmtDate(item.date, timeZone))}</time>`;
      if (!/^[1-5][+-]?$/.test(String(item.grade).trim())) {
        return `<article class="grade-row grade-row-text"><div>${heading}<strong class="grade-text">${esc(item.grade)}</strong></div>${date}</article>`;
      }
      return `<article class="grade-row"><div>${heading}</div><strong class="grade ${color}">${esc(item.grade)}</strong>${date}</article>`;
    });
    return this.inlineRows(rows, `${student.key}:grades`, 4) || '<div class="empty-state">Posledné známky zatiaľ nie sú dostupné.</div>';
  }

  metric(student, key, label, glyph) {
    return `<div class="metric">${icon(glyph)}<div class="metric-content"><div class="metric-label">${esc(label)}</div><div class="metric-value">${esc(textState(this._hass, student.entities?.[key]))}</div></div></div>`;
  }


  sourceDetails(student, key, label, render, inline = false) {
    const id = student.entities?.[key];
    if (!id) return '';
    const entity = this._hass.states[id];
    const attrs = entity?.attributes;
    const available = !!attrs && !attrs.data_stale && entity.state !== 'unavailable' && (entity.state !== 'unknown' || !!attrs.as_of);
    const rows = available ? render(attrs, entity.state) : '';
    const body = rows || (available ? '<div class="empty-state">Za toto obdobie nie sú záznamy.</div>' : '<div class="empty-state">Tento zdroj údajov nie je dostupný.</div>');
    if (inline) return `<div class="inline-source"><h4>${esc(label)}</h4><div>${body}</div></div>`;
    return `<details class="section source-detail" data-section="${esc(student.key)}:${key}"><summary>${esc(label)}</summary><div class="section-body">${body}</div></details>`;
  }

  additionalSchoolDetails(student, group) {
    const item = (meta, body) => `<div class="school-fact"><small>${esc(meta)}</small><div>${esc(body)}</div></div>`;
    const monthDay = (day) => day ? day.split('-').reverse().join('.') : '';
    const assessments = {isactive:'Aktívne sa zapája', helpsclassmates:'Pomáha spolužiakom', workshard:'Pracuje usilovne', finishjob:'Dokončuje úlohy', goodcooperation:'Dobre spolupracuje', diligent:'Je usilovný/á'};
    const attendance = () => this.sourceDetails(student, 'attendance_totals', 'Absencia podľa EduPage', (a, state) =>
      item(a.as_of ? 'Stav k ' + monthDay(a.as_of) : '', [
        'Vymeškané hodiny: ' + (state === 'unknown' ? '—' : state), 'Ospravedlnené: ' + (a.excused_lessons ?? '—'),
        'Neospravedlnené: ' + (a.unexcused_lessons ?? '—'),
      ].join(' · ')),
      true
    ) + this.sourceDetails(student, 'arrival_history', 'Príchody a odchody za 30 dní', (a) =>
      (a.items || []).map((r) => item(monthDay(r.date), 'Príchod ' + (r.arrival ?? '—') + ' · Odchod ' + (r.departure ?? '—'))).join('')
    );
    const grades = () => this.sourceDetails(student, 'text_assessments', 'Pochvaly a slovné hodnotenia', (a) =>
      (a.items || []).map((r) => item([monthDay(r.date), r.subject].filter(Boolean).join(' · '), assessmentLabel(r, assessments))).join('')
    );
    return group === 'grades' ? grades() : attendance();
  }


  async loadCanteen(force = false) {
    const entityId = this.selectedStudent()?.entities?.canteen;
    if (!entityId) return;
    const generation = this._generation;
    const hass = this._hass;
    const timeZone = hass.config.time_zone || 'UTC';
    const now = new Date();
    const today = parts(now, timeZone);
    const day = dateKey(today);
    const same = this._menuEntity === entityId && this._menuDate === day;
    if (same && (this._menuLoading || (!force && (this._menuItems || this._menuError)))) return;
    const request = ++this._menuRequest;
    const current = () => generation === this._generation && request === this._menuRequest;
    this._menuEntity = entityId;
    this._menuDate = day;
    this._menuItems = null;
    this._menuLoading = true;
    this._menuError = '';
    this.render();
    const startDate = schoolWeek(now, timeZone).start;
    const end = new Date(Date.UTC(today.year, today.month - 1, today.day + 14));
    const endDate = localMidnightISO(end.getUTCFullYear(), end.getUTCMonth() + 1, end.getUTCDate(), timeZone);
    try {
      const items = await this.readRecord(`canteen:${entityId}:${day}`, async () => {
        const result = await hass.callWS({
          type: 'call_service', domain: 'calendar', service: 'get_events',
          target: { entity_id: entityId }, return_response: true,
          service_data: { start_date_time: startDate, end_date_time: endDate },
        });
        const response = result?.response || result || {};
        const items = response[entityId];
        if (!Array.isArray(items) && !Array.isArray(items?.events)) throw new Error('Jedálny lístok nie je dostupný.');
        return Array.isArray(items) ? items : items.events;
      }, force);
      if (current()) this._menuItems = items;
    } catch (error) {
      if (current()) this._menuError = 'Jedálny lístok sa zatiaľ nepodarilo načítať.';
    } finally {
      if (current()) {
        this._menuLoading = false;
        this.render();
      }
    }
  }

  canteenSection(student) {
    const id = student.entities?.canteen;
    if (!id) return '';
    const now = new Date();
    const tz = this._hass.config.time_zone || 'UTC';
    const today = dateKey(parts(now, tz));
    const groups = new Map();
    const attrs = attributes(this._hass, student.entities?.notifications);
    const pickups = new Map();
    for (const stamp of attrs.meal_pickups || []) {
      const match = String(stamp).match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2})?$/);
      if (!match) continue;
      if (!pickups.has(match[1])) pickups.set(match[1], new Set());
      pickups.get(match[1]).add(match[2]);
    }
    const label = (day) => fmtDate(day + 'T12:00:00Z', 'UTC', {weekday:'long', day:'numeric', month:'long'});
    const taken = (day) => pickups.has(day) ? `<span class="canteen-pickup">Prevzatie ${[...pickups.get(day)].sort().map(esc).join(', ')}</span>` : '';
    let content = '<p class="empty-state">Načítavam jedálny lístok…</p>';
    if (this._menuEntity === id && this._menuError) {
      content = '<p class="empty-state error">Jedálny lístok sa zatiaľ nepodarilo načítať. <button type="button" class="weekday" data-canteen-retry>Skúsiť znova</button></p>';
    } else if (this._menuEntity === id && !this._menuLoading && Array.isArray(this._menuItems)) {
      for (const item of this._menuItems) {
        const raw = item.start?.date || item.start;
        const stamp = eventDate(item.start);
        if (!Number.isFinite(stamp.getTime())) continue;
        const day = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : dateKey(parts(stamp, tz));
        if (!groups.has(day)) groups.set(day, []);
        groups.get(day).push(item);
      }
      const currentWeek = schoolWeek(now, tz);
      const key = `calendar:${student.entities?.timetable}:${currentWeek.start}:${currentWeek.end}`;
      const schedule = this._weekOffset === 0 ? this.eventList(student.entities?.timetable) : this.cache().records.get(key)?.data || [];
      const ends = schedule.flatMap((lesson) => {
        const start = eventDate(lesson.start);
        const end = eventDate(lesson.end);
        if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start ||
          /^\[Odpadlo\]/i.test(lesson.summary || '') || /\b(?:kruzok|skolsky klub|skd|druzina)\b/i.test(String(lesson.summary || '').normalize('NFD').replace(/\p{M}/gu, '')) ||
          dateKey(parts(start, tz)) !== today) return [];
        return [end.getTime()];
      });
      const afterLessons = ends.length > 0 && now.getTime() >= Math.max(...ends);
      const days = [...groups.keys()].sort();
      const featured = days.find((day) => afterLessons ? day > today : day >= today);
      const repeatToday = featured && featured !== today && pickups.has(today)
        ? `<p class="canteen-record">Dnes · ${taken(today)}</p>` : '';
      const card = (day) => {
        const meals = groups.get(day) || [];
        return `<section class="canteen-day"><div class="canteen-day-heading"><strong>${esc(label(day))}</strong>${taken(day)}</div>
          ${meals.length ? meals.map((meal) => `<div class="canteen-menu-row"><b>${esc(meal.summary || 'Jedlo')}</b><div>${esc(plainText(meal.description || meal.message || ''))}</div></div>`).join('')
            : '<p class="data-note">Menu nie je zverejnené.</p>'}</section>`;
      };
      const [year, month, dayOfMonth] = (featured || today).split('-').map(Number);
      const date = new Date(Date.parse(localMidnightISO(year, month, dayOfMonth, tz)) + 12 * 3600000);
      const menuWeek = schoolWeek(date,tz);
      const weekDays = menuWeek.days.map((d) => d.key);
      const earlier = [...pickups.keys()].filter((day) => !weekDays.includes(day) && day <= today).sort().reverse();
      const history = earlier.length ? `<details class="canteen-history" data-section="${esc(student.key)}:canteen-history"><summary>Staršie záznamy prevzatia</summary>${earlier.map((day) => `<p class="canteen-record">${esc(label(day))} · ${taken(day)}</p>`).join('')}</details>` : '';
      const week = `<details class="canteen-week" data-section="${esc(student.key)}:canteen-week"><summary>Celý týždeň <small>${weekDays[0].slice(8)}. ${weekDays[0].slice(5,7)}. – ${weekDays[4].slice(8)}. ${weekDays[4].slice(5,7)}.</small></summary>${weekDays.map(card).join('')}</details>`;
      content = (featured ? `<p class="canteen-eyebrow">${featured === today ? 'Dnes' : 'Najbližší deň s menu'}</p>${card(featured)}${repeatToday}` : '<p class="empty-state">Najbližšie menu zatiaľ nie je zverejnené.</p>') + week + history;
    }
    return `<details class="section canteen-section" data-section="${esc(student.key)}:canteen" data-canteen><summary class="canteen-heading">${icon('food')}<span>Jedálny lístok</span></summary><div class="canteen-body">${content}</div></details>`;
  }


  attendance(student) {
    const id = student.entities?.attendance;
    const attrs = attributes(this._hass, id);
    const timeZone = this._hass.config.time_zone || 'UTC';
    const state = textState(this._hass, id, '—');
    const arrival = attrs.last_arrival ? fmtTime(attrs.last_arrival, timeZone) : '—';
    const departure = attrs.last_departure ? fmtTime(attrs.last_departure, timeZone) : '—';
    return `<div class="metric" aria-label="Dochádzka: ${esc(state)}">${icon('people')}<div class="metric-content"><div class="metric-label">Dochádzka</div><div class="metric-value">${esc(state)}</div><small class="attendance-times">Príchod ${esc(arrival)} · odchod ${esc(departure)}</small></div></div>`;
  }

  studentCard(student) {
    const timeZone = this._hass.config.time_zone || 'UTC';
    const days = schoolWeek(new Date(), timeZone, this._weekOffset).days;
    const week = `<div class="week-controls"><button type="button" data-week="-1" aria-label="Predošlý týždeň">‹</button><small>${days[0].day}. ${days[0].month}. – ${days[4].day}. ${days[4].month}.</small><button type="button" data-week="1" aria-label="Ďalší týždeň">›</button></div>`;
    const sectionHead = (name, glyph, action = '') => `<div class="section-head"><h3>${icon(glyph)}${name}</h3>${action}</div>`;
    const major = ['timetable', 'assignments', 'todo', 'notifications'];
    const stale = major.some((key) => attributes(this._hass, student.entities?.[key]).data_stale) ||
      (student.entities?.subjects || []).some((subject) => attributes(this._hass, subject.entity_id).data_stale);
    const assignmentId = student.entities?.assignments;
    const assignmentNote = !student.school_work?.fresh && this._calendarErrors[assignmentId]
      ? `<p class="data-note error" role="status">Označenia DÚ a písomiek sa nepodarilo načítať. ${esc(this._calendarErrors[assignmentId])}</p>` : '';
    const detail = (key, title, glyph, body) => `<details class="detail-group" data-section="${esc(student.key)}:${key}"><summary>${icon(glyph)}<span>${title}</span></summary><div class="detail-content">${body}</div></details>`;
    const term = `<div class="term-values"><strong>${esc(textState(this._hass, student.entities?.term_first))}<small>1. polrok</small></strong><strong>${esc(textState(this._hass, student.entities?.term_second))}<small>2. polrok</small></strong></div>`;
    return `<article class="student" data-student="${esc(student.key)}" aria-label="${esc(student.name)}">
      ${stale ? '<p class="data-note stale-note">Niektoré údaje sú z posledného úspešného načítania.</p>' : ''}
      <div class="board-column board-left">
        <section class="section timetable-section">${sectionHead('Rozvrh hodín','calendar',week)}${this.schedule(student)}${assignmentNote}</section>
        ${this.canteenSection(student)}
        <section class="section messages-section">${sectionHead('Nástenka','mail')}<div class="section-body">${this.messages(student, 3)}</div></section>
      </div>
      <div class="board-column board-right">
        <section class="section tasks-section">${sectionHead('Najbližšie úlohy','tasks')}<div class="section-body">${this.taskOverview(student)}</div></section>
        <section class="section attendance-section always-visible">${sectionHead('Dochádzka','clock')}<div class="section-body">${this.attendance(student)}${this.metric(student,'lesson_attendance','Záznamy absencie za 30 dní (nie hodiny)','calendar')}${this.additionalSchoolDetails(student,'attendance')}</div></section>
        <section class="section substitutions-section always-visible">${sectionHead('Suplovanie a zvonenie','swap')}<div class="section-body">${this.metric(student,'timetable_changes','Suplovanie / zmeny','swap')}${this.metric(student,'next_ringing','Najbližšie zvonenie','clock')}${this.metric(student,'missing_teachers','Chýbajúci učitelia','people')}</div></section>
        <section class="section school-details">
          ${detail('grades','Známky a hodnotenia','grades', `<div class="grades-section">${this.grades(student)}${term}${this.additionalSchoolDetails(student,'grades')}</div>`)}
        </section>
      </div>
    </article>`;
  }

  selectedStudent() {
    return this._students.find((student) => student.key === this.cache().selectedPupil) || this._students[0];
  }

  selectPupil(key) {
    if (!this._students.some((student) => student.key === key)) return;
    this.cache().selectedPupil = key;
    this.render();
  }

  selectTimetableDay(day) {
    if (!Number.isInteger(day) || day < 0 || day > 4) return;
    this._dayIndex = day;
    this.render();
  }

  changeWeek(delta) {
    if (delta !== 1 && delta !== -1) return;
    this._weekOffset += delta;
    this._dayIndex = 0;
    this._events = {};
    this._calendarErrors = {};
    this._pendingCalendars = new Set();
    this.loadCalendars();
  }

  pupilNavigation() {
    const selected = this.selectedStudent();
    if (!selected) return '';
    if (this._students.length === 1) return `<span class="pupil-name">${esc(selected.name)}</span>`;
    return `<nav class="pupil-navigation" aria-label="Prejsť na profil">${this._students.map((student) =>
      `<button type="button" class="pupil-link" data-pupil="${esc(student.key)}" aria-pressed="${student === selected}">${esc(student.name)}</button>`).join('')}</nav>`;
  }

  taskOverview(student) {
    const direct = this.schoolWork(student);
    const tracked = this.todos(student);
    return student.school_work?.items?.length && student.entities?.todo && !student.school_work.items.some((item) => item.title && item.kind === 'hw')
      ? direct + `<details class="all-records tracked-tasks" data-section="${esc(student.key)}:tracked"><summary>Stav splnenia úloh</summary>${tracked}</details>`
      : direct + tracked;
  }


  render() {
    if (!this._hass) return;
    this._timeZone = this._hass.config.time_zone;
    this._seenStates = new Map(this.relevantIds().map((id) => [id, this._hass.states[id]]));
    const focused = this.shadowRoot.activeElement;
    const focusedAction = focused?.dataset?.action;
    const focusedPupil = focused?.dataset?.pupil;
    const focusedDay = focused?.dataset?.day;
    const focusedWeek = focused?.dataset?.week;
    const focusedSection = focused?.tagName === 'SUMMARY' ? focused.parentElement.dataset.section : null;
    const scrolls = new Map([...this.shadowRoot.querySelectorAll('[data-scroll-key]')].map((element) => [element.dataset.scrollKey, element.scrollLeft]));
    const open = new Set([...this.shadowRoot.querySelectorAll('details[open]')].map((detail) => detail.dataset.section));
    const busy = this._mappingLoading || this._pendingCalendars.size > 0 || this._pendingTodos.size > 0;
    const cache = this.cache();
    const failed = this._error || Object.values(this._calendarErrors).some(Boolean) || Object.values(this._todoErrors).some(Boolean);
    const status = busy ? 'Načítavam údaje…' : failed ? 'Niektoré údaje sa nenačítali' : cache.mappingAt ? `Panel obnovený ${fmtTime(cache.mappingAt, this._timeZone || 'UTC')}` : '';
    const selected = this.selectedStudent();
    const content = selected ? this.studentCard(selected) : `<div class="board-notice" role="status">${this._error ? esc(this._error) : this._mappingLoading ? '<i class="spinner"></i>Načítavam účty EduPage…' : 'Nie je načítaný žiadny účet EduPage. Skontrolujte integráciu v Nastaveniach → Zariadenia a služby.'}</div>`;
    this.shadowRoot.innerHTML = `<style>${STYLES}</style><header class="topbar"><div class="page-title">${this._narrow ? `<button class="icon-button" data-action="menu" aria-label="Otvoriť navigáciu Home Assistanta">${icon('menu')}</button>` : ''}<h1>Školská nástenka</h1></div>${this.pupilNavigation()}<div class="top-actions"><div class="top-meta"><time>${esc(fmtDate(new Date(), this._timeZone || 'UTC', { weekday: 'long', day: 'numeric', month: 'long' }))}</time><span role="status">${esc(status)}</span></div><button class="icon-button ${busy ? 'busy' : ''}" data-action="refresh" aria-label="Obnoviť údaje" title="Obnoviť údaje" ${busy ? 'disabled' : ''}>${icon('refresh')}</button></div></header><main class="board">${this._error && this._students.length ? `<div class="board-notice error">${esc(this._error)}</div>` : ''}${content}</main>`;
    this.shadowRoot.querySelectorAll('details').forEach((detail) => {
      detail.open = open.has(detail.dataset.section);
      if (focusedSection === detail.dataset.section) detail.querySelector('summary')?.focus({ preventScroll: true });
    });
    this.shadowRoot.querySelectorAll('[data-scroll-key]').forEach((element) => { element.scrollLeft = scrolls.get(element.dataset.scrollKey) || 0; });
    if (focusedAction) this.shadowRoot.querySelector(`[data-action="${focusedAction}"]`)?.focus({ preventScroll: true });
    this.shadowRoot.querySelectorAll('[data-pupil]').forEach((link) => {
      if (focusedPupil === link.dataset.pupil) link.focus({ preventScroll: true });
      link.addEventListener('click', () => this.selectPupil(link.dataset.pupil));
    });
    this.shadowRoot.querySelectorAll('[data-day]').forEach((button) => {
      if (focusedDay === button.dataset.day) button.focus({ preventScroll: true });
      button.addEventListener('click', () => this.selectTimetableDay(Number(button.dataset.day)));
    });
    this.shadowRoot.querySelectorAll('[data-week]').forEach((button) => {
      if (focusedWeek === button.dataset.week) button.focus({ preventScroll: true });
      button.addEventListener('click', () => this.changeWeek(Number(button.dataset.week)));
    });
    this.shadowRoot.querySelector('[data-action="refresh"]')?.addEventListener('click', () => this.load(true));
    this.shadowRoot.querySelector('[data-canteen]')?.addEventListener('toggle', (event) => {
      if (event.target.open && event.target.isConnected) this.loadCanteen();
    });
    this.shadowRoot.querySelector('[data-canteen-retry]')?.addEventListener('click', () => this.loadCanteen(true));
    this.shadowRoot.querySelector('[data-action="menu"]')?.addEventListener('click', () => this.dispatchEvent(new CustomEvent('hass-toggle-menu', { bubbles: true, composed: true })));
  }
}
if (!customElements.get('edupage-school-board-panel')) customElements.define('edupage-school-board-panel', EduPageSchoolBoardPanel);
