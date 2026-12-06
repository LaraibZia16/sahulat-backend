import { AppError, asyncHandler } from '../utils/errors.js';
import {
  adminListBookings,
  adminListPayments,
  adminListProviders,
  adminListUsers,
  getAdminAnalyticsOverview,
  getAdminReportData,
} from '../services/dataStore.js';
import {
  buildReportPayload,
  generateAdminReportPdf,
  serializeToCsv,
} from '../services/reportService.js';

const VALID_REPORT_TYPES = ['bookings', 'payments', 'providers', 'summary'];
const VALID_REPORT_FORMATS = ['csv', 'pdf'];

export const getDashboardAnalytics = asyncHandler(async (req, res) => {
  const includeHistorical = req.query.includeHistorical !== 'false';
  const analytics = await getAdminAnalyticsOverview({ includeHistorical });
  res.json(analytics);
});

export const getProvidersAdmin = asyncHandler(async (req, res) => {
  const { status = '', search = '', page = 1, limit = 20 } = req.query;
  const result = await adminListProviders({ status, search, page, limit });
  res.json(result);
});

export const getUsersAdmin = asyncHandler(async (req, res) => {
  const { role = '', search = '', page = 1, limit = 20 } = req.query;
  const result = await adminListUsers({ role, search, page, limit });
  res.json(result);
});

export const getBookingsAdmin = asyncHandler(async (req, res) => {
  const { status = '', category = '', area = '', search = '', page = 1, limit = 20 } = req.query;
  const result = await adminListBookings({ status, category, area, search, page, limit });
  res.json(result);
});

export const getPaymentsAdmin = asyncHandler(async (req, res) => {
  const { search = '', page = 1, limit = 20 } = req.query;
  const result = await adminListPayments({ search, page, limit });
  res.json(result);
});

export const exportAdminReport = asyncHandler(async (req, res) => {
  const {
    type = 'bookings',
    format = 'csv',
    startDate = '',
    endDate = '',
    category = '',
    area = '',
    status = '',
    includeHistorical = 'true',
  } = req.query;

  if (!VALID_REPORT_TYPES.includes(type)) {
    throw new AppError(
      `Unsupported report type "${type}". Choose bookings, payments, providers, or summary.`,
      400,
      'INVALID_REPORT_TYPE'
    );
  }
  if (!VALID_REPORT_FORMATS.includes(format)) {
    throw new AppError(
      `Unsupported export format "${format}". Choose csv or pdf.`,
      400,
      'INVALID_REPORT_FORMAT'
    );
  }

  const withHistorical = includeHistorical !== 'false';
  const data = await getAdminReportData({
    type,
    startDate,
    endDate,
    category,
    area,
    status,
    includeHistorical: withHistorical,
  });

  const payload = buildReportPayload({ type, data });
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `sahulat-${type}-report-${dateStamp}.${format}`;

  if (format === 'csv') {
    const csvContent = serializeToCsv(payload.headers, payload.rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(csvContent);
  }

  const filtersParts = [
    startDate ? `From: ${startDate}` : null,
    endDate ? `To: ${endDate}` : null,
    category && category !== 'All' ? `Category: ${category}` : null,
    area && area !== 'All' ? `Area: ${area}` : null,
    status && status !== 'All' ? `Status: ${status}` : null,
    `Historical CSV Included: ${withHistorical ? 'Yes' : 'No (Live Only)'}`,
  ].filter(Boolean);

  const pdfBuffer = await generateAdminReportPdf({
    title: payload.title,
    subtitle: payload.subtitle,
    filtersSummary: filtersParts.join('  |  '),
    totals: payload.totals,
    columns: payload.pdfColumns,
    rows: payload.pdfRows,
    footnote: payload.footnote,
  });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.send(pdfBuffer);
});
