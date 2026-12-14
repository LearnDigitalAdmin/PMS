// One place for plan-tier rules. 'custom' is a negotiated enterprise-grade plan: it must get everything 'enterprise' gets.
export const isEnterpriseTier = (t?: unknown): boolean => t === 'enterprise' || t === 'custom';
