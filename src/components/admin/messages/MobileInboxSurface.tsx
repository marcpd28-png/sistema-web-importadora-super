"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { useAdminMobile } from "@/components/admin/use-admin-mobile";
import { mobileChannels } from "@/lib/mobile-inbox";
import { createInboxDraftStore } from "@/lib/inbox-drafts";
import { MobileInbox } from "./MobileInbox";
import { MobileInboxContext } from "./mobile-inbox-context";

export function MobileInboxSurface({ base, draftScope, children }: {
  base: "/admin/mensajes" | "/asesor/mensajes";
  draftScope: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const mobile = useAdminMobile();
  const linkedChat = Boolean(params.get("chat"));
  const list = pathname === base && !linkedChat;
  const detail = linkedChat && Object.keys(mobileChannels).some(channel => pathname === base + "/" + channel);
  const fromList = useRef("");
  const back = useCallback(() => {
    if (fromList.current && fromList.current === pathname + "?" + params.toString()) router.back();
    else router.push(base, { scroll: false });
  }, [base, params, pathname, router]);
  const drafts = useMemo(() => {
    if (!mobile) return null;
    let storage: Storage | undefined;
    try { if (draftScope !== "anonymous") storage = window.sessionStorage; } catch { /* Use memory if unavailable. */ }
    return createInboxDraftStore(draftScope + ":local", storage, Date.now, 4096);
  }, [draftScope, mobile]);
  useEffect(() => {
    if (!drafts) return;
    window.addEventListener("super:inbox-logout", drafts.clear);
    return () => window.removeEventListener("super:inbox-logout", drafts.clear);
  }, [drafts]);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!mobile || !viewport || (!list && !detail)) return;
    const style = document.documentElement.style;
    const update = () => {
      if (viewport.scale === 1) style.setProperty("--mobile-inbox-height", viewport.height + "px");
    };
    update();
    viewport.addEventListener("resize", update);
    window.addEventListener("resize", update);
    return () => {
      viewport.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
      style.removeProperty("--mobile-inbox-height");
    };
  }, [detail, list, mobile]);
  const value = useMemo(() => drafts && detail ? { back, drafts } : null, [back, detail, drafts]);

  return (
    <MobileInboxContext.Provider value={value}>
      <div className="mobile-inbox-slot" hidden={!list}>
        {mobile && <MobileInbox active={list} base={base} onOpen={href => { fromList.current = href; }} />}
      </div>
      {(!mobile || !list) && <div className="legacy-inbox-surface" data-mobile-detail={detail || undefined}>
        {detail && <Link className="mobile-inbox-detail-return" href={base} prefetch={false}>
          <ArrowLeft size={20} aria-hidden="true" /> Volver a Mensajes
        </Link>}
        {children}
      </div>}
    </MobileInboxContext.Provider>
  );
}
