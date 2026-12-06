import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { io as ioClient } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_jwt_secret_sahulat_2026_integration_suite';
process.env.ADMIN_INVITE_CODE = 'TEST-ADMIN-INVITE-2026';

import { createApiApp } from '../app.js';
import { attachSocketServer } from '../sockets/index.js';
import { resetPreviewStoreForTests } from '../services/dataStore.js';
import { env } from '../config/env.js';

let server;
let baseUrl;

async function req(path, { method = 'GET', token = '', body = null, headers = {} } = {}) {
  const opts = {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body
      ? { body: body instanceof FormData ? body : JSON.stringify(body) }
      : {}),
  };
  const res = await fetch(`${baseUrl}${path}`, opts);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, data: json };
}

test.before(async () => {
  await resetPreviewStoreForTests();
  const app = createApiApp({ mountNotFound: true });
  server = http.createServer(app);
  attachSocketServer(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('1-4. Auth hashing, Admin invite enforcement, Role escalation rejection, and Ownership protection', async () => {
  // Public Admin signup without valid invite code MUST fail with 403
  const badAdmin = await req('/api/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Hacker Admin',
      email: 'attacker@sahulat.pk',
      password: 'Password123',
      confirmPassword: 'Password123',
      role: 'Admin',
      inviteCode: 'WRONG-CODE',
    },
  });
  assert.equal(badAdmin.status, 403);

  // Valid customer registration succeeds and never exposes passwordHash
  const custReg = await req('/api/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Zainab Ali',
      email: 'Zainab.Ali@Sahulat.PK',
      password: 'Password123',
      confirmPassword: 'Password123',
      role: 'Customer',
      area: 'DHA',
    },
  });
  assert.equal(custReg.status, 201);
  assert.ok(custReg.data.token);
  assert.equal(custReg.data.user.email, 'zainab.ali@sahulat.pk');
  assert.equal(custReg.data.user.passwordHash, undefined);

  // Customer cannot access Admin analytics or provider routes
  const adminCheck = await req('/api/admin/analytics', { token: custReg.data.token });
  assert.equal(adminCheck.status, 403);

  // Login as demo customer Laraib and verify she cannot view another customer's private bookings or docs
  const laraibLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.customerEmail,
      password: env.demoAccounts.customerPassword,
    },
  });
  assert.equal(laraibLogin.status, 200);
  const laraibBookings = await req('/api/bookings', { token: laraibLogin.data.token });
  assert.ok(laraibBookings.data.bookings.length >= 1);
  const laraibBookingId = laraibBookings.data.bookings[0]._id;

  // Zainab tries to read Laraib's booking -> 403 Forbidden
  const crossCustomerRead = await req(`/api/bookings/${laraibBookingId}`, {
    token: custReg.data.token,
  });
  assert.equal(crossCustomerRead.status, 403);
});

test('5 & 15. Provider document upload validation, protected document access, and Admin verification', async () => {
  // Login pending provider Sana
  const sanaLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.pendingProviderEmail,
      password: env.demoAccounts.pendingProviderPassword,
    },
  });
  assert.equal(sanaLogin.status, 200);
  const sanaToken = sanaLogin.data.token;
  const sanaProfileId = sanaLogin.data.providerProfile._id;

  // Upload spoofed executable pretending to be PDF -> rejected (400)
  const badForm = new FormData();
  badForm.append('docType', 'CNIC');
  badForm.append(
    'document',
    new Blob(['MZ_BAD_EXECUTABLE_BYTES_12345'], { type: 'application/pdf' }),
    'bad.pdf'
  );
  const badUpload = await req('/api/providers/documents', {
    method: 'POST',
    token: sanaToken,
    body: badForm,
  });
  assert.equal(badUpload.status, 400);

  // Upload valid PDF document -> succeeds (201)
  const goodForm = new FormData();
  goodForm.append('docType', 'CNIC');
  goodForm.append(
    'document',
    new Blob(['%PDF-1.4\n%Valid CNIC document payload bytes'], { type: 'application/pdf' }),
    'sana_cnic.pdf'
  );
  const goodUpload = await req('/api/providers/documents', {
    method: 'POST',
    token: sanaToken,
    body: goodForm,
  });
  assert.equal(goodUpload.status, 201);
  const docId = goodUpload.data.document.docId;

  // Customer cannot view provider sensitive document -> 403
  const custLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.customerEmail,
      password: env.demoAccounts.customerPassword,
    },
  });
  const unauthDoc = await req(`/api/providers/${sanaProfileId}/documents/${docId}`, {
    token: custLogin.data.token,
  });
  assert.equal(unauthDoc.status, 403);

  // Unauthenticated access blocked -> 401
  const anonDoc = await req(`/api/providers/${sanaProfileId}/documents/${docId}`);
  assert.equal(anonDoc.status, 401);

  // Admin can view document (200) and verify provider
  const adminLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.adminEmail,
      password: env.demoAccounts.adminPassword,
    },
  });
  const adminToken = adminLogin.data.token;
  const adminDoc = await req(`/api/providers/${sanaProfileId}/documents/${docId}`, {
    token: adminToken,
  });
  assert.equal(adminDoc.status, 200);

  // Rejecting without reason fails (400)
  const rejectNoReason = await req(`/api/providers/${sanaProfileId}/review`, {
    method: 'PATCH',
    token: adminToken,
    body: { decision: 'Rejected', rejectionReason: '' },
  });
  assert.equal(rejectNoReason.status, 400);

  // Verify Sana -> succeeds & creates notification
  const verifyRes = await req(`/api/providers/${sanaProfileId}/review`, {
    method: 'PATCH',
    token: adminToken,
    body: { decision: 'Verified' },
  });
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.data.profile.verificationStatus, 'Verified');

  const sanaNotifs = await req('/api/notifications', { token: sanaToken });
  assert.ok(
    sanaNotifs.data.notifications.some((n) => n.type === 'PROVIDER_VERIFICATION')
  );
});

test('6-9. Tracking uniqueness, legal/illegal transitions, immutable history, and concurrent transition conflict', async () => {
  const custLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.customerEmail,
      password: env.demoAccounts.customerPassword,
    },
  });
  const provLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.providerEmail,
      password: env.demoAccounts.providerPassword,
    },
  });
  const custToken = custLogin.data.token;
  const provToken = provLogin.data.token;
  const provProfileId = provLogin.data.providerProfile._id;

  // Create 2 bookings concurrently -> must yield distinct SH-2026-XXXX tracking numbers
  const slot = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
  const [bA, bB] = await Promise.all([
    req('/api/bookings', {
      method: 'POST',
      token: custToken,
      body: {
        serviceId: 'S001',
        providerProfileId: provProfileId,
        area: 'DHA',
        address: 'Plot 21, DHA Phase 5',
        scheduledAt: slot,
        timeSlot: '10:00 AM - 12:00 PM',
      },
    }),
    req('/api/bookings', {
      method: 'POST',
      token: custToken,
      body: {
        serviceId: 'S001',
        providerProfileId: provProfileId,
        area: 'DHA',
        address: 'Plot 22, DHA Phase 5',
        scheduledAt: slot,
        timeSlot: '02:00 PM - 04:00 PM',
      },
    }),
  ]);
  assert.equal(bA.status, 201);
  assert.equal(bB.status, 201);
  assert.match(bA.data.booking.trackingNumber, /^SH-2026-\d{4}$/);
  assert.notEqual(bA.data.booking.trackingNumber, bB.data.booking.trackingNumber);

  const bookingId = bA.data.booking._id;

  // Illegal jump Requested -> Completed rejected (409)
  const illegalJump = await req(`/api/bookings/${bookingId}/status`, {
    method: 'PATCH',
    token: provToken,
    body: { status: 'Completed' },
  });
  assert.equal(illegalJump.status, 409);

  // Attempt to tamper with statusHistory -> rejected (403)
  const tamperPayload = await req(`/api/bookings/${bookingId}/status`, {
    method: 'PATCH',
    token: provToken,
    body: { status: 'Accepted', statusHistory: [] },
  });
  assert.equal(tamperPayload.status, 403);

  const directHistoryRoute = await req(`/api/bookings/${bookingId}/history`, {
    method: 'DELETE',
    token: provToken,
  });
  assert.equal(directHistoryRoute.status, 403);

  // Concurrent updates on same booking status: one succeeds (200), duplicate conflict rejected (409)
  const [t1, t2] = await Promise.all([
    req(`/api/bookings/${bookingId}/status`, {
      method: 'PATCH',
      token: provToken,
      body: { status: 'Accepted' },
    }),
    req(`/api/bookings/${bookingId}/status`, {
      method: 'PATCH',
      token: provToken,
      body: { status: 'Accepted' },
    }),
  ]);
  const statuses = [t1.status, t2.status].sort();
  assert.deepEqual(statuses, [200, 409]);

  // Complete full lifecycle: Accepted -> On the way -> In Progress -> Completed
  for (const nextStatus of ['On the way', 'In Progress', 'Completed']) {
    const stepRes = await req(`/api/bookings/${bookingId}/status`, {
      method: 'PATCH',
      token: provToken,
      body: { status: nextStatus },
    });
    assert.equal(stepRes.status, 200);
    assert.equal(stepRes.data.booking.status, nextStatus);
  }

  const finalDetail = await req(`/api/bookings/${bookingId}`, { token: custToken });
  assert.equal(finalDetail.data.booking.statusHistory.length, 5);
});

test('10-12. Wallet insufficient balance, idempotency replay/conflict, and concurrent payment guard', async () => {
  // Register fresh customer (starts with PKR 5,000 welcome balance)
  const richReg = await req('/api/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Wallet Tester',
      email: 'wallet.tester@sahulat.pk',
      password: 'Password123',
      role: 'Customer',
      area: 'DHA',
    },
  });
  const token = richReg.data.token;

  const provLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.providerEmail,
      password: env.demoAccounts.providerPassword,
    },
  });
  const provProfileId = provLogin.data.providerProfile._id;

  const slot = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
  // Create two AC Repair bookings (PKR 4,250 each)
  const b1 = await req('/api/bookings', {
    method: 'POST',
    token,
    body: {
      serviceId: 'S001',
      providerProfileId: provProfileId,
      area: 'DHA',
      address: 'Street 1, DHA',
      scheduledAt: slot,
      timeSlot: '10:00 AM - 12:00 PM',
    },
  });
  const b2 = await req('/api/bookings', {
    method: 'POST',
    token,
    body: {
      serviceId: 'S001',
      providerProfileId: provProfileId,
      area: 'DHA',
      address: 'Street 2, DHA',
      scheduledAt: slot,
      timeSlot: '02:00 PM - 04:00 PM',
    },
  });

  const booking1Id = b1.data.booking._id;
  const booking2Id = b2.data.booking._id;
  const key1 = 'idem-key-booking-one-0001';

  // Pay booking 1 once
  const pay1 = await req(`/api/wallet/pay/${booking1Id}`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': key1 },
  });
  assert.equal(pay1.status, 201);
  assert.equal(pay1.data.idempotentReplay, false);
  const balanceAfterPay1 = pay1.data.wallet.balancePkr;

  // Replay identical Idempotency-Key -> returns existing result (200), NO double deduction
  const pay1Retry = await req(`/api/wallet/pay/${booking1Id}`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': key1 },
  });
  assert.equal(pay1Retry.status, 200);
  assert.equal(pay1Retry.data.idempotentReplay, true);
  assert.equal(pay1Retry.data.payment.receiptNumber, pay1.data.payment.receiptNumber);
  assert.equal(pay1Retry.data.wallet.balancePkr, balanceAfterPay1);

  // Reuse key1 for booking 2 -> rejected with 409 IDEMPOTENCY_CONFLICT
  const keyReuseMismatch = await req(`/api/wallet/pay/${booking2Id}`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': key1 },
  });
  assert.equal(keyReuseMismatch.status, 409);

  // Balance is now 5000 - 4250 = 750 (< 4250). Paying booking 2 MUST fail with 400 Insufficient Balance
  const lowBalancePay = await req(`/api/wallet/pay/${booking2Id}`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': 'idem-key-booking-two-low' },
  });
  assert.equal(lowBalancePay.status, 400);

  // Top up PKR 5000 and race two simultaneous payments with DIFFERENT keys on booking 2 -> only one can succeed!
  await req('/api/wallet/topup', {
    method: 'POST',
    token,
    body: { amountPkr: 5000 },
  });

  const [race1, race2] = await Promise.all([
    req(`/api/wallet/pay/${booking2Id}`, {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'race-key-alpha-001' },
    }),
    req(`/api/wallet/pay/${booking2Id}`, {
      method: 'POST',
      token,
      headers: { 'Idempotency-Key': 'race-key-beta-002' },
    }),
  ]);
  const raceStatuses = [race1.status, race2.status].sort();
  assert.deepEqual(raceStatuses, [201, 409]);

  // Verify receipt endpoint works for owner
  const receiptRes = await req(`/api/wallet/receipts/${booking1Id}`, { token });
  assert.equal(receiptRes.status, 200);
  assert.equal(receiptRes.data.receipt.trackingNumber, b1.data.booking.trackingNumber);
});

test('13-14 & 16. Socket.IO auth & room security, notification ownership, and real Admin aggregations', async () => {
  // Unauthenticated socket MUST be rejected
  await assert.rejects(
    new Promise((resolve, reject) => {
      const sock = ioClient(baseUrl, { transports: ['websocket'] });
      sock.on('connect', () => {
        sock.close();
        resolve('connected');
      });
      sock.on('connect_error', (err) => {
        sock.close();
        reject(err);
      });
    })
  );

  // Authenticated customer connects and tries to join another customer's booking room -> denied
  const regOther = await req('/api/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Socket Outsider',
      email: 'socket.outsider@sahulat.pk',
      password: 'Password123',
      role: 'Customer',
    },
  });
  const laraibLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.customerEmail,
      password: env.demoAccounts.customerPassword,
    },
  });
  const laraibBookings = await req('/api/bookings', { token: laraibLogin.data.token });
  const laraibBookingId = laraibBookings.data.bookings[0]._id;

  const sock = ioClient(baseUrl, {
    transports: ['websocket'],
    auth: { token: regOther.data.token },
  });

  await new Promise((resolve, reject) => {
    sock.on('connect', resolve);
    sock.on('connect_error', reject);
  });

  const joinResult = await new Promise((resolve) => {
    sock.emit('booking:join', { bookingId: laraibBookingId }, resolve);
  });
  assert.equal(joinResult.ok, false);
  sock.close();

  // Notification ownership: outsider cannot mark Laraib's notification as read
  const laraibNotifs = await req('/api/notifications', { token: laraibLogin.data.token });
  const targetNotifId = laraibNotifs.data.notifications[0]._id;
  const crossMark = await req(`/api/notifications/${targetNotifId}/read`, {
    method: 'PATCH',
    token: regOther.data.token,
  });
  assert.equal(crossMark.status, 403);

  // Admin aggregations reflect real created bookings and simulated revenue
  const adminLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.adminEmail,
      password: env.demoAccounts.adminPassword,
    },
  });
  const analytics = await req('/api/admin/analytics', { token: adminLogin.data.token });
  assert.equal(analytics.status, 200);
  assert.ok(analytics.data.summary.liveBookingsCount >= 4);
  assert.ok(analytics.data.summary.liveRevenuePkr > 0);
  assert.ok(Array.isArray(analytics.data.bookingsByStatus));
  assert.ok(Array.isArray(analytics.data.bookingsByCategory));
  assert.ok(Array.isArray(analytics.data.bookingsByArea));
});

test('17. Atomic cancellation & refund consistency for Paid bookings (free & late fee)', async () => {
  const reg = await req('/api/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Refund Tester',
      email: 'refund.tester@sahulat.pk',
      password: 'Password123',
      role: 'Customer',
      area: 'DHA',
    },
  });
  assert.equal(reg.status, 201);
  const token = reg.data.token;

  // Top up enough for 2 AC Repair bookings (4250 * 2 = 8500; starts with 5000)
  await req('/api/wallet/topup', {
    method: 'POST',
    token,
    body: { amountPkr: 5000 },
  });

  const provLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.providerEmail,
      password: env.demoAccounts.providerPassword,
    },
  });
  const provProfileId = provLogin.data.providerProfile._id;

  // Booking A: > 2 hours from now (free cancellation -> 100% refund)
  const freeSlot = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
  const bFree = await req('/api/bookings', {
    method: 'POST',
    token,
    body: {
      serviceId: 'S001',
      providerProfileId: provProfileId,
      area: 'DHA',
      address: 'House 8, DHA Phase 2',
      scheduledAt: freeSlot,
      timeSlot: '10:00 AM - 12:00 PM',
    },
  });
  assert.equal(bFree.status, 201);

  const payFree = await req(`/api/wallet/pay/${bFree.data.booking._id}`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': 'refund-free-pay-0001' },
  });
  assert.equal(payFree.status, 201);
  const balAfterFreePay = payFree.data.wallet.balancePkr;

  const cancelFree = await req(`/api/bookings/${bFree.data.booking._id}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'Cancelled', reason: 'Schedule moved' },
  });
  assert.equal(cancelFree.status, 200);
  assert.equal(cancelFree.data.booking.paymentStatus, 'Refunded');
  assert.equal(cancelFree.data.transition.cancellationFeePkr, 0);
  assert.equal(cancelFree.data.transition.refundAmountPkr, 4250);

  const walletAfterFreeRefund = await req('/api/wallet', { token });
  assert.equal(walletAfterFreeRefund.data.wallet.balancePkr, balAfterFreePay + 4250);
  assert.ok(
    walletAfterFreeRefund.data.transactions.some(
      (tx) => tx.type === 'Refund' && tx.referenceId === bFree.data.booking.trackingNumber && tx.amountPkr === 4250
    )
  );

  // Booking B: < 2 hours from now in Home Services (PKR 200 late fee -> refunds 4050)
  const lateSlot = new Date(Date.now() + 45 * 60 * 1000).toISOString();
  const bLate = await req('/api/bookings', {
    method: 'POST',
    token,
    body: {
      serviceId: 'S001',
      providerProfileId: provProfileId,
      area: 'DHA',
      address: 'House 9, DHA Phase 2',
      scheduledAt: lateSlot,
      timeSlot: '12:00 PM - 02:00 PM',
    },
  });
  assert.equal(bLate.status, 201);

  const payLate = await req(`/api/wallet/pay/${bLate.data.booking._id}`, {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': 'refund-late-pay-0002' },
  });
  assert.equal(payLate.status, 201);
  const balAfterLatePay = payLate.data.wallet.balancePkr;

  const cancelLate = await req(`/api/bookings/${bLate.data.booking._id}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'Cancelled', reason: 'Last minute change' },
  });
  assert.equal(cancelLate.status, 200);
  assert.equal(cancelLate.data.booking.paymentStatus, 'Refunded');
  assert.equal(cancelLate.data.transition.cancellationFeePkr, 200);
  assert.equal(cancelLate.data.transition.refundAmountPkr, 4050);

  const walletAfterLateRefund = await req('/api/wallet', { token });
  assert.equal(walletAfterLateRefund.data.wallet.balancePkr, balAfterLatePay + 4050);
});

test('18. Portable backend/data CSV pack loads all authentic synthetic datasets without root path dependencies', async () => {
  const { loadSahulatDataPack } = await import('../services/csvImporter.js');
  const pack = loadSahulatDataPack();
  assert.equal(pack.services.length, 17);
  assert.equal(pack.providers.length, 180);
  assert.equal(pack.customers.length, 1200);
  assert.equal(pack.historicalBookings.length, 8073);
  assert.equal(pack.historicalPayments.length, 5088);
});

test('19. Google authentication: unconfigured 503, verified Customer role only, and 409 on existing password account', async () => {
  const { setGoogleVerifierForTests } = await import('../services/googleAuthService.js');

  // Unconfigured server refuses to simulate Google auth -> 503
  setGoogleVerifierForTests(null);
  const unconfigured = await req('/api/auth/google', {
    method: 'POST',
    body: { idToken: 'fake-token' },
  });
  assert.equal(unconfigured.status, 503);

  try {
    // Rejects existing local password account without unsafe auto-linking -> 409
    setGoogleVerifierForTests(async () => ({
      sub: 'google-sub-laraib',
      email: env.demoAccounts.customerEmail,
      fullName: 'Laraib Khan',
      picture: 'https://example.com/avatar.jpg',
    }));
    const conflictRes = await req('/api/auth/google', {
      method: 'POST',
      body: { idToken: 'valid-token-for-existing-local-user' },
    });
    assert.equal(conflictRes.status, 409);

    // Creates fresh Google user strictly with Customer role
    setGoogleVerifierForTests(async () => ({
      sub: 'google-sub-new-user-01',
      email: 'google.customer@sahulat.pk',
      fullName: 'Hira Google',
      picture: 'https://example.com/hira.jpg',
    }));
    const created = await req('/api/auth/google', {
      method: 'POST',
      body: { idToken: 'valid-token-new-customer' },
    });
    assert.equal(created.status, 201);
    assert.ok(created.data.token);
    assert.equal(created.data.user.role, 'Customer');
    assert.equal(created.data.user.hasPassword, false);

    // Repeated sign-in succeeds with same Customer account
    const repeat = await req('/api/auth/google', {
      method: 'POST',
      body: { idToken: 'valid-token-new-customer' },
    });
    assert.equal(repeat.status, 200);
    assert.equal(repeat.data.user.id, created.data.user.id);
  } finally {
    setGoogleVerifierForTests(null);
  }
});

test('20. Password recovery & change password: 503 without SMTP, single-use reset, and session invalidation', async () => {
  const { setEmailTransporterForTests } = await import('../services/emailService.js');

  const reg = await req('/api/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Recovery User',
      email: 'recovery.user@sahulat.pk',
      password: 'OldPassword1',
      confirmPassword: 'OldPassword1',
      role: 'Customer',
    },
  });
  assert.equal(reg.status, 201);
  const oldSessionToken = reg.data.token;

  // Without SMTP config -> 503 honest error
  setEmailTransporterForTests(null);
  const noSmtpRes = await req('/api/auth/forgot-password', {
    method: 'POST',
    body: { email: 'recovery.user@sahulat.pk' },
  });
  assert.equal(noSmtpRes.status, 503);

  const sentMails = [];
  try {
    setEmailTransporterForTests({
      sendMail: async (mail) => {
        sentMails.push(mail);
      },
    });

    // Non-existent email returns identical 200 uniform response (no email enumeration)
    const unknownRes = await req('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'nonexistent.person@sahulat.pk' },
    });
    assert.equal(unknownRes.status, 200);
    assert.equal(sentMails.length, 0);

    // Existing email sends branded email without leaking token in API response
    const validReq = await req('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'recovery.user@sahulat.pk' },
    });
    assert.equal(validReq.status, 200);
    assert.equal(validReq.data.message, unknownRes.data.message);
    assert.equal(validReq.data.resetToken, undefined);
    assert.equal(sentMails.length, 1);

    const tokenMatch = /token=([a-f0-9]+)/.exec(sentMails[0].text);
    assert.ok(tokenMatch && tokenMatch[1]);
    const rawResetToken = tokenMatch[1];

    // Complete password reset
    const resetRes = await req('/api/auth/reset-password', {
      method: 'POST',
      body: {
        token: rawResetToken,
        newPassword: 'NewPassword2',
        confirmPassword: 'NewPassword2',
      },
    });
    assert.equal(resetRes.status, 200);

    // Reusing single-use token MUST fail (400)
    const replayReset = await req('/api/auth/reset-password', {
      method: 'POST',
      body: {
        token: rawResetToken,
        newPassword: 'AnotherPassword3',
        confirmPassword: 'AnotherPassword3',
      },
    });
    assert.equal(replayReset.status, 400);

    // Older JWT session invalidated via tokenVersion bump -> 401
    const oldSessionCheck = await req('/api/auth/me', { token: oldSessionToken });
    assert.equal(oldSessionCheck.status, 401);

    // New password logs in cleanly
    const newLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'recovery.user@sahulat.pk', password: 'NewPassword2' },
    });
    assert.equal(newLogin.status, 200);

    // Change password invalidates previous token & issues fresh rotated token
    const changeRes = await req('/api/auth/change-password', {
      method: 'POST',
      token: newLogin.data.token,
      body: {
        currentPassword: 'NewPassword2',
        newPassword: 'FinalPassword3',
        confirmPassword: 'FinalPassword3',
      },
    });
    assert.equal(changeRes.status, 200);
    assert.ok(changeRes.data.token);
    const staleAfterChange = await req('/api/auth/me', { token: newLogin.data.token });
    assert.equal(staleAfterChange.status, 401);
    const freshAfterChange = await req('/api/auth/me', { token: changeRes.data.token });
    assert.equal(freshAfterChange.status, 200);
  } finally {
    setEmailTransporterForTests(null);
  }
});

test('21. Profile settings ownership, protected fields block (403), and Cloudinary avatar strict check', async () => {
  const { setAvatarUploaderForTests } = await import('../services/cloudinaryService.js');

  const reg = await req('/api/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Profile Editor',
      email: 'profile.editor@sahulat.pk',
      password: 'Password123',
      role: 'Customer',
    },
  });
  const token = reg.data.token;

  // Protected role escalation attempt -> 403
  const escalateRes = await req('/api/auth/profile', {
    method: 'PATCH',
    token,
    body: { fullName: 'Hacked', role: 'Admin' },
  });
  assert.equal(escalateRes.status, 403);

  // Valid profile update -> 200
  const updateRes = await req('/api/auth/profile', {
    method: 'PATCH',
    token,
    body: {
      fullName: 'Profile Editor Updated',
      phone: '0300-7778889',
      area: 'Clifton',
      address: 'Block 4, Clifton',
      preferredLanguage: 'Roman Urdu',
    },
  });
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.data.user.fullName, 'Profile Editor Updated');
  assert.equal(updateRes.data.user.area, 'Clifton');
  assert.equal(updateRes.data.user.role, 'Customer');

  // Avatar upload without Cloudinary config -> 503
  setAvatarUploaderForTests(null);
  const pngMagic = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const avatarForm1 = new FormData();
  avatarForm1.append('avatar', new Blob([pngMagic], { type: 'image/png' }), 'avatar.png');
  const unconfAvatar = await req('/api/auth/profile/avatar', {
    method: 'POST',
    token,
    body: avatarForm1,
  });
  assert.equal(unconfAvatar.status, 503);

  try {
    setAvatarUploaderForTests(async ({ avatarId }) => ({
      avatarUrl: `https://res.cloudinary.com/demo/image/upload/${avatarId}.png`,
      avatarPublicId: `sahulat/avatars/${avatarId}`,
      storageProvider: 'cloudinary',
    }));
    const avatarForm2 = new FormData();
    avatarForm2.append('avatar', new Blob([pngMagic], { type: 'image/png' }), 'avatar.png');
    const okAvatar = await req('/api/auth/profile/avatar', {
      method: 'POST',
      token,
      body: avatarForm2,
    });
    assert.equal(okAvatar.status, 200);
    assert.ok(okAvatar.data.user.avatarUrl.includes('cloudinary.com'));
  } finally {
    setAvatarUploaderForTests(null);
  }
});

test('22-23. Reviews aggregation, provider availability calendar, slot conflicts (409), and cancellation release', async () => {
  const custReg = await req('/api/auth/register', {
    method: 'POST',
    body: {
      fullName: 'Schedule Reviewer',
      email: 'schedule.reviewer@sahulat.pk',
      password: 'Password123',
      role: 'Customer',
      area: 'DHA',
    },
  });
  const custToken = custReg.data.token;

  const provLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.providerEmail,
      password: env.demoAccounts.providerPassword,
    },
  });
  const provToken = provLogin.data.token;
  const provProfileId = provLogin.data.providerProfile._id;

  const { addDaysToDateKey, getKarachiTodayKey } = await import('../utils/availability.js');
  const blockedDay = addDaysToDateKey(getKarachiTodayKey(), 4);
  const openDay = addDaysToDateKey(getKarachiTodayKey(), 5);

  // Provider blocks blockedDay via availability endpoint
  const availUpdate = await req('/api/providers/me/availability', {
    method: 'PUT',
    token: provToken,
    body: {
      timezone: 'Asia/Karachi',
      weeklySchedule: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        dayOfWeek,
        enabled: true,
        slots: ['10:00 AM - 12:00 PM', '12:00 PM - 02:00 PM', '04:00 PM - 06:00 PM'],
      })),
      blockedDates: [blockedDay],
    },
  });
  assert.equal(availUpdate.status, 200);

  // Attempting to book on blockedDay fails (409 SLOT_UNAVAILABLE)
  const blockedAttempt = await req('/api/bookings', {
    method: 'POST',
    token: custToken,
    body: {
      serviceId: 'S001',
      providerProfileId: provProfileId,
      area: 'DHA',
      address: 'Street 10, DHA',
      scheduledAt: `${blockedDay}T10:00:00+05:00`,
      timeSlot: '10:00 AM - 12:00 PM',
    },
  });
  assert.equal(blockedAttempt.status, 409);

  // Concurrent bookings for identical slot on openDay -> one succeeds (201), one conflicts (409)
  const [slotRaceA, slotRaceB] = await Promise.all([
    req('/api/bookings', {
      method: 'POST',
      token: custToken,
      body: {
        serviceId: 'S001',
        providerProfileId: provProfileId,
        area: 'DHA',
        address: 'Street 11, DHA',
        scheduledAt: `${openDay}T10:00:00+05:00`,
        timeSlot: '10:00 AM - 12:00 PM',
      },
    }),
    req('/api/bookings', {
      method: 'POST',
      token: custToken,
      body: {
        serviceId: 'S001',
        providerProfileId: provProfileId,
        area: 'DHA',
        address: 'Street 12, DHA',
        scheduledAt: `${openDay}T10:00:00+05:00`,
        timeSlot: '10:00 AM - 12:00 PM',
      },
    }),
  ]);
  const raceResult = [slotRaceA.status, slotRaceB.status].sort();
  assert.deepEqual(raceResult, [201, 409]);

  const activeBooking = slotRaceA.status === 201 ? slotRaceA.data.booking : slotRaceB.data.booking;

  // Reviewing before completion rejected (400)
  const earlyReview = await req('/api/reviews', {
    method: 'POST',
    token: custToken,
    body: { bookingId: activeBooking._id, rating: 5, comment: 'Too early' },
  });
  assert.equal(earlyReview.status, 400);

  // Cancel active booking -> frees the slot immediately for rebooking
  const cancelRes = await req(`/api/bookings/${activeBooking._id}/status`, {
    method: 'PATCH',
    token: custToken,
    body: { status: 'Cancelled', reason: 'Rescheduling slot test' },
  });
  assert.equal(cancelRes.status, 200);

  const rebookRes = await req('/api/bookings', {
    method: 'POST',
    token: custToken,
    body: {
      serviceId: 'S001',
      providerProfileId: provProfileId,
      area: 'DHA',
      address: 'Street 13, DHA',
      scheduledAt: `${openDay}T10:00:00+05:00`,
      timeSlot: '10:00 AM - 12:00 PM',
    },
  });
  assert.equal(rebookRes.status, 201);
  const completedBookingId = rebookRes.data.booking._id;

  // Advance booking to Completed
  for (const st of ['Accepted', 'On the way', 'In Progress', 'Completed']) {
    const step = await req(`/api/bookings/${completedBookingId}/status`, {
      method: 'PATCH',
      token: provToken,
      body: { status: st },
    });
    assert.equal(step.status, 200);
  }

  // Submit review by owner -> 201, duplicate -> 409, updates provider ratingAvg & reviewCount
  const revRes = await req('/api/reviews', {
    method: 'POST',
    token: custToken,
    body: { bookingId: completedBookingId, rating: 5, comment: 'Spotless AC cooling fix!' },
  });
  assert.equal(revRes.status, 201);
  assert.equal(revRes.data.ratingSummary.ratingAvg, 5);
  assert.equal(revRes.data.ratingSummary.reviewCount, 1);

  const dupRev = await req('/api/reviews', {
    method: 'POST',
    token: custToken,
    body: { bookingId: completedBookingId, rating: 4, comment: 'Duplicate' },
  });
  assert.equal(dupRev.status, 409);
});

test('24-25. Admin CSV/PDF report exports (RBAC enforced) and Public highlights/contact endpoints', async () => {
  const custLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.customerEmail,
      password: env.demoAccounts.customerPassword,
    },
  });
  const adminLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: env.demoAccounts.adminEmail,
      password: env.demoAccounts.adminPassword,
    },
  });

  // Non-admin blocked from report export -> 403
  const forbiddenExport = await req('/api/admin/reports/export?type=bookings&format=csv', {
    token: custLogin.data.token,
  });
  assert.equal(forbiddenExport.status, 403);

  // Admin CSV export -> 200 text/csv
  const csvRes = await req('/api/admin/reports/export?type=bookings&format=csv&includeHistorical=false', {
    token: adminLogin.data.token,
  });
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.headers.get('content-type').includes('text/csv'));
  assert.ok(String(csvRes.data).includes('Live Platform'));

  // Admin PDF export -> 200 application/pdf starting with %PDF-
  const pdfRawRes = await fetch(
    `${baseUrl}/api/admin/reports/export?type=summary&format=pdf`,
    { headers: { Authorization: `Bearer ${adminLogin.data.token}` } }
  );
  assert.equal(pdfRawRes.status, 200);
  assert.ok(pdfRawRes.headers.get('content-type').includes('application/pdf'));
  const pdfBuf = Buffer.from(await pdfRawRes.arrayBuffer());
  assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');

  // Public highlights & Contact persistence
  const highlights = await req('/api/services/highlights');
  assert.equal(highlights.status, 200);
  assert.equal(highlights.data.stats.totalServicesCount, 17);
  assert.ok(Array.isArray(highlights.data.featuredProviders));

  const contactRes = await req('/api/contact', {
    method: 'POST',
    body: {
      fullName: 'Public Visitor',
      email: 'visitor@example.pk',
      category: 'General Inquiry',
      subject: 'Coverage in Clifton',
      message: 'Do you cover Clifton Block 2 for AC Repair?',
    },
  });
  assert.equal(contactRes.status, 201);
  assert.match(contactRes.data.submission.referenceId, /^MSG-/);
});


