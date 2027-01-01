const scope = 'https://www.googleapis.com/auth/drive.appdata';
const api = 'https://www.googleapis.com/drive/v3';
const uploads = 'https://www.googleapis.com/upload/drive/v3';
const prefix = 'cms-sync-v1-';

export const blobName = (hash: string) => prefix + 'blob-' + hash;
export const batchName = (id: string) => prefix + 'batch-' + id;
export const isBatch = (name: string) => name.startsWith(prefix + 'batch-');

export interface DriveFile {
  id: string;
  name: string;
}

export class DriveError extends Error {
  constructor(public status: number, public retryAfter: number) {
    super(status === 401 ? 'Reconnect your Google account to sync.' :
      status === 403 ? 'Google Drive denied access or reached its quota.' :
      'Google Drive could not complete sync. Your changes are saved on this device.');
  }
}

export class SyncDrive {
  constructor(private accessToken: string, private signal: AbortSignal) {}

  private async request(url: string, options?: RequestInit, acceptConflict = false) {
    const headers = new Headers(options?.headers);
    headers.set('Authorization', 'Bearer ' + this.accessToken);
    const response = await fetch(url, { ...options, headers, signal: this.signal, redirect: 'error' });
    if (!response.ok && !(acceptConflict && response.status === 409)) {
      const retry = response.headers.get('Retry-After');
      const seconds = retry === null ? 0 : Number(retry);
      const retryAfter = Number.isFinite(seconds) ? seconds * 1000 : Math.max(0, Date.parse(retry!) - Date.now()) || 0;
      throw new DriveError(response.status, retryAfter);
    }
    return response;
  }

  async account(): Promise<{ id: string; label: string }> {
    const response = await this.request(api + '/about?fields=user(permissionId,emailAddress,displayName)');
    const { user } = await response.json();
    if (!user?.permissionId || typeof user.permissionId !== 'string') {
      throw new Error('Google Drive did not return an account identity.');
    }
    return { id: user.permissionId, label: user.emailAddress || user.displayName || 'Google account' };
  }

  async files() {
    const files: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const query = new URLSearchParams({
        spaces: 'appDataFolder', pageSize: '1000', fields: 'nextPageToken,files(id,name)',
        q: "trashed = false and name contains '" + prefix + "'",
      });
      if (pageToken) query.set('pageToken', pageToken);
      const page = await (await this.request(api + '/files?' + query)).json();
      files.push(...(page.files ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return files;
  }

  async allocate() {
    const result = await (await this.request(api + '/files/generateIds?space=appDataFolder&count=1')).json();
    const id = result.ids?.[0];
    if (typeof id !== 'string') throw new Error('Google Drive did not allocate a file ID.');
    return id;
  }

  async read(id: string) {
    return (await this.request(api + '/files/' + encodeURIComponent(id) + '?alt=media')).arrayBuffer();
  }

  async upload(id: string, name: string, data: Blob) {
    const boundary = 'cms_' + crypto.randomUUID();
    const metadata = JSON.stringify({ id, name, parents: ['appDataFolder'], mimeType: data.type });
    const body = new Blob([
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n', metadata,
      '\r\n--' + boundary + '\r\nContent-Type: ' + data.type + '\r\n\r\n', data, '\r\n--' + boundary + '--\r\n',
    ]);
    const response = await this.request(uploads + '/files?uploadType=multipart&fields=id,name', {
      method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body,
    }, true);
    if (response.status === 409) {
      const existing = await (await this.request(api + '/files/' + encodeURIComponent(id) + '?fields=id,name')).json();
      if (existing.name !== name) throw new Error('Google Drive returned an unexpected file for a retried upload.');
    }
  }
}

export { scope as driveScope };
