// Use Resend's HTTPS API rather than SMTP so Render's free tier can deliver email.
export function verificationMailer() {
  const apiKey = process.env.RESEND_API_KEY
  const sender = process.env.VERIFICATION_FROM || 'Care Finder <support@stillmatter3d.com>'
  const origin = process.env.PUBLIC_APP_ORIGIN || (process.env.NODE_ENV === 'production' ? 'https://carefinder-vwsy.onrender.com' : '')
  if (!apiKey || !origin) return null
  const url = new URL(origin)
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('PUBLIC_APP_ORIGIN must be a public HTTPS origin.')
  return async (email, token) => {
    const link = new URL('/#/verify-email?token=' + encodeURIComponent(token), url.origin).href
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: sender, to: [email], subject: 'Verify your Care Finder email address',
        text: 'Confirm your Care Finder account by opening this link and selecting Verify email. The link expires in 24 hours. If you did not request an account, ignore this email.\n\n' + link }),
      signal: AbortSignal.timeout(10000)
    })
    if (!response.ok) throw new Error('Verification delivery failed.')
  }
}
