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

**Session timeout:** 30 minutes of inactivity → mark session `ABANDONED`. The session can be resumed if seller returns within 24h (rehydrates state from `AiSession` row).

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

**End of AI_MODULE.md**
