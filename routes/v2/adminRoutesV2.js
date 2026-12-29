const express = require('express');
const adminControllerV2 = require('../../controllers/v2/adminControllerV2');
const cctvControllerV2 = require('../../controllers/v2/cctvControllerV2');
const materialControllerV2 = require('../../controllers/v2/materialControllerV2');
const technicianControllerV2 = require('../../controllers/v2/technicianControllerV2');
const attendanceControllerV2 = require('../../controllers/v2/attendanceControllerV2');
const allowanceControllerV2 = require('../../controllers/v2/allowanceControllerV2');
const { authenticate, requireRoles } = require('../../middlewares/auth');
const quoteControllerV2 = require('../../controllers/v2/quoteControllerV2');
const inventoryControllerV2 = require('../../controllers/v2/inventoryControllerV2');
const kycControllerV2 = require('../../controllers/v2/kycControllerV2');
const visitorLogControllerV2 = require('../../controllers/v2/visitorLogControllerV2');
const systemMonitorControllerV2 = require('../../controllers/v2/systemMonitorControllerV2');

const router = express.Router();

// Middleware to log API hits as requested
router.use((req, res, next) => {
  console.log(`[API V2] HIT: ${req.method} ${req.originalUrl}`);
  next();
});

// All routes require admin role
router.use(authenticate, requireRoles('admin'));

// Dashboard
router.get('/dashboard', adminControllerV2.getDashboard);

// Leads
router.get('/leads', adminControllerV2.getLeads);
router.post('/leads', adminControllerV2.createLead);
router.put('/leads/:id', adminControllerV2.updateLead);
router.delete('/leads/:id', adminControllerV2.deleteLead);

// Customers
router.get('/customers', adminControllerV2.getCustomers);
router.get('/customers/:id', adminControllerV2.getCustomerById);
router.post('/customers', adminControllerV2.createCustomer);
router.put('/customers/:id', adminControllerV2.updateCustomer);
router.delete('/customers/:id', adminControllerV2.deleteCustomer);

// Users (Technicians & Managers)
router.get('/users', adminControllerV2.getUsers);
router.get('/technicians/available', adminControllerV2.getAvailableTechnicians);
router.get('/users/:id', adminControllerV2.getUserDetails);
router.post('/users', adminControllerV2.createUser);
router.put('/users/:id', adminControllerV2.updateUser);
router.delete('/users/:id', adminControllerV2.deleteUser);
router.put('/users/:id/password', adminControllerV2.changeUserPassword);
router.patch('/users/:id/reset-password', adminControllerV2.changeUserPassword);
router.post('/users/:id/reset-password', adminControllerV2.changeUserPassword);

// Employee route aliases
router.get('/employees', adminControllerV2.getUsers);
router.get('/employees/:id', adminControllerV2.getUserDetails);
router.post('/employees', adminControllerV2.createUser);
router.put('/employees/:id', adminControllerV2.updateUser);
router.delete('/employees/:id', adminControllerV2.deleteUser);
router.patch('/employees/:id/reset-password', adminControllerV2.changeUserPassword);
router.post('/employees/:id/reset-password', adminControllerV2.changeUserPassword);
router.put('/employees/:id/reset-password', adminControllerV2.changeUserPassword);
router.put('/employees/:id/password', adminControllerV2.changeUserPassword);
router.patch('/employees/:id/approve', adminControllerV2.approveEmployee);
router.post('/employees/:id/approve', adminControllerV2.approveEmployee);
router.patch('/employees/:id/permissions', adminControllerV2.updateManagerPermissions);
router.patch('/users/:id/permissions', adminControllerV2.updateManagerPermissions);
router.patch('/users/:id/approve', adminControllerV2.approveEmployee);
router.post('/users/:id/approve', adminControllerV2.approveEmployee);

// Legacy aliases or specific routes if needed
router.post('/create-user', adminControllerV2.createUser); // Alias for compatibility

// Jobs
router.get('/jobs', adminControllerV2.getJobs);
router.post('/jobs', adminControllerV2.createJob);
router.put('/jobs/:id', adminControllerV2.updateJob);
router.delete('/jobs/:id', adminControllerV2.deleteJob);

// Bookings (v2 Service Requests)
router.get('/bookings', adminControllerV2.getBookings);
router.post('/bookings', adminControllerV2.createServiceRequest);
router.put('/bookings/:id/assign', adminControllerV2.assignBooking);
router.post('/bookings/:id/assign', adminControllerV2.assignBooking);
router.post('/service-requests/:id/assign', adminControllerV2.assignBooking);
router.patch('/bookings/:id/instruction', adminControllerV2.updateJobInstruction);
router.post('/bookings/:id/instruction', adminControllerV2.updateJobInstruction);
router.patch('/service-requests/:id/instruction', adminControllerV2.updateJobInstruction);
router.post('/service-requests/:id/instruction', adminControllerV2.updateJobInstruction);
router.post('/bookings/:id/verify', adminControllerV2.verifyJobWork);
router.patch('/bookings/:id/verify', adminControllerV2.verifyJobWork);
router.post('/service-requests/:id/verify', adminControllerV2.verifyJobWork);
router.patch('/service-requests/:id/verify', adminControllerV2.verifyJobWork);
router.get('/service-requests', adminControllerV2.getServiceRequests);
router.post('/service-requests', adminControllerV2.createServiceRequest);
router.get('/service-requests/:id', adminControllerV2.getServiceRequestById);
router.put('/service-requests/:id', adminControllerV2.updateServiceRequest);
router.patch('/service-requests/:id', adminControllerV2.updateServiceRequest);
router.delete('/service-requests/:id', adminControllerV2.deleteServiceRequest);

// Services Management: CCTV catalog and pricing
router.get('/services/cctv/categories', cctvControllerV2.listCategories);
router.post('/services/cctv/categories', cctvControllerV2.categoryAdmin.create);
router.put('/services/cctv/categories/:id', cctvControllerV2.categoryAdmin.update);
router.delete('/services/cctv/categories/:id', cctvControllerV2.categoryAdmin.remove);
router.get('/services/cctv/subcategories', cctvControllerV2.listSubcategories);
router.post('/services/cctv/subcategories', cctvControllerV2.subcategoryAdmin.create);
router.put('/services/cctv/subcategories/:id', cctvControllerV2.subcategoryAdmin.update);
router.delete('/services/cctv/subcategories/:id', cctvControllerV2.subcategoryAdmin.remove);
router.get('/services/cctv/camera-types', cctvControllerV2.listCameraTypes);
router.post('/services/cctv/camera-types', cctvControllerV2.cameraTypeAdmin.create);
router.put('/services/cctv/camera-types/:id', cctvControllerV2.cameraTypeAdmin.update);
router.delete('/services/cctv/camera-types/:id', cctvControllerV2.cameraTypeAdmin.remove);
router.get('/services/cctv/addons', cctvControllerV2.listAddons);
router.post('/services/cctv/addons', cctvControllerV2.addonAdmin.create);
router.put('/services/cctv/addons/:id', cctvControllerV2.addonAdmin.update);
router.delete('/services/cctv/addons/:id', cctvControllerV2.addonAdmin.remove);
// Material master (global)
router.get('/materials', materialControllerV2.listMaterials);
router.post('/materials', materialControllerV2.admin.create);
router.put('/materials/:id', materialControllerV2.admin.update);
router.delete('/materials/:id', materialControllerV2.admin.remove);

// Inventory Management
router.get('/inventory/products', inventoryControllerV2.listProductsAdmin);
router.post('/inventory/products', inventoryControllerV2.createProductAdmin);
router.put('/inventory/products/:id', inventoryControllerV2.updateProductAdmin);
router.patch('/inventory/products/:id/status', inventoryControllerV2.toggleStatusAdmin);
router.delete('/inventory/products/:id', inventoryControllerV2.deleteProductAdmin);
router.get('/inventory/dashboard', inventoryControllerV2.getDashboardAdmin);
router.get('/inventory/products/:id', inventoryControllerV2.getItemDetailsAdmin);
router.patch('/inventory/products/:id/pricing', inventoryControllerV2.updatePricingAdmin);
router.post('/inventory/products/:id/stock', inventoryControllerV2.adjustStockAdmin);
router.get('/inventory/stock/history', inventoryControllerV2.getStockHistoryAdmin);
router.get('/inventory/stock/low-stock', inventoryControllerV2.getLowStockAlertsAdmin);
router.post('/inventory/stock/validate', inventoryControllerV2.validateStockAdmin);
router.post('/inventory/stock/allocate', inventoryControllerV2.allocateStockAdmin);
router.get('/inventory/pricing-rules', inventoryControllerV2.listPricingConfigsAdmin);
router.post('/inventory/pricing-rules', inventoryControllerV2.createPricingConfigAdmin);
router.put('/inventory/pricing-rules/:id', inventoryControllerV2.updatePricingConfigAdmin);
router.delete('/inventory/pricing-rules/:id', inventoryControllerV2.deletePricingConfigAdmin);
router.post('/inventory/calculate-quote', inventoryControllerV2.calculateDynamicQuoteAdmin);
router.get('/inventory/ai/search', inventoryControllerV2.aiSearchInventory);
router.get('/inventory/ai/compatible/:id', inventoryControllerV2.aiGetCompatibleMaterials);
router.post('/inventory/ai/prepare-quote', inventoryControllerV2.aiPrepareQuotation);
router.get('/services/cctv/products', cctvControllerV2.listProducts);
router.post('/services/cctv/products', cctvControllerV2.productAdmin.create);
router.put('/services/cctv/products/:id', cctvControllerV2.productAdmin.update);
router.delete('/services/cctv/products/:id', cctvControllerV2.productAdmin.remove);
router.get('/services/cctv/pricing-config', cctvControllerV2.getPricingConfig);

// CCTV Brands
router.get('/services/cctv/brands', cctvControllerV2.listBrands);
router.post('/services/cctv/brands', cctvControllerV2.brandAdmin.create);
router.put('/services/cctv/brands/:id', cctvControllerV2.brandAdmin.update);
router.delete('/services/cctv/brands/:id', cctvControllerV2.brandAdmin.remove);

// CCTV Models
router.get('/services/cctv/models', cctvControllerV2.listModels);
router.post('/services/cctv/models', cctvControllerV2.modelAdmin.create);
router.put('/services/cctv/models/:id', cctvControllerV2.modelAdmin.update);
router.delete('/services/cctv/models/:id', cctvControllerV2.modelAdmin.remove);

// CCTV SD Cards
router.get('/services/cctv/sd-cards', cctvControllerV2.listSdCards);
router.post('/services/cctv/sd-cards', cctvControllerV2.sdCardAdmin.create);
router.put('/services/cctv/sd-cards/:id', cctvControllerV2.sdCardAdmin.update);
router.delete('/services/cctv/sd-cards/:id', cctvControllerV2.sdCardAdmin.remove);

// CCTV Installation Charges
router.get('/services/cctv/installation-charges', cctvControllerV2.listInstallationCharges);
router.post('/services/cctv/installation-charges', cctvControllerV2.installationChargeAdmin.create);
router.put('/services/cctv/installation-charges/:id', cctvControllerV2.installationChargeAdmin.update);
router.delete('/services/cctv/installation-charges/:id', cctvControllerV2.installationChargeAdmin.remove);

// CCTV Cable Pricings
router.get('/services/cctv/cable-pricings', cctvControllerV2.listCablePricings);
router.post('/services/cctv/cable-pricings', cctvControllerV2.cablePricingAdmin.create);
router.put('/services/cctv/cable-pricings/:id', cctvControllerV2.cablePricingAdmin.update);
router.delete('/services/cctv/cable-pricings/:id', cctvControllerV2.cablePricingAdmin.remove);

// CCTV Accessories
router.get('/services/cctv/accessories', cctvControllerV2.listAccessories);
router.post('/services/cctv/accessories', cctvControllerV2.accessoryAdmin.create);
router.put('/services/cctv/accessories/:id', cctvControllerV2.accessoryAdmin.update);
router.delete('/services/cctv/accessories/:id', cctvControllerV2.accessoryAdmin.remove);

// CCTV HDDs
router.get('/services/cctv/hdds', cctvControllerV2.listHdds);
router.post('/services/cctv/hdds', cctvControllerV2.hddAdmin.create);
router.put('/services/cctv/hdds/:id', cctvControllerV2.hddAdmin.update);
router.delete('/services/cctv/hdds/:id', cctvControllerV2.hddAdmin.remove);

// CCTV Racks
router.get('/services/cctv/racks', cctvControllerV2.listRacks);
router.post('/services/cctv/racks', cctvControllerV2.rackAdmin.create);
router.put('/services/cctv/racks/:id', cctvControllerV2.rackAdmin.update);
router.delete('/services/cctv/racks/:id', cctvControllerV2.rackAdmin.remove);

// Technicians
router.get('/technicians', technicianControllerV2.listTechnicians);
router.put('/technicians/:id/status', technicianControllerV2.updateStatus);
router.put('/technicians/:id/assign', technicianControllerV2.assignManager);

// Attendance (admin)
router.post('/attendance/clock-in', attendanceControllerV2.adminClockIn);
router.post('/attendance/clock-out', attendanceControllerV2.adminClockOut);
router.put('/services/cctv/pricing-config', cctvControllerV2.upsertPricingConfig);

// Requests & Approvals
router.get('/completion-requests', adminControllerV2.getCompletionRequests);
router.put('/completion-requests/:id', adminControllerV2.updateCompletionRequest);
router.get('/payment-requests', adminControllerV2.getPaymentRequests);
router.put('/payment-requests/:id', adminControllerV2.updatePaymentRequest);

// Tracking & Reports
router.get('/tracking', adminControllerV2.getTracking);

// Technician Expenses
router.get('/expenses', adminControllerV2.getExpenses);
router.patch('/expenses/:id/approve', adminControllerV2.approveExpense);
router.post('/expenses/:id/approve', adminControllerV2.approveExpense);
router.patch('/expenses/:id/reject', adminControllerV2.rejectExpense);
router.post('/expenses/:id/reject', adminControllerV2.rejectExpense);

// System Settings
router.get('/settings', adminControllerV2.getSettings);
router.put('/settings', adminControllerV2.updateSettings);
router.patch('/settings', adminControllerV2.updateSettings);
router.post('/settings/test-ai', adminControllerV2.testAiSettings);
router.get('/reviews', adminControllerV2.getReviews);
router.get('/attendance', attendanceControllerV2.getTodayAttendance);
router.get('/attendance/monthly', attendanceControllerV2.getMonthlyMatrix);
router.get('/attendance/weekly-search', attendanceControllerV2.getAttendanceWeeklySearch);
router.get('/attendance/employee/:userId/overview', attendanceControllerV2.getEmployeeOverview);
router.get('/attendance/export', attendanceControllerV2.exportMonthlyAttendanceWorkbook);

// Daily & Travel Allowances (Admin)
router.get('/allowances/employees', allowanceControllerV2.listEmployeesForAllowances);
router.patch('/allowances/employees/:id/toggle', allowanceControllerV2.toggleEmployeeTravelAllowance);
router.get('/allowances/register', allowanceControllerV2.getAdminAllowanceRegister);
router.put('/allowances/entry', allowanceControllerV2.upsertAdminAllowanceEntry);
router.patch('/allowances/entry/:id/status', allowanceControllerV2.updateAllowanceEntryStatus);
router.get('/allowances/export', allowanceControllerV2.exportAllowanceWorkbook);
router.get('/allowances/config', allowanceControllerV2.getAllowanceConfigAdmin);
router.patch('/allowances/config', allowanceControllerV2.updateAllowanceConfigAdmin);
router.get('/addresses', adminControllerV2.getAddresses);

// ─── Dynamic Category & Subcategory Management ────────────────────────────────
const Category = require('../../models/Category');
const SubCategory = require('../../models/SubCategory');

// Categories CRUD
router.get('/catalog/categories', async (req, res) => {
  try {
    const cats = await Category.find().sort({ sortOrder: 1 }).lean();
    res.json({ success: true, data: cats });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

router.post('/catalog/categories', async (req, res) => {
  try {
    const cat = await Category.create(req.body);
    res.status(201).json({ success: true, data: cat });
  } catch (e) { res.status(400).json({ success: false, message: e.message }); }
});

router.put('/catalog/categories/:id', async (req, res) => {
  try {
    const cat = await Category.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!cat) return res.status(404).json({ success: false, message: 'Category not found' });
    res.json({ success: true, data: cat });
  } catch (e) { res.status(400).json({ success: false, message: e.message }); }
});

router.delete('/catalog/categories/:id', async (req, res) => {
  try {
    await Category.findByIdAndDelete(req.params.id);
    await SubCategory.deleteMany({ categoryId: req.params.id });
    res.json({ success: true, message: 'Category and its subcategories deleted' });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// Subcategories CRUD
router.get('/catalog/subcategories', async (req, res) => {
  try {
    const filter = req.query.categoryId ? { categoryId: req.query.categoryId } : {};
    const subs = await SubCategory.find(filter).sort({ sortOrder: 1 }).populate('categoryId', 'name slug').lean();
    res.json({ success: true, data: subs });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

router.post('/catalog/subcategories', async (req, res) => {
  try {
    const sub = await SubCategory.create(req.body);
    res.status(201).json({ success: true, data: sub });
  } catch (e) { res.status(400).json({ success: false, message: e.message }); }
});

router.put('/catalog/subcategories/:id', async (req, res) => {
  try {
    const sub = await SubCategory.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!sub) return res.status(404).json({ success: false, message: 'Subcategory not found' });
    res.json({ success: true, data: sub });
  } catch (e) { res.status(400).json({ success: false, message: e.message }); }
});

router.delete('/catalog/subcategories/:id', async (req, res) => {
  try {
    await SubCategory.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Subcategory deleted' });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// Manage packages within a subcategory
router.put('/catalog/subcategories/:id/packages', async (req, res) => {
  try {
    const sub = await SubCategory.findByIdAndUpdate(req.params.id, { packages: req.body.packages }, { new: true });
    if (!sub) return res.status(404).json({ success: false, message: 'Subcategory not found' });
    res.json({ success: true, data: sub.packages });
  } catch (e) { res.status(400).json({ success: false, message: e.message }); }
});

// Manage booking questions within a subcategory
router.put('/catalog/subcategories/:id/questions', async (req, res) => {
  try {
    const sub = await SubCategory.findByIdAndUpdate(req.params.id, { bookingQuestions: req.body.questions }, { new: true });
    if (!sub) return res.status(404).json({ success: false, message: 'Subcategory not found' });
    res.json({ success: true, data: sub.bookingQuestions });
  } catch (e) { res.status(400).json({ success: false, message: e.message }); }
});

// Quote Requests Admin Endpoints
router.get('/quotes', quoteControllerV2.getQuoteRequests);
router.get('/quotes/:id', quoteControllerV2.getQuoteRequestDetails);
router.get('/quotes/:id/pdf', quoteControllerV2.downloadQuotationPdf);
router.put('/quotes/:id', quoteControllerV2.updateQuoteRequest);
router.delete('/quotes/:id', quoteControllerV2.deleteQuoteRequest);
router.post('/quotes/:id/price', quoteControllerV2.priceQuotation);
router.post('/quotes/:id/send', quoteControllerV2.sendQuotation);
router.post('/quotes/:id/convert', quoteControllerV2.convertToBooking);
router.get('/quotes/:id/invoice', quoteControllerV2.getQuotationInvoice);
router.get('/quotes/:id/invoice/:paymentType', quoteControllerV2.getQuotationInvoice);

// Technician Penalties
router.get('/penalties', adminControllerV2.getPenalties);
router.post('/penalties', adminControllerV2.createPenalty);
router.patch('/penalties/:id', adminControllerV2.updatePenalty);
router.delete('/penalties/:id', adminControllerV2.deletePenalty);

// KYC Proofs & Unregistered Approved Candidates
router.get('/kyc', kycControllerV2.getAllKyc);
router.get('/kyc/unregistered-approved', adminControllerV2.getUnregisteredApprovedKyc);

// Main Website Visitor & Location Analytics
router.get('/analytics/main', visitorLogControllerV2.getMainAnalytics);

// System Health, Storage & PM2 Monitoring
router.get('/system-monitor', systemMonitorControllerV2.getSystemMonitor);
router.post('/system-monitor/restart', systemMonitorControllerV2.restartService);

module.exports = router;
