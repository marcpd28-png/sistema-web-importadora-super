"use client";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import Link from "next/link";
import { Bell, House, MessagesSquare, QrCode, X } from "lucide-react";
import { SalesReport } from "./SalesReport";
import { CrmDesk, type CrmDeskActions } from "./CrmDesk";
import { buyingIntent } from "@/lib/advisor-quote";
import { useAdminMobile } from "@/components/admin/use-admin-mobile";
import { advisorMobileDayHref } from "@/lib/advisor-navigation";
import s from "./advisor-tools.module.css";

const url = "/api/admin/conversations/tools";
type Entry = {
  id: string;
  label: string;
  body: string;
  dueAt: string;
  channel: string;
  conversationId: string;
};
type Chat = {
  advisor?: boolean;
  channel: "WHATSAPP" | "MESSENGER" | "WEB";
  conversationId: string;
  customer: string;
  incoming: string;
  disabled: boolean;
  upload?: (file: File) => Promise<string>;
  uploadEndpoint?: string;
  send: (text: string, media?: string, type?: string) => Promise<void>;
};
type Mode = "template" | "payment" | "reminder";
export type AdvisorChatTool = Mode | "records";
export type AdvisorChatTools = { open: (tool: AdvisorChatTool) => void };
const titles = {
  template: "Respuestas rápidas",
  payment: "QR y cuentas",
  reminder: "Seguimientos",
};
async function api(body: object) {
  const result = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!result.ok)
    throw Error(
      (await result.json().catch(() => null))?.error ||
        "No se pudo completar la acción.",
    );
  return result;
}
const defaults = [
  [
    "Envío",
    "El envío se cotiza según el destino y la cantidad. ¿En qué distrito y provincia recibirías tu pedido?",
  ],
  [
    "Cierre",
    "¿Confirmas el modelo y la cantidad? Así revisamos el total y la entrega.",
  ],
  [
    "Abono",
    "¿Pagaste por Yape, Plin o transferencia? Envíame el comprobante y el número de pedido para revisar el abono.",
  ],
];

export function AdvisorTools({
  chat,
  admin = false,
  day = false,
  reminderOnly = false,
  toolsOnly = false,
  ref,
}: {
  chat?: Chat;
  admin?: boolean;
  day?: boolean;
  reminderOnly?: boolean;
  toolsOnly?: boolean;
  ref?: Ref<AdvisorChatTools>;
}) {
  const mobile = useAdminMobile();
  const dialog = useRef<HTMLDialogElement>(null);
  const records = useRef<CrmDeskActions>(null);
  const templatesEnabled = chat && chat.channel !== "WEB";
  const [mode, setMode] = useState<Mode>("reminder");
  const [items, setItems] = useState<Entry[]>([]);
  const [due, setDue] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [label, setLabel] = useState("");
  const [body, setBody] = useState("");
  const [id, setId] = useState("");
  const [date, setDate] = useState("");
  const [now, setNow] = useState(0);
  const locked = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const hasChat = !!chat;
  useEffect(() => {
    if (hasChat) return;
    const refresh = async () => {
      try {
        const r = await fetch(url + "?mode=due", { cache: "no-store" });
        if (r.ok) {
          setDue(await r.json());
          setNow(Date.now());
        }
      } catch {}
    };
    void refresh();
    const timer = setInterval(refresh, 60000);
    window.addEventListener("advisor-reminder", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("advisor-reminder", refresh);
    };
  }, [hasChat]);
  async function run(task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setMsg("");
    try {
      await task();
    } catch (e) {
      setMsg(
        e instanceof Error ? e.message : "Error de conexión. Revisa el chat.",
      );
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  async function load(next: Mode) {
    const res = await fetch(url + "?mode=" + next, { cache: "no-store" });
    if (!res.ok) throw Error("No se pudieron cargar los datos.");
    setItems(await res.json());
  }
  function open(next: Mode) {
    if (next === "template" && !templatesEnabled) return;
    setMode(next);
    setItems([]);
    setConfirmed(false);
    setBody("");
    setId("");
    setLabel("");
    setDate("");
    setNow(Date.now());
    setMsg("");
    dialog.current?.showModal();
    if (next !== "payment") void run(() => load(next));
  }
  useImperativeHandle(ref, () => ({
    open: tool => {
      if (tool === "records") records.current?.open();
      else open(tool);
    },
  }));
  async function save(data: object) {
    await api(data);
    setId("");
    setLabel("");
    setBody("");
    setDate("");
    await load(mode);
    setMsg("Cambios guardados.");
    window.dispatchEvent(new Event("advisor-reminder"));
  }
  async function pay() {
    if (!chat || chat.disabled || !confirmed) return;
    const res = await api({
      kind: "payment",
      confirmed: true,
      channel: chat.channel,
      conversationId: chat.conversationId,
    });
    if (chat.channel !== "WEB") {
      if (!res.headers.get("content-type")?.startsWith("image/jpeg"))
        throw Error("Ficha no disponible.");
      const file = new File([await res.blob()], "QR-cuentas.jpg", {
        type: "image/jpeg",
      });
      if (!alive.current) return;
      let media: string | undefined;
      if (chat.upload) media = await chat.upload(file);
      else {
        const form = new FormData();
        form.append("file", file);
        form.append("folder", "documents");
        const r = await fetch(chat.uploadEndpoint || "/api/admin/uploads", {
          method: "POST",
          body: form,
        });
        if (r.ok) media = (await r.json()).url;
      }
      if (!alive.current) return;
      if (!media) throw Error("No se pudo adjuntar la ficha.");
      await chat.send(
        "Pago por Yape, Plin o transferencia a ORIGINAL J.J. S.A.C. Verifica el titular y envía tu comprobante por aquí. Si ya pagaste, no repitas el pago.",
        media,
        "IMAGE",
      );
    }
    setConfirmed(false);
    dialog.current?.close();
  }
  const intent = chat && buyingIntent(chat.incoming);
  const shortcuts = [
    ["Confirmar pedido", "¿Me confirmas el modelo, la cantidad y si prefieres recojo en tienda o envío?"],
    ["Cotizar envío", "¿En qué distrito y provincia recibirías tu pedido? Con esos datos puedo cotizar el envío."],
  ];
  function prepare([title,text]:string[]) {
    open("template");
    setBody(text);
    setLabel(title);
  }
  function remind(minutes:number) {
    const when = new Date(Date.now()+minutes*60000);
    setDate(new Date(when.getTime()-when.getTimezoneOffset()*60000).toISOString().slice(0,16));
    if (!body.trim()) setBody(intent==="Revisar abono"?"Revisar abono en la aplicación bancaria":"Retomar la cotización");
  }
  return (
    <div className={toolsOnly ? s.dialogHost : chat ? s.bar : s.board} data-advisor-chat={chat?.advisor} data-inbox-tools={!chat && !day || undefined}>
      {toolsOnly && chat ? <CrmDesk ref={records} hideTrigger chat={{channel:chat.channel,conversationId:chat.conversationId}} /> : chat ? (
        <>
          {intent && (templatesEnabled && chat.advisor && intent==="Intención de compra" ?
            <button type="button" className={s.suggest} disabled={chat.disabled} onClick={()=>prepare(shortcuts[0])}>Preparar cierre</button> :
            templatesEnabled && chat.advisor && intent==="Consulta de entrega o cantidad" && /env[ií]|llegar/i.test(chat.incoming) ?
            <button type="button" className={s.suggest} disabled={chat.disabled} onClick={()=>prepare(shortcuts[1])}>Pedir destino</button> :
            <span className={s.intent}>{intent}</span>)}
          <CrmDesk chat={{channel:chat.channel,conversationId:chat.conversationId}}/>
          {templatesEnabled && <button type="button" onClick={() => open("template")}>
            <MessagesSquare size={15} /> Respuestas
          </button>}
          <button
            type="button"
            disabled={chat.disabled}
            onClick={() => open("payment")}
          >
            <QrCode size={15} /> QR y cuentas
          </button>
          <button type="button" onClick={() => open("reminder")}>
            <Bell size={15} /> Recordar
          </button>
        </>
      ) : (
        <>
          {!reminderOnly && !admin && !day && <Link className={s.home} href={mobile ? advisorMobileDayHref : "/asesor"} aria-label="Volver a Mi día"><House size={16}/><span>Mi día</span></Link>}
          {!reminderOnly && <CrmDesk admin={admin}/>}
          <button type="button" onClick={() => open("reminder")}>
            <Bell size={15} /> Seguimientos{" "}
            {due > 0 && <b aria-live="polite">{due} vencidos</b>}
          </button>
          {!reminderOnly && admin && <SalesReport admin />}
          {day && <SalesReport inline/>}
        </>
      )}
      <dialog
        className={s.dialog}
        ref={dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <div className={s.row}>
          <strong>{titles[mode]}</strong>
          <button
            type="button"
            disabled={busy}
            aria-label="Cerrar"
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        {chat && (
          <p>
            Chat de <strong>{chat.customer}</strong>
          </p>
        )}
        {mode === "payment" && chat && (
          <>
            <p>
              Ficha oficial de ORIGINAL J.J. S.A.C. · Yape, Plin y cuentas
              bancarias.
            </p>
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />{" "}
              El cliente confirmó el pedido, el total y la entrega. Aún no
              reportó el pago.
            </label>
            <button
              type="button"
              className={s.primary}
              disabled={busy || !confirmed || chat.disabled}
              onClick={() => void run(pay)}
            >
              Enviar QR y cuentas
            </button>
          </>
        )}
        {mode === "template" && templatesEnabled && (
          <>
            <div className={s.row}>
              {(chat.advisor ? [...defaults,...shortcuts] : defaults).map(([title, text]) => (
                <button
                  type="button"
                  key={title}
                  onClick={() => {
                    setId("");
                    setLabel(title);
                    setBody(text);
                  }}
                >
                  {title}
                </button>
              ))}
            </div>
            {items.map((item) => (
              <div key={item.id} className={s.row}>
                <button
                  type="button"
                  onClick={() => {
                    setLabel(item.label);
                    setBody(item.body);
                    setId(item.id);
                  }}
                >
                  {item.label}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(() => save({ kind: "delete", id: item.id }))
                  }
                >
                  Eliminar
                </button>
              </div>
            ))}
            <input
              placeholder="Nombre de la respuesta"
              aria-label="Nombre de la respuesta"
              value={label}
              maxLength={55}
              onChange={(e) => setLabel(e.target.value)}
            />
            <textarea
              placeholder="Escribe o edita la respuesta"
              aria-label="Respuesta"
              rows={5}
              maxLength={900}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <div className={s.row}>
              <button
                type="button"
                disabled={busy || !body.trim() || !label.trim()}
                onClick={() =>
                  void run(() =>
                    save({
                      kind: "template",
                      id: id || undefined,
                      label,
                      body,
                    }),
                  )
                }
              >
                {id ? "Actualizar" : "Guardar respuesta"}
              </button>
              <button
                type="button"
                disabled={busy || !body.trim() || chat.disabled}
                className={s.primary}
                onClick={() =>
                  void run(async () => {
                    await chat.send(body.trim());
                    dialog.current?.close();
                  })
                }
              >
                Enviar respuesta
              </button>
            </div>
          </>
        )}
        {mode === "reminder" && (
          <>
            {chat && (
              <>
                <p>
                  Aviso interno en tu bandeja. No envía mensajes al cliente.
                </p>
                {chat.advisor && <div className={s.row}>
                  <button type="button" disabled={busy} onClick={()=>remind(30)}>En 30 min</button>
                  <button type="button" disabled={busy} onClick={()=>remind(120)}>En 2 horas</button>
                  <button type="button" disabled={busy} onClick={()=>remind(1440)}>En 24 horas</button>
                </div>}
                <input
                  aria-label="Fecha y hora local"
                  type="datetime-local"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
                <textarea
                  aria-label="Motivo"
                  placeholder="¿Qué queda por resolver?"
                  maxLength={240}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
                <button
                  type="button"
                  className={s.primary}
                  disabled={!date || busy}
                  onClick={() =>
                    void run(() =>
                      save({
                        kind: "reminder",
                        label: chat.customer.trim().slice(0, 100) || "Cliente",
                        body,
                        dueAt: new Date(date).toISOString(),
                        channel: chat.channel,
                        conversationId: chat.conversationId,
                      }),
                    )
                  }
                >
                  Programar seguimiento
                </button>
              </>
            )}
            {!items.length && !busy && !chat && (
              <p>No tienes seguimientos pendientes.</p>
            )}
            {items
              .filter(
                (x) =>
                  !chat ||
                  (x.channel === chat.channel &&
                    x.conversationId === chat.conversationId),
              )
              .map((x) => (
                <div key={x.id} className={s.entry}>
                  <strong>
                    {x.label} · {x.channel}
                  </strong>
                  <span>
                    {Date.parse(x.dueAt) <= now ? "Vencido · " : ""}
                    {new Date(x.dueAt).toLocaleString("es-PE")}
                  </span>
                  {x.body}
                  <div className={s.row}>
                    {!chat && (
                      <a
                        href={
                          "/" +
                          (admin ? "admin" : "asesor") +
                          "/mensajes/" +
                          x.channel.toLowerCase() +
                          "?chat=" +
                          encodeURIComponent(x.conversationId)
                        }
                      >
                        Abrir chat
                      </a>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(() => save({ kind: "delete", id: x.id }))
                      }
                    >
                      Completar
                    </button>
                  </div>
                </div>
              ))}
          </>
        )}
        <p role="status">{busy ? "Procesando…" : msg}</p>
      </dialog>
    </div>
  );
}
