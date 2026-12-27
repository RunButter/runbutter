import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, STORAGE_BUCKETS } from '@/lib/supabase';
import { extractResume } from '@/lib/extract-text';
import { cvPath, loadApplicant } from '@/lib/hr/applicant';
import { rateLimit, clientIp, tooMany } from '@/lib/security/http';

// pdf.js / mammoth need the Node runtime (not Edge).
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/candidates/parse-cv  { candidateId, accessToken }
 *
 * Extracts clean text from the uploaded CV (zero-cost, no LLM), regex-harvests
 * the phone, and stores it so the Postgres FTS index can serve keyword search.
 * Fire-and-forget after upload — it never blocks the application.
 *
 * It used to take a `cvUrl` and fetch it: an unauthenticated proxy that also
 * let anyone overwrite any candidate's résumé text by id.
 */
export async function POST(req: NextRequest) {
  const rl = rateLimit(`parsecv:${clientIp(req)}`, 20);
  if (!rl.ok) return tooMany(rl.retryAfterS);

  const applicant = await loadApplicant(await req.json().catch(() => null));
  if (!applicant) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  if (applicant.resume_parsed_at) return NextResponse.json({ ok: true, already: true });

  const path = cvPath(applicant.cv_url, applicant.id);
  if (!path) return NextResponse.json({ error: 'No CV on this application' }, { status: 400 });

  try {
    const admin = createAdminClient();
    const dl = await admin.storage.from(STORAGE_BUCKETS.CV).download(path);
    if (dl.error || !dl.data) return NextResponse.json({ error: 'Could not read the CV' }, { status: 502 });

    const { text, phone } = await extractResume(Buffer.from(await dl.data.arrayBuffer()), path.split('/').pop() || 'cv');
    const update: Record<string, unknown> = { resume_raw_text: text, resume_parsed_at: new Date().toISOString() };
    if (phone && !applicant.phone) update.phone = phone;

    const { error } = await admin.from('candidates').update(update).eq('id', applicant.id);
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true, chars: text.length });
  } catch (err) {
    console.error('parse-cv error:', err);
    return NextResponse.json({ error: 'Could not read the CV' }, { status: 500 });
  }
}
