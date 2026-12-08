const User = require('../models/User');
const { signToken } = require('../utils/jwt');

async function loginUser(identifier, password) {
  const rawIdentifier = String(identifier || '').trim();
  const normalizedLower = rawIdentifier.toLowerCase();
  const escapedLower = normalizedLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  
  // Clean phone digits for robust matching (+91, spaces, dashes)
  const digitsOnly = rawIdentifier.replace(/\D/g, '');
  const tenDigitPhone = digitsOnly.length === 12 && digitsOnly.startsWith('91')
    ? digitsOnly.slice(2)
    : digitsOnly.length === 10
      ? digitsOnly
      : null;

  const matchQueries = [
    { mobileNumber: rawIdentifier },
    { phone: rawIdentifier },
    { email: normalizedLower },
    ...(escapedLower ? [{ email: new RegExp(`^\\s*${escapedLower}\\s*$`, 'i') }] : []),
    { employeeId: rawIdentifier },
    { employeeCode: rawIdentifier },
    { employeeId: rawIdentifier.toUpperCase() },
    { employeeCode: rawIdentifier.toUpperCase() },
  ];

  if (tenDigitPhone) {
    matchQueries.push(
      { mobileNumber: tenDigitPhone },
      { phone: tenDigitPhone },
      { mobileNumber: `+91${tenDigitPhone}` },
      { phone: `+91${tenDigitPhone}` },
      { mobileNumber: `91${tenDigitPhone}` },
      { phone: `91${tenDigitPhone}` }
    );
  }

  const user = await User.findOne({
    $or: matchQueries,
    isDeleted: { $ne: true },
  }).select('+password');
  if (!user) {
    throw new Error('Invalid credentials');
  }

  const ok = await user.comparePassword(password);
  if (!ok) {
    throw new Error('Invalid credentials');
  }

  const token = signToken(user._id, user.role);
  
  // Update status
  user.isOnline = true;
  user.sessionActive = true;
  user.lastSeen = new Date();
  if (user.role === 'technician' && user.availabilityStatus !== 'BUSY') {
    user.availabilityStatus = 'ONLINE';
  }
  await user.save();

  return { token, user: user.toSafeObject() };
}

async function registerUser(userData) {
  const { name, mobileNumber, email, password, role = 'client', phone, specialty, assignedManager, userType } = userData;

  if (!mobileNumber && !phone) {
    throw new Error('phone is required');
  }

  if (!password) {
    throw new Error('password is required');
  }

  const normalizedMobile = String(mobileNumber || phone).trim();
  const normalizedEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : '';

  const existing = await User.findOne({ mobileNumber: normalizedMobile });
  if (existing) {
    throw new Error('Mobile number already registered');
  }

  if (normalizedEmail) {
    const existingEmailUser = await User.findOne({ email: normalizedEmail });
    if (existingEmailUser) {
      throw new Error('Email already registered');
    }
  }

  const safeRole = ['admin', 'manager', 'technician'].includes(role) ? role : 'client';
  const isStaffRole = ['technician', 'manager'].includes(safeRole);

  const user = await User.create({
    name: (name ?? '').trim(),
    mobileNumber: normalizedMobile,
    ...(normalizedEmail ? { email: normalizedEmail } : {}),
    password,
    role: safeRole,
    phone: phone ?? normalizedMobile,
    specialty,
    assignedManager,
    userType,
    isApproved: !isStaffRole,
    isOnline: !isStaffRole,
    sessionActive: true,
    lastSeen: new Date(),
  });

  const token = signToken(user._id, user.role);
  return { token, user: user.toSafeObject() };
}

async function logoutUser(userId) {
  const user = await User.findById(userId);
  if (user) {
    user.isOnline = false;
    user.sessionActive = false;
    await user.save();
  }
}

module.exports = {
  loginUser,
  registerUser,
  logoutUser,
};
