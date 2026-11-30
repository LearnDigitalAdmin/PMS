// TEMPORARY SHIM (integration): re-exports the AI2 in-memory ports so the UI runs before AI1's real ports (session, scoped
// repository, money gate, services) replace it. The real file keeps the same export names (contract section 14 + 17).
export * from './__mocks__/index.ts';
