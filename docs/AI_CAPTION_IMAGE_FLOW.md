# AI_CAPTION_IMAGE_FLOW.md — Feature Architecture

**Version:** 1.0 (design)
**Last Updated:** 2026-04-18
**Depends on:** AI_MODULE.md v2 (foundation primitives)
**Scope:** The v1 AI Studio flow — upload → quality gate → analyze → enhance → caption → done
**Priority:** UX > Performance > Quality > Security

---

## 1. What This Feature Is

One coherent user journey that turns a seller's product photo into a social-media-ready post.

**Inputs:** 1-3 photos + link to an existing product.

**Outputs:**
- Per-photo quality verdict (3 tiers) with notes in French/Arabic.
- Optional enhanced versions (background cleaned/replaced, color corrected, platform-cropped).
- 5 caption variations matching the seller's platform (Instagram / Facebook / TikTok).
- A clean share path to Instagram/Facebook/TikTok with correct aspect ratios.

**Explicit non-promises:**
- We do not "make any photo perfect."
- We do not generate fake product imagery.
- We do not suggest posting times (v1.5).
- We do not auto-post to social platforms — seller copies or uses share sheet.

---

## 2. User Flow — High Level

```
Seller taps the center "+" button in bottom nav
  → AI Studio home screen
  → Tap "New Post"
     → Pick a product (required — from product list)
     → Pick a platform (Instagram / Facebook / TikTok)
     → Upload 1-3 photos
        → Client quality gate runs immediately per photo
        → If any photo fails gate → coaching screen → reshoot or drop photo
        → If all pass → server analysis
     → View per-photo verdict with notes
     → For each photo: choose Enhance or Keep original
        → Enhance: show before/after, accept or reject
     → Generate captions (5 variations)
     → Pick favorite caption, optionally edit
     → Copy caption + download images, or use share sheet
  → Session complete
```

Total target time: **under 90 seconds** for a seller who knows the product and uploads good photos. Under 3 minutes if enhancement is used.

---

## 3. State Machine (Detailed)

Extends the state model in AI_MODULE.md §19. All states are persisted in `AiSession.status` (aggregate) with per-photo granularity in `AiGeneration` rows.

### State table

| State | What's happening | User sees | Exit events |
|---|---|---|---|
| `idle` | Studio open, no work started | "New Post" button | Tap New Post → `product_picking` |
| `product_picking` | Choosing which product this post is for | Product grid, search | Product selected → `platform_picking` |
| `platform_picking` | Choosing platform | 3 platform tiles | Platform selected → `uploading` |
| `uploading` | Photo(s) being picked + uploaded | Progress indicator per photo | All uploaded → `gate_checking`; any error → `upload_error` |
| `gate_checking` | Client-side quality gate running | Quick spinner (100-500ms) | All pass → `analyzing`; any fail → `gate_failed` |
| `gate_failed` | One or more photos below floor | Coaching screen per failed photo | Reshoot → replace photo, back to `uploading`; Drop → remove from set; Cancel → `idle` |
| `analyzing` | Server analyzing photos | Loading + encouraging copy | Success → `analysis_shown`; failure → error state with retry |
| `analysis_shown` | Verdict + notes displayed | Per-photo cards with tier badge and notes | Tap Enhance → `enhancing`; Tap Skip → `generating_captions` |
| `enhancing` | Photoroom + Fal processing | Loading with "Enhancing your photo" copy | Success → `enhance_review`; failure → back to `analysis_shown` with error |
| `enhance_review` | Before/after displayed | Slider comparison or toggle | Accept → photo replaced in set, `analysis_shown` (next photo or continue); Reject → original kept, `analysis_shown` |
| `generating_captions` | Gemini generating captions | Loading with "Writing your captions" | Success → `captions_shown`; failure → error with retry |
| `captions_shown` | 5 captions displayed | Caption cards with Copy/Edit/Use buttons | User picks one → `caption_finalized` |
| `caption_finalized` | Caption copied, shared, or marked used | Success screen with download/share buttons | Done → `done`; Generate more → back to `captions_shown` |
| `done` | Session complete | Summary: what you did + CTA to post | Return to `idle` after 5s or on tap |

### Persistence model

`AiSession` row updated on every state transition with `updatedAt` timestamp. Aggregate `status` field stores one of: `IN_PROGRESS`, `COMPLETED`, `ABANDONED`, `FAILED`.

Fine-grained state lives in Flutter (transient, in-memory). Server sees session-level status only.

### Session resumption

If a seller closes the app mid-flow and reopens within **24 hours**:
- `AiSession` is in `IN_PROGRESS`, Flutter detects on AI Studio open.
- Resume screen: "You were working on {product}. Continue or start fresh?"
- Continue: rehydrate last known state from `AiGeneration` rows (what photos were uploaded, what was analyzed, what was enhanced).
- Start fresh: mark old session `ABANDONED`, start new.

After 24h of inactivity: old session auto-marked `ABANDONED` by cleanup cron (same one that deletes temp images).

### Abandonment

Any of: session idle >30 minutes, app force-quit during AI call, user explicitly cancels. On next reconciliation:
- `AiSession.status = ABANDONED`
- Associated `UPLOADED_TEMP` and `PROCESSED_TEMP` images deleted on 24h cleanup.
- `RETAINED` images (those seller actually used) preserved.

---

## 4. Quality Gate (Client-Side)

Runs on-device, instant (target <500ms per photo on mid-range Android).

### What it checks

Per the reshoot floor from research:

| Check | Method | Threshold | Failure reason (FR/AR shown to user) |
|---|---|---|---|
| Blur | Laplacian variance (OpenCV) | <100 on 512px resize | "Photo floue — essuyez votre objectif" / "التصويرة مش واضحة — نظّف العدسة" |
| Exposure | Histogram percentiles | <5% or >95% clipping | "Trop sombre" / "Trop clair" — "ضاوية برشة" / "مظلمة" |
| Product ratio | Saliency detection (MediaPipe) | Product < 20% of frame | "Produit trop petit — rapprochez-vous" / "المنتج صغير — قرّب الكاميرا" |
| Resolution | Pixel count | <800px on long edge | "Photo trop petite" / "التصويرة صغيرة" |
| Orientation crop | Saliency bbox touches edge | Product partially cut | "Produit coupé — cadrez-le complètement" / "المنتج مقصوص — ركّب الصورة كاملة" |

**Lens smudge detection (iOS 26+ only):** Apple Vision `DetectLensSmudgeRequest`. Coaching: "Nettoyez votre objectif" / "نظّف العدسة". Skipped on older iOS and Android (no equivalent).

### Implementation

- iOS: Apple Vision framework + CoreImage for histograms.
- Android: MediaPipe Selfie Segmenter + OpenCV via `opencv_dart` package.
- Dart layer: abstracted as `QualityGate` service with platform-specific implementations.

### What happens on fail

Per-photo coaching screen:
```
[Photo thumbnail with red overlay]
[Icon showing specific issue]
{Localized reason}
[Retake] [Drop this photo]
```

Never show more than one failure reason per photo. If multiple checks fail, show the highest-priority one (blur > exposure > ratio > resolution > crop).

### Bypass rules

None. Quality gate cannot be bypassed from the client.

**Reasoning:** if we add a "proceed anyway" button, every seller clicks it, we spend inference money on un-salvageable photos, outputs look weird, trust erodes. Hard gate is the correct UX even if it feels restrictive in week 1.

Exception: **two failed checks can be overridden by the user if the reasons are "soft" (ratio < 20%, resolution 600-800px).** Hard checks (blur, exposure clipping, orientation crop) are never overridable. This is a v1.1 refinement — v1 ships with hard gate only.

### Never trust the client alone

Server re-runs resolution and basic sanity checks before calling Gemini. If client says "gate passed" but server sees a 300px-wide image, we reject server-side too. Defense in depth against a tampered client.

---

## 5. Server-Side Analysis

### Endpoint

`POST /api/v1/ai/analyze`

### Request

```
{
  sessionId: UUID,
  productId: UUID,
  platform: "INSTAGRAM" | "FACEBOOK" | "TIKTOK",
  photos: [
    {
      cloudinaryPublicId: string,
      contentHash: string (SHA-256 of original bytes)
    }
  ]
}
```

Max `photos.length` is 3 (enforced in Zod schema). Cost considerations aside, a carousel post of 1-3 photos covers 90%+ of real-world use.

### Processing

1. Validate session belongs to authenticated user.
2. Validate product exists and belongs to user (existing `assertOwnership`).
3. For each photo:
   - Check Redis `ai:hash:{userId}:{sha256}` cache. If hit, reuse analysis. Saves cost + latency.
   - Else call `ai.analyzeImage({cloudinaryUrl, productContext, language})`.
4. Wait for all photos (Promise.all with 30s timeout).
5. Write one `AiGeneration` row per photo (type=`ANALYSIS`), all with same `sessionId`.
6. Cache results to Redis with 24h TTL.
7. Return aggregated response.

### Response

```
{
  sessionId: UUID,
  photos: [
    {
      cloudinaryPublicId: string,
      verdict: "NEEDS_WORK" | "GOOD" | "GREAT",
      headline: string (localized, short — e.g. "Trop sombre, fond distrayant"),
      notes: [
        { category: "LIGHTING" | "BACKGROUND" | "COMPOSITION" | "SHARPNESS", message: string }
      ],
      suggestions: [
        { type: "ENHANCE_BG" | "ENHANCE_LIGHT" | "CROP" | "RESHOOT", reason: string }
      ],
      enhanceEligible: boolean
    }
  ]
}
```

### Prompt strategy

Prompt version `analyze.v1.0` registered in `prompts/registry.ts`. Structured JSON output (Gemini native JSON mode). Language = seller's `User.languagePreference`.

Product context fed to prompt: `{name, category, description, baseSellPrice}`. Never pass customer data, order data, or anything else.

Prompt also enforces:
- Output in seller's language.
- Notes are actionable (say what to fix, not what's wrong abstractly).
- `verdict` uses one of three exact strings, no freeform.
- Max 3 notes per photo, each under 100 chars.

### Performance

Target: P95 <5s for 3 photos. Gemini 2.5 Flash vision latency is ~1-2s per image; we run 3 in parallel, wait for slowest.

### Cost

~$0.002 × 3 = $0.006 per analyze call on average. Cached if content hash repeats.

---

## 6. Image Enhancement

### Endpoint

`POST /api/v1/ai/enhance`

### Request

```
{
  sessionId: UUID,
  cloudinaryPublicId: string,
  platform: "INSTAGRAM" | "FACEBOOK" | "TIKTOK",
  operations: ["REMOVE_BG", "RELIGHT", "SMART_CROP"]
}
```

**Note on operations:** v1 only offers "Auto Enhance" as a single button to the seller. The button sends `operations: ["REMOVE_BG", "RELIGHT", "SMART_CROP"]` — all three, orchestrated server-side. Granular per-operation UI is v1.1.

### Processing pipeline

Order matters. Each step returns the output URL which feeds the next.

1. **Fetch original** from Cloudinary (already uploaded).
2. **Cutout (Photoroom):** segment product, return alpha-masked product PNG.
3. **Scene generation (Fal.ai FLUX.1 Kontext Pro):** generate a clean, product-appropriate background matching the platform aspect ratio. Prompt includes product category for context-appropriate scenes ("clean studio backdrop for fashion product" vs "wooden surface for food product").
4. **Composite:** place the original product cutout on top of the generated scene. Shadow harmonization via Photoroom's composite API (or Cloudinary overlay if Photoroom unavailable).
5. **Color/light correction (on composite, parametric):** Cloudinary `e_auto_brightness,e_auto_color,e_auto_contrast`. Deterministic, product color preserved by construction.
6. **Smart crop:** Cloudinary `g_auto,c_fill` with platform-specific dimensions (IG 1:1 or 4:5, FB 1.91:1, TikTok 9:16).
7. **C2PA stamp** (see AI_MODULE.md §14): embed Content Credentials on the final output.
8. **Upload to Cloudinary** `processed/` folder.
9. **Write `AiGeneration` row** (type=`ENHANCE`) linked to session.

### Response

```
{
  sessionId: UUID,
  generationId: UUID,
  originalPublicId: string,
  enhancedPublicId: string,
  enhancedUrl: string (signed Cloudinary URL),
  platform: string,
  operationsApplied: ["REMOVE_BG", "RELIGHT", "SMART_CROP"],
  latencyMs: number
}
```

### What the seller sees

1. Tap "Enhance" on a photo.
2. Loading screen: progress bar + rotating status text ("Removing background… Adjusting lighting… Cropping for Instagram…").
3. Before/after comparison: slider or tap-to-toggle.
4. Two buttons: "Use enhanced" / "Keep original".

### Constraints

- Max 3 enhance operations per session (matches max photo count).
- If Photoroom rejects the photo (its internal content filter), return `PROVIDER_REJECTED_PHOTO` error, seller sees "We can't enhance this photo — try another." Falls back to original photo.
- If Fal.ai scene generation fails, we skip step 3 and return the cutout on a neutral white background via Cloudinary. Still better than no enhancement. Log as degraded-mode.

### Performance

Target: P95 <15s per photo. Breakdown: cutout 2-3s + scene gen 5-8s + composite 1-2s + crop + upload 1-2s. Sequential because each depends on prior output.

**Why not parallelize:** the composite step depends on both the cutout and the scene. Cropping depends on the composite. Linear dependency, no gains from parallelizing.

### Cost

$0.02 (Photoroom cutout) + $0.04 (Fal FLUX) + $0.02 (Photoroom composite) + Cloudinary transformations (~free at our tier) ≈ $0.08 per enhance.

---

## 7. Caption Generation

### Endpoint

`POST /api/v1/ai/captions`

### Request

```
{
  sessionId: UUID,
  productId: UUID,
  platform: "INSTAGRAM" | "FACEBOOK" | "TIKTOK",
  sellerNotes: string (optional, max 500 chars),
  imagePublicIds: [string]
}
```

### Processing

1. Validate session + ownership (existing patterns).
2. Fetch product context from DB.
3. Seller language preference from `User`.
4. Brand voice profile = **default defaults in v1** (balanced AR/FR, medium emoji, casual tone). Brand voice learning deferred per AI_MODULE.md §12.
5. Call `ai.generateCaptions({product, platform, sellerNotes, language, brandVoice, imageUrls})`.
6. Gemini returns 5 variations in different styles (casual, professional, urgent/FOMO, educational, story-based).
7. Run output moderation (see AI_MODULE.md §13). If unsafe, retry once; if still unsafe, return subset or error.
8. Write `AiGeneration` row (type=`CAPTION`).
9. Return.

### Response

```
{
  sessionId: UUID,
  generationId: UUID,
  captions: [
    {
      style: "CASUAL" | "PROFESSIONAL" | "URGENT" | "EDUCATIONAL" | "STORY",
      text: string,
      hashtags: [string],
      language: "ar" | "fr" | "ar_fr",
      charCount: number
    }
  ]
}
```

### Prompt strategy

Prompt version `caption.v1.0` in registry. Uses Gemini JSON mode for strict output shape. Critical instructions:
- Each style must be distinctly different, not paraphrases.
- Use natural Tunisian Derja, not formal Modern Standard Arabic.
- Mix Arabic/French authentically — code-switching is the norm for this audience.
- Include 3-5 relevant hashtags per caption.
- Platform-aware: Instagram gets more hashtags + emojis; Facebook gets longer prose; TikTok gets short punchy copy.
- Never mention the app itself, never mention price unless seller says so in notes.
- Never generate anything that could be read as a medical/health claim.

Vision context: we pass `imageUrls` to Gemini so captions can reference what's actually shown ("la robe bleue fluide" vs generic "la robe"). This is a vision+text generation, not text-only.

### Performance

Target P95 <5s. Gemini 2.5 Flash with 3 images + prompt ≈ 2-4s typical.

### Cost

~$0.003 per caption generation call.

---

## 8. Mark-As-Used Feedback Loop

### Endpoint

`PATCH /api/v1/ai/generations/:id/used`

### Request

```
{
  wasUsed: true,
  finalUsedText: string (after seller edits),
  shareDestination: "COPY" | "INSTAGRAM" | "FACEBOOK" | "TIKTOK" | "OTHER"
}
```

### Processing

1. Validate ownership.
2. Update `AiGeneration` row: `wasUsed=true`, `finalUsedText=...`, `wasEdited = (finalUsedText !== selectedOutput)`.
3. If all session generations are in terminal state, mark `AiSession.status=COMPLETED`.
4. Move any linked `PROCESSED_TEMP` Cloudinary images to `permanent/{userId}/`.
5. Fire PostHog event `ai_caption_selected` with metadata.
6. **v1.1 only:** enqueue `recomputeBrandVoice(userId)` background job. v1 skips this step.

### Response

```
{ status: "recorded" }
```

### Why this matters

Without this endpoint being called reliably, we have no way to measure:
- Which prompt version produces captions sellers actually use.
- Which caption styles perform best.
- What the seller's real voice looks like (for v1.1 learning).

Flutter must fire this on: copy-to-clipboard tap, share-sheet completion, and explicit "Use this" tap. Failing to fire it = metrics blind spot.

---

## 9. Session Endpoints

### `POST /api/v1/ai/sessions`

Create a new session.

**Request:**
```
{
  featureType: "CAPTION_IMAGE_FLOW",
  productId: UUID
}
```

**Response:**
```
{ sessionId: UUID, createdAt: timestamp }
```

Checks: tier gating, subscription gate, rate limit. Inserts `AiSession` row with status `IN_PROGRESS`.

### `GET /api/v1/ai/sessions/:id`

Read session state for resumption.

**Response:**
```
{
  sessionId: UUID,
  status: "IN_PROGRESS" | "COMPLETED" | "ABANDONED" | "FAILED",
  product: {...},
  generations: [
    { id, type, status, ... }
  ],
  createdAt: timestamp,
  updatedAt: timestamp
}
```

Used by Flutter to rehydrate session on app reopen.

### `PATCH /api/v1/ai/sessions/:id/abandon`

Explicit abandonment (seller hits Cancel).

**Request:** empty body.

**Response:** `{status: "abandoned"}`.

Marks session `ABANDONED`, triggers cleanup of temp images on next cron run.

---

## 10. Image Upload Endpoint

### `POST /api/v1/ai/photos`

Uploads a photo to the `temp/` Cloudinary folder, returns public ID + content hash.

**Request (multipart):**
- `file` — image, max 5MB (client pre-compresses to 2MB target).
- `sessionId` — UUID.

**Server-side processing:**
1. Validate session + ownership + rate limit.
2. Compute SHA-256 of file bytes.
3. Check `ai:hash:{userId}:{sha256}` — if present, return the existing publicId (idempotency).
4. Upload to Cloudinary `temp/{userId}/` with tag `ai-studio-temp` and context `sessionId={id}`.
5. Run server-side sanity checks (resolution, format) — reject if below minimum.
6. Return publicId + URL + hash.

**Response:**
```
{
  cloudinaryPublicId: string,
  url: string (signed, short TTL),
  contentHash: string,
  width: number,
  height: number,
  sizeBytes: number
}
```

**Why server-side upload and not direct Cloudinary signed URL?**
Direct upload would save one hop, but:
- Server needs to enforce session ownership.
- Server needs to track which photos belong to which session for cleanup.
- Server needs to compute the content hash for caching.
- Direct upload with signed URL bypasses our moderation hooks.

One hop extra for operational safety. Phase-2 optimization if latency matters: add a direct-upload path with pre-signed URL + server-side registration webhook.

---

## 11. Share Path to Social Platforms

v1 does not auto-post. Seller uses system share sheet.

### What we provide

After session complete:
- Caption copied to clipboard on tap.
- Enhanced photos downloaded to device gallery on tap.
- Share sheet launched with:
  - Image(s) attached.
  - Caption as share text.
  - Prepended compliance marker: "AI-enhanced product photo" (see AI_MODULE.md §14).

### Why not auto-post

- Meta Graph API requires business verification, IG Professional accounts, and an approved app — weeks of setup.
- TikTok Direct Post API is approval-gated.
- WhatsApp business messaging has its own API and pricing.
- Deferred to v2 as a premium feature.

For v1: "Share" → system share sheet. Works on day one, covers all platforms the seller already uses, no API contracts.

---

## 12. Flutter Module Structure `[V1]`

New feature directory: `lib/features/ai_studio/`. Naming is deliberately neutral (no app-name prefix) per the deferred-name decision.

```
lib/features/ai_studio/
├── data/
│   ├── ai_studio_repository.dart
│   ├── quality_gate_service.dart
│   └── image_upload_service.dart
├── domain/
│   ├── models/
│   │   ├── ai_session.dart
│   │   ├── photo_analysis.dart
│   │   ├── enhance_result.dart
│   │   └── caption.dart
│   └── enums.dart
└── presentation/
    ├── providers/
    │   ├── ai_session_provider.dart
    │   ├── quality_gate_provider.dart
    │   ├── enhance_provider.dart
    │   └── captions_provider.dart
    ├── screens/
    │   ├── ai_studio_home_screen.dart
    │   ├── product_picker_screen.dart
    │   ├── platform_picker_screen.dart
    │   ├── upload_screen.dart
    │   ├── quality_coaching_screen.dart
    │   ├── analysis_screen.dart
    │   ├── enhance_review_screen.dart
    │   ├── captions_screen.dart
    │   └── session_complete_screen.dart
    └── widgets/
        ├── verdict_badge.dart
        ├── photo_card_with_notes.dart
        ├── before_after_slider.dart
        ├── caption_card.dart
        ├── ai_loading_indicator.dart
        └── generation_error_banner.dart
```

### Riverpod pattern

Follow existing products-feature pattern: hand-written `AutoDisposeAsyncNotifier` (not `@riverpod` codegen, matching the rest of the codebase).

State flows:
- `aiSessionProvider` — single source of truth for current session, rehydrated on app resume.
- `qualityGateProvider` — per-photo quality result, transient, not persisted.
- `enhanceProvider` — per-photo enhancement job, transient.
- `captionsProvider` — caption set + selected caption, transient.

### Routing

Extend existing `router.dart`. New routes nested under `/ai-studio`:

```
/ai-studio
/ai-studio/session/:sessionId/product
/ai-studio/session/:sessionId/platform
/ai-studio/session/:sessionId/upload
/ai-studio/session/:sessionId/analysis
/ai-studio/session/:sessionId/enhance/:photoId
/ai-studio/session/:sessionId/captions
/ai-studio/session/:sessionId/done
```

Replace the current placeholder `_PlaceholderScreen('AI Studio')` in `router.dart`.

### Shell integration

Requires the bottom-nav migration to `StatefulShellRoute.indexedStack` (already agreed, happens before this feature). AI Studio lives on a dedicated branch of the stateful shell, so entering and leaving does not lose state on other tabs.

### Shared widgets

`ai_loading_indicator.dart` — used in every loading state (analysis, enhance, captions). Spec:
- Animated progress indicator using `flutter_animate`.
- Rotating status text (3-5 strings, switches every 2s).
- Cancel button (triggers `PATCH /ai/sessions/:id/abandon` on tap, returns to idle).
- Designed once, reused three places.

---

## 13. Backend Module Structure `[V1]`

Fills the currently-empty `src/modules/ai/` folder.

```
src/modules/ai/
├── ai.routes.ts
├── ai.schema.ts
├── ai.types.ts
├── ai.service.ts
├── providers/
│   ├── provider.interface.ts
│   ├── gemini.provider.ts
│   ├── claude.provider.ts
│   └── provider.factory.ts
├── image-pipeline/
│   ├── pipeline.interface.ts
│   ├── photoroom.client.ts
│   ├── fal.client.ts
│   └── pipeline.service.ts
├── prompts/
│   ├── registry.ts
│   ├── analyze.v1.0.ts
│   ├── caption.v1.0.ts
│   └── moderation/
│       └── blocklist.json
├── moderation.service.ts
├── quota.service.ts
├── circuit-breaker.service.ts
├── cost-tracker.service.ts
└── session.service.ts
```

### Route-to-service mapping

| Route | Top-level service method |
|---|---|
| `POST /ai/sessions` | `SessionService.create` |
| `GET /ai/sessions/:id` | `SessionService.get` |
| `PATCH /ai/sessions/:id/abandon` | `SessionService.abandon` |
| `POST /ai/photos` | `AiService.uploadPhoto` |
| `POST /ai/analyze` | `AiService.analyze` |
| `POST /ai/enhance` | `AiService.enhance` |
| `POST /ai/captions` | `AiService.generateCaptions` |
| `PATCH /ai/generations/:id/used` | `AiService.markUsed` |

### Middleware chain per AI route

In this exact order:
1. `authenticate` (existing) — sets `request.userId`, `userTier`, `userStatus`.
2. `requireActiveSubscription` (existing) — blocks `SOFT_LOCKED`/`SUSPENDED`.
3. `aiRateLimit` (new) — per-endpoint per-user sliding window in Redis.
4. `aiQuotaCheck` (new) — reads Redis counter for this feature + tier, refuses if over.
5. `aiCostCeilingCheck` (new) — reads daily global cost, refuses if over ceiling.
6. `aiCircuitBreakerCheck` (new) — reads circuit state for the involved providers.
7. Route handler.

On success in the handler: `quotaIncrement` + `costTrack` called after provider returns. On failure: neither called (user doesn't pay for failures).

### Error flow

Every provider call wrapped in `try/catch`, mapped to the discriminated union from AI_MODULE.md §5. Route handler pattern-matches on status and returns mapped HTTP response per AI_MODULE.md §20 error matrix. No raw exceptions leak to the global error handler for operational failures.

### Observability hooks

Every route handler opens a Sentry span `ai.{endpoint}` at entry, closes at exit with status + latency + tokens + cost. Every circuit transition logs `info` Sentry event. Every `OPEN` transition triggers a Slack webhook call (non-blocking).

---

## 14. Performance Budget

Per-operation latency budgets. Hit is P95.

| Operation | Budget (P95) | Breakdown |
|---|---|---|
| Session create | 100ms | 1 DB insert, 1 Redis read |
| Photo upload (3 photos) | 4s | 3× (Cloudinary upload 800ms + hash 200ms + DB 50ms) parallel |
| Quality gate (client) | 500ms | On-device, per photo |
| Analyze (3 photos) | 5s | Gemini vision 3× parallel, slowest wins |
| Enhance (1 photo) | 15s | Cutout 3s + scene 8s + composite 2s + crop 1s + stamp 1s |
| Captions | 5s | Gemini text-and-vision |
| Mark used | 100ms | 1 DB update |

**End-to-end best case** (no enhancement): 100ms + 4s + 500ms + 5s + 5s + 100ms ≈ **14.7s active time, ~75s session time counting user decisions**.

**End-to-end with enhancement** (1 photo enhanced): add 15s ≈ **29.7s active time, ~2-3 min session time**.

Both within the "under 90 seconds" and "under 3 minutes" UX targets.

---

## 15. Cost Per Session

Reference pricing, actual TBD at vendor contract signing.

| Operation | Cost |
|---|---|
| Analyze (3 photos) | $0.006 |
| Enhance (1 photo) | $0.08 |
| Enhance (3 photos) | $0.24 |
| Captions (3 photos) | $0.003 |
| Photo upload + storage (per photo, amortized) | $0.001 |

**Per session**:
- No enhancement: $0.01
- 1 enhancement: $0.09
- 3 enhancements: $0.25

At 5,000 AI generations/hour peak mix: ~$50-80/hour peak spend during bursts. Daily cost ceiling must be sized to accommodate peak-hour bursts without false-positive circuit trips.

---

## 16. Rollout Ordering Inside the Feature

The v1 feature itself ships in three ordered sub-milestones. Each is independently shippable (flag-gated).

### M1 — Analyze only

Feature flags:
- `AI_STUDIO_ENABLED=true`
- `AI_ANALYZE_ENABLED=true`
- `AI_IMAGE_ENHANCE_ENABLED=false`
- `AI_CAPTIONS_ENABLED=false`

Seller sees: quality gate → analysis → "Enhancement and captions coming soon."

**Why this sub-milestone:** validates the hardest part of the stack (vision analysis, Gemini integration, session model, quality gate, error handling) before adding enhancement complexity. If analyze works reliably, everything else builds on proven foundations.

### M2 — Analyze + Captions

Feature flags:
- `AI_CAPTIONS_ENABLED=true`
- `AI_IMAGE_ENHANCE_ENABLED=false` still

Seller sees: gate → analysis → skip enhance → captions → done.

**Why:** captions are simpler than enhancement (no multi-vendor pipeline, no image manipulation, no Photoroom/Fal coordination). Shipping captions second lets us prove the caption value prop and feedback loop before adding the expensive image pipeline.

### M3 — Full flow with Enhancement

Feature flags:
- `AI_IMAGE_ENHANCE_ENABLED=true`

Full flow live.

**Why last:** enhancement is the most expensive (4× cost of other ops), highest latency, highest failure-rate surface (multi-vendor pipeline, more ways to go wrong). Shipping last means the rest of the system is proven before the hardest piece lands.

### Gating per sub-milestone

Each milestone goes through Phase 0 → 1 → 2 → 3 from AI_MODULE.md §21 independently. Only advance M2 to public beta after M1 is GA. M1 → GA → M2 closed beta → M2 GA → M3 closed beta → M3 GA.

---

## 17. What Gets Deferred to v1.1+

| Item | Target | Reason |
|---|---|---|
| Brand voice learning | v1.1 | Complex, Tunisian-specific, cold-start problem. Ship with sensible defaults first, learn from real data. |
| Per-operation enhancement UI (individual toggles) | v1.1 | v1 ships "Auto Enhance" single button. Granular controls once we see what sellers actually want. |
| Soft-override on quality gate (ratio/resolution) | v1.1 | Ship hard gate first. Loosen only if data shows it's too strict. |
| Suggested post time from seller's order data | v1.5 | Requires 4+ weeks of order history to be meaningful. |
| Auto-posting to Instagram/Facebook/TikTok via Graph APIs | v2 | Weeks of API approval work, business verification gates. |
| Direct upload to Cloudinary via signed URL | v1.2 | Optimization only; server-side upload fine at current scale. |
| Multi-photo carousel enhancement (consistency across 3 photos) | v1.2 | v1 enhances each independently. Consistency requires batch-aware prompting. |
| AI tone classification via LLM (replacing heuristics) | v1.2 | Heuristics work well enough for v1.1; revisit if sellers complain about tone mismatch. |
| Weekly AI usage report email for PRO users | v1.1 | Integrates with Weekly Summary module (separate module). |

---

## 18. Testing Expectations `[covered in AI_TEST_PLAN.md]`

Test plan is the next doc. Top-level expectations:

- Unit tests: quota math, prompt assembly, quality gate thresholds, state machine transitions.
- Integration tests: each provider adapter against mocked HTTP. Full `AIProvider` contract per implementation.
- Contract tests: weekly CI run against real Gemini/Photoroom/Fal sandbox endpoints. Failure = Slack alert, not CI block.
- Load tests: k6 scripts simulating 200 concurrent AI generations across the full flow.
- Chaos tests: kill Redis, kill provider, trip circuit — verify graceful degradation.
- End-to-end Flutter: full journey from `+` tap to caption copy.
- CI coverage minimum: 80% on `src/modules/ai/`.

---

**End of AI_CAPTION_IMAGE_FLOW.md**
