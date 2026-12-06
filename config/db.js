import mongoose from 'mongoose';
import { env } from './env.js';

// Cache Mongoose connection & in-flight promise across Vercel serverless warm invocations
const globalCache = globalThis.__sahulatMongooseCache || {
  conn: null,
  promise: null,
};
globalThis.__sahulatMongooseCache = globalCache;

export async function connectDatabase() {
  if (!env.mongodbUri) {
    if (env.isProduction) {
      throw new Error('[Sahulat DB] MONGODB_URI is required in production.');
    }
    return { mode: 'dev-preview-store', connected: false };
  }

  if (globalCache.conn && mongoose.connection.readyState === 1) {
    return { mode: 'mongodb', connected: true };
  }

  if (!globalCache.promise) {
    mongoose.set('strictQuery', true);
    globalCache.promise = mongoose
      .connect(env.mongodbUri, {
        serverSelectionTimeoutMS: 8000,
        maxPoolSize: 10,
      })
      .then((mongooseInstance) => mongooseInstance)
      .catch((err) => {
        globalCache.promise = null;
        throw err;
      });
  }

  globalCache.conn = await globalCache.promise;
  return { mode: 'mongodb', connected: true };
}

export function isMongoActive() {
  return Boolean(env.mongodbUri) && mongoose.connection.readyState === 1;
}
