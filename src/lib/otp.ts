import crypto from 'crypto';
import { hashPassword, comparePassword } from './bcrypt';

export function generateOtp(): string {
  return crypto.randomInt(100000, 999999).toString();
}

export async function hashOtp(otp: string): Promise<string> {
  return hashPassword(otp);
}

export async function verifyOtp(otp: string, hash: string): Promise<boolean> {
  return comparePassword(otp, hash);
}