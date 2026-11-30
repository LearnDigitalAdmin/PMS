// One-line team/office summaries per plan, derived from PLAN_MATRIX (contract section 3.2) so pricing copy can never drift from the limits.
import { PLAN_MATRIX, type PlanId } from '../../types/multiuser.ts';

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
/** e.g. "Up to 3 team members" or "1 branch office, 10 agents". Empty string for plans with no team features. */
export function teamLine(plan: string): string {
  const m = (PLAN_MATRIX as Record<string, (typeof PLAN_MATRIX)[PlanId] | undefined>)[plan];
  if (!m || (m.landlordStaff === 0 && !m.agency)) return '';
  if (!m.agency) return `Up to ${n(m.landlordStaff, 'team member')}`;
  return [n(m.offices, 'branch office'), n(m.agents, 'agent'), m.accountants ? n(m.accountants, 'accountant') : ''].filter(Boolean).join(', ');
}
export const CUSTOM_PLAN_BLURB = 'Need more offices, agents or accountants? Talk to us and we will set up the numbers that fit your agency.';
