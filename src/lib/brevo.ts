import * as Sentry from '@sentry/node';

const BREVO_API_KEY = process.env.BREVO_API_KEY;
const BREVO_SENDER_EMAIL = process.env.BREVO_SENDER_EMAIL;

export async function sendEmail(
  to: string,
  subject: string,
  htmlContent: string
): Promise<void> {
  if (!BREVO_API_KEY) {
    console.log(`[DEV EMAIL] To: ${to} | Subject: ${subject} | Body: ${htmlContent}`);
    return;
  }

  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': BREVO_API_KEY,
      },
      body: JSON.stringify({
        sender: { email: BREVO_SENDER_EMAIL },
        to: [{ email: to }],
        subject,
        htmlContent,
      }),
    });
    if (!response.ok) {
      throw new Error(`Failed to send email: ${response.statusText}`);
    }
  } catch (error) {
    console.error('Failed to send email:', error);
    Sentry.captureException(error, { tags: { subsystem: 'brevo' } });
  }
}