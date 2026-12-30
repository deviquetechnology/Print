const { randomCode } = require('../utils/codes');
const { HttpError } = require('../utils/http');
const { Referral, Setting, Shop } = require('../models');

async function getReferralSettings() {
  const settings = await Setting.getPayment();
  return {
    enabled: settings.referralEnabled,
    rewardDays: settings.referralRewardDays,
    offerText: settings.referralOfferText,
  };
}

async function validateReferralCode(code) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) return '';
  const settings = await Setting.getPayment();
  if (!settings.referralEnabled) return '';
  if (!(await Shop.exists({ referralCode: normalized }))) {
    throw new HttpError(400, 'Referral Code Not Found', 'BAD_REFERRAL_CODE');
  }
  return normalized;
}

async function attachReferral({ code, shop }) {
  if (!code) return null;
  const settings = await Setting.getPayment();
  if (!settings.referralEnabled) return null;
  const referrer = await Shop.findOne({ referralCode: code }).select('_id');
  if (!referrer || String(referrer._id) === String(shop._id)) {
    throw new HttpError(400, 'Referral Code Is No Longer Valid', 'BAD_REFERRAL_CODE');
  }
  return Referral.create({
    referrer: referrer._id,
    referred: shop._id,
    code,
    rewardDays: settings.referralRewardDays,
    offerText: settings.referralOfferText,
  });
}

async function ensureReferralCode(shop) {
  if (shop.referralCode) return shop.referralCode;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    shop.referralCode = `REF${randomCode(8)}`;
    try {
      await shop.save();
      return shop.referralCode;
    } catch (error) {
      if (error?.code !== 11000 || !error.keyPattern?.referralCode) throw error;
    }
  }
  throw new Error('Could Not Create A Unique Referral Code');
}

module.exports = { getReferralSettings, validateReferralCode, attachReferral, ensureReferralCode };
