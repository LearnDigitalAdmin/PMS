// Records a payment through money.recordPayment and shows the four outcomes: applied, pending, duplicate, conflict.
import { periodLabel } from '../../utils/FormatUtils';
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { moneyPort, usePermissions } from '../shared/ports';
import { api, KES, today, useAsync } from '../shared/data';
import { btnGhost, btnPrimary, Field, Inline, inputCls, Modal } from '../../components/ui/states';

type Outcome = { result: 'applied' | 'pending' | 'duplicate' | 'conflict'; conflictId?: string };
import { useRecordsAsPending } from './paymentModel';

const RecordPaymentModal: React.FC<{ tenantId?: number; invoiceId?: number; onClose: () => void; onDone: () => void }> = ({ tenantId: t0, invoiceId: i0, onClose, onDone }) => {
  const { can } = usePermissions(); const pendingMode = useRecordsAsPending();
  const [tenantId, setTenantId] = useState<number | undefined>(t0); const [invoiceId, setInvoiceId] = useState<number | undefined>(i0);
  const tenants = useAsync(() => (t0 ? Promise.resolve([]) : api.tenants({ status: undefined })), [t0]);
  const invoices = useAsync(() => (tenantId ? api.invoices({ tenantId }) : Promise.resolve([])), [tenantId]);
  const open = useMemo(() => (invoices.data ?? []).filter((i) => i.total - i.amountPaid > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate)), [invoices.data]);
  const inv = open.find((i) => i.id === invoiceId);
  const [amount, setAmount] = useState(''); const [date, setDate] = useState(today()); const [method, setMethod] = useState(pendingMode ? 'cash' : 'mpesa'); const [reference, setReference] = useState(''); const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [out, setOut] = useState<Outcome | null>(null);

  const needsRef = method === 'mpesa' || method === 'bank';
  const amt = Number(amount);
  const valid = !!inv && amt > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && (!needsRef || reference.trim().length >= 4);
  const pick = (id: number) => { setInvoiceId(id); const i = open.find((x) => x.id === id); if (i) setAmount(String(i.total - i.amountPaid)); };

  const submit = async () => {
    if (!inv) return; setBusy(true); setErr(null);
    try { setOut((await moneyPort.recordPayment({ invoiceId: inv.id, amount: amt, paymentDate: date, method, reference: reference.trim() || undefined, notes: notes.trim() || undefined })) as Outcome); }
    catch (e) { setErr(e instanceof Error && e.message.includes('ID_LEASE_EXHAUSTED') ? 'Connect once to keep adding.' : 'Could not record the payment. Please try again.'); }
    finally { setBusy(false); }
  };

  const title = pendingMode ? 'Record cash' : 'Record payment';
  if (out) {
    const copy = {
      applied: { tone: 'ok' as const, head: 'Payment recorded', body: 'It now counts toward the invoice.' },
      pending: { tone: 'warn' as const, head: 'Sent for approval', body: 'It will count once a manager or the owner approves it.' },
      duplicate: { tone: 'info' as const, head: 'Already recorded', body: 'This exact payment is already on the invoice, so nothing was added.' },
      conflict: { tone: 'error' as const, head: 'Sent to Logs', body: 'A different payment for this invoice and day already exists. The office admin or owner will decide which one stands. Yours is held until then.' },
    }[out.result];
    return (
      <Modal title={title} onClose={() => { onDone(); }}>
        <Inline tone={copy.tone}><p className="font-semibold">{copy.head}</p><p className="mt-1">{copy.body}</p></Inline>
        <div className="flex justify-end gap-2">
          {out.result === 'conflict' && can('conflict.view') && <Link to="/logs" className={btnGhost} onClick={onDone}>Open Logs</Link>}
          <button type="button" className={btnPrimary} onClick={onDone}>Done</button>
        </div>
      </Modal>
    );
  };

  return (
    <Modal title={title} onClose={onClose}>
      {!t0 && (
        <Field id="rp-tenant" label="Tenant">
          <select id="rp-tenant" className={inputCls} value={tenantId ?? ''} onChange={(e) => { setTenantId(Number(e.target.value) || undefined); setInvoiceId(undefined); }}>
            <option value="">Choose a tenant</option>{(tenants.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name} · {t.propertyName} {t.unit}</option>)}
          </select>
        </Field>
      )}
      <Field id="rp-inv" label="Invoice" hint={tenantId && !invoices.loading && open.length === 0 ? 'This tenant has no unpaid invoice.' : undefined}>
        <select id="rp-inv" className={inputCls} value={invoiceId ?? ''} disabled={!tenantId || open.length === 0} onChange={(e) => pick(Number(e.target.value))}>
          <option value="">Choose an invoice</option>{open.map((i) => <option key={i.id} value={i.id}>{periodLabel(i.billingMonth)} · {KES(i.total - i.amountPaid)} unpaid</option>)}
        </select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="rp-amt" label="Amount (KES)"><input id="rp-amt" className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></Field>
        <Field id="rp-date" label="Payment date"><input id="rp-date" type="date" className={inputCls} value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field id="rp-method" label="Method">
          <select id="rp-method" className={inputCls} value={method} disabled={pendingMode} onChange={(e) => setMethod(e.target.value)}>
            <option value="cash">Cash</option>{!pendingMode && <><option value="mpesa">M-Pesa</option><option value="bank">Bank</option><option value="other">Other</option></>}
          </select>
        </Field>
        <Field id="rp-ref" label={needsRef ? 'Reference (required)' : 'Reference'} hint={method === 'mpesa' ? 'The M-Pesa code, e.g. QK12ABC' : undefined}><input id="rp-ref" className={inputCls} value={reference} onChange={(e) => setReference(e.target.value.toUpperCase())} /></Field>
      </div>
      <Field id="rp-notes" label="Notes (optional)"><input id="rp-notes" className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      {pendingMode && <Inline tone="info">A manager or the owner approves cash before it counts.</Inline>}
      {err && <Inline tone="error">{err}</Inline>}
      <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button type="button" className={btnPrimary} disabled={!valid || busy} onClick={submit}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{title}</button></div>
    </Modal>
  );
};
export default RecordPaymentModal;
