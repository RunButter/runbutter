import { NextResponse } from 'next/server';
import { authorizePrivy } from '@/lib/auth/privy-verify';
import { createAdminClient } from '@/lib/supabase';
import { buildFA3 } from '@/lib/ksef/fa3';
import { mockInvoiceDocument } from '@/lib/crm/mock';

export const runtime = 'nodejs';

const isUuid = (v: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v ?? ''));

/**
 * POST /api/ksef/invoice-xml  Body: { privyUserId, invoiceId }
 * Returns the invoice as a downloadable FA(3) XML for KSeF. Demo ids
 * (never a uuid) export the sample document. (Live KSeF submission is a later phase.)
 */
export async function POST(req: Request) {
  try {
    const { privyUserId, invoiceId } = await req.json();

    // A real id is loaded as the verified caller, and a failure is a failure:
    // handing back the SAMPLE invoice as someone's tax XML is the worst answer.
    let doc: any;
    if (isUuid(invoiceId)) {
      const auth = await authorizePrivy(req, String(privyUserId || ''));
      if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });
      const { data, error } = await createAdminClient().rpc('get_invoice_document', { p_privy: privyUserId, p_id: invoiceId });
      if (error || !data) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
      doc = data;
    } else {
      doc = mockInvoiceDocument(invoiceId || 'sample');
    }

    const xml = buildFA3(doc);
    const name = (doc.number || 'faktura').toString().replace(/[^\w\-]/g, '_');
    return new NextResponse(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}-fa3.xml"`,
      },
    });
  } catch (e: any) {
    console.error('ksef invoice-xml error:', e);
    return NextResponse.json({ error: e?.message || 'KSeF export failed' }, { status: 500 });
  }
}
