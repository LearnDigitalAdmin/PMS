import type { PmsRole } from '../../types/multiuser.ts';

export type MemberRole = Exclude<PmsRole, 'owner'>;
export const ROLE_LABEL: Record<MemberRole, string> = { manager: 'Manager', caretaker: 'Caretaker', accountant: 'Accountant', office_admin: 'Office admin', agent: 'Agent' };
