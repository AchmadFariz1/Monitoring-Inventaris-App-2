'use strict';

/**
 * In-memory FIFO command queue + long-poll waiters for remote mouse/keyboard
 * input. Commands are ephemeral (short TTL, bounded queue) and never touch
 * SQLite so pointer movement stays cheap.
 */
const MAX_QUEUE = 120;
const MAX_COMMAND_AGE_MS = 5000;
const MAX_WAIT_MS = 25000;

const queues = new Map();
const waiters = new Map();
let sequence = 0;

function pruneQueue(key, now) {
  const current = queues.get(key);
  if (!current) return [];
  const fresh = current.filter((cmd) => now - cmd.createdAt <= MAX_COMMAND_AGE_MS);
  if (fresh.length) queues.set(key, fresh);
  else queues.delete(key);
  return fresh;
}

function drainQueue(key) {
  const fresh = pruneQueue(key, Date.now());
  queues.delete(key);
  return fresh;
}

function enqueueCommand(nodeId, command) {
  const key = String(nodeId);
  const now = Date.now();
  const queue = pruneQueue(key, now);
  if (queue.length >= MAX_QUEUE) {
    return { ok: false, reason: 'queue_full' };
  }

  const entry = Object.assign({}, command, { id: ++sequence, createdAt: now });
  queue.push(entry);
  queues.set(key, queue);

  const list = waiters.get(key);
  if (list && list.length) {
    const waiter = list[0];
    const batch = drainQueue(key);
    waiter.finish(batch);
  }

  return { ok: true, commandId: entry.id };
}

function waitForCommands(nodeId, timeoutMs) {
  const key = String(nodeId);
  const immediate = drainQueue(key);
  if (immediate.length) {
    return { promise: Promise.resolve(immediate), cancel: function () {} };
  }

  const waitMs = Math.max(0, Math.min(Number(timeoutMs) || 0, MAX_WAIT_MS));
  let finish = null;

  const promise = new Promise((resolve) => {
    let done = false;
    let timer = null;

    const remove = () => {
      const list = waiters.get(key);
      if (!list) return;
      const index = list.indexOf(waiter);
      if (index >= 0) list.splice(index, 1);
      if (!list.length) waiters.delete(key);
    };

    finish = (commands) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      remove();
      resolve(commands || []);
    };

    const waiter = { finish };
    const list = waiters.get(key) || [];
    list.push(waiter);
    waiters.set(key, list);
    timer = setTimeout(() => finish([]), waitMs);
  });

  return {
    promise,
    cancel: function () {
      if (finish) finish([]);
    },
  };
}

function clearNodeCommands(nodeId) {
  const key = String(nodeId);
  queues.delete(key);
  const list = waiters.get(key);
  if (list && list.length) {
    waiters.delete(key);
    list.slice().forEach((waiter) => waiter.finish([]));
  }
}

function getQueueSize(nodeId) {
  return pruneQueue(String(nodeId), Date.now()).length;
}

module.exports = {
  enqueueCommand,
  waitForCommands,
  clearNodeCommands,
  getQueueSize,
  MAX_QUEUE,
};
