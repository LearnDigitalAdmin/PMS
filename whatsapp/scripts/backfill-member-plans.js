// One-off: stamp the HO plan (tier, type, storage, trial, expiry, plan name) onto every existing team-member stub
// (users/{nationalId} with creationType "member" / memberOf = rootId). Same rule as the syncMemberPlans trigger.
//   cd whatsapp && npm i && GOOGLE_CLOUD_PROJECT=<project> node scripts/backfill-member-plans.js          (dry run)
//   cd whatsapp && GOOGLE_CLOUD_PROJECT=<project> node scripts/backfill-member-plans.js --apply           (writes)
const admin = require("firebase-admin");
admin.initializeApp();
const db = admin.firestore();
const APPLY = process.argv.includes("--apply");
const FIELDS = ["tier", "type", "storage", "isTrial", "subscriptionExpiry", "subscriptionExpiredAt", "planName", "isPremium"];
const val = (v) => (v === undefined || v === null ? "" : typeof v.toMillis === "function" ? `t${v.toMillis()}` : JSON.stringify(v));

(async () => {
  const stubs = await db.collection("users").where("creationType", "==", "member").get();
  const roots = new Map();
  let changed = 0, same = 0, skipped = 0;
  for (const s of stubs.docs) {
    const d = s.data();
    const rootId = typeof d.memberOf === "string" || typeof d.memberOf === "number" ? String(d.memberOf) : "";
    if (!rootId || rootId === s.id) { skipped++; console.log(`skip ${s.id}: no usable memberOf`); continue; }
    if (!roots.has(rootId)) roots.set(rootId, (await db.collection("users").doc(rootId).get()).data() || null);
    const root = roots.get(rootId);
    if (!root || root.memberOf || root.creationType === "member") { skipped++; console.log(`skip ${s.id}: root ${rootId} missing or not an owner`); continue; }
    const patch = {};
    for (const f of FIELDS) {
      if (val(root[f]) === val(d[f])) continue;
      patch[f] = root[f] === undefined || root[f] === null ? admin.firestore.FieldValue.delete() : root[f];
    }
    if (!Object.keys(patch).length) { same++; continue; }
    changed++;
    console.log(`${APPLY ? "update" : "would update"} ${s.id} (root ${rootId}): ${Object.keys(patch).join(", ")}`);
    if (APPLY) await s.ref.set({ ...patch, planInheritedFrom: rootId }, { merge: true });
  }
  console.log(`${stubs.size} member stubs: ${changed} ${APPLY ? "updated" : "to update"}, ${same} already in sync, ${skipped} skipped${APPLY ? "" : " (dry run, add --apply to write)"}`);
})().catch((e) => { console.error(e); process.exit(1); });
