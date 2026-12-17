"use client";

import dynamic from "next/dynamic";
import { MessageSquarePlus } from "lucide-react";
import { useState } from "react";
import type { Target } from "@/lib/bot-studio/logic";
import css from "./BotStudio.module.css";

// Advisors never need the admin editor. Download the proposal form on demand.
export const TagButton = dynamic(() => import("./BotStudio").then(m => m.TagButton));
const TeachButton = dynamic(() => import("./BotStudio").then(m => m.TeachButton));
const SuggestionDialog = dynamic(() => import("./SuggestionDialog"));

export type CoachingContext = Target & { question: string; reply: string; admin: boolean };

export function CoachButton({ context }: { context: CoachingContext }) {
  const [open, setOpen] = useState(false);
  if (context.admin) return <TeachButton seed={context} />;
  return <>
    <button type="button" className={css.teach} onClick={() => setOpen(true)}>
      <MessageSquarePlus size={13} /> Sugerir mejora
    </button>
    {open && <SuggestionDialog context={context} close={() => setOpen(false)} />}
  </>;
}
