import React, { useState } from 'react';
import { FileText, Loader2 } from 'lucide-react';
import { requestPaymentReceipt } from '../../services/pdf/ReceiptService';
import type { InvoiceWithDetails, Payment, Property } from '../../services/database/Database';

const ReceiptButton: React.FC<{
  payment: Payment; invoice: InvoiceWithDetails; property: Property; unit?: string;
  user: { tier?: string } | null; company?: { name?: string; address?: string; phone?: string; email?: string } | null;
}> = ({ payment, invoice, property, unit, user, company }) => {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={busy} title="Get verifiable receipt" className="p-2 text-ink-subtle hover:text-ink"
      onClick={async () => {
        setBusy(true);
        try { await requestPaymentReceipt(payment, invoice, property, unit, user, company); }
        catch (e) { alert((e as Error).message || 'Could not generate receipt. Check your connection and try again.'); }
        finally { setBusy(false); }
      }}>
      {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <FileText className="w-5 h-5" />}
    </button>
  );
};
export default ReceiptButton;
