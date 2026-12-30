/** Sync between all of the user's devices, for the Settings page. */
export default async function groupRoutes(app, { group, phone }) {
  app.get('/api/group', async () => group.status());
  app.post('/api/group/look', async (req) => group.look(req.body || {}));
  app.post('/api/group/on', async (req) => group.turnOn(req.body || {}));
  app.post('/api/group/off', async (req) => group.turnOff(req.body || {}));
  app.post('/api/group/sync', async () => { const received = await group.syncNow(); return { ...group.status(), received }; });
  app.post('/api/group/invite', async () => group.invite());
  app.delete('/api/group/devices/:id', async (req) => { group.remove(req.params.id); return group.status(); });
  app.post('/api/group/checked', async (req) => { group.checkedRoll(req.body?.roll); return group.status(); });
  /** The address of the website, before Sync uses it. The same file serves cloud sync with a paired phone. */
  app.put('/api/group/website', async (req) => { await phone.relay.setUrl(req.body?.url); return group.status(); });
}
