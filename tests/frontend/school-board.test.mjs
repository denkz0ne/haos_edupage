import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../custom_components/homeassistantedupage/www/edupage-school-board-panel.js', import.meta.url), 'utf8');
const createEnvironment = (now = '2026-10-06T08:05:00Z') => {
  class TestDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return new Date(now).getTime(); }
  }
  const registry = new Map();
  class Element {
    attachShadow() {
      this.shadowRoot = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
    }
  }
  const context = vm.createContext({
    HTMLElement: Element, customElements: { get: (key) => registry.get(key), define: (key, klass) => registry.set(key, klass) },
    window: { setTimeout, clearTimeout, setInterval, clearInterval },
    Date: TestDate, Intl, Map, Set, WeakMap, console,
  });
  vm.runInContext(source, context);
  return registry.get('edupage-school-board-panel');
};
const student = (key) => ({
  key, name: key === 'a' ? 'Emka' : 'Tomáš', school_domain: 'skola.edupage.org', class_names: ['5.A'],
  entities: { timetable: `calendar.${key}`, assignments: `calendar.${key}_tasks`, todo: `todo.${key}`, notifications: `sensor.${key}_messages`, subjects: [] },
});
const tick = () => new Promise((resolve) => setImmediate(resolve));
const response = (id, events) => ({ response: { [id]: { events } } });
const lesson = (day, hour, minute, duration, summary = 'Matematika') => ({
  start: `2026-10-${day}T${hour}:${minute}:00+02:00`,
  end: new Date(new Date(`2026-10-${day}T${hour}:${minute}:00+02:00`).getTime() + duration * 60000).toISOString(),
  summary, location: 'A1',
});

test('slow calendar and todo do not block state-backed content or the other pupil', async () => {
  const Panel = createEnvironment();
  let finishCalendar;
  let finishTodo;
  const requests = [];
  const hass = {
    config: { time_zone: 'Europe/Bratislava' }, connection: {},
    states: { 'sensor.a_messages': { state: '1', attributes: { events: [{ text: 'Celé znenie správy zo školy.', author: 'Triedny učiteľ', type: 'sprava' }] } } },
    callWS: async (message) => {
      requests.push(message);
      if (message.type === 'homeassistantedupage/panel') return { students: [student('a'), student('b')] };
      const id = message.target.entity_id;
      if (id === 'calendar.a') return new Promise((resolve) => { finishCalendar = resolve; });
      if (id === 'todo.a') return new Promise((resolve) => { finishTodo = resolve; });
      return id.startsWith('todo.') ? { response: { [id]: { items: [] } } } : response(id, []);
    },
  };
  const panel = new Panel();
  panel.hass = hass;
  await tick();
  assert.match(panel.shadowRoot.innerHTML, /Celé znenie správy zo školy/);
  assert.match(panel.shadowRoot.innerHTML, /Tomáš/);
  assert.match(panel.shadowRoot.innerHTML, /Načítavam rozvrh/);
  panel.selectPupil('b');
  assert.match(panel.shadowRoot.innerHTML, /EduPage pre tento týždeň neposkytlo/);
  panel.selectPupil('a');
  assert.equal(requests.filter((message) => message.domain === 'calendar').length, 4);
  assert.ok(requests.filter((message) => message.domain === 'calendar').every((message) => typeof message.target.entity_id === 'string'));
  finishCalendar(response('calendar.a', []));
  finishTodo({ response: { 'todo.a': { items: [] } } });
  await tick();
  assert.ok(!panel.shadowRoot.innerHTML.includes('Načítavam rozvrh'));
});

test('reopening on the same HA connection reuses fetched data and refresh explicitly refetches', async () => {
  const Panel = createEnvironment();
  let calls = 0;
  const hass = {
    config: { time_zone: 'Europe/Bratislava' }, connection: {}, states: {},
    callWS: async (message) => {
      calls++;
      if (message.type === 'homeassistantedupage/panel') return { students: [student('a')] };
      const id = message.target.entity_id;
      return id.startsWith('todo.') ? { response: { [id]: { items: [] } } } : response(id, []);
    },
  };
  const first = new Panel();
  first.hass = hass;
  await tick();
  const afterFirst = calls;
  assert.equal(afterFirst, 4);
  const second = new Panel();
  second.hass = hass;
  await tick();
  assert.equal(calls, afterFirst);
  await second.load(true);
  assert.equal(calls, 8);
  const otherConnection = new Panel();
  otherConnection.hass = { ...hass, connection: {} };
  await tick();
  assert.equal(calls, 12, 'another authenticated connection must not receive the cached pupil data');
});

test('one failed source keeps independently loaded content usable and shows a specific error', async () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  panel.hass = {
    config: { time_zone: 'Europe/Bratislava' }, connection: {}, states: {},
    callWS: async (message) => {
      if (message.type === 'homeassistantedupage/panel') return { students: [student('a')] };
      const id = message.target.entity_id;
      if (id === 'calendar.a') throw new Error('Rozvrh nedostupný');
      return id.startsWith('todo.') ? { response: { [id]: { items: [{ summary: 'Matematika: Úloha 4', status: 'needs_action' }] } } } : response(id, []);
    },
  };
  await tick();
  assert.match(panel.shadowRoot.innerHTML, /Rozvrh nedostupný/);
  assert.match(panel.shadowRoot.innerHTML, /Úloha 4/);
  assert.ok(!panel.shadowRoot.innerHTML.includes('class="rail"'));
  assert.ok(!panel.shadowRoot.innerHTML.includes('Dobrý deň'));
  assert.ok(!panel.shadowRoot.innerHTML.includes('data-view'));
  assert.ok(!panel.shadowRoot.innerHTML.includes('undefined'));
});

test('timetable columns belong to each pupil; double lessons span both periods', () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  panel._hass = { config: { time_zone: 'Europe/Bratislava' }, states: {} };
  panel._events['calendar.a'] = [
    lesson('05', '08', '00', 100, 'Slovenský jazyk a literatúra'),
    lesson('06', '08', '00', 45), lesson('06', '08', '55', 45), lesson('06', '09', '50', 45),
  ];
  panel._events['calendar.b'] = [lesson('06', '07', '10', 45)];
  const tableA = panel.schedule(student('a'));
  assert.match(tableA, /colspan="2"/);
  assert.match(tableA, /08:00–08:45/);
  assert.ok(!tableA.includes('07:10'));
  assert.match(tableA, />SJL</);
  assert.match(tableA, /title="Slovenský jazyk a literatúra"/);
  assert.match(tableA, /scope="row"/);
  assert.match(tableA, /<tr class="today">/);
  const substitutedLesson = lesson('06', '12', '00', 45, 'VLA');
  substitutedLesson.description = 'Suplovanie: Mgr. Nová zastupuje\nSpráva suplovania: Mgr. Nová zastupuje';
  panel._events['calendar.a'].push(substitutedLesson);
  assert.match(panel.schedule(student('a')), />VLA</);
  assert.match(panel.schedule(student('a')), /title="Suplovanie: Mgr\. Nová zastupuje/);
  assert.match(panel.schedule(student('a')), />SUPL<\/span>/);
  panel._events['calendar.a_tasks'] = [lesson('06', '12', '00', 45, '[DÚ] VLA: Prečítať text')];
  assert.match(panel.schedule(student('a')), /class="tag amber homework" title="\[DÚ\] VLA: Prečítať text">DÚ<\/span>/);
  assert.match(panel.schedule(student('a')), /title="\[DÚ\] VLA: Prečítať text"/);
  assert.match(source, /\.tag\.homework,\.tag\.substitution\{font-size:12px/);
});

test('message title never hides the complete body, and user content is escaped', () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  panel._hass = {
    config: { time_zone: 'Europe/Bratislava' },
    states: { 'sensor.a_messages': { attributes: { events: [
      { title: 'Pripomienka', text: 'Úplný text & pokyny\nDruhý riadok.', type: 'sprava', author: 'Učiteľ <3' },
    ] } } },
  };
  const html = panel.messages(student('a'));
  assert.match(html, /Pripomienka/);
  assert.match(html, /Úplný text &amp; pokyny\nDruhý riadok/);
  assert.match(html, /Učiteľ &lt;3/);
});

test('messages sort by actual time newest first, with stable IDs and undated items last', () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  panel._hass = {
    config: { time_zone: 'Europe/Bratislava' },
    states: { 'sensor.a_messages': { attributes: { events: [
      { id: 1, timestamp: '2026-10-06T08:00:00+02:00', text: 'Lokálny čas', author: 'ID1', type: 'sprava' },
      { id: 4, timestamp: '2026-10-06T07:30:00Z', text: 'Najnovšia', author: 'ID4', type: 'sprava' },
      { id: 2, timestamp: '2026-10-06T07:30:00Z', text: 'Rovnaký čas', author: 'ID2', type: 'sprava' },
      { id: 3, timestamp: 'neplatný dátum', text: 'Bez času', author: 'ID3', type: 'sprava' },
    ] } } },
  };

  const html = panel.messages(student('a'));

  assert.ok(html.indexOf('ID2') < html.indexOf('ID4'));
  assert.ok(html.indexOf('ID4') < html.indexOf('ID1'));
  assert.ok(html.indexOf('ID1') < html.indexOf('ID3'));
});

test('messages show the newest ten first and expand older items in order', () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  panel._hass = {
    config: { time_zone: 'Europe/Bratislava' },
    states: { 'sensor.a_messages': { attributes: { events: Array.from({ length: 12 }, (_, index) => ({
      id: 12 - index, timestamp: `2026-10-06T${String(19 - index).padStart(2, '0')}:00:00+02:00`,
      text: `Správa ${index + 1}`, type: 'sprava',
    })) } } },
  };

  const html = panel.messages(student('a'));
  assert.ok(html.indexOf('Správa 1') < html.indexOf('Správa 10'));
  assert.match(html, /Ďalšie položky \(2\)/);
  assert.ok(html.indexOf('Správa 10') < html.indexOf('Správa 11'));
  assert.ok(html.indexOf('Správa 11') < html.indexOf('Správa 12'));
});

test('canteen menu is loaded only when the inline section is opened', async () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  let menuCalls = 0;
  const canteen = { ...student('a'), entities: { ...student('a').entities, canteen: 'calendar.canteen' } };
  panel._hass = {
    config: { time_zone: 'Europe/Bratislava' }, connection: {}, states: {},
    callWS: async (message) => {
      if (message.domain === 'calendar' && message.target.entity_id === 'calendar.canteen') {
        menuCalls++;
        return response('calendar.canteen', [{ start: '2026-10-06T00:00:00+02:00', summary: 'Obed', description: 'Paradajková polievka' }]);
      }
      return { response: { [message.target.entity_id]: { events: [] } } };
    },
  };
  panel._students = [canteen];

  assert.equal(menuCalls, 0);
  assert.match(panel.canteenSection(canteen), /data-canteen/);
  await panel.loadCanteen();
  const html = panel.canteenSection(canteen);
  assert.equal(menuCalls, 1);
  assert.match(html, /Jedálny lístok/);
  assert.match(html, /Paradajková polievka/);
});

test('unrelated HA state changes cause no render and no extra data requests', async () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  let calls = 0;
  const hass = {
    config: { time_zone: 'Europe/Bratislava' }, connection: {}, states: {},
    callWS: async (message) => {
      calls++;
      if (message.type === 'homeassistantedupage/panel') return { students: [student('a')] };
      const id = message.target.entity_id;
      return id.startsWith('todo.') ? { response: { [id]: { items: [] } } } : response(id, []);
    },
  };
  panel.hass = hass;
  await tick();
  const original = panel.shadowRoot.innerHTML;
  panel.hass = { ...hass, states: { 'sensor.unrelated': { state: '100' } } };
  assert.equal(panel.shadowRoot.innerHTML, original);
  assert.equal(calls, 4);
});

test('the calendar window starts on Monday in HA time after the autumn DST change', async () => {
  const Panel = createEnvironment('2026-10-28T12:00:00Z');
  const requests = [];
  const panel = new Panel();
  panel.hass = {
    config: { time_zone: 'Europe/Bratislava' }, connection: {}, states: {},
    callWS: async (message) => {
      if (message.type === 'homeassistantedupage/panel') return { students: [student('a')] };
      requests.push(message);
      const id = message.target.entity_id;
      return id.startsWith('todo.') ? { response: { [id]: { items: [] } } } : response(id, []);
    },
  };
  await tick();
  const range = requests.find((message) => message.domain === 'calendar').service_data;
  assert.equal(range.start_date_time, '2026-10-25T23:00:00.000Z');
  assert.equal(range.end_date_time, '2026-10-30T23:00:00.000Z');
});

test('dateTime objects parse correctly and only the current lesson is emphasized', () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  panel._hass = { config: { time_zone: 'Europe/Bratislava' }, states: {} };
  const current = lesson('06', '09', '50', 45);
  panel._events['calendar.a'] = [
    { ...current, start: { dateTime: current.start }, end: { dateTime: current.end } },
    lesson('06', '10', '55', 45, 'Anglický jazyk'),
  ];
  const html = panel.schedule(student('a'));
  assert.match(html, /TERAZ/);
  assert.ok(!html.includes('ĎALEJ'));
});

test('switching connections discards a late mapping response from the previous session', async () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  let finishOldMapping;
  panel.hass = {
    config: { time_zone: 'Europe/Bratislava' }, connection: {}, states: {},
    callWS: () => new Promise((resolve) => { finishOldMapping = resolve; }),
  };
  panel.hass = {
    config: { time_zone: 'Europe/Bratislava' }, connection: {}, states: {},
    callWS: async (message) => {
      if (message.type === 'homeassistantedupage/panel') return { students: [{ ...student('b'), name: 'Nový účet' }] };
      const id = message.target.entity_id;
      return id.startsWith('todo.') ? { response: { [id]: { items: [] } } } : response(id, []);
    },
  };
  await tick();
  finishOldMapping({ students: [{ ...student('a'), name: 'Starý účet' }] });
  await tick();
  assert.match(panel.shadowRoot.innerHTML, /Nový účet/);
  assert.ok(!panel.shadowRoot.innerHTML.includes('Starý účet'));
});

test('late calendar and todo responses cannot overwrite a new authenticated connection', async () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  let finishOldCalendar;
  let finishOldTodo;
  panel.hass = {
    config: { time_zone: 'Europe/Bratislava' }, connection: {}, states: {},
    callWS: async (message) => {
      if (message.type === 'homeassistantedupage/panel') return { students: [student('a')] };
      const id = message.target.entity_id;
      if (id === 'calendar.a') return new Promise((resolve) => { finishOldCalendar = resolve; });
      if (id === 'todo.a') return new Promise((resolve) => { finishOldTodo = resolve; });
      return response(id, []);
    },
  };
  await tick();
  panel.hass = {
    config: { time_zone: 'Europe/Bratislava' }, connection: {}, states: {},
    callWS: async (message) => {
      if (message.type === 'homeassistantedupage/panel') return { students: [student('a')] };
      const id = message.target.entity_id;
      return id.startsWith('todo.') ? { response: { [id]: { items: [{ summary: 'Nové zadanie', status: 'needs_action' }] } } } : response(id, []);
    },
  };
  await tick();
  finishOldCalendar(response('calendar.a', [lesson('06', '08', '00', 45, 'Stará hodina')]));
  finishOldTodo({ response: { 'todo.a': { items: [{ summary: 'Staré zadanie', status: 'needs_action' }] } } });
  await tick();
  assert.match(panel.shadowRoot.innerHTML, /Nové zadanie/);
  assert.ok(!panel.shadowRoot.innerHTML.includes('Staré zadanie'));
  assert.ok(!panel.shadowRoot.innerHTML.includes('Stará hodina'));
  assert.equal(panel._pendingTodos.size, 0);
});

test('assignment marker errors are visible without blocking a loaded timetable', async () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  panel.hass = {
    config: { time_zone: 'Europe/Bratislava' }, connection: {}, states: {},
    callWS: async (message) => {
      if (message.type === 'homeassistantedupage/panel') return { students: [student('a')] };
      const id = message.target.entity_id;
      if (id === 'calendar.a_tasks') throw new Error('DÚ kalendár nedostupný');
      return id.startsWith('todo.') ? { response: { [id]: { items: [] } } } : response(id, [lesson('06', '08', '00', 45)]);
    },
  };
  await tick();
  assert.match(panel.shadowRoot.innerHTML, /Týždenný rozvrh/);
  assert.match(panel.shadowRoot.innerHTML, /Označenia DÚ a písomiek sa nepodarilo načítať/);
  assert.match(panel.shadowRoot.innerHTML, /Niektoré údaje sa nenačítali/);
});

test('stale subject grades contribute to the pupil data warning', () => {
  const Panel = createEnvironment();
  const panel = new Panel();
  panel._hass = { config: { time_zone: 'Europe/Bratislava' }, states: { 'sensor.grade': { attributes: { data_stale: true, latest_grade: 2 } } } };
  const child = student('a');
  child.entities.subjects = [{ name: 'Matematika', entity_id: 'sensor.grade' }];
  assert.match(panel.studentCard(child), /Niektoré údaje sú z posledného úspešného načítania/);
});

test('homework shows the four newest published tasks first, not the earliest deadlines', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config: {time_zone: 'Europe/Bratislava'}};
  panel._todos['todo.a'] = [
    { summary: 'FirstNotice', due: '2026-10-12', description: 'Zadan\u00e9: 2026-10-01T10:00:00' },
    { summary: 'SecondNotice', due: '2026-10-10', description: 'Zadan\u00e9: 2026-10-02T10:00:00' },
    { summary: 'ThirdNotice', due: '2026-10-09', description: 'Zadan\u00e9: 2026-10-03T10:00:00' },
    { summary: 'FourthNotice', due: '2026-10-08', description: 'Zadan\u00e9: 2026-10-04T10:00:00' },
    { summary: 'NewestNotice', due: '2026-10-20', description: 'Zadan\u00e9: 2026-10-05T10:00:00' },
  ];
  const html = panel.todos(student('a'));
  assert.ok(html.indexOf('NewestNotice') < html.indexOf('<details'));
  assert.ok(html.indexOf('NewestNotice') < html.indexOf('FourthNotice'));
  assert.ok(html.indexOf('FirstNotice') > html.indexOf('<details'));
});

test('canteen ignores late data from another HA connection', async () => {
  const panel = new (createEnvironment())();
  const a = student('a'); a.entities.canteen = 'calendar.canteen_a';
  const b = student('b'); b.entities.canteen = 'calendar.canteen_b';
  let finishOld;
  const hass = (stu) => ({
    connection: {}, config: {time_zone:'Europe/Bratislava'}, states:{},
    callWS: (m) => {
      if (m.type === 'homeassistantedupage/panel') return Promise.resolve({students:[stu]});
      if (m.target.entity_id === 'calendar.canteen_a') return new Promise((resolve) => {finishOld = resolve;});
      if (m.target.entity_id === 'calendar.canteen_b') return Promise.resolve(response('calendar.canteen_b', [{summary:'New menu'}]));
      if (m.domain === 'todo') return Promise.resolve({response:{[m.target.entity_id]:{items:[]}}});
      return Promise.resolve(response(m.target.entity_id, []));
    },
  });
  panel.hass = hass(a); await tick();
  const old = panel.loadCanteen(); await tick();
  panel.hass = hass(b); await tick();
  await panel.loadCanteen();
  finishOld(response('calendar.canteen_a', [{summary:'Old menu'}]));
  await old;
  assert.equal(panel._menuItems[0].summary, 'New menu');
});

test('structured announcements are separate from homework and escape school-supplied text', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config: {time_zone: 'Europe/Bratislava'}};
  const item = student('a');
  item.school_work = {fresh: true, items: [{kind:'exam', title:'<img> biology', date:'2026-10-10'}]};
  const html = panel.schoolWork(item);
  assert.match(html, /&lt;img&gt; biology/);
  assert.doesNotMatch(html, /<img>/);
  assert.match(html, /P\u00edsomka/);
  assert.equal(panel.schoolWork(student('b')), '');
});

test('school homework is shown even when the notifications already contain some tasks', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config: {time_zone: 'Europe/Bratislava'}};
  panel._todos['todo.a'] = [{summary:'Older timeline homework'}];
  const pupil = student('a');
  pupil.school_work = {fresh:true, items:[
    {kind:'hw', title:'Practice writing', subject:'Language', date:'2026-10-12'},
    {kind:'hw', title:'Page 44 exercise', subject:'Math', date:'2026-10-12'},
  ]};
  assert.match(panel.schoolWork(pupil), /Practice writing/);
  assert.match(panel.schoolWork(pupil), /Page 44 exercise/);
});

test('only the currently running subject in a shared timetable cell gets the now badge', () => {
  const panel = new (createEnvironment('2026-10-06T08:20:00Z'))();
  panel._hass = {config: {time_zone: 'Europe/Bratislava'}, states:{}};
  const pupil = student('a');
  panel._events['calendar.a'] = [
    lesson('06', 10, '00', 45, 'Matematika'),
    lesson('06', 10, '00', 15, 'Dejepis'),
  ];
  const html = panel.schedule(pupil);
  const [desktop, mobile] = html.split('<div class="timetable-mobile"');
  assert.equal((desktop.match(/class="tag now"/g) || []).length, 1);
  assert.equal((mobile.match(/class="tag now"/g) || []).length, 1);
});

test('bursts of HA entity updates render once per frame with the latest state', () => {
  const panel = new (createEnvironment())();
  const frames = [];
  let renders = 0;
  panel._hass = {config: {time_zone: 'Europe/Bratislava'}, states: {}};
  panel.render = () => {renders += 1;};
  const frame = (callback) => frames.push(callback);
  panel.queueRender(frame);
  panel.queueRender(frame);
  assert.equal(frames.length, 1);
  assert.equal(renders, 0);
  frames[0]();
  assert.equal(renders, 1);
});

test('schoolwork rows use a full text column without reserving the checkbox track', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config: {time_zone: 'Europe/Bratislava'}};
  const item = student('a');
  item.school_work = {fresh: true, items: [{kind:'hw', title:'Write exercise on page 12', date:'2026-10-10'}]};
  assert.match(panel.schoolWork(item), /class="task task-source"/);
  assert.match(source, /\.task-source\{grid-template-columns:minmax\(0,1fr\)\}/);
});

test('long descriptive grades get a wrapping row rather than the numeric badge', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config: {time_zone: 'Europe/Bratislava'}, states: {
    'sensor.grade': { attributes: { latest_grade: 'Active in class and participates', latest_grade_date: '2026-10-12' }},
    'sensor.numeric': { attributes: { latest_grade: 1, latest_grade_date: '2026-10-11' }},
  }};
  const item = student('a');
  item.entities.subjects = [{entity_id:'sensor.grade', name:'English'}, {entity_id:'sensor.numeric', name:'Math'}];
  const html = panel.grades(item);
  assert.match(html, /class="grade-row grade-row-text"[^>]*>.*class="grade-text">Active in class and participates/);
  assert.match(html, /class="grade good">1</);
  assert.match(source, /\.grade-row-text\{grid-template-columns:minmax\(0,1fr\) 42px\}/);
});

test('long school messages start as compact summaries but the whole body is expandable', () => {
  const panel = new (createEnvironment())();
  const lengthy = 'Intro ' + 'continued text '.repeat(24) + 'Full ending.';
  panel._hass = {config:{time_zone:'Europe/Bratislava'}, states:{
    'sensor.a_messages': {attributes:{events:[{id:7,type:'sprava',text:lengthy,author:'Example teacher'}]}},
  }};
  const html = panel.messages(student('a'));
  assert.match(html, /<details class="message[^"]*" data-section="a:message:7">/);
  const summary = html.match(/<summary>(.*?)<\/summary>/s)[1];
  assert.doesNotMatch(summary, /Full ending/);
  assert.match(html, /Full ending/);
});

test('student overview pairs timetable and notice board, with tasks before secondary details', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config:{time_zone:'Europe/Bratislava'},states:{}};
  const html = panel.studentCard(student('a'));
  assert.ok(html.indexOf('timetable-section') < html.indexOf('tasks-section'));
  assert.ok(html.indexOf('messages-section') < html.indexOf('tasks-section'));
  assert.ok(html.indexOf('grades-section') > html.indexOf('messages-section'));
  assert.match(html, /<section class="section school-details"/);
  assert.match(html, /<details class="detail-group"/);
});
test('school details show the actual new rows only for a readable and available pupil entity', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config:{time_zone:'Europe/Bratislava'}, states:{
    'sensor.arrivals': {state:'1', attributes:{items:[{date:'2026-12-10',arrival:'08:05',departure:null}]}},
    'sensor.assessments': {state:'1', attributes:{items:[{date:'2026-12-11',text:'Good effort <safe>',subject:'Math'}]}},
    'sensor.stats': {state:'0', attributes:{as_of:'2026-12-11',excused_lessons:0,unexcused_lessons:0}},
  }};
  const item = student('a');
  const absent = panel.studentCard(item);
  assert.doesNotMatch(absent, /Good effort|08:05/);
  Object.assign(item.entities,{arrival_history:'sensor.arrivals',text_assessments:'sensor.assessments',attendance_totals:'sensor.stats'});
  const html = panel.studentCard(item);
  assert.match(html, /08:05/);
  assert.match(html, /Good effort &lt;safe&gt;/);
  assert.match(html, /Absencia podľa EduPage/);
  panel._hass.states['sensor.assessments'].state = 'unavailable';
  assert.doesNotMatch(panel.studentCard(item), /Good effort/);
});
test('both pupils get exact subject and date markers from dedicated homework, even with no timeline events', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config:{time_zone:'Europe/Bratislava'}, states:{}};
  const a = student('a'), b = student('b');
  const math = {...lesson('06','08','00',45,'MAT'),description:'EduPage Subject ID: 123'};
  const other = {...lesson('06','09','00',45,'SJL'),description:'EduPage Subject ID: 234'};
  panel._events = {'calendar.a':[math,other], 'calendar.b':[other,math]};
  a.school_work = {fresh:true,items:[
    {kind:'hw',date:'2026-10-06',subject:'Matematika',subject_id:'123',title:'Only first pupil'},
    {kind:'hw',date:'2026-10-07',subject_id:'234',title:'Wrong day'},
  ]};
  b.school_work = {fresh:true, items:[{kind:'exam',date:'2026-10-06',subject_short:'SJL',title:'Only second pupil'}]};
  const aHtml = panel.schedule(a), bHtml = panel.schedule(b);
  assert.match(aHtml, /title="Only first pupil">DÚ/);
  assert.doesNotMatch(aHtml, /Wrong day|Only second pupil/);
  assert.match(bHtml, /title="Only second pupil">TEST/);
  assert.doesNotMatch(bHtml, /Only first pupil/);
  a.school_work.fresh = false;
  assert.doesNotMatch(panel.schedule(a), /Only first pupil/);
});
test('the board has the same labelled navigation and section order for both pupils', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config:{time_zone:'Europe/Bratislava'}, states:{}};
  const a = student('a'), b = student('b');
  panel._students = [a,b];
  assert.match(panel.pupilNavigation(), /aria-label="Prejsť na profil"/);
  assert.match(panel.pupilNavigation(), /data-pupil="a"/);
  assert.match(panel.pupilNavigation(), /data-pupil="b"/);
  for (const pupil of [a,b]) {
    const html = panel.studentCard(pupil);
    assert.ok(html.indexOf('timetable-section') < html.indexOf('tasks-section'));
    assert.ok(html.indexOf('messages-section') < html.indexOf('tasks-section'));
    assert.ok(html.indexOf('messages-section') < html.indexOf('school-details'));
  }
});
test('uses school period zero and does not renumber the first regular lesson', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config:{time_zone:'Europe/Bratislava'}, states:{}};
  const period = (day,h,m,length,name,n) => ({...lesson(day,h,m,length,name),description:'EduPage Period: '+n});
  panel._events = {
    'calendar.b':[period('06','08','00',45,'ANJ',1), period('08','07','20',20,'THF',0), period('08','08','55',45,'SJL',2)],
    'calendar.a':[period('06','08','00',45,'SJL',1), period('08','08','55',45,'MAT',2)],
  };
  const b = panel.schedule(student('b')), a = panel.schedule(student('a'));
  assert.match(b, /class="period-head">0<span>07:20\u201307:40/);
  assert.match(b, /class="period-head">1<span>08:00\u201308:45/);
  assert.match(b, /class="period-head">2<span>08:55\u201309:40/);
  assert.doesNotMatch(a, /class="period-head">0</);
  assert.doesNotMatch(b, /EduPage Period/);
});
test('mobile timetable shows one complete day and switches without horizontal navigation', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config:{time_zone:'Europe/Bratislava'}, states:{}};
  const item = student('a');
  panel._events['calendar.a'] = [lesson('06','08','00',45,'Matematika'), lesson('07','09','00',45,'Hudobná výchova')];
  let html = panel.schedule(item);
  assert.match(html, /data-day="1" aria-pressed="true"/);
  assert.match(html, /class="mobile-period".*Matematika/);
  panel.selectTimetableDay(2);
  html = panel.schedule(item);
  assert.match(html, /data-day="2" aria-pressed="true"/);
  assert.match(html, /class="mobile-period".*Hudobná výchova/);
});

test('one visible profile reuses the same two-column layout when the pupil changes', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config:{time_zone:'Europe/Bratislava'}, states:{}};
  panel._students = [student('a'),student('b')];
  panel.render();
  assert.match(panel.shadowRoot.innerHTML, /data-student="a"/);
  assert.doesNotMatch(panel.shadowRoot.innerHTML, /data-student="b"/);
  panel.selectPupil('b');
  assert.match(panel.shadowRoot.innerHTML, /data-student="b"/);
  assert.doesNotMatch(panel.shadowRoot.innerHTML, /data-student="a"/);
});

test('switching weeks ignores a late result for the old week', async () => {
  const panel = new (createEnvironment())();
  const a = student('a'); a.entities.assignments = null;
  let resolveFirst;
  const calls = [];
  panel._students = [a];
  panel._hass = {connection:{},config:{time_zone:'Europe/Bratislava'},states:{},callWS: (m) => {
    calls.push(m.service_data.start_date_time);
    return calls.length === 1 ? new Promise((resolve) => {resolveFirst = resolve;}) : Promise.resolve(response('calendar.a',[{summary:'New week'}]));
  }};
  const original = panel.loadCalendars();
  await tick();
  panel.changeWeek(1);
  await tick();
  resolveFirst(response('calendar.a',[{summary:'Old week'}]));
  await original;
  assert.equal(panel._events['calendar.a'][0].summary,'New week');
  assert.equal(Date.parse(calls[1]) - Date.parse(calls[0]), 7 * 86400000);
});

test('readable praise and empty attendance do not misrepresent unavailable data', () => {
  const panel = new (createEnvironment())();
  const a = student('a');
  Object.assign(a.entities,{text_assessments:'sensor.praise',arrival_history:'sensor.arrivals'});
  panel._hass = {config:{time_zone:'Europe/Bratislava'},states:{
    'sensor.praise':{state:'2',attributes:{items:[{text:'isactive'},{kind:'finishjob',text:'Good effort today'}]}},
    'sensor.arrivals':{state:'0',attributes:{items:[]}},
  }};
  const html = panel.studentCard(a);
  assert.match(html,/Aktívne sa zapája/);
  assert.match(html,/Good effort today/);
  assert.doesNotMatch(html,/isactive/);
  assert.match(html,/Za toto obdobie nie sú záznamy/);
  panel._hass.states['sensor.arrivals'].state = 'unavailable';
  assert.match(panel.studentCard(a),/Tento zdroj údajov nie je dostupný/);
});

test('messages and operational notices are one chronological feed with distinct icons', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config:{time_zone:'Europe/Bratislava'},states:{
    'sensor.a_messages': {attributes:{events:[
      {type:'sprava',text:'Napísaná správa',author:'Učiteľ',timestamp:'2026-10-06T09:00:00+02:00'},
      {type:'changeroom',text:'Automatická zmena miestnosti',author:'Učiteľ',timestamp:'2026-10-06T10:00:00+02:00'},
      {type:'znamka',text:'Už je v známkach'},
      {type:'homework',text:'Už je v úlohách'},
      {type:'strava_kredit',text:'Kredit jedálne'},
      {type:'sprava',text:'OZNAM - úprava prevádzky',author:'Administrátor'},
    ]}},
  }};
  const html = panel.messages(student('a'));
  assert.doesNotMatch(html, /message-group|Správy od ľudí|Prevádzkové oznamy/);
  assert.ok(html.indexOf('Automatická zmena') < html.indexOf('Napísaná správa'));
  assert.match(html, /message-icon change/);
  assert.match(html, /message-icon person/);
  assert.match(source, /\.message-icon\.person\{background:#f17d0e\}/);
  assert.match(source, /\.message-icon\.change\{background:#d25400\}/);
  assert.match(html, /message-icon food/);
  assert.match(html, /message-icon priority/);
  assert.match(html, /Kredit jedálne/);
  assert.match(html, /úprava prevádzky/);
  assert.doesNotMatch(html,/Už je v/);
});

test('attendance and substitutions are visible in their own stack, without opening details', () => {
  const panel = new (createEnvironment())();
  panel._hass = {config:{time_zone:'Europe/Bratislava'},states:{}};
  const html = panel.studentCard(student('a'));
  assert.match(html, /class="board-column board-left"/);
  assert.match(html, /class="board-column board-right"/);
  assert.match(html, /<section class="section attendance-section always-visible"/);
  assert.match(html, /<section class="section substitutions-section always-visible"/);
  assert.doesNotMatch(html, /<details[^>]*:(?:presence|changes)"/);
});

test('unavailable to-do entity is not called and does not hide direct homework', async () => {
  const panel = new (createEnvironment())();
  const a = student('a'); a.school_work = {fresh:true,items:[{kind:'hw',title:'Available direct task'}]};
  panel._students = [a];
  const calls = [];
  panel._hass = {config:{time_zone:'Europe/Bratislava'},states:{'todo.a':{state:'unavailable'}},
    callWS: (m) => { calls.push(m); return Promise.reject(new Error('Service call requested response data but did not match any entities')); }};
  await panel.loadTodos();
  assert.equal(calls.length, 0);
  assert.match(panel.studentCard(a),/Available direct task/);
  assert.doesNotMatch(panel.studentCard(a),/Service call requested/);
});

test('inline canteen defaults to the next service day after lessons and shows pickup times for each recorded date', () => {
  const panel = new (createEnvironment('2026-10-09T12:15:00Z'))();
  const a = student('a'); a.entities.canteen = 'calendar.canteen_a';
  panel._students = [a];
  panel._hass = {config:{time_zone:'Europe/Bratislava'},states:{
    'sensor.a_messages':{attributes:{meal_pickups:['2026-10-09T11:43:20','2026-10-08T11:38:00']}},
  }};
  panel._events['calendar.a'] = [lesson('09','09','00',45,'Matematika'), lesson('09','15','00',45,'Krúžok')];
  panel._menuEntity = a.entities.canteen;
  panel._menuItems = [
    {start:'2026-10-09T11:00:00+02:00',summary:'Obed',description:'Piatkové menu'},
    {start:'2026-10-12T11:00:00+02:00',summary:'Obed',description:'Pondelkové menu'},
    {start:'2026-10-13T11:00:00+02:00',summary:'Obed',description:'Utorkové menu'},
  ];
  const html = panel.canteenSection(a);
  const summary = html.split('<details class="canteen-week"')[0];
  assert.match(summary, /Pondelkové menu/);
  assert.match(summary, /11:43/);
  assert.doesNotMatch(summary, /Utorkové menu/);
  assert.match(html, /Celý týždeň/);
  assert.match(html, /Utorkové menu/);
  assert.doesNotMatch(html, /Piatkové menu/);
  assert.match(html, /11:38/);
  const board = panel.studentCard(a);
  assert.ok(board.indexOf('timetable-section') < board.indexOf('canteen-section'));
  assert.ok(board.indexOf('canteen-section') < board.indexOf('messages-section'));
});
