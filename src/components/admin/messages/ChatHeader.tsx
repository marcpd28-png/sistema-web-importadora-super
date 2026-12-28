"use client";

import { useMemo, useRef, useState } from "react";
import type { Conversation } from "@/types/messages";
import { ConversationStatus } from "./ConversationStatus";
import { ArrowLeft, ArrowRightLeft, CheckCircle, MoreHorizontal, PlayCircle, StopCircle, UserPlus, X } from "lucide-react";
import { useMobileInbox } from "./mobile-inbox-context";
import { DynamicAvatar } from "./ConversationItem";
import { AdvisorDial } from "@/components/web-call";
import { TagButton } from "./InboxBotActions";
import { isReplyOverdue, localReplyWait } from "@/lib/inbox-wait";
import { ReplyBadge, WaitTime } from "./ReplyWait";
import wait from "./ReplyWait.module.css";

type AssignmentViewer = {
  id: string;
  name: string;
  isMessagingOwner: boolean;
};

type AdvisorTarget = {
  id: string;
  name: string;
};

interface Props {
  advisorTargets: AdvisorTarget[];
  assignmentBusy: boolean;
  canManageBot?: boolean;
  conversation: Conversation;
  now: number;
  readOnly?: boolean;
  onToggleBot?: () => void;
  onTakeConversation: () => void;
  onCloseConversation: () => void;
  onBack: () => void;
  onTransferConversation: (advisorId: string) => void;
  viewer: AssignmentViewer;
}

export function ChatHeader({
  advisorTargets,
  assignmentBusy,
  canManageBot = true,
  conversation,
  now,
  readOnly = false,
  onToggleBot,
  onTakeConversation,
  onCloseConversation,
  onBack,
  onTransferConversation,
  viewer,
}: Props) {
  const mobileInbox = useMobileInbox();
  const options = useRef<HTMLDialogElement>(null);
  const { contact, botEnabled, assignedUser } = conversation;
  const pending = localReplyWait(conversation.replyPendingSince);
  const overdue = isReplyOverdue(pending, now);
  const [targetSelection, setTargetSelection] = useState({ scope: "", advisorId: "" });
  const isCurrentAdvisor = assignedUser?.id === viewer.id;
  // A read-only channel only blocks sending customer messages. Messaging
  // owners still need to rebalance its assigned queue between advisors.
  const canTransfer = viewer.isMessagingOwner || (!readOnly && isCurrentAdvisor);
  const transferScope = `${conversation.id}:${assignedUser?.id ?? "unassigned"}`;
  const targetId = targetSelection.scope === transferScope ? targetSelection.advisorId : "";
  const targets = useMemo(
    () => advisorTargets.filter((advisor) => advisor.id !== assignedUser?.id),
    [advisorTargets, assignedUser?.id],
  );

  const assignmentLabel = assignedUser
    ? assignedUser.id === viewer.id
      ? "Asignada a ti"
      : `Asignada a ${assignedUser.name}`
    : "Sin asignar";

  const controls = <>
    <div className="chat-header-assignment" aria-label={`Asignación: ${assignmentLabel}`}>
      {viewer.isMessagingOwner && (conversation.channel === "WHATSAPP" || conversation.channel === "WEB") && (
        <TagButton key={conversation.id} target={{
          channel: conversation.channel === "WEB" ? "web" : "whatsapp", conversationId: conversation.id,
        }} />
      )}
      <span className={`chat-assignment-chip${assignedUser ? "" : " is-unassigned"}`}>{assignmentLabel}</span>
      {canTransfer && targets.length > 0 ? (
        <div className="chat-transfer-control">
          <label className="sr-only" htmlFor={`transfer-${conversation.id}`}>Derivar conversación a</label>
          <select
            disabled={assignmentBusy}
            id={`transfer-${conversation.id}`}
            onChange={(event) => setTargetSelection({ scope: transferScope, advisorId: event.target.value })}
            value={targetId}
          >
            <option value="">Derivar a…</option>
            {targets.map((advisor) => <option key={advisor.id} value={advisor.id}>{advisor.name}</option>)}
          </select>
          <button
            className="btn btn-outline chat-transfer-button"
            disabled={!targetId || assignmentBusy}
            onClick={() => onTransferConversation(targetId)}
            type="button"
          >
            <ArrowRightLeft size={14} /> Transferir
          </button>
        </div>
      ) : null}
    </div>

    {(!botEnabled || readOnly) && <ConversationStatus conversation={conversation} />}

    {!readOnly && conversation.channel === "WEB" && (
      <AdvisorDial key={conversation.id + ":" + conversation.assignedUserId}
        chat={conversation.id} name={contact.name}
        disabled={assignmentBusy || botEnabled || conversation.assignedUserId !== viewer.id} />
    )}
    {!readOnly && conversation.channel !== "WEB" ? <div className="chat-header-actions">
      {canManageBot && botEnabled ? (
        <button className="btn btn-outline" disabled={assignmentBusy} onClick={onToggleBot} type="button">
          <StopCircle size={14} /> Pausar Bot
        </button>
      ) : canManageBot ? (
        <button className="btn btn-outline" disabled={assignmentBusy} onClick={onToggleBot} type="button">
          <PlayCircle size={14} /> Activar Bot
        </button>
      ) : null}

      {viewer.isMessagingOwner && !isCurrentAdvisor && conversation.channel !== "WHATSAPP" ? (
        <button className="btn btn-primary" disabled={assignmentBusy} onClick={onTakeConversation} type="button">
          <UserPlus size={14} /> Tomar
        </button>
      ) : null}

      <button aria-label="Cerrar conversación" className="btn btn-outline chat-header-close" disabled={assignmentBusy} onClick={onCloseConversation} title="Cerrar conversación" type="button">
        <CheckCircle size={14} />
      </button>
    </div> : null}
  </>;

  return (
    <div className="chat-header" data-channel={conversation.channel}>
      <button aria-label="Volver a conversaciones" className="icon-btn chat-header-back" disabled={assignmentBusy} onClick={onBack} type="button">
        <ArrowLeft size={20} />
      </button>
      <div className="chat-header-info">
        <div className="chat-header-avatar">
          {contact.avatar ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img alt={contact.name} src={contact.avatar} style={{ width: "100%", height: "100%", borderRadius: "50%", objectFit: "cover" }} />
          ) : (
            <DynamicAvatar name={contact.name} />
          )}
        </div>
        <div className={wait.chatIdentity} data-overdue={overdue || undefined}>
          <h3 className="chat-header-name" title={contact.name}>{contact.name}</h3>
          <div className="chat-header-meta">
            <span>{conversation.channel === "WEB"
              ? "Chat Web · " + (contact.phone ? contact.phone + " (sin verificar)" : "Sin teléfono")
              : "WhatsApp · " + (contact.phone || contact.phoneNormalized || "Sin teléfono")}</span>
            {pending.needsReply && <ReplyBadge overdue={overdue} />}
            <WaitTime chat={pending} now={now} />
          </div>
        </div>
      </div>

      {mobileInbox ? <>
        <button className="icon-btn mobile-chat-options" type="button" aria-label="Opciones del chat"
          aria-haspopup="dialog" onClick={() => options.current?.showModal()}>
          <MoreHorizontal size={21} aria-hidden="true" />
        </button>
        <dialog ref={options} className="mobile-chat-options-dialog" aria-label="Opciones del chat">
          <div className="mobile-inbox-dialog-heading">
            <h2>Opciones del chat</h2>
            <button className="mobile-inbox-icon" type="button" aria-label="Cerrar opciones" onClick={() => options.current?.close()}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          {controls}
        </dialog>
      </> : controls}
    </div>
  );
}
