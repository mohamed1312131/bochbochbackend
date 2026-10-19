# Flutter App Code Review — `bochboch` (DIDO)

**Audit date:** 2026-05-10
**Scope:** Flutter app at `/Users/rouge/Desktop/freelance/bochboch` — Riverpod, go_router, Dio, Sentry, Drift, Cloudinary, AI Studio.
**Method:** 4 parallel deep-dive agents (auth+core, orders+stock+products, ai_studio+boutiques+customers, insights+goals+profit+stats+routing) + manual review of `main.dart`, `router.dart`, `api_endpoints.dart`, `dio_client.dart`, `auth_interceptor.dart`, `pubspec.yaml`, native iOS/Android manifests + dependency usage scan + audit-report extension.
**Static signals:** `flutter analyze` clean (no issues). 53 TODO/FIXME comments in `lib/`. iOS Info.plist + Android Manifest now have correct permissions (old audit's findings on those are FIXED).

## Severity counts

| Severity | Count |
|----------|-------|
| Critical | 9 |
| High     | 56 |
| Medium   | 95 |
| Low      | 58 |

Findings are sorted by severity, then loosely grouped by area.

---

## CRITICAL

### C1 — `main.dart` wipes secure storage on EVERY cold start (forces re-login + destroys onboarding draft)
**Category:** Bug · **File:** `lib/main.dart:25-31`
**Issue:** `await storage.deleteAll()` runs unconditionally on app start. Comment says "TEMP: force clear on every launch until testing is done" but ships in this state. Lines 29-31 also `DELETE FROM onboarding_drafts` every launch, destroying any in-progress onboarding draft. Users are logged out on every cold start.
**Repro:** Build any flavor → relaunch app → secure storage is empty, draft is gone.
**Fix:** Gate behind `kDebugMode` or `bool.fromEnvironment('DEV_RESET', defaultValue: false)`.

### C2 — `api_endpoints.dart` baseUrl hardcoded to `http://localhost:3000/api/v1`
**Category:** Bug / Security · **File:** `lib/core/api/api_endpoints.dart:2`
**Issue:** Production app cannot connect to a real backend. Plain HTTP also leaks all auth tokens over the wire.
**Repro:** Build any flavor; observe Dio targets localhost:3000 with HTTP.
**Fix:** Per-flavor env via `dart_defines/{dev,staging,prod}.json`; default to HTTPS.

### C3 — Home screen ships hardcoded mock data ("Boutique Sania", fake orders, fake numbers)
**Category:** Mock · **File:** `lib/features/profit/presentation/screens/home_screen.dart:10-71`
**Issue:** App's `initialLocation: '/home'` displays hardcoded `_mockBoutiqueName='Boutique Sania'`, `_mockBoutiqueInitial='S'`, `_mockOrdersToday='12'`, `_mockProfitMonth='3 240 TND'`, `_mockRelancerCount='4'`, plus a fake `_mockOrders` list with invented Tunisian customer names ("Yasmine Ben Salah", "Mohamed Karoui", "Sania Fersi") and amounts. Every authenticated user sees the same fake content.
**Repro:** Login as any user; observe home shows "Boutique Sania" and three fake orders regardless of tenant.
**Fix:** Wire `_BoutiqueChip` to `currentBoutiqueProvider`, tile values to `dashboardProvider`/`profitSummaryProvider`, `_RecentOrdersCard` to a real recent-orders provider.

### C4 — Stats screen also hardcodes "Boutique Sania" mock chip
**Category:** Mock · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:21-26`
**Issue:** `_mockBoutiqueName='Boutique Sania'`, `_mockBoutiqueInitial='S'`, `_mockHasUnreadNotifs=true` displayed in header chip. Same fake label as home.
**Repro:** Tap Stats tab as any user.
**Fix:** Wire to real boutique provider.

### C5 — Mock stock repository is the DEFAULT (production builds ship fake catalog to real users)
**Category:** Mock · **File:** `lib/features/stock/presentation/providers/stock_provider.dart:25` + `lib/features/stock/data/mock_data.dart`
**Issue:** `kUseMockStock` defaults to `true`. Production builds without `--dart-define=USE_MOCK_STOCK=false` ship `MockStockRepository` with hardcoded products (Sac cuir noir, Sneakers blanches, Robe été, Sac plage paillette) and customer names (Salma, Yasmine, Amira, Sania) visible to real users. `mock_data.dart` is bundled in app.
**Repro:** Build release without the dart-define; observe fake products on stock screens.
**Fix:** Default to `false` (or `!kReleaseMode`); move `mock_data.dart` to `test/`.

### C6 — `dart_defines/dev.json` commits live Sentry DSN + PostHog API key
**Category:** Security · **File:** `dart_defines/dev.json:3,8`
**Issue:** Anyone cloning the repo can write events to the production Sentry/PostHog projects. (The `.gitignore` does exclude `dart_defines/*.json` — verify dev.json isn't already in git history.)
**Repro:** `static`: read the file.
**Fix:** Move secrets out of VCS (`dev.example.json` template only); rotate the keys.

### C7 — `AuthStateNotifier.logout()` leaves refresh token + PII + cookies in storage
**Category:** Security · **File:** `lib/shared/providers/auth_state_provider.dart:58-62`
**Issue:** Only deletes the access token + PostHog-resets. Settings screen logout uses this path, leaving `refresh_token` cookie, `current_user_id`, `user_full_name`, `user_email`, `user_subscription_tier`, `onboarding_user_id` in keychain.
**Repro:** Tap "Déconnexion" in settings → re-open app → secure storage still contains user_email, refresh_token cookie still in jar.
**Fix:** Delegate to `AuthRepository.logout()` (which already clears all keys + cookies).

### C8 — PostHog identifies users with no consent gate (privacy violation)
**Category:** Security · **File:** `lib/main.dart:33-36` + login flow
**Issue:** `PostHogService.identify` is called from login/register without any opt-in/consent UI. EU GDPR / Tunisia data-protection implications.
**Repro:** Login → observe `posthog.identify` event with userId.
**Fix:** Persist a consent flag in secure storage; gate `identify()` behind it.

### C9 — `AiStudioHubScreen` (1086 lines) is unreachable dead code
**Category:** Dead · **File:** `lib/features/ai_studio/presentation/screens/ai_studio_hub_screen.dart:15`
**Issue:** Never referenced in `router.dart` or anywhere outside its own file. Router's `/ai-studio/create-post` goes directly to `CreatePostScreen`, never the hub. Its only consumer `aiQuotaStatusProvider` is also dead.
**Repro:** `grep -rn "AiStudioHubScreen" lib/` → only self-reference.
**Fix:** Delete the file + `aiQuotaStatusProvider`, or wire it into the router under `/ai-studio`.

---

## HIGH

### H1 — `AuthInterceptor._isRefreshing` non-atomic: concurrent 401s skip refresh entirely
**Category:** Bug · **File:** `lib/core/api/auth_interceptor.dart:11,38-40`
**Issue:** Boolean gate. A second request that 401s while `_isRefreshing == true` skips the refresh branch and propagates the original 401 to the caller as if refresh weren't possible. No queue.
**Repro:** Force two parallel requests to 401 simultaneously after token expiry.
**Fix:** Use a `Completer<void>` to gate concurrent 401s; queued requests await the in-flight refresh and retry.

### H2 — `ErrorHandler` drops backend `code` field for non-AI endpoints
**Category:** Bug · **File:** `lib/core/errors/error_handler.dart:46-51`
**Issue:** The `code` is read at line 31 but never propagated to UnauthorizedException/NotFoundException/ServerException. UI cannot branch on backend error codes (e.g., `INVALID_CREDENTIALS` vs `ACCOUNT_LOCKED`); forces string-matching on localized messages.
**Repro:** `static`: read the file.
**Fix:** Add optional `code` field to AppException; pass it through.

### H3 — `ErrorHandler` 422 ValidationException drops the parsed `errors` map
**Category:** Bug · **File:** `lib/core/errors/error_handler.dart:48-50`
**Issue:** Constructed with `errors: const {}` even though `apiError.errors` contains per-field messages. Field-level validation lost; user gets generic banner.
**Repro:** Submit invalid form; per-field hints absent.
**Fix:** `errors: apiError.errors ?? const {}`.

### H4 — Token persistence duplicated between `AuthRepository.login` and `AuthStateNotifier.saveToken`
**Category:** Security / Quality · **File:** `lib/features/auth/data/auth_repository.dart:65-94` + `lib/features/auth/presentation/providers/auth_provider.dart:60`
**Issue:** Repo writes accessToken to secure storage at line 80; notifier writes again via saveToken. Two write paths and a divergence risk; verify_email_screen.dart:74 also writes via saveToken.
**Repro:** `static`: trace the login flow.
**Fix:** Centralize all token persistence in AuthStateNotifier.

### H5 — Refresh-token cookie persists across logout via PersistCookieJar
**Category:** Security · **File:** `lib/core/api/auth_interceptor.dart:51-54` + `lib/core/api/dio_client.dart:29-31`
**Issue:** Refresh request sends both header AND cookie. CookieManager persists across logout — `AuthStateNotifier.logout()` doesn't call `dioClient.clearCookies()`. Stale refresh cookies survive sign-out.
**Repro:** Logout → observe FilesStorage `.cookies/` still has cookie.
**Fix:** Have logout call `AuthRepository.logout()` (which clears cookies via `dioClient.clearCookies()`).

### H6 — `verify_email_screen.dart` auto-fires `_verify()` on every keystroke after 6 chars
**Category:** Bug · **File:** `lib/features/auth/presentation/screens/verify_email_screen.dart:88-96`
**Issue:** No `_isLoading` guard around the auto-call. Fast typing/paste/backspace re-fills can issue duplicate POST `/auth/verify-email`.
**Repro:** Type 6 digits fast; observe duplicate POSTs.
**Fix:** `if (_isLoading) return;` at top of `_verify()`.

### H7 — `verify_otp_screen.dart` auto-fires navigation on 6 digits (double-navigate possible)
**Category:** Bug · **File:** `lib/features/auth/presentation/screens/verify_otp_screen.dart:54-63`
**Issue:** Same auto-fire. Backspace + retype last cell triggers `context.go` twice.
**Repro:** Type 6 digits, backspace last, retype → double navigation.
**Fix:** Add `bool _navigated = false` latch.

### H8 — `LoginState.copyWith`/`RegisterState.copyWith` cannot null-out fields (state leaks)
**Category:** Bug · **File:** `lib/features/auth/presentation/providers/auth_provider.dart:32-42,138-149`
**Issue:** `error: error` (no `??`) is inconsistent with other fields using `?? this.x`. The `user`/`userId`/`email` fields cannot be cleared via copyWith. After login error, stale `user` persists across re-submits.
**Repro:** `static`: read.
**Fix:** Sentinel object pattern or explicit clear methods.

### H9 — `AiStudioState.copyWith` cannot null session/photos/analysisResult/captionsResult/error/quotaRemaining
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/providers/ai_studio_provider.dart:63`
**Issue:** Same `?? this.x` pattern. State cannot be reset across sessions; prior captions remain visible on a fresh session, etc.
**Repro:** Complete one AI session, start another; observe stale state.
**Fix:** Sentinel pattern or explicit clear flags for every nullable field.

### H10 — `OnboardingState._update` blows away `AsyncLoading`/`AsyncError` states
**Category:** Bug · **File:** `lib/features/onboarding/presentation/onboarding_notifier.dart:78-81`
**Issue:** `state = AsyncData(...)` directly; `valueOrNull ?? const OnboardingState()` fallback masks load errors mid-flight.
**Repro:** Trigger error inside `build()` then call any setter — error replaced by default.
**Fix:** `update((s) => f(s))` or guard against non-data states explicitly.

### H11 — `AddOrderState.copyWith` `createdOrder` leaks across submissions
**Category:** Bug · **File:** `lib/features/orders/presentation/providers/order_provider.dart:84`
**Issue:** `createdOrder ?? this.createdOrder` — stale order persists if `reset()` not called between attempts.
**Repro:** Submit with error; retry → stale createdOrder leaks.
**Fix:** Reset to null at start of `createOrder`.

### H12 — `AddProductState.copyWith` `createdProduct` leaks (stale id receives bundle writes)
**Category:** Bug · **File:** `lib/features/products/presentation/providers/product_provider.dart:101`
**Issue:** Same leak. Combined with screen reading `addProductProvider.createdProduct` for bundle wiring, a stale id could receive bundle writes if user retries.
**Repro:** Retry product create after error.
**Fix:** Null-out at start of `createProduct`.

### H13 — `DioClient.getInstance()` first-call race
**Category:** Bug · **File:** `lib/core/api/dio_client.dart:19-24`
**Issue:** Two awaiters can both find `_instance == null`, both create instances; only one wins. The other's `_init()` runs against an orphaned Dio.
**Repro:** Concurrent first-call (rare in practice but possible).
**Fix:** Memoize the `Future<DioClient>` itself rather than the resolved instance.

### H14 — `AppDatabase` opened twice (main.dart + appDatabaseProvider)
**Category:** Bug · **File:** `lib/core/db/database_provider.dart:4-8` + `lib/main.dart:29`
**Issue:** Two open SQLite handles to the same file simultaneously possible.
**Repro:** `static`: read both sites.
**Fix:** Open DB once in main; pass via override.

### H15 — `router.dart` `/auth/verify-otp` accepts empty extra (broken silent flow)
**Category:** Bug · **File:** `lib/router.dart:127`
**Issue:** `state.extra as String? ?? ''` — empty email leads to `/auth/forgot-password` POST with `email: ''` and rendered title "Nous avons envoyé un code à 6 chiffres à ".
**Repro:** Navigate directly to `/auth/verify-otp` with no extra.
**Fix:** Redirect to `/auth/forgot-password` if extra null/empty.

### H16 — `router.dart` `/auth/new-password` accepts wrong-shape extra (cast can throw)
**Category:** Bug · **File:** `lib/router.dart:133-139`
**Issue:** `state.extra as Map<String, String>?` cast fails at runtime on non-String values; empty otp/email allow garbage to backend.
**Repro:** Navigate directly with no extra.
**Fix:** Redirect to /auth/login when fields empty.

### H17 — `Onboarding._seedControllersFromState` only runs once (stale on refresh)
**Category:** Bug · **File:** `lib/features/onboarding/presentation/screens/onboarding_screen.dart:84-94`
**Issue:** `_seededFromState = true` after first emission. If notifier later refreshes (invalidate), controllers never re-sync; stale text overwrites new draft data on submit.
**Repro:** Invalidate `onboardingNotifierProvider` mid-flow.
**Fix:** Re-seed when underlying user/draft id changes (track a seed-key).

### H18 — `Onboarding.submitStep1` snackbar reads stale `errorMessage`
**Category:** Bug · **File:** `lib/features/onboarding/presentation/screens/onboarding_screen.dart:139-156`
**Issue:** After awaiting submit, reads `state.errorMessage` — but notifier may have already cleared it via `_update((s) => s.copyWith(errorMessage: null))`. Snackbar can be null even when ok=false.
**Repro:** Trigger validation error; observe missing snackbar.
**Fix:** `submitStep1` should return error string, or emit via separate stream.

### H19 — `Onboarding._LogoAvatar` uses raw `NetworkImage` without auth headers
**Category:** Bug · **File:** `lib/features/onboarding/presentation/screens/onboarding_screen.dart:421-425`
**Issue:** Private/signed URLs go out without Bearer token. No error widget for 404; settings_screen uses `CachedNetworkImage` with errorWidget — inconsistent.
**Repro:** Set boutiqueLogoUrl to unreachable URL.
**Fix:** Use `CachedNetworkImage` with errorWidget (mirror settings_screen.dart:319).

### H20 — `Onboarding.uploadLogo` swallows exception entirely (no Sentry)
**Category:** Bug · **File:** `lib/features/onboarding/presentation/onboarding_notifier.dart:103-108`
**Issue:** `catch (e)` discards `e`; underlying error lost.
**Repro:** Force upload failure.
**Fix:** Capture to Sentry inside catch, then surface friendly message.

### H21 — `AuthInterceptor` refresh failure doesn't transition global AuthState
**Category:** Bug · **File:** `lib/core/api/auth_interceptor.dart:90`
**Issue:** `_clearTokens()` awaited but auth_state_provider never told to transition to `unauthenticated`. UI keeps stale logged-in state until next manual auth check.
**Repro:** Force 401 on `/auth/refresh`; observe app stays on `/home`.
**Fix:** Notify global auth-stream/notifier from interceptor on terminal logout.

### H22 — Privacy / ToS settings rows are placeholder snackbars
**Category:** Mock · **File:** `lib/features/settings/presentation/screens/settings_screen.dart:117-127`
**Issue:** "Politique de confidentialité" and "Conditions d'utilisation" both call `_showComingSoon`. App stores typically reject submissions without working privacy policy.
**Repro:** Tap either row.
**Fix:** Wire to in-app webview, or remove rows until URLs exist.

### H23 — `register_screen.dart` etc. all hardcode French strings (l10n incomplete)
**Category:** Quality · **File:** `lib/features/auth/presentation/screens/register_screen.dart:83-176` + forgot_password/new_password/verify_email/verify_otp screens
**Issue:** All user-facing strings hardcoded (`'Créer un compte'`, `'Nom complet'`, `'L'email est requis'`, etc.) instead of `context.l10n.*` like login_screen.dart.
**Repro:** `static`: grep for hardcoded French.
**Fix:** Add ARB keys and migrate.

### H24 — ARB localization is ~5% complete
**Category:** Quality · **File:** `lib/l10n/app_fr.arb`
**Issue:** Only 16 keys exist (login + a couple settings labels). Register/forgot-password/OTP/new-password/settings sections/onboarding all hardcode strings inline. The "v1 locked to French" rationale assumes ARB is complete; ~95% of strings aren't.
**Repro:** Compare ARB to inline strings.
**Fix:** Migrate all hardcoded French to ARB.

### H25 — Auth `register()` is dead (only `register2()` is called)
**Category:** Dead · **File:** `lib/features/auth/data/auth_repository.dart:19-37`
**Issue:** Both methods POST to same endpoint; legacy `register` returns void.
**Repro:** `grep "repo.register("`.
**Fix:** Delete the legacy method.

### H26 — Duplicate `lib/features/auth/data/auth_models.dart` is dead
**Category:** Dead · **File:** `lib/features/auth/data/auth_models.dart:1-44`
**Issue:** Older version of the file in domain/. No imports reference data/auth_models.dart.
**Repro:** `grep "auth/data/auth_models"`.
**Fix:** Delete.

### H27 — Goal `goal_card.dart` widgets are entirely orphaned
**Category:** Dead · **File:** `lib/features/goals/presentation/widgets/goal_card.dart:20-223`
**Issue:** All four exported widgets (`ActiveGoalCard`, `SelfReportGoalCard`, `NoGoalCard`, `NoBoutiqueCard`) — never imported anywhere. The active-goal display the user is supposed to see has no callsite.
**Repro:** `grep -rn 'goal_card\|ActiveGoalCard' lib/` → zero importers.
**Fix:** Mount on HomeScreen via `activeGoalProvider`, or delete the file (and `CreateGoalSheet`, `activeGoalProvider`).

### H28 — Goal `CreateGoalSheet` is unreachable
**Category:** Dead · **File:** `lib/features/goals/presentation/sheets/create_goal_sheet.dart:20-31`
**Issue:** Combined with H27, the entire post-onboarding goals UI is unreachable from production navigation.
**Repro:** `grep "CreateGoalSheet"` → no callers.
**Fix:** Wire `NoGoalCard.onTap` to `CreateGoalSheet.show` from HomeScreen, or delete.

### H29 — `dashboardProvider` defined but never consumed
**Category:** Dead · **File:** `lib/features/profit/presentation/providers/dashboard_provider.dart:9-12`
**Issue:** Represents the canonical dashboard endpoint that home screen SHOULD use instead of mocks. Misleadingly sits next to the mock-laden HomeScreen.
**Repro:** `grep dashboardProvider lib/` → only definition.
**Fix:** Wire HomeScreen to it (preferred), or delete the provider/repository/models.

### H30 — `aiStudioProvider.aiQuotaStatusProvider` not invalidated after analyze/captions
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/providers/ai_studio_provider.dart:319`
**Issue:** No error UI path beyond the dead hub screen, no refresh on quota mutation. Cached quota count is stale until manual invalidate; only invalidate site is in the dead hub.
**Repro:** Run analyze; observe quota display doesn't update.
**Fix:** `ref.invalidate(aiQuotaStatusProvider)` in analyze/captions success branches.

### H31 — `pickAndProcessPhoto` no double-tap guard (race produces >3 photos)
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/providers/ai_studio_provider.dart:153`
**Issue:** Two concurrent runs race the same `canAddMorePhotos` check, both pass, both upload — silently violates 3-photo cap.
**Repro:** Double-tap photo picker.
**Fix:** Reject when status is processingPhoto/uploadingPhoto/gateWarning/gateBlocked.

### H32 — `pickAndProcessPhoto`/`_upload` no null-session guard
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/providers/ai_studio_provider.dart:153`
**Issue:** If picker opens before initSession resolves, processing succeeds but `_upload` silently no-ops on null session, leaving status stuck.
**Repro:** Open picker before session loads.
**Fix:** `if (state.session == null) return;` guard.

### H33 — `AiStudio.initSession` doesn't compare `productId` against cached session
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/providers/ai_studio_provider.dart:103`
**Issue:** Early-returns if `state.session != null`; never checks productId. Mismatched productIds silently bind photos to the wrong product.
**Repro:** Open AI Studio for product A, then product B without abandoning A.
**Fix:** Re-init when productId differs from `state.session?.productId`.

### H34 — `AiStudio.analyze` swallows errors silently (button looks enabled but tap does nothing)
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/providers/ai_studio_provider.dart:236`
**Issue:** Returns silently when `canAnalyze` is false. Combined with auto-navigate listener, bug surfaces as "tap does nothing".
**Repro:** Tap analyze when one of the conditions makes canAnalyze false.
**Fix:** Distinguish "cannot analyze" reasons; surface snackbar.

### H35 — `create_post_screen` `ref.listen` auto-pushes result on every entry after analyze
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/screens/create_post_screen.dart:46`
**Issue:** Listener fires on prev≠next; on resume, initSession hydrates state to `analyzed`, listener fires (prev=last-state ≠ next=analyzed), pushes result page automatically.
**Repro:** Open create-post after a prior session analyzed.
**Fix:** Track a "navigated" bool; or only auto-push when transitioning analyzing→analyzed.

### H36 — `boutique_repository.list()` envelope mismatch with `getCurrent()`/`update()`
**Category:** Bug · **File:** `lib/features/boutiques/data/boutique_repository.dart:23,28`
**Issue:** `list()` reads `(response.data as Map)['data']` while other methods treat `response.data` as the boutique map directly. A backend that returns flat `[{...}]` for `/boutiques` will throw.
**Repro:** Mock backend returning flat list; tap boutique switcher.
**Fix:** Pick a single envelope contract.

### H37 — `edit_boutique_screen._seedFromBoutique` mutates controllers during build
**Category:** Bug · **File:** `lib/features/boutiques/presentation/screens/edit_boutique_screen.dart:73,164`
**Issue:** Called inside `data: (boutique) {...}` of `.when`. Mutates TextEditingControllers (text setters notify listeners → potential rebuild). The single `_seeded` flag prevents loops but mutating controllers during build is unsupported by Flutter.
**Repro:** Open edit boutique; observe occasional `setState during build` errors.
**Fix:** Move into `ref.listen` or post-frame callback.

### H38 — `customer_edit_screen._hydrate` mutates controllers during build (same bug)
**Category:** Bug · **File:** `lib/features/customers/presentation/screens/customer_edit_screen.dart:35,165`
**Issue:** Same pattern.
**Repro:** Open customer edit.
**Fix:** Move to post-frame callback / ref.listen.

### H39 — `edit_product_screen._hydrateCategoryFromFreeText` calls setState during build
**Category:** Bug · **File:** `lib/features/products/presentation/screens/edit_product_screen.dart:328`
**Issue:** `categoriesAsync.whenData(_hydrateCategoryFromFreeText)` runs inside `build()`; helper calls `setState` synchronously. Flutter throws "setState() called during build" when the future resolves while building.
**Repro:** Open edit screen for free-text-category product while categories load.
**Fix:** Use `ref.listen(categoriesProvider, ...)` or `WidgetsBinding.instance.addPostFrameCallback`.

### H40 — `edit_product_screen._submit` always writes bundle even when empty (silently wipes)
**Category:** Bug · **File:** `lib/features/products/presentation/screens/edit_product_screen.dart:279`
**Issue:** `upsertBundle(productId, _bundleComponents)` runs whenever `_isBundle`, even if `_bundleComponents` is empty. Server-side components silently wiped.
**Repro:** Edit a bundle, remove all components, save → bundle becomes empty.
**Fix:** Skip upsert when components empty, or require explicit confirmation.

### H41 — `add_product_screen._submit` pop fires before bundle write completes
**Category:** Bug · **File:** `lib/features/products/presentation/screens/add_product_screen.dart:218`
**Issue:** `ref.listen` pops on `success`, but `_submit` continues with `upsertBundle` AFTER awaiting `createProduct`. On slow networks the bundle never persists or its error is invisible.
**Repro:** Create a bundle product over a slow link.
**Fix:** Move bundle upsert into the notifier; or guard listener until bundle finishes.

### H42 — `add_product_screen.createProduct` swallows image upload failures
**Category:** Bug · **File:** `lib/features/products/presentation/screens/add_product_screen.dart:142`
**Issue:** `catch (_) {}` silently drops image upload errors. User sees product created with no image and no warning.
**Repro:** Pick image, simulate upload failure (offline mid-save).
**Fix:** Surface in `state.error` (or separate `imageError`); decide rollback semantics.

### H43 — `categories_management_screen` save sheet pops wrong route
**Category:** Bug · **File:** `lib/features/stock/presentation/screens/categories_management_screen.dart:46`
**Issue:** `if (mounted) Navigator.of(context).pop()` after await uses screen's mounted/context, not the bottom sheet's. Pops wrong route or no-ops.
**Repro:** Open Catégories → Nouvelle catégorie → save.
**Fix:** Pop using `_CategoryForm`'s own context.

### H44 — `real_stock_repository.getLowStockVariants` confuses productId with variantId (404 navigation)
**Category:** Bug · **File:** `lib/features/stock/data/real_stock_repository.dart:463`
**Issue:** Backend doesn't return productId; sets `productId: j['variantId']`. UI uses `entry.productId` to navigate to `/products/<id>` (`low_stock_list_screen.dart:128`) → 404.
**Repro:** Toggle real repo, open Stock faible, tap a row.
**Fix:** Backend should include productId; until then look it up before navigating.

### H45 — `real_stock_repository.getDeadStock` same productId/variantId bug + hardcoded `value: 0`
**Category:** Bug · **File:** `lib/features/stock/data/real_stock_repository.dart:274`
**Issue:** Dead-stock screen displays "0 TND" everywhere on real backend; tapping breaks navigation.
**Repro:** With real repo, open Stock dormant.
**Fix:** Backend should include productId + value; until then disable navigation and hide amount.

### H46 — `add_order_screen` collects customer address but never sends it
**Category:** Bug · **File:** `lib/features/orders/presentation/screens/add_order_screen.dart:140`
**Issue:** Form has `_customerAddressController`; `_submit` never passes it (or city/governorate) to `createOrder`. Repository accepts these params; notifier doesn't.
**Repro:** Fill address; observe POST body has no address.
**Fix:** Add address/city/governorate to `AddOrderNotifier.createOrder`; forward from `_submit`.

### H47 — `OrderListNotifier._fetch({status})` accepts status but never uses it (broken filtering)
**Category:** Bug · **File:** `lib/features/orders/presentation/providers/order_provider.dart:27`
**Issue:** `build`/`refresh`/`loadMore` never pass it; screen always fetches all statuses and filters client-side. Pagination accuracy breaks when filters active.
**Repro:** Filter by status; navigate to last page; observe missing rows.
**Fix:** Plumb effective status through notifier.

### H48 — `order_list_screen` date filters apply client-side over current page only
**Category:** Bug · **File:** `lib/features/orders/presentation/screens/order_list_screen.dart:92`
**Issue:** With cursor pagination user can hit "no results" even when older orders exist on later pages.
**Repro:** Filter "Ce mois-ci" on boutique with >20 orders this month.
**Fix:** Send `from`/`to` query params to backend; drop client filtering.

### H49 — `Order.fromJson` field-cast crashes (multiple locations)
**Category:** Bug · **File:** `lib/features/profit/domain/profit_models.dart:39-40,48-58`
**Issue:** `revenueChangePercent`/`profitChangePercent` cast as `int?`; backend deltas are commonly fractional (12.5%) → TypeError. Same issue across all summary numeric fields cast as `int` (adSpend `0.0` from some serializers crashes parse).
**Repro:** Backend returns `12.5`; HomeScreen/Stats summary tile crashes.
**Fix:** `(json['x'] as num?)?.toInt() ?? 0`.

### H50 — `_bestDayProvider` untyped Map + assumes 7-element response
**Category:** Bug · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:29-39,805-901`
**Issue:** `Map<String, dynamic>`; assumes `dataByDay.length == 7` and index `i` matches `_dayShort[i]`. Backend returning 6 elements or different ordering silently mislabels bars. `bestDayRevenue as int?` throws if backend returns `num`/`double`.
**Repro:** Period today returns 6 distinct days; observe wrong bar highlighted.
**Fix:** Strongly type the response; sort/normalize to Sun..Sat client-side.

### H51 — `_RevenueBarChart` indexes `points[group.x]` with no bounds check
**Category:** Bug · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:683-694`
**Issue:** `getTooltipItem` indexes points without bounds check. Future loosening of `hasData` guard → RangeError. `maxRevenue * 1.2` can be 0 making `maxY` 0 → fl_chart throws.
**Repro:** `static`: read.
**Fix:** Clamp maxY to ≥1.0; guard tooltip against group.x out of range.

### H52 — `goal_card.dart` REVENUE/PROFIT goals: TND vs millimes confusion (display "0 / 1.5 TND" for 1500-TND goal)
**Category:** Bug · **File:** `lib/features/goals/presentation/widgets/goal_card.dart:33,80` + `create_goal_sheet.dart:198-208` + onboarding
**Issue:** Sheet/onboarding ask the user for target in TND units (suffix "TND") with no millimes conversion before posting. Backend likely stores 1500 (raw TND) for "1500 TND" goal. `MillimesFormatter.format(current)` divides by 1000 → card displays "0 / 1.5 TND".
**Repro:** Create TRACKED REVENUE goal of 1500 via sheet; observe "0 TND / 1.5 TND".
**Fix:** Multiply by 1000 before submit, or use `formatRaw`.

### H53 — `home_screen` FAB "Quick Log Sale" only shows snackbar `'Quick Log Sale (TODO)'`
**Category:** Bug · **File:** `lib/features/profit/presentation/screens/home_screen.dart:124,682-685`
**Issue:** Primary action on most-visited screen is non-functional.
**Repro:** Tap home FAB.
**Fix:** Wire to `/orders/add`, or hide until quick-log flow exists.

### H54 — `home_screen` "À RELANCER" tile hardcoded "4" with no onTap
**Category:** Bug · **File:** `lib/features/profit/presentation/screens/home_screen.dart:404-412`
**Issue:** Misleads user into thinking 4 customers pending.
**Repro:** View home dashboard.
**Fix:** Hide tile until relancer provider/screen exists.

### H55 — `home_screen` "COMMANDES DU JOUR" / "BÉNÉFICE DU MOIS" tiles always display fixed strings
**Category:** Bug · **File:** `lib/features/profit/presentation/screens/home_screen.dart:391-403`
**Issue:** Always `'12'` / `'3 240 TND'` with `'+3 vs hier'` / `'+12% vs avril'` deltas.
**Repro:** View home regardless of period or boutique.
**Fix:** Wire to `profitSummaryProvider('today')` and `profitSummaryProvider('month')`.

### H56 — `home_screen` recent-orders tap navigates to non-existent IDs (404)
**Category:** Bug · **File:** `lib/features/profit/presentation/screens/home_screen.dart:115-119,525-535`
**Issue:** Mock orders id=`o1`/`o2`/`o3`. Tapping each row navigates to `/orders/o1` which OrderDetailScreen requests → 404.
**Repro:** Tap any recent-order row.
**Fix:** Replace with real `recentOrdersProvider`.

---

## MEDIUM

### M1 — `router.dart` `routerProvider` listener ticks fire even on identical state transitions
**Category:** Quality · **File:** `lib/router.dart:42-50`
**Issue:** `ref.listen` fires for `unknown -> unknown` etc.; each tick re-runs redirect.
**Repro:** `static`: read.
**Fix:** Equality check (`if (prev != next) notifier.value++`).

### M2 — `router.dart` boutique-error redirect only for `/home` (other routes unguarded)
**Category:** Quality · **File:** `lib/router.dart:42-100`
**Issue:** Other authenticated routes (`/products`, `/orders`, `/stats`) silently render with missing boutique context.
**Repro:** Trigger boutique error; navigate to /stats.
**Fix:** Apply to all in-shell routes.

### M3 — `router.dart` `ShellRoute` has no `restorationScopeId` (loses scroll position per tab)
**Category:** Quality · **File:** `lib/router.dart:300-329`
**Issue:** Tapping bottom-nav clobbers history; tabbing from Home → Stats → Home loses scroll position.
**Repro:** Scroll Home; tap Stats; tap Home.
**Fix:** `StatefulShellRoute.indexedStack`.

### M4 — `router.dart` `_PaymentReturnPlaceholder`/`_PaymentCancelPlaceholder` ship literal "(placeholder)" text
**Category:** Quality · **File:** `lib/router.dart:417-437`
**Issue:** Real Paymee redirect users see debug text.
**Repro:** Trigger Paymee return.
**Fix:** Show localized "Merci, ton paiement a été reçu / annulé".

### M5 — `router.dart` `_NavItem` uses GestureDetector with no Semantics
**Category:** Quality · **File:** `lib/router.dart:439-494`
**Issue:** No 48dp tap target enforcement, no keyboard focus, no Semantics(button:true, selected:...) for screen readers.
**Repro:** Enable VoiceOver; swipe through nav.
**Fix:** Use `IconButton` or wrap in `Focus` + `Shortcuts` + `Semantics`.

### M6 — `main.dart` no try/catch around bootstrap awaits (Sentry never starts on early failure)
**Category:** Quality · **File:** `lib/main.dart:14-37`
**Issue:** Drift migration failure dies before Sentry init.
**Repro:** Corrupt local sqlite; relaunch.
**Fix:** Wrap in `runZonedGuarded`.

### M7 — `main.dart` deep-link init in postFrameCallback misses cold-start URI
**Category:** Bug · **File:** `lib/main.dart:50-53`
**Issue:** App navigates to /home first; then link fires.
**Repro:** Cold-start with `dido://payment/return?paymentId=X`.
**Fix:** Init deep links inside main() before runApp; capture initial URI; inject as initialLocation.

### M8 — `deep_link_service.mapUriToRoute` doesn't validate or encode `paymentId`
**Category:** Bug · **File:** `lib/core/deep_links/deep_link_service.dart:8-24`
**Issue:** Crafted URI with `paymentId=` empty navigates to `/payment/return?paymentId=`.
**Repro:** Open `dido://payment/return?paymentId=`.
**Fix:** Validate non-empty; Uri-encode value.

### M9 — `app_database` `schemaVersion = 1` with no MigrationStrategy
**Category:** Bug · **File:** `lib/core/db/app_database.dart:18`
**Issue:** Existing devices crash with Drift schema mismatch on any future schema change.
**Repro:** `static`: read.
**Fix:** Add `MigrationStrategy` override even at v1.

### M10 — `sentry_bootstrap` allowlist missing `x-correlation-id`/`traceparent`/`tracestate`
**Category:** Quality · **File:** `lib/core/observability/sentry_bootstrap.dart:31-36`
**Issue:** Backend tracing won't link to Flutter Sentry events.
**Repro:** `static`: read.
**Fix:** Add tracing headers to allowlist.

### M11 — `sentry_bootstrap` `event.contexts['response']` mutates wrapper map (may not propagate)
**Category:** Bug · **File:** `lib/core/observability/sentry_bootstrap.dart:115`
**Issue:** Depending on Sentry SDK version, contexts is sometimes a wrapper.
**Repro:** Force 500 with Authorization header; inspect Sentry payload.
**Fix:** Build fresh contexts map; `event.copyWith(contexts: ...)`.

### M12 — `dio_client` Sentry interceptor `captureFailedRequests` may capture network errors with PII
**Category:** Bug · **File:** `lib/core/api/dio_client.dart:60-64`
**Issue:** `captureFailedRequests` captures DioExceptions with no response (timeouts) regardless of status filter, leaking partial PII via path/query.
**Repro:** Force connection timeout.
**Fix:** Verify against sentry_dio v9 API; configure `captureRequestBodies: false`.

### M13 — `forgot_password_screen.dart` directly instantiates `AuthRepository()` (no DI)
**Category:** Bug · **File:** `lib/features/auth/presentation/screens/forgot_password_screen.dart:38`
**Issue:** Other screens use Riverpod. Inconsistent and prevents testing.
**Repro:** `static`: read.
**Fix:** `ref.read(authRepositoryProvider)`.

### M14 — `new_password_screen.dart` directly instantiates AuthRepository + dead query param
**Category:** Bug · **File:** `lib/features/auth/presentation/screens/new_password_screen.dart:46-50`
**Issue:** Same DI issue. After success `context.go('/auth/login?reset=true')` — login screen doesn't read `?reset=true`.
**Repro:** Reset password.
**Fix:** Use Riverpod; read query param in login screen and show banner.

### M15 — `onboarding_screen` `picker.pickImage` uncaught PlatformException on permission denial
**Category:** Bug · **File:** `lib/features/onboarding/presentation/screens/onboarding_screen.dart:343-355`
**Issue:** No try/catch around `picker.pickImage`.
**Repro:** Deny photo library permission on iOS; tap logo avatar.
**Fix:** Try/catch + permission-required snackbar.

### M16 — `onboarding_screen` hardcoded category list + 25-element governorate list
**Category:** Quality · **File:** `lib/features/onboarding/presentation/screens/onboarding_screen.dart:11-28`
**Issue:** Hardcoded with "Autre pays" mixed in. Should come from backend or be i18n-aware.
**Repro:** `static`: read.
**Fix:** Move to backend endpoint or i18n constants.

### M17 — `auth_provider` `LoginNotifier.reset()` and `RegisterNotifier.reset()` never called (dead)
**Category:** Dead · **File:** `lib/features/auth/presentation/providers/auth_provider.dart:115`
**Issue:** Provider is autoDispose; navigating away disposes anyway.
**Repro:** `grep ".notifier).reset("`.
**Fix:** Remove unused methods.

### M18 — `google_signin_service` throws English-only `Exception`
**Category:** Quality · **File:** `lib/features/auth/data/google_signin_service.dart:46-49`
**Issue:** Loses original type; LoginNotifier catch maps to generic English message.
**Repro:** Trigger Google sign-in failure.
**Fix:** Throw typed `AppException`; UI maps to localized message.

### M19 — Auth handlers use generic English error "Google sign-in failed. Please try again."
**Category:** Bug · **File:** `lib/features/auth/presentation/providers/auth_provider.dart:107-112`
**Issue:** Hardcoded English in French-only app.
**Fix:** Replace with localized French from ARB.

### M20 — Multiple FlutterSecureStorage instances (option drift risk)
**Category:** Quality · **File:** `lib/features/auth/data/auth_repository.dart:9` + multiple
**Issue:** Same `FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true))` duplicated in 4+ files.
**Repro:** `grep "FlutterSecureStorage("`.
**Fix:** Single shared provider.

### M21 — `theme_provider` uses `FlutterSecureStorage()` WITHOUT `encryptedSharedPreferences: true`
**Category:** Quality · **File:** `lib/shared/providers/theme_provider.dart:6`
**Issue:** Inconsistent with auth providers; non-encrypted SharedPreferences-style backing on Android.
**Repro:** `static`: read.
**Fix:** Use the standard AndroidOptions.

### M22 — `auth_state_provider` `_checkToken()` is fire-and-forget (cold-start flicker)
**Category:** Bug · **File:** `lib/shared/providers/auth_state_provider.dart:35-48`
**Issue:** State starts as `unknown`; transitions async. Code reading auth synchronously sees `unknown`. Router masks with `if (isUnknown) return null` but UI flickers.
**Repro:** Cold-start.
**Fix:** Move to Future-returning bootstrap before runApp; expose readiness gate.

### M23 — `auth_provider.saveToken` failure leaves user authenticated without `onboarding_user_id`
**Category:** Bug · **File:** `lib/features/auth/presentation/providers/auth_provider.dart:62-67`
**Issue:** Onboarding flow can't resolve userId; success state still emitted.
**Repro:** Force keychain write failure.
**Fix:** Wrap in try/catch and surface as error.

### M24 — `onboarding_notifier.build()` reads userId from secure storage on every rebuild
**Category:** Quality · **File:** `lib/features/onboarding/presentation/onboarding_notifier.dart:42-72`
**Issue:** Sync-blocking on keychain plugin.
**Repro:** `static`: read.
**Fix:** Cache resolved userId in a Provider that the notifier watches.

### M25 — `verify_email_screen._otp` getter uses `.join()` (partial-fill produces 6-char from non-contiguous cells)
**Category:** Bug · **File:** `lib/features/auth/presentation/screens/verify_email_screen.dart:46`
**Issue:** Pasting into non-first cell can trigger auto-submit with garbage.
**Repro:** Paste a code into a non-first cell.
**Fix:** Add explicit pasted-OTP handler.

### M26 — `customer_provider.loadMore()` race + silent error swallow
**Category:** Bug · **File:** `lib/features/customers/presentation/providers/customer_provider.dart:42`
**Issue:** `_isLoadingMore` flag set after async-gap check. `catch (_)` swallows errors.
**Repro:** Rapid scroll.
**Fix:** Set flag synchronously at top before await; surface errors.

### M27 — `customer_provider.refresh()` race with in-flight loadMore
**Category:** Bug · **File:** `lib/features/customers/presentation/providers/customer_provider.dart:35`
**Issue:** Resets state to AsyncLoading; loadMore's try/finally may overwrite post-refresh state with stale data.
**Repro:** Trigger refresh during loadMore.
**Fix:** Token/version pattern to cancel/ignore loadMore when refresh starts.

### M28 — `customer_list_screen._applyFiltersAndSort` runs O(n log n) per build
**Category:** Quality · **File:** `lib/features/customers/presentation/screens/customer_list_screen.dart:78,200`
**Issue:** Inside build's data branch. Filters page-fetched list; loadMore-appended items may not match filter creating sparse UX.
**Repro:** Heavy customer list.
**Fix:** Memoize via Riverpod-derived provider, or push filter to backend.

### M29 — `customer_list_screen` mock boutique chip + mock unread notif (already noted)
**Category:** Mock · **File:** `lib/features/customers/presentation/screens/customer_list_screen.dart:16,20,258`
**Issue:** Same mocks as home/stats; chip onTap is `() {}` (TODO).
**Fix:** Wire to providers; disable chevron-down until switcher exists.

### M30 — `product_list_screen` mock boutique chip + mock unread notif (same)
**Category:** Mock · **File:** `lib/features/products/presentation/screens/product_list_screen.dart:19,23,240`
**Fix:** Same.

### M31 — `product_list_screen` skeleton during refresh replaces grid (flicker)
**Category:** Bug · **File:** `lib/features/products/presentation/screens/product_list_screen.dart:152`
**Issue:** Pull-to-refresh causes flicker.
**Fix:** Use `isRefreshing`/`valueOrNull`.

### M32 — `order_list_screen` skeleton during refresh replaces list (flicker, lost scroll)
**Category:** Bug · **File:** `lib/features/orders/presentation/screens/order_list_screen.dart:230`
**Fix:** Same.

### M33 — `order_list_screen` `Dismissible.confirmDismiss` plays animation before network resolves
**Category:** Bug · **File:** `lib/features/orders/presentation/screens/order_list_screen.dart:866`
**Issue:** Failed advance shows snackbar but row already animated dismissal.
**Fix:** Inline progress overlay; or custom slidable that holds animation.

### M34 — `order_list_screen` mock boutique chip
**Category:** Mock · **File:** `lib/features/orders/presentation/screens/order_list_screen.dart:14`
**Fix:** Wire.

### M35 — `add_order_screen._adjustQty` silently removes item at qty=0
**Category:** Bug · **File:** `lib/features/orders/presentation/screens/add_order_screen.dart:117`
**Issue:** Stray minus tap deletes line item.
**Fix:** Confirm before removing; or change icon at qty=1.

### M36 — `add_order_screen._searchCustomers` no debounce
**Category:** Bug · **File:** `lib/features/orders/presentation/screens/add_order_screen.dart:80`
**Issue:** Out-of-order responses overwriting newer; high latency.
**Fix:** Debounce ~300ms; cancel previous on new input.

### M37 — `product_picker_sheet._onProductTap` silently no-ops on empty variants
**Category:** Bug · **File:** `lib/features/orders/presentation/sheets/product_picker_sheet.dart:194`
**Issue:** User stares at unresponsive list.
**Fix:** Show "Aucune variante disponible" snackbar.

### M38 — `product_picker_sheet._VariantRow.handlePick` no guard during stock-state loading
**Category:** Bug · **File:** `lib/features/orders/presentation/sheets/product_picker_sheet.dart:573`
**Issue:** Tap during loading can add unsellable item.
**Fix:** Disable tap when `stateAsync.isLoading`.

### M39 — `product_picker_sheet._ProductsView` `late Future` only re-fetches on retry button (no pull-to-refresh)
**Category:** Bug · **File:** `lib/features/orders/presentation/sheets/product_picker_sheet.dart:301`
**Issue:** Stale list; new products created elsewhere don't appear.
**Fix:** Watch a Riverpod provider; or wrap in RefreshIndicator.

### M40 — `order_detail_screen._updateStatus` racy invalidate (stale list display)
**Category:** Bug · **File:** `lib/features/orders/presentation/screens/order_detail_screen.dart:75`
**Issue:** `refresh()` and `invalidate(...)` race; list shows stale status.
**Fix:** Optimistically update list (`replaceOrder`); invalidate only detail.

### M41 — `order_detail_screen` `_orderDetailProvider` is autoDispose (wasteful refetch on quick reopen)
**Category:** Quality · **File:** `lib/features/orders/presentation/screens/order_detail_screen.dart:175`
**Fix:** Drop autoDispose; or piggyback off list's in-memory rows.

### M42 — `order_detail_screen` `_isUpdating`/`_isDeleting` reset on rebuild (duplicate request risk)
**Category:** Quality · **File:** `lib/features/orders/presentation/screens/order_detail_screen.dart:65`
**Fix:** Move flags into notifier or AsyncValue.

### M43 — `order_repository.updateStatus` accepts arbitrary `String` (no enum)
**Category:** Bug · **File:** `lib/features/orders/data/order_repository.dart:91`
**Fix:** Define `OrderStatus` enum.

### M44 — `add_product_screen.addListener(_rebuild)` triggers full setState per keystroke
**Category:** Quality · **File:** `lib/features/products/presentation/screens/add_product_screen.dart:60`
**Issue:** Repaints unrelated sections.
**Fix:** ValueListenableBuilder around scoped widgets.

### M45 — `_ScaleTap` duplicated in 8+ files (TODO(extract))
**Category:** Quality · **File:** `lib/features/orders/presentation/screens/order_list_screen.dart:281` + 7 other files
**Issue:** `DidoScaleTap` already exists in `lib/shared/widgets`.
**Fix:** Replace all `_ScaleTap` with `DidoScaleTap`.

### M46 — `_parseTnd` duplicated across add_product/edit_product/add_order with subtle rounding differences
**Category:** Quality · **File:** `lib/features/products/presentation/screens/add_product_screen.dart:79`
**Fix:** Centralize into `MillimesFormatter.parseTndString`.

### M47 — `mock_stock_repository.restock`/`adjust` null-bang for unseeded variants
**Category:** Bug · **File:** `lib/features/stock/data/mock_stock_repository.dart:103,136`
**Issue:** NoSuchMethodError instead of seeding new state row.
**Fix:** Auto-seed zero StockState.

### M48 — `mock_stock_repository.getLowStockVariants` returns hardcoded fictional entries
**Category:** Mock · **File:** `lib/features/stock/data/mock_stock_repository.dart:236`
**Issue:** "Sac plage paillette", "Foulard soie limited edition" regardless of real boutique state.
**Fix:** Drop fixture rows.

### M49 — `mock_stock_repository.uploadAdjustmentPhoto` returns `https://mock-cdn.dido.local/...`
**Category:** Mock · **File:** `lib/features/stock/data/mock_stock_repository.dart:181`
**Issue:** URL never resolves; future history view shows broken-image.
**Fix:** Return local file path or placeholder data URI.

### M50 — `bundle_components_section` ignores `didUpdateWidget` (stale baseline)
**Category:** Bug · **File:** `lib/features/products/presentation/widgets/bundle_components_section.dart:38`
**Issue:** Parent gates on `_isBundleLoading`, mitigating in practice.
**Fix:** Add `didUpdateWidget` to reseed on identity change.

### M51 — `edit_product_screen._categoryController` is dead state
**Category:** Dead · **File:** `lib/features/products/presentation/screens/edit_product_screen.dart:75`
**Fix:** Remove controller and `freeText` branch.

### M52 — `edit_product_screen` post-save uses `productListProvider.refresh()` (flicker)
**Category:** Bug · **File:** `lib/features/products/presentation/screens/edit_product_screen.dart:309`
**Fix:** `replaceProduct(ProductLean)` on the notifier instead.

### M53 — `edit_product_screen._canSave` doesn't track "form dirty"
**Category:** Bug · **File:** `lib/features/products/presentation/screens/edit_product_screen.dart:222`
**Issue:** Re-tapping Save without changes still PUTs.
**Fix:** Compare to initial values.

### M54 — `add_product_screen` bundle upsert error swallowed
**Category:** Bug · **File:** `lib/features/products/presentation/screens/add_product_screen.dart:152`
**Issue:** Product create succeeds, bundle upsert fails — swallowed in catch; screen pops via listener.
**Fix:** Surface bundle upsert failures via state/SnackBar before allowing pop.

### M55 — `customer_edit_screen._save` doesn't capture context-derived objects (BuildContext after async)
**Category:** Bug · **File:** `lib/features/customers/presentation/screens/customer_edit_screen.dart:69`
**Issue:** Generic error inline banner; backend message dropped.
**Fix:** Surface backend error string; capture navigator before await.

### M56 — `customer_edit_screen._parseDiscountMillimes` magic ×1000 + silent 0 on parse failure (clears discount unintentionally)
**Category:** Quality · **File:** `lib/features/customers/presentation/screens/customer_edit_screen.dart:62`
**Issue:** Empty input → 0 sent → backend clears discount user didn't mean to clear.
**Fix:** Send null when input untouched; require explicit clear.

### M57 — `customer_repository.searchCustomers` returns raw `List<Map<String, dynamic>>`
**Category:** Quality · **File:** `lib/features/customers/data/customer_repository.dart:37`
**Issue:** Consumers in orders feature hand-parse; leaks impl across boundary.
**Fix:** Return typed `List<CustomerLean>` or dedicated `CustomerSearchHit`.

### M58 — `customer_models.CustomerUpdateInput.toJson` omits empty/null fields (cannot CLEAR)
**Category:** Bug · **File:** `lib/features/customers/domain/customer_models.dart:208,230-237`
**Issue:** Users stuck with old value for address/city/etc. — no way to clear.
**Fix:** Use sentinel; or always send field; let backend interpret empty as clear.

### M59 — `boutique_providers.currentBoutiqueProvider` no boutique-id parameter (no switch invalidation plumbing)
**Category:** Security · **File:** `lib/features/boutiques/presentation/boutique_providers.dart:14`
**Issue:** `BoutiqueRepository.list()` exists but no switch endpoint or invalidate plumbing. customerListProvider, ai_studio session, etc. show stale tenant data until autoDispose evicts.
**Repro:** Switch boutique mid-session.
**Fix:** Boutique-switch action that invalidates currentBoutiqueProvider + dependent providers.

### M60 — `edit_boutique_screen._handleSave` no `mounted` check before `navigator.pop`
**Category:** Bug · **File:** `lib/features/boutiques/presentation/screens/edit_boutique_screen.dart:119`
**Issue:** `_isLoading=true` not reset on success path before pop.
**Fix:** Reset on success or wrap navigator.pop in try/finally.

### M61 — `edit_boutique_screen` catch discards backend error message
**Category:** Quality · **File:** `lib/features/boutiques/presentation/screens/edit_boutique_screen.dart:144`
**Fix:** Surface parsed ApiError message.

### M62 — `edit_boutique_screen` color hex parsing unsafe (substring(1) presumes leading #)
**Category:** Bug · **File:** `lib/features/boutiques/presentation/screens/edit_boutique_screen.dart:376`
**Fix:** Safe parser util (try/catch returning null).

### M63 — `ai_studio.overrideAndUpload()` no status guard (stale result on re-show)
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/providers/ai_studio_provider.dart:189`
**Fix:** Guard with `status == gateWarning` before proceeding.

### M64 — `create_post_screen._showQualitySheet` BuildContext used after await
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/screens/create_post_screen.dart:38`
**Fix:** Use ref directly; avoid passing outer context after await.

### M65 — `create_post_screen._pickPhoto` no mounted/disposed guard before notifier call
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/screens/create_post_screen.dart:200`
**Fix:** `if (!mounted) return;` after picker await.

### M66 — `create_post_screen._PrimarySlot/_SecondarySlots` onRemove callbacks are no-op closures
**Category:** Quality · **File:** `lib/features/ai_studio/presentation/screens/create_post_screen.dart:120`
**Issue:** Comment says "provider has no per-photo delete". UI shows X but pressing does nothing.
**Fix:** Hide the X icon when onRemove is no-op, or implement `removePhoto` in notifier.

### M67 — `photo_pipeline.recompressed` not validated for empty (passes empty buffer)
**Category:** Bug · **File:** `lib/features/ai_studio/data/photo_pipeline.dart:71`
**Fix:** Validate non-empty; throw `PhotoPipelineException`.

### M68 — `ai_studio_repository` getQuotaStatus/getSessionState use hardcoded paths instead of ApiEndpoints
**Category:** Quality · **File:** `lib/features/ai_studio/data/ai_studio_repository.dart:131,146`
**Fix:** Add to ApiEndpoints.

### M69 — `captions_screen._generate` sets `_hasGenerated=true` even on error (hides form)
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/screens/captions_screen.dart:45`
**Fix:** Only set when `state.captionsResult != null`.

### M70 — `captions_screen` displays generic captions error for analyze-source error
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/screens/captions_screen.dart:193`
**Issue:** User sees captions error for analyze failure they don't understand.
**Fix:** Track per-feature error.

### M71 — `captions_screen._ErrorBanner` ignores its `message` parameter (always "Something went wrong")
**Category:** Quality · **File:** `lib/features/ai_studio/presentation/screens/captions_screen.dart:662`
**Fix:** Use `message` field or remove parameter.

### M72 — `analysis_result_screen._LowConfidenceWarning.onRetake` doesn't reset state (re-pushes immediately)
**Category:** Bug · **File:** `lib/features/ai_studio/presentation/screens/analysis_result_screen.dart:65`
**Issue:** Listener on create-post re-fires; user cannot actually retake without explicit start over.
**Fix:** Trigger abandon-or-reset before popping.

### M73 — `analysis_result_screen` "Enhance photo" button shows "Enhance coming in next step" (TODO stub shipped)
**Category:** Mock · **File:** `lib/features/ai_studio/presentation/screens/analysis_result_screen.dart:251`
**Fix:** Hide/disable button until implemented.

### M74 — `quality_gate_result.dart` enum `toooBright` (typo, 3 o's) ships to backend
**Category:** Bug · **File:** `lib/features/ai_studio/data/quality_gate_result.dart:54`
**Issue:** Serialized via `.name` to backend; analytics/queries expecting `tooBright` won't match.
**Fix:** Rename to `tooBright`; coordinate with backend.

### M75 — `goal_card.dart` `progressLabel` falls into "clients" branch for any unknown goalType (silent miscat)
**Category:** Bug · **File:** `lib/features/goals/presentation/widgets/goal_card.dart:32-34`
**Fix:** Switch on `goal.goalType` explicitly with empty default.

### M76 — `goal_models.kind`/`goalType` are plain `String` (typo silently 400s)
**Category:** Quality · **File:** `lib/features/goals/domain/goal_models.dart:9-12`
**Fix:** Promote to enums (`@JsonEnum`).

### M77 — `goal_repository.getActiveGoal` partial-shape handling fragile
**Category:** Bug · **File:** `lib/features/goals/data/goal_repository.dart:30-35`
**Issue:** 200 with `{}` → `GoalWithProgress.fromJson` throws (required fields).
**Fix:** Validate JSON shape before parsing; treat empty object as null.

### M78 — `create_goal_sheet._submit` substring-matching on error message for conflict detection
**Category:** Bug · **File:** `lib/features/goals/presentation/sheets/create_goal_sheet.dart:51-108`
**Issue:** Fragile on localization changes.
**Fix:** Throw typed `ConflictException`.

### M79 — `stats_screen._refresh` doesn't await invalidation (RefreshIndicator spinner snaps back early)
**Category:** Quality · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:155-158`
**Fix:** `await Future.wait([ref.refresh(...).future, ...])`.

### M80 — `stats_screen` summary error replaces entire screen (no per-card retry)
**Category:** Bug · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:152-154`
**Fix:** Move loading/error to per-card AsyncValue handling.

### M81 — `stats_screen._ErrorState` retry button no debounce (race on rapid taps)
**Category:** Bug · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:90-96,154`
**Fix:** Disable button while refresh in flight.

### M82 — `stats_screen._BoutiqueChip` and `_UserAvatar` duplicated verbatim from home_screen
**Category:** Quality · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:209-309`
**Fix:** Extract to shared widgets.

### M83 — `stats_screen._ScaleTap` duplicated from home_screen (TODO(extract))
**Category:** Quality · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:1757-1797`
**Fix:** Use shared `DidoScaleTap`.

### M84 — `stats_screen._showSoonSnack` for "Voir détail" link on `_StockValueCard` (non-functional)
**Category:** Quality · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:1748-1752`
**Fix:** Hide link or wire it.

### M85 — `home_screen` inert `_BoutiqueChip.onTap`/`_AttentionStrip.onTap` (UI affords interaction with no effect)
**Category:** Quality · **File:** `lib/features/profit/presentation/screens/home_screen.dart:208-209,313-316`
**Fix:** Remove onTap or implement.

### M86 — `stats_screen` inert `_BoutiqueChip.onTap`
**Category:** Quality · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:216-218`
**Fix:** Same.

### M87 — `home_screen` `_mockHasUnreadNotifs=true` always shows red dot + no Semantics label
**Category:** Quality · **File:** `lib/features/profit/presentation/screens/home_screen.dart:281-294`
**Fix:** Wire to notifications provider; add Semantics(label: 'Notifications non lues').

### M88 — `stats_screen._bestDayProvider` calls `DioClient.getInstance()` directly (bypasses ErrorHandler)
**Category:** Quality · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:30-39`
**Issue:** DioException bubbles raw to UI; no Sentry breadcrumb / domain mapping.
**Fix:** Add `getBestDay(period)` to `ProfitRepository`; wrap in try/catch + ErrorHandler.handle.

### M89 — `stats_screen._granularityLabel` returns empty for unknown granularities (silently disappears)
**Category:** Quality · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:62-65`
**Fix:** Return `granularity` as fallback or make it an enum.

### M90 — `stats_screen` slicing `trend.dataPoints.sublist(length-30)` silently drops earlier data
**Category:** Bug · **File:** `lib/features/stats/presentation/screens/stats_screen.dart:590-593`
**Fix:** Tell user, or implement horizontal scroll/zoom.

### M91 — `dashboard_models.dart` numeric fields cast as int (will explode when wired)
**Category:** Bug · **File:** `lib/features/profit/domain/dashboard_models.dart:14-19,39-47,59-65`
**Fix:** `(json['x'] as num?)?.toInt() ?? 0`.

### M92 — `selectedPeriodProvider` defined but unused (stats keeps `_period` in widget state)
**Category:** Dead · **File:** `lib/features/profit/presentation/providers/profit_provider.dart:9-10`
**Fix:** Delete or refactor StatsScreen to use it.

### M93 — `dashboard_repository.getDashboard` has no callers (only consumer is the unused dashboardProvider)
**Category:** Dead · **File:** `lib/features/profit/data/dashboard_repository.dart:1-16`
**Fix:** Delete with dashboardProvider.

### M94 — `dashboard_models.dart` exports unused outside their own file
**Category:** Dead · **File:** `lib/features/profit/domain/dashboard_models.dart:1-85`
**Fix:** Delete with dashboardProvider chain.

### M95 — `lib/features/insights/` is empty scaffolding
**Category:** Dead · **File:** `lib/features/insights/{data,domain,presentation}`
**Issue:** Pure empty directories; no code, no .gitkeep.
**Fix:** Implement or delete.

---

## LOW

### L1 — `pretty_dio_logger`, `google_fonts`, `json_annotation`, `riverpod_annotation` listed in pubspec but unused
**File:** `pubspec.yaml`
**Issue:** 4 packages add bundle size; codegen never run.
**Fix:** Remove from pubspec.

### L2 — Generated codegen tooling (`freezed`, `json_serializable`, `riverpod_generator`, `build_runner`) installed but unused
**File:** `pubspec.yaml`
**Issue:** No `*.g.dart` or `*.freezed.dart` files exist (verify with `find lib -name "*.g.dart"`).
**Fix:** Either run codegen, or remove dev_dependencies.

### L3 — 53 `TODO`/`FIXME` comments in `lib/`
**File:** various
**Issue:** Many are `TODO(extract)` markers indicating dead refactors.
**Fix:** Address or convert to issue tracker entries.

### L4 — `home_screen` `_TileGrid` ConsumerWidget despite only one Riverpod tile
**File:** `lib/features/profit/presentation/screens/home_screen.dart:371-421`
**Fix:** Split consuming tile into its own widget so the rest can be const.

### L5 — `home_screen.userAsync.maybeWhen` falls back to literal 'M' (wrong initial briefly)
**File:** `lib/features/profit/presentation/screens/home_screen.dart:80-84,166-180`
**Fix:** SizedBox until `userAsync.hasValue`.

### L6 — `home_screen` widgets build constant Padding/EdgeInsets per build (could be const)
**File:** `lib/features/profit/presentation/screens/home_screen.dart:444-503,615-637`
**Fix:** Add `const` to leaf widgets.

### L7 — `home_screen.order.name[0].toUpperCase()` breaks on multi-byte graphemes
**File:** `lib/features/profit/presentation/screens/home_screen.dart:563`
**Fix:** Use `characters.first.toUpperCase()` from `package:characters`.

### L8 — Same `name[0]` issue in `_UserAvatar` of home_screen and stats_screen
**File:** `home_screen.dart:80-84` + `stats_screen.dart:107-111`
**Fix:** Same; share helper.

### L9 — `home_screen` `final aspect = screenWidth < 380 ? 1.4 : 1.55` magic threshold
**File:** `lib/features/profit/presentation/screens/home_screen.dart:374-377`
**Fix:** LayoutBuilder for width AND height.

### L10 — `stats_screen._CardEmpty` reused for both error and empty (user can't tell)
**File:** `lib/features/stats/presentation/screens/stats_screen.dart:619-622,776-778`
**Fix:** Differentiate empty (neutral icon) vs error (warning + retry).

### L11 — `stats_screen` `.shimmer(...).repeat()` indefinite without RepaintBoundary (perf)
**File:** `lib/features/stats/presentation/screens/stats_screen.dart:1135-1138`
**Fix:** Wrap each shimmer in RepaintBoundary.

### L12 — `stats_screen` chart tooltips use `c.fg1` background (invisible against bar in dark theme)
**File:** `lib/features/stats/presentation/screens/stats_screen.dart:680-695,855-877`
**Fix:** Dedicated tooltip surface color.

### L13 — `stats_screen` charts have no semantic description (screen reader can't perceive)
**File:** `lib/features/stats/presentation/screens/stats_screen.dart:653-717,795-901`
**Fix:** Wrap with `Semantics(label: 'Évolution du chiffre d'affaires …')`.

### L14 — `_DashboardTile` no Semantics labels
**File:** `lib/features/profit/presentation/screens/home_screen.dart:438-503`
**Fix:** Wrap in Semantics.

### L15 — `goal_card.LinearProgressIndicator` no semanticsLabel
**File:** `lib/features/goals/presentation/widgets/goal_card.dart:60-68`
**Fix:** `semanticsLabel: 'Progression objectif'`, `semanticsValue: '${(progress*100).toInt()}%'`.

### L16 — `stats_screen._BreakdownBlock` builds derived strings per build (no memoization)
**File:** `lib/features/stats/presentation/screens/stats_screen.dart:1607`
**Fix:** Cache derived strings.

### L17 — `stats_screen._OffSaleAndShrinkageSection` asymmetric query params for shrinkage links
**File:** `lib/features/stats/presentation/screens/stats_screen.dart:1547-1568`
**Fix:** Use named query parameters consistently (?tab=0/?tab=1).

### L18 — `profit_models.TrendDataPoint.date` is raw String (locale parsing surprises)
**File:** `lib/features/profit/domain/profit_models.dart:104-127`
**Fix:** Type as DateTime with explicit `DateTime.parse(...).toUtc()`.

### L19 — `profit_repository.period` is free-form String (typo not caught at compile time)
**File:** `lib/features/profit/data/profit_repository.dart:9,23,41`
**Fix:** Promote to `enum ProfitPeriod`.

### L20 — `goal_card.NoBoutiqueCard.context.go('/onboarding')` could drop user back into onboarding
**File:** `lib/features/goals/presentation/widgets/goal_card.dart:170-196`
**Fix:** Add Semantics; ensure parent screen is sole renderer when currentBoutique=null.

### L21 — `create_goal_sheet` TextFormField number input has no FilteringTextInputFormatter
**File:** `lib/features/goals/presentation/sheets/create_goal_sheet.dart:198-208`
**Issue:** Hardware keyboard paste of "1500.5" fails parse with generic message.
**Fix:** `FilteringTextInputFormatter.digitsOnly`.

### L22 — `CreateGoalSheet.show(BuildContext, WidgetRef)` accepts unused `ref`
**File:** `lib/features/goals/presentation/sheets/create_goal_sheet.dart:23-30`
**Fix:** Drop param.

### L23 — `goal_card.dart` magic-string map duplicated with `create_goal_sheet.dart` (two French-label copies)
**File:** `lib/features/goals/presentation/widgets/goal_card.dart:10-15`
**Fix:** Extract one mapping, or use a domain enum with .label.

### L24 — `home_screen` cross-feature import of `stock_provider` (architectural leak)
**File:** `lib/features/profit/presentation/screens/home_screen.dart:8`
**Fix:** Fold into canonical `dashboardProvider`.

### L25 — `stats_screen` imports profit + stock providers + widgets (further bloat risk)
**File:** `lib/features/stats/presentation/screens/stats_screen.dart:14-19`
**Fix:** Promote stats to a composition layer with barrel files.

### L26 — `main.dart` ProviderScope has no `overrides` (testability gap)
**File:** `lib/main.dart:36`
**Fix:** Accept optional `overrides` param.

### L27 — `main.dart` `MaterialApp.router` rebuild on themeMode change (wasteful)
**File:** `lib/main.dart:39-75`
**Fix:** Split themeMode into smaller widget.

### L28 — `main.dart` deep-link service init never re-runs (idempotence assumed)
**File:** `lib/main.dart:39-53`
**Fix:** Audit `DeepLinkService.initialize` for idempotence.

### L29 — `main.dart` Sentry navigator observer attached only inside routerProvider (raw Navigator pushes skip)
**File:** `lib/main.dart:60-73`
**Fix:** Add app-level observers.

### L30 — `userNameProvider` appears unused (zero callsites)
**File:** `lib/shared/providers/user_name_provider.dart:1-12`
**Fix:** Delete the file.

### L31 — `lib/core/utils/french_plural.dart` may have zero callsites
**File:** `lib/core/utils/french_plural.dart:7-8`
**Fix:** Verify; delete if dead.

### L32 — `lib/core/api/api_endpoints.dart` `imageUpload` legacy endpoint comment
**File:** `lib/core/api/api_endpoints.dart:23-25`
**Fix:** Plan migration; remove.

### L33 — `lib/core/theme/app_theme.dart` registers deprecated AppColors aliases
**File:** `lib/core/theme/app_theme.dart:90-96,203-209`
**Fix:** Migrate to v1.1 instances; remove legacy.

### L34 — `onboarding_screen._StepWelcome.onSkip` invalidates then navigates (stale redirect)
**File:** `lib/features/onboarding/presentation/screens/onboarding_screen.dart:130-133`
**Fix:** Don't invalidate; just navigate.

### L35 — `verify_email_screen.dart` and `verify_otp_screen.dart` hardcoded French strings
**File:** `lib/features/auth/presentation/screens/verify_email_screen.dart:50,60` + verify_otp_screen.dart:56
**Fix:** Move to ARB.

### L36 — `onboarding_success_screen.Timer(1200ms)` falls through if user system-backs
**File:** `lib/features/onboarding/presentation/screens/onboarding_success_screen.dart:32-34`
**Fix:** Add explicit "Continuer" CTA.

### L37 — `auth_interceptor._clearTokens` lists keys inline (drift with `AuthRepository.logout`)
**File:** `lib/core/api/auth_interceptor.dart:97-108`
**Fix:** Extract single helper `clearAllAuthKeys(storage)`.

### L38 — `login_screen.dart` email validation `!v.contains('@')` lax
**File:** `lib/features/auth/presentation/screens/login_screen.dart:103`
**Fix:** Use real regex.

### L39 — `register_screen.dart` validation: same lax email + 8-char password (login uses 6)
**File:** `lib/features/auth/presentation/screens/register_screen.dart:119`
**Fix:** Standardize via shared validator file.

### L40 — `login_screen._submit` doesn't unfocus before navigating (keyboard layout jump)
**File:** `lib/features/auth/presentation/screens/login_screen.dart:33-38`
**Fix:** `FocusScope.of(context).unfocus()`.

### L41 — `auth_repository.resendForgotPasswordOtp` thin wrapper over `forgotPassword` (duplicate)
**File:** `lib/features/auth/data/auth_repository.dart:171-185`
**Fix:** Inline at call site.

### L42 — `_isRefreshing` skip is acknowledged in main audit; subtle: `_clearTokens` may run while refresh in flight
**File:** `lib/core/api/auth_interceptor.dart` (covered by H1)

### L43 — `auth_repository._storage` static const inline — duplicated in 4+ files (option drift)
**File:** `lib/features/auth/data/auth_repository.dart:9-12` (covered by M20)

### L44 — `customer_detail_screen.dart` "Appeler" copies to clipboard instead of dialing
**File:** `lib/features/customers/presentation/screens/customer_detail_screen.dart:359`
**Fix:** Use `url_launcher` with `tel:`.

### L45 — `customer_detail_screen.dart` hardcoded French strings
**File:** `lib/features/customers/presentation/screens/customer_detail_screen.dart:42`
**Fix:** i18n.

### L46 — `customer_list_screen.dart` hardcoded French strings
**File:** `lib/features/customers/presentation/screens/customer_list_screen.dart:33`
**Fix:** i18n.

### L47 — `customer_edit_screen.dart` French error string
**File:** `lib/features/customers/presentation/screens/customer_edit_screen.dart:104`
**Fix:** i18n.

### L48 — `boutique_models.archivedAt` declared but unused in scope
**File:** `lib/features/boutiques/domain/boutique_models.dart:8`
**Fix:** Consume in queries (filter list to !archived) or remove.

### L49 — `ai_studio_provider._repo` getter calls `ref.read` from many methods (stale on rebuild)
**File:** `lib/features/ai_studio/presentation/providers/ai_studio_provider.dart:99`
**Fix:** Cache once in build() or inject via constructor.

### L50 — `ai_studio_provider.AiStudioStatus.pickingPhoto` is dead enum value
**File:** `lib/features/ai_studio/presentation/providers/ai_studio_provider.dart:14`
**Fix:** Remove `pickingPhoto`.

### L51 — `ai_studio_hub_screen._formatRelativeTime` is dead alongside its host file
**File:** `lib/features/ai_studio/presentation/screens/ai_studio_hub_screen.dart:334` (covered by C9)

### L52 — `create_post_screen` step indicator magic numbers couple UI to provider's photo cap
**File:** `lib/features/ai_studio/presentation/screens/create_post_screen.dart:81`
**Fix:** Extract max-photos const.

### L53 — `quality_gate_checker._composite` redundant condition (tautological)
**File:** `lib/features/ai_studio/data/quality_gate_checker.dart:137`
**Fix:** Simplify to `softReasons.contains(QualityReason.blurry)`.

### L54 — `photo_pipeline.copyResize` height/width `(decoded.width * scale).round()` no min-1px
**File:** `lib/features/ai_studio/data/photo_pipeline.dart:124`
**Fix:** `.clamp(1, ...)`.

### L55 — `ai_analysis_models.fromJson` confidence parse can throw on int value
**File:** `lib/features/ai_studio/domain/ai_studio_models.dart:122`
**Fix:** Defensive parse.

### L56 — `create_post_screen` custom `DottedBorderBox` + `_DashedBorderPainter` (60+ lines reinvented)
**File:** `lib/features/ai_studio/presentation/screens/create_post_screen.dart:317`
**Fix:** Extract or use existing dashed border lib.

### L57 — `product_history_tab._showCsvSnack` "Bientôt disponible" stub
**File:** `lib/features/products/presentation/widgets/product_history_tab.dart:91`
**Fix:** Hide button.

### L58 — `dead_stock_list_screen` `Promouvoir`/`Solder` actions are stubs
**File:** `lib/features/stock/presentation/screens/dead_stock_list_screen.dart:149`
**Fix:** Hide buttons until features land.

### L59 — `shrinkage_screen` CSV export buttons stubs
**File:** `lib/features/stock/presentation/screens/shrinkage_screen.dart:32`
**Fix:** Hide or implement.

### L60 — `product_stock_tab` hardcoded "Seuil d'alerte : par défaut" (never reads real threshold)
**File:** `lib/features/products/presentation/widgets/product_stock_tab.dart:163`
**Fix:** Render `variant.effectiveLowStockThreshold`.

### L61 — `product_history_tab._groupByDate` uses local `today` vs UTC `createdAt` (wrong bucket)
**File:** `lib/features/products/presentation/widgets/product_history_tab.dart:284`
**Fix:** Compare on `m.createdAt.toLocal()`.

### L62 — `product_models.effectiveLowStockThreshold` hardcoded magic 3 (never wired)
**File:** `lib/features/products/domain/product_models.dart:99`
**Fix:** Pass settings into consumer.

### L63 — `product_provider.productDetailProvider` uses `read` not `watch` (tenant changes don't propagate)
**File:** `lib/features/products/presentation/providers/product_provider.dart:74`
**Fix:** `ref.watch(productRepositoryProvider)`.

### L64 — `order_provider._fetch` uses `read` not `watch` (same issue)
**File:** `lib/features/orders/presentation/providers/order_provider.dart:28`
**Fix:** `ref.watch`.

### L65 — `product_picker_sheet._hasRealStockData` heuristic obscures true zero stock on real backend
**File:** `lib/features/orders/presentation/sheets/product_picker_sheet.dart:14`
**Fix:** Use sentinel (nullable timestamp).

### L66 — `real_stock_repository._dio`/`_boutiqueId` cached + non-autoDispose (stale on boutique switch)
**File:** `lib/features/stock/data/real_stock_repository.dart:36`
**Fix:** `ref.watch(currentBoutiqueProvider)`.

### L67 — `stock_settings_screen` `Navigator.pop` after save loses snackbar
**File:** `lib/features/stock/presentation/screens/stock_settings_screen.dart:78`
**Fix:** Show snack on parent route, then pop.

### L68 — `restock_sheet.dart` default qty hardcoded "10"
**File:** `lib/features/stock/presentation/sheets/restock_sheet.dart:66`
**Fix:** Default to "1" or empty.

### L69 — `add_order_screen._parseTnd` no range validation (overflow on 9e18)
**File:** `lib/features/orders/presentation/screens/add_order_screen.dart:36`
**Fix:** Clamp to reasonable max.

### L70 — `add_order_screen.adSpend: 0` hardcoded (no UI for it)
**File:** `lib/features/orders/presentation/screens/add_order_screen.dart:155`
**Fix:** Remove from notifier until UI ships.

### L71 — `bundle_components_section._BundleAvailability` magic `1 << 30` sentinel
**File:** `lib/features/products/presentation/widgets/bundle_components_section.dart:212`
**Fix:** Use nullable int with explicit check.

### L72 — `adjust_stock_sheet` and `restock_sheet` use `Random()` not `Random.secure()` for idempotency keys
**File:** `lib/features/stock/presentation/sheets/adjust_stock_sheet.dart:283` + `restock_sheet.dart:223`
**Fix:** `Random.secure()` or UUID v4.

### L73 — `stats_screen` discards AsyncValue error/stack in error builder (lost Sentry signal)
**File:** `lib/features/stats/presentation/screens/stats_screen.dart:152-153`
**Fix:** `Sentry.captureException` in error builder.

### L74 — `profit_provider` autoDispose families per-period waste (no .keepAlive)
**File:** `lib/features/profit/presentation/providers/profit_provider.dart:13-28`
**Fix:** Selective `.keepAlive` or short cache window.

### L75 — `stats_screen` for-loop builds Padding+Container divider per iteration
**File:** `lib/features/stats/presentation/screens/stats_screen.dart:945-952`
**Fix:** Extract divider to const widget.

### L76 — `stats_screen` import `dio_client` only used for `_bestDayProvider` (dead after refactor)
**File:** `lib/features/stats/presentation/screens/stats_screen.dart:8`
**Fix:** Refactor + drop import.

### L77 — `auth_interceptor` `_clearTokens` keys list mirror with `AuthRepository.logout` (drift risk; covered by H4)

### L78 — `product_detail_screen` imports `cached_network_image` and `flutter_animate` inline (inconsistent)
**File:** `lib/features/products/presentation/screens/product_detail_screen.dart:1`
**Fix:** Promote `DidoProductImage` shared widget.

---

## Appendix A — Methodology, scope coverage, what was NOT audited

**Files read:** 158 Dart files across `lib/{main,router,core,features,shared,l10n}` + `pubspec.yaml` + `dart_defines/dev.json` + iOS `Runner/Info.plist` + Android `app/src/main/AndroidManifest.xml` + 7 prior audit reports.

**Static checks run:** `flutter analyze` (clean). Did NOT run widget tests (`flutter test`); only inspected `test/` exists with limited coverage.

**Out of scope:**
- Native iOS/Android source (Swift/Kotlin/ObjC files in `ios/Runner/`, `android/app/`)
- Generated build artifacts (`build/`, `.dart_tool/`)
- Internationalization beyond `lib/l10n/app_fr.arb` audit

**Confidence:**
- "Static: read the file" findings are direct code reads.
- Race-condition findings without runtime repro are theoretical and may be hard to trigger in practice.
- Some findings (e.g., dead-code claims) verified via `grep -rn`; some inferred from agent context window limits.

**Already-fixed since prior audits (DO NOT re-flag):**
- iOS `Info.plist` HAS NSCameraUsageDescription / NSPhotoLibraryUsageDescription / NSPhotoLibraryAddUsageDescription
- Android `AndroidManifest.xml` HAS INTERNET / CAMERA / READ_MEDIA_IMAGES permissions

**Already-known baseline carried over from prior audits:**
- DioClient is plain global singleton, not Riverpod-injected (won't fix in v1)
- Mixed state-management style (legacy StateNotifier in some auth places, modern Notifier elsewhere) — gradually being migrated

## Appendix B — Recommended fix order

1. **Stop the bleeding (1-2 days):** C1 (deleteAll on cold start), C2 (hardcoded localhost), C5 (mock stock default), C7 (logout leaks), C8 (PostHog consent), C6 (committed secrets — rotate keys).
2. **Mock data removal (2-3 days):** C3-C4 (home/stats hardcoded mocks), H53-H56 (home FAB/tiles/recent orders), H22 (Privacy/ToS), C9+H29 (dead AiStudioHubScreen + dashboardProvider).
3. **Auth correctness (2 days):** H1 (refresh queue), H2-H3 (ErrorHandler propagation), H4-H5 (token persistence), H6-H7 (OTP double-fire), H8-H10 (state copyWith).
4. **AI session correctness (2-3 days):** H30-H35 (AiStudio race + state), M63-M73 (capture sheet, error banner, retake, enhance), M74 (toooBright typo).
5. **Stock + product flows (2 days):** H40-H43 (bundle wipe, pop-before-write, sheet pop), H44-H45 (real_stock productId/variantId), H46-H48 (order address/status/date), H39 (setState during build).
6. **Goals UI wire-up or removal (1 day):** H27-H28 (goal_card + CreateGoalSheet orphans), H52 (TND/millimes confusion).
7. **Localization push (1-2 weeks):** H23-H24 (ARB completion).

---

End of report.
