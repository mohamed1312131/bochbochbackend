/*
  Warnings:

  - You are about to drop the column `createdAt` on the `ad_campaigns` table. All the data in the column will be lost.
  - You are about to drop the column `endDate` on the `ad_campaigns` table. All the data in the column will be lost.
  - You are about to drop the column `startDate` on the `ad_campaigns` table. All the data in the column will be lost.
  - You are about to drop the column `totalSpend` on the `ad_campaigns` table. All the data in the column will be lost.
  - You are about to drop the column `updatedAt` on the `ad_campaigns` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `ad_campaigns` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `finalUsedText` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `generationTimeMs` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `productId` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `promptSnapshot` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `promptVersion` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `rawResponse` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `selectedOutput` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `tokensUsed` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `wasEdited` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `wasUsed` on the `ai_generations` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `attribute_definitions` table. All the data in the column will be lost.
  - You are about to drop the column `displayOrder` on the `attribute_definitions` table. All the data in the column will be lost.
  - You are about to drop the column `isRequired` on the `attribute_definitions` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `attribute_definitions` table. All the data in the column will be lost.
  - You are about to drop the column `avgCaptionLength` on the `brand_voice_profiles` table. All the data in the column will be lost.
  - You are about to drop the column `emojiFrequency` on the `brand_voice_profiles` table. All the data in the column will be lost.
  - You are about to drop the column `languageMix` on the `brand_voice_profiles` table. All the data in the column will be lost.
  - You are about to drop the column `samplePosts` on the `brand_voice_profiles` table. All the data in the column will be lost.
  - You are about to drop the column `updatedAt` on the `brand_voice_profiles` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `brand_voice_profiles` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `customers` table. All the data in the column will be lost.
  - You are about to drop the column `deletedAt` on the `customers` table. All the data in the column will be lost.
  - You are about to drop the column `segmentUpdatedAt` on the `customers` table. All the data in the column will be lost.
  - You are about to drop the column `updatedAt` on the `customers` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `customers` table. All the data in the column will be lost.
  - You are about to drop the column `appVersion` on the `device_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `device_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `deviceFingerprint` on the `device_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `fcmToken` on the `device_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `isActive` on the `device_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `lastRefreshedAt` on the `device_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `device_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `invoices` table. All the data in the column will be lost.
  - You are about to drop the column `invoiceNumber` on the `invoices` table. All the data in the column will be lost.
  - You are about to drop the column `issuedAt` on the `invoices` table. All the data in the column will be lost.
  - You are about to drop the column `orderId` on the `invoices` table. All the data in the column will be lost.
  - You are about to drop the column `pdfStatus` on the `invoices` table. All the data in the column will be lost.
  - You are about to drop the column `pdfUrl` on the `invoices` table. All the data in the column will be lost.
  - You are about to drop the column `entityId` on the `notification_cooldowns` table. All the data in the column will be lost.
  - You are about to drop the column `lastSentAt` on the `notification_cooldowns` table. All the data in the column will be lost.
  - You are about to drop the column `notificationType` on the `notification_cooldowns` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `notification_cooldowns` table. All the data in the column will be lost.
  - You are about to drop the column `aiTipsPush` on the `notification_preferences` table. All the data in the column will be lost.
  - You are about to drop the column `engagementPush` on the `notification_preferences` table. All the data in the column will be lost.
  - You are about to drop the column `lowStockPush` on the `notification_preferences` table. All the data in the column will be lost.
  - You are about to drop the column `lowStockThreshold` on the `notification_preferences` table. All the data in the column will be lost.
  - You are about to drop the column `orderPush` on the `notification_preferences` table. All the data in the column will be lost.
  - You are about to drop the column `quietHoursEnd` on the `notification_preferences` table. All the data in the column will be lost.
  - You are about to drop the column `quietHoursStart` on the `notification_preferences` table. All the data in the column will be lost.
  - You are about to drop the column `updatedAt` on the `notification_preferences` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `notification_preferences` table. All the data in the column will be lost.
  - You are about to drop the column `weeklyEmail` on the `notification_preferences` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `notifications` table. All the data in the column will be lost.
  - You are about to drop the column `readAt` on the `notifications` table. All the data in the column will be lost.
  - You are about to drop the column `sentAt` on the `notifications` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `notifications` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `orderId` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `productId` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `productName` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `returnedQuantity` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `unitCost` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `unitPrice` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `variantAttributes` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `variantId` on the `order_items` table. All the data in the column will be lost.
  - You are about to drop the column `adCampaignId` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `customerId` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `deletedAt` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `shippingCost` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `totalCost` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `totalRevenue` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `updatedAt` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `codeHash` on the `otp_codes` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `otp_codes` table. All the data in the column will be lost.
  - You are about to drop the column `expiresAt` on the `otp_codes` table. All the data in the column will be lost.
  - You are about to drop the column `usedAt` on the `otp_codes` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `otp_codes` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `payment_webhook_events` table. All the data in the column will be lost.
  - You are about to drop the column `processedAt` on the `payment_webhook_events` table. All the data in the column will be lost.
  - You are about to drop the column `providerEventId` on the `payment_webhook_events` table. All the data in the column will be lost.
  - You are about to drop the column `signatureValid` on the `payment_webhook_events` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `payments` table. All the data in the column will be lost.
  - You are about to drop the column `paidAt` on the `payments` table. All the data in the column will be lost.
  - You are about to drop the column `providerReference` on the `payments` table. All the data in the column will be lost.
  - You are about to drop the column `subscriptionId` on the `payments` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `payments` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `processed_images` table. All the data in the column will be lost.
  - You are about to drop the column `originalPublicId` on the `processed_images` table. All the data in the column will be lost.
  - You are about to drop the column `processedPublicId` on the `processed_images` table. All the data in the column will be lost.
  - You are about to drop the column `productId` on the `processed_images` table. All the data in the column will be lost.
  - You are about to drop the column `resultUrl` on the `processed_images` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `processed_images` table. All the data in the column will be lost.
  - You are about to drop the column `altText` on the `product_images` table. All the data in the column will be lost.
  - You are about to drop the column `cloudinaryPublicId` on the `product_images` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `product_images` table. All the data in the column will be lost.
  - You are about to drop the column `displayOrder` on the `product_images` table. All the data in the column will be lost.
  - You are about to drop the column `isPrimary` on the `product_images` table. All the data in the column will be lost.
  - You are about to drop the column `productId` on the `product_images` table. All the data in the column will be lost.
  - You are about to drop the column `costPrice` on the `product_variants` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `product_variants` table. All the data in the column will be lost.
  - You are about to drop the column `deletedAt` on the `product_variants` table. All the data in the column will be lost.
  - You are about to drop the column `imageId` on the `product_variants` table. All the data in the column will be lost.
  - You are about to drop the column `isActive` on the `product_variants` table. All the data in the column will be lost.
  - You are about to drop the column `productId` on the `product_variants` table. All the data in the column will be lost.
  - You are about to drop the column `sellPrice` on the `product_variants` table. All the data in the column will be lost.
  - You are about to drop the column `stockQuantity` on the `product_variants` table. All the data in the column will be lost.
  - You are about to drop the column `updatedAt` on the `product_variants` table. All the data in the column will be lost.
  - You are about to drop the column `baseCostPrice` on the `products` table. All the data in the column will be lost.
  - You are about to drop the column `baseSellPrice` on the `products` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `products` table. All the data in the column will be lost.
  - You are about to drop the column `deletedAt` on the `products` table. All the data in the column will be lost.
  - You are about to drop the column `isActive` on the `products` table. All the data in the column will be lost.
  - You are about to drop the column `updatedAt` on the `products` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `products` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `refresh_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `expiresAt` on the `refresh_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `familyId` on the `refresh_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `revokedAt` on the `refresh_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `revokedReason` on the `refresh_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `tokenHash` on the `refresh_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `usedAt` on the `refresh_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `refresh_tokens` table. All the data in the column will be lost.
  - You are about to drop the column `approvedAt` on the `returns` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `returns` table. All the data in the column will be lost.
  - You are about to drop the column `orderId` on the `returns` table. All the data in the column will be lost.
  - You are about to drop the column `orderItemId` on the `returns` table. All the data in the column will be lost.
  - You are about to drop the column `quantityReturned` on the `returns` table. All the data in the column will be lost.
  - You are about to drop the column `refundAmount` on the `returns` table. All the data in the column will be lost.
  - You are about to drop the column `updatedAt` on the `returns` table. All the data in the column will be lost.
  - You are about to drop the column `isActive` on the `stock_alert_settings` table. All the data in the column will be lost.
  - You are about to drop the column `productId` on the `stock_alert_settings` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `stock_alert_settings` table. All the data in the column will be lost.
  - You are about to drop the column `variantId` on the `stock_alert_settings` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `subscriptions` table. All the data in the column will be lost.
  - You are about to drop the column `currentPeriodEnd` on the `subscriptions` table. All the data in the column will be lost.
  - You are about to drop the column `currentPeriodStart` on the `subscriptions` table. All the data in the column will be lost.
  - You are about to drop the column `paymentProvider` on the `subscriptions` table. All the data in the column will be lost.
  - You are about to drop the column `updatedAt` on the `subscriptions` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `subscriptions` table. All the data in the column will be lost.
  - You are about to drop the column `accountStatus` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `adminSecretHash` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `deletedAt` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `emailVerified` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `fullName` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `googleId` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `gracePeriodEndsAt` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `isAdmin` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `languagePreference` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `passwordHash` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `phoneVerified` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `subscriptionTier` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `trialEndsAt` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `updatedAt` on the `users` table. All the data in the column will be lost.
  - You are about to drop the column `attributeDefinitionId` on the `variant_attribute_values` table. All the data in the column will be lost.
  - You are about to drop the column `variantId` on the `variant_attribute_values` table. All the data in the column will be lost.
  - You are about to drop the column `aiRecommendations` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `bestProductId` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `computeStatus` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `createdAt` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `emailOpened` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `emailSentAt` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `grossRevenue` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `netRevenue` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `orderCount` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `prevWeekRevenue` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `realProfit` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `returnCount` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `userId` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `weekEnd` on the `weekly_summaries` table. All the data in the column will be lost.
  - You are about to drop the column `weekStart` on the `weekly_summaries` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[user_id,category,name]` on the table `attribute_definitions` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[user_id]` on the table `brand_voice_profiles` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[device_fingerprint]` on the table `device_tokens` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[order_id]` on the table `invoices` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[invoice_number]` on the table `invoices` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[user_id,notification_type,entity_id]` on the table `notification_cooldowns` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[user_id]` on the table `notification_preferences` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[provider_event_id]` on the table `payment_webhook_events` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[token_hash]` on the table `refresh_tokens` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[user_id]` on the table `subscriptions` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[google_id]` on the table `users` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[variant_id,attribute_definition_id]` on the table `variant_attribute_values` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[user_id,week_start]` on the table `weekly_summaries` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `start_date` to the `ad_campaigns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `total_spend` to the `ad_campaigns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `updated_at` to the `ad_campaigns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `ad_campaigns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `prompt_snapshot` to the `ai_generations` table without a default value. This is not possible if the table is not empty.
  - Added the required column `prompt_version` to the `ai_generations` table without a default value. This is not possible if the table is not empty.
  - Added the required column `raw_response` to the `ai_generations` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `ai_generations` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `attribute_definitions` table without a default value. This is not possible if the table is not empty.
  - Added the required column `updated_at` to the `brand_voice_profiles` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `brand_voice_profiles` table without a default value. This is not possible if the table is not empty.
  - Added the required column `updated_at` to the `customers` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `customers` table without a default value. This is not possible if the table is not empty.
  - Added the required column `device_fingerprint` to the `device_tokens` table without a default value. This is not possible if the table is not empty.
  - Added the required column `fcm_token` to the `device_tokens` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `device_tokens` table without a default value. This is not possible if the table is not empty.
  - Added the required column `invoice_number` to the `invoices` table without a default value. This is not possible if the table is not empty.
  - Added the required column `order_id` to the `invoices` table without a default value. This is not possible if the table is not empty.
  - Added the required column `last_sent_at` to the `notification_cooldowns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `notification_type` to the `notification_cooldowns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `notification_cooldowns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `updated_at` to the `notification_preferences` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `notification_preferences` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `notifications` table without a default value. This is not possible if the table is not empty.
  - Added the required column `order_id` to the `order_items` table without a default value. This is not possible if the table is not empty.
  - Added the required column `product_name` to the `order_items` table without a default value. This is not possible if the table is not empty.
  - Added the required column `unit_cost` to the `order_items` table without a default value. This is not possible if the table is not empty.
  - Added the required column `unit_price` to the `order_items` table without a default value. This is not possible if the table is not empty.
  - Added the required column `variant_attributes` to the `order_items` table without a default value. This is not possible if the table is not empty.
  - Added the required column `total_cost` to the `orders` table without a default value. This is not possible if the table is not empty.
  - Added the required column `total_revenue` to the `orders` table without a default value. This is not possible if the table is not empty.
  - Added the required column `updated_at` to the `orders` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `orders` table without a default value. This is not possible if the table is not empty.
  - Added the required column `code_hash` to the `otp_codes` table without a default value. This is not possible if the table is not empty.
  - Added the required column `expires_at` to the `otp_codes` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `otp_codes` table without a default value. This is not possible if the table is not empty.
  - Added the required column `provider_event_id` to the `payment_webhook_events` table without a default value. This is not possible if the table is not empty.
  - Added the required column `signature_valid` to the `payment_webhook_events` table without a default value. This is not possible if the table is not empty.
  - Added the required column `subscription_id` to the `payments` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `payments` table without a default value. This is not possible if the table is not empty.
  - Added the required column `original_public_id` to the `processed_images` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `processed_images` table without a default value. This is not possible if the table is not empty.
  - Added the required column `cloudinary_public_id` to the `product_images` table without a default value. This is not possible if the table is not empty.
  - Added the required column `product_id` to the `product_images` table without a default value. This is not possible if the table is not empty.
  - Added the required column `product_id` to the `product_variants` table without a default value. This is not possible if the table is not empty.
  - Added the required column `updated_at` to the `product_variants` table without a default value. This is not possible if the table is not empty.
  - Added the required column `base_cost_price` to the `products` table without a default value. This is not possible if the table is not empty.
  - Added the required column `base_sell_price` to the `products` table without a default value. This is not possible if the table is not empty.
  - Added the required column `updated_at` to the `products` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `products` table without a default value. This is not possible if the table is not empty.
  - Added the required column `expires_at` to the `refresh_tokens` table without a default value. This is not possible if the table is not empty.
  - Added the required column `family_id` to the `refresh_tokens` table without a default value. This is not possible if the table is not empty.
  - Added the required column `token_hash` to the `refresh_tokens` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `refresh_tokens` table without a default value. This is not possible if the table is not empty.
  - Added the required column `order_id` to the `returns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `order_item_id` to the `returns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `quantity_returned` to the `returns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `refund_amount` to the `returns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `updated_at` to the `returns` table without a default value. This is not possible if the table is not empty.
  - Added the required column `product_id` to the `stock_alert_settings` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `stock_alert_settings` table without a default value. This is not possible if the table is not empty.
  - Added the required column `updated_at` to the `subscriptions` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `subscriptions` table without a default value. This is not possible if the table is not empty.
  - Added the required column `updated_at` to the `users` table without a default value. This is not possible if the table is not empty.
  - Added the required column `attribute_definition_id` to the `variant_attribute_values` table without a default value. This is not possible if the table is not empty.
  - Added the required column `variant_id` to the `variant_attribute_values` table without a default value. This is not possible if the table is not empty.
  - Added the required column `user_id` to the `weekly_summaries` table without a default value. This is not possible if the table is not empty.
  - Added the required column `week_end` to the `weekly_summaries` table without a default value. This is not possible if the table is not empty.
  - Added the required column `week_start` to the `weekly_summaries` table without a default value. This is not possible if the table is not empty.

*/
-- DropForeignKey
ALTER TABLE "ad_campaigns" DROP CONSTRAINT "ad_campaigns_userId_fkey";

-- DropForeignKey
ALTER TABLE "ai_generations" DROP CONSTRAINT "ai_generations_productId_fkey";

-- DropForeignKey
ALTER TABLE "ai_generations" DROP CONSTRAINT "ai_generations_userId_fkey";

-- DropForeignKey
ALTER TABLE "attribute_definitions" DROP CONSTRAINT "attribute_definitions_userId_fkey";

-- DropForeignKey
ALTER TABLE "brand_voice_profiles" DROP CONSTRAINT "brand_voice_profiles_userId_fkey";

-- DropForeignKey
ALTER TABLE "customers" DROP CONSTRAINT "customers_userId_fkey";

-- DropForeignKey
ALTER TABLE "device_tokens" DROP CONSTRAINT "device_tokens_userId_fkey";

-- DropForeignKey
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_orderId_fkey";

-- DropForeignKey
ALTER TABLE "notification_cooldowns" DROP CONSTRAINT "notification_cooldowns_userId_fkey";

-- DropForeignKey
ALTER TABLE "notification_preferences" DROP CONSTRAINT "notification_preferences_userId_fkey";

-- DropForeignKey
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_userId_fkey";

-- DropForeignKey
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_orderId_fkey";

-- DropForeignKey
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_productId_fkey";

-- DropForeignKey
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_variantId_fkey";

-- DropForeignKey
ALTER TABLE "orders" DROP CONSTRAINT "orders_adCampaignId_fkey";

-- DropForeignKey
ALTER TABLE "orders" DROP CONSTRAINT "orders_customerId_fkey";

-- DropForeignKey
ALTER TABLE "orders" DROP CONSTRAINT "orders_userId_fkey";

-- DropForeignKey
ALTER TABLE "otp_codes" DROP CONSTRAINT "otp_codes_userId_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_subscriptionId_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_userId_fkey";

-- DropForeignKey
ALTER TABLE "processed_images" DROP CONSTRAINT "processed_images_productId_fkey";

-- DropForeignKey
ALTER TABLE "processed_images" DROP CONSTRAINT "processed_images_userId_fkey";

-- DropForeignKey
ALTER TABLE "product_images" DROP CONSTRAINT "product_images_productId_fkey";

-- DropForeignKey
ALTER TABLE "product_variants" DROP CONSTRAINT "product_variants_imageId_fkey";

-- DropForeignKey
ALTER TABLE "product_variants" DROP CONSTRAINT "product_variants_productId_fkey";

-- DropForeignKey
ALTER TABLE "products" DROP CONSTRAINT "products_userId_fkey";

-- DropForeignKey
ALTER TABLE "refresh_tokens" DROP CONSTRAINT "refresh_tokens_userId_fkey";

-- DropForeignKey
ALTER TABLE "returns" DROP CONSTRAINT "returns_orderId_fkey";

-- DropForeignKey
ALTER TABLE "returns" DROP CONSTRAINT "returns_orderItemId_fkey";

-- DropForeignKey
ALTER TABLE "stock_alert_settings" DROP CONSTRAINT "stock_alert_settings_productId_fkey";

-- DropForeignKey
ALTER TABLE "stock_alert_settings" DROP CONSTRAINT "stock_alert_settings_userId_fkey";

-- DropForeignKey
ALTER TABLE "stock_alert_settings" DROP CONSTRAINT "stock_alert_settings_variantId_fkey";

-- DropForeignKey
ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_userId_fkey";

-- DropForeignKey
ALTER TABLE "variant_attribute_values" DROP CONSTRAINT "variant_attribute_values_attributeDefinitionId_fkey";

-- DropForeignKey
ALTER TABLE "variant_attribute_values" DROP CONSTRAINT "variant_attribute_values_variantId_fkey";

-- DropForeignKey
ALTER TABLE "weekly_summaries" DROP CONSTRAINT "weekly_summaries_bestProductId_fkey";

-- DropForeignKey
ALTER TABLE "weekly_summaries" DROP CONSTRAINT "weekly_summaries_userId_fkey";

-- DropIndex
DROP INDEX "ai_generations_promptVersion_wasUsed_idx";

-- DropIndex
DROP INDEX "ai_generations_userId_createdAt_idx";

-- DropIndex
DROP INDEX "attribute_definitions_userId_category_name_key";

-- DropIndex
DROP INDEX "brand_voice_profiles_userId_key";

-- DropIndex
DROP INDEX "customers_userId_idx";

-- DropIndex
DROP INDEX "customers_userId_segment_idx";

-- DropIndex
DROP INDEX "device_tokens_deviceFingerprint_key";

-- DropIndex
DROP INDEX "device_tokens_userId_isActive_idx";

-- DropIndex
DROP INDEX "invoices_invoiceNumber_key";

-- DropIndex
DROP INDEX "invoices_orderId_key";

-- DropIndex
DROP INDEX "idx_cooldowns_lookup";

-- DropIndex
DROP INDEX "notification_cooldowns_userId_notificationType_entityId_key";

-- DropIndex
DROP INDEX "notification_preferences_userId_key";

-- DropIndex
DROP INDEX "notifications_userId_readAt_idx";

-- DropIndex
DROP INDEX "order_items_orderId_idx";

-- DropIndex
DROP INDEX "order_items_productId_idx";

-- DropIndex
DROP INDEX "orders_adCampaignId_idx";

-- DropIndex
DROP INDEX "orders_customerId_idx";

-- DropIndex
DROP INDEX "orders_userId_createdAt_idx";

-- DropIndex
DROP INDEX "payment_webhook_events_providerEventId_idx";

-- DropIndex
DROP INDEX "payment_webhook_events_providerEventId_key";

-- DropIndex
DROP INDEX "payments_userId_createdAt_idx";

-- DropIndex
DROP INDEX "product_images_productId_displayOrder_idx";

-- DropIndex
DROP INDEX "product_variants_productId_idx";

-- DropIndex
DROP INDEX "products_userId_idx";

-- DropIndex
DROP INDEX "refresh_tokens_familyId_idx";

-- DropIndex
DROP INDEX "refresh_tokens_tokenHash_key";

-- DropIndex
DROP INDEX "refresh_tokens_userId_idx";

-- DropIndex
DROP INDEX "returns_orderId_idx";

-- DropIndex
DROP INDEX "subscriptions_userId_key";

-- DropIndex
DROP INDEX "users_googleId_key";

-- DropIndex
DROP INDEX "idx_vav_lookup";

-- DropIndex
DROP INDEX "variant_attribute_values_variantId_attributeDefinitionId_key";

-- DropIndex
DROP INDEX "weekly_summaries_userId_weekStart_idx";

-- DropIndex
DROP INDEX "weekly_summaries_userId_weekStart_key";

-- AlterTable
ALTER TABLE "ad_campaigns" DROP COLUMN "createdAt",
DROP COLUMN "endDate",
DROP COLUMN "startDate",
DROP COLUMN "totalSpend",
DROP COLUMN "updatedAt",
DROP COLUMN "userId",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "end_date" DATE,
ADD COLUMN     "start_date" DATE NOT NULL,
ADD COLUMN     "total_spend" INTEGER NOT NULL,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "ai_generations" DROP COLUMN "createdAt",
DROP COLUMN "finalUsedText",
DROP COLUMN "generationTimeMs",
DROP COLUMN "productId",
DROP COLUMN "promptSnapshot",
DROP COLUMN "promptVersion",
DROP COLUMN "rawResponse",
DROP COLUMN "selectedOutput",
DROP COLUMN "tokensUsed",
DROP COLUMN "userId",
DROP COLUMN "wasEdited",
DROP COLUMN "wasUsed",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "final_used_text" TEXT,
ADD COLUMN     "generation_time_ms" INTEGER,
ADD COLUMN     "product_id" UUID,
ADD COLUMN     "prompt_snapshot" TEXT NOT NULL,
ADD COLUMN     "prompt_version" VARCHAR(10) NOT NULL,
ADD COLUMN     "raw_response" TEXT NOT NULL,
ADD COLUMN     "selected_output" TEXT,
ADD COLUMN     "tokens_used" INTEGER,
ADD COLUMN     "user_id" UUID NOT NULL,
ADD COLUMN     "was_edited" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "was_used" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "attribute_definitions" DROP COLUMN "createdAt",
DROP COLUMN "displayOrder",
DROP COLUMN "isRequired",
DROP COLUMN "userId",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "display_order" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "is_required" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "brand_voice_profiles" DROP COLUMN "avgCaptionLength",
DROP COLUMN "emojiFrequency",
DROP COLUMN "languageMix",
DROP COLUMN "samplePosts",
DROP COLUMN "updatedAt",
DROP COLUMN "userId",
ADD COLUMN     "avg_caption_length" INTEGER,
ADD COLUMN     "emoji_frequency" VARCHAR(10),
ADD COLUMN     "language_mix" JSONB,
ADD COLUMN     "sample_posts" TEXT[],
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "customers" DROP COLUMN "createdAt",
DROP COLUMN "deletedAt",
DROP COLUMN "segmentUpdatedAt",
DROP COLUMN "updatedAt",
DROP COLUMN "userId",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "segment_updated_at" TIMESTAMP(3),
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "device_tokens" DROP COLUMN "appVersion",
DROP COLUMN "createdAt",
DROP COLUMN "deviceFingerprint",
DROP COLUMN "fcmToken",
DROP COLUMN "isActive",
DROP COLUMN "lastRefreshedAt",
DROP COLUMN "userId",
ADD COLUMN     "app_version" VARCHAR(20),
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "device_fingerprint" VARCHAR(255) NOT NULL,
ADD COLUMN     "fcm_token" TEXT NOT NULL,
ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "last_refreshed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "invoices" DROP COLUMN "createdAt",
DROP COLUMN "invoiceNumber",
DROP COLUMN "issuedAt",
DROP COLUMN "orderId",
DROP COLUMN "pdfStatus",
DROP COLUMN "pdfUrl",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "invoice_number" VARCHAR(50) NOT NULL,
ADD COLUMN     "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "order_id" UUID NOT NULL,
ADD COLUMN     "pdf_status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "pdf_url" TEXT;

-- AlterTable
ALTER TABLE "notification_cooldowns" DROP COLUMN "entityId",
DROP COLUMN "lastSentAt",
DROP COLUMN "notificationType",
DROP COLUMN "userId",
ADD COLUMN     "entity_id" VARCHAR(255),
ADD COLUMN     "last_sent_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "notification_type" VARCHAR(50) NOT NULL,
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "notification_preferences" DROP COLUMN "aiTipsPush",
DROP COLUMN "engagementPush",
DROP COLUMN "lowStockPush",
DROP COLUMN "lowStockThreshold",
DROP COLUMN "orderPush",
DROP COLUMN "quietHoursEnd",
DROP COLUMN "quietHoursStart",
DROP COLUMN "updatedAt",
DROP COLUMN "userId",
DROP COLUMN "weeklyEmail",
ADD COLUMN     "ai_tips_push" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "engagement_push" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "low_stock_push" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "low_stock_threshold" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "order_push" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "quiet_hours_end" TIME NOT NULL DEFAULT '08:00'::time,
ADD COLUMN     "quiet_hours_start" TIME NOT NULL DEFAULT '22:00'::time,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "user_id" UUID NOT NULL,
ADD COLUMN     "weekly_email" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "notifications" DROP COLUMN "createdAt",
DROP COLUMN "readAt",
DROP COLUMN "sentAt",
DROP COLUMN "userId",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "read_at" TIMESTAMP(3),
ADD COLUMN     "sent_at" TIMESTAMP(3),
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "order_items" DROP COLUMN "createdAt",
DROP COLUMN "orderId",
DROP COLUMN "productId",
DROP COLUMN "productName",
DROP COLUMN "returnedQuantity",
DROP COLUMN "unitCost",
DROP COLUMN "unitPrice",
DROP COLUMN "variantAttributes",
DROP COLUMN "variantId",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "order_id" UUID NOT NULL,
ADD COLUMN     "product_id" UUID,
ADD COLUMN     "product_name" VARCHAR(255) NOT NULL,
ADD COLUMN     "returned_quantity" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "unit_cost" INTEGER NOT NULL,
ADD COLUMN     "unit_price" INTEGER NOT NULL,
ADD COLUMN     "variant_attributes" JSONB NOT NULL,
ADD COLUMN     "variant_id" UUID;

-- AlterTable
ALTER TABLE "orders" DROP COLUMN "adCampaignId",
DROP COLUMN "createdAt",
DROP COLUMN "customerId",
DROP COLUMN "deletedAt",
DROP COLUMN "shippingCost",
DROP COLUMN "totalCost",
DROP COLUMN "totalRevenue",
DROP COLUMN "updatedAt",
DROP COLUMN "userId",
ADD COLUMN     "ad_campaign_id" UUID,
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "customer_id" UUID,
ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "shipping_cost" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "total_cost" INTEGER NOT NULL,
ADD COLUMN     "total_revenue" INTEGER NOT NULL,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "otp_codes" DROP COLUMN "codeHash",
DROP COLUMN "createdAt",
DROP COLUMN "expiresAt",
DROP COLUMN "usedAt",
DROP COLUMN "userId",
ADD COLUMN     "code_hash" VARCHAR(255) NOT NULL,
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "expires_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "used_at" TIMESTAMP(3),
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "payment_webhook_events" DROP COLUMN "createdAt",
DROP COLUMN "processedAt",
DROP COLUMN "providerEventId",
DROP COLUMN "signatureValid",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "processed_at" TIMESTAMP(3),
ADD COLUMN     "provider_event_id" VARCHAR(255) NOT NULL,
ADD COLUMN     "signature_valid" BOOLEAN NOT NULL;

-- AlterTable
ALTER TABLE "payments" DROP COLUMN "createdAt",
DROP COLUMN "paidAt",
DROP COLUMN "providerReference",
DROP COLUMN "subscriptionId",
DROP COLUMN "userId",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "paid_at" TIMESTAMP(3),
ADD COLUMN     "provider_reference" VARCHAR(255),
ADD COLUMN     "subscription_id" UUID NOT NULL,
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "processed_images" DROP COLUMN "createdAt",
DROP COLUMN "originalPublicId",
DROP COLUMN "processedPublicId",
DROP COLUMN "productId",
DROP COLUMN "resultUrl",
DROP COLUMN "userId",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "original_public_id" TEXT NOT NULL,
ADD COLUMN     "processed_public_id" TEXT,
ADD COLUMN     "product_id" UUID,
ADD COLUMN     "result_url" TEXT,
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "product_images" DROP COLUMN "altText",
DROP COLUMN "cloudinaryPublicId",
DROP COLUMN "createdAt",
DROP COLUMN "displayOrder",
DROP COLUMN "isPrimary",
DROP COLUMN "productId",
ADD COLUMN     "alt_text" VARCHAR(255),
ADD COLUMN     "cloudinary_public_id" TEXT NOT NULL,
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "display_order" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "is_primary" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "product_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "product_variants" DROP COLUMN "costPrice",
DROP COLUMN "createdAt",
DROP COLUMN "deletedAt",
DROP COLUMN "imageId",
DROP COLUMN "isActive",
DROP COLUMN "productId",
DROP COLUMN "sellPrice",
DROP COLUMN "stockQuantity",
DROP COLUMN "updatedAt",
ADD COLUMN     "cost_price" INTEGER,
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "image_id" UUID,
ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "product_id" UUID NOT NULL,
ADD COLUMN     "sell_price" INTEGER,
ADD COLUMN     "stock_quantity" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "products" DROP COLUMN "baseCostPrice",
DROP COLUMN "baseSellPrice",
DROP COLUMN "createdAt",
DROP COLUMN "deletedAt",
DROP COLUMN "isActive",
DROP COLUMN "updatedAt",
DROP COLUMN "userId",
ADD COLUMN     "base_cost_price" INTEGER NOT NULL,
ADD COLUMN     "base_sell_price" INTEGER NOT NULL,
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "refresh_tokens" DROP COLUMN "createdAt",
DROP COLUMN "expiresAt",
DROP COLUMN "familyId",
DROP COLUMN "revokedAt",
DROP COLUMN "revokedReason",
DROP COLUMN "tokenHash",
DROP COLUMN "usedAt",
DROP COLUMN "userId",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "expires_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "family_id" UUID NOT NULL,
ADD COLUMN     "revoked_at" TIMESTAMP(3),
ADD COLUMN     "revoked_reason" VARCHAR(50),
ADD COLUMN     "token_hash" VARCHAR(255) NOT NULL,
ADD COLUMN     "used_at" TIMESTAMP(3),
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "returns" DROP COLUMN "approvedAt",
DROP COLUMN "createdAt",
DROP COLUMN "orderId",
DROP COLUMN "orderItemId",
DROP COLUMN "quantityReturned",
DROP COLUMN "refundAmount",
DROP COLUMN "updatedAt",
ADD COLUMN     "approved_at" TIMESTAMP(3),
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "order_id" UUID NOT NULL,
ADD COLUMN     "order_item_id" UUID NOT NULL,
ADD COLUMN     "quantity_returned" INTEGER NOT NULL,
ADD COLUMN     "refund_amount" INTEGER NOT NULL,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "stock_alert_settings" DROP COLUMN "isActive",
DROP COLUMN "productId",
DROP COLUMN "userId",
DROP COLUMN "variantId",
ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "product_id" UUID NOT NULL,
ADD COLUMN     "user_id" UUID NOT NULL,
ADD COLUMN     "variant_id" UUID;

-- AlterTable
ALTER TABLE "subscriptions" DROP COLUMN "createdAt",
DROP COLUMN "currentPeriodEnd",
DROP COLUMN "currentPeriodStart",
DROP COLUMN "paymentProvider",
DROP COLUMN "updatedAt",
DROP COLUMN "userId",
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "current_period_end" TIMESTAMP(3),
ADD COLUMN     "current_period_start" TIMESTAMP(3),
ADD COLUMN     "payment_provider" VARCHAR(20),
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "user_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "users" DROP COLUMN "accountStatus",
DROP COLUMN "adminSecretHash",
DROP COLUMN "createdAt",
DROP COLUMN "deletedAt",
DROP COLUMN "emailVerified",
DROP COLUMN "fullName",
DROP COLUMN "googleId",
DROP COLUMN "gracePeriodEndsAt",
DROP COLUMN "isAdmin",
DROP COLUMN "languagePreference",
DROP COLUMN "passwordHash",
DROP COLUMN "phoneVerified",
DROP COLUMN "subscriptionTier",
DROP COLUMN "trialEndsAt",
DROP COLUMN "updatedAt",
ADD COLUMN     "account_status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "admin_secret_hash" VARCHAR(255),
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "email_verified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "full_name" VARCHAR(255),
ADD COLUMN     "google_id" VARCHAR(255),
ADD COLUMN     "grace_period_ends_at" TIMESTAMP(3),
ADD COLUMN     "is_admin" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "language_preference" VARCHAR(10) NOT NULL DEFAULT 'ar_fr',
ADD COLUMN     "password_hash" VARCHAR(255),
ADD COLUMN     "phone_verified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "subscription_tier" VARCHAR(20) NOT NULL DEFAULT 'TRIAL',
ADD COLUMN     "trial_ends_at" TIMESTAMP(3),
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "variant_attribute_values" DROP COLUMN "attributeDefinitionId",
DROP COLUMN "variantId",
ADD COLUMN     "attribute_definition_id" UUID NOT NULL,
ADD COLUMN     "variant_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "weekly_summaries" DROP COLUMN "aiRecommendations",
DROP COLUMN "bestProductId",
DROP COLUMN "computeStatus",
DROP COLUMN "createdAt",
DROP COLUMN "emailOpened",
DROP COLUMN "emailSentAt",
DROP COLUMN "grossRevenue",
DROP COLUMN "netRevenue",
DROP COLUMN "orderCount",
DROP COLUMN "prevWeekRevenue",
DROP COLUMN "realProfit",
DROP COLUMN "returnCount",
DROP COLUMN "userId",
DROP COLUMN "weekEnd",
DROP COLUMN "weekStart",
ADD COLUMN     "ai_recommendations" JSONB,
ADD COLUMN     "best_product_id" UUID,
ADD COLUMN     "compute_status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "email_opened" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "email_sent_at" TIMESTAMP(3),
ADD COLUMN     "gross_revenue" INTEGER,
ADD COLUMN     "net_revenue" INTEGER,
ADD COLUMN     "order_count" INTEGER,
ADD COLUMN     "prev_week_revenue" INTEGER,
ADD COLUMN     "real_profit" INTEGER,
ADD COLUMN     "return_count" INTEGER,
ADD COLUMN     "user_id" UUID NOT NULL,
ADD COLUMN     "week_end" DATE NOT NULL,
ADD COLUMN     "week_start" DATE NOT NULL;

-- CreateIndex
CREATE INDEX "ai_generations_user_id_created_at_idx" ON "ai_generations"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "ai_generations_prompt_version_was_used_idx" ON "ai_generations"("prompt_version", "was_used");

-- CreateIndex
CREATE UNIQUE INDEX "attribute_definitions_user_id_category_name_key" ON "attribute_definitions"("user_id", "category", "name");

-- CreateIndex
CREATE UNIQUE INDEX "brand_voice_profiles_user_id_key" ON "brand_voice_profiles"("user_id");

-- CreateIndex
CREATE INDEX "customers_user_id_idx" ON "customers"("user_id");

-- CreateIndex
CREATE INDEX "customers_user_id_segment_idx" ON "customers"("user_id", "segment");

-- CreateIndex
CREATE UNIQUE INDEX "device_tokens_device_fingerprint_key" ON "device_tokens"("device_fingerprint");

-- CreateIndex
CREATE INDEX "device_tokens_user_id_is_active_idx" ON "device_tokens"("user_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_order_id_key" ON "invoices"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_invoice_number_key" ON "invoices"("invoice_number");

-- CreateIndex
CREATE INDEX "notification_cooldowns_user_id_notification_type_entity_id_idx" ON "notification_cooldowns"("user_id", "notification_type", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_cooldowns_user_id_notification_type_entity_id_key" ON "notification_cooldowns"("user_id", "notification_type", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_user_id_key" ON "notification_preferences"("user_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_idx" ON "notifications"("user_id", "read_at");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");

-- CreateIndex
CREATE INDEX "order_items_product_id_idx" ON "order_items"("product_id");

-- CreateIndex
CREATE INDEX "orders_user_id_created_at_idx" ON "orders"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "orders_customer_id_idx" ON "orders"("customer_id");

-- CreateIndex
CREATE INDEX "orders_ad_campaign_id_idx" ON "orders"("ad_campaign_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_webhook_events_provider_event_id_key" ON "payment_webhook_events"("provider_event_id");

-- CreateIndex
CREATE INDEX "payment_webhook_events_provider_event_id_idx" ON "payment_webhook_events"("provider_event_id");

-- CreateIndex
CREATE INDEX "payments_user_id_created_at_idx" ON "payments"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "product_images_product_id_display_order_idx" ON "product_images"("product_id", "display_order");

-- CreateIndex
CREATE INDEX "product_variants_product_id_idx" ON "product_variants"("product_id");

-- CreateIndex
CREATE INDEX "products_user_id_idx" ON "products"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_family_id_idx" ON "refresh_tokens"("family_id");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_idx" ON "refresh_tokens"("user_id");

-- CreateIndex
CREATE INDEX "returns_order_id_idx" ON "returns"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_user_id_key" ON "subscriptions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_google_id_key" ON "users"("google_id");

-- CreateIndex
CREATE INDEX "variant_attribute_values_attribute_definition_id_value_idx" ON "variant_attribute_values"("attribute_definition_id", "value");

-- CreateIndex
CREATE UNIQUE INDEX "variant_attribute_values_variant_id_attribute_definition_id_key" ON "variant_attribute_values"("variant_id", "attribute_definition_id");

-- CreateIndex
CREATE INDEX "weekly_summaries_user_id_week_start_idx" ON "weekly_summaries"("user_id", "week_start" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "weekly_summaries_user_id_week_start_key" ON "weekly_summaries"("user_id", "week_start");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "otp_codes" ADD CONSTRAINT "otp_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attribute_definitions" ADD CONSTRAINT "attribute_definitions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_image_id_fkey" FOREIGN KEY ("image_id") REFERENCES "product_images"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "variant_attribute_values" ADD CONSTRAINT "variant_attribute_values_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "variant_attribute_values" ADD CONSTRAINT "variant_attribute_values_attribute_definition_id_fkey" FOREIGN KEY ("attribute_definition_id") REFERENCES "attribute_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_alert_settings" ADD CONSTRAINT "stock_alert_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_alert_settings" ADD CONSTRAINT "stock_alert_settings_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_alert_settings" ADD CONSTRAINT "stock_alert_settings_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_ad_campaign_id_fkey" FOREIGN KEY ("ad_campaign_id") REFERENCES "ad_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "returns" ADD CONSTRAINT "returns_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "returns" ADD CONSTRAINT "returns_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_campaigns" ADD CONSTRAINT "ad_campaigns_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_generations" ADD CONSTRAINT "ai_generations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_generations" ADD CONSTRAINT "ai_generations_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brand_voice_profiles" ADD CONSTRAINT "brand_voice_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processed_images" ADD CONSTRAINT "processed_images_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processed_images" ADD CONSTRAINT "processed_images_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weekly_summaries" ADD CONSTRAINT "weekly_summaries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weekly_summaries" ADD CONSTRAINT "weekly_summaries_best_product_id_fkey" FOREIGN KEY ("best_product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_cooldowns" ADD CONSTRAINT "notification_cooldowns_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
