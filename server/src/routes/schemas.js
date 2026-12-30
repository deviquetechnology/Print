const { z } = require('zod');

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid Id');
const password = z
  .string()
  .min(8, 'Min 8 Characters')
  .max(72)
  .regex(/[A-Za-z]/, 'Must Contain A Letter')
  .regex(/[0-9]/, 'Must Contain A Number');
const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^(\+91|91)(?=\d{10}$)/, ''))
  .refine((v) => v === '' || /^[6-9]\d{9}$/.test(v), 'Enter A Valid 10 Digit Mobile Number');
const optionalDate = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v) => (v ? new Date(v) : null))
  .refine((d) => d === null || !Number.isNaN(d.getTime()), 'Invalid Date');
const pageRange = z
  .string()
  .trim()
  .max(60)
  .refine((v) => v === '' || /^\d+(\s*-\s*\d+)?(\s*,\s*\d+(\s*-\s*\d+)?)*$/.test(v), 'Page Range Like 1-3,5');

const printOptions = z.object({
  copies: z.coerce.number().int().min(1).max(500).default(1),
  color: z.enum(['bw', 'color']).default('bw'),
  sides: z.enum(['single', 'double']).default('single'),
  pageRange: pageRange.default(''),
  paperSize: z.enum(['A4', 'A3', 'A5', 'Letter', 'Legal']).default('A4'),
});

const printSettings = z.object({
  fontSize: z.coerce.number().min(6).max(48),
  lineHeight: z.coerce.number().min(1).max(3),
  margin: z.enum(['none', 'narrow', 'normal', 'wide']),
  scale: z.enum(['fit', 'actual', 'custom']),
  customScale: z.coerce.number().int().min(10).max(400),
  orientation: z.enum(['auto', 'portrait', 'landscape']),
});
// per-file override: every field optional, null = use shop default
const printOverride = z.object(Object.fromEntries(Object.entries(printSettings.shape).map(([k, v]) => [k, v.nullable().optional()])));

const acceptedAgreements = z.array(z.object({ id: objectId, version: z.coerce.number().int().min(1) })).max(50).optional().default([]);

const money = z.coerce.number().min(0).max(10000);
const rateRow = z.object({ bwSingle: money, bwDouble: money, colorSingle: money, colorDouble: money }).partial();
const upiId = z.string().trim().max(60).refine((v) => v === '' || /^[\w.-]{2,}@[a-zA-Z]{2,}$/.test(v), 'Invalid UPI Id');

module.exports = {
  z,
  printSettings,
  printOverride,
  shopPricing: z.object({
    showPrice: z.boolean().optional(),
    acceptUpi: z.boolean().optional(),
    mode: z.enum(['simple', 'perSize']).optional(),
    rates: z.object({ A4: rateRow, A3: rateRow, Legal: rateRow, Letter: rateRow }).partial().optional(),
    otherSizeExtra: money.optional(),
    upiId: upiId.optional(),
    upiPayeeName: z.string().trim().max(60).optional(),
    upiMerchant: z.boolean().optional(),
    // upload = customer sees price + Pay right after upload, after_print = only after the shop prints
    paymentWhen: z.enum(['upload', 'after_print']).optional(),
    showBill: z.boolean().optional(),
    payMethods: z.object({ upiApp: z.boolean(), qr: z.boolean(), shopQr: z.boolean(), cash: z.boolean() }).partial().optional(),
  }),
  // shopkeeper types the final amount by hand (null = go back to the rate card price)
  jobAmount: z.object({ amount: z.union([z.null(), z.coerce.number().min(0).max(100000)]) }),
  jobFileEdit: z.object({
    options: z.object({
      copies: z.coerce.number().int().min(1).max(500),
      color: z.enum(['bw', 'color']),
      sides: z.enum(['single', 'double']),
      pageRange: pageRange,
      paperSize: z.enum(['A4', 'A3', 'A5', 'Letter', 'Legal']),
    }).partial().optional(),
    printSettings: printOverride.optional(),
  }),
  jobPaymentStatus: z.object({ status: z.enum(['unpaid', 'verified', 'at_shop']) }),
  customerPayment: z.object({
    key: z.string().length(32),
    method: z.enum(['upi', 'shop']),
    utr: z.string().trim().regex(/^[A-Za-z0-9]{6,30}$/, 'Enter A Valid UTR / Transaction Id').optional(),
  }),
  adminCreateShop: z.object({
    ownerName: z.string().trim().min(2).max(80),
    shopName: z.string().trim().min(2).max(100),
    email: z.string().trim().toLowerCase().email(),
    phone: phone.optional().default(''),
    password,
    city: z.string().trim().max(60).optional().default(''),
    address: z.string().trim().max(250).optional().default(''),
    planId: z.union([objectId, z.literal('')]).optional().default(''),
  }),
  adjustDays: z.object({
    days: z.coerce.number().int().min(-3650).max(3650).refine((v) => v !== 0, 'Days Cannot Be 0'),
    note: z.string().trim().max(300).optional().default(''),
  }),
  objectId,
  password,
  phone,
  optionalDate,
  printOptions,
  register: z.object({
    shopName: z.string().trim().min(2).max(100),
    name: z.string().trim().min(2).max(80),
    email: z.string().trim().toLowerCase().email(),
    phone: phone.optional().default(''),
    password,
    city: z.string().trim().max(60).optional().default(''),
    address: z.string().trim().max(250).optional().default(''),
    captchaId: z.string().max(200).optional(),
    captchaText: z.string().trim().max(10).optional(),
    agreements: acceptedAgreements,
  }),
  googleLogin: z.object({ credential: z.string().min(20).max(4096) }),
  // Google sign-up: only the Google credential + ticked agreements. Shop details are filled later in Settings.
  googleRegister: z.object({
    credential: z.string().min(20).max(4096),
    shopName: z.string().trim().max(100).optional().default(''),
    agreements: acceptedAgreements,
  }),
  agreementAccept: z.object({ agreements: acceptedAgreements }),
  agreement: z.object({
    title: z.string().trim().min(2).max(150),
    slug: z.string().trim().toLowerCase().max(80).regex(/^[a-z0-9-]*$/, 'Slug: Only a-z, 0-9 And -').optional().default(''),
    content: z.string().trim().min(10, 'Agreement Text Is Too Short').max(50000),
    active: z.boolean().optional().default(true),
    required: z.boolean().optional().default(true),
    sortOrder: z.coerce.number().int().min(0).max(1000).optional().default(0),
  }),
  registrationEmail: z.object({
    email: z.string().trim().toLowerCase().email(),
  }),
  registrationOtp: z.object({
    email: z.string().trim().toLowerCase().email(),
    otp: z.string().regex(/^\d{6}$/, 'Enter The 6 Digit Verification Code'),
  }),
  passwordReset: z.object({
    email: z.string().trim().toLowerCase().email(),
    otp: z.string().regex(/^\d{6}$/, 'Enter The 6 Digit Verification Code'),
    newPassword: password,
  }),
  login: z.object({
    email: z.string().trim().toLowerCase().email(),
    password: z.string().min(1).max(100),
    role: z.enum(['superadmin', 'shopkeeper']).optional(),
    captchaId: z.string().max(200).optional(),
    captchaText: z.string().trim().max(10).optional(),
  }),
  // currentPassword may be empty only for Google accounts that never set a password
  changePassword: z.object({ currentPassword: z.string().max(100).optional().default(''), newPassword: password }),
  jobCreate: z.object({
    customerName: z.string().trim().max(60).optional().default(''),
    customerPhone: phone.optional().default(''),
    note: z.string().trim().max(500).optional().default(''),
    retentionHours: z.coerce.number().optional(), // ignored: files always auto delete after FILE_RETENTION_MINUTES
    options: z.string().max(20000).optional().default('[]'),
  }),
  plan: z.object({
    name: z.string().trim().min(2).max(60),
    priceInr: z.coerce.number().min(0).max(1000000),
    durationDays: z.coerce.number().int().min(1).max(3650),
    features: z.string().max(2000).optional().default(''),
    trialDays: z.coerce.number().int().min(0).max(90).optional().default(0),
    active: z.boolean().optional().default(true),
    sortOrder: z.coerce.number().int().optional().default(0),
  }),
  coupon: z.object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/, '3-30 Letters / Numbers'),
    percent: z.coerce.number().int().min(1).max(100),
    maxUses: z.coerce.number().int().min(0).max(1000000).optional().default(0),
    validTill: optionalDate,
    active: z.boolean().optional().default(true),
  }),
  codeGenerate: z.object({
    planId: objectId,
    count: z.coerce.number().int().min(1).max(500),
    maxUses: z.coerce.number().int().min(1).max(10000).default(1),
    expiresAt: optionalDate,
    prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,6}$/).optional().default('DVQ'),
    note: z.string().trim().max(200).optional().default(''),
  }),
  quote: z.object({ planId: objectId, couponCode: z.string().trim().max(30).optional().default('') }),
  upiPayment: z.object({
    planId: objectId,
    couponCode: z.string().trim().max(30).optional().default(''),
    utr: z.string().trim().regex(/^[A-Za-z0-9]{6,30}$/, 'Enter A Valid UTR / Transaction Id'),
  }),
  redeem: z.object({ code: z.string().trim().toUpperCase().min(4).max(40) }),
  razorpayVerify: z.object({
    razorpay_order_id: z.string().min(5).max(60),
    razorpay_payment_id: z.string().min(5).max(60),
    razorpay_signature: z.string().min(10).max(200),
  }),
  settings: z.object({
    razorpayEnabled: z.boolean().optional(),
    upiEnabled: z.boolean().optional(),
    codeEnabled: z.boolean().optional(),
    upiId: z.string().trim().max(60).refine((v) => v === '' || /^[\w.-]{2,}@[a-zA-Z]{2,}$/.test(v), 'Invalid UPI Id').optional(),
    upiPayeeName: z.string().trim().max(60).optional(),
    supportPhone: z.string().trim().max(20).optional(),
    supportEmail: z.union([z.string().trim().email(), z.literal('')]).optional(),
  }),
  extend: z.object({ days: z.coerce.number().int().min(1).max(3650), note: z.string().trim().max(300).optional().default('') }),
  assignPlan: z.object({ planId: objectId, note: z.string().trim().max(300).optional().default('') }),
  reject: z.object({ reason: z.string().trim().min(3).max(300) }),
  shopProfile: z.object({
    ownerName: z.string().trim().min(2).max(80).optional(),
    name: z.string().trim().min(2).max(100).optional(),
    phone: phone.optional(),
    address: z.string().trim().max(250).optional(),
    city: z.string().trim().max(60).optional(),
  }),
};
