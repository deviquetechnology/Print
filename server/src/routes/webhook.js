const express = require('express');
const { asyncHandler } = require('../utils/http');
const { verifyWebhookSignature, completePayment } = require('../services/payments');
const { Payment } = require('../models');

const router = express.Router();

// Razorpay Dashboard -> Settings -> Webhooks -> URL: https://<api>/api/webhooks/razorpay
// Events: payment.captured, order.paid, payment.failed
router.post('/razorpay', express.raw({ type: '*/*', limit: '1mb' }), asyncHandler(async (req, res) => {
  const signature = req.headers['x-razorpay-signature'];
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  if (!signature || !verifyWebhookSignature(raw, signature)) {
    return res.status(400).json({ error: 'Invalid Signature' });
  }
  let event;
  try {
    event = JSON.parse(raw.toString('utf8'));
  } catch {
    return res.status(400).json({ error: 'Bad Payload' });
  }
  const pay = event?.payload?.payment?.entity;
  const order = event?.payload?.order?.entity;
  const orderId = pay?.order_id || order?.id;
  if (!orderId) return res.json({ ok: true, ignored: true });

  if (event.event === 'payment.captured' || event.event === 'order.paid') {
    const payment = await Payment.findOne({ razorpayOrderId: orderId });
    if (payment) {
      const paidPaise = pay?.amount ?? order?.amount_paid;
      if (paidPaise !== undefined && Number(paidPaise) < Math.round(payment.amount * 100)) {
        console.warn('[webhook] amount mismatch for', orderId);
        return res.json({ ok: true, ignored: 'amount_mismatch' });
      }
      await completePayment({ _id: payment._id }, pay?.id ? { razorpayPaymentId: pay.id } : {});
    }
  } else if (event.event === 'payment.failed') {
    await Payment.updateOne({ razorpayOrderId: orderId, status: 'created' }, { $set: { status: 'failed' } });
  }
  return res.json({ ok: true });
}));

module.exports = router;
