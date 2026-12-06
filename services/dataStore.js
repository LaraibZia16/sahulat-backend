import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { isMongoActive } from '../config/db.js';
import { User } from '../models/User.js';
import { ProviderProfile } from '../models/ProviderProfile.js';
import { Service } from '../models/Service.js';
import { Counter } from '../models/Counter.js';
import { Booking } from '../models/Booking.js';
import { Wallet } from '../models/Wallet.js';
import { WalletTransaction } from '../models/WalletTransaction.js';
import { Payment } from '../models/Payment.js';
import { Notification } from '../models/Notification.js';
import { HistoricalRecord } from '../models/HistoricalRecord.js';
import { Review } from '../models/Review.js';
import { ContactMessage } from '../models/ContactMessage.js';
import { loadSahulatDataPack } from './csvImporter.js';
import { hashPassword, normalizeEmail } from '../utils/authHelpers.js';
import {
  BOOKING_STATUS,
  KARACHI_TIMEZONE,
  PAYMENT_STATUS,
  PROVIDER_STATUS,
  ROLES,
  STANDARD_TIME_SLOTS,
} from '../utils/constants.js';
import {
  evaluateBookingTransition,
  formatTrackingNumber,
} from '../utils/bookingStateMachine.js';
import {
  assertBookingPayable,
  assertSufficientBalance,
  buildPaymentPayloadFingerprint,
  validatePositiveIntegerPkr,
} from '../utils/walletRules.js';
import {
  buildAvailabilityCalendar,
  getConfiguredSlotsForDate,
  getKarachiTodayKey,
  normalizeProviderAvailability,
  toKarachiDateKey,
  validateAvailabilityPayload,
} from '../utils/availability.js';
import { computeRatingSummary, validateReviewInput } from '../utils/reviews.js';
import { AppError } from '../utils/errors.js';

function genId() {
  return new mongoose.Types.ObjectId().toString();
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ============================================================================
// Development-Only Preview Store (never active when NODE_ENV === 'production')
// ============================================================================
const mem = {
  initialized: false,
  users: [],
  services: [],
  providerProfiles: [],
  counters: new Map(),
  bookings: [],
  wallets: [],
  walletTransactions: [],
  payments: [],
  notifications: [],
  reviews: [],
  contactMessages: [],
  historicalBookings: [],
  historicalPayments: [],
  csvCustomersCount: 0,
};

let cachedDemoHashes = null;
async function getDemoPasswordHashes() {
  if (cachedDemoHashes) return cachedDemoHashes;
  const [adminHash, customerHash, providerHash, pendingHash] = await Promise.all([
    hashPassword(env.demoAccounts.adminPassword),
    hashPassword(env.demoAccounts.customerPassword),
    hashPassword(env.demoAccounts.providerPassword),
    hashPassword(env.demoAccounts.pendingProviderPassword),
  ]);
  cachedDemoHashes = { adminHash, customerHash, providerHash, pendingHash };
  return cachedDemoHashes;
}

function assertStorageModeAllowed() {
  if (env.isProduction && !isMongoActive()) {
    throw new AppError(
      'MongoDB connection is required in production. Preview fallback is disabled.',
      500,
      'DATABASE_UNAVAILABLE'
    );
  }
}

export async function initializeDataStore({ loadFullCsvPack = true } = {}) {
  if (isMongoActive()) {
    await seedMongoDemoAccountsIfEmpty();
    return { mode: 'mongodb' };
  }
  assertStorageModeAllowed();
  if (mem.initialized) {
    return { mode: 'dev-preview-store' };
  }

  const pack = loadSahulatDataPack();
  const hashes = await getDemoPasswordHashes();
  const now = new Date().toISOString();

  mem.services = pack.services.map((s) => ({ ...s, _id: genId() }));
  mem.historicalBookings = loadFullCsvPack ? pack.historicalBookings : pack.historicalBookings.slice(0, 200);
  mem.historicalPayments = loadFullCsvPack ? pack.historicalPayments : pack.historicalPayments.slice(0, 200);
  mem.csvCustomersCount = pack.customers.length;

  // Seed interactive demo users across all 3 roles with real bcryptjs cost-12 hashes
  const adminId = genId();
  const customerId = genId();
  const verifiedProviderUserId = genId();
  const secondVerifiedProviderUserId = genId();
  const pendingProviderUserId = genId();

  mem.users = [
    {
      _id: adminId,
      fullName: 'Bilal Siddiqui (Marketplace Admin)',
      email: normalizeEmail(env.demoAccounts.adminEmail),
      passwordHash: hashes.adminHash,
      phone: '0300-2026001',
      role: ROLES.ADMIN,
      area: 'Clifton',
      city: 'Karachi',
      preferredLanguage: 'English',
      createdAt: now,
    },
    {
      _id: customerId,
      fullName: 'Laraib Memon',
      email: normalizeEmail(env.demoAccounts.customerEmail),
      passwordHash: hashes.customerHash,
      phone: '0348-2721960',
      role: ROLES.CUSTOMER,
      area: 'DHA',
      city: 'Karachi',
      preferredLanguage: 'English',
      createdAt: now,
    },
    {
      _id: verifiedProviderUserId,
      fullName: 'Ahmed Raza',
      email: normalizeEmail(env.demoAccounts.providerEmail),
      passwordHash: hashes.providerHash,
      phone: '0321-8891204',
      role: ROLES.PROVIDER,
      area: 'DHA',
      city: 'Karachi',
      preferredLanguage: 'English',
      createdAt: now,
    },
    {
      _id: secondVerifiedProviderUserId,
      fullName: 'Dr. Ayesha Siddiqa',
      email: 'dr.ayesha.provider@sahulat.pk',
      passwordHash: hashes.providerHash,
      phone: '0333-4410982',
      role: ROLES.PROVIDER,
      area: 'Gulshan-e-Iqbal',
      city: 'Karachi',
      preferredLanguage: 'English',
      createdAt: now,
    },
    {
      _id: pendingProviderUserId,
      fullName: 'Sana Raza',
      email: normalizeEmail(env.demoAccounts.pendingProviderEmail),
      passwordHash: hashes.pendingHash,
      phone: '0312-9045112',
      role: ROLES.PROVIDER,
      area: 'Gulistan-e-Johar',
      city: 'Karachi',
      preferredLanguage: 'Roman Urdu',
      createdAt: now,
    },
  ];

  // Seed ProviderProfiles: first our interactive demo provider profiles, then CSV providers
  const demoVerifiedProfileId = genId();
  const demoDoctorProfileId = genId();
  const demoPendingProfileId = genId();

  mem.providerProfiles = [
    {
      _id: demoVerifiedProfileId,
      userId: verifiedProviderUserId,
      externalProviderId: 'DEMO-P001',
      providerName: 'Ahmed Raza',
      contactPhone: '0321-8891204',
      contactEmail: normalizeEmail(env.demoAccounts.providerEmail),
      serviceId: 'S001',
      serviceName: 'AC Repair',
      category: 'Home Services',
      areasServed: ['DHA', 'Clifton', 'PECHS', 'Gulshan-e-Iqbal', 'Saddar'],
      yearsExperience: 9,
      ratingAvg: 0,
      reviewCount: 0,
      availability: normalizeProviderAvailability(null),
      verificationStatus: PROVIDER_STATUS.VERIFIED,
      rejectionReason: '',
      reviewedBy: adminId,
      reviewedAt: now,
      documents: [
        {
          docId: 'demo-cnic-ahmed',
          docType: 'CNIC',
          originalName: 'ahmed_cnic_verified.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 184320,
          storageProvider: 'protected-memory',
          uploadedAt: now,
        },
      ],
      bio: 'Senior HVAC & split AC technician serving DHA, Clifton & PECHS.',
      isDemoAccount: true,
      createdAt: now,
    },
    {
      _id: demoDoctorProfileId,
      userId: secondVerifiedProviderUserId,
      externalProviderId: 'DEMO-P002',
      providerName: 'Dr. Ayesha Siddiqa',
      contactPhone: '0333-4410982',
      contactEmail: 'dr.ayesha.provider@sahulat.pk',
      serviceId: 'S007',
      serviceName: 'GP Consultation',
      category: 'Health',
      areasServed: ['DHA', 'Clifton', 'Gulshan-e-Iqbal', 'North Nazimabad', 'PECHS'],
      yearsExperience: 11,
      ratingAvg: 0,
      reviewCount: 0,
      availability: normalizeProviderAvailability(null),
      verificationStatus: PROVIDER_STATUS.VERIFIED,
      rejectionReason: '',
      reviewedBy: adminId,
      reviewedAt: now,
      documents: [],
      bio: 'PMDC-registered family physician providing home consultations across Karachi.',
      isDemoAccount: true,
      createdAt: now,
    },
    {
      _id: demoPendingProfileId,
      userId: pendingProviderUserId,
      externalProviderId: 'DEMO-P003',
      providerName: 'Sana Raza',
      contactPhone: '0312-9045112',
      contactEmail: normalizeEmail(env.demoAccounts.pendingProviderEmail),
      serviceId: 'S008',
      serviceName: 'Lab Test at Home',
      category: 'Health',
      areasServed: ['Gulistan-e-Johar', 'Gulshan-e-Iqbal', 'FB Area', 'DHA'],
      yearsExperience: 6,
      ratingAvg: 0,
      reviewCount: 0,
      availability: normalizeProviderAvailability(null),
      verificationStatus: PROVIDER_STATUS.PENDING,
      rejectionReason: '',
      reviewedBy: null,
      reviewedAt: null,
      documents: [],
      bio: 'Certified phlebotomist awaiting Admin verification review.',
      isDemoAccount: true,
      createdAt: now,
    },
    ...pack.providers.map((p) => ({
      _id: genId(),
      userId: null,
      externalProviderId: p.externalProviderId,
      providerName: p.providerName,
      contactPhone: '0300-5550199',
      contactEmail: `${p.externalProviderId.toLowerCase()}@providers.sahulat.pk`,
      serviceId: p.serviceId,
      serviceName: p.serviceName,
      category: p.category,
      areasServed: p.areasServed,
      yearsExperience: p.yearsExperience,
      ratingAvg: 0,
      reviewCount: 0,
      availability: normalizeProviderAvailability(null),
      verificationStatus: p.verificationStatus,
      rejectionReason: '',
      reviewedBy: p.verificationStatus === PROVIDER_STATUS.VERIFIED ? adminId : null,
      reviewedAt: p.verificationStatus === PROVIDER_STATUS.VERIFIED ? now : null,
      documents: [],
      bio: `${p.yearsExperience}+ yrs experience in ${p.serviceName}.`,
      isDemoAccount: false,
      createdAt: p.joinedDate ? new Date(p.joinedDate).toISOString() : now,
    })),
  ];

  // Seed wallets for demo users
  const customerWalletId = genId();
  mem.wallets = [
    { _id: customerWalletId, userId: customerId, balancePkr: 15000, isSimulated: true, createdAt: now },
    { _id: genId(), userId: verifiedProviderUserId, balancePkr: 24500, isSimulated: true, createdAt: now },
    { _id: genId(), userId: secondVerifiedProviderUserId, balancePkr: 18000, isSimulated: true, createdAt: now },
    { _id: genId(), userId: pendingProviderUserId, balancePkr: 0, isSimulated: true, createdAt: now },
    { _id: genId(), userId: adminId, balancePkr: 0, isSimulated: true, createdAt: now },
  ];
  mem.walletTransactions = [
    {
      _id: genId(),
      walletId: customerWalletId,
      userId: customerId,
      type: 'TopUp',
      amountPkr: 15000,
      balanceAfterPkr: 15000,
      referenceId: 'SIM-INIT-001',
      description: 'Initial simulated Sahulat Wallet demo balance',
      isSimulated: true,
      createdAt: now,
    },
  ];

  // Seed 2 initial live bookings for realistic out-of-the-box Customer/Provider dashboards
  const futureSlot1 = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const pastSlot2 = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const b1Id = genId();
  const b2Id = genId();

  mem.counters.set('booking_2026', 2);
  mem.bookings = [
    {
      _id: b1Id,
      trackingNumber: 'SH-2026-0001',
      customerId,
      customerName: 'Laraib Memon',
      providerProfileId: demoVerifiedProfileId,
      providerUserId: verifiedProviderUserId,
      providerName: 'Ahmed Raza',
      serviceId: 'S001',
      serviceName: 'AC Repair',
      category: 'Home Services',
      area: 'DHA',
      address: 'House 14-B, Khayaban-e-Seher, DHA Phase 6, Karachi',
      scheduledAt: futureSlot1,
      slotDateKey: toKarachiDateKey(futureSlot1),
      timeSlot: '10:00 AM - 12:00 PM',
      notes: 'Split AC indoor unit not cooling properly.',
      quotedPricePkr: 3500,
      cancellationFeePkr: 0,
      status: BOOKING_STATUS.ACCEPTED,
      paymentStatus: PAYMENT_STATUS.UNPAID,
      statusHistory: [
        {
          previousStatus: null,
          newStatus: BOOKING_STATUS.REQUESTED,
          actorId: customerId,
          actorRole: ROLES.CUSTOMER,
          timestamp: new Date(Date.now() - 3600 * 1000).toISOString(),
          reason: 'Booking requested by customer',
        },
        {
          previousStatus: BOOKING_STATUS.REQUESTED,
          newStatus: BOOKING_STATUS.ACCEPTED,
          actorId: verifiedProviderUserId,
          actorRole: ROLES.PROVIDER,
          timestamp: new Date(Date.now() - 1800 * 1000).toISOString(),
          reason: 'Accepted by verified provider',
        },
      ],
      createdAt: new Date(Date.now() - 3600 * 1000).toISOString(),
      updatedAt: new Date(Date.now() - 1800 * 1000).toISOString(),
    },
    {
      _id: b2Id,
      trackingNumber: 'SH-2026-0002',
      customerId,
      customerName: 'Laraib Memon',
      providerProfileId: demoDoctorProfileId,
      providerUserId: secondVerifiedProviderUserId,
      providerName: 'Dr. Ayesha Siddiqa',
      serviceId: 'S007',
      serviceName: 'GP Consultation',
      category: 'Health',
      area: 'DHA',
      address: 'House 14-B, Khayaban-e-Seher, DHA Phase 6, Karachi',
      scheduledAt: pastSlot2,
      slotDateKey: toKarachiDateKey(pastSlot2),
      timeSlot: '04:00 PM - 05:00 PM',
      notes: 'Routine seasonal fever check-up at home.',
      quotedPricePkr: 2000,
      cancellationFeePkr: 0,
      status: BOOKING_STATUS.COMPLETED,
      paymentStatus: PAYMENT_STATUS.PAID,
      statusHistory: [
        {
          previousStatus: null,
          newStatus: BOOKING_STATUS.REQUESTED,
          actorId: customerId,
          actorRole: ROLES.CUSTOMER,
          timestamp: pastSlot2,
        },
        {
          previousStatus: BOOKING_STATUS.REQUESTED,
          newStatus: BOOKING_STATUS.ACCEPTED,
          actorId: secondVerifiedProviderUserId,
          actorRole: ROLES.PROVIDER,
          timestamp: pastSlot2,
        },
        {
          previousStatus: BOOKING_STATUS.ACCEPTED,
          newStatus: BOOKING_STATUS.ON_THE_WAY,
          actorId: secondVerifiedProviderUserId,
          actorRole: ROLES.PROVIDER,
          timestamp: pastSlot2,
        },
        {
          previousStatus: BOOKING_STATUS.ON_THE_WAY,
          newStatus: BOOKING_STATUS.IN_PROGRESS,
          actorId: secondVerifiedProviderUserId,
          actorRole: ROLES.PROVIDER,
          timestamp: pastSlot2,
        },
        {
          previousStatus: BOOKING_STATUS.IN_PROGRESS,
          newStatus: BOOKING_STATUS.COMPLETED,
          actorId: secondVerifiedProviderUserId,
          actorRole: ROLES.PROVIDER,
          timestamp: pastSlot2,
        },
      ],
      createdAt: pastSlot2,
      updatedAt: pastSlot2,
    },
  ];

  mem.payments = [
    {
      _id: genId(),
      receiptNumber: 'WLT-DEMO0002',
      bookingId: b2Id,
      trackingNumber: 'SH-2026-0002',
      customerId,
      providerProfileId: demoDoctorProfileId,
      providerUserId: secondVerifiedProviderUserId,
      amountPkr: 2000,
      method: 'Sahulat Wallet',
      status: 'Succeeded',
      idempotencyKey: 'seed-payment-sh-2026-0002',
      payloadFingerprint: buildPaymentPayloadFingerprint({
        bookingId: b2Id,
        customerId,
        amountPkr: 2000,
      }),
      isSimulated: true,
      paidAt: pastSlot2,
      createdAt: pastSlot2,
    },
  ];

  mem.notifications = [
    {
      _id: genId(),
      userId: customerId,
      type: 'BOOKING_STATUS_CHANGED',
      title: 'Booking SH-2026-0001 Accepted',
      message: 'Ahmed Raza accepted your AC Repair request for DHA.',
      relatedEntityId: b1Id,
      relatedRoute: `/bookings/${b1Id}`,
      isRead: false,
      readAt: null,
      createdAt: new Date(Date.now() - 1800 * 1000).toISOString(),
    },
    {
      _id: genId(),
      userId: verifiedProviderUserId,
      type: 'PROVIDER_VERIFICATION',
      title: 'Provider Profile Verified',
      message: 'Your Sahulat provider profile is Verified. You can now accept jobs.',
      relatedEntityId: demoVerifiedProfileId,
      relatedRoute: '/provider/dashboard',
      isRead: false,
      readAt: null,
      createdAt: now,
    },
  ];

  mem.initialized = true;
  return { mode: 'dev-preview-store' };
}

export async function resetPreviewStoreForTests() {
  mem.initialized = false;
  mem.users = [];
  mem.services = [];
  mem.providerProfiles = [];
  mem.counters = new Map();
  mem.bookings = [];
  mem.wallets = [];
  mem.walletTransactions = [];
  mem.payments = [];
  mem.notifications = [];
  mem.reviews = [];
  mem.contactMessages = [];
  mem.historicalBookings = [];
  mem.historicalPayments = [];
  await initializeDataStore({ loadFullCsvPack: false });
}

/**
 * Idempotently ensures core catalogue services and demo accounts exist in MongoDB.
 * Recovers cleanly from partial/incomplete seeding without overwriting existing user data.
 */
async function seedMongoDemoAccountsIfEmpty() {
  const existingServices = await Service.countDocuments();
  if (existingServices === 0) {
    const pack = loadSahulatDataPack();
    if (pack.services.length > 0) {
      await Service.insertMany(pack.services, { ordered: false }).catch(() => {});
    }
  }

  const hashes = await getDemoPasswordHashes();
  const demoSpecs = [
    {
      fullName: 'Bilal Siddiqui (Marketplace Admin)',
      email: normalizeEmail(env.demoAccounts.adminEmail),
      passwordHash: hashes.adminHash,
      phone: '0300-2026001',
      role: ROLES.ADMIN,
      area: 'Clifton',
      walletBalance: 0,
    },
    {
      fullName: 'Laraib Memon',
      email: normalizeEmail(env.demoAccounts.customerEmail),
      passwordHash: hashes.customerHash,
      phone: '0348-2721960',
      role: ROLES.CUSTOMER,
      area: 'DHA',
      walletBalance: 15000,
    },
    {
      fullName: 'Ahmed Raza',
      email: normalizeEmail(env.demoAccounts.providerEmail),
      passwordHash: hashes.providerHash,
      phone: '0321-8891204',
      role: ROLES.PROVIDER,
      area: 'DHA',
      walletBalance: 24500,
    },
    {
      fullName: 'Sana Raza',
      email: normalizeEmail(env.demoAccounts.pendingProviderEmail),
      passwordHash: hashes.pendingHash,
      phone: '0312-9045112',
      role: ROLES.PROVIDER,
      area: 'Gulistan-e-Johar',
      walletBalance: 0,
    },
  ];

  const userMap = new Map();
  for (const spec of demoSpecs) {
    let u = await User.findOne({ email: spec.email });
    if (!u) {
      u = await User.create({
        fullName: spec.fullName,
        email: spec.email,
        passwordHash: spec.passwordHash,
        hasPassword: true,
        authProvider: 'local',
        phone: spec.phone,
        role: spec.role,
        area: spec.area,
      });
    }
    userMap.set(spec.email, u);
    const hasWallet = await Wallet.exists({ userId: u._id });
    if (!hasWallet) {
      await Wallet.create({ userId: u._id, balancePkr: spec.walletBalance, isSimulated: true }).catch(() => {});
    }
  }

  const adminUser = userMap.get(normalizeEmail(env.demoAccounts.adminEmail));
  const verifiedProviderUser = userMap.get(normalizeEmail(env.demoAccounts.providerEmail));
  const pendingProviderUser = userMap.get(normalizeEmail(env.demoAccounts.pendingProviderEmail));

  if (verifiedProviderUser && !(await ProviderProfile.exists({ userId: verifiedProviderUser._id }))) {
    await ProviderProfile.create({
      userId: verifiedProviderUser._id,
      externalProviderId: 'DEMO-P001',
      providerName: 'Ahmed Raza',
      contactPhone: '0321-8891204',
      contactEmail: verifiedProviderUser.email,
      serviceId: 'S001',
      serviceName: 'AC Repair',
      category: 'Home Services',
      areasServed: ['DHA', 'Clifton', 'PECHS', 'Gulshan-e-Iqbal', 'Saddar'],
      yearsExperience: 9,
      ratingAvg: 0,
      reviewCount: 0,
      availability: normalizeProviderAvailability(null),
      verificationStatus: PROVIDER_STATUS.VERIFIED,
      reviewedBy: adminUser?._id || null,
      reviewedAt: new Date(),
      isDemoAccount: true,
    }).catch(() => {});
  }

  if (pendingProviderUser && !(await ProviderProfile.exists({ userId: pendingProviderUser._id }))) {
    await ProviderProfile.create({
      userId: pendingProviderUser._id,
      externalProviderId: 'DEMO-P003',
      providerName: 'Sana Raza',
      contactPhone: '0312-9045112',
      contactEmail: pendingProviderUser.email,
      serviceId: 'S008',
      serviceName: 'Lab Test at Home',
      category: 'Health',
      areasServed: ['Gulistan-e-Johar', 'Gulshan-e-Iqbal', 'FB Area', 'DHA'],
      yearsExperience: 6,
      ratingAvg: 0,
      reviewCount: 0,
      availability: normalizeProviderAvailability(null),
      verificationStatus: PROVIDER_STATUS.PENDING,
      isDemoAccount: true,
    }).catch(() => {});
  }
}

// ============================================================================
// Repository Methods (MongoDB primary, explicit dev preview store fallback)
// ============================================================================

export async function findUserByEmail(email, includePasswordHash = false) {
  const normalized = normalizeEmail(email);
  if (isMongoActive()) {
    const q = User.findOne({ email: normalized });
    if (includePasswordHash) q.select('+passwordHash');
    return q.lean();
  }
  const user = mem.users.find((u) => u.email === normalized);
  if (!user) return null;
  const copy = clone(user);
  if (!includePasswordHash) delete copy.passwordHash;
  return copy;
}

export async function findUserById(id) {
  if (!id) return null;
  if (isMongoActive()) {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    return User.findById(id).lean();
  }
  const user = mem.users.find((u) => String(u._id) === String(id));
  if (!user) return null;
  const copy = clone(user);
  delete copy.passwordHash;
  return copy;
}

export async function createUserAccount({
  fullName,
  email,
  passwordHash,
  phone,
  role,
  area,
  preferredLanguage,
}) {
  const normalized = normalizeEmail(email);
  if (isMongoActive()) {
    const existing = await User.findOne({ email: normalized });
    if (existing) {
      throw new AppError('An account with this email already exists.', 409, 'EMAIL_EXISTS');
    }
    const created = await User.create({
      fullName,
      email: normalized,
      passwordHash,
      phone,
      role,
      area: area || 'DHA',
      preferredLanguage: preferredLanguage || 'English',
    });
    await Wallet.create({ userId: created._id, balancePkr: role === ROLES.CUSTOMER ? 5000 : 0, isSimulated: true });
    return created.toObject();
  }

  if (mem.users.some((u) => u.email === normalized)) {
    throw new AppError('An account with this email already exists.', 409, 'EMAIL_EXISTS');
  }
  const now = new Date().toISOString();
  const user = {
    _id: genId(),
    fullName,
    email: normalized,
    passwordHash,
    phone: phone || '',
    role,
    area: area || 'DHA',
    city: 'Karachi',
    preferredLanguage: preferredLanguage || 'English',
    createdAt: now,
  };
  mem.users.push(user);
  const initialBalance = role === ROLES.CUSTOMER ? 5000 : 0;
  const wallet = {
    _id: genId(),
    userId: user._id,
    balancePkr: initialBalance,
    isSimulated: true,
    createdAt: now,
  };
  mem.wallets.push(wallet);
  if (initialBalance > 0) {
    mem.walletTransactions.push({
      _id: genId(),
      walletId: wallet._id,
      userId: user._id,
      type: 'TopUp',
      amountPkr: initialBalance,
      balanceAfterPkr: initialBalance,
      referenceId: `WELCOME-${user._id.slice(-6).toUpperCase()}`,
      description: 'Simulated welcome Sahulat Wallet credit',
      isSimulated: true,
      createdAt: now,
    });
  }
  const safe = clone(user);
  delete safe.passwordHash;
  return safe;
}

export async function listServices({ search = '', category = '', area = '' } = {}) {
  let services;
  let verifiedProviders;
  if (isMongoActive()) {
    services = await Service.find().sort({ isPriorityCategory: -1, serviceId: 1 }).lean();
    verifiedProviders = await ProviderProfile.find({ verificationStatus: PROVIDER_STATUS.VERIFIED }).lean();
  } else {
    services = [...mem.services].sort((a, b) => Number(b.isPriorityCategory) - Number(a.isPriorityCategory));
    verifiedProviders = mem.providerProfiles.filter(
      (p) => p.verificationStatus === PROVIDER_STATUS.VERIFIED
    );
  }

  const normalizedSearch = search.trim().toLowerCase();
  const filtered = services.filter((svc) => {
    if (category && category !== 'All' && svc.category !== category) return false;
    if (
      normalizedSearch &&
      !svc.serviceName.toLowerCase().includes(normalizedSearch) &&
      !svc.category.toLowerCase().includes(normalizedSearch) &&
      !svc.description.toLowerCase().includes(normalizedSearch)
    ) {
      return false;
    }
    if (area && area !== 'All') {
      const hasAreaProvider = verifiedProviders.some(
        (p) => p.serviceId === svc.serviceId && p.areasServed.includes(area)
      );
      if (!hasAreaProvider) return false;
    }
    return true;
  });

  return filtered.map((svc) => {
    const matchingProviders = verifiedProviders.filter(
      (p) => p.serviceId === svc.serviceId && (!area || area === 'All' || p.areasServed.includes(area))
    );
    return {
      ...svc,
      verifiedProviderCount: matchingProviders.length,
    };
  });
}

export async function getServiceDetailWithProviders(serviceId, area = '') {
  let service;
  let providers;
  if (isMongoActive()) {
    service = await Service.findOne({ serviceId }).lean();
    if (!service) return null;
    providers = await ProviderProfile.find({
      serviceId,
      verificationStatus: PROVIDER_STATUS.VERIFIED,
      ...(area && area !== 'All' ? { areasServed: area } : {}),
    })
      .sort({ isDemoAccount: -1, ratingAvg: -1 })
      .lean();
  } else {
    service = mem.services.find((s) => s.serviceId === serviceId);
    if (!service) return null;
    providers = mem.providerProfiles
      .filter(
        (p) =>
          p.serviceId === serviceId &&
          p.verificationStatus === PROVIDER_STATUS.VERIFIED &&
          (!area || area === 'All' || p.areasServed.includes(area))
      )
      .sort((a, b) => Number(Boolean(b.isDemoAccount)) - Number(Boolean(a.isDemoAccount)) || b.ratingAvg - a.ratingAvg);
  }

  // Never include internal document fields in public/customer provider listing
  const safeProviders = providers.map((p) => ({
    id: String(p._id),
    userId: p.userId ? String(p.userId) : null,
    providerName: p.providerName,
    serviceId: p.serviceId,
    serviceName: p.serviceName,
    category: p.category,
    areasServed: p.areasServed,
    yearsExperience: p.yearsExperience,
    ratingAvg: Number(p.ratingAvg) || 0,
    reviewCount: Number(p.reviewCount) || 0,
    verificationStatus: p.verificationStatus,
    bio: p.bio || '',
    isVerified: p.verificationStatus === PROVIDER_STATUS.VERIFIED,
  }));

  return { service, verifiedProviders: safeProviders };
}

export async function listVerifiedProviders({ category = '', area = '', search = '' } = {}) {
  let providers;
  if (isMongoActive()) {
    providers = await ProviderProfile.find({ verificationStatus: PROVIDER_STATUS.VERIFIED })
      .sort({ isDemoAccount: -1, ratingAvg: -1 })
      .lean();
  } else {
    providers = mem.providerProfiles
      .filter((p) => p.verificationStatus === PROVIDER_STATUS.VERIFIED)
      .sort((a, b) => Number(Boolean(b.isDemoAccount)) - Number(Boolean(a.isDemoAccount)) || b.ratingAvg - a.ratingAvg);
  }

  const q = search.trim().toLowerCase();
  return providers
    .filter((p) => {
      if (category && category !== 'All' && p.category !== category) return false;
      if (area && area !== 'All' && !p.areasServed.includes(area)) return false;
      if (
        q &&
        !p.providerName.toLowerCase().includes(q) &&
        !p.serviceName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    })
    .map((p) => ({
      id: String(p._id),
      userId: p.userId ? String(p.userId) : null,
      providerName: p.providerName,
      serviceId: p.serviceId,
      serviceName: p.serviceName,
      category: p.category,
      areasServed: p.areasServed,
      yearsExperience: p.yearsExperience,
      ratingAvg: Number(p.ratingAvg) || 0,
      reviewCount: Number(p.reviewCount) || 0,
      verificationStatus: p.verificationStatus,
      isVerified: true,
      bio: p.bio || '',
    }));
}

export async function getProviderProfileByUserId(userId) {
  if (!userId) return null;
  if (isMongoActive()) {
    return ProviderProfile.findOne({ userId }).lean();
  }
  return clone(mem.providerProfiles.find((p) => String(p.userId) === String(userId)) || null);
}

export async function getProviderProfileById(profileId) {
  if (!profileId) return null;
  if (isMongoActive()) {
    if (!mongoose.Types.ObjectId.isValid(profileId)) return null;
    return ProviderProfile.findById(profileId).lean();
  }
  return clone(mem.providerProfiles.find((p) => String(p._id) === String(profileId)) || null);
}

export async function upsertProviderApplication({
  user,
  serviceId,
  areasServed,
  yearsExperience,
  contactPhone,
  bio,
  uploadedDocMeta,
}) {
  const svc = isMongoActive()
    ? await Service.findOne({ serviceId }).lean()
    : mem.services.find((s) => s.serviceId === serviceId);
  if (!svc) {
    throw new AppError('Selected service does not exist in catalogue.', 400, 'INVALID_SERVICE');
  }

  const normalizedAreas = Array.isArray(areasServed)
    ? areasServed.map((a) => String(a).trim()).filter(Boolean)
    : String(areasServed || '')
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);

  if (normalizedAreas.length === 0) {
    throw new AppError('Please select at least one Karachi area served.', 400, 'AREAS_REQUIRED');
  }

  if (isMongoActive()) {
    let profile = await ProviderProfile.findOne({ userId: user.id });
    if (profile) {
      profile.providerName = user.fullName;
      profile.contactPhone = contactPhone || user.phone || profile.contactPhone;
      profile.contactEmail = user.email;
      profile.serviceId = svc.serviceId;
      profile.serviceName = svc.serviceName;
      profile.category = svc.category;
      profile.areasServed = normalizedAreas;
      profile.yearsExperience = Number(yearsExperience) || 0;
      profile.bio = bio || profile.bio;
      if (uploadedDocMeta) {
        profile.documents.push(uploadedDocMeta);
      }
      if (profile.verificationStatus === PROVIDER_STATUS.REJECTED) {
        profile.verificationStatus = PROVIDER_STATUS.PENDING;
        profile.rejectionReason = '';
      }
      await profile.save();
      return profile.toObject();
    }
    profile = await ProviderProfile.create({
      userId: user.id,
      providerName: user.fullName,
      contactPhone: contactPhone || user.phone || '',
      contactEmail: user.email,
      serviceId: svc.serviceId,
      serviceName: svc.serviceName,
      category: svc.category,
      areasServed: normalizedAreas,
      yearsExperience: Number(yearsExperience) || 0,
      bio: bio || '',
      verificationStatus: PROVIDER_STATUS.PENDING,
      documents: uploadedDocMeta ? [uploadedDocMeta] : [],
    });
    return profile.toObject();
  }

  const idx = mem.providerProfiles.findIndex((p) => String(p.userId) === String(user.id));
  const now = new Date().toISOString();
  if (idx >= 0) {
    const existing = mem.providerProfiles[idx];
    const updated = {
      ...existing,
      providerName: user.fullName,
      contactPhone: contactPhone || user.phone || existing.contactPhone,
      contactEmail: user.email,
      serviceId: svc.serviceId,
      serviceName: svc.serviceName,
      category: svc.category,
      areasServed: normalizedAreas,
      yearsExperience: Number(yearsExperience) || 0,
      bio: bio ?? existing.bio,
      documents: uploadedDocMeta ? [...(existing.documents || []), uploadedDocMeta] : existing.documents || [],
      verificationStatus:
        existing.verificationStatus === PROVIDER_STATUS.REJECTED
          ? PROVIDER_STATUS.PENDING
          : existing.verificationStatus,
      rejectionReason:
        existing.verificationStatus === PROVIDER_STATUS.REJECTED ? '' : existing.rejectionReason,
      updatedAt: now,
    };
    mem.providerProfiles[idx] = updated;
    return clone(updated);
  }

  const created = {
    _id: genId(),
    userId: user.id,
    externalProviderId: `APP-${Date.now().toString().slice(-5)}`,
    providerName: user.fullName,
    contactPhone: contactPhone || user.phone || '',
    contactEmail: user.email,
    serviceId: svc.serviceId,
    serviceName: svc.serviceName,
    category: svc.category,
    areasServed: normalizedAreas,
    yearsExperience: Number(yearsExperience) || 0,
    ratingAvg: 0,
    reviewCount: 0,
    availability: normalizeProviderAvailability(null),
    verificationStatus: PROVIDER_STATUS.PENDING,
    rejectionReason: '',
    reviewedBy: null,
    reviewedAt: null,
    documents: uploadedDocMeta ? [uploadedDocMeta] : [],
    bio: bio || '',
    isDemoAccount: false,
    createdAt: now,
  };
  mem.providerProfiles.unshift(created);
  return clone(created);
}

export async function reviewProviderApplication({ profileId, adminUserId, decision, rejectionReason = '' }) {
  if (![PROVIDER_STATUS.VERIFIED, PROVIDER_STATUS.REJECTED].includes(decision)) {
    throw new AppError('Decision must be Verified or Rejected.', 400, 'INVALID_DECISION');
  }
  const cleanReason = typeof rejectionReason === 'string' ? rejectionReason.trim() : '';
  if (decision === PROVIDER_STATUS.REJECTED && !cleanReason) {
    throw new AppError('Rejection reason is required when rejecting a provider.', 400, 'REASON_REQUIRED');
  }

  if (isMongoActive()) {
    if (!mongoose.Types.ObjectId.isValid(profileId)) {
      throw new AppError('Provider profile not found.', 404, 'PROVIDER_NOT_FOUND');
    }
    const updated = await ProviderProfile.findByIdAndUpdate(
      profileId,
      {
        $set: {
          verificationStatus: decision,
          rejectionReason: decision === PROVIDER_STATUS.REJECTED ? cleanReason : '',
          reviewedBy: adminUserId,
          reviewedAt: new Date(),
        },
      },
      { new: true }
    ).lean();
    if (!updated) throw new AppError('Provider profile not found.', 404, 'PROVIDER_NOT_FOUND');
    return updated;
  }

  const idx = mem.providerProfiles.findIndex((p) => String(p._id) === String(profileId));
  if (idx < 0) throw new AppError('Provider profile not found.', 404, 'PROVIDER_NOT_FOUND');
  mem.providerProfiles[idx] = {
    ...mem.providerProfiles[idx],
    verificationStatus: decision,
    rejectionReason: decision === PROVIDER_STATUS.REJECTED ? cleanReason : '',
    reviewedBy: adminUserId,
    reviewedAt: new Date().toISOString(),
  };
  return clone(mem.providerProfiles[idx]);
}

async function generateNextTrackingNumber() {
  if (isMongoActive()) {
    const counter = await Counter.findByIdAndUpdate(
      'booking_2026',
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    );
    return formatTrackingNumber(counter.seq, 2026);
  }
  const next = (mem.counters.get('booking_2026') || 0) + 1;
  mem.counters.set('booking_2026', next);
  return formatTrackingNumber(next, 2026);
}

// Concurrency lock in preview store to prevent double-booking races on identical slot
const inFlightSlotLocks = new Set();

export async function createBookingRecord({
  customer,
  serviceId,
  providerProfileId,
  area,
  address,
  scheduledAt,
  timeSlot,
  notes,
}) {
  const svc = isMongoActive()
    ? await Service.findOne({ serviceId }).lean()
    : mem.services.find((s) => s.serviceId === serviceId);
  if (!svc) {
    throw new AppError('Selected service not found.', 404, 'SERVICE_NOT_FOUND');
  }

  const provider = await getProviderProfileById(providerProfileId);
  if (!provider) {
    throw new AppError('Selected provider profile not found.', 404, 'PROVIDER_NOT_FOUND');
  }
  if (provider.verificationStatus !== PROVIDER_STATUS.VERIFIED) {
    throw new AppError(
      'Bookings can only be created with Verified providers.',
      400,
      'PROVIDER_NOT_VERIFIED'
    );
  }
  if (provider.serviceId !== svc.serviceId) {
    throw new AppError('Selected provider does not offer this service.', 400, 'PROVIDER_SERVICE_MISMATCH');
  }
  if (!provider.areasServed.includes(area)) {
    throw new AppError(
      `Selected provider does not serve ${area}. Available areas: ${provider.areasServed.join(', ')}.`,
      400,
      'AREA_NOT_SERVED'
    );
  }

  const cleanTimeSlot = String(timeSlot || '').trim();
  if (!STANDARD_TIME_SLOTS.includes(cleanTimeSlot)) {
    throw new AppError('Please select a valid standard Karachi time slot.', 400, 'INVALID_TIME_SLOT');
  }

  const slotDateKey = toKarachiDateKey(scheduledAt);
  const configuredSlots = getConfiguredSlotsForDate(provider, slotDateKey);
  if (!configuredSlots.includes(cleanTimeSlot)) {
    throw new AppError(
      `Selected provider is unavailable on ${slotDateKey} during ${cleanTimeSlot} (${KARACHI_TIMEZONE}).`,
      409,
      'SLOT_UNAVAILABLE'
    );
  }

  // Server-validated quoted price: deterministic baseline inside official min..max PKR range
  const serverQuotedPrice = Math.round((svc.minPricePkr + svc.maxPricePkr) / 2 / 50) * 50;
  const now = new Date().toISOString();
  const slotLockKey = `${String(provider._id)}::${slotDateKey}::${cleanTimeSlot}`;

  const activeStatuses = [
    BOOKING_STATUS.REQUESTED,
    BOOKING_STATUS.ACCEPTED,
    BOOKING_STATUS.ON_THE_WAY,
    BOOKING_STATUS.IN_PROGRESS,
  ];

  if (isMongoActive()) {
    const conflict = await Booking.findOne({
      providerProfileId: provider._id,
      slotDateKey,
      timeSlot: cleanTimeSlot,
      status: { $in: activeStatuses },
    }).lean();
    if (conflict) {
      throw new AppError(
        'This provider already has an active booking in the selected date and time slot.',
        409,
        'SLOT_CONFLICT'
      );
    }

    const trackingNumber = await generateNextTrackingNumber();
    const initialHistory = [
      {
        previousStatus: null,
        newStatus: BOOKING_STATUS.REQUESTED,
        actorId: String(customer.id),
        actorRole: ROLES.CUSTOMER,
        timestamp: now,
        reason: 'Booking created by customer',
      },
    ];

    try {
      const created = await Booking.create({
        trackingNumber,
        customerId: customer.id,
        customerName: customer.fullName,
        providerProfileId: String(provider._id),
        providerUserId: provider.userId ? String(provider.userId) : null,
        providerName: provider.providerName,
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        category: svc.category,
        area,
        address: String(address || '').trim(),
        scheduledAt: new Date(scheduledAt).toISOString(),
        slotDateKey,
        timeSlot: cleanTimeSlot,
        notes: String(notes || '').trim(),
        quotedPricePkr: serverQuotedPrice,
        cancellationFeePkr: 0,
        status: BOOKING_STATUS.REQUESTED,
        paymentStatus: PAYMENT_STATUS.UNPAID,
        statusHistory: initialHistory,
      });
      return created.toObject();
    } catch (err) {
      if (err?.code === 11000 && (err?.keyPattern?.slotDateKey || err?.keyPattern?.timeSlot)) {
        throw new AppError(
          'This time slot was just booked by another customer. Please pick a different slot.',
          409,
          'SLOT_CONFLICT'
        );
      }
      throw err;
    }
  }

  if (inFlightSlotLocks.has(slotLockKey)) {
    throw new AppError(
      'This time slot is currently being reserved. Please pick another slot.',
      409,
      'SLOT_CONFLICT'
    );
  }
  inFlightSlotLocks.add(slotLockKey);

  try {
    const conflict = mem.bookings.find(
      (b) =>
        String(b.providerProfileId) === String(provider._id) &&
        (b.slotDateKey || toKarachiDateKey(b.scheduledAt)) === slotDateKey &&
        b.timeSlot === cleanTimeSlot &&
        activeStatuses.includes(b.status)
    );
    if (conflict) {
      throw new AppError(
        'This provider already has an active booking in the selected date and time slot.',
        409,
        'SLOT_CONFLICT'
      );
    }

    const trackingNumber = await generateNextTrackingNumber();
    const initialHistory = [
      {
        previousStatus: null,
        newStatus: BOOKING_STATUS.REQUESTED,
        actorId: String(customer.id),
        actorRole: ROLES.CUSTOMER,
        timestamp: now,
        reason: 'Booking created by customer',
      },
    ];

    const record = {
      _id: genId(),
      trackingNumber,
      customerId: customer.id,
      customerName: customer.fullName,
      providerProfileId: String(provider._id),
      providerUserId: provider.userId ? String(provider.userId) : null,
      providerName: provider.providerName,
      serviceId: svc.serviceId,
      serviceName: svc.serviceName,
      category: svc.category,
      area,
      address: String(address || '').trim(),
      scheduledAt: new Date(scheduledAt).toISOString(),
      slotDateKey,
      timeSlot: cleanTimeSlot,
      notes: String(notes || '').trim(),
      quotedPricePkr: serverQuotedPrice,
      cancellationFeePkr: 0,
      status: BOOKING_STATUS.REQUESTED,
      paymentStatus: PAYMENT_STATUS.UNPAID,
      statusHistory: initialHistory,
      createdAt: now,
      updatedAt: now,
    };
    mem.bookings.unshift(record);
    return clone(record);
  } finally {
    inFlightSlotLocks.delete(slotLockKey);
  }
}

export async function getBookingById(bookingId) {
  if (!bookingId) return null;
  if (isMongoActive()) {
    if (!mongoose.Types.ObjectId.isValid(bookingId)) return null;
    return Booking.findById(bookingId).lean();
  }
  return clone(mem.bookings.find((b) => String(b._id) === String(bookingId)) || null);
}

export async function getBookingByTrackingNumber(trackingNumber) {
  if (!trackingNumber) return null;
  const normalized = String(trackingNumber).trim().toUpperCase();
  if (isMongoActive()) {
    return Booking.findOne({ trackingNumber: normalized }).lean();
  }
  return clone(mem.bookings.find((b) => b.trackingNumber === normalized) || null);
}

export async function listBookingsForUser(user, { status = '', search = '', category = '', area = '' } = {}) {
  let bookings;
  if (isMongoActive()) {
    const query = {};
    if (user.role === ROLES.CUSTOMER) {
      query.customerId = user.id;
    } else if (user.role === ROLES.PROVIDER) {
      const profile = await getProviderProfileByUserId(user.id);
      if (!profile) return [];
      query.$or = [{ providerUserId: user.id }, { providerProfileId: profile._id }];
    }
    if (status && status !== 'All') query.status = status;
    if (category && category !== 'All') query.category = category;
    if (area && area !== 'All') query.area = area;
    bookings = await Booking.find(query).sort({ createdAt: -1 }).lean();
  } else {
    let providerProfileId = null;
    if (user.role === ROLES.PROVIDER) {
      const profile = await getProviderProfileByUserId(user.id);
      if (!profile) return [];
      providerProfileId = String(profile._id);
    }
    bookings = mem.bookings
      .filter((b) => {
        if (user.role === ROLES.CUSTOMER && String(b.customerId) !== String(user.id)) return false;
        if (
          user.role === ROLES.PROVIDER &&
          String(b.providerUserId) !== String(user.id) &&
          String(b.providerProfileId) !== providerProfileId
        ) {
          return false;
        }
        if (status && status !== 'All' && b.status !== status) return false;
        if (category && category !== 'All' && b.category !== category) return false;
        if (area && area !== 'All' && b.area !== area) return false;
        return true;
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  const q = search.trim().toLowerCase();
  const filtered = q
    ? bookings.filter(
        (b) =>
          b.trackingNumber.toLowerCase().includes(q) ||
          b.serviceName.toLowerCase().includes(q) ||
          b.providerName.toLowerCase().includes(q) ||
          b.customerName.toLowerCase().includes(q) ||
          b.area.toLowerCase().includes(q)
      )
    : bookings;

  return clone(filtered);
}

/**
 * Concurrency-safe atomic booking transition:
 * Uses conditional expected current status check (`_id` + `status === currentStatus`)
 * and appends immutable statusHistory entry without replacing existing history.
 */
export async function transitionBookingAtomic({ bookingId, actor, nextStatus, reason = '' }) {
  const existing = await getBookingById(bookingId);
  if (!existing) {
    throw new AppError('Booking not found.', 404, 'BOOKING_NOT_FOUND');
  }

  let providerVerified = false;
  if (actor.role === ROLES.PROVIDER) {
    const profile = await getProviderProfileByUserId(actor.id);
    providerVerified = Boolean(profile && profile.verificationStatus === PROVIDER_STATUS.VERIFIED);
    if (
      profile &&
      String(existing.providerProfileId) === String(profile._id) &&
      !existing.providerUserId
    ) {
      existing.providerUserId = actor.id;
    }
  }

  const evaluation = evaluateBookingTransition({
    booking: existing,
    nextStatus,
    actorId: actor.id,
    actorRole: actor.role,
    providerVerified,
    reason,
  });

  assertStorageModeAllowed();

  const shouldRefund =
    evaluation.newStatus === BOOKING_STATUS.CANCELLED &&
    existing.paymentStatus === PAYMENT_STATUS.PAID;

  if (isMongoActive()) {
    if (!shouldRefund) {
      const updated = await Booking.findOneAndUpdate(
        { _id: bookingId, status: evaluation.previousStatus },
        {
          $set: {
            status: evaluation.newStatus,
            cancellationFeePkr:
              evaluation.cancellationFeePkr > 0
                ? evaluation.cancellationFeePkr
                : existing.cancellationFeePkr || 0,
          },
          $push: { statusHistory: evaluation.historyEntry },
        },
        { new: true }
      ).lean();

      if (!updated) {
        throw new AppError(
          'Concurrent booking update detected. Please refresh and retry.',
          409,
          'CONCURRENT_BOOKING_CONFLICT'
        );
      }
      return { booking: updated, transition: { ...evaluation, refundAmountPkr: 0 } };
    }

    const session = await mongoose.startSession();
    try {
      let result = null;
      await session.withTransaction(async () => {
        const payment = await Payment.findOneAndUpdate(
          { bookingId, status: 'Succeeded' },
          { $set: { status: 'Refunded' } },
          { new: true, session }
        );
        const refundAmountPkr = payment
          ? Math.max(0, payment.amountPkr - (evaluation.cancellationFeePkr || 0))
          : 0;

        const updated = await Booking.findOneAndUpdate(
          { _id: bookingId, status: evaluation.previousStatus },
          {
            $set: {
              status: evaluation.newStatus,
              paymentStatus: payment ? PAYMENT_STATUS.REFUNDED : existing.paymentStatus,
              cancellationFeePkr:
                evaluation.cancellationFeePkr > 0
                  ? evaluation.cancellationFeePkr
                  : existing.cancellationFeePkr || 0,
            },
            $push: { statusHistory: evaluation.historyEntry },
          },
          { new: true, session }
        );

        if (!updated) {
          throw new AppError(
            'Concurrent booking update detected. Please refresh and retry.',
            409,
            'CONCURRENT_BOOKING_CONFLICT'
          );
        }

        if (refundAmountPkr > 0) {
          const creditedWallet = await Wallet.findOneAndUpdate(
            { userId: existing.customerId },
            { $inc: { balancePkr: refundAmountPkr }, $setOnInsert: { isSimulated: true } },
            { new: true, upsert: true, session }
          );

          await WalletTransaction.create(
            [
              {
                walletId: creditedWallet._id,
                userId: existing.customerId,
                type: 'Refund',
                amountPkr: refundAmountPkr,
                balanceAfterPkr: creditedWallet.balancePkr,
                referenceId: existing.trackingNumber,
                description: `Refund for cancelled ${existing.serviceName} (${existing.trackingNumber})${
                  evaluation.cancellationFeePkr > 0
                    ? ` after PKR ${evaluation.cancellationFeePkr} late fee`
                    : ''
                }`,
                isSimulated: true,
              },
            ],
            { session }
          );
        }

        result = {
          booking: updated.toObject(),
          transition: { ...evaluation, refundAmountPkr },
        };
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  const idx = mem.bookings.findIndex(
    (b) => String(b._id) === String(bookingId) && b.status === evaluation.previousStatus
  );
  if (idx < 0) {
    throw new AppError(
      'Concurrent booking update detected. Please refresh and retry.',
      409,
      'CONCURRENT_BOOKING_CONFLICT'
    );
  }

  const current = mem.bookings[idx];
  let refundAmountPkr = 0;
  let nextPaymentStatus = current.paymentStatus;

  if (shouldRefund) {
    const payIdx = mem.payments.findIndex(
      (p) => String(p.bookingId) === String(bookingId) && p.status === 'Succeeded'
    );
    if (payIdx >= 0) {
      const payment = mem.payments[payIdx];
      refundAmountPkr = Math.max(0, payment.amountPkr - (evaluation.cancellationFeePkr || 0));
      mem.payments[payIdx] = { ...payment, status: 'Refunded' };
      nextPaymentStatus = PAYMENT_STATUS.REFUNDED;

      if (refundAmountPkr > 0) {
        await getOrCreateWallet(current.customerId);
        const wIdx = mem.wallets.findIndex((w) => String(w.userId) === String(current.customerId));
        const newBal = mem.wallets[wIdx].balancePkr + refundAmountPkr;
        mem.wallets[wIdx] = { ...mem.wallets[wIdx], balancePkr: newBal };
        mem.walletTransactions.unshift({
          _id: genId(),
          walletId: mem.wallets[wIdx]._id,
          userId: current.customerId,
          type: 'Refund',
          amountPkr: refundAmountPkr,
          balanceAfterPkr: newBal,
          referenceId: current.trackingNumber,
          description: `Refund for cancelled ${current.serviceName} (${current.trackingNumber})${
            evaluation.cancellationFeePkr > 0
              ? ` after PKR ${evaluation.cancellationFeePkr} late fee`
              : ''
          }`,
          isSimulated: true,
          createdAt: evaluation.historyEntry.timestamp,
        });
      }
    }
  }

  const updated = {
    ...current,
    status: evaluation.newStatus,
    paymentStatus: nextPaymentStatus,
    cancellationFeePkr:
      evaluation.cancellationFeePkr > 0
        ? evaluation.cancellationFeePkr
        : current.cancellationFeePkr || 0,
    statusHistory: [...current.statusHistory, evaluation.historyEntry],
    updatedAt: evaluation.historyEntry.timestamp,
  };
  mem.bookings[idx] = updated;
  return { booking: clone(updated), transition: { ...evaluation, refundAmountPkr } };
}

export async function getOrCreateWallet(userId) {
  if (isMongoActive()) {
    let wallet = await Wallet.findOne({ userId }).lean();
    if (!wallet) {
      wallet = (await Wallet.create({ userId, balancePkr: 0, isSimulated: true })).toObject();
    }
    const transactions = await WalletTransaction.find({ userId })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return { wallet, transactions };
  }

  let wallet = mem.wallets.find((w) => String(w.userId) === String(userId));
  if (!wallet) {
    wallet = {
      _id: genId(),
      userId,
      balancePkr: 0,
      isSimulated: true,
      createdAt: new Date().toISOString(),
    };
    mem.wallets.push(wallet);
  }
  const transactions = mem.walletTransactions
    .filter((t) => String(t.userId) === String(userId))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  return { wallet: clone(wallet), transactions: clone(transactions) };
}

export async function topUpWalletAtomic({ userId, amountPkr }) {
  const validAmount = validatePositiveIntegerPkr(amountPkr, 'Top-up amount');
  const now = new Date().toISOString();
  const refId = `TOPUP-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  if (isMongoActive()) {
    const wallet = await Wallet.findOneAndUpdate(
      { userId },
      { $inc: { balancePkr: validAmount }, $setOnInsert: { isSimulated: true } },
      { new: true, upsert: true }
    ).lean();
    const tx = await WalletTransaction.create({
      walletId: wallet._id,
      userId,
      type: 'TopUp',
      amountPkr: validAmount,
      balanceAfterPkr: wallet.balancePkr,
      referenceId: refId,
      description: `Simulated Sahulat Wallet top-up (+PKR ${validAmount})`,
      isSimulated: true,
    });
    return { wallet, transaction: tx.toObject() };
  }

  await getOrCreateWallet(userId);
  const idx = mem.wallets.findIndex((w) => String(w.userId) === String(userId));
  const newBalance = mem.wallets[idx].balancePkr + validAmount;
  mem.wallets[idx] = { ...mem.wallets[idx], balancePkr: newBalance };
  const tx = {
    _id: genId(),
    walletId: mem.wallets[idx]._id,
    userId,
    type: 'TopUp',
    amountPkr: validAmount,
    balanceAfterPkr: newBalance,
    referenceId: refId,
    description: `Simulated Sahulat Wallet top-up (+PKR ${validAmount})`,
    isSimulated: true,
    createdAt: now,
  };
  mem.walletTransactions.unshift(tx);
  return { wallet: clone(mem.wallets[idx]), transaction: clone(tx) };
}

// Per-customer-idempotency-key mutex in memory store to eliminate race windows on concurrent identical/conflicting POSTs
const inFlightPayments = new Set();

export async function payBookingWithWalletIdempotent({ bookingId, customerId, idempotencyKey }) {
  const cleanKey = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
  if (!cleanKey || cleanKey.length < 8) {
    throw new AppError(
      'A unique Idempotency-Key (min 8 chars) is required for wallet payments.',
      400,
      'IDEMPOTENCY_KEY_REQUIRED'
    );
  }

  const booking = await getBookingById(bookingId);
  if (!booking) {
    throw new AppError('Booking not found.', 404, 'BOOKING_NOT_FOUND');
  }
  if (String(booking.customerId) !== String(customerId)) {
    throw new AppError('Only the booking owner can pay for this booking.', 403, 'FORBIDDEN');
  }

  // Server ALWAYS derives payment amount from booking.quotedPricePkr (never trusts frontend amount)
  const amountPkr = booking.quotedPricePkr;
  const fingerprint = buildPaymentPayloadFingerprint({
    bookingId: booking._id,
    customerId,
    amountPkr,
    method: 'Sahulat Wallet',
  });

  if (isMongoActive()) {
    const existingByKey = await Payment.findOne({ customerId, idempotencyKey: cleanKey }).lean();
    if (existingByKey) {
      if (existingByKey.payloadFingerprint !== fingerprint) {
        throw new AppError(
          'Idempotency-Key cannot be reused with different booking/payment details.',
          409,
          'IDEMPOTENCY_CONFLICT'
        );
      }
      const { wallet } = await getOrCreateWallet(customerId);
      return { payment: existingByKey, booking, wallet, idempotentReplay: true };
    }

    assertBookingPayable(booking, customerId);

    const session = await mongoose.startSession();
    try {
      let resultPayload = null;
      await session.withTransaction(async () => {
        const debitedWallet = await Wallet.findOneAndUpdate(
          { userId: customerId, balancePkr: { $gte: amountPkr } },
          { $inc: { balancePkr: -amountPkr } },
          { new: true, session }
        );
        if (!debitedWallet) {
          const currentWallet = await Wallet.findOne({ userId: customerId }).session(session);
          assertSufficientBalance(currentWallet?.balancePkr || 0, amountPkr);
        }

        const updatedBooking = await Booking.findOneAndUpdate(
          { _id: booking._id, paymentStatus: PAYMENT_STATUS.UNPAID, status: { $ne: BOOKING_STATUS.CANCELLED } },
          { $set: { paymentStatus: PAYMENT_STATUS.PAID } },
          { new: true, session }
        );
        if (!updatedBooking) {
          throw new AppError('Booking already paid or cancelled concurrently.', 409, 'PAYMENT_CONFLICT');
        }

        const receiptNumber = `WLT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        const [paymentDoc] = await Payment.create(
          [
            {
              receiptNumber,
              bookingId: booking._id,
              trackingNumber: booking.trackingNumber,
              customerId,
              providerProfileId: booking.providerProfileId,
              providerUserId: booking.providerUserId,
              amountPkr,
              method: 'Sahulat Wallet',
              status: 'Succeeded',
              idempotencyKey: cleanKey,
              payloadFingerprint: fingerprint,
              isSimulated: true,
              paidAt: new Date(),
            },
          ],
          { session }
        );

        await WalletTransaction.create(
          [
            {
              walletId: debitedWallet._id,
              userId: customerId,
              type: 'Payment',
              amountPkr,
              balanceAfterPkr: debitedWallet.balancePkr,
              referenceId: booking.trackingNumber,
              description: `Paid ${booking.serviceName} (${booking.trackingNumber})`,
              isSimulated: true,
            },
          ],
          { session }
        );

        resultPayload = {
          payment: paymentDoc.toObject(),
          booking: updatedBooking.toObject(),
          wallet: debitedWallet.toObject(),
          idempotentReplay: false,
        };
      });
      return resultPayload;
    } catch (err) {
      // Handle standalone MongoDB without replica set gracefully via atomic conditional operations
      if (err?.code === 11000) {
        const replay = await Payment.findOne({ customerId, idempotencyKey: cleanKey }).lean();
        if (replay && replay.payloadFingerprint === fingerprint) {
          const { wallet } = await getOrCreateWallet(customerId);
          return { payment: replay, booking, wallet, idempotentReplay: true };
        }
        throw new AppError('Duplicate payment rejected.', 409, 'PAYMENT_CONFLICT');
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }

  // Dev preview store atomic + idempotent execution
  const lockKey = `${customerId}:${cleanKey}`;
  if (inFlightPayments.has(lockKey)) {
    throw new AppError('Payment with this Idempotency-Key is currently processing.', 409, 'PAYMENT_IN_FLIGHT');
  }
  inFlightPayments.add(lockKey);

  try {
    const existingByKey = mem.payments.find(
      (p) => String(p.customerId) === String(customerId) && p.idempotencyKey === cleanKey
    );
    if (existingByKey) {
      if (existingByKey.payloadFingerprint !== fingerprint) {
        throw new AppError(
          'Idempotency-Key cannot be reused with different booking or payment details.',
          409,
          'IDEMPOTENCY_CONFLICT'
        );
      }
      const { wallet } = await getOrCreateWallet(customerId);
      return {
        payment: clone(existingByKey),
        booking: clone(booking),
        wallet,
        idempotentReplay: true,
      };
    }

    assertBookingPayable(booking, customerId);

    const existingBookingPayment = mem.payments.find((p) => String(p.bookingId) === String(booking._id));
    if (existingBookingPayment) {
      throw new AppError('This booking already has a completed payment record.', 409, 'ALREADY_PAID');
    }

    await getOrCreateWallet(customerId);
    const walletIdx = mem.wallets.findIndex((w) => String(w.userId) === String(customerId));
    assertSufficientBalance(mem.wallets[walletIdx].balancePkr, amountPkr);

    const bookingIdx = mem.bookings.findIndex(
      (b) => String(b._id) === String(booking._id) && b.paymentStatus === PAYMENT_STATUS.UNPAID
    );
    if (bookingIdx < 0) {
      throw new AppError('Booking was already paid concurrently.', 409, 'ALREADY_PAID');
    }

    const now = new Date().toISOString();
    const newBalance = mem.wallets[walletIdx].balancePkr - amountPkr;
    mem.wallets[walletIdx] = { ...mem.wallets[walletIdx], balancePkr: newBalance };
    mem.bookings[bookingIdx] = {
      ...mem.bookings[bookingIdx],
      paymentStatus: PAYMENT_STATUS.PAID,
      updatedAt: now,
    };

    const payment = {
      _id: genId(),
      receiptNumber: `WLT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      bookingId: booking._id,
      trackingNumber: booking.trackingNumber,
      customerId,
      providerProfileId: booking.providerProfileId,
      providerUserId: booking.providerUserId,
      amountPkr,
      method: 'Sahulat Wallet',
      status: 'Succeeded',
      idempotencyKey: cleanKey,
      payloadFingerprint: fingerprint,
      isSimulated: true,
      paidAt: now,
      createdAt: now,
    };
    mem.payments.unshift(payment);

    mem.walletTransactions.unshift({
      _id: genId(),
      walletId: mem.wallets[walletIdx]._id,
      userId: customerId,
      type: 'Payment',
      amountPkr,
      balanceAfterPkr: newBalance,
      referenceId: booking.trackingNumber,
      description: `Paid ${booking.serviceName} (${booking.trackingNumber})`,
      isSimulated: true,
      createdAt: now,
    });

    return {
      payment: clone(payment),
      booking: clone(mem.bookings[bookingIdx]),
      wallet: clone(mem.wallets[walletIdx]),
      idempotentReplay: false,
    };
  } finally {
    inFlightPayments.delete(lockKey);
  }
}

export async function getPaymentByBookingId(bookingId) {
  if (!bookingId) return null;
  if (isMongoActive()) {
    if (!mongoose.Types.ObjectId.isValid(bookingId)) return null;
    return Payment.findOne({ bookingId }).lean();
  }
  return clone(mem.payments.find((p) => String(p.bookingId) === String(bookingId)) || null);
}

export async function createNotificationRecord({ userId, type, title, message, relatedEntityId = '', relatedRoute = '' }) {
  if (!userId) return null;
  if (isMongoActive()) {
    const doc = await Notification.create({
      userId,
      type,
      title,
      message,
      relatedEntityId: String(relatedEntityId),
      relatedRoute,
    });
    return doc.toObject();
  }
  const item = {
    _id: genId(),
    userId: String(userId),
    type,
    title,
    message,
    relatedEntityId: String(relatedEntityId),
    relatedRoute,
    isRead: false,
    readAt: null,
    createdAt: new Date().toISOString(),
  };
  mem.notifications.unshift(item);
  return clone(item);
}

export async function listNotificationsForUser(userId) {
  if (isMongoActive()) {
    const items = await Notification.find({ userId }).sort({ createdAt: -1 }).limit(50).lean();
    const unreadCount = await Notification.countDocuments({ userId, isRead: false });
    return { notifications: items, unreadCount };
  }
  const items = mem.notifications
    .filter((n) => String(n.userId) === String(userId))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const unreadCount = items.filter((n) => !n.isRead).length;
  return { notifications: clone(items.slice(0, 50)), unreadCount };
}

export async function markNotificationRead({ notificationId, userId }) {
  if (isMongoActive()) {
    if (!mongoose.Types.ObjectId.isValid(notificationId)) {
      throw new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND');
    }
    const existing = await Notification.findById(notificationId).lean();
    if (!existing) throw new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND');
    if (String(existing.userId) !== String(userId)) {
      throw new AppError('You do not own this notification.', 403, 'FORBIDDEN');
    }
    return Notification.findByIdAndUpdate(
      notificationId,
      { $set: { isRead: true, readAt: new Date() } },
      { new: true }
    ).lean();
  }

  const idx = mem.notifications.findIndex((n) => String(n._id) === String(notificationId));
  if (idx < 0) throw new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND');
  if (String(mem.notifications[idx].userId) !== String(userId)) {
    throw new AppError('You do not own this notification.', 403, 'FORBIDDEN');
  }
  mem.notifications[idx] = {
    ...mem.notifications[idx],
    isRead: true,
    readAt: new Date().toISOString(),
  };
  return clone(mem.notifications[idx]);
}

export async function markAllNotificationsRead(userId) {
  if (isMongoActive()) {
    await Notification.updateMany({ userId, isRead: false }, { $set: { isRead: true, readAt: new Date() } });
    return { ok: true };
  }
  const now = new Date().toISOString();
  mem.notifications = mem.notifications.map((n) =>
    String(n.userId) === String(userId) && !n.isRead ? { ...n, isRead: true, readAt: now } : n
  );
  return { ok: true };
}

export async function getProviderEarningsSummary(providerUserId) {
  const profile = await getProviderProfileByUserId(providerUserId);
  if (!profile) {
    return { totalEarningsPkr: 0, paidJobsCount: 0, payments: [] };
  }
  if (isMongoActive()) {
    const payments = await Payment.find({
      $or: [{ providerUserId }, { providerProfileId: profile._id }],
      status: 'Succeeded',
    })
      .sort({ paidAt: -1 })
      .lean();
    const totalEarningsPkr = payments.reduce((sum, p) => sum + p.amountPkr, 0);
    return { totalEarningsPkr, paidJobsCount: payments.length, payments };
  }

  const payments = mem.payments.filter(
    (p) =>
      p.status === 'Succeeded' &&
      (String(p.providerUserId) === String(providerUserId) ||
        String(p.providerProfileId) === String(profile._id))
  );
  const totalEarningsPkr = payments.reduce((sum, p) => sum + p.amountPkr, 0);
  return {
    totalEarningsPkr,
    paidJobsCount: payments.length,
    payments: clone(payments),
  };
}

// ============================================================================
// Admin Real Aggregation Queries
// ============================================================================

export async function getAdminAnalyticsOverview({ includeHistorical = true } = {}) {
  if (isMongoActive()) {
    const [
      liveBookingsCount,
      liveStatusAgg,
      liveCategoryAgg,
      liveAreaAgg,
      liveRevenueAgg,
      histBookingsCount,
      histStatusAgg,
      histCategoryAgg,
      histAreaAgg,
      histRevenueAgg,
      verifiedProviders,
      pendingProviders,
      rejectedProviders,
      usersCount,
    ] = await Promise.all([
      Booking.countDocuments(),
      Booking.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Booking.aggregate([{ $group: { _id: '$category', count: { $sum: 1 } } }]),
      Booking.aggregate([{ $group: { _id: '$area', count: { $sum: 1 } } }]),
      Payment.aggregate([
        { $match: { status: 'Succeeded' } },
        { $group: { _id: null, total: { $sum: '$amountPkr' }, count: { $sum: 1 } } },
      ]),
      includeHistorical ? HistoricalRecord.countDocuments({ recordType: 'booking' }) : 0,
      includeHistorical
        ? HistoricalRecord.aggregate([
            { $match: { recordType: 'booking' } },
            { $group: { _id: '$legacyStatus', count: { $sum: 1 } } },
          ])
        : [],
      includeHistorical
        ? HistoricalRecord.aggregate([
            { $match: { recordType: 'booking' } },
            { $group: { _id: '$category', count: { $sum: 1 } } },
          ])
        : [],
      includeHistorical
        ? HistoricalRecord.aggregate([
            { $match: { recordType: 'booking' } },
            { $group: { _id: '$area', count: { $sum: 1 } } },
          ])
        : [],
      includeHistorical
        ? HistoricalRecord.aggregate([
            { $match: { recordType: 'payment', isFlaggedFraud: false } },
            { $group: { _id: null, total: { $sum: '$amountPkr' }, count: { $sum: 1 } } },
          ])
        : [],
      ProviderProfile.countDocuments({ verificationStatus: PROVIDER_STATUS.VERIFIED }),
      ProviderProfile.countDocuments({ verificationStatus: PROVIDER_STATUS.PENDING }),
      ProviderProfile.countDocuments({ verificationStatus: PROVIDER_STATUS.REJECTED }),
      User.countDocuments(),
    ]);

    const mergeCounts = (a, b) => {
      const map = new Map();
      for (const row of [...a, ...b]) {
        if (!row._id) continue;
        map.set(row._id, (map.get(row._id) || 0) + row.count);
      }
      return Array.from(map.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((x, y) => y.count - x.count);
    };

    const liveRev = liveRevenueAgg[0]?.total || 0;
    const histRev = histRevenueAgg[0]?.total || 0;

    return {
      summary: {
        totalBookings: liveBookingsCount + histBookingsCount,
        liveBookingsCount,
        historicalBookingsCount: histBookingsCount,
        simulatedRevenuePkr: liveRev + histRev,
        liveRevenuePkr: liveRev,
        historicalRevenuePkr: histRev,
        verifiedProvidersCount: verifiedProviders,
        pendingProvidersCount: pendingProviders,
        rejectedProvidersCount: rejectedProviders,
        registeredUsersCount: usersCount,
      },
      bookingsByStatus: mergeCounts(liveStatusAgg, histStatusAgg),
      liveBookingsByStatus: mergeCounts(liveStatusAgg, []),
      bookingsByCategory: mergeCounts(liveCategoryAgg, histCategoryAgg),
      bookingsByArea: mergeCounts(liveAreaAgg, histAreaAgg),
    };
  }

  // Real computation over live + historical records in preview store
  const statusMap = new Map();
  const liveStatusMap = new Map();
  const categoryMap = new Map();
  const areaMap = new Map();

  for (const b of mem.bookings) {
    statusMap.set(b.status, (statusMap.get(b.status) || 0) + 1);
    liveStatusMap.set(b.status, (liveStatusMap.get(b.status) || 0) + 1);
    categoryMap.set(b.category, (categoryMap.get(b.category) || 0) + 1);
    areaMap.set(b.area, (areaMap.get(b.area) || 0) + 1);
  }

  if (includeHistorical) {
    for (const h of mem.historicalBookings) {
      statusMap.set(h.legacyStatus, (statusMap.get(h.legacyStatus) || 0) + 1);
      categoryMap.set(h.category, (categoryMap.get(h.category) || 0) + 1);
      areaMap.set(h.area, (areaMap.get(h.area) || 0) + 1);
    }
  }

  const liveRev = mem.payments
    .filter((p) => p.status === 'Succeeded')
    .reduce((sum, p) => sum + p.amountPkr, 0);
  const histRev = includeHistorical
    ? mem.historicalPayments
        .filter((p) => !p.isFlaggedFraud)
        .reduce((sum, p) => sum + p.amountPkr, 0)
    : 0;

  const toList = (map) =>
    Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

  const verifiedCount = mem.providerProfiles.filter(
    (p) => p.verificationStatus === PROVIDER_STATUS.VERIFIED
  ).length;
  const pendingCount = mem.providerProfiles.filter(
    (p) => p.verificationStatus === PROVIDER_STATUS.PENDING
  ).length;
  const rejectedCount = mem.providerProfiles.filter(
    (p) => p.verificationStatus === PROVIDER_STATUS.REJECTED
  ).length;

  return {
    summary: {
      totalBookings: mem.bookings.length + (includeHistorical ? mem.historicalBookings.length : 0),
      liveBookingsCount: mem.bookings.length,
      historicalBookingsCount: includeHistorical ? mem.historicalBookings.length : 0,
      simulatedRevenuePkr: liveRev + histRev,
      liveRevenuePkr: liveRev,
      historicalRevenuePkr: histRev,
      verifiedProvidersCount: verifiedCount,
      pendingProvidersCount: pendingCount,
      rejectedProvidersCount: rejectedCount,
      registeredUsersCount: mem.users.length,
      csvCustomersDirectoryCount: mem.csvCustomersCount,
    },
    bookingsByStatus: toList(statusMap),
    liveBookingsByStatus: toList(liveStatusMap),
    bookingsByCategory: toList(categoryMap),
    bookingsByArea: toList(areaMap),
  };
}

export async function adminListProviders({ status = '', search = '', page = 1, limit = 20 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);

  if (isMongoActive()) {
    const query = {};
    if (status && status !== 'All') query.verificationStatus = status;
    if (search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [{ providerName: rx }, { serviceName: rx }, { category: rx }];
    }
    const [total, items] = await Promise.all([
      ProviderProfile.countDocuments(query),
      ProviderProfile.find(query)
        .sort({ verificationStatus: 1, createdAt: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean(),
    ]);
    return { total, page: safePage, limit: safeLimit, items };
  }

  const q = search.trim().toLowerCase();
  const filtered = mem.providerProfiles
    .filter((p) => {
      if (status && status !== 'All' && p.verificationStatus !== status) return false;
      if (
        q &&
        !p.providerName.toLowerCase().includes(q) &&
        !p.serviceName.toLowerCase().includes(q) &&
        !p.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const rank = { Pending: 0, Rejected: 1, Verified: 2 };
      const rDiff = (rank[a.verificationStatus] ?? 3) - (rank[b.verificationStatus] ?? 3);
      if (rDiff !== 0) return rDiff;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });

  const start = (safePage - 1) * safeLimit;
  return {
    total: filtered.length,
    page: safePage,
    limit: safeLimit,
    items: clone(filtered.slice(start, start + safeLimit)),
  };
}

export async function adminListUsers({ role = '', search = '', page = 1, limit = 20 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);

  if (isMongoActive()) {
    const query = {};
    if (role && role !== 'All') query.role = role;
    if (search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [{ fullName: rx }, { email: rx }, { area: rx }];
    }
    const [total, items] = await Promise.all([
      User.countDocuments(query),
      User.find(query)
        .sort({ createdAt: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean(),
    ]);
    return { total, page: safePage, limit: safeLimit, items };
  }

  const q = search.trim().toLowerCase();
  const filtered = mem.users
    .filter((u) => {
      if (role && role !== 'All' && u.role !== role) return false;
      if (
        q &&
        !u.fullName.toLowerCase().includes(q) &&
        !u.email.toLowerCase().includes(q) &&
        !(u.area || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    })
    .map((u) => {
      const copy = clone(u);
      delete copy.passwordHash;
      return copy;
    });

  const start = (safePage - 1) * safeLimit;
  return {
    total: filtered.length,
    page: safePage,
    limit: safeLimit,
    items: filtered.slice(start, start + safeLimit),
  };
}

export async function adminListBookings({ status = '', category = '', area = '', search = '', page = 1, limit = 20 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);

  const all = await listBookingsForUser({ role: ROLES.ADMIN }, { status, category, area, search });
  const start = (safePage - 1) * safeLimit;
  return {
    total: all.length,
    page: safePage,
    limit: safeLimit,
    items: all.slice(start, start + safeLimit),
  };
}

export async function adminListPayments({ search = '', page = 1, limit = 20 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);

  if (isMongoActive()) {
    const query = {};
    if (search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [{ trackingNumber: rx }, { receiptNumber: rx }];
    }
    const [total, items] = await Promise.all([
      Payment.countDocuments(query),
      Payment.find(query)
        .sort({ paidAt: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean(),
    ]);
    return { total, page: safePage, limit: safeLimit, items };
  }

  const q = search.trim().toLowerCase();
  const filtered = mem.payments
    .filter(
      (p) =>
        !q ||
        p.trackingNumber.toLowerCase().includes(q) ||
        p.receiptNumber.toLowerCase().includes(q)
    )
    .sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt));

  const start = (safePage - 1) * safeLimit;
  return {
    total: filtered.length,
    page: safePage,
    limit: safeLimit,
    items: clone(filtered.slice(start, start + safeLimit)),
  };
}

// ============================================================================
// Google Auth, Password Recovery, Profile Management & Session Revocation
// ============================================================================

export async function findOrCreateGoogleCustomer({ sub, email, fullName, picture }) {
  const normalized = normalizeEmail(email);
  if (!normalized || !sub) {
    throw new AppError('Verified Google account email and subject are required.', 400, 'INVALID_GOOGLE_PROFILE');
  }

  if (isMongoActive()) {
    const existing = await User.findOne({ email: normalized });
    if (existing) {
      if (existing.authProvider !== 'google') {
        throw new AppError(
          'An account with this email already exists with password login. Please sign in with email and password.',
          409,
          'ACCOUNT_LINK_REQUIRED'
        );
      }
      if (existing.googleSub && existing.googleSub !== sub) {
        throw new AppError(
          'Google account identifier mismatch for this email.',
          403,
          'GOOGLE_SUB_MISMATCH'
        );
      }
      if (!existing.avatarUrl && picture) {
        existing.avatarUrl = picture;
        await existing.save();
      }
      return { user: existing.toObject(), isNewUser: false };
    }

    const created = await User.create({
      fullName: fullName || normalized.split('@')[0],
      email: normalized,
      passwordHash: '',
      hasPassword: false,
      authProvider: 'google',
      googleSub: sub,
      role: ROLES.CUSTOMER,
      area: 'DHA',
      avatarUrl: picture || '',
      preferredLanguage: 'English',
    });
    await Wallet.create({ userId: created._id, balancePkr: 5000, isSimulated: true });
    return { user: created.toObject(), isNewUser: true };
  }

  const existingIdx = mem.users.findIndex((u) => u.email === normalized);
  if (existingIdx >= 0) {
    const existing = mem.users[existingIdx];
    if ((existing.authProvider || 'local') !== 'google') {
      throw new AppError(
        'An account with this email already exists with password login. Please sign in with email and password.',
        409,
        'ACCOUNT_LINK_REQUIRED'
      );
    }
    if (existing.googleSub && existing.googleSub !== sub) {
      throw new AppError('Google account identifier mismatch for this email.', 403, 'GOOGLE_SUB_MISMATCH');
    }
    if (!existing.avatarUrl && picture) {
      mem.users[existingIdx] = { ...existing, avatarUrl: picture };
    }
    const copy = clone(mem.users[existingIdx]);
    delete copy.passwordHash;
    return { user: copy, isNewUser: false };
  }

  const now = new Date().toISOString();
  const created = {
    _id: genId(),
    fullName: fullName || normalized.split('@')[0],
    email: normalized,
    passwordHash: '',
    hasPassword: false,
    authProvider: 'google',
    googleSub: sub,
    phone: '',
    role: ROLES.CUSTOMER,
    area: 'DHA',
    address: '',
    city: 'Karachi',
    preferredLanguage: 'English',
    avatarUrl: picture || '',
    avatarPublicId: '',
    tokenVersion: 0,
    createdAt: now,
  };
  mem.users.push(created);

  const wallet = {
    _id: genId(),
    userId: created._id,
    balancePkr: 5000,
    isSimulated: true,
    createdAt: now,
  };
  mem.wallets.push(wallet);
  mem.walletTransactions.push({
    _id: genId(),
    walletId: wallet._id,
    userId: created._id,
    type: 'TopUp',
    amountPkr: 5000,
    balanceAfterPkr: 5000,
    referenceId: `WELCOME-${created._id.slice(-6).toUpperCase()}`,
    description: 'Simulated welcome Sahulat Wallet credit',
    isSimulated: true,
    createdAt: now,
  });

  const safe = clone(created);
  delete safe.passwordHash;
  return { user: safe, isNewUser: true };
}

export async function savePasswordResetToken({ email, tokenHash, expiresAt }) {
  const normalized = normalizeEmail(email);
  if (!normalized || !tokenHash) return { user: null };

  if (isMongoActive()) {
    const user = await User.findOne({ email: normalized });
    if (!user || (user.authProvider === 'google' && !user.hasPassword)) {
      return { user: null };
    }
    user.resetPasswordTokenHash = tokenHash;
    user.resetPasswordExpiresAt = expiresAt;
    user.resetPasswordUsedAt = null;
    await user.save();
    return { user: user.toObject() };
  }

  const idx = mem.users.findIndex((u) => u.email === normalized);
  if (idx < 0) return { user: null };
  const target = mem.users[idx];
  if (target.authProvider === 'google' && target.hasPassword === false) {
    return { user: null };
  }
  mem.users[idx] = {
    ...target,
    resetPasswordTokenHash: tokenHash,
    resetPasswordExpiresAt: expiresAt.toISOString(),
    resetPasswordUsedAt: null,
  };
  const copy = clone(mem.users[idx]);
  delete copy.passwordHash;
  return { user: copy };
}

export async function consumePasswordResetToken({ tokenHash, newPasswordHash }) {
  if (!tokenHash) {
    throw new AppError('Reset token is required.', 400, 'INVALID_RESET_TOKEN');
  }
  const now = new Date();

  if (isMongoActive()) {
    const updated = await User.findOneAndUpdate(
      {
        resetPasswordTokenHash: tokenHash,
        resetPasswordUsedAt: null,
        resetPasswordExpiresAt: { $gt: now },
      },
      {
        $set: {
          passwordHash: newPasswordHash,
          hasPassword: true,
          resetPasswordTokenHash: '',
          resetPasswordExpiresAt: null,
          resetPasswordUsedAt: now,
        },
        $inc: { tokenVersion: 1 },
      },
      { new: true }
    ).lean();

    if (!updated) {
      throw new AppError(
        'This password reset link is invalid, expired, or has already been used.',
        400,
        'INVALID_OR_EXPIRED_RESET_TOKEN'
      );
    }
    return updated;
  }

  const idx = mem.users.findIndex(
    (u) =>
      u.resetPasswordTokenHash === tokenHash &&
      !u.resetPasswordUsedAt &&
      u.resetPasswordExpiresAt &&
      new Date(u.resetPasswordExpiresAt).getTime() > now.getTime()
  );
  if (idx < 0) {
    throw new AppError(
      'This password reset link is invalid, expired, or has already been used.',
      400,
      'INVALID_OR_EXPIRED_RESET_TOKEN'
    );
  }
  mem.users[idx] = {
    ...mem.users[idx],
    passwordHash: newPasswordHash,
    hasPassword: true,
    resetPasswordTokenHash: '',
    resetPasswordExpiresAt: null,
    resetPasswordUsedAt: now.toISOString(),
    tokenVersion: Number(mem.users[idx].tokenVersion || 0) + 1,
  };
  const copy = clone(mem.users[idx]);
  delete copy.passwordHash;
  return copy;
}

export async function changeUserPassword({
  userId,
  currentPassword,
  newPasswordHash,
  comparePasswordFn,
}) {
  if (isMongoActive()) {
    const user = await User.findById(userId).select('+passwordHash');
    if (!user) {
      throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');
    }
    if (user.hasPassword === false || !user.passwordHash) {
      throw new AppError(
        'Password changes are not available for Google-only accounts.',
        400,
        'PASSWORD_NOT_SET'
      );
    }
    const validCurrent = await comparePasswordFn(currentPassword, user.passwordHash);
    if (!validCurrent) {
      throw new AppError('Current password is incorrect.', 401, 'INVALID_CURRENT_PASSWORD');
    }
    user.passwordHash = newPasswordHash;
    user.hasPassword = true;
    user.tokenVersion = Number(user.tokenVersion || 0) + 1;
    await user.save();
    return user.toObject();
  }

  const idx = mem.users.findIndex((u) => String(u._id) === String(userId));
  if (idx < 0) {
    throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');
  }
  const user = mem.users[idx];
  if (user.hasPassword === false || !user.passwordHash) {
    throw new AppError(
      'Password changes are not available for Google-only accounts.',
      400,
      'PASSWORD_NOT_SET'
    );
  }
  const validCurrent = await comparePasswordFn(currentPassword, user.passwordHash);
  if (!validCurrent) {
    throw new AppError('Current password is incorrect.', 401, 'INVALID_CURRENT_PASSWORD');
  }
  mem.users[idx] = {
    ...user,
    passwordHash: newPasswordHash,
    hasPassword: true,
    tokenVersion: Number(user.tokenVersion || 0) + 1,
  };
  const copy = clone(mem.users[idx]);
  delete copy.passwordHash;
  return copy;
}

export async function updateUserProfile({ userId, updates }) {
  const cleanName = typeof updates.fullName === 'string' ? updates.fullName.trim() : undefined;
  if (cleanName !== undefined && cleanName.length < 2) {
    throw new AppError('Full name must be at least 2 characters.', 400, 'INVALID_NAME');
  }

  const allowedPatch = {};
  if (cleanName !== undefined) allowedPatch.fullName = cleanName;
  if (updates.phone !== undefined) allowedPatch.phone = String(updates.phone).trim();
  if (updates.area !== undefined) allowedPatch.area = String(updates.area).trim() || 'DHA';
  if (updates.address !== undefined) allowedPatch.address = String(updates.address).trim();
  if (updates.preferredLanguage !== undefined) {
    allowedPatch.preferredLanguage = ['English', 'Roman Urdu'].includes(updates.preferredLanguage)
      ? updates.preferredLanguage
      : 'English';
  }

  if (isMongoActive()) {
    const updated = await User.findByIdAndUpdate(
      userId,
      { $set: allowedPatch },
      { new: true }
    ).lean();
    if (!updated) throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');

    if (updated.role === ROLES.PROVIDER && (allowedPatch.fullName || allowedPatch.phone !== undefined)) {
      const profilePatch = {};
      if (allowedPatch.fullName) profilePatch.providerName = allowedPatch.fullName;
      if (allowedPatch.phone !== undefined && allowedPatch.phone) profilePatch.contactPhone = allowedPatch.phone;
      await ProviderProfile.updateOne({ userId: updated._id }, { $set: profilePatch });
    }
    return updated;
  }

  const idx = mem.users.findIndex((u) => String(u._id) === String(userId));
  if (idx < 0) throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');

  mem.users[idx] = {
    ...mem.users[idx],
    ...allowedPatch,
  };

  if (mem.users[idx].role === ROLES.PROVIDER) {
    const pIdx = mem.providerProfiles.findIndex((p) => String(p.userId) === String(userId));
    if (pIdx >= 0) {
      mem.providerProfiles[pIdx] = {
        ...mem.providerProfiles[pIdx],
        ...(allowedPatch.fullName ? { providerName: allowedPatch.fullName } : {}),
        ...(allowedPatch.phone ? { contactPhone: allowedPatch.phone } : {}),
      };
    }
  }

  const copy = clone(mem.users[idx]);
  delete copy.passwordHash;
  return copy;
}

export async function updateUserAvatar({ userId, avatarUrl, avatarPublicId }) {
  if (isMongoActive()) {
    const updated = await User.findByIdAndUpdate(
      userId,
      { $set: { avatarUrl, avatarPublicId } },
      { new: true }
    ).lean();
    if (!updated) throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');
    return updated;
  }

  const idx = mem.users.findIndex((u) => String(u._id) === String(userId));
  if (idx < 0) throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');
  mem.users[idx] = {
    ...mem.users[idx],
    avatarUrl,
    avatarPublicId,
  };
  const copy = clone(mem.users[idx]);
  delete copy.passwordHash;
  return copy;
}

// ============================================================================
// Provider Availability Calendar
// ============================================================================

export async function getProviderAvailabilityCalendar({
  providerProfileId,
  days = 14,
  startDateKey = '',
}) {
  const provider = await getProviderProfileById(providerProfileId);
  if (!provider) {
    throw new AppError('Provider profile not found.', 404, 'PROVIDER_NOT_FOUND');
  }

  const safeStart = startDateKey || getKarachiTodayKey();
  const activeStatuses = [
    BOOKING_STATUS.REQUESTED,
    BOOKING_STATUS.ACCEPTED,
    BOOKING_STATUS.ON_THE_WAY,
    BOOKING_STATUS.IN_PROGRESS,
  ];
  let activeBookings = [];
  if (isMongoActive()) {
    activeBookings = await Booking.find({
      providerProfileId: provider._id,
      status: { $in: activeStatuses },
    })
      .select('slotDateKey scheduledAt timeSlot status')
      .lean();
  } else {
    activeBookings = mem.bookings.filter(
      (b) => String(b.providerProfileId) === String(provider._id) && activeStatuses.includes(b.status)
    );
  }

  const calendar = buildAvailabilityCalendar({
    providerProfile: provider,
    activeBookings,
    startDateKey: safeStart,
    days,
  });

  return {
    providerProfileId: String(provider._id),
    providerName: provider.providerName,
    availability: normalizeProviderAvailability(provider.availability),
    ...calendar,
  };
}

export async function updateProviderAvailability({ userId, availabilityPayload }) {
  const normalized = validateAvailabilityPayload(availabilityPayload);

  if (isMongoActive()) {
    const updated = await ProviderProfile.findOneAndUpdate(
      { userId },
      { $set: { availability: normalized } },
      { new: true }
    ).lean();
    if (!updated) {
      throw new AppError('Create your provider profile before managing availability.', 404, 'PROFILE_NOT_FOUND');
    }
    return updated;
  }

  const idx = mem.providerProfiles.findIndex((p) => String(p.userId) === String(userId));
  if (idx < 0) {
    throw new AppError('Create your provider profile before managing availability.', 404, 'PROFILE_NOT_FOUND');
  }
  mem.providerProfiles[idx] = {
    ...mem.providerProfiles[idx],
    availability: normalized,
  };
  return clone(mem.providerProfiles[idx]);
}

// ============================================================================
// Customer Reviews & Real Provider Rating Aggregation
// ============================================================================

async function recomputeProviderRating(providerProfileId) {
  let reviews = [];
  if (isMongoActive()) {
    reviews = await Review.find({ providerProfileId }).select('rating').lean();
    const summary = computeRatingSummary(reviews);
    await ProviderProfile.findByIdAndUpdate(providerProfileId, {
      $set: {
        ratingAvg: summary.ratingAvg,
        reviewCount: summary.reviewCount,
      },
    });
    return summary;
  }

  reviews = mem.reviews.filter((r) => String(r.providerProfileId) === String(providerProfileId));
  const summary = computeRatingSummary(reviews);
  const pIdx = mem.providerProfiles.findIndex((p) => String(p._id) === String(providerProfileId));
  if (pIdx >= 0) {
    mem.providerProfiles[pIdx] = {
      ...mem.providerProfiles[pIdx],
      ratingAvg: summary.ratingAvg,
      reviewCount: summary.reviewCount,
    };
  }
  return summary;
}

export async function createReviewRecord({ customer, bookingId, rating, comment = '' }) {
  const clean = validateReviewInput({ rating, comment });
  const booking = await getBookingById(bookingId);
  if (!booking) {
    throw new AppError('Booking not found.', 404, 'BOOKING_NOT_FOUND');
  }
  if (String(booking.customerId) !== String(customer.id)) {
    throw new AppError('Only the booking customer can leave a review.', 403, 'FORBIDDEN');
  }
  if (booking.status !== BOOKING_STATUS.COMPLETED) {
    throw new AppError(
      'Reviews can only be submitted after a booking reaches Completed status.',
      400,
      'REVIEW_REQUIRES_COMPLETED'
    );
  }

  if (isMongoActive()) {
    const existing = await Review.findOne({ bookingId: booking._id }).lean();
    if (existing) {
      throw new AppError('You have already reviewed this booking.', 409, 'REVIEW_ALREADY_EXISTS');
    }
    try {
      const created = await Review.create({
        bookingId: booking._id,
        trackingNumber: booking.trackingNumber,
        customerId: customer.id,
        customerName: customer.fullName,
        providerProfileId: booking.providerProfileId,
        serviceId: booking.serviceId,
        serviceName: booking.serviceName,
        rating: clean.rating,
        comment: clean.comment,
      });
      const summary = await recomputeProviderRating(booking.providerProfileId);
      return { review: created.toObject(), ratingSummary: summary };
    } catch (err) {
      if (err?.code === 11000) {
        throw new AppError('You have already reviewed this booking.', 409, 'REVIEW_ALREADY_EXISTS');
      }
      throw err;
    }
  }

  const existing = mem.reviews.find((r) => String(r.bookingId) === String(booking._id));
  if (existing) {
    throw new AppError('You have already reviewed this booking.', 409, 'REVIEW_ALREADY_EXISTS');
  }
  const now = new Date().toISOString();
  const review = {
    _id: genId(),
    bookingId: String(booking._id),
    trackingNumber: booking.trackingNumber,
    customerId: String(customer.id),
    customerName: customer.fullName,
    providerProfileId: String(booking.providerProfileId),
    serviceId: booking.serviceId,
    serviceName: booking.serviceName,
    rating: clean.rating,
    comment: clean.comment,
    createdAt: now,
    updatedAt: now,
  };
  mem.reviews.unshift(review);
  const summary = await recomputeProviderRating(booking.providerProfileId);
  return { review: clone(review), ratingSummary: summary };
}

export async function listReviewsForProvider(providerProfileId) {
  let reviews = [];
  if (isMongoActive()) {
    if (!mongoose.Types.ObjectId.isValid(providerProfileId)) {
      return { reviews: [], summary: { ratingAvg: 0, reviewCount: 0 } };
    }
    reviews = await Review.find({ providerProfileId }).sort({ createdAt: -1 }).limit(100).lean();
  } else {
    reviews = mem.reviews
      .filter((r) => String(r.providerProfileId) === String(providerProfileId))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }
  return {
    reviews: clone(reviews),
    summary: computeRatingSummary(reviews),
  };
}

export async function listReviewsForService(serviceId) {
  let reviews = [];
  if (isMongoActive()) {
    reviews = await Review.find({ serviceId }).sort({ createdAt: -1 }).limit(100).lean();
  } else {
    reviews = mem.reviews
      .filter((r) => r.serviceId === serviceId)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }
  return {
    reviews: clone(reviews),
    summary: computeRatingSummary(reviews),
  };
}

export async function listReviewsForUserProvider(userId) {
  const profile = await getProviderProfileByUserId(userId);
  if (!profile) {
    return { providerProfileId: null, reviews: [], summary: { ratingAvg: 0, reviewCount: 0 } };
  }
  const result = await listReviewsForProvider(profile._id);
  return {
    providerProfileId: String(profile._id),
    ...result,
  };
}

export async function enrichBookingDetails(booking) {
  if (!booking) return null;
  const provider = await getProviderProfileById(booking.providerProfileId);
  let review = null;
  if (isMongoActive()) {
    review = await Review.findOne({ bookingId: booking._id }).lean();
  } else {
    review = mem.reviews.find((r) => String(r.bookingId) === String(booking._id)) || null;
  }

  return {
    ...clone(booking),
    providerVerificationStatus: provider?.verificationStatus || PROVIDER_STATUS.PENDING,
    providerIsVerified: provider?.verificationStatus === PROVIDER_STATUS.VERIFIED,
    providerRatingAvg: Number(provider?.ratingAvg) || 0,
    providerReviewCount: Number(provider?.reviewCount) || 0,
    review: review ? clone(review) : null,
  };
}

export async function enrichBookingsList(bookings = []) {
  if (!bookings.length) return [];
  const profileIds = Array.from(new Set(bookings.map((b) => String(b.providerProfileId)).filter(Boolean)));
  const bookingIds = bookings.map((b) => String(b._id));

  let profilesMap = new Map();
  let reviewsMap = new Map();

  if (isMongoActive()) {
    const [profiles, reviews] = await Promise.all([
      ProviderProfile.find({ _id: { $in: profileIds } })
        .select('verificationStatus ratingAvg reviewCount')
        .lean(),
      Review.find({ bookingId: { $in: bookingIds } }).lean(),
    ]);
    profilesMap = new Map(profiles.map((p) => [String(p._id), p]));
    reviewsMap = new Map(reviews.map((r) => [String(r.bookingId), r]));
  } else {
    for (const p of mem.providerProfiles) {
      if (profileIds.includes(String(p._id))) profilesMap.set(String(p._id), p);
    }
    for (const r of mem.reviews) {
      if (bookingIds.includes(String(r.bookingId))) reviewsMap.set(String(r.bookingId), r);
    }
  }

  return bookings.map((b) => {
    const p = profilesMap.get(String(b.providerProfileId));
    const r = reviewsMap.get(String(b._id)) || null;
    return {
      ...clone(b),
      providerVerificationStatus: p?.verificationStatus || PROVIDER_STATUS.PENDING,
      providerIsVerified: p?.verificationStatus === PROVIDER_STATUS.VERIFIED,
      providerRatingAvg: Number(p?.ratingAvg) || 0,
      providerReviewCount: Number(p?.reviewCount) || 0,
      review: r ? clone(r) : null,
    };
  });
}

// ============================================================================
// Public Contact Messages & Public Marketplace Highlights
// ============================================================================

export async function createContactMessage({
  fullName,
  email,
  phone = '',
  category = 'General Inquiry',
  trackingNumber = '',
  subject,
  message,
  userId = null,
}) {
  const payload = {
    fullName: String(fullName || '').trim(),
    email: normalizeEmail(email),
    phone: String(phone || '').trim(),
    category,
    trackingNumber: String(trackingNumber || '').trim().toUpperCase(),
    subject: String(subject || '').trim(),
    message: String(message || '').trim(),
    userId: userId || null,
    status: 'Open',
  };

  if (isMongoActive()) {
    const created = await ContactMessage.create(payload);
    return created.toObject();
  }

  const now = new Date().toISOString();
  const item = {
    _id: genId(),
    ...payload,
    createdAt: now,
    updatedAt: now,
  };
  mem.contactMessages.unshift(item);
  return clone(item);
}

export async function getPublicMarketplaceHighlights() {
  const [services, verifiedProviders] = await Promise.all([
    listServices(),
    listVerifiedProviders(),
  ]);

  let liveBookingsCount = 0;
  let completedLiveBookingsCount = 0;
  let historicalBookingsCount = 0;
  let historicalCompletedCount = 0;

  if (isMongoActive()) {
    const [liveCount, completedLive, histCount, histCompleted] = await Promise.all([
      Booking.countDocuments(),
      Booking.countDocuments({ status: BOOKING_STATUS.COMPLETED }),
      HistoricalRecord.countDocuments({ recordType: 'booking' }),
      HistoricalRecord.countDocuments({ recordType: 'booking', legacyStatus: BOOKING_STATUS.COMPLETED }),
    ]);
    liveBookingsCount = liveCount;
    completedLiveBookingsCount = completedLive;
    historicalBookingsCount = histCount;
    historicalCompletedCount = histCompleted;
  } else {
    liveBookingsCount = mem.bookings.length;
    completedLiveBookingsCount = mem.bookings.filter((b) => b.status === BOOKING_STATUS.COMPLETED).length;
    historicalBookingsCount = mem.historicalBookings.length;
    historicalCompletedCount = mem.historicalBookings.filter(
      (b) => b.legacyStatus === BOOKING_STATUS.COMPLETED
    ).length;
  }

  const categoryMap = new Map();
  for (const svc of services) {
    const current = categoryMap.get(svc.category) || {
      category: svc.category,
      serviceCount: 0,
      verifiedProviderCount: 0,
      minPricePkr: svc.minPricePkr,
      maxPricePkr: svc.maxPricePkr,
    };
    current.serviceCount += 1;
    current.verifiedProviderCount += svc.verifiedProviderCount || 0;
    current.minPricePkr = Math.min(current.minPricePkr, svc.minPricePkr);
    current.maxPricePkr = Math.max(current.maxPricePkr, svc.maxPricePkr);
    categoryMap.set(svc.category, current);
  }

  const popularServices = [...services]
    .sort(
      (a, b) =>
        Number(Boolean(b.isPriorityCategory)) - Number(Boolean(a.isPriorityCategory)) ||
        (b.verifiedProviderCount || 0) - (a.verifiedProviderCount || 0)
    )
    .slice(0, 6);

  const featuredProviders = verifiedProviders.slice(0, 6);

  return {
    stats: {
      totalServicesCount: services.length,
      categoriesCount: categoryMap.size,
      verifiedProvidersCount: verifiedProviders.length,
      liveBookingsCount,
      historicalBookingsCount,
      totalBookingsCount: liveBookingsCount + historicalBookingsCount,
      completedBookingsCount: completedLiveBookingsCount + historicalCompletedCount,
    },
    categories: Array.from(categoryMap.values()),
    popularServices,
    featuredProviders,
  };
}

// ============================================================================
// Admin Export Reports Data Query (Strictly Live vs Historical Separated)
// ============================================================================

export async function getAdminReportData({
  type = 'bookings',
  startDate = '',
  endDate = '',
  category = '',
  area = '',
  status = '',
  includeHistorical = true,
} = {}) {
  const startMs = startDate ? new Date(`${startDate}T00:00:00.000Z`).getTime() : null;
  const endMs = endDate ? new Date(`${endDate}T23:59:59.999Z`).getTime() : null;

  const inDateRange = (dateVal) => {
    if (!startMs && !endMs) return true;
    const ms = new Date(dateVal).getTime();
    if (Number.isNaN(ms)) return false;
    if (startMs && ms < startMs) return false;
    if (endMs && ms > endMs) return false;
    return true;
  };

  if (type === 'bookings' || type === 'summary') {
    const liveAll = await listBookingsForUser({ role: ROLES.ADMIN }, { status, category, area });
    const liveItems = liveAll.filter((b) => inDateRange(b.scheduledAt || b.createdAt));

    let histRaw = [];
    if (includeHistorical) {
      if (isMongoActive()) {
        const q = { recordType: 'booking' };
        if (status && status !== 'All') q.legacyStatus = status;
        if (category && category !== 'All') q.category = category;
        if (area && area !== 'All') q.area = area;
        histRaw = await HistoricalRecord.find(q).sort({ scheduledAt: -1 }).lean();
      } else {
        histRaw = mem.historicalBookings.filter((h) => {
          if (status && status !== 'All' && h.legacyStatus !== status) return false;
          if (category && category !== 'All' && h.category !== category) return false;
          if (area && area !== 'All' && h.area !== area) return false;
          return true;
        });
      }
    }
    const historicalItems = histRaw.filter((h) => inDateRange(h.scheduledAt || h.bookedAt));

    if (type === 'summary') {
      const aggregateMap = (rows, statusKey) => {
        const m = new Map();
        for (const r of rows) {
          const st = r[statusKey] || 'Unknown';
          const cur = m.get(st) || { status: st, count: 0, totalPkr: 0 };
          cur.count += 1;
          cur.totalPkr += Number(r.quotedPricePkr) || 0;
          m.set(st, cur);
        }
        return Array.from(m.values()).sort((a, b) => b.count - a.count);
      };
      return {
        liveSummary: aggregateMap(liveItems, 'status'),
        historicalSummary: aggregateMap(historicalItems, 'legacyStatus'),
      };
    }

    return { liveItems, historicalItems };
  }

  if (type === 'payments') {
    let livePayments = isMongoActive()
      ? await Payment.find().sort({ paidAt: -1 }).lean()
      : clone(mem.payments).sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt));

    if (status && status !== 'All') {
      livePayments = livePayments.filter((p) => p.status === status);
    }
    livePayments = livePayments.filter((p) => inDateRange(p.paidAt || p.createdAt));

    let histPayments = [];
    if (includeHistorical) {
      histPayments = isMongoActive()
        ? await HistoricalRecord.find({ recordType: 'payment' }).sort({ paidAt: -1 }).lean()
        : clone(mem.historicalPayments);
      histPayments = histPayments.filter((h) => inDateRange(h.paidAt));
    }

    return { livePayments, historicalPayments: histPayments };
  }

  // 'providers'
  let providers = isMongoActive()
    ? await ProviderProfile.find().sort({ verificationStatus: 1, providerName: 1 }).lean()
    : clone(mem.providerProfiles);

  providers = providers.filter((p) => {
    if (status && status !== 'All' && p.verificationStatus !== status) return false;
    if (category && category !== 'All' && p.category !== category) return false;
    if (area && area !== 'All' && !(p.areasServed || []).includes(area)) return false;
    return true;
  });

  return { providers };
}

