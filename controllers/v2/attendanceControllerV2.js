const Attendance = require('../../models/Attendance');
const User = require('../../models/User');
const Job = require('../../models/Job');
const DailyAllowance = require('../../models/DailyAllowance');
const SystemSetting = require('../../models/SystemSetting');
const ExcelJS = require('exceljs');
const mongoose = require('mongoose');
const moment = require('moment');
const { getEmployeeAllowanceRollups } = require('./allowanceControllerV2');

const DAY_NAMES_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES_LIST = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function getDayInfo(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return { day: '', dayShort: '', dayLetter: '' };
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return {
    day: DAY_NAMES_FULL[dow],
    dayShort: DAY_NAMES_SHORT[dow],
    dayLetter: DAY_NAMES_SHORT[dow].slice(0, 1),
  };
}

function todayDateStr() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

async function adminClockIn(req, res, next) {
  try {
    const { userId } = req.body;
    if (!userId) return res.status(400).json({ success: false, message: 'userId required' });
    const user = await User.findById(userId).lean();
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    const date = todayDateStr();
    const existing = await Attendance.findOne({ userId, date });
    if (existing) return res.status(400).json({ success: false, message: 'Already clocked in today' });
    const rec = await Attendance.create({ userId, name: user.name, role: user.role, date, loginTime: new Date() });
    res.status(201).json({ success: true, data: rec });
  } catch (err) { next(err); }
}

async function adminClockOut(req, res, next) {
  try {
    const { userId } = req.body;
    if (!userId) return res.status(400).json({ success: false, message: 'userId required' });
    const date = todayDateStr();
    const rec = await Attendance.findOne({ userId, date });
    if (!rec) return res.status(404).json({ success: false, message: 'Attendance record not found' });
    if (rec.logoutTime) return res.status(400).json({ success: false, message: 'Already clocked out' });
    rec.logoutTime = new Date();
    rec.workingHours = Math.max(0, (rec.logoutTime - rec.loginTime) / (1000 * 60 * 60));
    await rec.save();
    res.json({ success: true, data: rec });
  } catch (err) { next(err); }
}

/**
 * Mark Attendance (Login)
 */
function normalizeLocationPayload(loc, fallbackBody = {}) {
  const src = loc && typeof loc === 'object' ? loc : fallbackBody;
  const lat = src.lat !== undefined && src.lat !== null ? Number(src.lat) : null;
  const lng = src.lng !== undefined && src.lng !== null ? Number(src.lng) : null;
  const address = typeof src.address === 'string' ? src.address.trim() : '';
  const timestamp = src.timestamp ? new Date(src.timestamp) : new Date();
  if (lat === null && lng === null && !address) return undefined;
  return {
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    address,
    timestamp: Number.isNaN(timestamp.getTime()) ? new Date() : timestamp,
  };
}

async function markAttendance(userId, meta = {}) {
  try {
    const today = moment().format('YYYY-MM-DD');
    const user = await User.findById(userId);
    if (!user) return null;

    const selfieUrl = meta.loginSelfieUrl || meta.selfieUrl || '';
    const loginLocation = normalizeLocationPayload(meta.loginLocation || meta.location, meta);

    let record = await Attendance.findOne({ userId, date: today });
    if (!record) {
      record = await Attendance.create({
        userId,
        name: user.name,
        role: user.role,
        date: today,
        loginTime: new Date(),
        status: 'present',
        ...(selfieUrl ? { loginSelfieUrl: selfieUrl } : {}),
        ...(loginLocation ? { loginLocation } : {}),
      });
      console.log(`[Attendance] Marked present for ${user.name} on ${today}`);
    } else if (selfieUrl || loginLocation) {
      if (selfieUrl) record.loginSelfieUrl = selfieUrl;
      if (loginLocation) record.loginLocation = loginLocation;
      record.status = 'present';
      await record.save();
    }
    return record;
  } catch (err) {
    console.error('[Attendance] Mark login error:', err.message);
    return null;
  }
}

/**
 * Mark Logout
 */
async function markLogout(userId, meta = {}) {
  try {
    const today = moment().format('YYYY-MM-DD');
    const record = await Attendance.findOne({ userId, date: today });
    const selfieUrl = meta.logoutSelfieUrl || meta.selfieUrl || '';
    const logoutLocation = normalizeLocationPayload(meta.logoutLocation || meta.location, meta);

    if (record && (!record.logoutTime || selfieUrl || logoutLocation)) {
      const now = new Date();
      const loginTime = record.loginTime || now;
      const hours = Math.max(0, (now - loginTime) / (1000 * 60 * 60));

      record.logoutTime = now;
      record.workingHours = parseFloat(hours.toFixed(2));
      if (selfieUrl) record.logoutSelfieUrl = selfieUrl;
      if (logoutLocation) record.logoutLocation = logoutLocation;
      await record.save();
      console.log(`[Attendance] Marked logout for ${record.name}. Hours: ${record.workingHours}`);
    }
    return record;
  } catch (err) {
    console.error('[Attendance] Mark logout error:', err.message);
    return null;
  }
}

function enrichLocation(loc) {
  if (!loc) return null;
  const hasCoords = loc.lat !== null && loc.lat !== undefined && loc.lng !== null && loc.lng !== undefined;
  return {
    lat: loc.lat ?? null,
    lng: loc.lng ?? null,
    address: loc.address || '',
    timestamp: loc.timestamp || null,
    mapsUrl: hasCoords ? `https://www.google.com/maps?q=${loc.lat},${loc.lng}` : null,
  };
}

/**
 * Admin: Get Daily Attendance (Session-based automatic Present/Absent)
 */
async function getTodayAttendance(req, res, next) {
  try {
    const today = moment().format('YYYY-MM-DD');
    const targetDate = req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : today;

    // 1. Get all approved staff (technicians and managers)
    const staff = await User.find({
      role: { $in: ['technician', 'manager'] },
      isDeleted: { $ne: true },
      isApproved: true,
    })
      .select('name role status isOnline employeeCode employeeId mobileNumber phone isApproved')
      .sort({ name: 1 })
      .lean();

    // 2. Get target date's attendance records
    const records = await Attendance.find({ date: targetDate }).lean();
    const recordMap = new Map(records.map((r) => [r.userId.toString(), r]));
    const now = new Date();

    // 3. Automatic Status Rule: PRESENT only if valid shift loginTime recorded
    const results = staff.map((u) => {
      const record = recordMap.get(u._id.toString());
      const hasSession = Boolean(record && record.loginTime);
      const isActiveShift = Boolean(hasSession && !record.logoutTime);

      let totalHours = 0;
      if (hasSession) {
        if (record.logoutTime) {
          totalHours = record.workingHours > 0
            ? record.workingHours
            : parseFloat(Math.max(0, (new Date(record.logoutTime) - new Date(record.loginTime)) / 3600000).toFixed(2));
        } else if (targetDate === today) {
          totalHours = parseFloat(Math.max(0, (now - new Date(record.loginTime)) / 3600000).toFixed(2));
        }
      }

      const targetDayInfo = getDayInfo(targetDate);
      return {
        id: record?._id || `absent-${u._id}-${targetDate}`,
        userId: u._id,
        name: u.name,
        employeeId: u.employeeId || '',
        employeeCode: u.employeeCode || u.employeeId || '',
        mobileNumber: u.mobileNumber || u.phone || '',
        role: u.role,
        date: targetDate,
        day: targetDayInfo.day,
        dayShort: targetDayInfo.dayShort,
        status: hasSession ? 'present' : 'absent',
        isActiveShift,
        loginTime: record?.loginTime || null,
        logoutTime: record?.logoutTime || null,
        totalHours,
        workingHours: totalHours,
        loginSelfieUrl: record?.loginSelfieUrl || '',
        loginLocation: enrichLocation(record?.loginLocation),
        logoutSelfieUrl: record?.logoutSelfieUrl || '',
        logoutLocation: enrichLocation(record?.logoutLocation),
      };
    });

    const presentCount = results.filter((r) => r.status === 'present').length;
    const activeShiftCount = results.filter((r) => r.isActiveShift).length;
    const absentCount = results.length - presentCount;
    const summaryDayInfo = getDayInfo(targetDate);

    return res.json({
      success: true,
      data: results,
      summary: {
        date: targetDate,
        day: summaryDayInfo.day,
        dayShort: summaryDayInfo.dayShort,
        totalApprovedStaff: results.length,
        presentCount,
        activeShiftCount,
        absentCount,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Admin: Get Monthly Matrix (all approved staff x days 1..daysInMonth)
 */
async function getMonthlyMatrix(req, res, next) {
  try {
    const nowMoment = moment();
    const month = Number(req.query.month) || (nowMoment.month() + 1);
    const year = Number(req.query.year) || nowMoment.year();

    const startOfMonth = moment(`${year}-${String(month).padStart(2, '0')}-01`, 'YYYY-MM-DD');
    const endOfMonth = startOfMonth.clone().endOf('month');
    const daysInMonth = endOfMonth.date();
    const todayStr = nowMoment.format('YYYY-MM-DD');

    const staff = await User.find({
      role: { $in: ['technician', 'manager'] },
      isDeleted: { $ne: true },
      isApproved: true,
    })
      .select('name role employeeCode employeeId mobileNumber phone')
      .sort({ name: 1 })
      .lean();

    const records = await Attendance.find({
      date: {
        $gte: startOfMonth.format('YYYY-MM-DD'),
        $lte: endOfMonth.format('YYYY-MM-DD'),
      },
    }).lean();

    const recordMap = new Map();
    for (const r of records) {
      recordMap.set(`${r.userId.toString()}_${r.date}`, r);
    }

    const matrix = staff.map((u) => {
      const uid = u._id.toString();
      const days = {};
      let presentDays = 0;
      let absentDays = 0;
      let totalHours = 0;

      for (let d = 1; d <= daysInMonth; d++) {
        const dayKey = String(d).padStart(2, '0');
        const dateStr = `${year}-${String(month).padStart(2, '0')}-${dayKey}`;
        const dInfo = getDayInfo(dateStr);
        const rec = recordMap.get(`${uid}_${dateStr}`);
        const isFuture = dateStr > todayStr;
        const hasSession = Boolean(rec && rec.loginTime);

        if (isFuture) {
          days[dayKey] = { date: dateStr, day: dInfo.day, dayShort: dInfo.dayShort, status: 'future' };
        } else if (hasSession) {
          presentDays++;
          const hrs = rec.workingHours || 0;
          totalHours += hrs;
          days[dayKey] = {
            date: dateStr,
            day: dInfo.day,
            dayShort: dInfo.dayShort,
            status: 'P',
            loginTime: rec.loginTime,
            logoutTime: rec.logoutTime || null,
            totalHours: hrs,
            loginSelfieUrl: rec.loginSelfieUrl || '',
            loginLocation: enrichLocation(rec.loginLocation),
            logoutSelfieUrl: rec.logoutSelfieUrl || '',
            logoutLocation: enrichLocation(rec.logoutLocation),
          };
        } else {
          absentDays++;
          days[dayKey] = {
            date: dateStr,
            day: dInfo.day,
            dayShort: dInfo.dayShort,
            status: 'A',
          };
        }
      }

      const avgHours = presentDays > 0 ? parseFloat((totalHours / presentDays).toFixed(2)) : 0;
      return {
        userId: uid,
        name: u.name,
        role: u.role,
        employeeId: u.employeeId || '',
        employeeCode: u.employeeCode || u.employeeId || '',
        mobileNumber: u.mobileNumber || u.phone || '',
        presentDays,
        absentDays,
        totalHours: parseFloat(totalHours.toFixed(2)),
        averageHoursPerDay: avgHours,
        days,
      };
    });

    const dayHeaders = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      dayHeaders.push({
        dayNumber: d,
        dayKey: String(d).padStart(2, '0'),
        date: dateStr,
        ...getDayInfo(dateStr),
      });
    }

    return res.json({
      success: true,
      data: {
        month,
        year,
        monthName: MONTH_NAMES_LIST[month - 1],
        daysInMonth,
        dayHeaders,
        today: todayStr,
        staff: matrix,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Admin: Get Monthly Stats
 */
async function getMonthlyAttendance(req, res, next) {
  try {
    const { month, year } = req.query; 
    if (!month || !year) {
      return res.status(400).json({ success: false, message: 'month and year are required' });
    }

    const startOfMonth = moment(`${year}-${month.toString().padStart(2, '0')}-01`, 'YYYY-MM-DD');
    const endOfMonth = startOfMonth.clone().endOf('month');
    
    // Calculate how many days to consider (don't count future days)
    const now = moment();
    let endDayToCount = endOfMonth.date();
    if (now.isBefore(endOfMonth) && now.isAfter(startOfMonth)) {
      endDayToCount = now.date();
    } else if (now.isBefore(startOfMonth)) {
      endDayToCount = 0;
    }

    const staff = await User.find({ 
      role: { $in: ['technician', 'manager'] },
      isDeleted: { $ne: true }
    }).select('name role').lean();

    const records = await Attendance.find({
      date: { 
        $gte: startOfMonth.format('YYYY-MM-DD'), 
        $lte: endOfMonth.format('YYYY-MM-DD') 
      }
    }).lean();

    const userRecords = records.reduce((acc, r) => {
      const uid = r.userId.toString();
      if (!acc[uid]) acc[uid] = [];
      acc[uid].push(r);
      return acc;
    }, {});

    const stats = staff.map(u => {
      const uid = u._id.toString();
      const recs = userRecords[uid] || [];
      const absentDays = recs.filter(r => r.status === 'absent').length;
      
      // Default present means: Total days passed - days marked absent
      const presentDays = Math.max(0, endDayToCount - absentDays);
      const totalHours = recs.reduce((sum, r) => sum + (r.workingHours || 0), 0);

      return {
        name: u.name,
        role: u.role,
        presentDays,
        totalHours
      };
    });

    return res.json({ success: true, data: stats });
  } catch (err) {
    next(err);
  }
}

/**
 * Get Attendance Range for a User (for Calendar)
 */
async function getAttendanceRange(req, res, next) {
  try {
    const { userId, month, year } = req.query;
    if (!userId || !month || !year) {
      return res.status(400).json({ success: false, message: 'userId, month and year are required' });
    }

    const startOfMonth = moment(`${year}-${month.toString().padStart(2, '0')}-01`, 'YYYY-MM-DD');
    const endOfMonth = startOfMonth.clone().endOf('month');
    const today = moment().format('YYYY-MM-DD');

    // 1. Get existing records
    const records = await Attendance.find({
      userId,
      date: { 
        $gte: startOfMonth.format('YYYY-MM-DD'), 
        $lte: endOfMonth.format('YYYY-MM-DD') 
      }
    }).lean();

    const recordMap = new Map(records.map(r => [r.date, r]));

    // 2. Generate full month list
    const results = [];
    let current = startOfMonth.clone();
    while (current.isSameOrBefore(endOfMonth)) {
      const d = current.format('YYYY-MM-DD');
      const rec = recordMap.get(d);
      
      let status = 'none';
      if (rec) {
        status = rec.status;
      } else if (current.isSameOrBefore(moment(), 'day')) {
        status = 'present'; // Default
      }

      results.push({
        date: d,
        ...getDayInfo(d),
        status: status,
        loginTime: rec?.loginTime || null,
        logoutTime: rec?.logoutTime || null,
        workingHours: rec?.workingHours || 0,
        loginSelfieUrl: rec?.loginSelfieUrl || '',
        loginLocation: rec?.loginLocation || null,
        logoutSelfieUrl: rec?.logoutSelfieUrl || '',
        logoutLocation: rec?.logoutLocation || null
      });
      current.add(1, 'day');
    }

    return res.json({ success: true, data: results });
  } catch (err) {
    next(err);
  }
}

// Export for routes
async function handleMarkAttendance(req, res, next) {
  try {
    const record = await markAttendance(req.user.id, req.body || {});
    return res.json({ success: true, message: 'Attendance marked', data: record });
  } catch (err) {
    next(err);
  }
}

async function handleLogoutAttendance(req, res, next) {
  try {
    const record = await markLogout(req.user.id, req.body || {});
    return res.json({ success: true, message: 'Logout recorded', data: record });
  } catch (err) {
    next(err);
  }
}

async function updateAttendanceRecord(req, res, next) {
  try {
    const { id: userId } = req.params; // Expecting User ID
    const { status, date } = req.body;
    const targetDate = date || moment().format('YYYY-MM-DD');

    console.log(`[Attendance] Updating record: userId=${userId}, status=${status}, date=${targetDate}`);

    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    // Atomic findOneAndUpdate with upsert
    const updateData = {
      status,
      name: user.name,
      role: user.role
    };

    await Attendance.findOneAndUpdate(
      { userId, date: targetDate },
      { 
        $set: updateData,
        $setOnInsert: { loginTime: new Date() } 
      },
      { upsert: true, new: true, runValidators: true }
    );

    return res.json({ success: true, message: 'Attendance updated' });
  } catch (err) {
    console.error('[Attendance] Update Error:', err);
    if (err.code === 11000) {
      return res.status(409).json({ success: false, message: 'Attendance record already exists/updated' });
    }
    next(err);
  }
}

/**
 * Admin: Search employee by Name or Employee ID / Code and return complete weekly report
 * GET /api/v2/admin/attendance/weekly-search?q=...&weekStart=YYYY-MM-DD
 */
async function getAttendanceWeeklySearch(req, res, next) {
  try {
    const q = String(req.query.q || '').trim();
    const todayMoment = moment();
    let startMoment;
    if (req.query.weekStart && /^\d{4}-\d{2}-\d{2}$/.test(req.query.weekStart)) {
      startMoment = moment(req.query.weekStart, 'YYYY-MM-DD');
    } else {
      startMoment = todayMoment.clone().startOf('isoWeek'); // Monday
    }
    const endMoment = startMoment.clone().add(6, 'days');
    const todayStr = todayMoment.format('YYYY-MM-DD');

    const userFilter = {
      role: { $in: ['technician', 'manager'] },
      isDeleted: { $ne: true },
    };
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      userFilter.$or = [
        { name: rx },
        { employeeId: rx },
        { employeeCode: rx },
        { mobileNumber: rx },
      ];
    }

    const users = await User.find(userFilter)
      .select('name role employeeId employeeCode mobileNumber phone isApproved')
      .sort({ name: 1 })
      .limit(25)
      .lean();

    const userIds = users.map((u) => u._id);
    const records = await Attendance.find({
      userId: { $in: userIds },
      date: {
        $gte: startMoment.format('YYYY-MM-DD'),
        $lte: endMoment.format('YYYY-MM-DD'),
      },
    }).lean();

    const recMap = new Map(records.map((r) => [`${r.userId.toString()}_${r.date}`, r]));

    const weekDates = [];
    for (let i = 0; i < 7; i++) {
      const d = startMoment.clone().add(i, 'days').format('YYYY-MM-DD');
      weekDates.push({ date: d, ...getDayInfo(d) });
    }

    const results = users.map((u) => {
      const uid = u._id.toString();
      let presentDays = 0;
      let absentDays = 0;
      let totalHours = 0;
      const days = weekDates.map((wd) => {
        const rec = recMap.get(`${uid}_${wd.date}`);
        const isFuture = wd.date > todayStr;
        const hasSession = Boolean(rec && rec.loginTime);
        if (isFuture) {
          return {
            ...wd,
            status: 'future',
            loginTime: null,
            logoutTime: null,
            workingHours: 0,
          };
        }
        if (hasSession) {
          presentDays++;
          const hrs = rec.workingHours || 0;
          totalHours += hrs;
          return {
            ...wd,
            status: 'present',
            loginTime: rec.loginTime,
            logoutTime: rec.logoutTime || null,
            workingHours: parseFloat(hrs.toFixed(2)),
            loginSelfieUrl: rec.loginSelfieUrl || '',
            loginLocation: enrichLocation(rec.loginLocation),
            logoutSelfieUrl: rec.logoutSelfieUrl || '',
            logoutLocation: enrichLocation(rec.logoutLocation),
          };
        }
        absentDays++;
        return {
          ...wd,
          status: 'absent',
          loginTime: null,
          logoutTime: null,
          workingHours: 0,
        };
      });

      return {
        userId: uid,
        name: u.name,
        role: u.role,
        employeeId: u.employeeId || '',
        employeeCode: u.employeeCode || u.employeeId || '',
        mobileNumber: u.mobileNumber || u.phone || '',
        presentDays,
        absentDays,
        totalHours: parseFloat(totalHours.toFixed(2)),
        averageHoursPerDay: presentDays > 0 ? parseFloat((totalHours / presentDays).toFixed(2)) : 0,
        days,
      };
    });

    return res.json({
      success: true,
      data: {
        query: q,
        weekStart: startMoment.format('YYYY-MM-DD'),
        weekEnd: endMoment.format('YYYY-MM-DD'),
        weekDates,
        employees: results,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Admin: Full Employee Overview (days attended, completed works, working hours, allowances)
 * GET /api/v2/admin/attendance/employee/:userId/overview?month=M&year=Y
 */
async function getEmployeeOverview(req, res, next) {
  try {
    const { userId } = req.params;
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: 'Valid userId is required' });
    }

    const user = await User.findById(userId)
      .select('name role employeeId employeeCode mobileNumber phone email travelAllowanceEnabled completedJobs joiningDate isApproved')
      .lean();
    if (!user) return res.status(404).json({ success: false, message: 'Employee not found' });

    const nowMoment = moment();
    const month = Number(req.query.month) || (nowMoment.month() + 1);
    const year = Number(req.query.year) || nowMoment.year();

    const startOfMonth = moment(`${year}-${String(month).padStart(2, '0')}-01`, 'YYYY-MM-DD');
    const endOfMonth = startOfMonth.clone().endOf('month');
    const daysInMonth = endOfMonth.date();
    const todayStr = nowMoment.format('YYYY-MM-DD');

    // Attendance records for month
    const records = await Attendance.find({
      userId: user._id,
      date: {
        $gte: startOfMonth.format('YYYY-MM-DD'),
        $lte: endOfMonth.format('YYYY-MM-DD'),
      },
    }).lean();
    const recMap = new Map(records.map((r) => [r.date, r]));

    let daysAttended = 0;
    let absentDays = 0;
    let totalWorkingHours = 0;
    const dailyBreakdown = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dInfo = getDayInfo(dateStr);
      const rec = recMap.get(dateStr);
      const isFuture = dateStr > todayStr;
      const hasSession = Boolean(rec && rec.loginTime);

      if (hasSession) {
        daysAttended++;
        let hrs = rec.workingHours || 0;
        if (!hrs && rec.logoutTime) {
          hrs = Math.max(0, (new Date(rec.logoutTime) - new Date(rec.loginTime)) / 3600000);
        } else if (!hrs && dateStr === todayStr) {
          hrs = Math.max(0, (Date.now() - new Date(rec.loginTime).getTime()) / 3600000);
        }
        hrs = parseFloat(hrs.toFixed(2));
        totalWorkingHours += hrs;

        dailyBreakdown.push({
          date: dateStr,
          ...dInfo,
          status: 'present',
          loginTime: rec.loginTime,
          logoutTime: rec.logoutTime || null,
          workingHours: hrs,
        });
      } else if (!isFuture) {
        absentDays++;
        dailyBreakdown.push({
          date: dateStr,
          ...dInfo,
          status: 'absent',
          loginTime: null,
          logoutTime: null,
          workingHours: 0,
        });
      } else {
        dailyBreakdown.push({
          date: dateStr,
          ...dInfo,
          status: 'future',
          loginTime: null,
          logoutTime: null,
          workingHours: 0,
        });
      }
    }

    totalWorkingHours = parseFloat(totalWorkingHours.toFixed(2));
    const averageWorkingHoursPerDay = daysAttended > 0
      ? parseFloat((totalWorkingHours / daysAttended).toFixed(2))
      : 0;

    // Completed works/tasks count (total & this month)
    const techMatch = {
      $or: [
        { assignedTechnician: user._id },
        { technicianId: user._id },
        { leadTechnicianId: user._id },
        { 'assignedTechnicians.technicianId': user._id },
      ],
      status: { $in: ['completed', 'payment_done'] },
    };

    const monthStartDate = startOfMonth.toDate();
    const monthEndDate = endOfMonth.toDate();

    const [totalCompletedJobs, monthlyCompletedJobs, allowances] = await Promise.all([
      Job.countDocuments(techMatch),
      Job.countDocuments({
        $and: [
          techMatch,
          {
            $or: [
              { completedAt: { $gte: monthStartDate, $lte: monthEndDate } },
              { updatedAt: { $gte: monthStartDate, $lte: monthEndDate } },
            ],
          },
        ],
      }),
      getEmployeeAllowanceRollups(user._id, year, month),
    ]);

    return res.json({
      success: true,
      data: {
        employee: {
          id: user._id.toString(),
          name: user.name,
          role: user.role,
          employeeId: user.employeeId || '',
          employeeCode: user.employeeCode || user.employeeId || '',
          mobileNumber: user.mobileNumber || user.phone || '',
          email: user.email || '',
          travelAllowanceEnabled: Boolean(user.travelAllowanceEnabled),
          joiningDate: user.joiningDate || null,
        },
        period: {
          month,
          year,
          monthName: MONTH_NAMES_LIST[month - 1],
          daysInMonth,
        },
        attendance: {
          daysAttended,
          absentDays,
          totalWorkingHours,
          averageWorkingHoursPerDay,
          dailyBreakdown,
        },
        tasks: {
          monthlyCompleted: monthlyCompletedJobs,
          totalCompleted: Math.max(totalCompletedJobs, user.completedJobs || 0),
        },
        allowances,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Admin: Export Monthly Attendance Matrix & Employee Overview to .xlsx
 * GET /api/v2/admin/attendance/export?month=M&year=Y
 */
async function exportMonthlyAttendanceWorkbook(req, res, next) {
  try {
    const nowMoment = moment();
    const month = Number(req.query.month) || (nowMoment.month() + 1);
    const year = Number(req.query.year) || nowMoment.year();
    const monthName = MONTH_NAMES_LIST[month - 1];
    const startOfMonth = moment(`${year}-${String(month).padStart(2, '0')}-01`, 'YYYY-MM-DD');
    const endOfMonth = startOfMonth.clone().endOf('month');
    const daysInMonth = endOfMonth.date();
    const todayStr = nowMoment.format('YYYY-MM-DD');
    const lunchCap = await SystemSetting.getLunchAllowanceCap();

    const staff = await User.find({
      role: { $in: ['technician', 'manager'] },
      isDeleted: { $ne: true },
      isApproved: true,
    })
      .select('name role employeeId employeeCode mobileNumber phone completedJobs')
      .sort({ name: 1 })
      .lean();

    const [records, monthAllowances, yearAllowances] = await Promise.all([
      Attendance.find({
        date: {
          $gte: startOfMonth.format('YYYY-MM-DD'),
          $lte: endOfMonth.format('YYYY-MM-DD'),
        },
      }).lean(),
      DailyAllowance.find({
        date: { $regex: `^${year}-${String(month).padStart(2, '0')}-` },
      }).lean(),
      DailyAllowance.find({
        date: { $regex: `^${year}-` },
      }).lean(),
    ]);

    const recMap = new Map(records.map((r) => [`${r.userId.toString()}_${r.date}`, r]));

    const allowanceSum = (list) => {
      const map = new Map();
      for (const e of list) {
        const id = e.employeeId.toString();
        const lA = Math.min(
          typeof e.lunchApproved === 'number' ? e.lunchApproved : (Number(e.lunchClaimed) || 0),
          lunchCap
        );
        const total = lA + (Number(e.travel) || 0) + (Number(e.toll) || 0) + (Number(e.other) || 0);
        map.set(id, (map.get(id) || 0) + total);
      }
      return map;
    };

    const monthAllowMap = allowanceSum(monthAllowances);
    const yearAllowMap = allowanceSum(yearAllowances);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'TechBes Admin Panel';
    wb.created = new Date();

    const navyFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17365D' } };
    const blueFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };
    const sunFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC7CE' } };
    const greenFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
    const redFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
    const border = {
      top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    };

    // Sheet 1: Attendance Matrix (with Day names)
    const ws = wb.addWorksheet('Monthly Attendance', {
      views: [{ state: 'frozen', xSplit: 3, ySplit: 4 }],
    });
    const totalCols = 3 + daysInMonth + 4;
    ws.mergeCells(1, 1, 1, totalCols);
    const tCell = ws.getCell(1, 1);
    tCell.value = `TECHBES – MONTHLY ATTENDANCE REGISTER (${monthName.toUpperCase()} ${year})`;
    tCell.fill = navyFill;
    tCell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 13 };
    tCell.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(1).height = 26;

    // Row 3: Date numbers; Row 4: Day short names
    const rDate = ws.getRow(3);
    const rDay = ws.getRow(4);
    rDate.getCell(1).value = 'Employee Name';
    rDate.getCell(2).value = 'Employee ID';
    rDate.getCell(3).value = 'Role';
    rDay.getCell(1).value = '';
    rDay.getCell(2).value = '';
    rDay.getCell(3).value = '';
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const info = getDayInfo(ds);
      const col = 3 + d;
      rDate.getCell(col).value = d;
      rDay.getCell(col).value = info.dayShort;
      if (info.day === 'Sunday') {
        rDate.getCell(col).fill = sunFill;
        rDay.getCell(col).fill = sunFill;
      } else {
        rDate.getCell(col).fill = blueFill;
        rDay.getCell(col).fill = blueFill;
        rDate.getCell(col).font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 9 };
        rDay.getCell(col).font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 8.5 };
      }
      ws.getColumn(col).width = 5.5;
    }
    const sumCols = ['Present', 'Absent', 'Total Hrs', 'Avg Hrs/Day'];
    sumCols.forEach((h, i) => {
      const c = 3 + daysInMonth + 1 + i;
      rDate.getCell(c).value = h;
      rDate.getCell(c).fill = blueFill;
      rDate.getCell(c).font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 9.5 };
      rDay.getCell(c).fill = blueFill;
      ws.getColumn(c).width = 12;
    });
    [1, 2, 3].forEach((c) => {
      rDate.getCell(c).fill = blueFill;
      rDate.getCell(c).font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      rDay.getCell(c).fill = blueFill;
    });
    ws.getColumn(1).width = 22;
    ws.getColumn(2).width = 16;
    ws.getColumn(3).width = 12;

    // Sheet 2: Employee Overview Summary
    const wsOv = wb.addWorksheet('Employee Overview', {
      views: [{ state: 'frozen', ySplit: 3 }],
    });
    wsOv.columns = [
      { width: 22 },
      { width: 16 },
      { width: 12 },
      { width: 14 },
      { width: 12 },
      { width: 14 },
      { width: 14 },
      { width: 18 },
      { width: 18 },
      { width: 18 },
    ];
    wsOv.mergeCells('A1:J1');
    const ovTitle = wsOv.getCell('A1');
    ovTitle.value = `TECHBES – EMPLOYEE ATTENDANCE & ALLOWANCE OVERVIEW (${monthName.toUpperCase()} ${year})`;
    ovTitle.fill = navyFill;
    ovTitle.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 12.5 };
    ovTitle.alignment = { vertical: 'middle', horizontal: 'center' };
    wsOv.getRow(1).height = 26;

    const ovHeader = wsOv.getRow(3);
    ovHeader.values = [
      'Employee Name',
      'Employee ID',
      'Role',
      'Days Attended',
      'Absent Days',
      'Total Hours',
      'Avg Hrs / Day',
      'Completed Works',
      `${monthName} Allowance (₹)`,
      `${year} Allowance (₹)`,
    ];
    ovHeader.height = 24;
    ovHeader.eachCell((cell) => {
      cell.fill = blueFill;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = border;
    });

    staff.forEach((u, idx) => {
      const uid = u._id.toString();
      const row = ws.getRow(5 + idx);
      row.getCell(1).value = u.name;
      row.getCell(2).value = u.employeeCode || u.employeeId || '';
      row.getCell(3).value = String(u.role || '').toUpperCase();
      let present = 0;
      let absent = 0;
      let totalHrs = 0;

      for (let d = 1; d <= daysInMonth; d++) {
        const ds = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const rec = recMap.get(`${uid}_${ds}`);
        const c = row.getCell(3 + d);
        c.border = border;
        c.alignment = { horizontal: 'center', vertical: 'middle' };
        if (ds > todayStr) {
          c.value = '-';
        } else if (rec && rec.loginTime) {
          present++;
          totalHrs += rec.workingHours || 0;
          c.value = 'P';
          c.fill = greenFill;
        } else {
          absent++;
          c.value = 'A';
          c.fill = redFill;
        }
      }
      const avg = present > 0 ? parseFloat((totalHrs / present).toFixed(2)) : 0;
      row.getCell(3 + daysInMonth + 1).value = present;
      row.getCell(3 + daysInMonth + 2).value = absent;
      row.getCell(3 + daysInMonth + 3).value = parseFloat(totalHrs.toFixed(2));
      row.getCell(3 + daysInMonth + 4).value = avg;

      const ovRow = wsOv.getRow(4 + idx);
      ovRow.values = [
        u.name,
        u.employeeCode || u.employeeId || '',
        String(u.role || '').toUpperCase(),
        present,
        absent,
        parseFloat(totalHrs.toFixed(2)),
        avg,
        u.completedJobs || 0,
        Math.round((monthAllowMap.get(uid) || 0) * 100) / 100,
        Math.round((yearAllowMap.get(uid) || 0) * 100) / 100,
      ];
      ovRow.getCell(9).numFmt = '₹#,##0.00';
      ovRow.getCell(10).numFmt = '₹#,##0.00';
      ovRow.eachCell((cell) => { cell.border = border; });
    });

    const filename = `TechBes_Attendance_${monthName}_${year}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
}

module.exports = {
  markAttendance,
  markLogout,
  getTodayAttendance,
  getMonthlyAttendance,
  getMonthlyMatrix,
  getAttendanceRange,
  getAttendanceWeeklySearch,
  getEmployeeOverview,
  exportMonthlyAttendanceWorkbook,
  handleMarkAttendance,
  handleLogoutAttendance,
  updateAttendanceRecord,
  adminClockIn,
  adminClockOut,
};
