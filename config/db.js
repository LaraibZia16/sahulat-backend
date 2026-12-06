
import mongoose from 'mongoose';
import { env } from './env.js';

// Reuse the MongoDB connection across serverless invocations.
const globalCache = globalThis.__sahulatMongooseCache || {
  conn: null,
  promise: null,
};

globalThis.__sahulatMongooseCache = globalCache;

export async function connectDatabase() {
  if (!env.mongodbUri) {
    if (env.isProduction) {
      throw new Error(
        '[Sahulat DB] MONGODB_URI is required in production.'
      );
    }

    return {
      mode: 'dev-preview-store',
      connected: false,
    };
  }

  // Reuse only an active database connection.
  if (mongoose.connection.readyState === 1) {
    globalCache.conn = mongoose;

    return {
      mode: 'mongodb',
      connected: true,
    };
  }

  // Share an in-flight connection attempt between requests.
  if (!globalCache.promise) {
    globalCache.conn = null;
    mongoose.set('strictQuery', true);

    globalCache.promise = mongoose
      .connect(env.mongodbUri, {
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000,
        maxPoolSize: 10,
        minPoolSize: 0,
        maxIdleTimeMS: 30000,
      })
      .then((instance) => {
        globalCache.conn = instance;
        return instance;
      })
      .catch((error) => {
        globalCache.conn = null;
        console.error(
          '[Sahulat DB] Connection failed:',
          error.name
        );
        throw error;
      })
      .finally(() => {
        // Clear completed promises so disconnected clients can reconnect.
        globalCache.promise = null;
      });
  }

  await globalCache.promise;

  if (mongoose.connection.readyState !== 1) {
    globalCache.conn = null;
    throw new Error('[Sahulat DB] Database connection is not active.');
  }

  return {
    mode: 'mongodb',
    connected: true,
  };
}

export function isMongoActive() {
  return (
    Boolean(env.mongodbUri) &&
    mongoose.connection.readyState === 1
  );
}
