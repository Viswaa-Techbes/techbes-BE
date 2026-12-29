const mongoose = require('mongoose');
const ExcelJS = require('exceljs');
const DailyAllowance = require('../../models/DailyAllowance');
const { getFullWeekdayName } = require('../../models/DailyAllowance');
const User = require('../../models/User');
const SystemSetting = require('../../models/SystemSetting');

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getDaysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function parseMonthYear(query = {}) {
  const now = new Date();
  let month = Number(query.month);
  let year = Number(query.year);
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    month = now.getMonth() + 1;
  }
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    year = now.getFullYear();
  }
  return { month, year };
}

function buildWeekBuckets(year, month) {
  const daysInMonth = getDaysInMonth(year, month);
  const shortM = MONTH_SHORT[month - 1];
  const buckets = [
    { key: 'week1', label: 'Week 1 (days 1–7)', startDay: 1, endDay: Math.min(7, daysInMonth) },
    { key: 'week2', label: 'Week 2 (days 8–14)', startDay: 8, endDay: Math.min(14, daysInMonth) },
    { key: 'week3', label: 'Week 3 (days 15–21)', startDay: 15, endDay: Math.min(21, daysInMonth) },
    { key: 'week4', label: 'Week 4 (days 22–28)', startDay: 22, endDay: Math.min(28, daysInMonth) },
  ];
  if (daysInMonth > 28) {
    buckets.push({
      key: 'week5',
      label: `Week 5 (29–${daysInMonth} ${shortM})`,
      startDay: 29,
      endDay: daysInMonth,
    });
  }
  return buckets;
}

function computeRegisterData({ entries, month, year, lunchCap }) {
  const daysInMonth = getDaysInMonth(year, month);
  const monthStr = String(month).padStart(2, '0');
  const entryMap = new Map(entries.map((e) => [e.date, e]));

  const rows = [];
  const totals = {
    lunchClaimed: 0,
    lunchApproved: 0,
    travel: 0,
    toll: 0,
    other: 0,
    kilometers: 0,
    totalClaimed: 0,
    totalReviewAmount: 0,
    entryCount: 0,
    approvedCount: 0,
    pendingCount: 0,
    rejectedCount: 0,
  };

  for (let d = 1; d <= daysInMonth; d++) {
    const dayStr = String(d).padStart(2, '0');
    const dateStr = `${year}-${monthStr}-${dayStr}`;
    const dayName = getFullWeekdayName(dateStr);
    const isSunday = dayName === 'Sunday';
    const e = entryMap.get(dateStr);

    if (e) {
      const lunchClaimed = round2(e.lunchClaimed);
      const lunchApproved = round2(
        typeof e.lunchApproved === 'number' && e.lunchApproved >= 0
          ? Math.min(e.lunchApproved, lunchCap)
          : Math.min(lunchClaimed, lunchCap)
      );
      const travel = round2(e.travel);
      const toll = round2(e.toll);
      const other = round2(e.other);
      const kilometers = round2(e.kilometers);
      const totalClaimed = round2(lunchClaimed + travel + toll + other);
      const reviewAmount = round2(lunchApproved + travel + toll + other);

      totals.lunchClaimed = round2(totals.lunchClaimed + lunchClaimed);
      totals.lunchApproved = round2(totals.lunchApproved + lunchApproved);
      totals.travel = round2(totals.travel + travel);
      totals.toll = round2(totals.toll + toll);
      totals.other = round2(totals.other + other);
      totals.kilometers = round2(totals.kilometers + kilometers);
      totals.totalClaimed = round2(totals.totalClaimed + totalClaimed);
      totals.totalReviewAmount = round2(totals.totalReviewAmount + reviewAmount);
      totals.entryCount++;
      if (e.managerStatus === 'Approved') totals.approvedCount++;
      else if (e.managerStatus === 'Rejected') totals.rejectedCount++;
      else totals.pendingCount++;

      rows.push({
        _id: e._id.toString(),
        date: dateStr,
        dayOfMonth: d,
        day: dayName,
        isSunday,
        hasEntry: true,
        fromLocation: e.fromLocation || '',
        workSiteTo: e.workSiteTo || '',
        lunchClaimed,
        lunchApproved,
        travel,
        toll,
        other,
        kilometers,
        expenseDetails: e.expenseDetails || '',
        totalClaimed,
        reviewAmount,
        managerStatus: e.managerStatus || 'Pending',
        remarks: e.remarks || '',
        receiptUrl: e.receiptUrl || '',
        reviewedAt: e.reviewedAt || null,
      });
    } else {
      rows.push({
        _id: null,
        date: dateStr,
        dayOfMonth: d,
        day: dayName,
        isSunday,
        hasEntry: false,
        fromLocation: '',
        workSiteTo: '',
        lunchClaimed: 0,
        lunchApproved: 0,
        travel: 0,
        toll: 0,
        other: 0,
        kilometers: 0,
        expenseDetails: '',
        totalClaimed: 0,
        reviewAmount: 0,
        managerStatus: '',
        remarks: '',
        receiptUrl: '',
        reviewedAt: null,
      });
    }
  }

  const weekBuckets = buildWeekBuckets(year, month).map((b) => {
    const bucketRows = rows.filter((r) => r.dayOfMonth >= b.startDay && r.dayOfMonth <= b.endDay);
    const lunchClaimed = round2(bucketRows.reduce((s, r) => s + r.lunchClaimed, 0));
    const lunchApproved = round2(bucketRows.reduce((s, r) => s + r.lunchApproved, 0));
    const travel = round2(bucketRows.reduce((s, r) => s + r.travel, 0));
    const toll = round2(bucketRows.reduce((s, r) => s + r.toll, 0));
    const other = round2(bucketRows.reduce((s, r) => s + r.other, 0));
    const totalClaimed = round2(bucketRows.reduce((s, r) => s + r.totalClaimed, 0));
    const totalPayable = round2(lunchApproved + travel + toll + other);
    return {
      key: b.key,
      label: b.label,
      startDay: b.startDay,
      endDay: b.endDay,
      lunchClaimed,
      lunchApproved,
      travel,
      toll,
      other,
      totalClaimed,
      totalPayable,
    };
  });

  return {
    month,
    year,
    monthName: MONTH_NAMES[month - 1],
    daysInMonth,
    lunchCap,
    rows,
    totals,
    weeklyBreakdown: weekBuckets,
  };
}

/**
 * Helper to compute Weekly / Monthly / Yearly allowance summaries for an employee.
 * Used by both Allowances API and Attendance Employee Overview API.
 */
async function getEmployeeAllowanceRollups(employeeId, year, month) {
  const lunchCap = await SystemSetting.getLunchAllowanceCap();
  const monthStr = String(month).padStart(2, '0');
  const yearPrefix = `${year}-`;
  const monthPrefix = `${year}-${monthStr}-`;

  const yearEntries = await DailyAllowance.find({
    employeeId,
    date: { $regex: `^${yearPrefix}` },
  }).lean();

  // Determine active week range (Mon-Sun of today if same month/year, else last 7 days of month)
  const now = new Date();
  let weekStartDate;
  let weekEndDate;
  if (now.getFullYear() === year && now.getMonth() + 1 === month) {
    const dow = now.getDay(); // 0=Sun..6=Sat
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    weekStartDate = new Date(Date.UTC(year, month - 1, now.getDate() + diffToMon));
    weekEndDate = new Date(weekStartDate.getTime() + 6 * 86400000);
  } else {
    const lastDay = getDaysInMonth(year, month);
    weekStartDate = new Date(Date.UTC(year, month - 1, Math.max(1, lastDay - 6)));
    weekEndDate = new Date(Date.UTC(year, month - 1, lastDay));
  }
  const weekStartStr = weekStartDate.toISOString().slice(0, 10);
  const weekEndStr = weekEndDate.toISOString().slice(0, 10);

  const sumBucket = (list) => {
    let claimed = 0;
    let approved = 0;
    let paidApproved = 0;
    let lunchApproved = 0;
    let travel = 0;
    let toll = 0;
    let other = 0;
    for (const e of list) {
      const lC = Number(e.lunchClaimed) || 0;
      const lA = Math.min(typeof e.lunchApproved === 'number' ? e.lunchApproved : lC, lunchCap);
      const tr = Number(e.travel) || 0;
      const tl = Number(e.toll) || 0;
      const ot = Number(e.other) || 0;
      const totC = lC + tr + tl + ot;
      const totA = lA + tr + tl + ot;
      claimed += totC;
      approved += totA;
      lunchApproved += lA;
      travel += tr;
      toll += tl;
      other += ot;
      if (e.managerStatus === 'Approved') {
        paidApproved += totA;
      }
    }
    return {
      claimed: round2(claimed),
      approved: round2(approved),
      paidApproved: round2(paidApproved),
      lunchApproved: round2(lunchApproved),
      travel: round2(travel),
      toll: round2(toll),
      other: round2(other),
      entries: list.length,
    };
  };

  const monthlyEntries = yearEntries.filter((e) => e.date.startsWith(monthPrefix));
  const weeklyEntries = yearEntries.filter((e) => e.date >= weekStartStr && e.date <= weekEndStr);

  return {
    lunchCap,
    weekRange: { start: weekStartStr, end: weekEndStr },
    weekly: sumBucket(weeklyEntries),
    monthly: sumBucket(monthlyEntries),
    yearly: sumBucket(yearEntries),
  };
}

/**
 * Build styled 3-sheet ExcelJS workbook matching TechBes_January27Allowance.xlsx
 */
async function buildAllowanceWorkbook({ employee, register }) {
  const { month, year, monthName, daysInMonth, lunchCap, rows, totals } = register;
  const lastDayRow = 4 + daysInMonth;
  const totalRow = lastDayRow + 1;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'TechBes Admin Panel';
  wb.created = new Date();

  const navyFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17365D' } };
  const blueHeaderFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };
  const sundayFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC7CE' } };
  const weekdayDateFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2F8' } };
  const zebraFormulaFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F6FA' } };
  const thinBorder = {
    top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
  };

  // ── Sheet 1: Monthly Allowance ───────────────────────────────────────────
  const ws = wb.addWorksheet('Monthly Allowance', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  ws.columns = [
    { key: 'date', width: 14 },
    { key: 'day', width: 12 },
    { key: 'from', width: 18 },
    { key: 'to', width: 22 },
    { key: 'lunchClaimed', width: 17 },
    { key: 'lunchApproved', width: 18 },
    { key: 'travel', width: 13 },
    { key: 'toll', width: 12 },
    { key: 'other', width: 12 },
    { key: 'details', width: 28 },
    { key: 'totalClaimed', width: 17 },
    { key: 'status', width: 26 },
  ];

  // Row 1: Title Banner
  ws.mergeCells('A1:L1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'TECHBES – MONTHLY EMPLOYEE ALLOWANCE & EXPENSE REGISTER';
  titleCell.fill = navyFill;
  titleCell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 13 };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(1).height = 28;

  // Row 2: Metadata
  const metaRow = ws.getRow(2);
  metaRow.values = [
    'Employee Name',
    employee?.name || '',
    'Month',
    monthName,
    'Year',
    year,
    'Department / Role',
    employee?.role ? String(employee.role).toUpperCase() : '',
    'Employee ID',
    employee?.employeeCode || employee?.employeeId || '',
    'Lunch Cap (₹)',
    lunchCap,
  ];
  metaRow.height = 22;
  metaRow.eachCell((cell, colNumber) => {
    cell.border = thinBorder;
    cell.alignment = { vertical: 'middle' };
    if (colNumber % 2 === 1) {
      cell.font = { bold: true, size: 10, color: { argb: 'FF1E293B' } };
      cell.fill = weekdayDateFill;
    } else {
      cell.font = { size: 10, color: { argb: 'FF0F172A' } };
    }
  });

  // Row 3: Note
  ws.mergeCells('A3:L3');
  const noteCell = ws.getCell('A3');
  noteCell.value = 'Enter records for the full month. Submit this same file weekly without deleting earlier entries.';
  noteCell.font = { italic: true, size: 9.5, color: { argb: 'FF475569' } };
  noteCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(3).height = 19;

  // Row 4: Headers
  const headerRow = ws.getRow(4);
  headerRow.values = [
    'Date',
    'Day',
    'From',
    'Work Site / To',
    'Lunch Claimed (₹)',
    'Lunch Approved (₹)',
    'Travel (₹)',
    'Toll (₹)',
    'Other (₹)',
    'Expense Details / Bill Ref',
    'Total Claimed (₹)',
    'Manager Status / Remarks',
  ];
  headerRow.height = 26;
  headerRow.eachCell((cell) => {
    cell.fill = blueHeaderFill;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = thinBorder;
  });

  // Daily rows
  rows.forEach((r, idx) => {
    const rowIdx = 5 + idx;
    const excelDate = new Date(Date.UTC(year, month - 1, r.dayOfMonth));
    const statusText = r.hasEntry
      ? (r.remarks ? `${r.managerStatus} - ${r.remarks}` : r.managerStatus)
      : '';

    const row = ws.getRow(rowIdx);
    row.getCell(1).value = excelDate;
    row.getCell(1).numFmt = 'DD-MMM-YYYY';
    row.getCell(2).value = r.day;
    row.getCell(3).value = r.fromLocation || null;
    row.getCell(4).value = r.workSiteTo || null;
    row.getCell(5).value = r.hasEntry && r.lunchClaimed > 0 ? r.lunchClaimed : null;
    row.getCell(6).value = {
      formula: `IF(E${rowIdx}="","",MIN(E${rowIdx},${lunchCap}))`,
      result: r.hasEntry && r.lunchClaimed > 0 ? Math.min(r.lunchClaimed, lunchCap) : '',
    };
    row.getCell(7).value = r.hasEntry && r.travel > 0 ? r.travel : null;
    row.getCell(8).value = r.hasEntry && r.toll > 0 ? r.toll : null;
    row.getCell(9).value = r.hasEntry && r.other > 0 ? r.other : null;
    row.getCell(10).value = r.expenseDetails || null;
    row.getCell(11).value = {
      formula: `SUM(E${rowIdx},G${rowIdx}:I${rowIdx})`,
      result: r.totalClaimed,
    };
    row.getCell(12).value = statusText || null;

    row.height = 19;
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      if (col > 12) return;
      cell.border = thinBorder;
      cell.font = { size: 9.5, color: { argb: 'FF0F172A' } };
      cell.alignment = {
        vertical: 'middle',
        horizontal: [1, 2, 12].includes(col) ? 'center' : ([5, 6, 7, 8, 9, 11].includes(col) ? 'right' : 'left'),
      };
      if ([5, 6, 7, 8, 9, 11].includes(col)) {
        cell.numFmt = '#,##0.00';
      }
      if (r.isSunday) {
        if ([1, 2, 6, 11].includes(col)) {
          cell.fill = sundayFill;
        }
      } else {
        if ([1, 2].includes(col)) {
          cell.fill = weekdayDateFill;
        } else if (idx % 2 === 1 && [6, 11].includes(col)) {
          cell.fill = zebraFormulaFill;
        }
      }
    });
  });

  // Total row
  const tRow = ws.getRow(totalRow);
  tRow.height = 23;
  for (let col = 1; col <= 12; col++) {
    const c = tRow.getCell(col);
    c.border = thinBorder;
    c.fill = navyFill;
    c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    c.alignment = { vertical: 'middle', horizontal: col === 10 ? 'center' : 'right' };
  }
  tRow.getCell(5).value = { formula: `SUM(E5:E${lastDayRow})`, result: totals.lunchClaimed };
  tRow.getCell(5).numFmt = '#,##0.00';
  tRow.getCell(6).value = { formula: `SUM(F5:F${lastDayRow})`, result: totals.lunchApproved };
  tRow.getCell(6).numFmt = '#,##0.00';
  tRow.getCell(7).value = { formula: `SUM(G5:G${lastDayRow})`, result: totals.travel };
  tRow.getCell(7).numFmt = '#,##0.00';
  tRow.getCell(8).value = { formula: `SUM(H5:H${lastDayRow})`, result: totals.toll };
  tRow.getCell(8).numFmt = '#,##0.00';
  tRow.getCell(9).value = { formula: `SUM(I5:I${lastDayRow})`, result: totals.other };
  tRow.getCell(9).numFmt = '#,##0.00';
  tRow.getCell(10).value = 'MONTH TOTAL';
  tRow.getCell(11).value = { formula: `SUM(K5:K${lastDayRow})`, result: totals.totalClaimed };
  tRow.getCell(11).numFmt = '#,##0.00';

  ws.autoFilter = `A4:L${lastDayRow}`;

  // ── Sheet 2: Instructions ────────────────────────────────────────────────
  const wsInst = wb.addWorksheet('Instructions');
  wsInst.columns = [
    { key: 'topic', width: 24 },
    { key: 'desc', width: 88 },
  ];
  wsInst.mergeCells('A1:B1');
  const instTitle = wsInst.getCell('A1');
  instTitle.value = 'TECHBES – EMPLOYEE ALLOWANCE REPORT: HOW TO USE';
  instTitle.fill = navyFill;
  instTitle.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 12 };
  instTitle.alignment = { vertical: 'middle', horizontal: 'center' };
  wsInst.getRow(1).height = 26;

  const instructions = [
    ['Employee details', `Employee name, month and year are prefilled for ${monthName} ${year}. Update the employee name and role as required.`],
    ['Daily records', `All ${daysInMonth} ${monthName} dates and weekdays are prefilled. Enter one row per date as applicable; leave non-working or no-expense days blank.`],
    ['Weekly submission', "Submit the same workbook at the end of every week. Keep previous weeks' entries; continue filling the next dates."],
    ['Lunch calculation', `Company policy caps approved lunch at ₹${lunchCap} per day. The template automatically computes MIN(claimed, ${lunchCap}).`],
    ['Supporting details', 'Enter bill numbers or explanations for toll and other expenses. Attach receipts as required by company policy.'],
    ['Manager review', 'Manager records approval status (Pending / Approved / Rejected) and remarks in the last column.'],
    ['Month-end', 'Submit the completed monthly file for final checking and reimbursement.'],
  ];

  instructions.forEach(([topic, desc], idx) => {
    const r = wsInst.getRow(3 + idx);
    r.getCell(1).value = topic;
    r.getCell(2).value = desc;
    r.height = 24;
    r.getCell(1).font = { bold: true, size: 10, color: { argb: 'FF1E293B' } };
    r.getCell(1).fill = weekdayDateFill;
    r.getCell(1).border = thinBorder;
    r.getCell(2).font = { size: 10, color: { argb: 'FF334155' } };
    r.getCell(2).alignment = { vertical: 'middle', wrapText: true };
    r.getCell(2).border = thinBorder;
  });

  // ── Sheet 3: Monthly Summary ─────────────────────────────────────────────
  const wsSum = wb.addWorksheet('Monthly Summary', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });
  wsSum.columns = [
    { width: 32 },
    { width: 16 },
    { width: 16 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 16 },
    { width: 24 },
  ];

  wsSum.mergeCells('A1:G1');
  const sumTitle = wsSum.getCell('A1');
  sumTitle.value = 'TECHBES – MONTHLY & WEEKLY EXPENSE SUMMARY';
  sumTitle.fill = navyFill;
  sumTitle.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 13 };
  sumTitle.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSum.getRow(1).height = 26;

  // Row 3: Employee / Month / Year links
  const sumMeta = wsSum.getRow(3);
  sumMeta.values = [
    'Employee',
    { formula: "'Monthly Allowance'!B2", result: employee?.name || '' },
    '',
    'Month',
    { formula: "'Monthly Allowance'!D2", result: monthName },
    'Year',
    { formula: "'Monthly Allowance'!F2", result: year },
  ];
  sumMeta.height = 22;
  [1, 4, 6].forEach((col) => {
    sumMeta.getCell(col).font = { bold: true, size: 10 };
    sumMeta.getCell(col).fill = weekdayDateFill;
  });

  // Row 5: Expense head header
  const headHeader = wsSum.getRow(5);
  headHeader.values = ['Expense Head', 'Claimed (₹)', 'Approved (₹)'];
  headHeader.height = 22;
  [1, 2, 3].forEach((col) => {
    const c = headHeader.getCell(col);
    c.fill = blueHeaderFill;
    c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    c.alignment = { vertical: 'middle', horizontal: col === 1 ? 'left' : 'right' };
    c.border = thinBorder;
  });

  const headRows = [
    ['Lunch', `'Monthly Allowance'!E${totalRow}`, `'Monthly Allowance'!F${totalRow}`, totals.lunchClaimed, totals.lunchApproved],
    ['Travel', `'Monthly Allowance'!G${totalRow}`, `'Monthly Allowance'!G${totalRow}`, totals.travel, totals.travel],
    ['Toll', `'Monthly Allowance'!H${totalRow}`, `'Monthly Allowance'!H${totalRow}`, totals.toll, totals.toll],
    ['Other', `'Monthly Allowance'!I${totalRow}`, `'Monthly Allowance'!I${totalRow}`, totals.other, totals.other],
  ];
  headRows.forEach(([label, claimedF, approvedF, claimedVal, approvedVal], idx) => {
    const r = wsSum.getRow(6 + idx);
    r.getCell(1).value = label;
    r.getCell(2).value = { formula: claimedF, result: claimedVal };
    r.getCell(3).value = { formula: approvedF, result: approvedVal };
    r.getCell(2).numFmt = '₹#,##0.00';
    r.getCell(3).numFmt = '₹#,##0.00';
    [1, 2, 3].forEach((col) => {
      r.getCell(col).border = thinBorder;
      r.getCell(col).font = { size: 10 };
    });
  });

  const totalClaimedRow = wsSum.getRow(11);
  totalClaimedRow.getCell(1).value = 'Total claimed';
  totalClaimedRow.getCell(1).font = { bold: true, size: 10 };
  totalClaimedRow.getCell(2).value = { formula: `'Monthly Allowance'!K${totalRow}`, result: totals.totalClaimed };
  totalClaimedRow.getCell(2).font = { bold: true, size: 10 };
  totalClaimedRow.getCell(2).numFmt = '₹#,##0.00';

  const totalReviewRow = wsSum.getRow(12);
  totalReviewRow.getCell(1).value = 'Total review amount (approved lunch + travel + toll + other)';
  totalReviewRow.getCell(1).font = { bold: true, size: 10, color: { argb: 'FF17365D' } };
  totalReviewRow.getCell(2).value = {
    formula: `SUM('Monthly Allowance'!F${totalRow},'Monthly Allowance'!G${totalRow},'Monthly Allowance'!H${totalRow},'Monthly Allowance'!I${totalRow})`,
    result: totals.totalReviewAmount,
  };
  totalReviewRow.getCell(2).font = { bold: true, size: 10, color: { argb: 'FF17365D' } };
  totalReviewRow.getCell(2).numFmt = '₹#,##0.00';

  // Weekly breakdown
  wsSum.getCell('A15').value = 'Weekly breakdown (calendar-day buckets)';
  wsSum.getCell('A15').font = { bold: true, size: 11, color: { argb: 'FF17365D' } };

  const wkHeader = wsSum.getRow(16);
  wkHeader.values = [
    'Week',
    'Lunch claimed',
    'Lunch approved',
    'Travel',
    'Toll',
    'Other',
    'Total claimed',
    'Total Approved / Payable (₹)',
  ];
  wkHeader.height = 24;
  for (let col = 1; col <= 8; col++) {
    const c = wkHeader.getCell(col);
    c.fill = blueHeaderFill;
    c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    c.alignment = { vertical: 'middle', horizontal: col === 1 ? 'left' : 'right', wrapText: true };
    c.border = thinBorder;
  }

  register.weeklyBreakdown.forEach((b, idx) => {
    const rIdx = 17 + idx;
    const r = wsSum.getRow(rIdx);
    const startDateRef = `DATE('Monthly Allowance'!$F$2,${month},${b.startDay})`;
    const endDateRef = `DATE('Monthly Allowance'!$F$2,${month},${b.endDay})`;
    const dateRange = `'Monthly Allowance'!$A$5:$A$${lastDayRow}`;

    r.getCell(1).value = b.label;
    r.getCell(2).value = {
      formula: `SUMIFS('Monthly Allowance'!$E$5:$E$${lastDayRow},${dateRange},">="&${startDateRef},${dateRange},"<="&${endDateRef})`,
      result: b.lunchClaimed,
    };
    r.getCell(3).value = {
      formula: `SUMIFS('Monthly Allowance'!$F$5:$F$${lastDayRow},${dateRange},">="&${startDateRef},${dateRange},"<="&${endDateRef})`,
      result: b.lunchApproved,
    };
    r.getCell(4).value = {
      formula: `SUMIFS('Monthly Allowance'!$G$5:$G$${lastDayRow},${dateRange},">="&${startDateRef},${dateRange},"<="&${endDateRef})`,
      result: b.travel,
    };
    r.getCell(5).value = {
      formula: `SUMIFS('Monthly Allowance'!$H$5:$H$${lastDayRow},${dateRange},">="&${startDateRef},${dateRange},"<="&${endDateRef})`,
      result: b.toll,
    };
    r.getCell(6).value = {
      formula: `SUMIFS('Monthly Allowance'!$I$5:$I$${lastDayRow},${dateRange},">="&${startDateRef},${dateRange},"<="&${endDateRef})`,
      result: b.other,
    };
    r.getCell(7).value = {
      formula: `SUMIFS('Monthly Allowance'!$K$5:$K$${lastDayRow},${dateRange},">="&${startDateRef},${dateRange},"<="&${endDateRef})`,
      result: b.totalClaimed,
    };
    r.getCell(8).value = {
      formula: `SUM(C${rIdx}:F${rIdx})`,
      result: b.totalPayable,
    };

    for (let col = 1; col <= 8; col++) {
      const c = r.getCell(col);
      c.border = thinBorder;
      c.font = { size: 10, bold: col === 8 };
      if (col >= 2 && col <= 7) c.numFmt = '#,##0.00';
      if (col === 8) c.numFmt = '₹#,##0.00';
      if (idx % 2 === 1) c.fill = zebraFormulaFill;
    }
  });

  return wb;
}

// ─── Employee Endpoints ──────────────────────────────────────────────────────

async function getMyAllowanceConfig(req, res, next) {
  try {
    const user = await User.findById(req.user.id)
      .select('travelAllowanceEnabled name employeeId employeeCode role')
      .lean();
    const [lunchAllowanceCap, travelRatePerKm] = await Promise.all([
      SystemSetting.getLunchAllowanceCap(),
      SystemSetting.getTravelRatePerKm(),
    ]);
    return res.json({
      success: true,
      data: {
        travelAllowanceEnabled: Boolean(user?.travelAllowanceEnabled),
        lunchAllowanceCap,
        travelRatePerKm,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function getMyAllowanceRegister(req, res, next) {
  try {
    const user = await User.findById(req.user.id)
      .select('name role employeeId employeeCode travelAllowanceEnabled')
      .lean();
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const { month, year } = parseMonthYear(req.query);
    const [lunchCap, travelRatePerKm] = await Promise.all([
      SystemSetting.getLunchAllowanceCap(),
      SystemSetting.getTravelRatePerKm(),
    ]);

    const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`;
    const entries = await DailyAllowance.find({
      employeeId: user._id,
      date: { $regex: `^${monthPrefix}` },
    })
      .sort({ date: 1 })
      .lean();

    const register = computeRegisterData({ entries, month, year, lunchCap });

    return res.json({
      success: true,
      data: {
        enabled: Boolean(user.travelAllowanceEnabled),
        lunchCap,
        travelRatePerKm,
        employee: {
          id: user._id.toString(),
          name: user.name,
          role: user.role,
          employeeCode: user.employeeCode || user.employeeId || '',
        },
        ...register,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function submitMyAllowanceEntry(req, res, next) {
  try {
    const user = await User.findById(req.user.id)
      .select('name role employeeId employeeCode travelAllowanceEnabled')
      .lean();
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    if (!user.travelAllowanceEnabled && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        code: 'TRAVEL_ALLOWANCE_DISABLED',
        message: 'Travel allowance submission is disabled for your account. Please contact Admin to enable it.',
      });
    }

    const rawDate = req.params.date || req.body.date || new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      return res.status(400).json({ success: false, message: 'Invalid date format. Use YYYY-MM-DD.' });
    }

    const lunchCap = await SystemSetting.getLunchAllowanceCap();
    const lunchClaimed = Math.max(0, round2(req.body.lunchClaimed));
    const lunchApproved = Math.min(lunchClaimed, lunchCap);
    const travel = Math.max(0, round2(req.body.travel));
    const toll = Math.max(0, round2(req.body.toll));
    const other = Math.max(0, round2(req.body.other));
    const kilometers = Math.max(0, round2(req.body.kilometers));
    const totalClaimed = round2(lunchClaimed + travel + toll + other);

    const payload = {
      employeeId: user._id,
      date: rawDate,
      day: getFullWeekdayName(rawDate),
      fromLocation: String(req.body.fromLocation || '').trim(),
      workSiteTo: String(req.body.workSiteTo || '').trim(),
      lunchClaimed,
      lunchApproved,
      lunchCapApplied: lunchCap,
      travel,
      toll,
      other,
      kilometers,
      expenseDetails: String(req.body.expenseDetails || '').trim(),
      receiptUrl: String(req.body.receiptUrl || '').trim(),
      totalClaimed,
      managerStatus: 'Pending',
    };

    const entry = await DailyAllowance.findOneAndUpdate(
      { employeeId: user._id, date: rawDate },
      { $set: payload },
      { upsert: true, new: true, runValidators: true }
    );

    const io = req.app.get('io') || global._socketIo;
    if (io) {
      io.to('admin_room').emit('allowanceUpdated', {
        employeeId: user._id.toString(),
        employeeName: user.name,
        date: rawDate,
        totalClaimed,
      });
    }

    return res.status(200).json({
      success: true,
      message: `Daily allowance for ${rawDate} saved successfully.`,
      data: entry,
    });
  } catch (err) {
    next(err);
  }
}

// ─── Admin Endpoints ─────────────────────────────────────────────────────────

async function listEmployeesForAllowances(req, res, next) {
  try {
    const { month, year } = parseMonthYear(req.query);
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`;
    const lunchCap = await SystemSetting.getLunchAllowanceCap();

    const employees = await User.find({
      role: { $in: ['technician', 'manager'] },
      isDeleted: { $ne: true },
    })
      .select('name role employeeId employeeCode mobileNumber phone travelAllowanceEnabled isApproved employeeStatus')
      .sort({ name: 1 })
      .lean();

    const monthEntries = await DailyAllowance.find({
      date: { $regex: `^${monthPrefix}` },
    }).lean();

    const byEmp = new Map();
    for (const e of monthEntries) {
      const id = e.employeeId.toString();
      if (!byEmp.has(id)) {
        byEmp.set(id, { entries: 0, totalClaimed: 0, totalReview: 0, pending: 0, approved: 0 });
      }
      const acc = byEmp.get(id);
      acc.entries++;
      const lC = Number(e.lunchClaimed) || 0;
      const lA = Math.min(typeof e.lunchApproved === 'number' ? e.lunchApproved : lC, lunchCap);
      const tr = Number(e.travel) || 0;
      const tl = Number(e.toll) || 0;
      const ot = Number(e.other) || 0;
      acc.totalClaimed = round2(acc.totalClaimed + lC + tr + tl + ot);
      acc.totalReview = round2(acc.totalReview + lA + tr + tl + ot);
      if (e.managerStatus === 'Approved') acc.approved++;
      else if (e.managerStatus === 'Pending') acc.pending++;
    }

    const data = employees.map((u) => {
      const stats = byEmp.get(u._id.toString()) || { entries: 0, totalClaimed: 0, totalReview: 0, pending: 0, approved: 0 };
      return {
        id: u._id.toString(),
        _id: u._id.toString(),
        name: u.name,
        role: u.role,
        employeeId: u.employeeId || '',
        employeeCode: u.employeeCode || u.employeeId || '',
        mobileNumber: u.mobileNumber || u.phone || '',
        isApproved: Boolean(u.isApproved),
        travelAllowanceEnabled: Boolean(u.travelAllowanceEnabled),
        monthStats: stats,
      };
    });

    return res.json({
      success: true,
      data,
      meta: { month, year, monthName: MONTH_NAMES[month - 1], lunchCap },
    });
  } catch (err) {
    next(err);
  }
}

async function toggleEmployeeTravelAllowance(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid employee ID' });
    }
    const user = await User.findById(id);
    if (!user) return res.status(404).json({ success: false, message: 'Employee not found' });

    const nextEnabled =
      typeof req.body?.enabled === 'boolean'
        ? req.body.enabled
        : !Boolean(user.travelAllowanceEnabled);

    user.travelAllowanceEnabled = nextEnabled;
    await user.save();

    const io = req.app.get('io') || global._socketIo;
    if (io) {
      io.emit('travelAllowanceToggled', {
        employeeId: user._id.toString(),
        travelAllowanceEnabled: nextEnabled,
      });
    }

    return res.json({
      success: true,
      message: `Travel allowance ${nextEnabled ? 'enabled' : 'disabled'} for ${user.name}`,
      data: {
        id: user._id.toString(),
        name: user.name,
        travelAllowanceEnabled: nextEnabled,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function getAdminAllowanceRegister(req, res, next) {
  try {
    const { employeeId } = req.query;
    if (!employeeId || !mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: 'Valid employeeId is required' });
    }
    const employee = await User.findById(employeeId)
      .select('name role employeeId employeeCode mobileNumber phone travelAllowanceEnabled')
      .lean();
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

    const { month, year } = parseMonthYear(req.query);
    const lunchCap = await SystemSetting.getLunchAllowanceCap();
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`;

    const entries = await DailyAllowance.find({
      employeeId: employee._id,
      date: { $regex: `^${monthPrefix}` },
    })
      .sort({ date: 1 })
      .lean();

    const register = computeRegisterData({ entries, month, year, lunchCap });

    return res.json({
      success: true,
      data: {
        employee: {
          id: employee._id.toString(),
          name: employee.name,
          role: employee.role,
          employeeId: employee.employeeId || '',
          employeeCode: employee.employeeCode || employee.employeeId || '',
          mobileNumber: employee.mobileNumber || employee.phone || '',
          travelAllowanceEnabled: Boolean(employee.travelAllowanceEnabled),
        },
        ...register,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function upsertAdminAllowanceEntry(req, res, next) {
  try {
    const { employeeId, date } = req.body;
    if (!employeeId || !mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: 'Valid employeeId is required' });
    }
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: 'Valid date (YYYY-MM-DD) is required' });
    }

    const lunchCap = await SystemSetting.getLunchAllowanceCap();
    const lunchClaimed = Math.max(0, round2(req.body.lunchClaimed));
    const lunchApproved =
      req.body.lunchApproved !== undefined && req.body.lunchApproved !== '' && req.body.lunchApproved !== null
        ? Math.max(0, Math.min(round2(req.body.lunchApproved), lunchCap))
        : Math.min(lunchClaimed, lunchCap);
    const travel = Math.max(0, round2(req.body.travel));
    const toll = Math.max(0, round2(req.body.toll));
    const other = Math.max(0, round2(req.body.other));
    const kilometers = Math.max(0, round2(req.body.kilometers));
    const totalClaimed = round2(lunchClaimed + travel + toll + other);

    const allowedStatuses = ['Pending', 'Approved', 'Rejected'];
    const managerStatus = allowedStatuses.includes(req.body.managerStatus)
      ? req.body.managerStatus
      : 'Pending';

    const entry = await DailyAllowance.findOneAndUpdate(
      { employeeId, date },
      {
        $set: {
          employeeId,
          date,
          day: getFullWeekdayName(date),
          fromLocation: String(req.body.fromLocation || '').trim(),
          workSiteTo: String(req.body.workSiteTo || '').trim(),
          lunchClaimed,
          lunchApproved,
          lunchCapApplied: lunchCap,
          travel,
          toll,
          other,
          kilometers,
          expenseDetails: String(req.body.expenseDetails || '').trim(),
          totalClaimed,
          managerStatus,
          remarks: String(req.body.remarks || '').trim(),
          reviewedBy: req.user?.id || null,
          reviewedAt: new Date(),
        },
      },
      { upsert: true, new: true, runValidators: true }
    );

    return res.json({ success: true, message: 'Allowance entry saved', data: entry });
  } catch (err) {
    next(err);
  }
}

async function updateAllowanceEntryStatus(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid allowance entry ID' });
    }
    const { managerStatus, remarks } = req.body;
    const allowedStatuses = ['Pending', 'Approved', 'Rejected'];
    if (!allowedStatuses.includes(managerStatus)) {
      return res.status(400).json({ success: false, message: 'managerStatus must be Pending, Approved, or Rejected' });
    }

    const entry = await DailyAllowance.findByIdAndUpdate(
      id,
      {
        $set: {
          managerStatus,
          ...(remarks !== undefined ? { remarks: String(remarks || '').trim() } : {}),
          reviewedBy: req.user?.id || null,
          reviewedAt: new Date(),
        },
      },
      { new: true }
    );
    if (!entry) return res.status(404).json({ success: false, message: 'Allowance entry not found' });

    return res.json({ success: true, message: `Status updated to ${managerStatus}`, data: entry });
  } catch (err) {
    next(err);
  }
}

async function exportAllowanceWorkbook(req, res, next) {
  try {
    const { employeeId } = req.query;
    if (!employeeId || !mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: 'Valid employeeId is required' });
    }
    const employee = await User.findById(employeeId)
      .select('name role employeeId employeeCode')
      .lean();
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

    const { month, year } = parseMonthYear(req.query);
    const lunchCap = await SystemSetting.getLunchAllowanceCap();
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`;

    const entries = await DailyAllowance.find({
      employeeId: employee._id,
      date: { $regex: `^${monthPrefix}` },
    })
      .sort({ date: 1 })
      .lean();

    const register = computeRegisterData({ entries, month, year, lunchCap });
    const workbook = await buildAllowanceWorkbook({ employee, register });

    const safeName = (employee.name || 'Employee').replace(/[^a-zA-Z0-9_-]+/g, '_');
    const filename = `TechBes_${register.monthName}${year}_${safeName}_Allowance.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
}

async function getAllowanceConfigAdmin(req, res, next) {
  try {
    const [lunchAllowanceCap, travelRatePerKm] = await Promise.all([
      SystemSetting.getLunchAllowanceCap(),
      SystemSetting.getTravelRatePerKm(),
    ]);
    return res.json({ success: true, data: { lunchAllowanceCap, travelRatePerKm } });
  } catch (err) {
    next(err);
  }
}

async function updateAllowanceConfigAdmin(req, res, next) {
  try {
    const updates = { updatedBy: req.user?.id || null };
    if (req.body.lunchAllowanceCap !== undefined) {
      const cap = Number(req.body.lunchAllowanceCap);
      if (Number.isNaN(cap) || cap < 0 || cap > 5000) {
        return res.status(400).json({ success: false, message: 'lunchAllowanceCap must be between 0 and 5000' });
      }
      updates.lunchAllowanceCap = cap;
    }
    if (req.body.travelRatePerKm !== undefined) {
      const rate = Number(req.body.travelRatePerKm);
      if (Number.isNaN(rate) || rate < 0 || rate > 500) {
        return res.status(400).json({ success: false, message: 'travelRatePerKm must be between 0 and 500' });
      }
      updates.travelRatePerKm = rate;
    }
    const doc = await SystemSetting.findOneAndUpdate(
      { key: 'global' },
      { $set: updates },
      { upsert: true, new: true }
    ).lean();
    return res.json({
      success: true,
      message: 'Allowance policy updated',
      data: {
        lunchAllowanceCap: doc.lunchAllowanceCap ?? 100,
        travelRatePerKm: doc.travelRatePerKm ?? 5,
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getMyAllowanceConfig,
  getMyAllowanceRegister,
  submitMyAllowanceEntry,
  listEmployeesForAllowances,
  toggleEmployeeTravelAllowance,
  getAdminAllowanceRegister,
  upsertAdminAllowanceEntry,
  updateAllowanceEntryStatus,
  exportAllowanceWorkbook,
  getAllowanceConfigAdmin,
  updateAllowanceConfigAdmin,
  getEmployeeAllowanceRollups,
  buildAllowanceWorkbook,
  computeRegisterData,
};
