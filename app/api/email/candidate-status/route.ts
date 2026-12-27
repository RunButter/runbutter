import { NextResponse } from 'next/server';
import { authorizePrivy } from '@/lib/auth/privy-verify';
import { createAdminClient } from '@/lib/supabase';
import { sendStatusEmail } from '@/lib/status-emails';
import { notifyStageChange } from '@/lib/webhooks';

export const runtime = 'nodejs';

/**
 * POST /api/email/candidate-status
 * Body: { candidateId, status, privyUserId }
 *
 * Sends a candidate a branded status-update email. Used by the candidate
 * detail page (which updates status client-side). The pipeline board goes
 * through /api/candidates/status, which already triggers the same email.
 */
export async function POST(req: Request) {
    try {
        const { candidateId, status, privyUserId } = await req.json();
        if (!candidateId || !status || !privyUserId) {
            return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
        }
        const auth = await authorizePrivy(req, privyUserId);
        if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });

        // Checked HERE, not only inside sendStatusEmail: that one returns early
        // for a status it does not email, and the webhooks below fired anyway.
        const admin = createAdminClient();
        const { data: candidate } = await admin.from('candidates').select('company_id, status').eq('id', candidateId).maybeSingle();
        const { data: member } = candidate
            ? await admin.from('company_users').select('id').eq('privy_user_id', privyUserId).eq('company_id', candidate.company_id).limit(1).maybeSingle()
            : { data: null };
        if (!candidate || !member) return NextResponse.json({ error: 'Candidate not found' }, { status: 404 });
        // Announce what happened, not what the request says happened.
        if (candidate.status !== status) return NextResponse.json({ error: 'That is not the candidate\u2019s current status' }, { status: 409 });

        const result = await sendStatusEmail(candidateId, status, privyUserId);

        // Fan out to the company's webhook integrations (best-effort, never throws)
        await notifyStageChange(candidateId, status);

        return NextResponse.json(result);
    } catch (error: any) {
        console.error('candidate-status email route error:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
