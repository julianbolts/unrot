import test from 'node:test';
import assert from 'node:assert/strict';
import { addTask, deleteTask, editTask, emptyState, loadTasks, restoreTask, saveTasks, setCompleted, STORAGE_KEY, validateState } from '../todos.mjs';
const memory = () => { const data = new Map(); return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }; };

test('task text persists unchanged as data, with reload and unfinished tasks retained', () => {
  const storage = memory();
  let state = emptyState();
  const text = '<img src=x onerror="alert(1)"> & <script>bad()</script>';
  state = addTask(state, text, 'xss');
  for (let i = 0; i < 200; i++) state = addTask(state, `Task ${i}`, `task-${i}`);
  assert.equal(saveTasks(storage, state), true);
  const loaded = loadTasks(storage);
  assert.equal(loaded.problem, null);
  assert.equal(loaded.state.tasks.length, 201);
  assert.equal(loaded.state.tasks[0].text, text);
});
test('keeps exactly the last 15 completions by completion order, independent of creation order and clock rollback', () => {
  let state = emptyState();
  for (let i = 0; i < 30; i++) state = addTask(state, `Task ${i}`, String(i));
  for (let i = 19; i >= 0; i--) state = setCompleted(state, String(i), true, 2000 - (19 - i));
  const done = state.tasks.filter(task => task.completedOrder !== null);
  assert.equal(done.length, 15);
  assert.deepEqual(new Set(done.map(task => task.id)), new Set(Array.from({ length: 15 }, (_, i) => String(i))));
  assert.equal(state.tasks.filter(task => task.completedOrder === null).length, 10);
});
test('reopening removes a completion; completing again becomes newest and duplicate completion is idempotent', () => {
  let state = emptyState();
  for (let i = 0; i < 16; i++) state = addTask(state, `Task ${i}`, String(i));
  for (let i = 0; i < 15; i++) state = setCompleted(state, String(i), true, 100);
  state = setCompleted(state, '0', false);
  assert.equal(state.tasks.find(task => task.id === '0').completedOrder, null);
  state = setCompleted(state, '0', true, 1);
  assert.equal(state.tasks.find(task => task.id === '0').completedOrder, 16);
  assert.equal(setCompleted(state, '0', true, 999), state);
  state = setCompleted(state, '15', true, 2);
  assert.equal(state.tasks.some(task => task.id === '1'), false);
  assert.equal(state.tasks.some(task => task.id === '0'), true);
});
test('corrupt and denied storage are distinct and corrupt reads never overwrite data', () => {
  const storage = memory();
  storage.setItem(STORAGE_KEY, '{bad');
  assert.equal(loadTasks(storage).problem, 'corrupt');
  assert.equal(storage.getItem(STORAGE_KEY), '{bad');
  const denied = { getItem() { throw new Error(); }, setItem() { throw new Error(); } };
  assert.equal(loadTasks(denied).problem, 'unavailable');
  assert.equal(saveTasks(denied, emptyState()), false);
  assert.equal(loadTasks(null).problem, 'unavailable');
});
test('rejects malformed, duplicate, inconsistent and oversized records', () => {
  const task = { id: 'a', text: 'task', completedOrder: null, completedAt: null };
  for (const tasks of [[task, task], [{ ...task, text: '' }], [{ ...task, text: 'x'.repeat(501) }], [{ ...task, completedOrder: 1 }], [{ ...task, completedAt: 0 }]]) {
    assert.throws(() => validateState({ version: 1, nextCompletion: 2, tasks }));
  }
  assert.throws(() => addTask(emptyState(), '   ', 'id'));
  assert.throws(() => addTask(emptyState(), 'x'.repeat(501), 'id'));
});
test('edits trim and validate text without touching completion state', () => {
  let state = setCompleted(addTask(addTask(emptyState(), 'One', 'a'), 'Two', 'b'), 'b', true, 5);
  state = editTask(state, 'b', '  Two, revised  ');
  assert.deepEqual(state.tasks[1], { id: 'b', text: 'Two, revised', completedOrder: 1, completedAt: 5 });
  assert.throws(() => editTask(state, 'a', '   '), /1–500/);
  assert.throws(() => editTask(state, 'a', 'x'.repeat(501)), /1–500/);
  assert.equal(editTask(state, 'missing', 'Text'), state);
});
test('delete removes one task and restore puts it back in place once', () => {
  let state = setCompleted(addTask(addTask(addTask(emptyState(), 'One', 'a'), 'Two', 'b'), 'Three', 'c'), 'b', true, 5);
  const removed = state.tasks[1];
  const deleted = deleteTask(state, 'b');
  assert.deepEqual(deleted.tasks.map(task => task.id), ['a', 'c']);
  assert.equal(deleted.nextCompletion, state.nextCompletion);
  const restored = restoreTask(deleted, removed, 1);
  assert.deepEqual(restored.tasks, state.tasks);
  assert.equal(restoreTask(restored, removed, 0), restored);
  assert.doesNotThrow(() => validateState(restored));
});
