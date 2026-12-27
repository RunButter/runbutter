// Server only. Who may touch a workspace's billing: a verified owner or admin.
import { createAdminClient } from '@/lib/supabase';
import { verifyPrivyToken } from '@/lib/auth/privy-verify';

type Company = { id: string; name: string; plan: string | null; stripe_customer_id: string | null };

export async function billingCompany(req: Request, companyId: unknown): Promise<{ company: Company } | { error: string; status: number }> {
  const v = await verifyPrivyToken(req);
  if (v.status !== 'verified') {
    return v.status === 'unavailable'
      ? { error: 'Sign-in could not be checked just now. Try again in a moment.', status: 503 }
      : { error: 'Your session is invalid or expired. Sign in again.', status: 401 };
  }
  const id = String(companyId ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: 'Missing workspace', status: 400 };

  const admin = createAdminClient();
  const { data: acct } = await admin.from('accounts').select('role')
    .eq('privy_user_id', v.userId).eq('workspace_id', id).limit(1).maybeSingle();
  if (!acct || !['owner', 'admin'].includes(acct.role)) {
    return { error: 'Only an owner or admin of this workspace can manage billing.', status: 403 };
  }
  // workspace_id == company_id (0005).
  const { data: company, error } = await admin.from('companies')
    .select('id, name, plan, stripe_customer_id').eq('id', id).maybeSingle();
  if (error || !company) return { error: 'Workspace not found', status: 404 };
  return { company: company as Company };
}
