/** Workspace storage: Vercel Blob in production, a local folder in development. No user details are stored. */
import { get, put } from '@vercel/blob';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const MAX_BYTES = 4_000_000;

const access = (process.env.BLOB_ACCESS === 'public' ? 'public' : 'private') as 'public' | 'private';
const blobPath = (id: string) => `workspaces/${id}.json`;
const localDir = path.join(process.cwd(), '.data', 'workspaces');

function backend(): 'blob' | 'local' | null {
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) return 'blob';
  if (!process.env.VERCEL) return 'local';
  return null;
}

export class StorageUnavailable extends Error {}

export async function loadWorkspace(id: string): Promise<string | null> {
  const b = backend();
  if (b === 'blob') {
    const res = await get(blobPath(id), { access, useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return new Response(res.stream).text();
  }
  if (b === 'local') {
    try {
      return await readFile(path.join(localDir, `${id}.json`), 'utf8');
    } catch {
      return null;
    }
  }
  throw new StorageUnavailable('Storage is not configured');
}

export async function saveWorkspace(id: string, json: string): Promise<void> {
  const b = backend();
  if (b === 'blob') {
    await put(blobPath(id), json, {
      access,
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 60,
      contentType: 'application/json',
    });
    return;
  }
  if (b === 'local') {
    await mkdir(localDir, { recursive: true });
    await writeFile(path.join(localDir, `${id}.json`), json, 'utf8');
    return;
  }
  throw new StorageUnavailable('Storage is not configured');
}
