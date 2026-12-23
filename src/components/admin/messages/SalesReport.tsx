"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChartColumn, X } from "lucide-react";
import { soles } from "@/lib/advisor-quote";
import s from "./advisor-tools.module.css";

type Stats = {
  name: string;
  paid: number;
  total: number;
  review: number;
  pending: number;
};

export function SalesReport({ admin = false, inline = false }: { admin?: boolean; inline?:boolean }) {
  const [open, setOpen] = useState(false);
  const title = admin ? "Ventas por asesora" : "Mis ventas";

  return (
    <>
      <button type="button" className={admin || inline ? undefined : s.profileSales} aria-haspopup="dialog"
        aria-label={title} title={title} onClick={() => setOpen(true)}>
        <ChartColumn size={15} aria-hidden="true" /> <span>{title}</span>
      </button>
      {/* The mobile sidebar closes when focus moves into the dialog. */}
      {open && createPortal(<SalesDialog title={title} admin={admin} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function SalesDialog({ title, admin, onClose }: { title: string; admin: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [stats, setStats] = useState<Stats[]>();
  const [error, setError] = useState("");

  useEffect(() => {
    dialog.current?.showModal();
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch("/api/admin/conversations/tools?mode=sales", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) throw Error();
        setStats(await res.json());
      } catch {
        if (!controller.signal.aborted) setError("No se pudieron cargar los datos.");
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  return (
    <dialog ref={dialog} className={s.dialog} aria-label={title} onClose={onClose}>
      <div className={s.row}>
        <strong>{title}</strong>
        <button type="button" className={s.salesClose} aria-label="Cerrar" onClick={() => dialog.current?.close()}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {stats ? (
        <>
          <p>
            Últimos 30 días · Pedidos de chat asignados al registrarse desde
            la activación. Las ventas incluyen únicamente abonos verificados
            con atención del equipo.
          </p>
          {!admin && stats.length === 1 ? (
            <dl className={s.personalSales}>
              <dt>Asesora</dt><dd>{stats[0].name}</dd>
              <dt>Pendientes</dt><dd>{stats[0].pending}</dd>
              <dt>Por verificar</dt><dd>{stats[0].review}</dd>
              <dt>Ventas</dt><dd>{stats[0].paid}</dd>
              <dt>Importe</dt><dd>{soles(stats[0].total)}</dd>
            </dl>
          ) : <div className={s.scroll}>
            <table>
              <thead>
                <tr>
                  {[
                    "Asesora",
                    "Pendientes",
                    "Por verificar",
                    "Ventas",
                    "Importe",
                  ].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {stats.map((r, i) => (
                  <tr key={i}>
                    <td>{r.name}</td>
                    <td>{r.pending}</td>
                    <td>{r.review}</td>
                    <td>{r.paid}</td>
                    <td>{soles(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
          <p>
            Los pendientes se agrupan por fecha de pedido y las ventas por
            fecha de verificación.
          </p>
        </>
      ) : <p role="status">{error || "Cargando ventas…"}</p>}
    </dialog>
  );
}
