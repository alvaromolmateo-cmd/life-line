// Formularios en modal para crear y editar tareas, eventos, proyectos y categorías,
// el menú «Añadir» y el paso de organizar lo apuntado en la bandeja de entrada.

import { esc, icon, openModal, closeModal, modalHeader, confirmDialog, openMenu, toast, plural } from './ui.js';
import {
  getState, addTask, updateTask, removeTask, addEvent, updateEvent, removeEvent, addEventTask, prepTitle,
  addProject, updateProject, removeProject, addProjectEntry, addInbox, removeInbox,
  addCategory, updateCategory, setTaskSprint, addJournal, updateJournal, removeJournal,
  addEventType, updateEventType, removeEventType,
  TASK_STATUSES, TASK_STATUS_LABEL, PRIORITIES, PRIORITY_LABEL, PROJECT_STATUSES, PROJECT_STATUS_LABEL,
  ENTRY_KINDS, ENTRY_KIND_LABEL, COLORS, COLOR_LABEL,
} from './store.js';
import {
  categories, categoryPath, topCategories, taskOf, eventOf, projectOf, categoryOf, journalOf, upcomingSprints, taskSprint, thisWeek, sprintsOn, byTime,
  eventTypes, eventTypeOf, typeOf, eventTask, taskEvent, isOpen, isOverdue, isBlocked,
} from './query.js';
import { todayKey, addDays, fmtWeekRange, fmtShort, fmtLong, cap } from './dates.js';

// ---------- Campos ----------
export const field = (label, control, cls = '') => `<label class="field ${cls}"><span class="field-label">${label}</span>${control}</label>`;

const options = (pairs, value) => pairs.map(([v, text]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(text)}</option>`).join('');

const selectField = (label, name, pairs, value) => field(label, `<select name="${name}">${options(pairs, value)}</select>`);

const categoryField = (value) => selectField('Categoría', 'categoryId', [['', 'Sin categoría'], ...categories().map((c) => [c.id, categoryPath(c.id)])], value);

// Proyectos en marcha, más el que ya tuviera el elemento aunque esté terminado.
const projectField = (value) => {
  const list = getState().projects.filter((p) => p.status !== 'done' || p.id === value);
  return selectField('Proyecto', 'projectId', [['', 'Sin proyecto'], ...list.map((p) => [p.id, p.title])], value);
};

// Solo aparece si hay algún sprint abierto, de esta semana o de las siguientes.
const sprintField = (value) => {
  const list = sprintsOn() ? upcomingSprints() : [];
  if (!list.length) return '';
  const name = (s) => (s.start === thisWeek() ? `Esta semana – ${fmtWeekRange(s.start)}` : `Semana ${fmtWeekRange(s.start)}`);
  return selectField('Sprint', 'sprintId', [['', 'Fuera del sprint'], ...list.map((s) => [s.id, name(s)])], value);
};

const readForm = (form) => Object.fromEntries(new FormData(form).entries());

// Muestras de color para elegir uno: categorías y tipos de evento.
const colorField = (value) => `
  <div class="field">
    <span class="field-label">Color</span>
    <div class="swatches">
      ${COLORS.map((c) => `
        <label class="swatch" style="--c:var(--c-${c})" title="${COLOR_LABEL[c]}">
          <input type="radio" name="color" value="${c}"${c === value ? ' checked' : ''}>
          <span aria-hidden="true"></span><span class="sr-only">${COLOR_LABEL[c]}</span>
        </label>`).join('')}
    </div>
  </div>`;

export function formModal({ title, sub = '', body, saveText = 'Guardar', onSave, onDelete, onMount, size = '' }) {
  openModal({
    size,
    render: () => `
      <form class="modal-form" novalidate>
        ${modalHeader(esc(title), sub)}
        <div class="modal-body">${body}</div>
        <div class="modal-foot">
          ${onDelete ? `<button type="button" class="btn btn-ghost btn-danger-text" data-delete>${icon('trash')}<span>Eliminar</span></button>` : ''}
          <span class="spacer"></span>
          <button type="button" class="btn" data-modal-close>Cancelar</button>
          <button type="submit" class="btn btn-primary">${esc(saveText)}</button>
        </div>
      </form>`,
    mount: (panel) => {
      const form = panel.querySelector('form');
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const required = [...form.querySelectorAll('[required]')].find((el) => !el.value.trim());
        if (required) {
          required.classList.add('invalid');
          required.focus();
          return;
        }
        if (onSave(readForm(form)) !== false) closeModal();
      });
      form.addEventListener('input', (e) => e.target.classList?.remove('invalid'));
      panel.querySelector('[data-delete]')?.addEventListener('click', onDelete);
      onMount?.(form);
    },
  });
}

// La prioridad de una subcategoría se propone a sus tareas, mientras no se haya tocado a mano.
const subPriority = (catId) => {
  const c = categoryOf(catId);
  return c?.parentId ? c.priority : '';
};

// ---------- Tarea ----------
// `defaults` rellena una tarea nueva; `onSaved` avisa cuando se ha guardado.
export function openTaskForm({ id = null, defaults = {}, onSaved } = {}) {
  const task = id ? taskOf(id) : null;
  if (id && !task) return;
  const v = { title: '', notes: '', status: 'pending', priority: 'normal', due: '', categoryId: '', projectId: '', tags: [], ...defaults, ...(task || {}) };
  if (!task && !defaults.priority && subPriority(v.categoryId)) v.priority = subPriority(v.categoryId);
  const sprintBefore = task ? (taskSprint(task.id)?.id || '') : (defaults.sprintId || '');
  // La tarea que es el propio evento comparte título, notas, fecha, categoría y proyecto con él.
  // La de prepararlo va por su cuenta, pero no puede vencer después del evento.
  const ev = task ? taskEvent(task) : null;
  const evType = ev ? typeOf(ev) : null;
  const self = evType?.task === 'self' ? ev : null;
  const prep = evType?.task === 'prep' ? ev : null;
  const seeEvent = (e) => `<button type="button" class="btn btn-sm" data-act="open-event" data-id="${e.id}">${icon('calendar')}<span>Ver el evento</span></button>`;
  formModal({
    title: task ? (ev ? `Tarea · ${evType.name}` : 'Tarea') : 'Nueva tarea',
    saveText: task ? 'Guardar' : 'Crear tarea',
    body: `
      ${self ? `
        <div class="link-note">
          <p class="field-hint">Es el propio evento del calendario (${esc(evType.name)})${self.start ? `, con hora límite a las ${esc(self.start)}` : ''}. Lo que cambies aquí también cambia en el evento, y la fecha límite es su día.</p>
          ${seeEvent(self)}
        </div>` : ''}
      ${prep ? `
        <div class="link-note">
          <p class="field-hint">Es para preparar «${esc(prep.title)}» (${esc(evType.name)}), el ${esc(fmtLong(prep.date))}${prep.start ? ` a las ${esc(prep.start)}` : ''}. Vence ese día como muy tarde, y marcarla no cambia el evento.</p>
          ${seeEvent(prep)}
        </div>` : ''}
      ${field('Título', `<input name="title" value="${esc(v.title)}" required autofocus autocomplete="off" placeholder="Qué hay que hacer">`)}
      ${field('Notas', `<textarea name="notes" rows="3" placeholder="Detalles, enlaces, pasos…">${esc(v.notes)}</textarea>`)}
      <div class="row2">
        ${selectField('Estado', 'status', TASK_STATUSES.map((s) => [s, TASK_STATUS_LABEL[s]]), v.status)}
        ${selectField('Prioridad', 'priority', PRIORITIES.map((p) => [p, PRIORITY_LABEL[p]]), v.priority)}
      </div>
      <p class="field-hint" data-blocked-hint${v.status === 'blocked' ? '' : ' hidden'}>No depende de ti. Sigue pendiente, pero no cuenta como atrasada aunque pase su fecha límite y se ve aparte, en «Bloqueadas».</p>
      <div class="row2">
        ${field('Fecha límite', `<input type="date" name="due" value="${esc(v.due)}"${self ? ' required' : ''}${prep ? ` max="${prep.date}"` : ''}>`)}
        ${categoryField(v.categoryId)}
      </div>
      ${projectField(v.projectId)}
      ${sprintField(sprintBefore)}
      ${field('Etiquetas', `<input name="tags" value="${esc(v.tags.join(', '))}" autocomplete="off" placeholder="Separadas por comas">`)}`,
    onSave: ({ sprintId, ...data }) => {
      // El sprint se guarda aparte: es el sprint el que apunta a sus tareas.
      const taskId = task ? task.id : addTask(data);
      if (task) updateTask(task.id, data);
      if (sprintId !== undefined && sprintId !== (task ? sprintBefore : '')) setTaskSprint(taskId, sprintId);
      onSaved?.();
      if (!task) toast('Tarea creada');
    },
    onMount: (form) => {
      const blockedHint = form.querySelector('[data-blocked-hint]');
      form.elements.status.addEventListener('change', () => { blockedHint.hidden = form.elements.status.value !== 'blocked'; });
      let touched = !!task;
      form.elements.priority.addEventListener('change', () => { touched = true; });
      form.elements.categoryId.addEventListener('change', () => {
        const p = subPriority(form.elements.categoryId.value);
        if (!touched && p) form.elements.priority.value = p;
      });
    },
    onDelete: task ? async () => {
      const ok = await confirmDialog({
        title: self ? 'Eliminar tarea y evento' : 'Eliminar tarea',
        message: `Se eliminará «${esc(task.title)}»${self ? ' junto con su evento del calendario, porque son lo mismo.' : prep ? '. El evento se queda en el calendario.' : '.'}`,
      });
      if (ok) { removeTask(task.id); toast('Tarea eliminada'); } else openTaskForm({ id });
    } : null,
  });
}

// ---------- Evento ----------
export function openEventForm({ id = null, defaults = {}, onSaved } = {}) {
  const event = id ? eventOf(id) : null;
  if (id && !event) return;
  const types = eventTypes();
  const v = { title: '', type: types[0]?.id || '', date: todayKey(), start: '', end: '', place: '', notes: '', categoryId: '', projectId: '', ...defaults, ...(event || {}) };
  // Según su tipo, el evento es una tarea (como una entrega) o tiene una para prepararlo (como un examen).
  const task = event ? eventTask(event) : null;
  const saved = event ? typeOf(event) : null;
  const taskState = (t) => (!isOpen(t) ? '<b>hecha</b>' : isBlocked(t) ? '<b>bloqueada</b>' : isOverdue(t) ? '<b>atrasada</b>' : 'pendiente');
  const seeTask = (t) => `<button type="button" class="btn btn-sm" data-act="open-task" data-id="${t.id}">${icon('check-square')}<span>Ver la tarea</span></button>`;
  // Qué pasa con la tarea con el tipo que esté elegido. Se vuelve a pintar al cambiar el tipo o el título.
  const linkNote = (typeId, title) => {
    const type = eventTypeOf(typeId);
    // Con un tipo que crea la misma clase de tarea que el suyo, el evento conserva la que tenga.
    const keeps = !!event && saved.task === type.task;
    const loses = task && !keeps ? ' La que tiene ahora se quedará como una tarea más.' : '';
    if (type.task === 'none') return loses ? `<p class="field-hint">Este tipo no crea tarea.${loses}</p>` : '';
    if (keeps && task) {
      return `<p class="field-hint">${type.task === 'self'
        ? `Su tarea está ${taskState(task)}. Se marca en Tareas cuando esté hecha, y la fecha del evento es su fecha límite.`
        : `Su tarea para prepararlo está ${taskState(task)}. Marcarla no cambia el evento.`}</p>${seeTask(task)}`;
    }
    if (keeps) {
      // Se borró la de prepararlo, o el evento es de antes de que su tipo creara tarea.
      return `<p class="field-hint">No tiene tarea${type.task === 'prep' ? ' para prepararlo' : ''}.</p>
        ${type.id === saved.id ? `<button type="button" class="btn btn-sm" data-make-task>${icon('plus')}<span>Crear la tarea</span></button>` : ''}`;
    }
    return `<p class="field-hint">${type.task === 'self'
      ? 'Se creará una tarea con esta fecha como fecha límite. Es la que se marca como hecha, y pasada la fecha queda atrasada.'
      : `Se creará la tarea «${esc(prepTitle(type.prefix, title || '…'))}», con el día del evento como fecha límite. Hacerla no cambia el evento.`}${loses}</p>`;
  };
  const note0 = linkNote(v.type, v.title.trim());
  formModal({
    title: event ? 'Evento' : 'Nuevo evento',
    saveText: event ? 'Guardar' : 'Crear evento',
    body: `
      ${field('Título', `<input name="title" value="${esc(v.title)}" required autofocus autocomplete="off" placeholder="Qué ocurre">`)}
      <div class="row2">
        ${selectField('Tipo', 'type', types.map((t) => [t.id, t.name]), v.type)}
        ${field('Fecha', `<input type="date" name="date" value="${esc(v.date)}" required>`)}
      </div>
      <div class="link-note" data-link-note${note0 ? '' : ' hidden'}>${note0}</div>
      <div class="row2">
        ${field('Empieza', `<input type="time" name="start" value="${esc(v.start)}">`)}
        ${field('Termina', `<input type="time" name="end" value="${esc(v.end)}">`)}
      </div>
      <p class="field-hint">Sin hora de inicio, el evento ocupa todo el día.</p>
      ${field('Lugar', `<input name="place" value="${esc(v.place)}" autocomplete="off">`)}
      ${field('Notas', `<textarea name="notes" rows="3">${esc(v.notes)}</textarea>`)}
      <div class="row2">
        ${categoryField(v.categoryId)}
        ${projectField(v.projectId)}
      </div>`,
    onSave: (data) => {
      if (event) updateEvent(event.id, data);
      else addEvent(data);
      onSaved?.();
      if (!event) {
        const mode = eventTypeOf(data.type).task;
        toast(mode === 'self' ? 'Evento creado, con su tarea'
          : mode === 'prep' ? 'Evento creado, con su tarea para prepararlo' : 'Evento creado');
      }
    },
    onMount: (form) => {
      // El aviso sigue al tipo elegido y, en la tarea para prepararlo, al título mientras se escribe.
      const note = form.querySelector('[data-link-note]');
      const redraw = () => {
        const html = linkNote(form.elements.type.value, form.elements.title.value.trim());
        note.innerHTML = html;
        note.hidden = !html;
      };
      form.elements.type.addEventListener('change', redraw);
      form.elements.title.addEventListener('input', () => {
        if (eventTypeOf(form.elements.type.value).task === 'prep') redraw();
      });
      note.addEventListener('click', (e) => {
        if (!e.target.closest('[data-make-task]')) return;
        const taskId = addEventTask(event.id);
        if (!taskId) return;
        toast('Tarea creada');
        openTaskForm({ id: taskId });
      });
    },
    onDelete: event ? async () => {
      const ok = await confirmDialog({
        title: 'Eliminar evento',
        message: `Se eliminará «${esc(event.title)}»${!task ? '' : saved.task === 'self' ? ' junto con su tarea, porque son lo mismo' : ' junto con su tarea para prepararlo'}.`,
      });
      if (ok) { removeEvent(event.id); toast('Evento eliminado'); } else openEventForm({ id });
    } : null,
  });
}

// ---------- Proyecto ----------
export function openProjectForm({ id = null, defaults = {}, onSaved } = {}) {
  const project = id ? projectOf(id) : null;
  if (id && !project) return;
  const v = { title: '', description: '', goal: '', status: 'active', priority: 'normal', start: todayKey(), end: '', categoryId: '', tags: [], ...defaults, ...(project || {}) };
  formModal({
    title: project ? 'Proyecto' : 'Nuevo proyecto',
    saveText: project ? 'Guardar' : 'Crear proyecto',
    body: `
      ${field('Título', `<input name="title" value="${esc(v.title)}" required autofocus autocomplete="off" placeholder="Nombre del proyecto">`)}
      ${field('Descripción', `<textarea name="description" rows="3" placeholder="De qué va">${esc(v.description)}</textarea>`)}
      ${field('Objetivo', `<textarea name="goal" rows="2" placeholder="Qué quieres conseguir">${esc(v.goal)}</textarea>`)}
      <div class="row2">
        ${selectField('Estado', 'status', PROJECT_STATUSES.map((s) => [s, PROJECT_STATUS_LABEL[s]]), v.status)}
        ${selectField('Prioridad', 'priority', PRIORITIES.map((p) => [p, PRIORITY_LABEL[p]]), v.priority)}
      </div>
      <div class="row2">
        ${field('Inicio', `<input type="date" name="start" value="${esc(v.start)}">`)}
        ${field('Fin previsto', `<input type="date" name="end" value="${esc(v.end)}">`)}
      </div>
      ${categoryField(v.categoryId)}
      ${field('Etiquetas', `<input name="tags" value="${esc(v.tags.join(', '))}" autocomplete="off" placeholder="Separadas por comas">`)}`,
    onSave: (data) => {
      if (project) {
        updateProject(project.id, data);
        onSaved?.(project.id);
      } else {
        const newId = addProject(data);
        onSaved?.(newId);
        toast('Proyecto creado');
        location.hash = `#/proyectos/${newId}`;
      }
    },
    onDelete: project ? async () => {
      const ok = await confirmDialog({
        title: 'Eliminar proyecto',
        message: `Se eliminará «${esc(project.title)}» con sus notas. Sus tareas y eventos se conservan sin proyecto.`,
      });
      if (ok) {
        removeProject(project.id);
        toast('Proyecto eliminado');
        if (location.hash.startsWith(`#/proyectos/${project.id}`)) location.hash = '#/proyectos';
      } else openProjectForm({ id });
    } : null,
  });
}

// ---------- Entrada del diario ----------
// Solo el texto es necesario. Lo demás sirve para encontrarla después o para enlazarla con un proyecto o un evento.
export function openJournalForm({ id = null, defaults = {}, onSaved } = {}) {
  const entry = id ? journalOf(id) : null;
  if (id && !entry) return;
  const v = { date: todayKey(), title: '', text: '', starred: false, categoryId: '', projectId: '', eventId: '', tags: [], ...defaults, ...(entry || {}) };
  // Eventos cercanos al día de la entrada, más el que ya tuviera enlazado.
  const events = getState().events
    .filter((e) => e.id === v.eventId || (e.date >= addDays(v.date, -30) && e.date <= addDays(v.date, 14)))
    .sort((a, b) => byTime(b, a));
  formModal({
    size: 'lg',
    title: entry ? 'Entrada del diario' : 'Nueva entrada',
    saveText: entry ? 'Guardar' : 'Guardar entrada',
    body: `
      ${field('Texto', `<textarea name="text" rows="9" required autofocus placeholder="Escribe con libertad lo que ha pasado, lo que piensas o lo que quieres recordar">${esc(v.text)}</textarea>`)}
      <div class="row2">
        ${field('Día', `<input type="date" name="date" value="${esc(v.date)}" required>`)}
        ${field('Título', `<input name="title" value="${esc(v.title)}" autocomplete="off" placeholder="Si quieres ponerle uno">`)}
      </div>
      <label class="switch">
        <input type="checkbox" name="starred"${v.starred ? ' checked' : ''}>
        <span class="switch-track" aria-hidden="true"></span>
        <span>Momento importante</span>
      </label>
      <div class="row2">
        ${categoryField(v.categoryId)}
        ${projectField(v.projectId)}
      </div>
      ${events.length ? selectField('Evento relacionado', 'eventId', [['', 'Sin evento'], ...events.map((e) => [e.id, `${e.title} – ${cap(fmtShort(e.date))}`])], v.eventId) : ''}
      ${field('Etiquetas', `<input name="tags" value="${esc(v.tags.join(', '))}" autocomplete="off" placeholder="Separadas por comas">`)}`,
    onSave: (data) => {
      const payload = { eventId: '', ...data, starred: data.starred === 'on' };
      if (entry) updateJournal(entry.id, payload);
      else addJournal(payload);
      onSaved?.();
      if (!entry) toast('Entrada guardada en el diario');
    },
    onDelete: entry ? async () => {
      const ok = await confirmDialog({ title: 'Eliminar entrada', message: 'Se eliminará esta entrada del diario.' });
      if (ok) {
        removeJournal(entry.id);
        toast('Entrada eliminada');
        if (location.hash.startsWith(`#/diario/${entry.id}`)) location.hash = '#/diario';
      } else openJournalForm({ id });
    } : null,
  });
}

// ---------- Categoría ----------
// Con `parentId` crea una subcategoría dentro de esa categoría.
export function openCategoryForm({ id = null, parentId = '' } = {}) {
  const cat = id ? categoryOf(id) : null;
  const parent0 = categoryOf(parentId);
  const v = { name: '', color: parent0?.color || 'indigo', priority: 'normal', parentId, ...(cat || {}) };
  // Una categoría con subcategorías no puede pasar a ser subcategoría de otra.
  const hasChildren = cat && getState().categories.some((c) => c.parentId === cat.id);
  const parents = topCategories().filter((c) => c.id !== id);
  const isSub = !!v.parentId;
  formModal({
    size: 'sm',
    title: cat ? (isSub ? 'Subcategoría' : 'Categoría') : (isSub ? 'Nueva subcategoría' : 'Nueva categoría'),
    sub: !cat && parent0 ? esc(`Dentro de ${parent0.name}`) : '',
    body: `
      ${field('Nombre', `<input name="name" value="${esc(v.name)}" required autofocus autocomplete="off" placeholder="${isSub ? 'Por ejemplo, una asignatura' : ''}">`)}
      ${hasChildren || !parents.length ? '' : selectField('Dentro de', 'parentId', [['', 'Ninguna – Es una categoría principal'], ...parents.map((c) => [c.id, c.name])], v.parentId)}
      <div data-prio${isSub ? '' : ' hidden'}>
        ${selectField('Prioridad', 'priority', PRIORITIES.slice().reverse().map((p) => [p, PRIORITY_LABEL[p]]), v.priority)}
        <p class="field-hint prio-hint">Ordena las subcategorías y se propone a las tareas nuevas que la usen.</p>
      </div>
      ${colorField(v.color)}`,
    onSave: (data) => {
      const payload = { ...data, parentId: data.parentId ?? v.parentId };
      if (cat) updateCategory(cat.id, payload);
      else addCategory(payload);
    },
    onMount: (form) => {
      form.elements.parentId?.addEventListener('change', () => {
        form.querySelector('[data-prio]').hidden = !form.elements.parentId.value;
      });
    },
  });
}

// ---------- Tipo de evento ----------
// Nombre, color y qué tarea crea cada evento suyo. Ver «Eventos con tarea» en store.js.
const TASK_MODE_OPTIONS = [
  ['none', 'Ninguna', 'El evento solo marca el día en el calendario. Como una cita.'],
  ['self', 'El propio evento', 'El evento es también una tarea: aparece en Tareas, se marca como hecha y, si pasa el día sin hacerla, queda atrasada. Lo que cambies en uno cambia en el otro. Como una entrega.'],
  ['prep', 'Una tarea para prepararlo', 'Una tarea aparte, con el día del evento como fecha límite. Hacerla no cambia el evento. Como estudiar un examen.'],
];

export function openEventTypeForm({ id = null } = {}) {
  const type = id ? getState().eventTypes.find((t) => t.id === id) : null;
  if (id && !type) return;
  const v = { name: '', color: 'indigo', task: 'none', prefix: '', doneLabel: 'Hecho', lateLabel: 'Sin hacer', ...(type || {}) };
  // Un principio de título para empezar, mientras el tipo no tenga uno suyo.
  if (v.task !== 'prep' && !v.prefix) v.prefix = 'Preparar:';
  const events = type ? getState().events.filter((e) => e.type === type.id) : [];
  const linked = events.filter((e) => e.taskId).length;
  // Lo que pasa con los eventos que ya existen si se cambia la tarea que crea el tipo.
  const warning = (mode) => {
    if (!type || mode === type.task || !events.length) return '';
    const parts = [];
    if (linked) {
      parts.push(linked === 1
        ? 'La tarea que ya tiene uno de sus eventos se quedará como una tarea más, sin unir al evento.'
        : `Las ${linked} tareas que ya tienen sus eventos se quedarán como tareas sueltas, sin unir a ellos.`);
    }
    if (mode !== 'none') parts.push(`${events.length === 1 ? 'El evento que ya existe no la crea solo' : `Los ${events.length} eventos que ya existen no la crean solos`}: se crea desde su ficha con «Crear la tarea». Los nuevos la crearán al guardarlos.`);
    return parts.join(' ');
  };
  const example = (prefix) => `Así: «${prepTitle(prefix.trim(), 'Título del evento')}»`;
  formModal({
    title: type ? 'Tipo de evento' : 'Nuevo tipo de evento',
    saveText: type ? 'Guardar' : 'Crear tipo',
    body: `
      ${field('Nombre', `<input name="name" value="${esc(v.name)}" required autofocus autocomplete="off" maxlength="40" placeholder="Por ejemplo, Trabajo">`)}
      ${colorField(v.color)}
      <div class="field">
        <span class="field-label">Tarea que crea cada evento</span>
        <div class="mode-list">
          ${TASK_MODE_OPTIONS.map(([mode, label, hint]) => `
            <label class="mode-option">
              <input type="radio" name="task" value="${mode}"${mode === v.task ? ' checked' : ''}>
              <span>${label}<small>${hint}</small></span>
            </label>`).join('')}
        </div>
      </div>
      <div class="form-group" data-for-mode="prep"${v.task === 'prep' ? '' : ' hidden'}>
        ${field('El título de la tarea empieza por', `<input name="prefix" value="${esc(v.prefix)}" autocomplete="off" maxlength="40" placeholder="Nada: el mismo título que el evento">`)}
        <p class="field-hint" data-example>${esc(example(v.prefix))}</p>
      </div>
      <div class="form-group" data-for-mode="self"${v.task === 'self' ? '' : ' hidden'}>
        <div class="row2">
          ${field('Si está hecho', `<input name="doneLabel" value="${esc(v.doneLabel)}" autocomplete="off" maxlength="24" placeholder="Hecho">`)}
          ${field('Si vence sin hacer', `<input name="lateLabel" value="${esc(v.lateLabel)}" autocomplete="off" maxlength="24" placeholder="Sin hacer">`)}
        </div>
        <p class="field-hint">Así se marca el evento en el calendario, en su ficha y en los registros. Una entrega dice «Entregada» y «Sin entregar».</p>
      </div>
      <p class="notice" data-warning hidden></p>`,
    onSave: (data) => {
      if (type) updateEventType(type.id, data);
      else {
        addEventType(data);
        toast('Tipo de evento creado');
      }
    },
    onMount: (form) => {
      const warn = form.querySelector('[data-warning]');
      const sync = () => {
        const mode = form.elements.task.value;
        form.querySelectorAll('[data-for-mode]').forEach((el) => { el.hidden = el.dataset.forMode !== mode; });
        warn.textContent = warning(mode);
        warn.hidden = !warn.textContent;
      };
      form.querySelectorAll('[name="task"]').forEach((r) => r.addEventListener('change', sync));
      const shown = form.querySelector('[data-example]');
      form.elements.prefix.addEventListener('input', () => { shown.textContent = example(form.elements.prefix.value); });
    },
  });
}

// Al eliminar un tipo, sus eventos pasan al que se elija. Siempre queda al menos uno.
export async function openRemoveEventType(id) {
  const type = getState().eventTypes.find((t) => t.id === id);
  const others = eventTypes().filter((t) => t.id !== id);
  if (!type || !others.length) return;
  const events = getState().events.filter((e) => e.type === id);
  if (!events.length) {
    const ok = await confirmDialog({ title: 'Eliminar tipo de evento', message: `Se eliminará «${esc(type.name)}». No tiene eventos.` });
    if (ok) { removeEventType(id, others[0].id); toast('Tipo eliminado'); }
    return;
  }
  const linked = events.filter((e) => e.taskId).length;
  const warning = (toId) => {
    const to = eventTypeOf(toId);
    if (!linked || to.task === type.task) return '';
    return linked === 1
      ? `«${to.name}» crea otra clase de tarea: la que ya tiene uno de los eventos se quedará como una tarea más.`
      : `«${to.name}» crea otra clase de tarea: las ${linked} que ya tienen los eventos se quedarán como tareas sueltas.`;
  };
  formModal({
    size: 'sm',
    title: 'Eliminar tipo de evento',
    saveText: 'Eliminar',
    body: `
      <p class="muted">Se eliminará «${esc(type.name)}». ${events.length === 1 ? 'Su evento se conserva y pasa a otro tipo.' : `Sus ${plural(events.length, 'evento', 'eventos')} se conservan y pasan a otro tipo.`}</p>
      ${selectField(events.length === 1 ? 'Pasa a ser' : 'Pasan a ser', 'to', others.map((t) => [t.id, t.name]), others[0].id)}
      <p class="notice" data-warning${warning(others[0].id) ? '' : ' hidden'}>${esc(warning(others[0].id))}</p>`,
    onSave: ({ to }) => {
      removeEventType(id, to);
      toast('Tipo eliminado');
    },
    onMount: (form) => {
      const warn = form.querySelector('[data-warning]');
      form.elements.to.addEventListener('change', () => {
        warn.textContent = warning(form.elements.to.value);
        warn.hidden = !warn.textContent;
      });
    },
  });
}

// ---------- Apunte rápido ----------
export function openCaptureForm() {
  formModal({
    size: 'sm',
    title: 'Apunte rápido',
    sub: 'Va a la bandeja de entrada para organizarlo después.',
    saveText: 'Guardar',
    body: field('Apunte', '<textarea name="text" rows="3" required autofocus placeholder="Una idea, un pendiente, algo que no quieres olvidar"></textarea>'),
    onSave: (data) => {
      addInbox(data.text);
      toast('Guardado en la bandeja de entrada');
    },
  });
}

// ---------- Organizar un apunte de la bandeja ----------
// El apunte se convierte en lo que corresponda y sale de la bandeja al guardarlo.
export function openOrganize(id) {
  const note = getState().inbox.find((n) => n.id === id);
  if (!note) return;
  const done = () => removeInbox(id);
  const projects = getState().projects.filter((p) => p.status !== 'done');
  const choices = [
    { key: 'task', ic: 'check-square', color: 'blue', label: 'Tarea', hint: 'Algo que hay que hacer' },
    { key: 'event', ic: 'calendar', color: 'indigo', label: 'Evento', hint: 'Algo que ocurre un día concreto' },
    { key: 'project', ic: 'folder', color: 'violet', label: 'Proyecto', hint: 'Algo más amplio, con varias tareas' },
    ...(projects.length ? [{ key: 'entry', ic: 'note', color: 'teal', label: 'Nota de un proyecto', hint: 'Una idea o un apunte para un proyecto' }] : []),
    { key: 'journal', ic: 'book', color: 'pink', label: 'Entrada del diario', hint: 'Algo que quieres dejar escrito' },
  ];
  openModal({
    size: 'sm',
    render: () => `
      ${modalHeader('Organizar apunte')}
      <div class="modal-body">
        <blockquote class="quote">${esc(note.text)}</blockquote>
        <p class="field-label">Convertir en</p>
        <div class="choice-list">
          ${choices.map((c) => `
            <button class="choice" data-choice="${c.key}">
              <span class="menu-icon" style="--c:var(--c-${c.color})">${icon(c.ic)}</span>
              <span class="menu-text"><span>${c.label}</span><small>${c.hint}</small></span>
              ${icon('chevron-right')}
            </button>`).join('')}
        </div>
      </div>`,
    mount: (panel) => {
      panel.querySelectorAll('[data-choice]').forEach((b) => b.addEventListener('click', () => {
        const kind = b.dataset.choice;
        // Un apunte largo pasa a ser el título en su primera línea y el resto, las notas.
        const [first, ...rest] = note.text.split('\n');
        const title = first.trim();
        const extra = rest.join('\n').trim();
        if (kind === 'task') openTaskForm({ defaults: { title, notes: extra }, onSaved: done });
        if (kind === 'event') openEventForm({ defaults: { title, notes: extra }, onSaved: done });
        if (kind === 'project') openProjectForm({ defaults: { title, description: extra }, onSaved: done });
        if (kind === 'entry') openEntryForm({ text: note.text, onSaved: done });
        if (kind === 'journal') openJournalForm({ defaults: { text: note.text }, onSaved: done });
      }));
    },
  });
}

// Nota, idea o avance para un proyecto, eligiendo el proyecto.
function openEntryForm({ text = '', onSaved } = {}) {
  const projects = getState().projects.filter((p) => p.status !== 'done');
  formModal({
    size: 'sm',
    title: 'Nota de un proyecto',
    body: `
      ${selectField('Proyecto', 'projectId', projects.map((p) => [p.id, p.title]), projects[0]?.id)}
      ${selectField('Tipo', 'kind', ENTRY_KINDS.map((k) => [k, ENTRY_KIND_LABEL[k]]), 'note')}
      ${field('Texto', `<textarea name="text" rows="4" required autofocus>${esc(text)}</textarea>`)}`,
    onSave: (data) => {
      addProjectEntry(data.projectId, data);
      onSaved?.();
      toast('Nota guardada en el proyecto');
    },
  });
}

// ---------- Menú «Añadir» ----------
// «Cita, examen, entrega o fecha importante»: los tipos de evento, sin el primero, que es el evento sin
// más. Las siglas («TFG») se quedan como están.
function eventTypesHint() {
  const lower = (n) => (/^\p{Lu}\p{Ll}/u.test(n) ? n[0].toLowerCase() + n.slice(1) : n);
  const names = eventTypes().slice(1).map((t, i) => (i ? lower(t.name) : t.name));
  if (!names.length) return 'Algo que ocurre un día concreto';
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} o ${names.at(-1)}`;
}

export function openQuickAdd(anchor, defaults = {}) {
  openMenu(anchor, [
    { label: 'Tarea', hint: 'Algo que hay que hacer', icon: 'check-square', color: 'blue', onClick: () => openTaskForm({ defaults }) },
    { label: 'Evento', hint: eventTypesHint(), icon: 'calendar', color: 'indigo', onClick: () => openEventForm({ defaults }) },
    { label: 'Proyecto', hint: 'Un objetivo con varias tareas', icon: 'folder', color: 'violet', onClick: () => openProjectForm({}) },
    { label: 'Entrada del diario', hint: 'Lo que ha pasado y cómo lo has vivido', icon: 'book', color: 'pink', onClick: () => openJournalForm({ defaults: defaults.date ? { date: defaults.date } : {} }) },
    { label: 'Apunte rápido', hint: 'A la bandeja, para organizarlo después', icon: 'inbox', color: 'teal', onClick: () => openCaptureForm() },
  ]);
}
