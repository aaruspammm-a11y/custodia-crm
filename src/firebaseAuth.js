import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const FIREBASE_WEB_CONFIG = {
  projectId: 'clientdata12344',
  appId: '1:88304843692:web:105101b4e0db3133db1809',
  storageBucket: 'clientdata12344.firebasestorage.app',
  apiKey: process.env.FIREBASE_API_KEY || 'AIzaSyD--40WN2lOzG_OJUV6szivbjmesjMAT1w',
  authDomain: 'clientdata12344.firebaseapp.com',
  messagingSenderId: '88304843692',
};

let cachedServiceAccount = null;
let cachedAccessToken = null;
let cachedAccessTokenExp = 0;

let cachedCerts = null;
let cachedCertsExp = 0;

export function loadServiceAccount() {
  if (cachedServiceAccount) return cachedServiceAccount;

  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    cachedServiceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    return cachedServiceAccount;
  }

  const cwd = process.cwd();
  const match = fs.readdirSync(cwd).find((f) => f.includes('firebase-adminsdk') && f.endsWith('.json'));
  if (match) {
    cachedServiceAccount = JSON.parse(fs.readFileSync(path.join(cwd, match), 'utf8'));
    return cachedServiceAccount;
  }

  return null;
}

function b64url(input) {
  return Buffer.from(typeof input === 'string' ? input : JSON.stringify(input)).toString('base64url');
}

export async function getGoogleAccessToken() {
  const sa = loadServiceAccount();
  if (!sa) {
    throw new Error('Firebase service account credentials not configured');
  }

  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && now < cachedAccessTokenExp - 120) {
    return cachedAccessToken;
  }

  const header = b64url({ alg: 'RS256', typ: 'JWT' });
  const claim = b64url({
    iss: sa.client_email,
    scope: [
      'https://www.googleapis.com/auth/datastore',
      'https://www.googleapis.com/auth/identitytoolkit',
    ].join(' '),
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  });

  const unsigned = `${header}.${claim}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key).toString('base64url');
  const assertion = `${unsigned}.${sig}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${assertion}`,
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Failed to obtain Firebase access token: ${data.error_description || data.error || res.status}`);
  }

  cachedAccessToken = data.access_token;
  cachedAccessTokenExp = now + (Number(data.expires_in) || 3600);
  return cachedAccessToken;
}

async function getFirebasePublicCerts() {
  const now = Date.now();
  if (cachedCerts && now < cachedCertsExp) {
    return cachedCerts;
  }

  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase public keys (${res.status})`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;

  cachedCerts = await res.json();
  cachedCertsExp = now + maxAgeMs;
  return cachedCerts;
}

/**
 * Verifies a Firebase Auth ID token (RS256) against Google's public x509 certificates.
 */
export async function verifyFirebaseIdToken(idToken, projectId = FIREBASE_WEB_CONFIG.projectId) {
  if (!idToken || typeof idToken !== 'string') {
    throw Object.assign(new Error('Missing authentication token'), { status: 401 });
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw Object.assign(new Error('Malformed authentication token'), { status: 401 });
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid token encoding'), { status: 401 });
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw Object.assign(new Error('Unsupported token algorithm or missing kid'), { status: 401 });
  }

  const certs = await getFirebasePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw Object.assign(new Error('Unknown signing key'), { status: 401 });
  }

  const validSig = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`),
    cert,
    Buffer.from(sigB64, 'base64url')
  );
  if (!validSig) {
    throw Object.assign(new Error('Invalid token signature'), { status: 401 });
  }

  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) {
    throw Object.assign(new Error('Token audience mismatch'), { status: 401 });
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw Object.assign(new Error('Token issuer mismatch'), { status: 401 });
  }
  if (!payload.exp || payload.exp <= now) {
    throw Object.assign(new Error('Authentication token expired'), { status: 401 });
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw Object.assign(new Error('Token missing subject'), { status: 401 });
  }

  return {
    uid: payload.sub,
    email: payload.email || '',
    name: payload.name || '',
    picture: payload.picture || '',
    provider: payload.firebase?.sign_in_provider || 'password',
  };
}
