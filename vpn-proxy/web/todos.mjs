export const STORAGE_KEY = 'unrot.tasks.v1';
export const COMPLETED_LIMIT = 15;
export const emptyState = () => ({ version: 1, nextCompletion: 1, tasks: [] });

export function validateState(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.tasks) ||
      !Number.isSafeInteger(value.nextCompletion) || value.nextCompletion < 1) throw new Error('Invalid task data');
  const ids = new Set();
  const orders = new Set();
  for (const task of value.tasks) {
    if (!task || typeof task.id !== 'string' || !task.id || ids.has(task.id) ||
        typeof task.text !== 'string' || !task.text.trim() || task.text.length > 500 ||
        !(task.completedOrder === null || (Number.isSafeInteger(task.completedOrder) && task.completedOrder > 0 && task.completedOrder < value.nextCompletion)) ||
        !(task.completedAt === null || (Number.isFinite(task.completedAt) && task.completedAt >= 0)) ||
        ((task.completedOrder === null) !== (task.completedAt === null)) ||
        (task.completedOrder !== null && orders.has(task.completedOrder))) throw new Error('Invalid task data');
    ids.add(task.id);
    if (task.completedOrder !== null) orders.add(task.completedOrder);
  }
  // Only completion history is bounded. Unfinished tasks are never evicted.
  const completed = value.tasks.filter(task => task.completedOrder !== null).sort((a, b) => b.completedOrder - a.completedOrder);
  const kept = new Set(completed.slice(0, COMPLETED_LIMIT).map(task => task.id));
  return { version: 1, nextCompletion: value.nextCompletion, tasks: value.tasks.filter(task => task.completedOrder === null || kept.has(task.id)).map(task => ({ ...task })) };
}

export function addTask(state, text, id) {
  text = cleanText(text);
  if (!id || state.tasks.some(task => task.id === id)) throw new Error('Task ID must be unique');
  return { ...state, tasks: [...state.tasks, { id, text, completedOrder: null, completedAt: null }] };
}

function cleanText(text) {
  text = text.trim();
  if (!text || text.length > 500) throw new Error('Enter a task with 1–500 characters.');
  return text;
}

export function editTask(state, id, text) {
  text = cleanText(text);
  if (!state.tasks.some(task => task.id === id)) return state;
  return { ...state, tasks: state.tasks.map(task => task.id === id ? { ...task, text } : task) };
}

export function deleteTask(state, id) {
  return { ...state, tasks: state.tasks.filter(task => task.id !== id) };
}

// Puts a deleted task back at its old position; a no-op if the id came back meanwhile.
export function restoreTask(state, task, index) {
  if (state.tasks.some(item => item.id === task.id)) return state;
  const tasks = [...state.tasks];
  tasks.splice(Math.min(Math.max(index, 0), tasks.length), 0, { ...task });
  return validateState({ ...state, tasks });
}

export function setCompleted(state, id, completed, now = Date.now()) {
  const task = state.tasks.find(item => item.id === id);
  if (!task || (task.completedOrder !== null) === completed) return state;
  const order = completed ? state.nextCompletion : null;
  return validateState({ ...state, nextCompletion: completed ? state.nextCompletion + 1 : state.nextCompletion,
    tasks: state.tasks.map(item => item.id === id ? { ...item, completedOrder: order, completedAt: completed ? now : null } : item) });
}

export function loadTasks(storage) {
  let raw;
  try { raw = storage.getItem(STORAGE_KEY); }
  catch { return { state: emptyState(), problem: 'unavailable' }; }
  if (raw === null) return { state: emptyState(), problem: null };
  try { return { state: validateState(JSON.parse(raw)), problem: null }; }
  catch { return { state: emptyState(), problem: 'corrupt' }; }
}

export function saveTasks(storage, state) {
  try { storage.setItem(STORAGE_KEY, JSON.stringify(validateState(state))); return true; }
  catch { return false; }
}
