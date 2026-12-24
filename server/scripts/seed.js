/**
 * npm run seed
 * - Creates the superadmin (SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD from .env)
 * - Creates one sample plan if no plan exists
 * - Creates default payment settings
 * Safe to run again: it never overwrites an existing superadmin password
 * unless you run:  npm run seed -- --reset-password
 */
const mongoose = require('mongoose');
const { env } = require('../src/config/env');
const { User, Plan, Setting, Job, Payment, Counter } = require('../src/models');

async function seed({ uri = env.mongoUri, email, password, resetPassword = false, log = console.log } = {}) {
  const adminEmail = (email || process.env.SUPERADMIN_EMAIL || 'info@deviquetechnology.in').toLowerCase();
  const adminPassword = password || process.env.SUPERADMIN_PASSWORD;
  if (!adminPassword || adminPassword.length < 8) throw new Error('Set SUPERADMIN_PASSWORD (min 8 chars) in server/.env');

  if (mongoose.connection.readyState !== 1) await mongoose.connect(uri);
  await Promise.all([Job.syncIndexes(), Payment.syncIndexes(), Counter.syncIndexes()]);

  let admin = await User.findOne({ email: adminEmail }).select('+passwordHash');
  if (!admin) {
    admin = new User({ name: 'Super Admin', email: adminEmail, role: 'superadmin' });
    await admin.setPassword(adminPassword);
    await admin.save();
    log(`✔ Superadmin created: ${adminEmail}`);
  } else if (resetPassword) {
    await admin.setPassword(adminPassword);
    admin.role = 'superadmin';
    await admin.save();
    log(`✔ Superadmin password reset: ${adminEmail}`);
  } else {
    log(`• Superadmin already exists: ${adminEmail} (password not changed)`);
  }

  if ((await Plan.countDocuments()) === 0) {
    await Plan.create({
      name: 'Monthly Pro',
      priceInr: 299,
      durationDays: 30,
      trialDays: 7,
      features: 'Unlimited QR Uploads\nShop QR Poster\nDesktop Silent Printing\nAuto Delete After Expiry\nEmail Support',
      active: true,
    });
    log('✔ Sample plan created: Monthly Pro (₹299 / 30 days, 7 day trial)');
  } else {
    log('• Plans already exist, sample plan skipped');
  }

  await Setting.getPayment();
  log('✔ Payment settings ready');
  return admin;
}

if (require.main === module) {
  seed({ resetPassword: process.argv.includes('--reset-password') })
    .then(() => mongoose.disconnect())
    .then(() => process.exit(0))
    .catch((e) => {
      console.error('✖ Seed failed:', e.message);
      process.exit(1);
    });
}

module.exports = { seed };
