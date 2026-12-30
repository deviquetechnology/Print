/**
 * Tiny worker-thread pool for page counting.
 * - PAGE_WORKERS threads (default 2) -> CPU work never blocks the HTTP event loop
 * - each file gets PAGE_COUNT_TIMEOUT_MS (default 15s); a stuck worker is killed and replaced
 * - extra files wait in a FIFO queue (bounded by PAGE_QUEUE_MAX, else 503 = load shedding)
 */
const path = require('path');
const { Worker } = require('worker_threads');
const P = require('./jobPricing');

const SIZE = Number(process.env.PAGE_WORKERS) || 2;
const TIMEOUT = Number(process.env.PAGE_COUNT_TIMEOUT_MS) || 30000 // Word files are converted with LibreOffice first;
const QUEUE_MAX = Number(process.env.PAGE_QUEUE_MAX) || 200;
const UNKNOWN = { totalPages: null, estimated: false };

const idle = [];
const queue = [];
let all = [];
let seq = 0;

function spawn() {
  const w = new Worker(path.join(__dirname, '..', 'workers', 'pageCount.js'));
  w.unref();
  w.on('error', (e) => console.error('[pages] worker error', e.message));
  w.on('exit', () => { all = all.filter((x) => x !== w); });
  all.push(w);
  return w;
}

function runOn(w, task) {
  const id = ++seq;
  const timer = setTimeout(() => {
    console.warn('[pages] timeout, killing worker for', task.name);
    w.removeAllListeners('message');
    w.terminate();
    task.resolve(UNKNOWN); // unknown pages -> shop sets the price, upload still succeeds
    release(spawn());
  }, TIMEOUT);
  w.once('message', (msg) => {
    if (msg.id !== id) return;
    clearTimeout(timer);
    task.resolve(msg.result || UNKNOWN);
    release(w);
  });
  w.postMessage({ id, filePath: task.filePath, mimeType: task.mimeType, name: task.name });
}

function release(w) {
  const next = queue.shift();
  if (next) runOn(w, next); else idle.push(w);
}

let started = false;
function start() {
  if (started) return;
  started = true;
  for (let i = 0; i < SIZE; i += 1) idle.push(spawn());
}

/** f = multer file ({ path, buffer, mimetype, originalname }) */
function countPagesPooled(f) {
  // small in-memory files / tests: count inline
  if (!f.path) return P.countPages(f.buffer, f.mimetype, f.originalname);
  start();
  return new Promise((resolve, reject) => {
    const task = { filePath: f.path, mimeType: f.mimetype, name: f.originalname, resolve };
    const w = idle.pop();
    if (w) return runOn(w, task);
    if (queue.length >= QUEUE_MAX) {
      const e = new Error('Server Busy. Please Try Again In A Few Seconds.');
      e.status = 503; e.code = 'BUSY';
      return reject(e);
    }
    return queue.push(task);
  });
}

async function closePagePool() { await Promise.all(all.map((w) => w.terminate())); }

module.exports = { countPagesPooled, closePagePool, queueLength: () => queue.length };
