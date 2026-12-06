import { AppError } from '../utils/errors.js';
import { PROVIDER_STATUS, ROLES } from '../utils/constants.js';
import { getProviderProfileByUserId } from '../services/dataStore.js';

export function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required.', 401, 'UNAUTHORIZED'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          `Access denied. Role "${req.user.role}" is not permitted for this resource.`,
          403,
          'FORBIDDEN'
        )
      );
    }
    return next();
  };
}

export async function requireVerifiedProvider(req, res, next) {
  try {
    if (!req.user || req.user.role !== ROLES.PROVIDER) {
      throw new AppError('Provider role required.', 403, 'FORBIDDEN');
    }
    const profile = await getProviderProfileByUserId(req.user.id);
    if (!profile || profile.verificationStatus !== PROVIDER_STATUS.VERIFIED) {
      throw new AppError(
        'Only verified providers can perform this action.',
        403,
        'PROVIDER_NOT_VERIFIED'
      );
    }
    req.providerProfile = profile;
    next();
  } catch (err) {
    next(err);
  }
}
