import { bundleSecret } from "../secretsBundle";
import type { AdminPort } from "./delegate";

/** PMS_DESK_ADMIN_URL (PAY's pmsDeskAdmin URL) and CR_SERVER_KEY (the shared key PAY already checks) live in the app secrets bundle. */
const URL_ = bundleSecret("PMS_DESK_ADMIN_URL");
const KEY = bundleSecret("CR_SERVER_KEY");

export function payAdminPort(fetchImpl: typeof fetch = fetch): AdminPort {
  return {
    async call(body) {
      const url = URL_.value(), key = KEY.value();
      if (!url || !key) return { ok: false, error: { code: "failed-precondition", message: "Office and staff setup is not connected yet" } };
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 110_000);
      try {
        const res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", "x-cr-key": key }, body: JSON.stringify(body), signal: ctl.signal });
        const json = (await res.json()) as { ok?: boolean; data?: unknown; error?: { code?: string; message?: string } };
        if (json.ok) return { ok: true, data: json.data };
        return { ok: false, error: { code: String(json.error?.code ?? "internal"), message: String(json.error?.message ?? "Request refused") } };
      } catch (e) {
        throw new Error(`office/staff service unreachable: ${e instanceof Error ? e.message : e}`);
      } finally { clearTimeout(timer); }
    },
  };
}
