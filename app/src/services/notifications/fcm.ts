import { JWT } from 'google-auth-library';
import { secretKeyConfigured } from '../../lib/secret-storage';

interface ServiceAccount { type: string; project_id: string; client_email: string; private_key: string }
export class FcmError extends Error {
  constructor(public status: number, public reason: string) { super(reason); }
}
let client: { project: string; auth: JWT } | null = null;
export function pushConfigured(): boolean {
  return Boolean(process.env.FCM_PROJECT_ID && process.env.FCM_SERVICE_ACCOUNT_FILE && secretKeyConfigured('FCM_TOKEN_ENCRYPTION_KEY'));
}
async function credentials() {
  if (client) return client;
  const project = process.env.FCM_PROJECT_ID ?? '';
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) throw new FcmError(503, 'CONFIGURATION_UNAVAILABLE');
  let data: ServiceAccount;
  try { data = await Bun.file(process.env.FCM_SERVICE_ACCOUNT_FILE ?? '').json(); }
  catch { throw new FcmError(503, 'CREDENTIALS_UNAVAILABLE'); }
  if (data.type !== 'service_account' || data.project_id !== project
      || typeof data.client_email !== 'string' || typeof data.private_key !== 'string') throw new FcmError(503, 'PROJECT_MISMATCH');
  // Only request messaging authorization. No cloud-platform, Workspace delegation or management APIs.
  client = { project, auth: new JWT({ email: data.client_email, key: data.private_key,
    scopes: ['https://www.googleapis.com/auth/firebase.messaging'] }) };
  return client;
}
export async function preparePush(): Promise<(token: string, data: Record<string,string>, kind: string) => Promise<void>> {
  const {project,auth} = await credentials();
  let access: string | null | undefined;
  try { access = (await auth.getAccessToken()).token; }
  catch { throw new FcmError(503,'AUTH_UNAVAILABLE'); }
  if (!access) throw new FcmError(503,'AUTH_UNAVAILABLE');
  return async (token,data,kind) => {
    let response: Response;
    try {
      response = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
        method:'POST',signal:AbortSignal.timeout(15000),
        headers:{Authorization:`Bearer ${access}`,'Content-Type':'application/json'},
        body:JSON.stringify({message:{token,data,android:{priority:'HIGH',ttl:kind==='weather'?'900s':'7200s'}}}),
      });
    } catch { throw new FcmError(503,'NETWORK_UNAVAILABLE'); }
    if (response.ok) return;
    const result: unknown = await response.json().catch(() => null);
    let reason = 'FCM_REJECTED';
    if (result && typeof result==='object' && 'error' in result) {
      const error = result.error;
      if (error && typeof error==='object' && 'details' in error && Array.isArray(error.details)) {
        const detail = error.details.find(value => value && typeof value==='object'
          && value['@type']==='type.googleapis.com/google.firebase.fcm.v1.FcmError');
        if (detail && typeof detail.errorCode==='string' && /^[A-Z_]{1,64}$/.test(detail.errorCode)) reason=detail.errorCode;
      }
    }
    throw new FcmError(response.status,reason);
  };
}

export async function sendPush(token: string, data: Record<string,string>, kind: string): Promise<void> {
  await (await preparePush())(token,data,kind);
}
