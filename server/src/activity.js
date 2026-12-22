// What Glassine is doing in the background, for the status bar.
let next = 1;
const KEEP = 60_000; // a finished job can still be read for a minute, so the page has time to notice it

export class Activity {
  constructor() { this.jobs = new Map(); }

  /** const job = activity.start('Importing scans', 37); job.step(); job.finish('37 scans imported'); */
  start(label, total = null) {
    const j = { id: next++, label, detail: null, done: 0, total, state: 'running', result: null };
    this.jobs.set(j.id, j);
    const end = (state) => (message, result = null) => {
      if (j.state !== 'running') return;
      Object.assign(j, { state, detail: message ?? null, result });
      setTimeout(() => this.jobs.delete(j.id), KEEP).unref();
    };
    return {
      id: j.id,
      step: (n = 1, detail) => { j.done += n; if (detail !== undefined) j.detail = detail; },
      set: (fields) => Object.assign(j, fields),
      finish: end('done'),
      fail: end('failed'),
    };
  }

  /** Wrap a request: the job ends with it, however it ends. `done(result)` gives the closing message. */
  async run(label, total, work, done) {
    const job = this.start(label, total);
    try {
      const r = await work(job);
      job.finish(done?.(r));
      return r;
    } catch (e) { job.fail(e.message); throw e; }
  }

  list() { return [...this.jobs.values()]; }
}

export default async function activityRoutes(app, { activity }) {
  app.get('/api/activity', { logLevel: 'silent' }, async () => activity.list());
}
