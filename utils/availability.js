import { KARACHI_TIMEZONE, STANDARD_TIME_SLOTS } from './constants.js';
import { AppError } from './errors.js';

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Formats any Date or ISO string into a YYYY-MM-DD calendar key in Asia/Karachi (PKT, UTC+5).
 * Ensures customers and providers always align on Karachi dates regardless of browser/server TZ.
 */
export function toKarachiDateKey(dateInput) {
  if (typeof dateInput === 'string' && DATE_KEY_REGEX.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    throw new AppError('Invalid date provided for Karachi schedule.', 400, 'INVALID_SCHEDULE_DATE');
  }
  // en-CA produces ISO YYYY-MM-DD formatting reliably across Node ICU locales
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: KARACHI_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function getKarachiTodayKey(now = new Date()) {
  return toKarachiDateKey(now);
}

export function addDaysToDateKey(dateKey, days) {
  if (!DATE_KEY_REGEX.test(dateKey)) {
    throw new AppError('Date key must be YYYY-MM-DD.', 400, 'INVALID_DATE_KEY');
  }
  const [y, m, d] = dateKey.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + days));
  return utc.toISOString().slice(0, 10);
}

/**
 * Returns 0 (Sunday) .. 6 (Saturday) for a YYYY-MM-DD date key in Karachi.
 */
export function getKarachiDayOfWeek(dateKey) {
  if (!DATE_KEY_REGEX.test(dateKey)) {
    throw new AppError('Date key must be YYYY-MM-DD.', 400, 'INVALID_DATE_KEY');
  }
  const [y, m, d] = dateKey.split('-').map(Number);
  // Midday UTC corresponds to 17:00 PKT on the exact same calendar date
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
}

export function buildDefaultWeeklySchedule() {
  return [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
    dayOfWeek,
    enabled: true,
    slots: [...STANDARD_TIME_SLOTS],
  }));
}

export function normalizeProviderAvailability(rawAvailability) {
  const defaultWeekly = buildDefaultWeeklySchedule();
  if (!rawAvailability || typeof rawAvailability !== 'object') {
    return {
      timezone: KARACHI_TIMEZONE,
      weeklySchedule: defaultWeekly,
      blockedDates: [],
      customDateSlots: [],
    };
  }

  const weeklyMap = new Map(defaultWeekly.map((d) => [d.dayOfWeek, d]));
  if (Array.isArray(rawAvailability.weeklySchedule) && rawAvailability.weeklySchedule.length > 0) {
    for (const entry of rawAvailability.weeklySchedule) {
      const dow = Number(entry?.dayOfWeek);
      if (Number.isInteger(dow) && dow >= 0 && dow <= 6) {
        const cleanSlots = Array.isArray(entry.slots)
          ? entry.slots.filter((s) => STANDARD_TIME_SLOTS.includes(s))
          : [...STANDARD_TIME_SLOTS];
        weeklyMap.set(dow, {
          dayOfWeek: dow,
          enabled: entry.enabled !== false,
          slots: cleanSlots,
        });
      }
    }
  }

  const blockedDates = Array.isArray(rawAvailability.blockedDates)
    ? Array.from(new Set(rawAvailability.blockedDates.filter((d) => DATE_KEY_REGEX.test(String(d))))).sort()
    : [];

  const customDateSlots = Array.isArray(rawAvailability.customDateSlots)
    ? rawAvailability.customDateSlots
        .filter((c) => c && DATE_KEY_REGEX.test(String(c.date)))
        .map((c) => ({
          date: String(c.date),
          slots: Array.isArray(c.slots)
            ? c.slots.filter((s) => STANDARD_TIME_SLOTS.includes(s))
            : [],
        }))
    : [];

  return {
    timezone: KARACHI_TIMEZONE,
    weeklySchedule: Array.from(weeklyMap.values()).sort((a, b) => a.dayOfWeek - b.dayOfWeek),
    blockedDates,
    customDateSlots,
  };
}

export function validateAvailabilityPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new AppError('Availability payload is required.', 400, 'INVALID_AVAILABILITY');
  }
  const normalized = normalizeProviderAvailability(payload);
  return normalized;
}

/**
 * Computes which time slots a provider offers on a given YYYY-MM-DD Karachi date.
 */
export function getConfiguredSlotsForDate(providerProfile, dateKey) {
  const availability = normalizeProviderAvailability(providerProfile?.availability);
  if (availability.blockedDates.includes(dateKey)) {
    return [];
  }
  const custom = availability.customDateSlots.find((c) => c.date === dateKey);
  if (custom) {
    return [...custom.slots];
  }
  const dow = getKarachiDayOfWeek(dateKey);
  const dayRule = availability.weeklySchedule.find((w) => w.dayOfWeek === dow);
  if (!dayRule || !dayRule.enabled) {
    return [];
  }
  return [...dayRule.slots];
}

/**
 * Builds a multi-day Karachi availability calendar for customer slot picking or provider inspection.
 * Never leaks customer PII for booked slots—only exposes slot availability status.
 */
export function buildAvailabilityCalendar({
  providerProfile,
  activeBookings = [],
  startDateKey,
  days = 14,
}) {
  const safeStart = startDateKey && DATE_KEY_REGEX.test(startDateKey)
    ? startDateKey
    : getKarachiTodayKey();
  const safeDays = Math.min(Math.max(Number(days) || 14, 1), 31);

  const ACTIVE_SLOT_STATUSES = new Set(['Requested', 'Accepted', 'On the way', 'In Progress']);
  const bookedByDateSlot = new Set();
  for (const b of activeBookings) {
    if (!b || !ACTIVE_SLOT_STATUSES.has(b.status)) continue;
    const key = b.slotDateKey || (b.scheduledAt ? toKarachiDateKey(b.scheduledAt) : '');
    if (key && b.timeSlot) {
      bookedByDateSlot.add(`${key}::${b.timeSlot}`);
    }
  }

  const calendar = [];
  for (let i = 0; i < safeDays; i += 1) {
    const dateKey = addDaysToDateKey(safeStart, i);
    const configured = getConfiguredSlotsForDate(providerProfile, dateKey);
    const slots = STANDARD_TIME_SLOTS.map((slot) => {
      const isConfigured = configured.includes(slot);
      const isBooked = bookedByDateSlot.has(`${dateKey}::${slot}`);
      let status = 'available';
      if (!isConfigured) status = 'unavailable';
      else if (isBooked) status = 'booked';
      return {
        timeSlot: slot,
        status,
        available: status === 'available',
      };
    });

    calendar.push({
      date: dateKey,
      dayOfWeek: getKarachiDayOfWeek(dateKey),
      availableCount: slots.filter((s) => s.available).length,
      slots,
    });
  }

  return {
    timezone: KARACHI_TIMEZONE,
    startDate: safeStart,
    days: safeDays,
    calendar,
  };
}
