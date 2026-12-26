const { HttpError } = require('../utils/http');
const { env } = require('../config/env');

function safeProviderText(value) {
  return typeof value === 'string' ? value.replace(/[\r\n\t]/g, ' ').slice(0, 240) : undefined;
}

async function sendOtpEmail({ email, purpose, subject, textContent, htmlContent }) {
  const { apiKey, senderEmail, senderName } = env.brevo;
  if (!apiKey || !senderEmail) {
    throw new HttpError(503, 'Email Verification Is Not Configured. Please Contact Support.', 'EMAIL_NOT_CONFIGURED');
  }

  let response;
  try {
    response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sender: { email: senderEmail, name: senderName },
        to: [{ email }],
        subject,
        textContent,
        htmlContent,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    console.error(`[email] Brevo ${purpose} request failed:`, error.message);
    throw new HttpError(502, 'Could Not Send Email. Please Try Again.', 'EMAIL_SEND_FAILED');
  }

  if (!response.ok) {
    const raw = await response.text();
    let providerError = {};
    if (raw) {
      try {
        providerError = JSON.parse(raw);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    const hint = {
      400: 'Check that BREVO_SENDER_EMAIL is verified in Brevo.',
      401: 'Check BREVO_API_KEY.',
      402: 'Check Brevo account status and email credits.',
      403: 'Check the Brevo API key permissions and sender authorization.',
      429: 'Brevo rate or account quota limit reached.',
    }[response.status] || 'Check the Brevo response details and account activity.';
    console.error(`[email] Brevo rejected ${purpose}`, {
      status: response.status,
      code: safeProviderText(providerError.code),
      message: safeProviderText(providerError.message),
      hint,
    });
    throw new HttpError(502, 'Could Not Send Email. Check Brevo Configuration And Try Again.', 'EMAIL_SEND_FAILED');
  }
}

function sendRegistrationOtp(email, otp) {
  const textContent = `Your verification code is ${otp}. It expires in 10 minutes. If you did not request this, you can ignore this email.`;
  return sendOtpEmail({
    email,
    purpose: 'registration OTP',
    subject: 'Your Devique Print verification code',
    textContent,
    htmlContent: `<p>Your Devique Print verification code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:8px">${otp}</p><p>This code expires in 10 minutes. If you did not request this, you can ignore this email.</p>`,
  });
}

function sendPasswordResetOtp(email, otp) {
  const textContent = `Your password reset code is ${otp}. It expires in 10 minutes. If you did not request this, ignore this email; your password will not change.`;
  return sendOtpEmail({
    email,
    purpose: 'password reset OTP',
    subject: 'Reset your Devique Print password',
    textContent,
    htmlContent: `<p>Your Devique Print password reset code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:8px">${otp}</p><p>This code expires in 10 minutes. If you did not request this, ignore this email; your password will not change.</p>`,
  });
}

module.exports = { sendRegistrationOtp, sendPasswordResetOtp };
