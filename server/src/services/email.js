const { HttpError } = require('../utils/http');
const { env } = require('../config/env');

let transporter;
let nodemailer;

function safeErrorText(value) {
  return typeof value === 'string' ? value.replace(/[\r\n\t]/g, ' ').slice(0, 240) : undefined;
}

function getTransporter() {
  const { smtpHost, smtpPort, smtpUser, smtpKey, senderEmail } = env.brevo;
  if (!smtpHost || !smtpPort || !smtpUser || !smtpKey || !senderEmail) {
    throw new HttpError(503, 'Brevo SMTP Is Not Configured. Please Contact Support.', 'EMAIL_NOT_CONFIGURED');
  }
  if (!nodemailer) {
    try {
      nodemailer = require('nodemailer');
    } catch (error) {
      if (error.code === 'MODULE_NOT_FOUND' && error.message.includes("'nodemailer'")) {
        throw new HttpError(503, 'Nodemailer Is Not Installed. Install Server Dependencies Before Sending Email.', 'EMAIL_DEPENDENCY_MISSING');
      }
      throw error;
    }
  }
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      requireTLS: smtpPort !== 465,
      auth: { user: smtpUser, pass: smtpKey },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      tls: { minVersion: 'TLSv1.2' },
    });
  }
  return transporter;
}

async function sendOtpEmail({ email, purpose, subject, text, html }) {
  const { senderEmail, senderName } = env.brevo;
  let info;
  try {
    info = await getTransporter().sendMail({
      from: { name: senderName, address: senderEmail },
      to: email,
      subject,
      text,
      html,
    });
  } catch (error) {
    console.error(`[email] Brevo SMTP ${purpose} failed`, {
      code: safeErrorText(error.code),
      responseCode: error.responseCode,
      command: safeErrorText(error.command),
      response: safeErrorText(error.response),
      message: safeErrorText(error.message),
    });
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, 'Could Not Send Email. Check Brevo SMTP Credentials And Sender.', 'EMAIL_SEND_FAILED');
  }

  if (!info.accepted?.length) {
    console.error(`[email] Brevo SMTP did not accept the ${purpose} recipient`, {
      rejected: info.rejected?.length || 0,
    });
    throw new HttpError(502, 'Could Not Send Email. Check Brevo SMTP Credentials And Sender.', 'EMAIL_SEND_FAILED');
  }
}

function sendRegistrationOtp(email, otp) {
  return sendOtpEmail({
    email,
    purpose: 'registration OTP',
    subject: 'Your Devique Print verification code',
    text: `Your verification code is ${otp}. It expires in 10 minutes. If you did not request this, you can ignore this email.`,
    html: `<p>Your Devique Print verification code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:8px">${otp}</p><p>This code expires in 10 minutes. If you did not request this, you can ignore this email.</p>`,
  });
}

function sendPasswordResetOtp(email, otp) {
  return sendOtpEmail({
    email,
    purpose: 'password reset OTP',
    subject: 'Reset your Devique Print password',
    text: `Your password reset code is ${otp}. It expires in 10 minutes. If you did not request this, ignore this email; your password will not change.`,
    html: `<p>Your Devique Print password reset code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:8px">${otp}</p><p>This code expires in 10 minutes. If you did not request this, ignore this email; your password will not change.</p>`,
  });
}

function sendLoginSecurityOtp(email, otp) {
  return sendOtpEmail({
    email,
    purpose: 'login security OTP',
    subject: 'Confirm your Devique Print sign-in',
    text: `Your sign-in verification code is ${otp}. It expires in 10 minutes. If this was not you, change your password and contact support.`,
    html: `<p>A sign-in needs additional verification.</p><p>Your code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:8px">${otp}</p><p>It expires in 10 minutes. If this was not you, change your password and contact support.</p>`,
  });
}

module.exports = { sendRegistrationOtp, sendPasswordResetOtp, sendLoginSecurityOtp };
