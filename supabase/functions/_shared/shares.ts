// Helpers shared by the functions that read a share from its link code.
import { db } from './auth.ts';

export { CODE, sha256Hex } from './codes.ts';

/**
 * Who shared it, by first name only (the page is public): the profile's display name, else the name the sign-in
 * provider gave (Google), else nothing.
 */
export async function firstName(owner: string): Promise<string | null> {
  const profile = await db.from('profiles').select('display_name').eq('id', owner).maybeSingle();
  let name = profile.data && profile.data.display_name ? String(profile.data.display_name) : '';
  if (name === '') {
    const { data } = await db.auth.admin.getUserById(owner);
    const meta = (data.user && data.user.user_metadata) || {};
    name = typeof meta.full_name === 'string' ? meta.full_name : typeof meta.name === 'string' ? meta.name : '';
  }
  const first = name.trim().split(/\s+/)[0] || '';
  return first === '' ? null : first.slice(0, 40);
}

