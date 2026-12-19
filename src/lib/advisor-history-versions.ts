import { createHash, randomUUID } from "node:crypto";
import type { SocialMessage } from "./social-inbox";

type Page = { data: SocialMessage[]; nextCursor: string | null; botEnabled: boolean };
type Snapshot = {
  token: string; revision: string; at: number;
  fingerprints: Map<string, string>; cursor: string | null; botEnabled: boolean;
};

// Only fingerprints live on the server. The caller must authorize each request,
// including requests with a matching version and no response body.
export function createAdvisorVersions() {
  const latest = new Map<string, Snapshot>();
  function prior(key: string, token: string | null) {
    const old = latest.get(key);
    return old && token === old.token && Date.now() - old.at < 120000 ? old : undefined;
  }
  return {
    unchanged(key: string, token: string | null, revision: string) {
      const old = prior(key, token);
      return old && old.revision === revision && Date.now() - old.at < 20000;
    },
    encode(key: string, token: string | null, revision: string, page: Page) {
      const old = prior(key, token);
      const fingerprints = new Map(page.data.map(row => [
        row.id, createHash("sha256").update(JSON.stringify(row)).digest("base64url"),
      ]));
      const changed = page.data.filter(row => old?.fingerprints.get(row.id) !== fingerprints.get(row.id));
      const order = [...fingerprints.keys()];
      const same = old && !changed.length && page.nextCursor === old.cursor && page.botEnabled === old.botEnabled &&
        order.length === old.fingerprints.size && [...old.fingerprints.keys()].every((id, i) => order[i] === id);
      const version = same ? old.token : randomUUID();
      latest.delete(key);
      if (latest.size >= 256) latest.delete(latest.keys().next().value!);
      latest.set(key, { token: version, revision, at: Date.now(), fingerprints, cursor: page.nextCursor, botEnabled: page.botEnabled });
      if (same) return null;
      if (!old || changed.length === page.data.length) return { ...page, version };
      return { data: changed, order, nextCursor: page.nextCursor, botEnabled: page.botEnabled, version };
    },
  };
}
