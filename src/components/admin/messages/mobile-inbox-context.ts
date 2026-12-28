"use client";

import { createContext, useContext } from "react";
import type { createInboxDraftStore } from "@/lib/inbox-drafts";

export const MobileInboxContext = createContext<{
  back: () => void;
  drafts: ReturnType<typeof createInboxDraftStore>;
} | null>(null);

export function useMobileInbox() {
  return useContext(MobileInboxContext);
}
