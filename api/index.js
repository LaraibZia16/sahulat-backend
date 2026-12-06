
import { connectDatabase } from '../config/db.js';
import { initializeDataStore } from '../services/dataStore.js';
import { createApiApp } from '../app.js';
import { env } from '../config/env.js';

let cachedApp = null;
let initializationPromise = null;
let dataStoreInitialized = false;

// Initialize the database and reuse the Express application.
async function getPreparedApp() {
  await connectDatabase();

  if (!dataStoreInitialized) {
    if (!initializationPromise) {
      initializationPromise = initializeDataStore()
        .then(() => {
          dataStoreInitialized = true;
        })
        .finally(() => {
          initializationPromise = null;
        });
    }

    await initializationPromise;
  }

  if (!cachedApp) {
    cachedApp = createApiApp({ mountNotFound: true });
  }

  return cachedApp;
}

// Vercel serverless entry point.
export default async function handler(req, res) {
  const origin = req.headers.origin;

  const normalizedOrigin = origin
    ? origin.replace(/\/+$/, '')
    : '';

  const allowedOrigin =
    !origin ||
    env.frontendOrigins.includes(normalizedOrigin) ||
    !env.isProduction ||
    (
      env.allowVercelPreviews &&
      /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(
        normalizedOrigin
      )
    );

  // Preserve the existing CORS security policy.
  if (!allowedOrigin) {
    return res.status(403).json({
      message: 'Origin not allowed by CORS',
    });
  }

  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }

  // Preflight requests do not require a database connection.
  if (req.method === 'OPTIONS') {
    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS'
    );

    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Idempotency-Key'
    );

    return res.status(204).end();
  }

  try {
    const app = await getPreparedApp();
    return app(req, res);
  } catch (error) {
    console.error(
      '[Sahulat API] Initialization failed:',
      error.name,
      error.code || ''
    );

    return res.status(503).json({
      success: false,
      code: 'SERVICE_UNAVAILABLE',
      message: 'Service temporarily unavailable. Please try again.',
    });
  }
}
