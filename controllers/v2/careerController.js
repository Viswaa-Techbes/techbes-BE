const Career = require('../../models/Career');

async function applyForJob(req, res, next) {
  try {
    const {
      fullName,
      name,
      email,
      phone,
      role,
      roleApplied,
      experience,
      city,
      notes,
    } = req.body || {};

    const resolvedName = String(fullName || name || '').trim();
    const resolvedRole = String(role || roleApplied || '').trim();
    const resumeUrl = req.file ? `/uploads/resumes/${req.file.filename}` : null;

    if (!resolvedName || !phone || !email || !resolvedRole) {
      return res.status(400).json({
        success: false,
        message: 'Full name, mobile number, email, and role are required',
      });
    }

    if (!resumeUrl) {
      return res.status(400).json({ success: false, message: 'Resume file (PDF/DOC/DOCX) is required' });
    }

    const application = await Career.create({
      fullName: resolvedName,
      name: resolvedName,
      email: String(email).trim().toLowerCase(),
      phone: String(phone).trim(),
      role: resolvedRole,
      roleApplied: resolvedRole,
      experience: String(experience || '0').trim(),
      city: String(city || 'Bangalore').trim(),
      notes: String(notes || '').trim(),
      resumeUrl,
      resumeOriginalName: req.file.originalname || req.file.filename,
      status: 'new',
    });

    res.status(201).json({
      success: true,
      message: 'Application submitted successfully',
      data: application,
    });
  } catch (err) {
    next(err);
  }
}

async function getApplications(req, res, next) {
  try {
    const applications = await Career.find().sort({ createdAt: -1 }).lean();
    res.json({
      success: true,
      data: applications,
    });
  } catch (err) {
    next(err);
  }
}

async function updateApplicationStatus(req, res, next) {
  try {
    const { id } = req.params;
    const { status } = req.body;

    const application = await Career.findByIdAndUpdate(
      id,
      { status },
      { new: true, runValidators: true }
    );

    if (!application) {
      return res.status(404).json({ success: false, message: 'Application not found' });
    }

    res.json({
      success: true,
      message: `Application status updated to ${status}`,
      data: application,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  applyForJob,
  getApplications,
  updateApplicationStatus,
};
