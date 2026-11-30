// Single import point for AI1's ports. Real path per contract; the temporary shim at src/services/multiuser/index.ts re-exports the mocks until merge.
// Names below marked EXTRA are NOT in contract section 14 (see NEEDS in the hand-over note); AI1 adds them or tells me the real names.
export { useSession, usePermissions, memberService, officeService, conflictService, scoped, accountingScoped } from '../../services/multiuser';
export { money as moneyPort, officeAdmin, tenantService, moveOutService as moveOutPort, journalService } from '../../services/multiuser'; // EXTRA: officeAdmin, tenantService, moveOutService, journalService
export type { Capability, PlanFeature } from '../../services/multiuser';
