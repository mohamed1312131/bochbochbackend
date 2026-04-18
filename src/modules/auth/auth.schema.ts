import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  fullName: z.string().optional(),
  phone: z.string().optional(),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

export const googleLoginSchema = z.object({
  idToken: z.string(),
});

export const verifyEmailSchema = z.object({
  userId: z.string().uuid(),
  otp: z.string().length(6),
});

export const verifyPhoneSchema = z.object({
  userId: z.string().uuid(),
  otp: z.string().length(6),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const resetPasswordSchema = z.object({
  email: z.string().email(),
  otp: z.string().length(6),
  newPassword: z.string().min(8),
});

export const refreshSchema = z.object({
  refreshToken: z.string().optional(),
});