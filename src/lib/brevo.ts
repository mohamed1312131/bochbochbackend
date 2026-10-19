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

  // Caller (subscription-emails.safeSend) is responsible for capturing
  // failures. Throw so the caller can decide whether to retry / alert.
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
    throw new Error(`Brevo email send failed: ${response.status} ${response.statusText}`);
  }
}
