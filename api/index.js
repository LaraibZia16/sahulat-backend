import { connectDatabase } from '../config/db.js';
import { initializeDataStore } from '../services/dataStore.js';
import { createApiApp } from '../app.js';

let cachedApp = null;

async function getPreparedApp() {
  await connectDatabase();
  await initializeDataStore();
  if (!cachedApp) {
    cachedApp = createApiApp({ mountNotFound: true });
  }
  return cachedApp;
}

/**
 * Vercel Serverless Function entry point.
 * Reuses cached MongoDB connection and Express app across warm invocations without calling listen().
 */
export default async function handler(req, res) {
  const app = await getPreparedApp();
  return app(req, res);
}
