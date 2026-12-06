import http from 'node:http';
import { env } from './config/env.js';
import { connectDatabase } from './config/db.js';
import { initializeDataStore } from './services/dataStore.js';
import { createApiApp } from './app.js';
import { attachSocketServer } from './sockets/index.js';

async function bootstrap() {
  const dbResult = await connectDatabase();
  await initializeDataStore();

  const app = createApiApp({ mountNotFound: true });
  const server = http.createServer(app);
  attachSocketServer(server);

  server.listen(env.port, '0.0.0.0', () => {
    console.log(
      `[Sahulat Backend] Listening on port ${env.port} (${env.nodeEnv}, storage=${dbResult.mode})`
    );
  });
}

bootstrap().catch((err) => {
  console.error('[Sahulat Backend] Fatal startup error:', err.message);
  process.exit(1);
});
