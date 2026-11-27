# Accounting v2: collected money, commission, fees, transcripts, online-first sync

One engine decides every number the app shows about rent: `src/services/accounting/rentAccounting.ts` (pure, no database, no UI).
The property Economics tab, the landlord transcript, the agent dashboard and the Landlord Watch mirror all call it through
`src/services/database/AccountingService.tsx`, so they cannot disagree. Run its tests with `npm run test:accounting` (30 tests,
including a 400-case randomized check that the funds balance to the cent).

## The rules
| # | Rule | Where it is enforced |
|---|------|----------------------|
| 1 | **Collected, not billed.** Only money received counts; a part-paid invoice counts what was paid. | `allocateInvoice` |
| 2 | **Rent first.** Money on an invoice settles its base rent, then water, power, other. | `allocateInvoice` |
| 3 | **Commission is on rent collected only.** Never on bills, never on unpaid rent. | `commissionOn` / `buildPropertyMonth` |
| 4 | **Collection costs are the agent's.** A platform payment costs (Paystack share + platform fee). That comes out of the agent's commission. The landlord is owed `rent - commission - agreed costs`, whatever channel the tenant used. | `statement` never contains a fee line (tested); `agent.netCommission = commission - collectionCost` |
| 5 | **Bills switch.** Bills collected are added to the landlord's payout or kept out of it. They never earn commission either way. | `includeBills` |
| 6 | **Agreed costs** deduct from the landlord. Each is the agent's own fee (agent income) or a third-party cost the agent passes on. | `AgreedCost.retainedByAgent` |
| 7 | **Money balances.** `inHand = owedToLandlord + owedToThirdParties + billsKept + overpaymentHeld + agentKeeps`. | `funds.balances`, shown in the UI |

Worked example, KES 10,000 rent, 10% commission, Solo plan, paid through the platform:
tenant pays 10,050; Paystack 150 of which the tenant's 50 is already covered, so the agent's Paystack share is 100; platform fee 0.50% = 50;
collection cost 150. Landlord is owed **9,000**. The agent receives 9,850 from the platform, passes 9,000 on and keeps **850** (commission 1,000 - cost 150).

## Fee schedule (v2)
Platform fee by plan: Free 0.75% | Solo 0.50% | Business 0.40% | Pro 0.25% | Enterprise 0.15%.
Paystack share = 1.5% of rent (cap KES 3,000) minus the tenant's own 0.5% surcharge (cap KES 150), which is why it rises above KES 30,000 rent.
The retired Starter plan (`starter` / `low`) pays the Free rate. Source of truth is PAY `functions/src/desk/rentFees.ts`; PMS mirrors it in
`feeSchedule.ts` and both repos pin the same vectors (KES 10,000 -> 9,825 / 9,850 / 9,860 / 9,875 / 9,885 received).
PAY stamps the exact cost on every transaction (`collectionCostMinor`, `feeVersion: 2`); PMS stores it per payment in `system_payments`.
A platform payment whose transaction record has not reached the device yet is estimated from the schedule and flagged.

## Data
New tables: `system_payments` (platform payment ledger, one row per Paystack reference), `platform_charges` (plan + SMS payments, fetched
through the `pmsAccountingBilling` callable), `external_incomes`, `sync_outbox`. New columns: transcript accounting fields,
`transcript_items.source` (`auto` rebuilt from invoices every time, `manual` the agent's own, never touched) and `retained_by_agent`,
`properties.include_bills_default`, `business_expenses.uid/deleted/ends_month`.

## Transcripts
Keyed by (property, month). **One click** builds it from what was collected. Draft: refresh / customize / finalize. Finalized or sent is a frozen record:
later payments are flagged (`isStale`) and only enter it if the agent re-opens it. Transaction and platform fees are never on the landlord's statement or in the Landlord Watch mirror.
"Outstanding Arrears" is no longer deducted (it was uncollected money already left out of income); unpaid rent is reported beside the statement instead.

## Agent dashboard
Revenue: commission (gross) + agent fees + other income. Less cost of collecting rent = gross profit. Less operating expenses (categories, recurring
expenses carried forward month to month, plan subscription spread over its period, SMS credits) = net income. Balance sheet balances by construction and says cash is derived.
CSV export for the accountant. Other income (consulting, own rentals, sales commissions, ...) is added and edited in the Other Income tab and syncs across devices.

## Online first
`src/services/sync/SyncCoordinator.ts`. Every change is pushed at once when online; when it cannot be, it waits in `sync_outbox` (survives app restarts) and is retried.
Unsent changes are always pushed BEFORE anything is pulled. It re-syncs on reconnect, on returning to the app and on a 30 s heartbeat (pull at most every 5 min).
The top bar chip shows online / offline / N changes waiting / sync problem, and a tap syncs now. Plans without cloud storage stay on the device by design.
Conflicts: newest change wins, same rule on every device. Expense/income deletes are tombstones.

## Retention
The monthly cleanup used to delete invoices, payments and expenses older than 18 months. It no longer touches financial records (only derived caches).
