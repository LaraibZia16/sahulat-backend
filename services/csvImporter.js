import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse/sync';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SERVICE_DESCRIPTIONS = {
  S001: 'Split & window AC gas refill, cooling diagnostics, PCB repair, and seasonal jet-wash servicing.',
  S002: 'Switchboard repair, UPS/inverter wiring, circuit breaker replacement, and fault tracing.',
  S003: 'Pipe leakage repair, motor & geyser installation, sink/drain clearing, and sanitary fittings.',
  S004: 'Full-home deep sanitization, kitchen degreasing, bathroom descaling, and sofa/mattress vacuuming.',
  S005: 'Door lock installation, cupboard hinge alignment, furniture repair, and custom woodwork.',
  S006: 'Termite treatment, cockroach & dengue mosquito spray using low-odor municipality-approved solutions.',
  S007: 'Licensed MBBS general physician visit at your doorstep for vitals, fever, and prescription review.',
  S008: 'Certified phlebotomist home sample collection (CBC, HbA1c, lipid profile, LFT) with digital report.',
  S009: 'Personalized post-injury, stroke recovery, and back/neck pain physiotherapy sessions at home.',
  S010: 'Portable dental screening, scaling consultation, and oral care guidance by certified dentists.',
  S011: 'Assisted K-Electric / WAPDA electricity bill payment and verified receipt reconciliation.',
  S012: 'Instant Jazz, Telenor, Zong, and Ufone prepaid & postpaid mobile balance top-up.',
  S013: 'PTCL, StormFiber, Nayatel, and broadband monthly bill settlement with instant confirmation.',
  S014: 'SSGC / SNGPL Sui gas monthly utility bill clearance and digital ledger tracking.',
  S015: '1-on-1 O-Level, Matric, and FSc Mathematics home tutoring with weekly progress notes.',
  S016: 'Verified Qari/Qaria home Tajweed, Nazra, and Hifz tutoring for children and adults.',
  S017: 'Practical Python, Web Development, and Scratch coding mentorship at home.',
};

function resolveAssetDir() {
  const backendDataDir = path.resolve(__dirname, '../data');
  if (fs.existsSync(backendDataDir)) {
    return backendDataDir;
  }
  return null;
}

function readCsvFile(assetDir, filename) {
  if (!assetDir) return [];
  const fullPath = path.join(assetDir, filename);
  if (!fs.existsSync(fullPath)) return [];
  const content = fs.readFileSync(fullPath, 'utf8');
  return parse(content, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });
}

export function loadSahulatDataPack() {
  const assetDir = resolveAssetDir();
  if (!assetDir) {
    return {
      loaded: false,
      assetDir: null,
      services: [],
      providers: [],
      customers: [],
      historicalBookings: [],
      historicalPayments: [],
    };
  }

  const rawServices = readCsvFile(assetDir, 'services.csv');
  const services = rawServices.map((row) => ({
    serviceId: row.service_id,
    category: row.category,
    serviceName: row.service_name,
    minPricePkr: Number(row.min_price_pkr) || 0,
    maxPricePkr: Number(row.max_price_pkr) || 0,
    description: SERVICE_DESCRIPTIONS[row.service_id] || `${row.service_name} across Karachi neighborhoods.`,
    isPriorityCategory: row.category === 'Home Services' || row.category === 'Health',
  }));

  const serviceById = new Map(services.map((s) => [s.serviceId, s]));

  const rawProviders = readCsvFile(assetDir, 'providers.csv');
  const providers = rawProviders.map((row) => {
    const svc = serviceById.get(row.service_id);
    const verified = String(row.verified).toLowerCase() === 'true';
    return {
      externalProviderId: row.provider_id,
      providerName: row.provider_name,
      serviceId: row.service_id,
      serviceName: svc?.serviceName || row.service_id,
      category: row.category || svc?.category || 'Home Services',
      areasServed: String(row.areas_served || '')
        .split(';')
        .map((a) => a.trim())
        .filter(Boolean),
      ratingAvg: Number(row.rating_avg) || 4.5,
      yearsExperience: Number(row.years_experience) || 1,
      verificationStatus: verified ? 'Verified' : 'Pending',
      joinedDate: row.joined_date,
    };
  });

  const rawCustomers = readCsvFile(assetDir, 'customers.csv');
  const customers = rawCustomers.map((row) => ({
    externalCustomerId: row.customer_id,
    fullName: row.full_name,
    gender: row.gender,
    email: String(row.email || '').trim().toLowerCase(),
    phone: row.phone,
    area: row.area,
    city: row.city || 'Karachi',
    signupDate: row.signup_date,
    preferredLanguage: row.preferred_language || 'English',
  }));

  const rawBookings = readCsvFile(assetDir, 'bookings.csv');
  const historicalBookings = rawBookings.map((row) => {
    const svc = serviceById.get(row.service_id);
    return {
      recordType: 'booking',
      externalId: row.booking_id,
      customerId: row.customer_id,
      providerId: row.provider_id,
      serviceId: row.service_id,
      category: svc?.category || 'Home Services',
      area: row.area,
      legacyStatus: row.status,
      amountPkr: Number(row.quoted_price_pkr) || 0,
      channel: row.channel || 'App',
      occurredAt: new Date(row.booked_at || row.scheduled_for || Date.now()),
    };
  });

  const bookingMetaMap = new Map(
    historicalBookings.map((b) => [
      b.externalId,
      { category: b.category, area: b.area, serviceId: b.serviceId, providerId: b.providerId },
    ])
  );

  const rawPayments = readCsvFile(assetDir, 'payments.csv');
  const historicalPayments = rawPayments.map((row) => {
    const linked = bookingMetaMap.get(row.booking_id);
    return {
      recordType: 'payment',
      externalId: row.payment_id,
      bookingRef: row.booking_id,
      providerId: linked?.providerId || '',
      serviceId: linked?.serviceId || '',
      category: linked?.category || 'Home Services',
      area: linked?.area || 'Karachi',
      legacyStatus: 'Paid',
      amountPkr: Number(row.amount_pkr) || 0,
      method: row.method || 'Sahulat Wallet',
      isFlaggedFraud: Number(row.is_flagged_fraud) === 1,
      occurredAt: new Date(row.paid_at || Date.now()),
    };
  });

  return {
    loaded: true,
    assetDir,
    services,
    providers,
    customers,
    historicalBookings,
    historicalPayments,
  };
}
