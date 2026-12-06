import { v2 as cloudinary } from 'cloudinary';
import { env, hasCloudinaryConfig } from './env.js';

let configured = false;

export function getCloudinaryClient() {
  if (!hasCloudinaryConfig()) {
    return null;
  }
  if (!configured) {
    cloudinary.config({
      cloud_name: env.cloudinary.cloudName,
      api_key: env.cloudinary.apiKey,
      api_secret: env.cloudinary.apiSecret,
      secure: true,
    });
    configured = true;
  }
  return cloudinary;
}
