// Server only. Who may trigger the follow-ups of a public application.
//
// An applicant has no account; what they have is the access_token
// apply_to_position returned to them. The three routes the form calls used to
// take a bare candidate id (or no id at all: the welcome email took its
// recipient, its text and its LINK from the request, which made our domain an
// open mail relay). Everything is read from the row now.
import { createAdminClient } from '@/lib/supabase';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface Applicant {
  id: string; access_token: string; full_name: string | null; email: string | null; phone: string | null;
  cv_url: string | null; resume_parsed_at: string | null; applied_at: string | null;
  company_id: string; position_id: string | null;
}

export async function loadApplicant(body: any): Promise<Applicant | null> {
  const id = String(body?.candidateId ?? ''), token = String(body?.accessToken ?? '');
  if (!UUID.test(id) || !UUID.test(token)) return null;
  const { data, error } = await createAdminClient()
    .from('candidates')
    .select('id, access_token, full_name, email, phone, cv_url, resume_parsed_at, applied_at, company_id, position_id')
    .eq('id', id).eq('access_token', token).maybeSingle();
  if (error) { console.error('loadApplicant:', error.message); return null; }
  return data as Applicant | null;
}

/** These follow an application by seconds. A day-old one is somebody replaying it. */
export const justApplied = (a: Applicant) =>
  !!a.applied_at && Date.now() - new Date(a.applied_at).getTime() < 60 * 60_000;

/**
 * The object path of a CV in OUR bucket, or null. cv_url is written by the
 * applicant, so it is never fetched as a URL — only read as a path and
 * downloaded from storage.
 */
export function cvPath(cvUrl: string | null, candidateId: string): string | null {
  const m = String(cvUrl ?? '').match(/\/storage\/v1\/object\/(?:public\/)?candidate-cvs\/([^?#]+)/);
  if (!m) return null;
  let path: string;
  try { path = decodeURIComponent(m[1]); } catch { return null; }
  return path.startsWith(`${candidateId}/`) && !path.includes('..') ? path : null;
}
