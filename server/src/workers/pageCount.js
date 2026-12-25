/**
 * Runs in a worker thread: PDF parsing is CPU heavy and a crafted "PDF bomb" could freeze the
 * main thread (= every shop and customer on this instance waits). Here it only blocks this worker,
 * and the pool kills it after a timeout.
 */
const { parentPort } = require('worker_threads');
const fs = require('fs');
const { countPages } = require('../services/jobPricing');

parentPort.on('message', async ({ id, filePath, mimeType, name }) => {
  try {
    const buf = await fs.promises.readFile(filePath);
    parentPort.postMessage({ id, result: await countPages(buf, mimeType, name) });
  } catch (e) {
    parentPort.postMessage({ id, result: { totalPages: null, estimated: false }, error: e.message });
  }
});
