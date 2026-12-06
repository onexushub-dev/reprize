// Deletes the files of events whose availability ended more than 7 days ago (the download window of whoever bought on
// the last day), in both buckets, then closes them: games, clips, athletes and tags go, orders stay
// (supabase/migrations/20261206020000_event_availability.sql). Called every day by pg_cron. The files on the Studio's
// Mac are never touched.
//
// Secrets: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_EVENTS_PUBLIC_BUCKET, CRON_KEY.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY come with every Edge Function.
import { createClient } from 'npm:@supabase/supabase-js@2';

import { deleteKey, env, json, listKeys } from '../_shared/r2.ts';

const BATCH = 10;

const cronKey = env('CRON_KEY');
const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const privateBucket = env('R2_BUCKET');
const publicBucket = Deno.env.get('R2_EVENTS_PUBLIC_BUCKET') || privateBucket;

/** Every file of an event: originals under events-private/<id>/ (and any original kept elsewhere), the rest under
 * events/<id>/. Returns how many were deleted. */
async function deleteEventFiles(eventId: string): Promise<number> {
  const { data, error } = await db.from('event_clips').select('original_key').eq('event_id', eventId);
  if (error) throw error;
  const kept = await listKeys(`events-private/${eventId}/`, privateBucket);
  const loose = ((data || []) as { original_key: string | null }[])
    .map((c) => c.original_key)
    .filter((k): k is string => !!k && !kept.includes(k));
  const pub = await listKeys(`events/${eventId}/`, publicBucket);
  for (const key of kept) await deleteKey(key, privateBucket);
  for (const key of loose) await deleteKey(key, privateBucket);
  for (const key of pub) await deleteKey(key, publicBucket);
  return kept.length + loose.length + pub.length;
}

Deno.serve(async (req) => {
  if (req.headers.get('x-cron-key') !== cronKey) return json({ error: 'forbidden' }, 403);

  const { data, error } = await db.rpc('events_to_clean', { p_limit: BATCH });
  if (error) return json({ error: error.message }, 500);
  const ids = (data || []) as string[];

  const cleaned: string[] = [];
  const failed: { id: string; error: string }[] = [];
  let files = 0;
  for (const id of ids) {
    try {
      files += await deleteEventFiles(id);
      cleaned.push(id);
    } catch (e) {
      failed.push({ id, error: String(e) });
    }
  }

  if (cleaned.length > 0) {
    const marked = await db.rpc('mark_events_cleaned', { p_ids: cleaned });
    if (marked.error) return json({ error: marked.error.message, cleaned: 0, files, failed }, 500);
  }
  if (failed.length > 0) console.error('expire-events failures', JSON.stringify(failed));
  return json({ cleaned: cleaned.length, files, failed: failed.length });
});
