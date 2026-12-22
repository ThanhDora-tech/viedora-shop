import { cookies } from 'next/headers';
import {after} from 'next/server';
import {meterAfter} from './prisma-preview/backend.mjs';
meterAfter(after);
import { cache } from 'react';
import { login, resolveSession, logout, ApiError, exchangeFirebaseSession } from './prisma-preview/backend.mjs';
export const portal = process.env.VIEDORA_TRIAL_PORTAL === 'admin' ? 'admin'
  : process.env.VIEDORA_TRIAL_PORTAL === 'seller' ? 'seller' : 'customer';
export const sessionCookie = '__Host-viedora-' + portal + '-preview';
export const sessionSeconds = 8 * 60 * 60;
export const authErrorCode = (error: unknown) => error instanceof ApiError ? error.code : 'unavailable';
export const signInCustomer = (email: string, password: string) => login(email, password, portal);
export const exchangeCustomer = (idToken: string, refreshToken: string) => exchangeFirebaseSession(idToken, refreshToken, portal);
export const readSession = cache(async () => {
  try { return await resolveSession((await cookies()).get(sessionCookie)?.value, portal); }
  catch { return null; }
});
export const revokeSession = async () => logout((await cookies()).get(sessionCookie)?.value, portal);
