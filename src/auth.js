import { timingSafeEqual } from 'node:crypto';

const tokenCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;

export function getGoogleClientId() {
  return (process.env.GOOGLE_CLIENT_ID || '').trim() || null;
}

export function getAdminEmails() {
  const raw = (process.env.ADMIN_EMAILS || process.env.ALLOWED_EMAILS || '').trim();
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function getAllowedEmails() {
  const emails = getAdminEmails();
  return emails.size > 0 ? emails : null;
}

export function isAdminEmail(email) {
  if (!email) return false;
  return getAdminEmails().has(String(email).trim().toLowerCase());
}

function isApiKeyMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function verifyGoogleIdToken(idToken) {
  const clientId = getGoogleClientId();
  if (!clientId) return null;

  const cached = tokenCache.get(idToken);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  const response = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
  );
  if (!response.ok) return null;

  const payload = await response.json();
  if (payload.aud !== clientId) return null;
  if (payload.email_verified !== 'true' && payload.email_verified !== true) return null;

  const email = String(payload.email || '').toLowerCase();
  const isAdmin = isAdminEmail(email);

  const user = {
    email,
    name: payload.name || email,
    picture: payload.picture || '',
    authType: 'google',
    isAdmin
  };

  const expMs = payload.exp ? Number(payload.exp) * 1000 : Date.now() + CACHE_TTL_MS;
  tokenCache.set(idToken, {
    user,
    expiresAt: Math.min(expMs, Date.now() + CACHE_TTL_MS)
  });
  return user;
}

export async function authenticateRequest(request, apiKey) {
  const headerKey = request.headers['x-api-key'];
  const authHeader = request.headers.authorization || '';
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();

  if (typeof headerKey === 'string' && isApiKeyMatch(headerKey, apiKey)) {
    return { email: 'api-key@local', name: 'API Key', picture: '', authType: 'api_key', isAdmin: true };
  }
  if (bearer && isApiKeyMatch(bearer, apiKey)) {
    return { email: 'api-key@local', name: 'API Key', picture: '', authType: 'api_key', isAdmin: true };
  }
  if (bearer && bearer.split('.').length === 3) {
    try {
      return await verifyGoogleIdToken(bearer);
    } catch {
      return null;
    }
  }
  return null;
}
