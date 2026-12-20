import { config } from './config.js';
import { buildApp } from './app.js';

const app = await buildApp(config);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => app.close().then(() => process.exit(0)));
await app.listen({ port: config.port, host: config.host });
