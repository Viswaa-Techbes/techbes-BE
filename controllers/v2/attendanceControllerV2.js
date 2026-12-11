const Attendance = require('../../models/Attendance');
const User = require('../../models/User');
const moment = require('moment');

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

      return {
        id: record?._id || `absent-${u._id}-${targetDate}`,
        userId: u._id,
        name: u.name,
        employeeCode: u.employeeCode || u.employeeId || '',
        mobileNumber: u.mobileNumber || u.phone || '',
        role: u.role,
        date: targetDate,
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

    return res.json({
      success: true,
      data: results,
      summary: {
        date: targetDate,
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
        const rec = recordMap.get(`${uid}_${dateStr}`);
        const isFuture = dateStr > todayStr;
        const hasSession = Boolean(rec && rec.loginTime);

        if (isFuture) {
          days[dayKey] = { date: dateStr, status: 'future' };
        } else if (hasSession) {
          presentDays++;
          const hrs = rec.workingHours || 0;
          totalHours += hrs;
          days[dayKey] = {
            date: dateStr,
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
            status: 'A',
          };
        }
      }

      return {
        userId: uid,
        name: u.name,
        role: u.role,
        employeeCode: u.employeeCode || u.employeeId || '',
        presentDays,
        absentDays,
        totalHours: parseFloat(totalHours.toFixed(2)),
        days,
      };
    });

    return res.json({
      success: true,
      data: {
        month,
        year,
        daysInMonth,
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

module.exports = {
  markAttendance,
  markLogout,
  getTodayAttendance,
  getMonthlyAttendance,
  getMonthlyMatrix,
  getAttendanceRange,
  handleMarkAttendance,
  handleLogoutAttendance,
  updateAttendanceRecord,
  adminClockIn,
  adminClockOut,
};
