import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BCRYPT_COST_FACTOR,
  comparePassword,
  hashPassword,
  normalizeEmail,
  resolveSignupRole,
} from '../utils/authHelpers.js';
import {
  computeCancellationFeePkr,
  evaluateBookingTransition,
  formatTrackingNumber,
} from '../utils/bookingStateMachine.js';
import { validateUploadedDocument } from '../utils/fileValidation.js';
import { buildPaymentPayloadFingerprint, validatePositiveIntegerPkr } from '../utils/walletRules.js';
import { BOOKING_STATUS, ROLES } from '../utils/constants.js';

test('authHelpers: email normalization, bcrypt cost 12, and admin invite enforcement', async () => {
  assert.equal(normalizeEmail('  Laraib.Memon@Example.PK '), 'laraib.memon@example.pk');
  assert.equal(BCRYPT_COST_FACTOR, 12);

  const hash = await hashPassword('SahulatPass123');
  assert.ok(hash.startsWith('$2'));
  assert.equal(await comparePassword('SahulatPass123', hash), true);
  assert.equal(await comparePassword('WrongPass123', hash), false);

  assert.equal(resolveSignupRole(ROLES.CUSTOMER, '', 'SECRET-123'), ROLES.CUSTOMER);
  assert.equal(resolveSignupRole(ROLES.ADMIN, 'SECRET-123', 'SECRET-123'), ROLES.ADMIN);
  assert.throws(() => resolveSignupRole(ROLES.ADMIN, 'WRONG', 'SECRET-123'), { statusCode: 403 });
});

test('bookingStateMachine: tracking format, legal transitions, and cancellation policy', () => {
  assert.equal(formatTrackingNumber(1, 2026), 'SH-2026-0001');
  assert.equal(formatTrackingNumber(42, 2026), 'SH-2026-0042');

  const now = new Date('2026-12-06T10:00:00Z');
  // > 2 hours before slot => 0 fee
  assert.equal(
    computeCancellationFeePkr(
      { category: 'Home Services', scheduledAt: '2026-12-06T13:00:00Z' },
      now
    ),
    0
  );
  // < 2 hours before slot => PKR 200 for Home Services, 0 for Health
  assert.equal(
    computeCancellationFeePkr(
      { category: 'Home Services', scheduledAt: '2026-12-06T11:00:00Z' },
      now
    ),
    200
  );
  assert.equal(
    computeCancellationFeePkr(
      { category: 'Health', scheduledAt: '2026-12-06T11:00:00Z' },
      now
    ),
    0
  );

  const requestedBooking = {
    _id: 'b1',
    customerId: 'cust1',
    providerUserId: 'prov1',
    category: 'Home Services',
    scheduledAt: '2026-12-07T10:00:00Z',
    status: BOOKING_STATUS.REQUESTED,
  };

  // Valid transition: Provider accepts
  const accepted = evaluateBookingTransition({
    booking: requestedBooking,
    nextStatus: BOOKING_STATUS.ACCEPTED,
    actorId: 'prov1',
    actorRole: ROLES.PROVIDER,
    providerVerified: true,
    now,
  });
  assert.equal(accepted.newStatus, BOOKING_STATUS.ACCEPTED);
  assert.equal(accepted.historyEntry.previousStatus, BOOKING_STATUS.REQUESTED);

  // Invalid jump: Requested -> Completed
  assert.throws(
    () =>
      evaluateBookingTransition({
        booking: requestedBooking,
        nextStatus: BOOKING_STATUS.COMPLETED,
        actorId: 'prov1',
        actorRole: ROLES.PROVIDER,
        providerVerified: true,
        now,
      }),
    { statusCode: 409 }
  );

  // Unverified provider blocked
  assert.throws(
    () =>
      evaluateBookingTransition({
        booking: requestedBooking,
        nextStatus: BOOKING_STATUS.ACCEPTED,
        actorId: 'prov1',
        actorRole: ROLES.PROVIDER,
        providerVerified: false,
        now,
      }),
    { statusCode: 403 }
  );

  // Terminal state blocks further updates
  assert.throws(
    () =>
      evaluateBookingTransition({
        booking: { ...requestedBooking, status: BOOKING_STATUS.COMPLETED },
        nextStatus: BOOKING_STATUS.CANCELLED,
        actorId: 'admin1',
        actorRole: ROLES.ADMIN,
        reason: 'Force cancel',
        now,
      }),
    { statusCode: 409 }
  );
});

test('fileValidation: magic byte detection prevents spoofed extensions', () => {
  const validPdf = Buffer.from('%PDF-1.4\n%fake-pdf-body-bytes-123456', 'ascii');
  const res = validateUploadedDocument({
    buffer: validPdf,
    mimetype: 'application/pdf',
    size: validPdf.length,
    originalname: 'cnic.pdf',
  });
  assert.equal(res.validatedMime, 'application/pdf');

  // Spoofed executable disguised with application/pdf mimetype
  const spoofedExe = Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00', 'ascii');
  assert.throws(
    () =>
      validateUploadedDocument({
        buffer: spoofedExe,
        mimetype: 'application/pdf',
        size: spoofedExe.length,
        originalname: 'malware.pdf',
      }),
    { statusCode: 400 }
  );
});

test('walletRules: positive integer validation and fingerprint determinism', () => {
  assert.equal(validatePositiveIntegerPkr(2500), 2500);
  assert.throws(() => validatePositiveIntegerPkr(0), { statusCode: 400 });
  assert.throws(() => validatePositiveIntegerPkr(-500), { statusCode: 400 });
  assert.throws(() => validatePositiveIntegerPkr(12.5), { statusCode: 400 });

  const fp1 = buildPaymentPayloadFingerprint({ bookingId: 'b1', customerId: 'c1', amountPkr: 3500 });
  const fp2 = buildPaymentPayloadFingerprint({ bookingId: 'b1', customerId: 'c1', amountPkr: 3500 });
  const fp3 = buildPaymentPayloadFingerprint({ bookingId: 'b2', customerId: 'c1', amountPkr: 3500 });
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);
});

test('authHelpers: reset token SHA-256 digest, password strength, and protected field rejection', async () => {
  const {
    RESET_TOKEN_TTL_MS,
    assertNoProtectedProfileFields,
    generateResetToken,
    hashResetToken,
    validatePasswordStrength,
  } = await import('../utils/authHelpers.js');

  assert.equal(RESET_TOKEN_TTL_MS, 15 * 60 * 1000);
  const { rawToken, tokenHash, expiresAt } = generateResetToken();
  assert.equal(rawToken.length, 64);
  assert.equal(tokenHash, hashResetToken(rawToken));
  assert.notEqual(rawToken, tokenHash);
  assert.ok(expiresAt.getTime() > Date.now() + 14 * 60 * 1000);

  assert.equal(validatePasswordStrength('short1').valid, false);
  assert.equal(validatePasswordStrength('onlyletters').valid, false);
  assert.equal(validatePasswordStrength('Sahulat2026').valid, true);

  assert.doesNotThrow(() => assertNoProtectedProfileFields({ fullName: 'Areeba', area: 'DHA' }));
  assert.throws(() => assertNoProtectedProfileFields({ role: 'Admin' }), { statusCode: 403 });
  assert.throws(() => assertNoProtectedProfileFields({ verificationStatus: 'Verified' }), { statusCode: 403 });
});

test('availability: Asia/Karachi calendar, blocked dates, and active slot conflict detection', async () => {
  const { buildAvailabilityCalendar, getConfiguredSlotsForDate, toKarachiDateKey } = await import(
    '../utils/availability.js'
  );

  // 2026-12-06T20:30:00Z is 2026-12-07 01:30 PKT (Asia/Karachi)
  assert.equal(toKarachiDateKey('2026-12-06T20:30:00Z'), '2026-12-07');

  const providerProfile = {
    availability: {
      timezone: 'Asia/Karachi',
      weeklySchedule: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        dayOfWeek,
        enabled: dayOfWeek !== 0, // Sundays off
        slots: ['10:00 AM - 12:00 PM', '02:00 PM - 04:00 PM'],
      })),
      blockedDates: ['2026-12-08'],
      customDateSlots: [],
    },
  };

  assert.deepEqual(getConfiguredSlotsForDate(providerProfile, '2026-12-06'), []); // Sunday off
  assert.deepEqual(getConfiguredSlotsForDate(providerProfile, '2026-12-08'), []); // Blocked holiday
  assert.deepEqual(getConfiguredSlotsForDate(providerProfile, '2026-12-07'), [
    '10:00 AM - 12:00 PM',
    '02:00 PM - 04:00 PM',
  ]);

  const calendar = buildAvailabilityCalendar({
    providerProfile,
    startDateKey: '2026-12-07',
    days: 3,
    activeBookings: [
      { slotDateKey: '2026-12-07', timeSlot: '10:00 AM - 12:00 PM', status: 'Accepted' },
      { slotDateKey: '2026-12-07', timeSlot: '02:00 PM - 04:00 PM', status: 'Completed' }, // Completed shouldn't block
    ],
  });

  const dec7 = calendar.calendar[0];
  assert.equal(dec7.date, '2026-12-07');
  assert.equal(dec7.availableCount, 1);
  assert.equal(dec7.slots.find((s) => s.timeSlot === '10:00 AM - 12:00 PM').status, 'booked');
  assert.equal(dec7.slots.find((s) => s.timeSlot === '02:00 PM - 04:00 PM').status, 'available');
  assert.equal(calendar.calendar[1].availableCount, 0); // 2026-12-08 blocked
});

test('reviews: validation and authentic zero-baseline rating aggregation', async () => {
  const { computeRatingSummary, validateReviewInput } = await import('../utils/reviews.js');

  assert.deepEqual(computeRatingSummary([]), { ratingAvg: 0, reviewCount: 0 });
  assert.deepEqual(computeRatingSummary([{ rating: 5 }, { rating: 4 }, { rating: 4 }]), {
    ratingAvg: 4.33,
    reviewCount: 3,
  });

  assert.deepEqual(validateReviewInput({ rating: 5, comment: '  Prompt service  ' }), {
    rating: 5,
    comment: 'Prompt service',
  });
  assert.throws(() => validateReviewInput({ rating: 6, comment: 'Too high' }), { statusCode: 400 });
  assert.throws(() => validateReviewInput({ rating: 3.5, comment: 'Non-integer' }), { statusCode: 400 });
});

test('reportService: CSV escaping and PDFKit document generation', async () => {
  const { generateAdminReportPdf, serializeToCsv } = await import('../services/reportService.js');

  const csv = serializeToCsv(['Col A', 'Col B'], [['Hello, "Karachi"', 4250]]);
  assert.ok(csv.includes('"Hello, ""Karachi""",4250'));

  const pdfBuffer = await generateAdminReportPdf({
    title: 'Test Report',
    subtitle: 'Verification unit check',
    filtersSummary: 'None',
    totals: [{ label: 'Live Rows', value: '1' }],
    columns: [{ label: 'Source', weight: 1 }, { label: 'Amount', weight: 1, align: 'right' }],
    rows: [['Live Platform', '4,250']],
  });
  assert.ok(Buffer.isBuffer(pdfBuffer));
  assert.equal(pdfBuffer.subarray(0, 5).toString('ascii'), '%PDF-');
});

