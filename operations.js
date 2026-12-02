/* Per-target results survive stopping; callers decide how to resume them. */
(function (root) {
  'use strict';
  const N = typeof module !== 'undefined' ? require('./network.js') : root.CBMNetwork;

  function createReport(operation, targets, scope) {
    return {
      version: 1, operation, scope, startedAt: new Date().toISOString(), endedAt: null,
      results: targets.map(r => ({id: r.id, title: r.title, status: 'not-attempted', attempts: 0}))
    };
  }

  function counts(report) {
    const result = {completed: 0, failed: 0, uncertain: 0, 'not-attempted': 0, running: 0};
    for (const row of report.results) result[row.status]++;
    return result;
  }

  async function execute({report, concurrency, controller, task, onUpdate = () => {}}) {
    try {
      await N.pool(report.results, concurrency, async row => {
        try {
          const dispatch = () => { row.status = 'running'; row.attempts++; onUpdate(row); };
          await task(row, dispatch, controller.signal);
          row.status = 'completed';
        } catch (error) {
          if (error.name === 'AbortError' && !error.dispatched) {
            // A request rejected with 429 may have been dispatched, but it did
            // not mutate anything. Keep it available for an explicit resume.
            row.status = 'not-attempted';
          } else {
            row.status = error.uncertain ? 'uncertain' : 'failed';
            row.error = error.message;
            if (error.status) row.httpStatus = error.status;
            if (!error.status || [401, 403, 429].includes(error.status) || error.status >= 500) controller.abort();
          }
        } finally { onUpdate(row); }
      }, controller.signal);
    } finally {
      report.endedAt = new Date().toISOString();
      report.stopped = controller.signal.aborted;
    }
    return report;
  }

  const api = {createReport, counts, execute};
  if (typeof module !== 'undefined') module.exports = api;
  else root.CBMOperations = api;
})(globalThis);
