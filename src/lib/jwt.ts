import { SignJWT, jwtVerify } from 'jose';

const secret = new TextEncoder().encode(process.env.JWT_SECRET!);

export async function signAccessToken(payload: {
  userId: string;
  tier: string;
  status: string;
}): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(process.env.JWT_ACCESS_EXPIRY || '15m')
    .sign(secret);
}

export async function verifyAccessToken(token: string): Promise<{
  userId: string;
  tier: string;
  status: string;
}> {
  const { payload } = await jwtVerify(token, secret);
  if (!payload.userId || !payload.tier || !payload.status) {
    throw new Error('Invalid token payload');
  }
  return {
    userId: payload.userId as string,
    tier: payload.tier as string,
    status: payload.status as string,
  };
}