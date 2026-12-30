import { useId, useState, type UIEvent } from "react";
import type { Conversation, ConversationState, Channel } from "@/types/messages";
import { ConversationItem } from "./ConversationItem";
import { OnlineFilter } from "./CustomerPresence";
import { TransferMenu } from "./TransferMenu";
import { AdvisorFilters } from "./AdvisorFilters";
import { ReplyAdvisorFilters, ReplyFilter, replyCount } from "./ReplyWait";
import type { ReplyCounts } from "@/lib/inbox-wait";
import wait from "./ReplyWait.module.css";
import { CalendarDays, CheckSquare, Hash, Phone, RotateCw, Search, SlidersHorizontal, UserRound, X } from "lucide-react";

// This must remain client-safe: importing the message service here would pull
// server-only channel adapters (and node:crypto) into the browser bundle.
const UNASSIGNED_ADVISOR_FILTER = "__unassigned__";

export type ConversationFilters = {
  channel: Channel | "";
  dateFrom: string;
  dateTo: string;
  phone: string;
  q: string;
  search: string;
  status: ConversationState | "";
  assignedUserId: string;
  unreadOnly: boolean;
  unanswered: boolean;
  withoutHuman: boolean;
  webArchive?: boolean;
  onlineOnly?: boolean;
};

type AdvisorTarget = { id: string; name: string };

interface Props {
  showWebFilter?: boolean;
  activeId?: string;
  advisorTargets?: AdvisorTarget[];
  canBulkTransfer?: boolean;
  canViewAdvisorInbox?: boolean;
  conversations: Conversation[];
  now: number;
  replyCounts?: ReplyCounts;
  filters: ConversationFilters;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  onFiltersChange: (filters: Partial<ConversationFilters>) => void;
  onBulkTransfer?: (advisorId: string) => void;
  onClearSelection?: () => void;
  onLoadMore: () => void;
  onRefresh: () => void;
  onSelect: (id: string) => void;
  onToggleSelected?: (id: string) => void;
  selectedIds?: string[];
  total: number;
}

const FILTERS: Array<{
  id: string;
  label: string;
  status: ConversationState | "";
  unreadOnly?: boolean;
}> = [
  { id: "all", label: "Todos", status: "" },
  { id: "unread", label: "No leídos", status: "", unreadOnly: true },
  { id: "pending", label: "Pendientes", status: "REQUIERE_ASESOR" },
];

function getActiveFilter(filters: ConversationFilters) {
  if (filters.onlineOnly) return "online";
  if (filters.withoutHuman) return "withoutHuman";
  if (filters.unanswered) return "unanswered";
  if (filters.unreadOnly) {
    return "unread";
  }

  return FILTERS.find((filter) => filter.status === filters.status)?.id ?? "all";
}

export function ConversationList({
  showWebFilter,
  activeId,
  advisorTargets = [],
  canBulkTransfer = false,
  canViewAdvisorInbox = false,
  conversations,
  now,
  replyCounts,
  filters,
  hasMore,
  loading,
  loadingMore,
  onFiltersChange,
  onBulkTransfer,
  onClearSelection,
  onLoadMore,
  onRefresh,
  onSelect,
  onToggleSelected,
  selectedIds = [],
  total,
}: Props) {
  const activeFilter = getActiveFilter(filters);
  const advisor = !canViewAdvisorInbox;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [bulkAdvisorId, setBulkAdvisorId] = useState("");
  const filtersId = useId();
  const extraFilterCount = [filters.phone, filters.q, filters.dateFrom, filters.dateTo, filters.webArchive].filter(Boolean).length;

  const leaveSelectionMode = () => {
    setSelectionMode(false);
    setBulkAdvisorId("");
    onClearSelection?.();
  };

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;

    if (remaining < 160 && hasMore && !loadingMore && !loading) {
      onLoadMore();
    }
  };

  return (
    <div className="messages-sidebar">
      <div className="messages-sidebar-header">
        <div className="messages-sidebar-summary">
          {filters.channel === "WEB" || showWebFilter ? <OnlineFilter selected={!!filters.onlineOnly}
            onClick={() => onFiltersChange({
              onlineOnly: !filters.onlineOnly, webArchive: false, status: "", unreadOnly: false,
              unanswered: false, withoutHuman: false,
            })} /> : <span className="messages-sidebar-live">
            <i aria-hidden="true" />
            En vivo
          </span>}
          <span className="messages-result-count" aria-live="polite">
            {loading && conversations.length === 0 ? "Cargando..." : `${conversations.length} de ${total}`}
          </span>
        </div>

        <div className="messages-search-row">
          <div className="messages-field messages-field-grow">
            <Search size={16} />
            <input
              className="messages-search"
              onChange={(event) => onFiltersChange({ search: event.target.value })}
              placeholder="Nombre, celular o código"
              aria-label="Buscar por nombre, celular o código de chat"
              type="search"
              value={filters.search}
            />
          </div>
          <button className="icon-btn" disabled={loading} onClick={onRefresh} title="Actualizar" type="button">
            <RotateCw className={loading ? "spin" : undefined} size={18} />
          </button>
          {advisor && canBulkTransfer && !selectionMode && <TransferMenu onSelect={() => setSelectionMode(true)} />}
        </div>

        <section className="messages-filter-dock" aria-label="Vistas de conversaciones">
          <div className="messages-filter-dock-heading">
            {showWebFilter ? (
              <button type="button" className={`messages-filter-btn ${filters.channel === "WEB" ? "active" : ""}`}
                aria-pressed={filters.channel === "WEB"}
                onClick={() => onFiltersChange({ channel: filters.channel === "WEB" ? "" : "WEB", webArchive: false, status: "", unreadOnly: false, unanswered: false, withoutHuman: false })}>
                Chat Web {filters.channel === "WEB" && <X size={13} aria-hidden="true" />}
              </button>
            ) : <span className="messages-filter-dock-title">{filters.channel === "WEB" ? "Chat Web" : filters.channel === "WHATSAPP" ? "WhatsApp oficial" : "Vistas"}</span>}
            {advisor ? (
              <AdvisorFilters filters={filters} count={extraFilterCount} onChange={onFiltersChange} />
            ) : <button
              aria-controls={filtersId}
              aria-expanded={filtersOpen}
              className={`messages-filter-btn messages-extra-filters ${extraFilterCount ? "active" : ""}`}
              onClick={() => setFiltersOpen((open) => !open)}
              type="button"
            >
              <SlidersHorizontal aria-hidden="true" size={14} />
              Filtros{extraFilterCount ? ` (${extraFilterCount})` : ""}
            </button>}
          </div>
          <div className="messages-filters messages-view-tabs" role="group" aria-label="Vista de conversaciones">
            {FILTERS.map((filter) => (
              <button
                aria-pressed={activeFilter === filter.id}
                className={`messages-filter-btn messages-view-tab ${activeFilter === filter.id ? "active" : ""}`}
                key={filter.id}
                onClick={() =>
                  onFiltersChange({
                    status: filter.status,
                    unreadOnly: Boolean(filter.unreadOnly),
                    unanswered: false,
                    withoutHuman: false,
                  })
                }
                type="button"
              >
                {filter.label}
              </button>
            ))}
            <ReplyFilter active={filters.unanswered} count={replyCount(replyCounts, filters.assignedUserId)}
              withoutHuman={filters.withoutHuman}
              onWithoutHuman={() => onFiltersChange({ withoutHuman: true, unanswered: false, status: "", unreadOnly: false })}
              onClick={() => onFiltersChange({ unanswered: true, withoutHuman: false, status: "", unreadOnly: false })} />
          </div>
        </section>

        {canViewAdvisorInbox && filters.unanswered && <ReplyAdvisorFilters
          advisors={[{ id: "", name: "Todas" }, { id: UNASSIGNED_ADVISOR_FILTER, name: "Sin asignar" }, ...advisorTargets]}
          selected={filters.assignedUserId} counts={replyCounts} onSelect={assignedUserId => onFiltersChange({ assignedUserId })} />}
        {canViewAdvisorInbox && !filters.unanswered ? (
          <label className="messages-advisor-filter">
            <UserRound aria-hidden="true" size={15} />
            <span className="sr-only">Bandeja asignada</span>
            <select
              aria-label="Bandeja asignada"
              onChange={(event) => onFiltersChange({ assignedUserId: event.target.value })}
              value={filters.assignedUserId}
            >
              <option value="">Todas las bandejas</option>
              <option value={UNASSIGNED_ADVISOR_FILTER}>Sin asignar · {replyCount(replyCounts, UNASSIGNED_ADVISOR_FILTER)} por responder</option>
              {advisorTargets.map((advisor) => <option key={advisor.id} value={advisor.id}>{advisor.name} · {replyCount(replyCounts, advisor.id)} por responder</option>)}
            </select>
          </label>
        ) : null}

        {canBulkTransfer && (!advisor || selectionMode) ? (
          <div className="messages-bulk-transfer">
            {!selectionMode ? (
              <button className="messages-filter-btn messages-selection-toggle" onClick={() => setSelectionMode(true)} type="button">
                <CheckSquare aria-hidden="true" size={14} /> Seleccionar y transferir
              </button>
            ) : (
              <>
                <div className="messages-bulk-transfer-heading">
                  <strong>{selectedIds.length ? `${selectedIds.length} seleccionada${selectedIds.length === 1 ? "" : "s"}` : "Selecciona conversaciones"}</strong>
                  <button aria-label="Cancelar selección" className="icon-btn" onClick={leaveSelectionMode} title="Cancelar selección" type="button"><X size={15} /></button>
                </div>
                <div className="messages-bulk-transfer-actions">
                  <select aria-label="Asesor destinatario" onChange={(event) => setBulkAdvisorId(event.target.value)} value={bulkAdvisorId}>
                    <option value="">Transferir a…</option>
                    {advisorTargets.map((advisor) => <option key={advisor.id} value={advisor.id}>{advisor.name}</option>)}
                  </select>
                  <button className="btn btn-primary" disabled={!bulkAdvisorId || selectedIds.length === 0} onClick={() => onBulkTransfer?.(bulkAdvisorId)} type="button">Transferir</button>
                </div>
              </>
            )}
          </div>
        ) : null}

        {filters.webArchive && <span className={wait.orderNote} role="status">Historiales anteriores</span>}
        {filters.unanswered && <span className={wait.orderNote} role="status">Mayor tiempo de espera primero</span>}
        {!advisor && <div className="messages-advanced-filters" id={filtersId} hidden={!filtersOpen}>
          {filters.channel === "WEB" && <label>
            <input type="checkbox" checked={!!filters.webArchive}
              onChange={event => onFiltersChange({ webArchive: event.target.checked, status: "", unreadOnly: false, unanswered: false, withoutHuman: false })} />
            {" "}Ver solo historiales anteriores con datos incompletos o número repetido
          </label>}
          <div className="messages-filter-grid">
            <div className="messages-field">
              <Phone size={15} />
              <input
                className="messages-search"
                inputMode="tel"
                onChange={(event) => onFiltersChange({ phone: event.target.value })}
                placeholder="Número"
                type="search"
                value={filters.phone}
              />
            </div>
            <div className="messages-field">
              <Hash size={15} />
              <input
                className="messages-search"
                onChange={(event) => onFiltersChange({ q: event.target.value })}
                placeholder="Palabra clave"
                type="search"
                value={filters.q}
              />
            </div>
          </div>

          <div className="messages-date-row">
            <label className="messages-date-field">
              <CalendarDays size={14} />
              <input
                aria-label="Fecha desde"
                onChange={(event) => onFiltersChange({ dateFrom: event.target.value })}
                type="date"
                value={filters.dateFrom}
              />
            </label>
            <label className="messages-date-field">
              <CalendarDays size={14} />
              <input
                aria-label="Fecha hasta"
                onChange={(event) => onFiltersChange({ dateTo: event.target.value })}
                type="date"
                value={filters.dateTo}
              />
            </label>
          </div>
        </div>}
      </div>

      <div className="messages-list" onScroll={handleScroll}>
        {conversations.length > 0 ? (
          conversations.map((conversation) => (
            <ConversationItem
              conversation={conversation}
              now={now}
              isActive={conversation.id === activeId}
              isSelected={selectedIds.includes(conversation.id)}
              key={conversation.id}
              onClick={() => onSelect(conversation.id)}
              onToggleSelected={onToggleSelected ? () => onToggleSelected(conversation.id) : undefined}
              selectionMode={selectionMode}
            />
          ))
        ) : (
          <div className="empty-state compact">
            <p>{loading ? "Cargando conversaciones..." : filters.onlineOnly ? "No hay clientes en línea con estos filtros." : filters.unanswered ? "No hay conversaciones por responder." : "No se encontraron conversaciones."}</p>
          </div>
        )}

        {loadingMore ? <div className="messages-list-loader">Cargando más conversaciones...</div> : null}
        {!loadingMore && hasMore ? <div className="messages-list-hint">Desliza para ver más</div> : null}
      </div>
    </div>
  );
}
