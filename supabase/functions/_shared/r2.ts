// R2 access shared by the Edge Functions (S3 API, signed with aws4fetch).
// Secrets: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET.
import { AwsClient } from 'npm:aws4fetch@1.0.20';

export function env(name: string): string {
  const value = Deno.env.get(name);
  if (value === undefined || value === '') throw new Error(`missing secret ${name}`);
  return value;
}

// R2_ENDPOINT replaces the account's endpoint only for local tests (an S3 server such as MinIO on this machine).
const endpoint = Deno.env.get('R2_ENDPOINT') || `https://${env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`;
const bucketBase = (bucket: string) => `${endpoint}/${bucket}`;
const base = bucketBase(env('R2_BUCKET'));
const r2 = new AwsClient({
  accessKeyId: env('R2_ACCESS_KEY_ID'),
  secretAccessKey: env('R2_SECRET_ACCESS_KEY'),
  service: 's3',
  region: 'auto',
});

/** A presigned URL for one object (query-string signature, so a background upload can use it as is). */
export function presign(key: string, method: 'PUT' | 'GET' | 'HEAD', seconds: number): Promise<string> {
  return presignIn(env('R2_BUCKET'), key, method, seconds);
}

/** The same, in another bucket of the account (the gallery's public bucket). `query` is signed with the URL. */
export async function presignIn(
  bucket: string,
  key: string,
  method: 'PUT' | 'GET' | 'HEAD',
  seconds: number,
  query?: Record<string, string>,
): Promise<string> {
  const path = key.split('/').map(encodeURIComponent).join('/');
  const url = new URL(`${bucketBase(bucket)}/${path}`);
  for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
  url.searchParams.set('X-Amz-Expires', String(seconds));
  const signed = await r2.sign(new Request(url, { method }), { aws: { signQuery: true } });
  return signed.url;
}

function unescapeXml(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

/** Every object key under this prefix (ListObjectsV2, 1000 a page), in R2_BUCKET unless another bucket is named. */
export async function listKeys(prefix: string, bucket?: string): Promise<string[]> {
  const keys: string[] = [];
  let token = '';
  for (;;) {
    const url = new URL(bucket ? bucketBase(bucket) : base);
    url.searchParams.set('list-type', '2');
    url.searchParams.set('prefix', prefix);
    if (token !== '') url.searchParams.set('continuation-token', token);
    const response = await r2.fetch(url.toString());
    if (!response.ok) throw new Error(`list ${prefix}: HTTP ${response.status}`);
    const xml = await response.text();
    for (const match of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(unescapeXml(match[1]));
    const next = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/);
    if (next === null) break;
    token = unescapeXml(next[1]);
  }
  return keys;
}

/** The size of an object in bytes, or null when it is not there (in R2_BUCKET unless another bucket is named). */
export async function objectSize(key: string, bucket?: string): Promise<number | null> {
  const path = key.split('/').map(encodeURIComponent).join('/');
  const response = await r2.fetch(`${bucket ? bucketBase(bucket) : base}/${path}`, { method: 'HEAD' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`head ${key}: HTTP ${response.status}`);
  return Number(response.headers.get('content-length') || '0');
}

export async function deleteKey(key: string, bucket?: string): Promise<void> {
  const path = key.split('/').map(encodeURIComponent).join('/');
  const response = await r2.fetch(`${bucket ? bucketBase(bucket) : base}/${path}`, { method: 'DELETE' });
  // 404: already gone, which is what we want.
  if (!response.ok && response.status !== 404) throw new Error(`delete ${key}: HTTP ${response.status}`);
}

/** Deletes every file of a share (shares/<id>/...). Returns how many files were deleted. */
export async function deleteShareFiles(shareId: string): Promise<number> {
  const keys = await listKeys(`shares/${shareId}/`);
  for (const key of keys) await deleteKey(key);
  return keys.length;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
