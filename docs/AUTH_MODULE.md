# Auth Module Documentation

**Version:** 1.0  
**Status:** Complete & Tested  
**Last Updated:** April 12, 2026

---

## Stack
- JWT: `jose` v6.2.2 (HS256)
- Password hashing: `bcryptjs` (cost 12)
- OTP: `otplib` v13
- Google OAuth: `google-auth-library` (server-side only)
- Email: Brevo REST API
- SMS: Twilio (placeholder, InfoBip primary when configured)
- Cookie: `@fastify/cookie` (httpOnly, Secure, SameSite=Strict)

---

## Files
src/
├── lib/
│   ├── jwt.ts              — sign/verify access tokens (jose)
│   ├── bcrypt.ts           — hash/compare passwords and tokens
│   ├── otp.ts              — generate/hash/verify 6-digit OTPs
│   ├── brevo.ts            — send transactional emails via Brevo REST API
│   └── google-auth.ts      — verify Google idToken server-side
├── middleware/
│   ├── authenticate.ts     — verify Bearer JWT, attach userId/tier/status to request
│   └── subscription-gate.ts — check accountStatus (SOFT_LOCKED/SUSPENDED)
├── modules/auth/
│   ├── auth.types.ts       — TypeScript interfaces
│   ├── auth.schema.ts      — Zod validation schemas
│   ├── auth.service.ts     — business logic
│   └── auth.routes.ts      — Fastify route definitions
└── jobs/
└── trial-check.ts      — daily cron: trial → soft lock → suspend → delete

---

## Endpoints

All endpoints prefixed with `/api/v1/auth`

| Method | Endpoint | Description | Rate Limit |
|--------|----------|-------------|------------|
| POST | `/register` | Register with email + password | 3/hour per IP |
| POST | `/login` | Login with email + password | 5/15min per IP |
| POST | `/login/google` | Login with Google idToken | None |
| POST | `/refresh` | Rotate refresh token | None |
| POST | `/logout` | Revoke refresh token | None |
| POST | `/verify-email` | Verify email OTP | None |
| POST | `/verify-phone` | Verify phone OTP | None |
| POST | `/forgot-password` | Send password reset OTP | None |
| POST | `/reset-password` | Reset password with OTP | None |

---

## Request/Response Schemas

### POST /register
```json
// Request
{
  "email": "user@example.com",
  "password": "12345678",
  "fullName": "Test User",      // optional
  "phone": "+21612345678"       // optional
}

// Response 201
{
  "user": {
    "id": "uuid",
    "email": "user@example.com",
    "fullName": "Test User",
    "subscriptionTier": "TRIAL",
    "accountStatus": "ACTIVE",
    "emailVerified": false,
    "phoneVerified": false
  }
}
```

### POST /login
```json
// Request
{
  "email": "user@example.com",
  "password": "12345678"
}

// Response 200
// Sets httpOnly cookie: refreshToken
{
  "accessToken": "eyJ...",
  "user": {
    "id": "uuid",
    "email": "user@example.com",
    "fullName": "Test User",
    "subscriptionTier": "TRIAL",
    "accountStatus": "ACTIVE",
    "emailVerified": true,
    "phoneVerified": false
  }
}
```

### POST /login/google
```json
// Request
{
  "idToken": "google-id-token-here"
}

// Response 200
// Sets httpOnly cookie: refreshToken
{
  "accessToken": "eyJ...",
  "user": { ... }
}
```

### POST /refresh
```json
// Request: no body, uses httpOnly cookie

// Response 200
// Sets new httpOnly cookie: refreshToken
{
  "accessToken": "eyJ..."
}
```

### POST /logout
```json
// Request: no body, uses httpOnly cookie

// Response 204: no content
```

### POST /verify-email
```json
// Request
{
  "userId": "uuid",
  "otp": "123456"
}

// Response 200
{
  "message": "Email verified"
}
```

### POST /verify-phone
```json
// Request
{
  "userId": "uuid",
  "otp": "123456"
}

// Response 200
{
  "message": "Phone verified"
}
```

### POST /forgot-password
```json
// Request
{
  "email": "user@example.com"
}

// Response 200
{
  "message": "If email exists, OTP sent"
}
```

### POST /reset-password
```json
// Request
{
  "email": "user@example.com",
  "otp": "123456",
  "newPassword": "newpassword123"
}

// Response 200
{
  "message": "Password reset successful"
}
```

---

## Token Strategy

### Access Token
- Algorithm: HS256
- Expiry: 15 minutes
- Storage: Flutter memory only (never localStorage)
- Payload: `{ userId, tier, status, iat, exp }`
- Usage: `Authorization: Bearer <token>`

### Refresh Token
- Algorithm: HS256
- Expiry: 30 days ABSOLUTE (no sliding window)
- Storage: httpOnly + Secure + SameSite=Strict cookie
- Path: `/api/v1/auth/refresh`
- Format: `tokenId:tokenRaw` (enables O(1) lookup)
- Rotation: every use issues new token, same familyId

### Refresh Token Family Tracking
Token used    → mark used_at, issue new token same family
Token reused  → token already has used_at → revoke ENTIRE family (theft detected)
Logout        → revoke current token only
Password reset → revoke ALL user tokens

---

## OTP Strategy
- Length: 6 digits
- Expiry: 10 minutes
- Max attempts: 3 (then TooManyRequestsError)
- Storage: bcrypt hashed in `otp_codes` table
- Never stored raw
- Deleted after successful verification

---

## Trial Flow
Day 0:   Register → subscriptionTier=TRIAL, accountStatus=ACTIVE
trialEndsAt = NOW() + 30 days
Subscription record created (tier=TRIAL, status=ACTIVE)
Day 27:  [cron] Warn user — trial ending in 3 days
TODO: push + email notification
Day 30:  [cron] trialEndsAt reached
accountStatus: ACTIVE → SOFT_LOCKED
gracePeriodEndsAt = NOW() + 5 days
subscription.status: ACTIVE → GRACE
TODO: push + email notification
Day 35:  [cron] gracePeriodEndsAt reached
accountStatus: SOFT_LOCKED → SUSPENDED
subscription.status: GRACE → EXPIRED
TODO: push + email notification
Day 90:  [cron] Flag for deletion
TODO: send deletion warning email
Day 120: [cron] Hard delete (soft delete — set deletedAt)

### Account Status Effects
| Status | Login | Read Data | Create/AI | Description |
|--------|-------|-----------|-----------|-------------|
| ACTIVE | ✅ | ✅ | ✅ | Normal |
| SOFT_LOCKED | ✅ | ✅ | ❌ | Grace period |
| SUSPENDED | ✅ | ❌ | ❌ | Upgrade screen |

---

## Middleware Usage

### authenticate
Attach to any protected route:
```typescript
import { authenticate } from '../../middleware/authenticate'

fastify.get('/protected', { preHandler: authenticate }, handler)
```

### requireActiveSubscription
Attach to PRO-only routes (after authenticate):
```typescript
import { authenticate } from '../../middleware/authenticate'
import { requireActiveSubscription } from '../../middleware/subscription-gate'

fastify.post('/ai/generate', {
  preHandler: [authenticate, requireActiveSubscription]
}, handler)
```

---

## Database Tables Used

| Table | Purpose |
|-------|---------|
| `users` | Main user record |
| `refresh_tokens` | Refresh token family tracking |
| `otp_codes` | Hashed OTPs for email/phone verification |
| `device_tokens` | FCM tokens for push notifications (upsert on login) |
| `subscriptions` | Trial/PRO subscription record |

---

## Error Codes

| Code | Status | Description |
|------|--------|-------------|
| UNAUTHORIZED | 401 | Invalid/expired token or credentials |
| FORBIDDEN | 403 | Insufficient permissions |
| CONFLICT | 409 | Email/phone already exists |
| BAD_REQUEST | 400 | Invalid OTP or input |
| TOO_MANY_REQUESTS | 429 | Rate limit or max OTP attempts exceeded |
| SOFT_LOCKED | 402 | Trial expired, grace period active |
| SUSPENDED | 402 | Account suspended, upgrade required |

---

## Environment Variables Required

```env
JWT_SECRET=<64-char hex>
JWT_ACCESS_EXPIRY=15m
JWT_REFRESH_EXPIRY=30d
BCRYPT_ROUNDS=12
GOOGLE_CLIENT_ID=<from Google Cloud Console>
GOOGLE_CLIENT_SECRET=<from Google Cloud Console>
BREVO_API_KEY=xkeysib-<key>
BREVO_SENDER_EMAIL=<verified sender>
BREVO_SENDER_NAME=Social Commerce App
TRIAL_DAYS=30
GRACE_PERIOD_DAYS=5
```

---

## Known Limitations & TODOs

- [ ] SMS OTP via InfoBip not configured (Twilio placeholder in place)
- [ ] Push notifications on trial transitions (notifications module needed)
- [ ] Admin endpoint to manually upgrade/suspend users (admin module needed)
- [ ] Google OAuth requires `http://localhost` in authorized JavaScript origins for local testing
- [ ] Brevo sender domain should be verified production domain (not Gmail) before launch

---

## Testing

```bash
# Register
curl -X POST http://localhost:3000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"12345678","fullName":"Test"}' | jq

# Verify email (get OTP from server logs)
curl -X POST http://localhost:3000/api/v1/auth/verify-email \
  -H "Content-Type: application/json" \
  -d '{"userId":"<id>","otp":"<otp>"}' | jq

# Login
curl -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"12345678"}' \
  -c cookies.txt | jq

# Refresh
curl -X POST http://localhost:3000/api/v1/auth/refresh \
  -b cookies.txt -c cookies.txt | jq

# Logout
curl -X POST http://localhost:3000/api/v1/auth/logout \
  -b cookies.txt | jq

# Forgot password
curl -X POST http://localhost:3000/api/v1/auth/forgot-password \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com"}' | jq

# Reset password (get OTP from server logs)
curl -X POST http://localhost:3000/api/v1/auth/reset-password \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","otp":"<otp>","newPassword":"newpass123"}' | jq

# Clear rate limits (development only)
redis-cli KEYS "rate:*" | xargs redis-cli DEL

# Clear test user
psql social_commerce -c "DELETE FROM users WHERE email='test@example.com';"
```
