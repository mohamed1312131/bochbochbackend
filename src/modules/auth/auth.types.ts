export interface RegisterInput {
  email: string;
  password: string;
  fullName?: string;
  phone?: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface GoogleLoginInput {
  idToken: string;
}

export interface VerifyOtpInput {
  userId: string;
  otp: string;
  type: 'EMAIL' | 'PHONE';
}

export interface ForgotPasswordInput {
  email: string;
}

export interface ResetPasswordInput {
  email: string;
  otp: string;
  newPassword: string;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken?: string;
  user: {
    id: string;
    email: string;
    fullName?: string;
    subscriptionTier: string;
    accountStatus: string;
    emailVerified: boolean;
    phoneVerified: boolean;
  };
}