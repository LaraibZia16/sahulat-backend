import PDFDocument from 'pdfkit';
import { KARACHI_TIMEZONE } from '../utils/constants.js';

function csvEscape(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export function serializeToCsv(headers, rows) {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

function formatKarachiTimestamp(dateInput) {
  if (!dateInput) return '—';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-PK', {
    timeZone: KARACHI_TIMEZONE,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatPkr(num) {
  return `PKR ${(Number(num) || 0).toLocaleString('en-PK')}`;
}

/**
 * Generates a professionally formatted Sahulat PDF report using PDFKit.
 */
export async function generateAdminReportPdf({
  title,
  subtitle,
  filtersSummary,
  totals = [],
  columns = [],
  rows = [],
  footnote = '',
}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 80;

    // Branded Header Banner
    doc.rect(40, 36, pageWidth, 62).fill('#134E4A');
    doc
      .fillColor('#FFFFFF')
      .font('Helvetica-Bold')
      .fontSize(18)
      .text('Sahulat — Admin Report', 54, 48);
    doc
      .fillColor('#CCFBF1')
      .font('Helvetica')
      .fontSize(9)
      .text(`Generated (Karachi PKT): ${formatKarachiTimestamp(new Date())}`, 54, 72);

    doc
      .fillColor('#F59E0B')
      .font('Helvetica-Bold')
      .fontSize(10)
      .text(title, 54, 52, { align: 'right', width: pageWidth - 28 });

    doc.y = 112;
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(14).text(title, 40);
    if (subtitle) {
      doc.fillColor('#475569').font('Helvetica').fontSize(9.5).text(subtitle, 40, doc.y + 2);
    }

    // Applied Filters Box
    doc.y += 10;
    const filterBoxTop = doc.y;
    doc.roundedRect(40, filterBoxTop, pageWidth, 34, 6).fillAndStroke('#F8FAFC', '#CBD5E1');
    doc
      .fillColor('#0F766E')
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text('APPLIED FILTERS', 50, filterBoxTop + 7);
    doc
      .fillColor('#334155')
      .font('Helvetica')
      .fontSize(8.5)
      .text(filtersSummary || 'None (All Records)', 50, filterBoxTop + 18, {
        width: pageWidth - 20,
        ellipsis: true,
      });

    doc.y = filterBoxTop + 44;

    // Accurate Totals Summary Strip
    if (totals.length > 0) {
      const boxW = (pageWidth - (totals.length - 1) * 8) / totals.length;
      const stripTop = doc.y;
      totals.forEach((t, idx) => {
        const x = 40 + idx * (boxW + 8);
        doc.roundedRect(x, stripTop, boxW, 40, 6).fillAndStroke('#FFFFFF', '#E2E8F0');
        doc
          .fillColor('#64748B')
          .font('Helvetica-Bold')
          .fontSize(7.5)
          .text(String(t.label).toUpperCase(), x + 8, stripTop + 7, { width: boxW - 16 });
        doc
          .fillColor('#0F172A')
          .font('Helvetica-Bold')
          .fontSize(10.5)
          .text(String(t.value), x + 8, stripTop + 20, { width: boxW - 16 });
      });
      doc.y = stripTop + 52;
    }

    // Data Table
    const totalWeight = columns.reduce((s, c) => s + (c.weight || 1), 0);
    const colWidths = columns.map((c) => ((c.weight || 1) / totalWeight) * pageWidth);

    const drawTableHeader = () => {
      const headerY = doc.y;
      doc.rect(40, headerY, pageWidth, 22).fill('#0F766E');
      let x = 40;
      columns.forEach((col, i) => {
        doc
          .fillColor('#FFFFFF')
          .font('Helvetica-Bold')
          .fontSize(8)
          .text(col.label, x + 5, headerY + 7, {
            width: colWidths[i] - 10,
            align: col.align || 'left',
            ellipsis: true,
          });
        x += colWidths[i];
      });
      doc.y = headerY + 22;
    };

    drawTableHeader();

    if (rows.length === 0) {
      doc
        .fillColor('#64748B')
        .font('Helvetica')
        .fontSize(9.5)
        .text('No records matched the selected filters.', 40, doc.y + 14);
    } else {
      const maxRows = rows.slice(0, 500);
      maxRows.forEach((row, rIdx) => {
        if (doc.y > doc.page.height - 75) {
          doc.addPage();
          doc.y = 44;
          drawTableHeader();
        }
        const rowY = doc.y;
        const rowH = 19;
        if (rIdx % 2 === 1) {
          doc.rect(40, rowY, pageWidth, rowH).fill('#F8FAFC');
        }
        let x = 40;
        columns.forEach((col, i) => {
          const val = row[i] === null || row[i] === undefined ? '—' : String(row[i]);
          doc
            .fillColor('#0F172A')
            .font('Helvetica')
            .fontSize(7.8)
            .text(val, x + 5, rowY + 5, {
              width: colWidths[i] - 10,
              align: col.align || 'left',
              lineBreak: false,
              ellipsis: true,
            });
          x += colWidths[i];
        });
        doc.y = rowY + rowH;
      });
    }

    if (footnote) {
      doc.moveDown(1);
      doc
        .fillColor('#475569')
        .font('Helvetica-Oblique')
        .fontSize(8)
        .text(footnote, 40, doc.y, { width: pageWidth });
    }

    // Page numbers
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      doc
        .fillColor('#94A3B8')
        .font('Helvetica')
        .fontSize(8)
        .text(`Page ${i + 1} of ${range.count} · Sahulat Marketplace`, 40, doc.page.height - 28, {
          width: pageWidth,
          align: 'center',
        });
    }

    doc.end();
  });
}

export function buildReportPayload({ type, data }) {
  if (type === 'bookings') {
    const liveCount = data.liveItems.length;
    const histCount = data.historicalItems.length;
    const liveTotalPkr = data.liveItems.reduce((s, b) => s + (Number(b.quotedPricePkr) || 0), 0);
    const histTotalPkr = data.historicalItems.reduce((s, b) => s + (Number(b.quotedPricePkr) || 0), 0);

    const headers = [
      'Source',
      'Tracking / ID',
      'Service',
      'Category',
      'Area',
      'Status',
      'Payment Status',
      'Scheduled Date (PKT)',
      'Amount (PKR)',
    ];
    const combinedRows = [
      ...data.liveItems.map((b) => [
        'Live Platform',
        b.trackingNumber,
        b.serviceName,
        b.category,
        b.area,
        b.status,
        b.paymentStatus,
        formatKarachiTimestamp(b.scheduledAt),
        Number(b.quotedPricePkr) || 0,
      ]),
      ...data.historicalItems.map((h) => [
        'Historical Dataset',
        h.externalBookingId,
        h.serviceName,
        h.category,
        h.area,
        h.legacyStatus,
        'Historical',
        formatKarachiTimestamp(h.scheduledAt),
        Number(h.quotedPricePkr) || 0,
      ]),
    ];

    return {
      title: 'Bookings Report',
      subtitle: 'Distinguishes live Sahulat marketplace bookings from imported historical CSV dataset records.',
      totals: [
        { label: 'Live Bookings', value: liveCount.toLocaleString('en-PK') },
        { label: 'Live Quoted Value', value: formatPkr(liveTotalPkr) },
        { label: 'Historical Records', value: histCount.toLocaleString('en-PK') },
        { label: 'Historical Value', value: formatPkr(histTotalPkr) },
      ],
      headers,
      rows: combinedRows,
      pdfColumns: [
        { label: 'Source', weight: 1.1 },
        { label: 'Tracking / ID', weight: 1.2 },
        { label: 'Service', weight: 1.5 },
        { label: 'Area', weight: 1.1 },
        { label: 'Status', weight: 1.0 },
        { label: 'Date (PKT)', weight: 1.3 },
        { label: 'PKR', weight: 0.9, align: 'right' },
      ],
      pdfRows: combinedRows.map((r) => [r[0], r[1], r[2], r[4], r[5], r[7], r[8].toLocaleString('en-PK')]),
      footnote:
        data.historicalItems.length > 500
          ? 'Note: PDF table displays up to 500 records for readability while totals reflect all matched records. Download CSV for full raw rows.'
          : '',
    };
  }

  if (type === 'payments') {
    const liveSucceeded = data.livePayments.filter((p) => p.status === 'Succeeded');
    const liveRefunded = data.livePayments.filter((p) => p.status === 'Refunded');
    const liveRevenuePkr = liveSucceeded.reduce((s, p) => s + (Number(p.amountPkr) || 0), 0);
    const liveRefundedPkr = liveRefunded.reduce((s, p) => s + (Number(p.amountPkr) || 0), 0);
    const histValid = data.historicalPayments.filter((p) => !p.isFlaggedFraud);
    const histRevenuePkr = histValid.reduce((s, p) => s + (Number(p.amountPkr) || 0), 0);

    const headers = [
      'Source',
      'Receipt / Payment ID',
      'Tracking / Booking Ref',
      'Method',
      'Status',
      'Timestamp (PKT)',
      'Amount (PKR)',
    ];
    const combinedRows = [
      ...data.livePayments.map((p) => [
        'Simulated Live Wallet',
        p.receiptNumber,
        p.trackingNumber,
        p.method,
        p.status,
        formatKarachiTimestamp(p.paidAt || p.createdAt),
        Number(p.amountPkr) || 0,
      ]),
      ...data.historicalPayments.map((h) => [
        h.isFlaggedFraud ? 'Historical (Flagged)' : 'Historical Dataset',
        h.externalPaymentId,
        h.externalBookingId,
        h.method,
        h.isFlaggedFraud ? 'Flagged' : 'Historical',
        formatKarachiTimestamp(h.paidAt),
        Number(h.amountPkr) || 0,
      ]),
    ];

    return {
      title: 'Payments & Simulated Revenue Report',
      subtitle: 'Simulated Sahulat Wallet payments are separated from imported historical dataset records.',
      totals: [
        { label: 'Live Wallet Txns', value: data.livePayments.length.toLocaleString('en-PK') },
        { label: 'Live Simulated Rev', value: formatPkr(liveRevenuePkr) },
        { label: 'Live Refunded', value: formatPkr(liveRefundedPkr) },
        { label: 'Historical Rev', value: formatPkr(histRevenuePkr) },
      ],
      headers,
      rows: combinedRows,
      pdfColumns: [
        { label: 'Source', weight: 1.3 },
        { label: 'Receipt / ID', weight: 1.2 },
        { label: 'Booking Ref', weight: 1.2 },
        { label: 'Method', weight: 1.1 },
        { label: 'Status', weight: 0.9 },
        { label: 'Paid (PKT)', weight: 1.3 },
        { label: 'PKR', weight: 0.9, align: 'right' },
      ],
      pdfRows: combinedRows.map((r) => [r[0], r[1], r[2], r[3], r[4], r[5], r[6].toLocaleString('en-PK')]),
      footnote:
        'All live wallet balances and payments are simulated PKR transactions for demonstration.',
    };
  }

  if (type === 'providers') {
    const verified = data.providers.filter((p) => p.verificationStatus === 'Verified').length;
    const pending = data.providers.filter((p) => p.verificationStatus === 'Pending').length;
    const rejected = data.providers.filter((p) => p.verificationStatus === 'Rejected').length;

    const headers = [
      'Provider Name',
      'Service',
      'Category',
      'Areas Served',
      'Experience (Yrs)',
      'Verification Status',
      'Rating Avg',
      'Reviews',
    ];
    const rows = data.providers.map((p) => [
      p.providerName,
      p.serviceName,
      p.category,
      (p.areasServed || []).join('; '),
      p.yearsExperience ?? 0,
      p.verificationStatus,
      p.reviewCount > 0 ? Number(p.ratingAvg).toFixed(2) : 'No reviews',
      p.reviewCount ?? 0,
    ]);

    return {
      title: 'Provider Verification Report',
      subtitle: 'Verification statuses, service categories, areas served, and review summaries.',
      totals: [
        { label: 'Total Providers', value: data.providers.length.toLocaleString('en-PK') },
        { label: 'Verified', value: verified.toLocaleString('en-PK') },
        { label: 'Pending', value: pending.toLocaleString('en-PK') },
        { label: 'Rejected', value: rejected.toLocaleString('en-PK') },
      ],
      headers,
      rows,
      pdfColumns: [
        { label: 'Provider', weight: 1.4 },
        { label: 'Service', weight: 1.2 },
        { label: 'Category', weight: 1.1 },
        { label: 'Areas', weight: 1.5 },
        { label: 'Status', weight: 0.9 },
        { label: 'Reviews', weight: 0.8, align: 'right' },
      ],
      pdfRows: rows.map((r) => [r[0], r[1], r[2], r[3], r[5], `${r[6]} (${r[7]})`]),
    };
  }

  // 'summary' — Booking Status Summaries
  const headers = ['Source', 'Status', 'Booking Count', 'Total Quoted PKR'];
  const rows = [
    ...data.liveSummary.map((s) => ['Live Platform', s.status, s.count, s.totalPkr]),
    ...data.historicalSummary.map((s) => ['Historical Dataset', s.status, s.count, s.totalPkr]),
  ];
  const liveTotalCount = data.liveSummary.reduce((s, r) => s + r.count, 0);
  const histTotalCount = data.historicalSummary.reduce((s, r) => s + r.count, 0);
  const liveTotalPkr = data.liveSummary.reduce((s, r) => s + r.totalPkr, 0);

  return {
    title: 'Booking Status Summary Report',
    subtitle: 'Status-by-status distribution comparing live workflows against historical dataset figures.',
    totals: [
      { label: 'Live Bookings', value: liveTotalCount.toLocaleString('en-PK') },
      { label: 'Live Value', value: formatPkr(liveTotalPkr) },
      { label: 'Historical Bookings', value: histTotalCount.toLocaleString('en-PK') },
      { label: 'Combined Total', value: (liveTotalCount + histTotalCount).toLocaleString('en-PK') },
    ],
    headers,
    rows,
    pdfColumns: [
      { label: 'Source', weight: 1.5 },
      { label: 'Booking Status', weight: 1.5 },
      { label: 'Count', weight: 1.0, align: 'right' },
      { label: 'Total Quoted PKR', weight: 1.2, align: 'right' },
    ],
    pdfRows: rows.map((r) => [r[0], r[1], r[2].toLocaleString('en-PK'), r[3].toLocaleString('en-PK')]),
  };
}
