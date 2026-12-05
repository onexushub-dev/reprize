// Link and order codes: 22 characters [0-9A-Za-z]; only their SHA-256 is stored. No imports, so pure modules (and
// their tests) can use it without the secrets that auth.ts reads at load.
export const CODE = /^[0-9A-Za-z]{22}$/;

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
