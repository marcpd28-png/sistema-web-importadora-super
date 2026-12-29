import type { SessionUser } from "@/lib/auth";

export function hideFromCatalog(operator: Pick<SessionUser, "userId" | "name">) {
  return {
    isVisible: false,
    catalogHiddenBy: operator.userId,
    catalogHiddenByName: operator.name,
    catalogHiddenAt: new Date(),
  };
}

export const publishInCatalog = {
  isVisible: true,
  catalogHiddenBy: null,
  catalogHiddenByName: null,
  catalogHiddenAt: null,
} as const;
