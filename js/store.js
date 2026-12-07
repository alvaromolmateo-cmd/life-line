// Estado de la aplicación y persistencia en localStorage.
// Capa aislada para poder cambiar el almacenamiento más adelante, por ejemplo por sincronización entre dispositivos.
//
// Cada cosa se guarda una sola vez y se relaciona por identificador: una tarea apunta a su proyecto
// y a su categoría, y el calendario la muestra por su fecha límite. No hay copias de la misma información.

import { uid } from './ui.js';
import { isKey, isTime, weekStart, todayKey, addDays, fmtWeekRange, fmtLong } from './dates.js';

const STORAGE_KEY = 'lifeline:data';
export const DATA_VERSION = 7;

// Bloqueada: no depende de ti, como una práctica que el profesor aún no ha abierto. Sigue abierta, pero
// no se da por atrasada aunque pase su fecha límite y se ve aparte.
export const TASK_STATUSES = ['pending', 'doing', 'blocked', 'done'];
export const TASK_STATUS_LABEL = { pending: 'Pendiente', doing: 'En curso', blocked: 'Bloqueada', done: 'Hecha' };

export const PRIORITIES = ['low', 'normal', 'high'];
export const PRIORITY_LABEL = { low: 'Baja', normal: 'Normal', high: 'Alta' };
const PRIORITY_RANK = { high: 0, normal: 1, low: 2 };

export const PROJECT_STATUSES = ['active', 'paused', 'done'];
export const PROJECT_STATUS_LABEL = { active: 'Activo', paused: 'En pausa', done: 'Terminado' };

// Tipos de evento. Cada persona los pone, los quita y los cambia desde Ajustes. Además del nombre y del
// color, cada tipo decide qué tarea crea cada evento suyo (ver «Eventos con tarea» más abajo):
// - `none`: ninguna. El evento solo marca el día.
// - `self`: el propio evento es una tarea, la que se marca como hecha. Como una entrega.
// - `prep`: una tarea para prepararlo, cuyo título empieza por `prefix`. Como estudiar un examen.
export const TASK_MODES = ['none', 'self', 'prep'];

// Los de siempre: quien empieza, o viene de antes de la versión 7 de los datos, parte de estos.
// Conservan sus identificadores, que son los que ya guardaban los eventos en `type`.
const DEFAULT_EVENT_TYPES = [
  { id: 'event', name: 'Evento', color: 'indigo', task: 'none' },
  { id: 'appointment', name: 'Cita', color: 'teal', task: 'none' },
  { id: 'exam', name: 'Examen', color: 'coral', task: 'prep', prefix: 'Estudiar:' },
  { id: 'delivery', name: 'Entrega', color: 'amber', task: 'self', doneLabel: 'Entregada', lateLabel: 'Sin entregar' },
  { id: 'date', name: 'Fecha importante', color: 'pink', task: 'none' },
];

export const ENTRY_KINDS = ['note', 'idea', 'progress'];
export const ENTRY_KIND_LABEL = { note: 'Nota', idea: 'Idea', progress: 'Avance' };

export const COLORS = ['indigo', 'blue', 'teal', 'green', 'amber', 'coral', 'pink', 'violet', 'slate'];
export const COLOR_LABEL = {
  indigo: 'Índigo', blue: 'Azul', teal: 'Turquesa', green: 'Verde', amber: 'Ámbar', coral: 'Coral', pink: 'Rosa', violet: 'Violeta', slate: 'Gris',
};

// Bloques de la pantalla de inicio. El orden y cuáles se ven lo decide cada persona.
export const WIDGETS = ['hoy', 'calendario', 'sprint', 'tareas', 'eventos', 'proyectos', 'diario', 'bandeja', 'actividad'];
export const WIDGET_LABEL = {
  hoy: 'Tu día',
  calendario: 'Calendario',
  sprint: 'Sprint de la semana',
  tareas: 'Tareas pendientes',
  eventos: 'Próximos eventos',
  proyectos: 'Proyectos activos',
  diario: 'Diario',
  bandeja: 'Bandeja de entrada',
  actividad: 'Actividad reciente',
};

const DEFAULT_CATEGORIES = [
  ['estudios', 'Estudios', 'blue'],
  ['proyectos', 'Proyectos personales', 'indigo'],
  ['organizacion', 'Organización personal', 'teal'],
  ['desarrollo', 'Desarrollo personal', 'violet'],
  ['entrenamiento', 'Entrenamiento', 'coral'],
  ['cotidiana', 'Vida cotidiana', 'amber'],
];

export const DEFAULT_SETTINGS = {
  name: '',
  theme: 'auto',
  calendarMode: 'month',
  // Los sprints son opcionales: con esto apagado desaparecen del menú, de Inicio y de las fichas.
  useSprints: true,
};

const defaultDashboard = () => WIDGETS.map((id) => ({ id, on: true }));

export function defaultState() {
  return {
    version: DATA_VERSION,
    createdAt: new Date().toISOString(),
    categories: DEFAULT_CATEGORIES.map(([id, name, color], order) => ({ id, name, color, order })),
    eventTypes: DEFAULT_EVENT_TYPES.map(normEventType),
    inbox: [],
    tasks: [],
    projects: [],
    events: [],
    sprints: [],
    journal: [],
    dayNotes: {},
    activity: [],
    settings: { ...DEFAULT_SETTINGS, dashboard: defaultDashboard() },
  };
}

// ---------- Limpieza de valores ----------
// Las mismas funciones dan forma a lo que se crea, a lo que se edita y a lo que se carga o importa.
const now = () => new Date().toISOString();
const str = (v) => (v == null ? '' : String(v));
const oneOf = (v, list, def) => (list.includes(v) ? v : def);
const cleanKey = (v) => (isKey(v) ? v : '');
const cleanTime = (v) => (isTime(v) ? v : '');
const cleanIso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : '');
const cleanTags = (v) => {
  const list = Array.isArray(v) ? v : str(v).split(',');
  return [...new Set(list.map((t) => str(t).trim().replace(/^#+/, '')).filter(Boolean))];
};

// Tipos de evento en el orden que elige cada persona. El primero es el que se propone al crear un evento
// y el que toma un evento cuyo tipo no existe.
const sortedTypes = (st) => st.eventTypes.slice().sort((a, b) => a.order - b.order);
// Por si faltaran todos, que no debería pasar: siempre queda al menos uno.
const NO_TYPE = { id: '', name: 'Evento', color: 'indigo', task: 'none', prefix: '', doneLabel: 'Hecho', lateLabel: 'Sin hacer' };
const typeIn = (st, id) => st.eventTypes.find((t) => t.id === id) || sortedTypes(st)[0] || NO_TYPE;
// Qué tarea le toca a un evento según su tipo: `none`, `self` o `prep`.
const modeOf = (st, ev) => typeIn(st, ev.type).task;

const refsOf = (st) => ({
  cats: new Set(st.categories.map((c) => c.id)),
  projects: new Set(st.projects.map((p) => p.id)),
  tasks: new Set((Array.isArray(st.tasks) ? st.tasks : []).filter(Boolean).map((t) => t.id)),
  events: new Set((Array.isArray(st.events) ? st.events : []).filter(Boolean).map((e) => e.id)),
  types: new Map(st.eventTypes.map((t) => [t.id, t])),
  defaultType: sortedTypes(st)[0]?.id || '',
});

// Cada tipo guarda el principio del título y las dos palabras aunque no los use, para que no se pierdan
// si se cambia lo que crea y luego se vuelve atrás.
function normEventType(t, i) {
  return {
    ...t,
    id: str(t.id) || uid(),
    name: str(t.name).trim() || 'Evento',
    color: oneOf(t.color, COLORS, 'indigo'),
    order: Number.isFinite(t.order) ? t.order : i,
    task: oneOf(t.task, TASK_MODES, 'none'),
    // `prep`: el título de la tarea es este principio y el del evento («Estudiar: Historia»).
    prefix: str(t.prefix).trim(),
    // `self`: cómo se ve el evento cuando su tarea está hecha y cuando pasó el día sin hacerla.
    doneLabel: str(t.doneLabel).trim() || 'Hecho',
    lateLabel: str(t.lateLabel).trim() || 'Sin hacer',
  };
}

function normCategory(c, i) {
  return {
    ...c,
    id: str(c.id) || uid(),
    name: str(c.name).trim() || 'Categoría',
    color: oneOf(c.color, COLORS, 'indigo'),
    order: Number.isFinite(c.order) ? c.order : i,
    // Subcategoría: cuelga de una categoría principal y su prioridad la ordena y se propone a sus tareas.
    parentId: str(c.parentId),
    priority: oneOf(c.priority, PRIORITIES, 'normal'),
  };
}

function normInbox(n) {
  return { ...n, id: str(n.id) || uid(), text: str(n.text).trim(), createdAt: cleanIso(n.createdAt) || now() };
}

function normEntry(e) {
  return {
    ...e,
    id: str(e.id) || uid(),
    kind: oneOf(e.kind, ENTRY_KINDS, 'note'),
    text: str(e.text).trim(),
    at: cleanIso(e.at) || now(),
  };
}

function normProject(p, refs) {
  const status = oneOf(p.status, PROJECT_STATUSES, 'active');
  return {
    ...p,
    id: str(p.id) || uid(),
    title: str(p.title).trim() || 'Proyecto',
    description: str(p.description),
    goal: str(p.goal),
    status,
    priority: oneOf(p.priority, PRIORITIES, 'normal'),
    categoryId: refs.cats.has(p.categoryId) ? p.categoryId : '',
    start: cleanKey(p.start),
    end: cleanKey(p.end),
    tags: cleanTags(p.tags),
    entries: (Array.isArray(p.entries) ? p.entries : []).map(normEntry).filter((e) => e.text),
    createdAt: cleanIso(p.createdAt) || now(),
    completedAt: status === 'done' ? (cleanIso(p.completedAt) || now()) : '',
  };
}

function normTask(t, refs) {
  const status = oneOf(t.status, TASK_STATUSES, 'pending');
  return {
    ...t,
    id: str(t.id) || uid(),
    title: str(t.title).trim() || 'Tarea',
    notes: str(t.notes),
    status,
    priority: oneOf(t.priority, PRIORITIES, 'normal'),
    categoryId: refs.cats.has(t.categoryId) ? t.categoryId : '',
    projectId: refs.projects.has(t.projectId) ? t.projectId : '',
    due: cleanKey(t.due),
    tags: cleanTags(t.tags),
    // Orden manual dentro de su proyecto. Solo decide entre tareas de la misma prioridad.
    order: Number.isFinite(t.order) ? t.order : 0,
    createdAt: cleanIso(t.createdAt) || now(),
    completedAt: status === 'done' ? (cleanIso(t.completedAt) || now()) : '',
  };
}

// ---------- Orden manual ----------
// La prioridad manda siempre: alta, normal y baja. Dentro de cada prioridad, las tareas de un proyecto
// van por su `order` y las de un sprint, en el orden de `taskIds`. Lo que se crea o llega a un proyecto
// se coloca al final.
const byOrder = (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt);
const nextOrder = (st) => Math.max(-1, ...st.tasks.map((t) => t.order)) + 1;

// Coloca los elementos de `ids` en ese orden dentro de `list`, en los mismos huecos que ocupaban entre
// todos; el resto no se mueve. Así se reordena una columna o las tareas abiertas sin tocar lo demás.
function arrange(list, ids, idOf = (x) => x) {
  const byId = new Map(list.map((x) => [idOf(x), x]));
  const wanted = [...new Set(ids)].filter((id) => byId.has(id));
  const set = new Set(wanted);
  const queue = wanted.map((id) => byId.get(id));
  return list.map((x) => (set.has(idOf(x)) ? queue.shift() : x));
}

// Orden en que se veían las tareas antes de la versión 6: fecha límite, prioridad y antigüedad.
const byDueAsBefore = (a, b) => (a.due || '9999').localeCompare(b.due || '9999')
  || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
  || a.createdAt.localeCompare(b.createdAt);

// Un evento cuyo tipo crea tarea va unido a ella por `taskId`: la que es el propio evento (`self`) o la
// de prepararlo (`prep`). Ver «Eventos con tarea» más abajo.
function normEvent(e, refs) {
  const start = cleanTime(e.start);
  const end = start ? cleanTime(e.end) : '';
  const type = refs.types.has(e.type) ? e.type : refs.defaultType;
  const mode = refs.types.get(type)?.task || 'none';
  // `done` y `doneAt` eran la marca de la versión 1.1, cuando la entrega se marcaba en el propio evento.
  const { done: _done, doneAt: _doneAt, ...rest } = e;
  return {
    ...rest,
    id: str(e.id) || uid(),
    title: str(e.title).trim() || 'Evento',
    type,
    taskId: mode !== 'none' && refs.tasks.has(e.taskId) ? e.taskId : '',
    date: cleanKey(e.date),
    start,
    end: end && end > start ? end : '',
    place: str(e.place).trim(),
    notes: str(e.notes),
    categoryId: refs.cats.has(e.categoryId) ? e.categoryId : '',
    projectId: refs.projects.has(e.projectId) ? e.projectId : '',
    createdAt: cleanIso(e.createdAt) || now(),
  };
}

// Lo que quedó de cada tarea al cerrar el sprint. Guarda el título tal como era, para que el
// historial se siga entendiendo aunque la tarea cambie o se borre después.
function normResult(r) {
  const done = r.done === true;
  return { ...r, id: str(r.id), title: str(r.title).trim() || 'Tarea', done, completedAt: done ? cleanIso(r.completedAt) : '' };
}

// Un sprint es una semana, de lunes a domingo: `start` es siempre su lunes.
function normSprint(s) {
  const start = cleanKey(s.start);
  const closedAt = cleanIso(s.closedAt);
  return {
    ...s,
    id: str(s.id) || uid(),
    start: start ? weekStart(start) : '',
    goal: str(s.goal),
    taskIds: [...new Set((Array.isArray(s.taskIds) ? s.taskIds : []).map(str).filter(Boolean))],
    review: str(s.review),
    reflection: str(s.reflection),
    result: closedAt ? (Array.isArray(s.result) ? s.result : []).filter(Boolean).map(normResult) : [],
    createdAt: cleanIso(s.createdAt) || now(),
    closedAt,
  };
}

// Entrada del diario: texto libre con su día. Título, categoría, etiquetas y enlaces son opcionales.
function normJournal(j, refs) {
  return {
    ...j,
    id: str(j.id) || uid(),
    date: cleanKey(j.date),
    title: str(j.title).trim(),
    text: str(j.text),
    starred: j.starred === true,
    categoryId: refs.cats.has(j.categoryId) ? j.categoryId : '',
    projectId: refs.projects.has(j.projectId) ? j.projectId : '',
    eventId: refs.events.has(j.eventId) ? j.eventId : '',
    tags: cleanTags(j.tags),
    createdAt: cleanIso(j.createdAt) || now(),
    updatedAt: cleanIso(j.updatedAt),
  };
}

function normDashboard(list) {
  const seen = new Set();
  const out = [];
  for (const w of Array.isArray(list) ? list : []) {
    if (!w || !WIDGETS.includes(w.id) || seen.has(w.id)) continue;
    seen.add(w.id);
    out.push({ id: w.id, on: w.on !== false });
  }
  // Los bloques que lleguen con versiones nuevas se añaden al final, visibles.
  for (const id of WIDGETS) if (!seen.has(id)) out.push({ id, on: true });
  return out;
}

// ---------- Eventos con tarea ----------
// Lo decide el tipo del evento. Una tarea va unida, como mucho, a un evento.
//
// El propio evento (`self`), como una entrega: es un evento del calendario y a la vez una tarea. El
// evento marca la fecha límite y la tarea es la que se marca como hecha, aparece en Tareas, cuenta en su
// proyecto y puede ir a un sprint. Comparten título, notas, categoría, proyecto y fecha: la fecha del
// evento es la fecha límite de la tarea. Se cambie desde donde se cambie, el otro lado se pone igual.
// Borrar uno borra el otro.
const SHARED = ['title', 'notes', 'categoryId', 'projectId'];

function copyToTask(task, ev) {
  for (const k of SHARED) task[k] = ev[k];
  task.due = ev.date;
}

function copyToEvent(ev, task) {
  for (const k of SHARED) ev[k] = task[k];
  // La entrega no puede quedarse sin fecha: si se borra en la tarea, vuelve a la del evento.
  if (task.due) ev.date = task.due;
  else task.due = ev.date;
}

const selfEventOf = (st, taskId) => st.events.find((e) => e.taskId === taskId && modeOf(st, e) === 'self') || null;

// La tarea que es el propio evento. `legacy` es el evento tal como estaba guardado.
function newSelfTask(st, ev, legacy = {}) {
  const delivered = legacy.done === true;
  const task = normTask({
    id: uid(),
    status: delivered ? 'done' : 'pending',
    order: nextOrder(st),
    createdAt: cleanIso(ev.createdAt) || now(),
    completedAt: delivered ? legacy.doneAt : '',
  }, refsOf(st));
  copyToTask(task, ev);
  st.tasks.push(task);
  return task;
}

// Versión 5 – Cada entrega que ya existía queda unida a una sola tarea. Si había una tarea con el mismo
// título y esa fecha límite (la que se creaba a mano antes), se une a ella en lugar de crear otra, y lo
// que solo tuviera la tarea pasa también al evento.
function linkLegacyDeliveries(st, legacyById) {
  const used = new Set();
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  for (const ev of st.events) {
    if (modeOf(st, ev) !== 'self') continue;
    if (used.has(ev.taskId)) ev.taskId = '';
    let task = ev.taskId ? st.tasks.find((t) => t.id === ev.taskId) : null;
    if (!task) {
      task = st.tasks.find((t) => !used.has(t.id) && t.due === ev.date && same(t.title, ev.title)
        && !st.events.some((o) => o.taskId === t.id)) || null;
      if (task) for (const k of ['notes', 'categoryId', 'projectId']) if (!ev[k]) ev[k] = task[k];
    }
    if (!task) task = newSelfTask(st, ev, legacyById.get(ev.id));
    ev.taskId = task.id;
    copyToTask(task, ev);
    used.add(task.id);
  }
}

// Una tarea para prepararlo (`prep`), como estudiar un examen: nace con el día del evento como fecha
// límite. Aquí evento y tarea son dos cosas: hacer la tarea no cambia el evento y lo que se cambie en la
// tarea no pasa al evento. Del evento a la tarea pasan el título, la fecha, la categoría y el proyecto,
// pero solo mientras la tarea los tenga como el evento: si se cambian en ella, se respetan. La fecha
// límite nunca pasa del día del evento. Borrar el evento borra su tarea; borrar la tarea deja el evento.
export const prepTitle = (prefix, title) => (prefix ? `${prefix} ${title}` : title);

const prepEventOf = (st, taskId) => st.events.find((e) => e.taskId === taskId && modeOf(st, e) === 'prep') || null;

function newPrepTask(st, ev) {
  const cat = st.categories.find((c) => c.id === ev.categoryId);
  const task = normTask({
    id: uid(),
    title: prepTitle(typeIn(st, ev.type).prefix, ev.title),
    due: ev.date,
    categoryId: ev.categoryId,
    projectId: ev.projectId,
    // Como cualquier tarea nueva de una subcategoría, toma su prioridad.
    priority: cat?.parentId ? cat.priority : 'normal',
    order: nextOrder(st),
    createdAt: now(),
  }, refsOf(st));
  st.tasks.push(task);
  return task;
}

// Lleva a la tarea lo que ha cambiado en el evento. `before` es el evento tal como estaba y `prefixBefore`,
// el principio del título que le tocaba entonces: el tipo ha podido cambiar o cambiar de principio.
function followEvent(st, task, before, ev, prefixBefore) {
  const prefix = typeIn(st, ev.type).prefix;
  if (task.title === prepTitle(prefixBefore, before.title)) task.title = prepTitle(prefix, ev.title);
  if (task.categoryId === before.categoryId) task.categoryId = ev.categoryId;
  if (task.projectId === before.projectId && task.projectId !== ev.projectId) {
    task.projectId = ev.projectId;
    task.order = nextOrder(st);
  }
  if (task.due === before.date || task.due > ev.date) task.due = ev.date;
}

// Crea y une la tarea que le toca a un evento según su tipo. Sin tarea en su tipo, no hace nada.
function attachTask(st, ev) {
  const mode = modeOf(st, ev);
  if (mode === 'none') return null;
  const task = mode === 'self' ? newSelfTask(st, ev) : newPrepTask(st, ev);
  ev.taskId = task.id;
  log(st, 'created', 'task', task);
  return task;
}

// Al cargar o importar. Si dos eventos reclaman la misma tarea, se la queda el que es la tarea por sí
// mismo y, entre iguales, el primero. El evento que es una tarea y la suya se ponen iguales.
function checkLinks(st) {
  const isSelf = (e) => modeOf(st, e) === 'self';
  const linked = st.events.filter((e) => e.taskId);
  const taken = new Set();
  for (const ev of [...linked.filter(isSelf), ...linked.filter((e) => !isSelf(e))]) {
    if (taken.has(ev.taskId)) { ev.taskId = ''; continue; }
    taken.add(ev.taskId);
    const task = st.tasks.find((t) => t.id === ev.taskId);
    if (!task) ev.taskId = '';
    else if (isSelf(ev)) copyToTask(task, ev);
  }
}

// El tipo de unos eventos pasa de `from` a `to` (se ha editado o se ha cambiado por otro). Si crea otra
// clase de tarea, sueltan la que tenían, que se queda como una tarea más, y no se les crea otra: se crea
// desde la ficha de cada uno si se quiere. Si crea la misma, la conservan y la de prepararlos cambia de
// principio de título si lo conservaba.
function retypeEvents(st, events, from, to) {
  for (const ev of events) {
    if (from.task !== to.task) { ev.taskId = ''; continue; }
    const task = to.task === 'prep' && ev.taskId ? st.tasks.find((t) => t.id === ev.taskId) : null;
    if (task && task.title === prepTitle(from.prefix, ev.title)) task.title = prepTitle(to.prefix, ev.title);
  }
}

// Quita una tarea de la lista y de los sprints abiertos.
function dropTask(st, task) {
  st.tasks = st.tasks.filter((t) => t.id !== task.id);
  // Los sprints cerrados conservan su resumen; de los abiertos sale sin más.
  for (const s of st.sprints) if (!s.closedAt) s.taskIds = s.taskIds.filter((x) => x !== task.id);
  log(st, 'deleted', 'task', task);
}

function dropEvent(st, event) {
  st.events = st.events.filter((e) => e.id !== event.id);
  for (const j of st.journal) if (j.eventId === event.id) j.eventId = '';
  log(st, 'deleted', 'event', event);
}

// Adapta datos guardados o importados a la estructura actual, conservando lo que no conoce.
function migrate(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Formato no válido');
  const from = Number(data.version) || 1;
  const out = { ...defaultState(), ...data };
  out.version = DATA_VERSION;

  out.categories = Array.isArray(data.categories) ? data.categories.filter(Boolean).map(normCategory) : out.categories;
  // Versión 4 – Subcategorías. Solo valen las que cuelgan de una categoría principal que existe.
  const tops = new Set(out.categories.filter((c) => !c.parentId).map((c) => c.id));
  for (const c of out.categories) if (c.parentId && (!tops.has(c.parentId) || c.parentId === c.id)) c.parentId = '';
  // Versión 7 – Tipos de evento a gusto de cada persona. Sin ninguno guardado, los de siempre.
  const typeIds = new Set();
  out.eventTypes = (Array.isArray(data.eventTypes) ? data.eventTypes : [])
    .filter((t) => t && typeof t === 'object').map(normEventType)
    .filter((t) => !typeIds.has(t.id) && typeIds.add(t.id));
  if (!out.eventTypes.length) out.eventTypes = defaultState().eventTypes;
  out.projects = [];
  let refs = refsOf(out);
  out.projects = (Array.isArray(data.projects) ? data.projects : []).filter(Boolean).map((p) => normProject(p, refs));
  refs = refsOf(out);

  out.inbox = (Array.isArray(data.inbox) ? data.inbox : []).filter(Boolean).map(normInbox).filter((n) => n.text);
  out.tasks = (Array.isArray(data.tasks) ? data.tasks : []).filter(Boolean).map((t) => normTask(t, refs));
  refs = refsOf(out);
  const rawEvents = (Array.isArray(data.events) ? data.events : []).filter(Boolean);
  out.events = rawEvents.map((e) => normEvent(e, refs)).filter((e) => e.date);
  if (from < 5) linkLegacyDeliveries(out, new Map(rawEvents.map((e) => [str(e.id), e])));
  // Fuera de eso, ningún evento recibe tarea solo al cargar: se crea desde su ficha si se quiere.
  checkLinks(out);

  refs = refsOf(out);
  out.journal = (Array.isArray(data.journal) ? data.journal : []).filter(Boolean).map((j) => normJournal(j, refs)).filter((j) => j.date && (j.text.trim() || j.title));
  out.sprints = (Array.isArray(data.sprints) ? data.sprints : []).filter(Boolean).map(normSprint).filter((s) => s.start);
  // Versión 6 – Orden manual. Las tareas empiezan en el orden en que se veían y los sprints abiertos
  // colocan las suyas igual, para que nada cambie de sitio dentro de su prioridad al actualizar.
  if (from < 6) {
    const seq = out.tasks.slice().sort(byDueAsBefore);
    seq.forEach((t, i) => { t.order = i; });
    const rank = new Map(seq.map((t, i) => [t.id, i]));
    for (const s of out.sprints) {
      if (!s.closedAt) s.taskIds.sort((a, b) => (rank.get(a) ?? seq.length) - (rank.get(b) ?? seq.length));
    }
  }

  const notes = data.dayNotes && typeof data.dayNotes === 'object' ? data.dayNotes : {};
  out.dayNotes = Object.fromEntries(Object.entries(notes).filter(([k, v]) => isKey(k) && str(v).trim()).map(([k, v]) => [k, str(v)]));

  out.activity = (Array.isArray(data.activity) ? data.activity : []).filter((a) => a && cleanIso(a.at));
  out.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  out.settings.name = str(out.settings.name);
  out.settings.theme = oneOf(out.settings.theme, ['auto', 'light', 'dark'], 'auto');
  out.settings.calendarMode = oneOf(out.settings.calendarMode, ['month', 'week', 'day'], 'month');
  // Versión 2 – Llegan los sprints. Su bloque de Inicio se coloca tras el calendario en vez de al final.
  if (from < 2 && Array.isArray(out.settings.dashboard) && !out.settings.dashboard.some((w) => w?.id === 'sprint')) {
    const list = out.settings.dashboard.slice();
    const at = Math.max(list.findIndex((w) => w?.id === 'calendario'), list.findIndex((w) => w?.id === 'hoy'));
    list.splice(at + 1, 0, { id: 'sprint', on: true });
    out.settings.dashboard = list;
  }
  // Versión 3 – Llega el diario. Su bloque de Inicio se coloca antes de la bandeja.
  if (from < 3 && Array.isArray(out.settings.dashboard) && !out.settings.dashboard.some((w) => w?.id === 'diario')) {
    const list = out.settings.dashboard.slice();
    const at = list.findIndex((w) => w?.id === 'bandeja');
    list.splice(at < 0 ? list.length : at, 0, { id: 'diario', on: true });
    out.settings.dashboard = list;
  }
  out.settings.useSprints = out.settings.useSprints !== false;
  out.settings.dashboard = normDashboard(out.settings.dashboard);
  delete out.exportedAt;
  return out;
}

// ---------- Carga y guardado ----------
// Red de seguridad: lo guardado no se pisa sin dejar copia.
// - Si los datos vienen de otra versión de la app, antes de adaptarlos se guarda una copia tal cual
//   (`:copia`), por si la actualización trajera algún fallo. Importar un archivo también deja copia
//   de lo que había.
// - Si no se pueden leer, se apartan en `:rescate` y la app arranca en blanco; ahí se quedan hasta
//   que se descarguen o se descarten desde Ajustes. Si ni siquiera se pueden apartar, no se guarda
//   nada para no pisarlos.
const BACKUP_KEY = `${STORAGE_KEY}:copia`;
const RESCUE_KEY = `${STORAGE_KEY}:rescate`;
let readOnly = false;
export let rescuedOnLoad = false;

const stamp = (raw, version) => ({ savedAt: now(), version, raw });

function readRescues() {
  try {
    const list = JSON.parse(localStorage.getItem(RESCUE_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (e) {
    console.warn('No se pudo leer el almacenamiento', e);
    return defaultState();
  }
  if (!raw) return defaultState();

  let version = null;
  try {
    const data = JSON.parse(raw);
    version = Number(data?.version) || 1;
    if (version !== DATA_VERSION) {
      try {
        localStorage.setItem(BACKUP_KEY, JSON.stringify(stamp(raw, version)));
      } catch (e) {
        console.warn('No se pudo guardar la copia previa a la actualización', e);
      }
    }
    return migrate(data);
  } catch (e) {
    console.warn('No se pudieron leer los datos guardados; se apartan sin tocarlos', e);
    try {
      const rescues = readRescues();
      // Si ya estaban apartados (se ha recargado sin tocar nada), no se duplican.
      if (!rescues.some((r) => r.raw === raw)) {
        localStorage.setItem(RESCUE_KEY, JSON.stringify([...rescues, stamp(raw, version)]));
      }
      rescuedOnLoad = true;
    } catch {
      readOnly = true;
    }
    return defaultState();
  }
}

// Pide al navegador que no borre estos datos cuando ande justo de espacio (Safari, sobre todo).
try { navigator.storage?.persist?.()?.catch?.(() => {}); } catch { /* sin soporte */ }

// Copias que guarda la red de seguridad, para descargarlas o descartarlas desde Ajustes.
export function safetyCopies() {
  let backup = null;
  try { backup = JSON.parse(localStorage.getItem(BACKUP_KEY) || 'null'); } catch { /* ilegible */ }
  return { backup, rescues: readRescues(), readOnly };
}

export function discardSafetyCopy(kind) {
  try { localStorage.removeItem(kind === 'rescue' ? RESCUE_KEY : BACKUP_KEY); } catch { /* sin acceso */ }
}

let state = load();
const listeners = new Set();
let saveError = false;

function save() {
  if (readOnly) { saveError = true; return; }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    saveError = false;
  } catch (e) {
    saveError = true;
    console.error('No se pudo guardar', e);
  }
}

function emit() {
  for (const fn of listeners) fn(state);
}

export const getState = () => state;
export const hasSaveError = () => saveError;

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Aplica una mutación, guarda y notifica (salvo silent).
export function update(mutator, { silent = false } = {}) {
  mutator(state);
  save();
  if (!silent) emit();
}

// ---------- Historial ----------
// Cada cosa relevante que pasa deja un apunte con su momento. Guarda el título tal como era,
// para que el historial se siga entendiendo aunque el elemento se borre después.
function log(st, action, kind, item, extra = {}) {
  st.activity.push({
    id: uid(),
    at: now(),
    action,
    kind,
    refId: item.id,
    title: str(item.title ?? item.text).slice(0, 140),
    projectId: kind === 'project' ? item.id : (item.projectId || ''),
    ...extra,
  });
}

// ---------- Bandeja de entrada ----------
export function addInbox(text) {
  const t = str(text).trim();
  if (!t) return null;
  const item = normInbox({ text: t });
  update((st) => { st.inbox.push(item); });
  return item.id;
}

export function removeInbox(id) {
  update((st) => { st.inbox = st.inbox.filter((n) => n.id !== id); });
}

// ---------- Tareas ----------
export function addTask(data) {
  let id = null;
  update((st) => {
    const task = normTask({ ...data, id: uid(), order: nextOrder(st), createdAt: now() }, refsOf(st));
    id = task.id;
    st.tasks.push(task);
    log(st, 'created', 'task', task);
    if (task.status === 'done') log(st, 'completed', 'task', task);
  });
  return id;
}

function patchTask(st, id, patch) {
  const task = st.tasks.find((t) => t.id === id);
  if (!task) return;
  const wasDone = task.status === 'done';
  const wasBlocked = task.status === 'blocked';
  const next = normTask({ ...task, ...patch, order: task.order, completedAt: task.completedAt }, refsOf(st));
  if (!wasDone && next.status === 'done') next.completedAt = now();
  // Al pasar a otro proyecto se coloca al final de sus tareas.
  if (next.projectId !== task.projectId) next.order = nextOrder(st);
  Object.assign(task, next);
  // La tarea que es el propio evento le pasa sus cambios. La de prepararlo no, pero no vence después de él.
  const self = selfEventOf(st, id);
  if (self) copyToEvent(self, task);
  const prep = prepEventOf(st, id);
  if (prep && task.due > prep.date) task.due = prep.date;
  if (!wasDone && task.status === 'done') log(st, 'completed', 'task', task);
  if (wasDone && task.status !== 'done') log(st, 'reopened', 'task', task);
  if (!wasBlocked && task.status === 'blocked') log(st, 'blocked', 'task', task);
  if (wasBlocked && !['blocked', 'done'].includes(task.status)) log(st, 'unblocked', 'task', task);
}

export function updateTask(id, patch) {
  update((st) => patchTask(st, id, patch));
}

// Recoloca las tareas abiertas de un proyecto en el orden de `ids`, tal como quedan tras arrastrar una.
// Las hechas conservan su sitio, por si se vuelven a abrir.
export function reorderProjectTasks(projectId, ids) {
  update((st) => {
    const seq = st.tasks.filter((t) => t.projectId === projectId).sort(byOrder);
    arrange(seq, ids, (t) => t.id).forEach((t, i) => { t.order = i; });
  });
}

export function toggleTask(id) {
  const task = state.tasks.find((t) => t.id === id);
  if (task) updateTask(id, { status: task.status === 'done' ? 'pending' : 'done' });
}

// Si la tarea es el propio evento, se va también el evento. Si es la de prepararlo, el evento se queda.
export function removeTask(id) {
  update((st) => {
    const task = st.tasks.find((t) => t.id === id);
    if (!task) return;
    const self = selfEventOf(st, id);
    dropTask(st, task);
    if (self) dropEvent(st, self);
    for (const e of st.events) if (e.taskId === id) e.taskId = '';
  });
}

// ---------- Proyectos ----------
export function addProject(data) {
  let id = null;
  update((st) => {
    const project = normProject({ ...data, id: uid(), entries: [], createdAt: now() }, refsOf(st));
    id = project.id;
    st.projects.push(project);
    log(st, 'created', 'project', project);
  });
  return id;
}

export function updateProject(id, patch) {
  update((st) => {
    const project = st.projects.find((p) => p.id === id);
    if (!project) return;
    const before = project.status;
    const next = normProject({ ...project, ...patch, completedAt: project.completedAt }, refsOf(st));
    if (before !== 'done' && next.status === 'done') next.completedAt = now();
    Object.assign(project, next);
    if (before !== project.status) log(st, 'status', 'project', project, { to: project.status });
  });
}

// Al borrar un proyecto, sus tareas y eventos se conservan sin proyecto.
export function removeProject(id) {
  update((st) => {
    const project = st.projects.find((p) => p.id === id);
    if (!project) return;
    st.projects = st.projects.filter((p) => p.id !== id);
    for (const t of st.tasks) if (t.projectId === id) t.projectId = '';
    for (const e of st.events) if (e.projectId === id) e.projectId = '';
    for (const j of st.journal) if (j.projectId === id) j.projectId = '';
    log(st, 'deleted', 'project', project);
  });
}

export function addProjectEntry(projectId, { kind, text }) {
  const entry = normEntry({ kind, text });
  if (!entry.text) return;
  update((st) => {
    const project = st.projects.find((p) => p.id === projectId);
    if (!project) return;
    project.entries.push(entry);
    log(st, 'created', 'entry', { id: entry.id, title: entry.text, projectId }, { entryKind: entry.kind });
  });
}

export function removeProjectEntry(projectId, entryId) {
  update((st) => {
    const project = st.projects.find((p) => p.id === projectId);
    if (project) project.entries = project.entries.filter((e) => e.id !== entryId);
  });
}

// ---------- Eventos ----------
export function addEvent(data) {
  let id = null;
  update((st) => {
    const event = normEvent({ ...data, taskId: '', id: uid(), createdAt: now() }, refsOf(st));
    if (!event.date) return;
    id = event.id;
    st.events.push(event);
    log(st, 'created', 'event', event);
    attachTask(st, event);
  });
  return id;
}

// Al pasar a un tipo que crea otra clase de tarea, la que tuviera se queda como una tarea más y se le crea
// la nueva. Entre tipos que crean la misma, conserva la suya. Un evento sin tarea no la recupera al
// editarlo: se crea desde su ficha.
export function updateEvent(id, patch) {
  update((st) => {
    const event = st.events.find((e) => e.id === id);
    if (!event) return;
    const before = { ...event };
    const typeBefore = typeIn(st, before.type);
    const next = normEvent({ ...event, ...patch, taskId: event.taskId }, refsOf(st));
    if (!next.date) return;
    const remode = typeIn(st, next.type).task !== typeBefore.task;
    if (remode) next.taskId = '';
    Object.assign(event, next);
    if (remode) { attachTask(st, event); return; }
    const task = event.taskId ? st.tasks.find((t) => t.id === event.taskId) : null;
    if (!task) return;
    if (modeOf(st, event) === 'prep') followEvent(st, task, before, event, typeBefore.prefix);
    if (modeOf(st, event) === 'self') {
      const project = task.projectId;
      copyToTask(task, event);
      if (task.projectId !== project) task.order = nextOrder(st);
    }
  });
}

// La tarea de un evento que no la tiene: se borró la de prepararlo, el evento es de antes de que su tipo
// la creara o su tipo ha cambiado lo que crea.
export function addEventTask(eventId) {
  let id = null;
  update((st) => {
    const event = st.events.find((e) => e.id === eventId);
    if (!event) return;
    const task = event.taskId ? st.tasks.find((t) => t.id === event.taskId) : null;
    id = (task || attachTask(st, event))?.id || null;
  });
  return id;
}

// El evento que es una tarea y su tarea son lo mismo: al borrar uno se borra el otro. Al borrar un evento
// se borra también su tarea para prepararlo, que ya no tendría sentido.
export function removeEvent(id) {
  update((st) => {
    const event = st.events.find((e) => e.id === id);
    if (!event) return;
    const task = event.taskId ? st.tasks.find((t) => t.id === event.taskId) : null;
    dropEvent(st, event);
    if (task) dropTask(st, task);
  });
}

// ---------- Sprints ----------
// Planificación semanal opcional. Un sprint solo guarda los identificadores de sus tareas: la tarea
// sigue siendo una sola, esté en un proyecto, en el calendario o en la semana.
const sprintTitle = (s) => `Semana ${fmtWeekRange(s.start)}`;
const findSprint = (st, id) => st.sprints.find((s) => s.id === id);

// Semana a la que pasan las tareas abiertas al cerrar: la siguiente al sprint o, si ya pasó, la actual.
export function carryWeek(start) {
  const next = addDays(start, 7);
  const current = weekStart(todayKey());
  return next > current ? next : current;
}

// Hay un sprint por semana: si ya existe el de esa semana, se devuelve ese.
export function addSprint({ start, goal = '' }) {
  if (!isKey(start)) return null;
  const week = weekStart(start);
  const existing = state.sprints.find((s) => s.start === week);
  if (existing) return existing.id;
  let id = null;
  update((st) => {
    const sprint = normSprint({ id: uid(), start: week, goal: str(goal).trim(), createdAt: now() });
    id = sprint.id;
    st.sprints.push(sprint);
    log(st, 'created', 'sprint', { id, title: sprintTitle(sprint) });
  });
  return id;
}

// Objetivo, revisión y reflexión.
export function updateSprint(id, patch, opts) {
  update((st) => {
    const sprint = findSprint(st, id);
    if (!sprint) return;
    for (const key of ['goal', 'review', 'reflection']) if (key in patch) sprint[key] = str(patch[key]);
  }, opts);
}

export function addSprintTask(id, taskId) {
  update((st) => {
    const sprint = findSprint(st, id);
    if (!sprint || sprint.closedAt || sprint.taskIds.includes(taskId)) return;
    if (st.tasks.some((t) => t.id === taskId)) sprint.taskIds.push(taskId);
  });
}

// Arrastre en el tablero: la tarea pasa a la columna `status` (pendiente, en curso o hecha) y esa
// columna queda en el orden de `ids`. Todo en un solo cambio.
export function moveSprintTask(id, taskId, status, ids) {
  update((st) => {
    const sprint = findSprint(st, id);
    if (!sprint || sprint.closedAt || !sprint.taskIds.includes(taskId)) return;
    if (TASK_STATUSES.includes(status)) patchTask(st, taskId, { status });
    sprint.taskIds = arrange(sprint.taskIds, ids);
  });
}

export function removeSprintTask(id, taskId) {
  update((st) => {
    const sprint = findSprint(st, id);
    if (sprint && !sprint.closedAt) sprint.taskIds = sprint.taskIds.filter((x) => x !== taskId);
  });
}

// Deja la tarea en un único sprint de los que están por delante, esta semana o las siguientes, o en ninguno.
export function setTaskSprint(taskId, sprintId) {
  const current = weekStart(todayKey());
  update((st) => {
    for (const s of st.sprints) {
      if (s.closedAt || s.start < current) continue;
      const has = s.taskIds.includes(taskId);
      if (s.id === sprintId) {
        if (!has) s.taskIds.push(taskId);
      } else if (has) {
        s.taskIds = s.taskIds.filter((x) => x !== taskId);
      }
    }
  });
}

// Cierra la semana: guarda cómo quedó cada tarea, la revisión y la reflexión. Con `carry`, las tareas
// abiertas pasan al sprint de la semana que toca, que se crea si hace falta. Devuelve esa semana.
export function closeSprint(id, { review = '', reflection = '', carry = false } = {}) {
  let carried = '';
  update((st) => {
    const sprint = findSprint(st, id);
    if (!sprint || sprint.closedAt) return;
    const tasks = sprint.taskIds.map((tid) => st.tasks.find((t) => t.id === tid)).filter(Boolean);
    sprint.taskIds = tasks.map((t) => t.id);
    sprint.result = tasks.map((t) => normResult({ id: t.id, title: t.title, done: t.status === 'done', completedAt: t.completedAt }));
    sprint.review = str(review).trim();
    sprint.reflection = str(reflection).trim();
    sprint.closedAt = now();
    log(st, 'closed', 'sprint', { id: sprint.id, title: sprintTitle(sprint) });

    const open = tasks.filter((t) => t.status !== 'done');
    if (!carry || !open.length) return;
    const week = carryWeek(sprint.start);
    let next = st.sprints.find((s) => s.start === week);
    if (!next) {
      next = normSprint({ id: uid(), start: week, createdAt: now() });
      st.sprints.push(next);
      log(st, 'created', 'sprint', { id: next.id, title: sprintTitle(next) });
    }
    if (next.closedAt) return;
    for (const t of open) if (!next.taskIds.includes(t.id)) next.taskIds.push(t.id);
    carried = week;
  });
  return carried;
}

export function reopenSprint(id) {
  update((st) => {
    const sprint = findSprint(st, id);
    if (!sprint || !sprint.closedAt) return;
    sprint.closedAt = '';
    sprint.result = [];
    sprint.taskIds = sprint.taskIds.filter((tid) => st.tasks.some((t) => t.id === tid));
    log(st, 'reopened', 'sprint', { id: sprint.id, title: sprintTitle(sprint) });
  });
}

// Las tareas del sprint se conservan en su sitio.
export function removeSprint(id) {
  update((st) => {
    const sprint = findSprint(st, id);
    if (!sprint) return;
    st.sprints = st.sprints.filter((s) => s.id !== id);
    log(st, 'deleted', 'sprint', { id: sprint.id, title: sprintTitle(sprint) });
  });
}

// ---------- Diario ----------
// En el historial la entrada figura por su título o por su día, nunca por lo escrito.
const journalTitle = (j) => j.title || `Entrada del ${fmtLong(j.date)}`;

export function addJournal(data) {
  let id = null;
  update((st) => {
    const entry = normJournal({ ...data, id: uid(), createdAt: now(), updatedAt: '' }, refsOf(st));
    if (!entry.date || !(entry.text.trim() || entry.title)) return;
    id = entry.id;
    st.journal.push(entry);
    log(st, 'created', 'journal', { id, title: journalTitle(entry), projectId: entry.projectId });
  });
  return id;
}

export function updateJournal(id, patch) {
  update((st) => {
    const entry = st.journal.find((j) => j.id === id);
    if (!entry) return;
    const next = normJournal({ ...entry, ...patch, updatedAt: now() }, refsOf(st));
    if (next.date && (next.text.trim() || next.title)) Object.assign(entry, next);
  });
}

export function toggleJournalStar(id) {
  update((st) => {
    const entry = st.journal.find((j) => j.id === id);
    if (entry) entry.starred = !entry.starred;
  });
}

export function removeJournal(id) {
  update((st) => {
    const entry = st.journal.find((j) => j.id === id);
    if (!entry) return;
    st.journal = st.journal.filter((j) => j.id !== id);
    log(st, 'deleted', 'journal', { id, title: journalTitle(entry), projectId: entry.projectId });
  });
}

// ---------- Anotaciones de día ----------
export function setDayNote(key, text, opts) {
  if (!isKey(key)) return;
  update((st) => {
    if (str(text).trim()) st.dayNotes[key] = str(text);
    else delete st.dayNotes[key];
  }, opts);
}

// ---------- Categorías ----------
// Un solo nivel de subcategorías: una subcategoría cuelga de una categoría principal, nunca de otra
// subcategoría, y una categoría que ya tiene subcategorías no puede pasar a ser una de ellas.
function validParent(st, catId, parentId) {
  if (!parentId || parentId === catId) return '';
  const parent = st.categories.find((c) => c.id === parentId);
  if (!parent || parent.parentId) return '';
  if (catId && st.categories.some((c) => c.parentId === catId)) return '';
  return parentId;
}

export function addCategory({ name, color, priority, parentId = '' }) {
  let id = null;
  update((st) => {
    const order = Math.max(-1, ...st.categories.map((c) => c.order)) + 1;
    const cat = normCategory({ id: uid(), name, color, priority, order, parentId: validParent(st, '', parentId) }, order);
    id = cat.id;
    st.categories.push(cat);
  });
  return id;
}

export function updateCategory(id, patch) {
  update((st) => {
    const cat = st.categories.find((c) => c.id === id);
    if (!cat) return;
    const parentId = 'parentId' in patch ? validParent(st, id, patch.parentId) : cat.parentId;
    Object.assign(cat, normCategory({ ...cat, ...patch, parentId }, cat.order));
  });
}

// Solo se recolocan las categorías principales; las subcategorías se ordenan por prioridad y nombre.
export function moveCategory(id, dir) {
  update((st) => {
    const list = st.categories.filter((c) => !c.parentId).sort((a, b) => a.order - b.order);
    const i = list.findIndex((c) => c.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    list.forEach((c, idx) => { c.order = idx; });
  });
}

// Al borrar una subcategoría, lo suyo pasa a la categoría principal. Al borrar una principal se van
// también sus subcategorías y lo clasificado en ellas se conserva, sin categoría.
export function removeCategory(id) {
  update((st) => {
    const cat = st.categories.find((c) => c.id === id);
    if (!cat) return;
    const gone = new Set([id, ...st.categories.filter((c) => c.parentId === id).map((c) => c.id)]);
    const to = cat.parentId || '';
    st.categories = st.categories.filter((c) => !gone.has(c.id));
    for (const list of [st.tasks, st.projects, st.events, st.journal]) {
      for (const item of list) if (gone.has(item.categoryId)) item.categoryId = to;
    }
  });
}

// ---------- Tipos de evento ----------
export function addEventType(data) {
  let id = null;
  update((st) => {
    const order = Math.max(-1, ...st.eventTypes.map((t) => t.order)) + 1;
    const type = normEventType({ ...data, id: uid(), order }, order);
    id = type.id;
    st.eventTypes.push(type);
  });
  return id;
}

// Los nuevos cambios valen para los eventos nuevos; con los que ya existen pasa lo de `retypeEvents`.
export function updateEventType(id, patch) {
  update((st) => {
    const type = st.eventTypes.find((t) => t.id === id);
    if (!type) return;
    const before = { ...type };
    Object.assign(type, normEventType({ ...type, ...patch, id, order: type.order }, type.order));
    retypeEvents(st, st.events.filter((e) => e.type === id), before, type);
  });
}

export function moveEventType(id, dir) {
  update((st) => {
    const list = sortedTypes(st);
    const i = list.findIndex((t) => t.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    list.forEach((t, idx) => { t.order = idx; });
  });
}

// Siempre queda al menos uno. Los eventos del tipo que se va pasan al tipo `toId`.
export function removeEventType(id, toId) {
  update((st) => {
    const type = st.eventTypes.find((t) => t.id === id);
    const to = st.eventTypes.find((t) => t.id === toId && t.id !== id);
    if (!type || !to) return;
    const events = st.events.filter((e) => e.type === id);
    st.eventTypes = st.eventTypes.filter((t) => t.id !== id);
    for (const e of events) e.type = to.id;
    retypeEvents(st, events, type, to);
  });
}

// ---------- Ajustes ----------
export function setSetting(field, value, opts) {
  update((st) => { st.settings[field] = value; }, opts);
}

export function toggleWidget(id) {
  update((st) => {
    const w = st.settings.dashboard.find((x) => x.id === id);
    if (w) w.on = !w.on;
  });
}

// `skip` son bloques que no se están mostrando en la lista: el movimiento los salta.
export function moveWidget(id, dir, skip = []) {
  update((st) => {
    const list = st.settings.dashboard;
    const i = list.findIndex((w) => w.id === id);
    let j = i + dir;
    while (list[j] && skip.includes(list[j].id)) j += dir;
    if (i < 0 || !list[j]) return;
    const [w] = list.splice(i, 1);
    list.splice(j, 0, w);
  });
}

// ---------- Importar / exportar ----------
export function exportJSON() {
  return JSON.stringify({ ...state, exportedAt: now() }, null, 2);
}

export function importJSON(text) {
  const data = migrate(JSON.parse(text));
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) localStorage.setItem(BACKUP_KEY, JSON.stringify(stamp(raw, state.version)));
  } catch (e) {
    console.warn('No se pudo guardar la copia previa a la importación', e);
  }
  state = data;
  save();
  emit();
}

export function resetAll() {
  state = defaultState();
  save();
  emit();
}

export function storageInfo() {
  let bytes = 0;
  try { bytes = (localStorage.getItem(STORAGE_KEY) || '').length; } catch { /* sin acceso */ }
  return { bytes };
}
