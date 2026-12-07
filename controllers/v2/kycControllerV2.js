const User = require('../../models/User');
const KycApplication = require('../../models/KycApplication');

function normalizeMobile10(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

function mapDocEntry(val) {
  if (!val) return { url: '', publicId: '', type: '' };
  if (typeof val === 'string') {
    return { url: val.trim(), publicId: '', type: val.toLowerCase().endsWith('.pdf') ? 'pdf' : 'image', uploadedAt: new Date() };
  }
  return {
    url: (val.url || '').trim(),
    publicId: val.publicId || '',
    type: val.type || ((val.url || '').toLowerCase().endsWith('.pdf') ? 'pdf' : 'image'),
    uploadedAt: val.uploadedAt || new Date(),
  };
}

/**
 * @desc    Public KYC application submission (no login token required)
 * @route   POST /api/v2/kyc/apply
 * @access  Public
 */
exports.applyKyc = async (req, res) => {
  try {
    const {
      fullName,
      name,
      mobileNumber,
      phone,
      email,
      role,
      specialty,
      skills,
      address,
      pincode,
      aadhaarNumber,
      panNumber,
      kycDocuments,
      aadhaarFront,
      aadhaarBack,
      selfie,
      signature,
      panCard,
      bankProof,
    } = req.body;

    const finalName = String(fullName || name || '').trim();
    const cleanMobile = normalizeMobile10(mobileNumber || phone);
    if (!finalName) {
      return res.status(400).json({ success: false, message: 'Full name is required.' });
    }
    if (!/^\d{10}$/.test(cleanMobile)) {
      return res.status(400).json({ success: false, message: 'Valid 10-digit mobile number is required.' });
    }

    const variants = [cleanMobile, `+91${cleanMobile}`, `91${cleanMobile}`, `0${cleanMobile}`];
    const existingActiveStaff = await User.findOne({
      $or: [{ mobileNumber: { $in: variants } }, { phone: { $in: variants } }],
      isDeleted: { $ne: true },
      isApproved: true,
      role: { $in: ['technician', 'manager', 'admin'] },
    });
    if (existingActiveStaff) {
      return res.status(409).json({
        success: false,
        message: 'Mobile number is already registered to an active employee.',
      });
    }

    const docs = {
      aadhaarFront: mapDocEntry(kycDocuments?.aadhaarFront || aadhaarFront),
      aadhaarBack: mapDocEntry(kycDocuments?.aadhaarBack || aadhaarBack),
      selfie: mapDocEntry(kycDocuments?.selfie || selfie),
      signature: mapDocEntry(kycDocuments?.signature || signature),
      panCard: mapDocEntry(kycDocuments?.panCard || panCard),
      bankProof: mapDocEntry(kycDocuments?.bankProof || bankProof),
    };

    if (!docs.aadhaarFront.url || !docs.aadhaarBack.url || !docs.selfie.url || !docs.signature.url) {
      return res.status(400).json({
        success: false,
        message: 'Aadhaar Front, Aadhaar Back, Profile Selfie, and Digital Signature are required.',
      });
    }

    const parsedSkills = Array.isArray(skills)
      ? skills.map((s) => String(s).trim()).filter(Boolean)
      : typeof skills === 'string'
        ? skills.split(',').map((s) => s.trim()).filter(Boolean)
        : [];

    const safeRole = ['technician', 'manager'].includes(String(role || '').toLowerCase())
      ? String(role).toLowerCase()
      : 'technician';

    const payload = {
      fullName: finalName,
      mobileNumber: cleanMobile,
      email: typeof email === 'string' ? email.trim().toLowerCase() : '',
      role: safeRole,
      specialty: String(specialty || '').trim(),
      skills: parsedSkills,
      address: String(address || '').trim(),
      pincode: String(pincode || '').trim(),
      aadhaarNumber: String(aadhaarNumber || '').trim(),
      panNumber: String(panNumber || '').trim(),
      kycDocuments: docs,
      status: 'pending',
      rejectionReason: '',
    };

    const existingApp = await KycApplication.findOne({ mobileNumber: cleanMobile, linkedUserId: null });
    let app;
    if (existingApp) {
      Object.assign(existingApp, payload);
      app = await existingApp.save();
    } else {
      app = await KycApplication.create(payload);
    }

    return res.status(201).json({
      success: true,
      message: 'KYC Application Submitted!',
      data: app,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get current user's KYC details
 * @route   GET /api/v2/kyc/me
 * @access  Private (Technician/Manager/Admin)
 */
exports.getMyKyc = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('kycStatus kycDetails kycDocuments kycRejectionReason skills employeeStatus specialty address pincode');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    res.status(200).json({ success: true, data: user });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Submit KYC details
 * @route   PUT /api/v2/kyc/submit
 * @access  Private (Technician)
 */
exports.submitKyc = async (req, res) => {
  try {
    const {
      aadhaarNumber,
      aadhaarImageFront,
      aadhaarImageBack,
      panNumber,
      panImage,
      bankDetails,
      signatureImage,
      skills,
      specialty,
      address,
      pincode,
      kycDocuments
    } = req.body;

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (user.kycStatus === 'Approved') {
      return res.status(400).json({ success: false, message: 'KYC is already approved.' });
    }

    // Merge document structure
    const mergedDocs = {
      ...(user.kycDocuments || {})
    };

    if (kycDocuments) {
      for (const [key, value] of Object.entries(kycDocuments)) {
        if (value && value.url) {
          mergedDocs[key] = {
            url: value.url,
            publicId: value.publicId || '',
            type: value.type || 'image',
            uploadedAt: value.uploadedAt ? new Date(value.uploadedAt) : new Date()
          };
        }
      }
    }

    // Legacy fields fallback mapping
    if (aadhaarImageFront) {
      mergedDocs.aadhaarFront = { url: aadhaarImageFront, publicId: '', type: 'image', uploadedAt: new Date() };
    }
    if (aadhaarImageBack) {
      mergedDocs.aadhaarBack = { url: aadhaarImageBack, publicId: '', type: 'image', uploadedAt: new Date() };
    }
    if (panImage) {
      mergedDocs.panCard = { url: panImage, publicId: '', type: 'image', uploadedAt: new Date() };
    }
    if (signatureImage) {
      mergedDocs.signature = { url: signatureImage, publicId: '', type: 'image', uploadedAt: new Date() };
    }
    if (req.body.bankProofUrl) {
      mergedDocs.bankProof = { url: req.body.bankProofUrl, publicId: '', type: 'image', uploadedAt: new Date() };
    }
    if (req.body.selfieUrl) {
      mergedDocs.selfie = { url: req.body.selfieUrl, publicId: '', type: 'image', uploadedAt: new Date() };
    }

    // Enforce validation for all 6 required documents
    const requiredDocs = ['aadhaarFront', 'aadhaarBack', 'panCard', 'signature', 'bankProof', 'selfie'];
    for (const docKey of requiredDocs) {
      if (!mergedDocs[docKey] || !mergedDocs[docKey].url) {
        return res.status(400).json({ success: false, message: `Missing required KYC document: ${docKey}` });
      }
    }

    // Save back to user
    user.kycDocuments = mergedDocs;

    // Maintain backward-compatible kycDetails
    user.kycDetails = {
      aadhaarNumber: aadhaarNumber || user.kycDetails?.aadhaarNumber,
      aadhaarImageFront: mergedDocs.aadhaarFront.url,
      aadhaarImageBack: mergedDocs.aadhaarBack.url,
      panNumber: panNumber || user.kycDetails?.panNumber,
      panImage: mergedDocs.panCard.url,
      bankDetails: {
        accountName: bankDetails?.accountName || user.kycDetails?.bankDetails?.accountName,
        accountNumber: bankDetails?.accountNumber || user.kycDetails?.bankDetails?.accountNumber,
        ifscCode: bankDetails?.ifscCode || user.kycDetails?.bankDetails?.ifscCode,
        bankName: bankDetails?.bankName || user.kycDetails?.bankDetails?.bankName,
      },
      signatureImage: mergedDocs.signature.url,
    };

    if (skills && Array.isArray(skills)) {
      user.skills = skills;
    }
    if (typeof specialty === 'string' && specialty.trim()) {
      user.specialty = specialty.trim();
      if (!Array.isArray(user.serviceCategories) || user.serviceCategories.length === 0) {
        user.serviceCategories = [specialty.trim()];
      }
    }
    if (typeof address === 'string' && address.trim()) {
      user.address = address.trim();
    }
    if (typeof pincode === 'string' && pincode.trim()) {
      user.pincode = pincode.trim();
    }

    user.kycStatus = 'Submitted';
    user.kycRejectionReason = ''; // Clear rejection reason on new submission

    await user.save();

    res.status(200).json({
      success: true,
      message: 'KYC submitted successfully and is under review.',
      data: user.toSafeObject(),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get all technicians pending KYC approval
 * @route   GET /api/v2/kyc/admin/pending
 * @access  Private (Admin/Manager)
 */
function formatKycApp(app) {
  const statusMap = {
    pending: 'Submitted',
    approved: 'Approved',
    rejected: 'Rejected',
    reupload_requested: 'Rejected',
  };
  return {
    _id: app._id,
    id: app._id,
    source: 'kyc_application',
    name: app.fullName,
    email: app.email || '',
    mobileNumber: app.mobileNumber,
    phone: app.mobileNumber,
    role: app.role || 'technician',
    kycStatus: statusMap[app.status] || 'Submitted',
    kycDetails: {
      aadhaarNumber: app.aadhaarNumber || '',
      panNumber: app.panNumber || '',
      bankDetails: {},
    },
    kycDocuments: app.kycDocuments || {},
    kycRejectionReason: app.rejectionReason || '',
    skills: app.skills || [],
    specialty: app.specialty || '',
    address: app.address || '',
    pincode: app.pincode || '',
    profilePhoto: app.kycDocuments?.selfie?.url || '',
    isApproved: false,
    linkedUserId: app.linkedUserId || null,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt,
  };
}

exports.getAllKyc = async (req, res) => {
  try {
    const rawStatus = String(req.query.status || 'all').toLowerCase();
    const filter = {
      role: { $in: ['technician', 'manager'] },
      isDeleted: { $ne: true },
    };
    const appFilter = { linkedUserId: null };

    if (rawStatus === 'pending' || rawStatus === 'submitted') {
      filter.kycStatus = 'Submitted';
      appFilter.status = 'pending';
    } else if (rawStatus === 'approved') {
      filter.kycStatus = 'Approved';
      appFilter.status = 'approved';
    } else if (rawStatus === 'rejected') {
      filter.kycStatus = 'Rejected';
      appFilter.status = { $in: ['rejected', 'reupload_requested'] };
    } else {
      filter.kycStatus = { $in: ['Submitted', 'Approved', 'Rejected'] };
    }

    const [users, apps] = await Promise.all([
      User.find(filter)
        .select('name email mobileNumber phone role kycStatus kycDetails kycDocuments kycRejectionReason createdAt updatedAt skills employeeCode employeeId profilePhoto isApproved address pincode specialty')
        .sort({ updatedAt: -1 })
        .lean(),
      KycApplication.find(appFilter).sort({ updatedAt: -1 }).lean(),
    ]);

    const mappedApps = apps.map(formatKycApp);
    const list = [...mappedApps, ...users].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

    res.status(200).json({ success: true, count: list.length, data: list });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getPendingKyc = async (req, res) => {
  try {
    const [technicians, apps] = await Promise.all([
      User.find({ role: { $in: ['technician', 'manager'] }, kycStatus: 'Submitted', isDeleted: { $ne: true } })
        .select('name email mobileNumber kycStatus kycDetails kycDocuments createdAt skills employeeCode profilePhoto isApproved')
        .sort({ updatedAt: 1 })
        .lean(),
      KycApplication.find({ status: 'pending', linkedUserId: null }).sort({ updatedAt: 1 }).lean(),
    ]);

    const combined = [...apps.map(formatKycApp), ...technicians];
    res.status(200).json({ success: true, count: combined.length, data: combined });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Approve technician KYC
 * @route   PUT /api/v2/kyc/admin/:id/approve
 * @access  Private (Admin/Manager)
 */
exports.approveKyc = async (req, res) => {
  try {
    const technician = await User.findById(req.params.id);
    if (technician) {
      technician.kycStatus = 'Approved';
      technician.kycRejectionReason = '';
      technician.employeeStatus = 'Active';
      technician.isApproved = true;
      technician.isActive = true;
      technician.createdByAdmin = true;
      technician.userType = 'member';

      if (!technician.profilePhoto && technician.kycDocuments?.selfie?.url) {
        technician.profilePhoto = technician.kycDocuments.selfie.url;
      }

      if (['technician', 'manager', 'admin'].includes(technician.role)) {
        if (!technician.employeeId) {
          const ts = Math.floor(Date.now() / 1000);
          const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
          technician.employeeId = `EMP-${ts}-${rand}`;
        }
        if (!technician.employeeCode) {
          const randNum = Math.floor(1000 + Math.random() * 9000);
          const prefix = technician.role === 'manager' ? 'MGR' : 'TECH';
          technician.employeeCode = `${prefix}-${randNum}`;
        }
      }

      await technician.save();

      // Link any matching KycApplication so no stale pending app remains
      const cleanMobile = normalizeMobile10(technician.mobileNumber || technician.phone);
      if (cleanMobile) {
        await KycApplication.updateMany(
          { mobileNumber: cleanMobile, linkedUserId: null },
          {
            $set: {
              status: 'approved',
              rejectionReason: '',
              linkedUserId: technician._id,
              reviewedBy: req.user?.id || null,
              reviewedAt: new Date(),
            },
          }
        ).catch(() => {});
      }

      return res.status(200).json({
        success: true,
        message: 'KYC approved! Employee & attendance access activated automatically.',
        data: technician.toSafeObject(),
      });
    }

    const app = await KycApplication.findById(req.params.id);
    if (!app) {
      return res.status(404).json({ success: false, message: 'KYC application not found' });
    }
    app.status = 'approved';
    app.rejectionReason = '';
    app.reviewedBy = req.user?.id || null;
    app.reviewedAt = new Date();
    await app.save();

    return res.status(200).json({
      success: true,
      message: 'KYC application approved! Candidate is now available in Employees -> Register Employee.',
      data: formatKycApp(app),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Reject technician KYC
 * @route   PUT /api/v2/kyc/admin/:id/reject
 * @access  Private (Admin/Manager)
 */
exports.rejectKyc = async (req, res) => {
  try {
    const { reason } = req.body;

    if (!reason) {
      return res.status(400).json({ success: false, message: 'Rejection reason is required.' });
    }

    const technician = await User.findById(req.params.id);
    if (technician) {
      technician.kycStatus = 'Rejected';
      technician.kycRejectionReason = reason;

      await technician.save();

      return res.status(200).json({
        success: true,
        message: 'Technician KYC rejected.',
        data: technician.toSafeObject(),
      });
    }

    const app = await KycApplication.findById(req.params.id);
    if (!app) {
      return res.status(404).json({ success: false, message: 'KYC application not found' });
    }
    app.status = 'rejected';
    app.rejectionReason = reason;
    app.reviewedBy = req.user?.id || null;
    app.reviewedAt = new Date();
    await app.save();

    return res.status(200).json({
      success: true,
      message: 'KYC application rejected.',
      data: formatKycApp(app),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
