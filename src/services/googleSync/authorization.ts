import { isAndroidShell, isIosShell } from '../../platform/capacitorEnvironment';
import { driveScope } from './drive';

export interface AccessToken {
  token: string;
  expiresAt: number;
}

interface NativeAuthorization {
  authorize(options: { interactive: boolean; clientId?: string; account?: string }): Promise<AccessToken>;
  disconnect(): Promise<void>;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
}

interface GoogleIdentity {
  initTokenClient(options: {
    client_id: string;
    scope: string;
    include_granted_scopes: boolean;
    callback: (response: TokenResponse) => void;
    error_callback: (response: { type: string }) => void;
  }): { requestAccessToken(options: { prompt: string; hint?: string }): void };
}

const webClientId = import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID?.trim() as string | undefined;
const iosClientId = import.meta.env.VITE_GOOGLE_IOS_CLIENT_ID?.trim() as string | undefined;

function webIdentity() {
  return (globalThis as typeof globalThis & { google?: { accounts?: { oauth2?: GoogleIdentity } } }).google?.accounts?.oauth2;
}

export function authorizationConfigured() {
  return Boolean(isIosShell() ? iosClientId : webClientId);
}

export function nativeAuthorizationAvailable() {
  return isAndroidShell() || isIosShell();
}

let scriptPromise: Promise<void> | undefined;
export function prepareAuthorization() {
  if (!authorizationConfigured() || nativeAuthorizationAvailable() || webIdentity()) return Promise.resolve();
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => webIdentity() ? resolve() : fail();
    script.onerror = fail;
    document.head.append(script);

    function fail() {
      script.remove();
      scriptPromise = undefined;
      reject(new Error('Google sign-in could not load. Check your connection and try again.'));
    }
  });
  return scriptPromise;
}

async function nativePlugin() {
  const { registerPlugin } = await import('@capacitor/core');
  return registerPlugin<NativeAuthorization>('StudioGoogleSync');
}

export function authorize(interactive: boolean, account?: string): Promise<AccessToken> {
  if (nativeAuthorizationAvailable()) {
    return nativePlugin().then(plugin => plugin.authorize({ interactive, clientId: isIosShell() ? iosClientId : webClientId, account }));
  }
  return new Promise((resolve, reject) => {
    const identity = webIdentity();
    if (!interactive || !identity || !webClientId) {
      reject(new Error('Reconnect your Google account to sync.'));
      return;
    }
    const client = identity.initTokenClient({
      client_id: webClientId,
      scope: driveScope,
      include_granted_scopes: false,
      callback: response => {
        if (response.error === 'access_denied') {
          reject(new Error('Google access was declined or this account is outside the test-user list.'));
        } else if (!response.access_token || !response.scope?.split(' ').includes(driveScope)) {
          reject(new Error('Google Drive access is required to sync.'));
        } else {
          resolve({ token: response.access_token, expiresAt: Date.now() + (response.expires_in ?? 3600) * 1000 });
        }
      },
      error_callback: error => reject(new Error(error.type === 'popup_failed_to_open'
        ? 'Allow pop-ups for this site to connect to Google.' : 'Google sign-in was closed.')),
    });
    client.requestAccessToken({ prompt: account ? '' : 'select_account', hint: account });
  });
}

export async function disconnectAuthorization() {
  if (nativeAuthorizationAvailable()) await (await nativePlugin()).disconnect();
}
