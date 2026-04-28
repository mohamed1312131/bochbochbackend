# AI_MODULE.md — Foundation Architecture

**Version:** 2.0 (design)
**Last Updated:** 2026-04-18
**Scope:** Platform layer for all AI features. v1 feature = Caption + Image Enhancement (separate doc).
**Priority:** UX > Performance > Quality > Security

---

## 1. Purpose and Non-Goals

Defines platform primitives every AI feature depends on: provider abstraction, tier gating, quotas, rate limiting, prompt versioning, moderation, cost controls, compliance, observability, error handling.

Feature flows live in separate documents and consume this foundation.

**Not in scope anywhere:** virtual try-on, AI-generated product imagery, AI upscaling of blurry photos, AI-suggested posting times (v1.5 from seller's own data), on-device generative AI, video generation, manual brand voice configuration UI.

---

## 2. Guiding Principles

**P1. AI never touches product pixels.** Product cut out deterministically (Photoroom), AI edits scene only, original product pixels composited back on top. Eliminates ~80% of hallucination risk and keeps us clear of EU AI Act "substantial modification" thresholds.

**P2. Refuse before spending.** Client-side quality gate rejects below-floor photos before backend ever sees them. Saves inference cost, trust, and support load.

**P3. Every LLM call is audited.** `ai_generations` row written with prompt snapshot, raw response, version, latency, cost. No exceptions. Required for prompt quality analytics and EU AI Act audit trail.

**P4. Every AI feature has a kill switch.** Independent env-var flags per feature. Flip to false = "Coming soon" with no deploy.

**P5. Graceful degradation over hard failure.** Provider outages show "try again in a minute," not stack traces. Non-AI features unaffected.

**P6. Text fallback is automatic; image fallback is not.** Gemini → Claude for text is visually indistinguishable to sellers and raises reliability. FLUX → Photoroom for image produces different aesthetics — silent fallback would degrade consistency. Different policies per modality.

---

## 3. Scale Targets

Year-1 production targets. Architecture scales linearly to 5× these numbers.

| Metric | Normal | Peak |
|---|---|---|
| Registered users | 10,000 | — |
| DAU | 2,000 | — |
| Concurrent sessions | 200 | 500 |
| Concurrent AI generations | 50 | 200 |
| AI generations/hour | 1,000 | 5,000 |
| Caption P95 latency | 5s | 8s |
| Image enhance P95 latency | 12s | 18s |
| Uptime SLO | 99.9% | — |

**Capacity implications:**
- 4 Fastify instances minimum (autoscale to 8) — AI endpoints hold connections 5-15s.
- PgBouncer transaction-mode pooling (existing).
- Gemini 2.5 Flash quota increase required from default 2K RPM → 5K RPM (sales request to Google Cloud).
- Photoroom Partner tier required (10 RPS standard → 60 RPS peak).
- Fal.ai pay-per-use, no quota ceiling.

All capacity gates must be confirmed with vendors **before** beta opens.

---

## 4. Vendor Stack

All vendors EU-region. DPA signed before production traffic.

| Purpose | Primary | Fallback | Cost (reference) |
|---|---|---|---|
| Image analysis + caption | Gemini 2.5 Flash (Vertex europe-west4) | Claude Sonnet 4.5 (Anthropic EU) | $0.002/analysis, $0.003/caption set |
| Background removal + relight | Photoroom API (France) | BRIA RMBG 2.0 via Fal.ai (EU) | $0.02-0.10/op |
| Scene generation | Fal.ai FLUX.1 Kontext Pro (EU) | None — disable feature if out | $0.04-0.08/image |
| Storage + CDN + smart crop | Cloudinary (EU) | Existing | Existing tier |
| On-device quality gate | Apple Vision / MediaPipe | N/A | Free |

Vendors not chosen (with reason): **remove.bg** (5-50× Photoroom cost, no mobile SDK), **Magnific** (explicitly hallucinates — fraud risk), **Midjourney** (poor product fidelity), **on-device generative** (target devices can't run it).

---

## 5. Provider Abstraction Layer `[V1]`

Single `AIProvider` interface. Implementations: Gemini (primary), Claude (fallback for text).

**Methods:**
- `analyzeImage(params)` → vision analysis with per-category verdict + notes (FR/AR).
- `generateCaptions(params)` → N caption variations with hashtags.
- `moderateText(params)` → `{safe, reasons[]}` classification.
- `estimateTokens(prompt)` → pre-flight cost estimate.

**Return contract (discriminated union):**
- `{status: 'ok', data, metadata}` — metadata has provider, modelVersion, promptVersion, latencyMs, tokensUsed, costMillicents.
- `{status: 'rate_limited', retryAfterMs}`
- `{status: 'unavailable', reason}`
- `{status: 'rejected', reason}` — vendor safety filter.
- `{status: 'quota_exceeded', resource}` — vendor quota.

**No exceptions thrown across provider boundary** for operational conditions — only for programmer bugs.

**Image operations (Photoroom, Fal) sit behind a separate `ImagePipeline` interface.** Different abstraction level (pixel ops vs reasoning). Forcing one interface would require method bloat.

**Fallback policy:**
- Text endpoints: 2 consecutive Gemini failures → auto-retry via Claude, flag the session in logs. Seller sees no difference.
- Image endpoints: no auto-fallback. Circuit opens, seller sees "try again in a minute."

**Selection:** `AI_PROVIDER_TEXT` env var (default `gemini`). Resolved at boot.

---

## 6. Prisma Schema Additions

**One new table. That's it.**

### `AiSession` `[V1]`

Groups 1-N `AiGeneration` rows into one user journey for funnel analytics.

Fields: `id, userId, featureType, status (IN_PROGRESS|COMPLETED|ABANDONED|FAILED), productId, createdAt, updatedAt`. Index on `(userId, createdAt DESC)`.

**Not included:** `totalCostMillicents` — compute from `AiGeneration` aggregation, avoid denormalization.

### Additions to existing `AiGeneration` `[V1]`

- `sessionId` (UUID, nullable, FK to `AiSession.id`)
- `costMillicents` (INTEGER) — actual cost of this generation

### What I explicitly did NOT add

- `AiUsageLog` — Sentry captures failures with more context than a DB row.
- `AiProviderHealth` — Redis handles circuit state natively with TTL. Durability across restart is not a real requirement (circuit re-opens on next failure in seconds).
- `AiContentHash` — Redis-only 24h cache. No query pattern needs durable storage.

Cutting these saves three migrations, three query patterns, and three ops surfaces.

---

## 7. Redis Key Layout `[V1]`

All ephemeral state. Namespaced under `ai:` for cleanup.

**Quota counters:** `ai:quota:{feature}:{userId}:{YYYY-MM}` — INTEGER, TTL = end of Africa/Tunis calendar month.

**TRIAL-specific quota:** `ai:quota:{feature}:{userId}:trial` — separate window keyed to trial start, not calendar month. Prevents end-of-month signups getting 1 day of trial quota.

**Rate limits:** `ai:rate:{userId}:{endpoint}:{60s-window-start}` — sliding window counter, TTL 120s.

**Circuit breaker state:** `ai:health:{provider}` — state snapshot, TTL 60s (forces periodic re-evaluation). Values: `CLOSED`, `OPEN`, `HALF_OPEN`, `consecutiveFailures`, `openedAt`.

**Daily cost tracker:** `ai:cost:daily:{YYYY-MM-DD}` — global cost in millicents, TTL 48h.

**Content hash cache:** `ai:hash:{userId}:{sha256}` — JSON blob of analysis result, TTL 24h. Prevents re-analyzing the same photo within a session.

**Double-submit locks:** `ai:lock:session:{sessionId}` — `SET NX EX 30`, prevents double-tap duplicate generations.

Memory budget at 10K users × 3 quota features: ~30K quota keys + transient keys. <1 MB total.

---

## 8. Tier Gating and Usage Quotas `[V1]`

### Initial quotas (monthly, per feature)

| Feature | TRIAL | FREE | PRO soft | PRO hard |
|---|---|---|---|---|
| Image analysis | 15 | 2 | 500 | 1,000 |
| Image enhance | 10 | 0 | 300 | 600 |
| Caption generation | 15 | 3 | 500 | 1,000 |

**These numbers are starting points, not engineered.** They will be tuned from Phase 1 beta data before Phase 2. The quota config lives in env vars (`AI_QUOTA_*`) so tuning is a config change, not a deploy.

Reasoning basis: Amira persona (PRD) creates ~30-60 pieces of content/month. PRO limit of 500 gives 8-16× headroom for power users. TRIAL of 15 = 1 full end-to-end flow every 2 days for 30 days, enough to experience value without abuse. FREE is deliberately painful — the purpose of FREE tier is read-only data access, not creation.

### Soft vs hard cap (PRO only)

- **80% of hard cap:** one-time banner + push notification ("You've used 80% of this month's AI quota").
- **100% of hard cap:** generation refused with `AI_QUOTA_EXCEEDED`, message includes reset date.

TRIAL/FREE hit a paywall, not a soft warning.

### Quota check flow

Per request, before calling provider:
1. Check `accountStatus` (existing subscription gate).
2. Resolve tier → limit.
3. Read Redis counter.
4. If over, reject with `AI_QUOTA_EXCEEDED` (HTTP 402).
5. If >= 80% (PRO), enqueue soft-warning notification (24h cooldown via existing `NotificationCooldown`).
6. Call provider.
7. On success: `INCR` counter. On failure: no increment.

**Quota reconciliation:** nightly cron compares Redis counter vs `AiGeneration` count per user per month. Drift > 5% fires Sentry warning. Prevents silent Redis corruption.

---

## 9. Rate Limiting `[V1]`

Per-user limits (IP-based limiting is broken in Tunisia due to carrier NAT).

| Endpoint | Per minute | Per hour |
|---|---|---|
| `POST /ai/sessions` | 10 | 60 |
| `POST /ai/analyze` | 10 | 60 |
| `POST /ai/enhance` | 5 | 30 |
| `POST /ai/captions` | 10 | 60 |
| `PATCH /ai/generations/:id/used` | 30 | 200 |

Sliding-window counter in Redis (not fixed-window — avoids the 2× limit at boundary bug).

**429 response:** `{code: "RATE_LIMIT_EXCEEDED", retryAfterMs}`. Header `Retry-After: N`. Flutter reads the value, shows countdown.

Existing global Fastify rate limit (100/min per IP) stays as baseline.

---

## 10. Cost Controls and Circuit Breakers `[V1]`

### Daily cost ceiling

Env var `AI_DAILY_COST_CEILING_USD`. Initial values:
- Phase 0 (internal): $10/day
- Phase 1 (closed beta): $30/day
- Phase 2 (open beta): $100/day
- Phase 3 (GA): $500/day, reviewed weekly

These are **fuse values**, not budgets. Hit means something is wrong (bug, abuse, incident) — not that we're popular. Normal peak spend should be 15-25% of ceiling.

**When ceiling hit:** all AI endpoints return `COST_CEILING_EXCEEDED` (HTTP 503) until midnight reset. PagerDuty/Slack alert fires immediately.

### Per-provider circuit breakers

Pattern per provider endpoint (e.g. `gemini_analyze`, `photoroom_remove_bg`):

**States and transitions:**
- `CLOSED` → `OPEN` on 5 consecutive failures within 60s.
- `OPEN` for 60s.
- `OPEN` → `HALF_OPEN` after cooldown.
- `HALF_OPEN` → `CLOSED` on single success, reset counter.
- `HALF_OPEN` → `OPEN` on single failure, cooldown extended to 120s.
- Three consecutive open/half-open/open cycles → cooldown extended to 300s, PagerDuty alert.

**Counts as failure:** 5xx, timeout (30s hard limit), network error.
**Does not count:** 4xx (our bug), 429 (use backoff), content rejection (user's input).

**State persisted in Redis only.** A server restart loses state; the first few requests either succeed (circuit irrelevant) or re-trigger the failure count in seconds. No Postgres durability needed.

**User-facing:** `AI_TEMPORARILY_UNAVAILABLE` (HTTP 503) with `retryAfterMs`. Flutter shows toast with countdown.

---

## 11. Prompt Versioning `[V1]`

Central registry module `prompts/registry.ts`. Never inline in route handlers.

**Version format:** `{feature}.v{major}.{minor}`
- Minor bump: output shape stable, can A/B test safely.
- Major bump: output shape changes, downstream parser update required.

**A/B routing:** deterministic hash of `userId` → `{versionA, versionB}`. Same user → same version per test. After data collection, winner becomes default.

**Audit:** `AiGeneration.prompt_version` records which version ran. Query: `GROUP BY prompt_version, AVG(was_used::int)` → which prompt sellers actually use.

**Enforcement:** custom ESLint rule disallowing multiline template literals containing prompt-shaped content (`"you are..."`, `"instruct..."`) inside `src/modules/ai/` outside the registry.

---

## 12. Brand Voice Learning `[V1.1]` — Deferred

**Decision: brand voice learning does not ship in v1.**

Reasoning:
1. Cold start problem: first 5 generations have no voice signal, generic captions — the very users we need to impress get generic output.
2. Tunisian-specific language detection (Derja, Tunizi, Arabic-French code-switching) is hard. No off-the-shelf detector handles it well. Building a good one is its own mini-project.
3. Without brand voice, prompts use sensible defaults (balanced AR/FR mix, medium emoji, casual tone) — good enough for v1.
4. Shipping without it lets us validate the core value prop (photo → analysis → enhance → caption) first, then layer voice learning once we have real seller data to build against.

**What v1 does instead:** seller language preference (already in `User.languagePreference`) feeds the prompt. The prompt explicitly references product category and platform. Captions are tonally coherent even without learned voice.

**v1.1 will add:** the full learning loop (last 20 `final_used_text` values → compute language mix, emoji frequency, avg length, tone → feed into future prompts), after we have 4-8 weeks of real data from 100+ sellers.

---

## 13. Content Moderation `[V1]`

Three points.

**1. Pre-call input moderation** — before every provider call:
- Blocklist check (profanity AR/FR/EN, prompt injection patterns) on seller inputs (product name, description, notes).
- Length limits (existing Zod schemas).
- If blocked: `INPUT_REJECTED` returned without spending AI money.

**2. Post-call output moderation** — before returning to Flutter:
- Blocklist check on generated text.
- `ai.moderateText(output)` — separate classification-only LLM call.
- If unsafe: retry once. If still unsafe: return neutral fallback message, log to moderation queue.

**3. Image content moderation** — Photoroom's built-in filter + Cloudinary Content Moderation addon (enabled from Phase 2).

**Blocklist** maintained in repo as a versioned JSON file (`prompts/moderation/blocklist.json`), reviewed quarterly with a native Tunisian Arabic consultant.

**False positive handling:** thumbs-down button in Flutter UI, reports aggregated to weekly review queue.

---

## 14. EU AI Act Article 50 Compliance `[V1]`

Enforced 2 August 2026. Tunisian sellers shipping to EU are in scope.

**What applies:**
- Caption text generation: not a deepfake, not an image. Disclosed in TOS, no pixel-level marking required.
- Image enhancement: covered as "manipulation of image content." Per Dec 2025 draft Code of Practice, "object removal" and background replacement require disclosure.

**Our compliance layer:**

1. **C2PA Content Credentials** embedded in every AI-enhanced image output. Photoroom stamps natively. For outputs that pass through other providers, stamp via `c2pa-node` before returning. Manifest: provider, modelVersion, sessionId, timestamp.
2. **EXIF metadata** — `Software = "{AppName} AI v1.0"`, PNG iTXt `AiGenerated = true`.
3. **Visible badge** — "✨ AI enhanced" shown in-app whenever seller views an AI-touched image.
4. **Share sheet prefix** — "AI-enhanced product photo" prepended to share text (EU guidance: disclosure at first exposure).
5. **Audit trail** — `ai_generations` satisfies the Act's audit requirement.
6. **TOS clause** — seller acknowledges AI use at signup.

No burned-in watermarks (Instagram/TikTok re-encoding destroys them, C2PA + EXIF is the required standard).

---

## 15. Tunisia INPDP `[V1 — ops responsibility]`

Law 2004-63 (in force) + 2025 draft update (GDPR-aligned). All vendors EU-hosted (EU is on Tunisia's adequate-protection list). INPDP prior declaration filed before public launch. DPAs signed per vendor.

**Data whitelist** to AI providers: product name, description, category, price, seller's notes, uploaded photos. **Never:** customer names, phones, order details, payment data. Enforced by a sanitizer layer before every provider call — defense in depth against future code accidentally leaking PII.

---

## 16. Image Lifecycle `[V1]`

Each uploaded image passes through explicit states. Cost containment depends on enforcing this lifecycle.

**States:**

| State | Storage | TTL | Next |
|---|---|---|---|
| `UPLOADED_TEMP` | Cloudinary folder `temp/` | 24h | → `PROCESSED_TEMP` on enhance, else deleted |
| `PROCESSED_TEMP` | Cloudinary folder `processed/` | 24h | → `RETAINED` if seller marks caption as used, else deleted |
| `RETAINED` | Cloudinary folder `permanent/{userId}/` | Indefinite | Deleted only on user account deletion |

**Transitions:**
- Upload → `UPLOADED_TEMP`
- Enhance completes → original stays `UPLOADED_TEMP`, output goes `PROCESSED_TEMP`
- `PATCH /ai/generations/:id/used` → move both from temp folders to `permanent/`, update `status = RETAINED`
- User account deleted → all `permanent/{userId}/` deleted

**Cleanup cron:** every 6 hours. Deletes any Cloudinary asset in `temp/` or `processed/` older than 24h. Logs count of deletions.

**Monitoring:**
- Cloudinary bandwidth alert at 80% of plan.
- Cron failure alert: if cron hasn't run successfully in 12h, PagerDuty/Slack.
- Weekly cost review includes temp-folder asset count (should be <2× daily upload rate).

---

## 17. Observability `[V1]`

**Sentry** — every AI generation as a span. Tags: `provider`, `endpoint`, `status`, `latencyMs`, `sessionId`, `promptVersion`. Errors with full context (photo bytes redacted). Circuit breaker transitions as events. Cost ceiling hits as alerts.

**PostHog** — client-fired behavioral events for funnel analysis:
- `ai_session_started`
- `ai_photo_uploaded`, `ai_quality_gate_passed`, `ai_quality_gate_blocked`
- `ai_analysis_completed` (with verdict tier)
- `ai_enhance_started`, `ai_enhance_completed`, `ai_enhance_accepted`, `ai_enhance_rejected`
- `ai_captions_generated`, `ai_caption_selected`, `ai_caption_copied`, `ai_caption_shared`
- `ai_session_completed`, `ai_session_abandoned`
- `ai_quota_warning_shown`, `ai_quota_exceeded_shown`

Dashboards: time-to-first-caption, session completion rate, quota-exceeded rate by tier, enhance acceptance rate.

**Railway metrics** — built-in CPU/memory/request volume per instance.

**Weekly cost review** — SQL script, runs Monday mornings:
- Total cost by provider last 7 days
- Top 10 users by cost
- Daily cost vs rolling 7-day avg (flag >2× spike)
- Automated Slack post with numbers

**Never logged:** photo bytes, full seller notes (truncate to 50 chars), auth tokens, phone numbers.

---

## 18. Feature Flags `[V1]`

Independent kill switches. Read per-request, no hot-reload (server restart ≈ 10s on Railway).

- `AI_STUDIO_ENABLED` — master. False = `+` button shows "Coming soon."
- `AI_CAPTIONS_ENABLED` — captions step.
- `AI_IMAGE_ENHANCE_ENABLED` — enhance step.
- `AI_ANALYZE_ENABLED` — quality scoring.

**Provider selection:** `AI_PROVIDER_TEXT` (`gemini`|`claude`), `AI_PROVIDER_IMAGE` (`photoroom`), `AI_PROVIDER_SCENE` (`fal_flux_kontext`).

**Rollout control:** `AI_STUDIO_USER_ALLOWLIST` — comma-separated user IDs for early access. Empty = gated by `AI_STUDIO_ENABLED` only.

**Quota/cost tunables:** all numeric. Tuned without code change during beta.

---

## 19. State Machine

The complete flow state model. Referenced by the feature flow doc and the error handling matrix.

**States:**
1. `idle` — AI Studio opened, nothing uploaded.
2. `uploading` — photo(s) being uploaded to Cloudinary (temp folder).
3. `gate_failed` — quality gate blocked photo; coaching UI shown.
4. `analyzing` — Gemini processing image(s).
5. `analysis_shown` — verdict + notes displayed, seller decides.
6. `enhancing` — Photoroom/Fal generating enhanced image.
7. `enhance_review` — before/after shown, seller accepts or rejects.
8. `generating_captions` — Gemini producing captions.
9. `captions_shown` — 5 captions displayed.
10. `done` — seller copied/shared/marked used. Session closed as `COMPLETED`.

**Canonical transitions:**

```
idle
  → uploading
     → gate_failed       (quality gate refuses)       → [back to idle]
     → analyzing         (gate passes)
        → analysis_shown (Gemini returns)
           → [skip]      (seller chooses not to enhance) → generating_captions
           → enhancing   (seller taps Enhance)
              → enhance_review (provider returns)
                 → analysis_shown (seller rejects enhance)
                 → generating_captions (seller accepts)
                    → captions_shown
                       → done (seller copies/shares/marks used)
                       → [abandoned] (seller closes app)
```

**Every state has an error exit.** On any error: store session as `FAILED`, user sees mapped error message, can restart or return to prior state. Detailed mapping in §20.

**Session timeout:** 1 hour of inactivity → mark session `ABANDONED`. The session can be resumed if seller returns within 24h (rehydrates state from `AiSession` row).

---

## 20. Error Handling Matrix `[V1]`

Every failure has a clear user-facing message and clear operational path. No stack traces, no raw 500s.

| Condition | HTTP | Code | French | Arabic/Derja | State transition | Ops action |
|---|---|---|---|---|---|---|
| Auth expired | 401 | UNAUTHORIZED | existing flow | existing flow | — | Normal |
| Account suspended | 402 | SUSPENDED | existing | existing | — | Normal |
| Quota exceeded | 402 | AI_QUOTA_EXCEEDED | "Limite mensuelle atteinte. Mise à niveau pour continuer." | "وصلت للحد الشهري. تحيّن الباقة باش تكمّل." | — → idle | Show upgrade CTA |
| Rate limited | 429 | RATE_LIMIT_EXCEEDED | "Trop rapide. Réessayez dans {X}s." | "برشة بالزربة. عاود بعد {X} ثانية." | current state stays | Disable button, countdown |
| Photo below floor | 422 | PHOTO_QUALITY_TOO_LOW | "Photo trop floue. {reason}" | "التصويرة مش واضحة. {reason}" | uploading → gate_failed | Coaching shown |
| Photoroom rejects photo | 422 | PROVIDER_REJECTED_PHOTO | "Nous ne pouvons traiter cette photo. Essayez-en une autre." | "ما نجّمناش نخدمو على هاذي. جرّب وحدة أخرى." | enhancing → analysis_shown | Log; offer reshoot |
| Input moderation reject | 422 | INPUT_REJECTED | "Vérifiez votre description produit." | "شوف الوصف متاعك." | current state stays | Log to queue |
| Output moderation reject | 500 | OUTPUT_REJECTED | "Nous n'avons pas pu générer une réponse appropriée. Réessayez." | "ما نجّمناش نكتبو شيء مناسب. عاود." | retry once, then idle | Log; auto-retry |
| Provider timeout | 504 | AI_TIMEOUT | "Les outils IA sont lents. Réessayez." | "الـ AI شوي بطيء. عاود." | → prior state | Sentry; count toward circuit |
| Provider 5xx | 503 | AI_UNAVAILABLE | "Outils IA indisponibles. Réessayez dans 1 min." | "الـ AI مش متوفر. عاود بعد دقيقة." | → prior state | Sentry; count toward circuit |
| Provider 4xx (our bug) | 500 | AI_INTERNAL | "Quelque chose a mal tourné. Nous enquêtons." | "صار مشكل. قاعدين نحلّوه." | → idle | **Sentry ALERT, fix fast** |
| Circuit open | 503 | AI_TEMPORARILY_UNAVAILABLE | "Outils IA brièvement indisponibles. Réessayez dans 1 min." | "الـ AI مش متوفر لدقيقة. عاود." | — | Automatic recovery |
| Cost ceiling hit | 503 | COST_CEILING_EXCEEDED | "Service temporairement indisponible. Réessayez demain." | "الخدمة مش متوفرة. عاود غدوة." | — | **Page on-call immediately** |
| Network error (client) | — | NETWORK_ERROR | "Vérifiez votre connexion." | "شوف الإنترنت متاعك." | current state stays | Client retry |
| Session expired | 404 | SESSION_NOT_FOUND | "Session expirée. Recommencez." | "الجلسة انتهات. عاود." | → idle | Normal |

Response body format: `{code, message, retryAfterMs?, metadata?}`. Flutter maps `code` to a typed error class, each class has a defined UI response.

---

## 21. Rollout Decision Framework

Not a timeline. Decision criteria for advancing phases.

### Phase 0 — Internal

Feature flags `true` only for developer accounts (allowlist). Cost ceiling $10/day.

**Advance to Phase 1 when:** full flow works end-to-end for all 3 dev accounts × 10 attempts each. No critical bugs. Latency within P95 targets. Cost per session within model.

### Phase 1 — Closed beta (~10 sellers)

Allowlist of hand-picked beta testers. Cost ceiling $30/day.

**Advance to Phase 2 when:**
- >50% of sessions complete (seller copies or marks caption as used).
- P95 latency within target.
- No P0/P1 bugs in 3 consecutive days.
- Weekly cost < $100 total.

**Halt conditions (regardless of schedule):** crash rate > 2%, P95 latency > 2× target, any data loss, any cost-ceiling hit.

### Phase 2 — Open beta (all TRIAL users)

Cost ceiling $100/day.

**Advance to Phase 3 when:**
- Session completion rate > 60%.
- Caption `wasUsed` rate > 50%.
- No P0 bugs in 7 days.
- Weekly cost trajectory consistent with unit economics (target: AI cost < 2% of revenue at scale).

**Halt conditions:** crash rate > 1%, P95 > 1.5× target, unexpected cost spike > 3× daily avg.

### Phase 3 — GA

Cost ceiling $500/day, reviewed weekly and adjusted.

### Rollback

Any phase: flip `AI_STUDIO_ENABLED=false`, restart. Done in <60s. In-flight generations complete (no mid-request abort). Sessions in non-terminal states are marked `ABANDONED` on next read.

**You (product owner) hold the authority to advance or halt.** Metrics inform, they don't decide.

---


# AI_MODULE_BACKEND.md — Implementation Reference

**Version:** 1.0
**Last Updated:** 2026-04-18
**Scope:** Backend implementation of the AI module as shipped through Steps 1-5.
**Companion docs:**
- `AI_MODULE.md` — design principles (what we intended)
- `AI_CAPTION_IMAGE_FLOW.md` — feature flow spec (what comes next)

This document describes the code that actually exists. If something here contradicts the design doc, this doc wins (reality > plan). Deviations are called out explicitly.

---

## 1. What's Built

| Capability | Status | Smoke coverage |
|------------|--------|----------------|
| Provider abstraction (text/image/scene) | Shipped — mocks + Gemini text | — |
| Session lifecycle CRUD | Shipped | smoke:sessions (6 checks) |
| Per-user monthly quotas | Shipped | smoke:quota (7 checks) |
| Global daily cost ceiling | Shipped | smoke:cost (6 checks) |
| Per-provider circuit breaker | Shipped | smoke:breaker (9 checks) |
| Enforcement middleware | Shipped | smoke:enforcement (7 checks) — TODO(vitest-migration): depends on debug routes; migrate to unit tests before removing them |
| Photo upload + dedup | Shipped | smoke:photos (7 checks) |
| Analyze (real Gemini) | Shipped | smoke:analyze (8 checks) |
| Photo cleanup cron | **Deferred** | — |
| Session expiration cron | **Deferred** | — |
| Per-user daily cost caps | **Deferred** | — |
| Enhance / captions / WhatsApp | **Not started** | — |

Total smoke coverage: 50 checks across 7 suites.

---

## 2. Architecture at a Glance

### Request flow (analyze endpoint)

```
Client
  │
  ▼
Fastify (/api/v1/ai/sessions/:sessionId/analyze)
  │
  ├─► authenticate              (middleware — decodes JWT, sets userId/tier/status)
  ├─► requireActiveSubscription (middleware — blocks SOFT_LOCKED/SUSPENDED)
  ├─► requireQuota('analyze')   (middleware — Redis check, 402 on exhaustion)
  ├─► requireCostCeiling        (middleware — Redis check, 503 on ceiling breach)
  │
  ▼
AnalyzeService.analyze()
  │
  ├─► prisma.aiSession.findUnique + ownership + status check
  ├─► circuitBreaker.check('gemini')       (fail-fast if OPEN, probe if HALF_OPEN)
  │
  ├─► textProvider.generate()              ────► Gemini 2.5 Flash (external)
  │                                              (base64 images, responseSchema, no thinking)
  │
  ├─► circuitBreaker.recordSuccess|Failure
  ├─► analyzeResultSchema.parse()          (Zod validates 9-field response)
  │
  ├─► prisma.$transaction([
  │     aiGeneration.create,
  │     aiSessionPhoto.updateMany (status → ANALYZED, link to generation),
  │     aiSession.update (lastActivityAt, totalCostMillicents++)
  │   ])
  │
  ├─► quotaService.increment(userId, 'analyze')
  └─► costTracker.record(millicents, userId)
  │
  ▼
201 Created + AnalyzeRouteResponse JSON
```

### Enforcement layer composition

```
┌────────────────────────────────────────────────────────────────┐
│                       Fastify instance                         │
├────────────────────────────────────────────────────────────────┤
│  Decorators (set by ai-enforcement plugin):                    │
│    fastify.quotaService      QuotaService                      │
│    fastify.costTracker       CostTracker                       │
│    fastify.circuitBreaker    CircuitBreaker                    │
│    fastify.aiProviders       { text, image, scene } providers  │
└────────────────────────────────────────────────────────────────┘
       │           │           │             │
       ▼           ▼           ▼             ▼
    Redis       Redis       Redis      external APIs
   (quotas)    (costs)    (breaker)    (Gemini, etc)
```

---

## 3. Database Schema

Three AI-specific tables, all added in migration `20260418130000_add_ai_sessions_and_photos`.

### 3.1 `ai_sessions`

Groups related AI calls (upload N photos → analyze → captions) into one ephemeral unit. A session is short-lived (1h idle timeout), one ACTIVE per user at a time.

| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | PK |
| `user_id` | UUID | FK to users, cascades on delete |
| `product_id` | UUID? | FK to products, nullable — user can start session without a product yet |
| `platform` | varchar(20)? | `INSTAGRAM` / `FACEBOOK` / `TIKTOK` / `WHATSAPP`, nullable |
| `status` | varchar(20) | `ACTIVE` / `COMPLETED` / `ABANDONED` / `EXPIRED` — default `ACTIVE` |
| `started_at` | timestamp | default now() |
| `last_activity_at` | timestamp | bumped on any write — basis for idle expiration |
| `completed_at` | timestamp? | set on explicit complete |
| `abandoned_at` | timestamp? | set on explicit abandon |
| `total_cost_millicents` | int | cumulative cost of all generations in this session |
| `client_metadata` | jsonb? | free-form client context (app version, screen, etc) |

Indexes: `(user_id, status)` for "my active sessions", `(status, last_activity_at)` for the future expiration cron.

**Key constraint — not yet enforced at DB level:** max 1 ACTIVE session per user. Enforced in `AiService.createSession` by returning existing session instead of creating a second. If we ever want a DB-level guarantee, add partial unique index `CREATE UNIQUE INDEX ON ai_sessions (user_id) WHERE status = 'ACTIVE'`.

### 3.2 `ai_session_photos`

One row per uploaded photo. Linked to `ai_generations` when the photo gets processed.

| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | PK |
| `session_id` | UUID | FK to ai_sessions, cascades |
| `display_order` | smallint | 1-3, server-assigned |
| `cloudinary_public_id` | text | for later deletion |
| `cloudinary_url` | text | full URL for provider fetches |
| `image_hash` | varchar(64) | SHA-256 hex — basis for session-scoped dedup |
| `width_px` | int? | from Cloudinary response |
| `height_px` | int? | from Cloudinary response |
| `bytes` | int? | original file size |
| `status` | varchar(20) | `UPLOADED` / `ANALYZED` / `ENHANCED` / `DROPPED` — default `UPLOADED` |
| `quality_gate_result` | jsonb? | reserved for client-side gate outcome (Step 6) |
| `analyze_generation_id` | UUID? | FK to ai_generations, set when analyze runs |
| `enhance_generation_id` | UUID? | FK to ai_generations, set when enhance runs |
| `uploaded_at` | timestamp | default now() |

Indexes: `(session_id, display_order)` for fetching in order, `(image_hash)` for dedup lookup.

**API-side quirk:** the schema column is `bytes`, but the service-level API uses `sizeBytes` (clearer name). We convert in `AiPhotoService.formatPhoto` — photo DB value nullable, API value defaults to 0 if null. This is a historical naming mismatch; not worth a migration.

### 3.3 `ai_generations`

One row per AI call (analyze, enhance, caption, etc). Source of truth for costs, latency, prompt versions, and audit.

| Column | Type | Notes |
|--------|------|-------|
| `id` | UUID | PK |
| `type` | varchar(30) | `ANALYZE` / `ENHANCE` / `CAPTION` / `WHATSAPP` / `AD_CREATIVE` |
| `platform` | varchar(20)? | for type=CAPTION/AD_CREATIVE |
| `provider` | varchar(20) | `gemini` / `claude` / `photoroom` / `fal` / `mock` |
| `session_id` | UUID? | FK to ai_sessions (nullable for non-session calls, currently unused) |
| `user_id` | UUID | FK to users, cascades |
| `product_id` | UUID? | FK to products |
| `prompt_version` | varchar(10) | e.g. `v1.0` — bump when prompt template changes |
| `prompt_snapshot` | text | full prompt as sent, with photo IDs as placeholders |
| `raw_response` | text | unparsed provider output |
| `selected_output` | text? | what user picked (for multi-option generations) |
| `final_used_text` | text? | user-edited final version |
| `was_edited` | boolean | defaults false |
| `was_used` | boolean | defaults false |
| `tokens_used` | int? | from provider metadata |
| `cost_millicents` | int | cost in millicents (1 cent = 1000 millicents) |
| `generation_time_ms` | int? | latency from provider metadata |
| `created_at` | timestamp | default now() |

Indexes: `(user_id, created_at DESC)` for user history, `(prompt_version, was_used)` for prompt quality analytics, `(session_id)` for session aggregation.

**Design decision on `prompt_snapshot`:** we store photo IDs as placeholders (`<PHOTO_1_ID=uuid>`) rather than signed URLs. Keeps rows compact and decouples from URL TTL. Trade-off: prompt isn't "re-runnable" without resolving IDs back to URLs. Acceptable for audit/debug purposes.

---

## 4. Module Layout

```
src/
├── config/
│   └── env.ts                        Zod-validated env schema
│
├── lib/
│   ├── cloudinary.ts                 Cloudinary SDK singleton
│   └── jwt.ts                        HS256 sign/verify helpers
│
├── utils/
│   ├── assert-ownership.ts           Throws NotFoundError on user_id mismatch
│   └── errors.ts                     AppError + typed subclasses
│
├── middleware/
│   ├── authenticate.ts               Decodes JWT → request.userId/tier/status
│   ├── require-active-subscription.ts
│   ├── require-quota.ts               (Step 3.4)
│   └── require-cost-ceiling.ts        (Step 3.4)
│
├── plugins/
│   ├── redis.ts                      ioredis singleton
│   ├── rate-limit.ts                 per-IP rate limits
│   └── ai-enforcement.ts             ★ instantiates Quota/Cost/Breaker/Providers,
│                                       decorates fastify instance
│
├── types/
│   └── fastify.d.ts                  module augmentation for decorators
│
└── modules/
    └── ai/
        ├── ai.routes.ts              all routes registered under /api/v1/ai
        ├── ai.schema.ts              session-level Zod schemas
        ├── ai.service.ts             session CRUD
        ├── ai.types.ts               shared TS enums (SubscriptionTier, etc)
        │
        ├── providers/
        │   ├── types.ts              TextProvider/ImageProvider/SceneProvider contracts
        │   ├── factory.ts            reads env → instantiates concrete providers
        │   ├── text/
        │   │   ├── mock.provider.ts
        │   │   └── gemini.provider.ts  (Step 5)
        │   ├── image/
        │   │   └── mock.provider.ts
        │   └── scene/
        │       └── mock.provider.ts
        │
        ├── quota/
        │   └── quota.service.ts      per-user monthly counters in Redis
        │
        ├── cost/
        │   └── cost-tracker.service.ts global daily spend in Redis
        │
        ├── breaker/
        │   └── circuit-breaker.service.ts per-provider failure tracking
        │
        ├── photos/
        │   └── ai-photos.service.ts  upload + dedup + Cloudinary
        │
        └── analyze/
            ├── analyze.schema.ts     Zod + Gemini responseSchema + prompt
            └── analyze.service.ts    orchestrates breaker + Gemini + Prisma
```

### Convention: one folder = one bounded concern

Each subfolder under `modules/ai/` owns one concern. Services don't reach across folders except through well-defined interfaces. This keeps the breaker code, for example, completely ignorant of "what analyze is."

---

## 5. Provider Abstraction Layer

### 5.1 Contract — `src/modules/ai/providers/types.ts`

Three interfaces, each deliberately generic:

**`TextProvider`** — generic text generation, optionally multimodal with images, optionally with JSON schema constraint.
```ts
interface TextProvider {
  generate(req: TextProviderRequest): Promise<TextProviderResponse>
}
```
Knows nothing about "analyze" or "captions." Business logic (what prompt? what schema?) lives in service classes.

**`ImageProvider`** — single-operation processing (background removal, auto-enhance).
```ts
interface ImageProvider {
  process(req: ImageProviderRequest): Promise<ImageProviderResponse>
}
```

**`SceneProvider`** — generates lifestyle backgrounds (for future compositing flow).
```ts
interface SceneProvider {
  generate(req: SceneProviderRequest): Promise<SceneProviderResponse>
}
```

All three return `ProviderMetadata`:
```ts
interface ProviderMetadata {
  providerName: string       // "mock" | "gemini" | "photoroom" | ...
  latencyMs: number
  costMillicents: number
  tokensUsed: number | null
  providerRequestId?: string
}
```

This envelope is what the service layer persists to `ai_generations`.

### 5.2 Hard timeout

Every provider call must complete within `PROVIDER_TIMEOUT_MS = 30_000`. Provider implementations enforce this via `Promise.race`. Enforced at the provider layer because the service layer shouldn't know about HTTP timeouts.

### 5.3 Factory — `src/modules/ai/providers/factory.ts`

Reads three env vars, instantiates three providers:

- `AI_TEXT_PROVIDER`: `mock` | `gemini` | `claude`
- `AI_IMAGE_PROVIDER`: `mock` | `photoroom`
- `AI_SCENE_PROVIDER`: `mock` | `photoroom` | `fal`

Each `case` throws descriptive errors when a provider kind isn't yet implemented, so misconfiguration fails loudly at boot.

Factory called once at startup (from `ai-enforcement` plugin), never during request handling.

### 5.4 `GeminiTextProvider` (Step 5)

Concrete `TextProvider` backed by `@google/genai` SDK.

| Knob | Value | Why |
|------|-------|-----|
| Model | `gemini-2.5-flash` | mid-tier multimodal, fast, cheap |
| `temperature` | 0.3 (default) | low variance for structured output |
| `thinkingConfig.thinkingBudget` | 0 | reasoning adds cost + latency with no benefit for JSON output |
| `responseMimeType` | `application/json` (if schema given) | forces structured output |
| Timeout | 30s hard via Promise.race | |
| Image handling | base64 inline | avoids dependency on URL signing behavior |

Pricing constants (April 2026):
- Input: $0.075 / 1M tokens = 0.0075 millicents per 1K tokens
- Output: $0.30 / 1M tokens = 0.03 millicents per 1K tokens

Metadata computed from `usageMetadata.promptTokenCount` + `candidatesTokenCount`. Cost rounded up via `Math.ceil` so we never under-report spend.

### 5.5 Adding a new provider

Example: adding Claude.

1. Implement `ClaudeTextProvider implements TextProvider` in `providers/text/claude.provider.ts`
2. Add `case 'claude':` to factory's `createTextProvider` switch
3. Add `CLAUDE_API_KEY` to env.ts (already present)
4. Set `AI_TEXT_PROVIDER=claude` in env

Service-layer code doesn't change. That's the point of the abstraction.

---

## 6. Enforcement Layer

Three services, each independently owned. All stateful state lives in Redis — no in-process state.

### 6.1 `QuotaService` — per-user monthly quotas

**Redis key:** `ai:quota:{userId}:{feature}:{yyyymm}`
**TTL:** 40 days (long enough for month rollover + audit window)
**Reset:** calendar-based, 1st of each month at 00:00 Africa/Tunis (UTC+1, no DST)

Tiers hardcoded in `TIER_MONTHLY_QUOTAS`:

| Tier | analyze | enhance | captions |
|------|---------|---------|----------|
| TRIAL | 15 | 10 | 15 |
| FREE | 2 | 0 | 3 |
| PRO | 1000 | 600 | 1000 |

**API:**
- `check(userId, tier, feature)` → `{ allowed, used, limit, remaining, resetAt }`
- `increment(userId, feature)` — call AFTER a successful provider call
- `read(userId, tier, feature)` — alias for check, for read-only endpoints

**Failure policy:** Redis errors fail OPEN (user gets to proceed). UX priority. Logged to console.

**Why hardcoded tiers:** tier changes are pricing changes, which require deploys anyway. DB table for 9 integers is overkill. When/if we add per-user custom quotas, we add an override layer on top.

**Known race condition (accepted):** check-then-increment is not atomic. Two concurrent requests can both pass the "14 of 15 used" check and both succeed. User ends at 16/15. Negligible at current scale. Fix if/when it matters: Lua script for atomic check+increment.

### 6.2 `CostTracker` — global daily cost ceiling

**Redis keys:**
- `ai:cost:daily:{yyyymmdd}` — global counter (millicents)
- `ai:cost:user:{userId}:{yyyymmdd}` — per-user counter (recorded, not enforced)

**TTL:** 3 days.
**Ceiling:** `AI_DAILY_COST_CEILING_USD` env var (default $10), converted to millicents at boot.

**API:**
- `check()` → `{ allowed, spentMillicents, ceilingMillicents, resetAt }`
- `record(costMillicents, userId)` — call AFTER a successful provider call. Zero-cost is no-op.

**Design decision:** ceiling is GLOBAL, not per-tier. PRO users don't get priority over the ceiling. When we have >20 PRO users, revisit. For now, protecting the business > optimizing for paying users.

### 6.3 `CircuitBreaker` — per-provider failure tracker

**Redis keys:**
- `ai:breaker:{provider}:state` → `CLOSED` / `OPEN` / `HALF_OPEN`
- `ai:breaker:{provider}:failures` — rolling window counter
- `ai:breaker:{provider}:open_until` — timestamp (unix ms) when eligible for probe
- `ai:breaker:{provider}:probe_token` — held by the one caller granted the probe slot

**Thresholds:**
- 5 failures within 60 seconds → OPEN
- 60 seconds cooldown → HALF_OPEN eligible
- 1 probe allowed at a time (via Redis `SET NX`)

**State machine:**
```
   ┌─────────┐   5 failures/60s    ┌─────────┐   60s cooldown     ┌──────────────┐
   │ CLOSED  │ ──────────────────► │  OPEN   │ ─────────────────► │  HALF_OPEN   │
   │         │                     │         │                    │  (1 probe)   │
   └─────────┘ ◄────────────────── └─────────┘ ◄───────────────── └──────┬───────┘
                  probe success                   probe fails            │
                                                                         │
                                                     ┌───────────────────┘
                                                     │
                                                     ▼
                                               next request
                                             gets fresh probe
                                             or waits if one active
```

**API:**
- `check(providerName)` → `{ state, openUntil?, canProbe? }`
- `recordSuccess(providerName)` — clear breaker state
- `recordFailure(providerName)` — increment counter, trip if threshold met

**Failure policy:** fails CLOSED on Redis errors — if we can't check the breaker, we proceed. Serving a broken provider is better than blocking everyone on Redis outage.

**Known limitation:** breaker is *global per provider* — one user's bad prompts contributing to breaker failures affects everyone. Mitigated by quota (bad actors hit quota first). Not a per-user abuse detector.

### 6.4 Middleware composition

Order:
```
authenticate                    — JWT decode
  ↓
requireActiveSubscription       — blocks SOFT_LOCKED/SUSPENDED tiers
  ↓
requireQuota('feature')         — Redis quota check
  ↓
requireCostCeiling              — Redis cost check
  ↓
(service handler)
```

**Why this order:**
1. Auth first — can't do anything without a user
2. Subscription next — most user-specific, cheapest to fail
3. Quota before cost — user-specific condition before global condition
4. Cost last — most expensive to recover from (affects everyone globally)

**Why breaker is NOT in middleware:** different endpoints use different providers (analyze → Gemini, enhance → Photoroom). Middleware doesn't know which provider the handler will call. Breaker check belongs inside the service, wrapping the specific provider invocation.

**Response headers set by middleware (even on success):**
```
X-AI-Quota-Feature:     analyze
X-AI-Quota-Limit:       15
X-AI-Quota-Remaining:   12
X-AI-Quota-Reset:       2026-05-01T00:00:00.000Z
X-AI-Cost-Ceiling:      1000000
X-AI-Cost-Spent:        2453
X-AI-Cost-Reset:        2026-04-19T00:00:00.000Z
```

Flutter reads these for the quota UI without needing a separate `/me/quota` endpoint.

---

## 7. Session Lifecycle

States: `ACTIVE` (default on create) → one of `COMPLETED` / `ABANDONED` / `EXPIRED`.

### 7.1 State transitions

| Action | From | To |
|--------|------|------|
| Create session | — | `ACTIVE` |
| User hits "abandon" (PATCH /sessions/:id/abandon) | `ACTIVE` | `ABANDONED` |
| Session idle >1h (future cron) | `ACTIVE` | `EXPIRED` |
| User finalizes flow (not yet implemented) | `ACTIVE` | `COMPLETED` |

**Idempotency rules:**
- `createSession` with an existing ACTIVE session returns the existing one (Q3 decision — max 1 ACTIVE per user)
- `abandonSession` on already-ABANDONED returns the current state, no error
- `abandonSession` on COMPLETED/EXPIRED throws BadRequestError (different semantics)

### 7.2 Idle timeout

`SESSION_IDLE_TIMEOUT_MS = 3_600_000` (1 hour) — defined as exported constant.

`AiService.touchSession(sessionId)` bumps `last_activity_at`. Called by any write operation (photo upload, analyze, future enhance/captions).

**No cron yet.** The cleanup sweep that marks idle sessions `EXPIRED` is deferred. Current state: stale ACTIVE sessions sit forever. Not a bug — just unscheduled cleanup.

### 7.3 Session cost accumulation

Every successful generation bumps `total_cost_millicents` inside the generation's transaction. Lets us show "this session cost you $X" at completion without aggregating `ai_generations` rows.

---

## 8. Photo Upload Flow

Endpoint: `POST /api/v1/ai/sessions/:sessionId/photos`

Not quota-gated (upload is free), not cost-gated (no provider hit).

### 8.1 Validation

- MIME type: `image/jpeg`, `image/png`, `image/webp` (service-level check)
- Size: ≤ 2MB (enforced by `@fastify/multipart` globally + service-level check for defense in depth)
- Not empty

### 8.2 Session validation

- Session exists
- User owns session (`assertOwnership` → throws `NotFoundError` on mismatch, hiding existence)
- Session status is `ACTIVE`

### 8.3 Dedup (session-scoped)

SHA-256 hash computed on the file buffer. If a non-`DROPPED` photo with the same hash already exists in this session, return the existing row with `deduped: true`.

**Scope decision:** per session only. Same photo uploaded to different sessions creates different Cloudinary uploads. Reasoning: sessions are short-lived, cross-session dedup adds complexity and ownership questions.

Response code:
- `201 Created` for new upload
- `200 OK` for dedup hit

### 8.4 Cap

Max 3 photos per session. 4th upload returns `400 BadRequestError`.

### 8.5 Cloudinary

- Folder: `ai-sessions-temp` (separate from `products/` for future cleanup)
- Tag: `ai-session-temp`
- `quality: auto`, `fetch_format: auto`
- No signed URL (default Cloudinary URLs work for provider fetches)

**On upload failure:** single attempt, hard fail → 502 with code `STORAGE_UPLOAD_FAILED`. No retry logic (decision: client handles retry).

### 8.6 Side effects

- `aiSessionPhoto` row created
- `session.last_activity_at` bumped via `aiService.touchSession`

**Not implemented:** Cloudinary TTL cleanup. Photos in `ai-sessions-temp` accumulate until manual cleanup. Deferred to batch step with session expiration cron.

---

## 9. Analyze Flow

Endpoint: `POST /api/v1/ai/sessions/:sessionId/analyze`

Gated by: `requireQuota('analyze')` + `requireCostCeiling`.

### 9.1 Step-by-step

1. Load session + photos (where status = `UPLOADED`), validate ownership + status
2. Reject if zero photos (400)
3. Check circuit breaker
   - `CLOSED` → proceed
   - `HALF_OPEN && canProbe` → proceed as probe
   - else → 503 with code `AI_PROVIDER_UNAVAILABLE`
4. Call `textProvider.generate` with prompt + photo URLs + response schema + temp 0.3
5. On success → `circuitBreaker.recordSuccess`. On error → `recordFailure` + throw 502 `AI_PROVIDER_ERROR`
6. `JSON.parse` + `analyzeResultSchema.parse`. On failure → breaker record failure + 502 `AI_PARSE_ERROR`
7. Prisma transaction:
   - Create `aiGeneration` row (type=ANALYZE, provider, tokens, cost, etc)
   - Update all `UPLOADED` photos in session → set `analyze_generation_id`, status `ANALYZED`
   - Update session's `last_activity_at` + `total_cost_millicents += cost`
8. Post-success accounting (Promise.all):
   - `quotaService.increment`
   - `costTracker.record`
9. Return `AnalyzeRouteResponse` (201)

### 9.2 The 9-field schema

Fields deliberately curated to avoid hallucination:

| Field | Type | Reason |
|-------|------|--------|
| `title_suggestion` | string | visually determinable |
| `category` | enum | closed enum from visible properties |
| `primary_color` | string | visually determinable |
| `secondary_colors` | string[] (0-5) | visually determinable |
| `materials` | string[] (0-8) | visually determinable |
| `style_tags` | string[] (0-10) | visually determinable; **empty array allowed** |
| `target_audience` | enum (women/men/unisex/kids/unknown) | closed enum with escape hatch |
| `occasion_tags` | string[] (0-6) | visually inferable; **empty array allowed** |
| `confidence` | enum (high/medium/low) | Gemini self-rates |

**Deliberately excluded:**
- `condition` (new/used) — can't be determined from photo
- `size_estimate` — needs reference object
- `price_range` — needs Tunisia market knowledge Gemini doesn't have
- Multiple languages — caption step handles localization

**Empty-array tolerance:** the prompt instructs Gemini to prefer conservative outputs. For blurry / unclear photos, Gemini correctly returns empty `style_tags` and `occasion_tags`. The Zod schema allows this. Treat `confidence: low` + empty arrays as a signal to the UI ("we couldn't tell much — want to retake?").

### 9.3 Prompt

Stored in `analyze.schema.ts` as `ANALYZE_PROMPT` with version constant `ANALYZE_PROMPT_VERSION = 'v1.0'`. Bump version when prompt template changes — enables later analytics on "which prompt version has higher was_used rate."

Stored to `ai_generations.prompt_snapshot` with photo IDs as placeholders (not signed URLs).

### 9.4 Cost model

Per analyze call at current pricing:
- Prompt: ~500 tokens
- 3 images at ~258 tokens each = ~774 tokens
- Output JSON: ~300 tokens
- Total input: ~1,274 tokens, output: ~300 tokens
- Cost: `⌈1,274 × 0.0075 + 300 × 0.03⌉ / 1000 = 19 + 9 = ~28 millicents` (≈ $0.0003)

Real measured on smoke test: 455 tokens, 1 millicent (Gemini includes images in token count differently than the rough math above). Well under budget.

---

## 10. API Surface

All routes under `/api/v1/ai`. All routes require authentication.

| Method | Path | Auth | Body/Params | Response | Purpose |
|--------|------|------|-------------|----------|---------|
| GET | `/ping` | user | — | 200 health | module health check (DB + Redis) |
| POST | `/sessions` | user | `{productId?, platform?, clientMetadata?}` | 200 session | create or return existing ACTIVE session |
| GET | `/sessions` | user | — | 200 session[] | list user's ACTIVE sessions |
| GET | `/sessions/:id` | user | — | 200 session | get one session (ownership-checked) |
| PATCH | `/sessions/:id/abandon` | user | — | 200 session | mark ABANDONED |
| POST | `/sessions/:sessionId/photos` | user | multipart file | 201/200 photo | upload photo (201 new, 200 deduped) |
| POST | `/sessions/:sessionId/analyze` | user | — | 201 analysis | Gemini analyze (quota/cost gated) |

**Test endpoints (to be removed in Step 5.x):**
- `POST /_test-enforcement/analyze` | `/enhance` | `/captions` — mirror real endpoints' middleware stack for regression testing

---

## 11. Error Response Shape

All errors conform to:
```json
{
  "statusCode": 402,
  "code": "QUOTA_EXCEEDED",
  "error": "Payment Required",
  "message": "Monthly quota exceeded for analyze (15/month). Upgrade or wait until 2026-05-01T00:00:00.000Z."
}
```

Error codes used by the AI module:
- `QUOTA_EXCEEDED` (402)
- `COST_CEILING_EXCEEDED` (503)
- `AI_PROVIDER_UNAVAILABLE` (503) — breaker OPEN
- `AI_PROVIDER_ERROR` (502) — provider threw
- `AI_PARSE_ERROR` (502) — provider returned malformed response
- `STORAGE_UPLOAD_FAILED` (502) — Cloudinary upload failed
- `NO_FILE` (400) — multipart without file field

Standard error codes from elsewhere:
- `NotFoundError` (404) — used by `assertOwnership` to hide existence
- `BadRequestError` (400) — invalid input / state
- `UnauthorizedError` (401) — missing/invalid JWT
- `ForbiddenError` (403) — (not used in AI module — ownership uses 404 instead)

---

## 12. Configuration

### 12.1 Env vars owned by the AI module

| Var | Default | Purpose |
|-----|---------|---------|
| `AI_TEXT_PROVIDER` | `mock` | `mock` / `gemini` / `claude` |
| `AI_IMAGE_PROVIDER` | `mock` | `mock` / `photoroom` |
| `AI_SCENE_PROVIDER` | `mock` | `mock` / `photoroom` / `fal` |
| `GEMINI_API_KEY` | — | required if `AI_TEXT_PROVIDER=gemini` |
| `CLAUDE_API_KEY` | — | required if `AI_TEXT_PROVIDER=claude` (not yet impl'd) |
| `PHOTOROOM_API_KEY` | — | required if image or scene = photoroom |
| `FAL_API_KEY` | — | required if scene = fal |
| `AI_DAILY_COST_CEILING_USD` | `10` | global cost ceiling (positive float) |

### 12.2 Env vars shared with other modules

- `DATABASE_URL` — Postgres + PgBouncer
- `REDIS_URL` — Upstash / local Redis
- `JWT_SECRET` — min 32 chars
- `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET`

**Validation:** all env vars validated at startup via `env.ts` (Zod). Boot fails loudly on missing/malformed. Do NOT import raw `process.env.X` — always go through the validated `env` module.

### 12.3 `.env` quoting caveat

Shell scripts doing `grep | cut` on `.env` don't strip quotes. `dotenv` does. If you're debugging Gemini with curl via `.env`, be aware:
```
GEMINI_API_KEY="AIza..."   # dotenv strips quotes; shell doesn't
```
Either write unquoted, or `tr -d '"'` in the shell command.

---

## 13. Smoke Tests

All under `scripts/`. Run via `npm run smoke:{name}`. Each loads `dotenv/config` as its first import.

| Script | Checks | Real network | What it proves |
|--------|--------|--------------|----------------|
| `smoke-ai-quota.ts` | 7 | Redis | QuotaService key patterns, TTLs, tier limits, feature isolation, reset math |
| `smoke-ai-cost.ts` | 6 | Redis | CostTracker ceiling + accumulator, TTLs, zero-cost no-op |
| `smoke-ai-breaker.ts` | 9 | Redis | Full state machine incl. HALF_OPEN probe contention |
| `smoke-ai-sessions.ts` | 6 | Postgres | CRUD + ownership + idempotency + state transitions |
| `smoke-ai-enforcement.ts` | 7 | Postgres + Redis | Middleware chain via `app.inject` — 200/402/503/401 paths. **TODO(vitest-migration):** depends on `/_test-enforcement/*` debug routes. Migrate invariants to hermetic unit tests before those routes are removed. |
| `smoke-ai-photos.ts` | 7 | Postgres + Redis + Cloudinary | Upload + dedup + cap + ownership + MIME rejection |
| `smoke-ai-analyze.ts` | 8 | Postgres + Redis + Cloudinary + **Gemini** | Real Gemini call end-to-end (~$0.0002/run) |

### 13.1 Running all 7

```bash
npm run smoke:quota
npm run smoke:cost
npm run smoke:breaker
npm run smoke:sessions
npm run smoke:enforcement
npm run smoke:photos
npm run smoke:analyze
```

Expected: 50 checks across 7 suites, all green.

### 13.2 Smoke test conventions

- Hermetic: each test creates its own user and cleans up in `finally`
- Direct DB + JWT: bypass HTTP auth to avoid rate limits (3/hour per IP)
- Use `app.inject` for in-process HTTP (no network, no port binding)
- `assert(cond, msg)` — exits 1 on first failure

---

## 14. Debugging Playbook

### 14.1 `smoke:analyze` returns 502 AI_PARSE_ERROR

Means Gemini returned something Zod couldn't validate. Temporary debug:
```ts
// in analyze.service.ts around the parse catch
console.error('raw response:', providerResponse.text.slice(0, 500))
```
Common causes:
- Markdown code fence wrapping (`\`\`\`json ... \`\`\``) — shouldn't happen with structured output, but possible
- Empty arrays where Zod requires `.min(1)` — already fixed in Step 5 for `style_tags` / `occasion_tags`
- Enum value Gemini invented — tighten prompt or broaden Zod

### 14.2 Requests hanging or taking forever

Likely a provider timeout. Check:
```bash
# Is the breaker open?
redis-cli GET 'ai:breaker:gemini:state'
# Reset if stuck:
redis-cli KEYS 'ai:breaker:gemini:*' | xargs redis-cli DEL
```

### 14.3 Quota feels wrong

Keys are per-user per-month. Verify:
```bash
redis-cli KEYS 'ai:quota:<userId>:*'
redis-cli GET 'ai:quota:<userId>:analyze:202604'
```

### 14.4 Cost ceiling tripped but shouldn't have

```bash
redis-cli GET "ai:cost:daily:$(date +%Y%m%d)"
# Reset:
redis-cli DEL "ai:cost:daily:$(date +%Y%m%d)"
```

### 14.5 Provider init error at boot

Message: `AI_TEXT_PROVIDER=gemini but GEMINI_API_KEY is not set`. Check `.env` isn't missing the key (after quote-stripping surprise).

### 14.6 `request.file is not a function`

`@fastify/multipart` version mismatch, or the multipart plugin loaded after routes. Check `app.ts` registration order — multipart must be registered before route plugins.

---

## 15. Operational Notes

### 15.1 Costs — current and projected

Per analyze call: ~1 millicent (measured). Per 1000 analyze calls: ~10 cents.

Current ceiling (`$10/day`) supports ~100,000 analyze calls per day. Well above current volume. Revisit when usage grows.

**Gemini pricing volatility:** Google updates prices roughly every 6 months. Check `gemini.provider.ts` constants against current pricing page quarterly.

### 15.2 Latency

- Analyze end-to-end: 2-4s (measured ~2s on smoke with 1 photo, ~2.3s with the debug run)
- Photo upload: 500ms-2s depending on Cloudinary + image size
- Session CRUD: <50ms

### 15.3 Rate limits

- `@fastify/multipart`: 1 file per request, 2MB max
- Per-IP rate limit plugin: active on auth routes (3/hour for register)
- Gemini free tier: 15 RPM / 1M TPM / 1500 RPD (check current Google limits)

### 15.4 Secrets

All secrets in `.env`, never committed. `.gitignore` entry `.env` is verified at `.gitignore:11`. Rotate Gemini key via https://aistudio.google.com/apikey. After rotation, update `.env` and restart the server.

---

## 16. Known Limitations & Deferred Work

| Item | Impact | Planned step |
|------|--------|--------------|
| No Cloudinary TTL cleanup cron | Temp photos accumulate (low cost but unbounded) | Post-Step 7 batch |
| No session expiration cron | Idle ACTIVE sessions stay forever | Post-Step 7 batch |
| No per-user daily cost cap | Single bad actor can burn global ceiling | When PRO users >20 |
| Breaker is global per provider | One user's failures affect all | Acceptable; fix if it hits us |
| Test-only endpoints still live | `_test-enforcement/*` still in routes | Remove in Step 5.x |
| Prompt-schema race | Concurrent requests can both pass quota check | Fix with Lua script if it hits us |
| No retry on Cloudinary transient errors | User sees 502 on blips | Add backoff retry if support tickets emerge |
| Structured output hardcoded to Gemini format | Provider switch requires schema translation | Provider-specific schema builders when Claude lands |

---

## 17. Extending the Module

### 17.1 Adding a new AI feature (e.g., enhance)

1. **Define the schema** in `src/modules/ai/{feature}/` — Zod schemas for input/output, prompt template, response schema for provider
2. **Add feature to QuotaService** — update `TIER_MONTHLY_QUOTAS` with new key, update `QuotaFeature` type
3. **Create service** — pattern: inject prisma, provider(s), breaker, quota, cost tracker. Orchestrate: breaker check → provider → parse → Prisma transaction → increment/record
4. **Add route** — `POST /api/v1/ai/{feature}/...` with middleware `[requireQuota('feature'), requireCostCeiling]`
5. **Write smoke test** — hermetic user, real provider, exit 1 on any failure
6. **Add npm script** — `"smoke:{feature}": "tsx scripts/smoke-ai-{feature}.ts"`

### 17.2 Adding a new provider

Already documented in §5.5.

### 17.3 Increasing quota limits

Edit `TIER_MONTHLY_QUOTAS` in `quota.service.ts`. Deploy. Changes apply immediately (Redis keys are already scoped by month).

---

## 18. File Checklist

Files that constitute the "AI backend" as of Step 5:

```
src/config/env.ts                                      (edited)
src/lib/cloudinary.ts                                  (pre-existing)
src/lib/jwt.ts                                         (pre-existing)
src/middleware/require-quota.ts                        (Step 3.4)
src/middleware/require-cost-ceiling.ts                 (Step 3.4)
src/plugins/ai-enforcement.ts                          (Step 3.4, extended Step 5)
src/types/fastify.d.ts                                 (edited)
src/modules/ai/ai.routes.ts                            (grows each step)
src/modules/ai/ai.schema.ts                            (Step 2)
src/modules/ai/ai.service.ts                           (Step 2)
src/modules/ai/ai.types.ts                             (Step 1.2)
src/modules/ai/providers/types.ts                      (Step 1.3)
src/modules/ai/providers/factory.ts                    (Step 1.3, extended Step 5)
src/modules/ai/providers/text/mock.provider.ts         (Step 1.3)
src/modules/ai/providers/text/gemini.provider.ts       (Step 5)
src/modules/ai/providers/image/mock.provider.ts        (Step 1.3)
src/modules/ai/providers/scene/mock.provider.ts        (Step 1.3)
src/modules/ai/quota/quota.service.ts                  (Step 3.1)
src/modules/ai/cost/cost-tracker.service.ts            (Step 3.2)
src/modules/ai/breaker/circuit-breaker.service.ts      (Step 3.3)
src/modules/ai/photos/ai-photos.service.ts             (Step 4)
src/modules/ai/analyze/analyze.schema.ts               (Step 5)
src/modules/ai/analyze/analyze.service.ts              (Step 5)
prisma/migrations/20260418130000_add_ai_sessions_and_photos/migration.sql
scripts/smoke-ai-quota.ts
scripts/smoke-ai-cost.ts
scripts/smoke-ai-breaker.ts
scripts/smoke-ai-sessions.ts
scripts/smoke-ai-enforcement.ts
scripts/smoke-ai-photos.ts
scripts/smoke-ai-analyze.ts
```

---

**End of document.** Update this file when architecture decisions change or new AI features ship.

**End of AI_MODULE.md**
