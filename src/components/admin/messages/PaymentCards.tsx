"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Expand, Minimize2, Plus, Send, X } from "lucide-react";
import { maxBatchBytes, maxCardBatch, maxCardBytes, type PaymentCard } from "@/lib/payment-card";
import s from "./advisor-tools.module.css";

const endpoint = "/api/admin/conversations/payment-cards";
type Library = { official: PaymentCard; cards: PaymentCard[]; canManage: boolean };
type Draft = { file: File; name: string; url: string };

async function library() {
  const result = await fetch(endpoint, { cache: "no-store" });
  if (!result.ok) throw Error("No se pudieron cargar las tarjetas.");
  return await result.json() as Library;
}

export function PaymentCards({ busy, disabled, send, error, clearError }: {
  busy: boolean; disabled: boolean; send: (card: PaymentCard) => void; error: string; clearError: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const urls = useRef(new Set<string>());
  const [data, setData] = useState<Library>();
  const [selected, setSelected] = useState("");
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [archive, setArchive] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const card = data?.cards.find(c => c.version === selected) ?? data?.official;
  const blocked = busy || saving;

  useEffect(() => {
    let active = true;
    const previews = urls.current;
    library().then(result => {
      if (active) setData(result);
    }).catch(() => {
      if (active) setProblem("No se pudieron cargar las tarjetas.");
    });
    return () => {
      active = false;
      previews.forEach(url => URL.revokeObjectURL(url));
      previews.clear();
    };
  }, [attempt]);

  function reset() {
    setProblem("");
    clearError();
    setConfirmed(false);
    setArchive(false);
    setZoom(false);
  }

  function choose(version: string) {
    reset();
    setReady(false);
    setFailed(false);
    setSelected(version);
  }

  function removeDraft(draft: Draft) {
    URL.revokeObjectURL(draft.url);
    urls.current.delete(draft.url);
    setDrafts(previous => previous.filter(item => item !== draft));
    setProblem("");
  }

  function add(files: File[]) {
    if (!files.length) return;
    reset();
    if (files.length > maxCardBatch || files.some(f => !f.size || f.size > maxCardBytes) ||
      files.reduce((sum, f) => sum + f.size, 0) > maxBatchBytes) {
      setProblem("Elige hasta 6 imágenes de 5 MB cada una y 10 MB en total.");
      return;
    }
    setReady(false);
    setDrafts(files.map(file => {
      const url = URL.createObjectURL(file);
      urls.current.add(url);
      return { file, name: file.name.replace(/\.[^.]+$/, "").slice(0, 60), url };
    }));
  }

  async function save() {
    if (blocked || !card) return;
    setSaving(true);
    setProblem("");
    const form = new FormData();
    if (archive) form.set("archive", card.version);
    else for (const draft of drafts) {
      form.append("file", draft.file);
      form.append("name", draft.name.trim());
    }
    try {
      const res = await fetch(endpoint, { method: "POST", body: form });
      const result = await res.json().catch(() => null);
      if (!res.ok) throw Error(result?.error || "No se pudo guardar el cambio.");
      drafts.forEach(removeDraft);
      choose(result.version ?? data?.official.version ?? "");
      setData(undefined);
      setAttempt(n => n + 1);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "No se pudieron guardar los cambios.");
    } finally {
      setSaving(false);
    }
  }

  if (!data || !card) return problem ? <p role="alert">{problem} <button type="button" onClick={() => {
    setProblem(""); setAttempt(n => n + 1);
  }}>Reintentar</button></p> : <p role="status">Cargando tarjetas…</p>;

  return <section className={s.pay}>
    {drafts.length ? <>
      <strong>Agregar tarjetas</strong>
      <small>Usa solo cuentas de ORIGINAL J.J. S.A.C. El nombre puede aparecer en el chat del cliente.</small>
      {drafts.map((draft, index) => <div className={s.draft} key={draft.url}>
        <Image unoptimized src={draft.url} alt="" width={76} height={84} />
        <label>
          <small>{draft.file.name}</small>
          <input aria-label={"Nombre de tarjeta " + (index + 1)} value={draft.name} disabled={saving}
            maxLength={60} placeholder="Nombre de la tarjeta" onChange={e => {
              const name = e.target.value;
              setDrafts(items => items.map(item => item === draft ? { ...item, name } : item));
            }} />
        </label>
        <button type="button" aria-label={"Quitar " + draft.file.name} disabled={saving}
          onClick={() => removeDraft(draft)}><X size={16} /></button>
      </div>)}
      <div className={s.row}>
        <button type="button" disabled={saving} onClick={() => drafts.forEach(removeDraft)}>Cancelar</button>
        <button type="button" disabled={saving || drafts.some(d => !d.name.trim())}
          className={s.primary} onClick={save}>{saving ? "Guardando…" : "Guardar tarjetas"}</button>
      </div>
    </> : <>
      <div className={s.payHead}>
        <strong>Tarjeta de pago</strong>
        {data.canManage && <>
          <input ref={picker} hidden type="file" multiple accept="image/jpeg,image/png,image/webp"
            onChange={e => { add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          <button type="button" disabled={blocked} onClick={() => picker.current?.click()}><Plus size={16} /> Agregar imágenes</button>
        </>}
      </div>
      <select aria-label="Tarjeta de pago" disabled={blocked} value={card.version}
        onChange={e => choose(e.target.value)}>
        {[data.official, ...data.cards].map(item =>
          <option key={item.version} value={item.version}>{item.name}</option>)}
      </select>
      <div className={s.payHead}>
        <small>Archivo · {card.filename}</small>
        {data.canManage && card !== data.official && !archive && <button type="button" disabled={blocked}
          onClick={() => { reset(); setArchive(true); }}>Retirar</button>}
      </div>
      {failed ? <p role="alert">No se pudo abrir esta imagen. Elige otra tarjeta o vuelve a abrir la lista.</p> :
        <button type="button" className={s.preview} aria-expanded={zoom} onClick={() => setZoom(!zoom)}>
          <Image key={card.version} unoptimized width={500} height={320} src={endpoint + "?version=" + card.version}
            alt={card.name} onLoad={() => setReady(true)} onError={() => { setReady(false); setFailed(true); }} />
          <span>{zoom ? <><Minimize2 size={14} /> Reducir</> : <><Expand size={14} /> Ampliar</>}</span>
        </button>}
      {archive ? <>
        <p>¿Retirar «{card.name}» de la lista para todo el equipo? Se conservará en los pedidos ya enviados.</p>
        <div className={s.row}>
          <button type="button" disabled={saving} onClick={reset}>Cancelar</button>
          <button type="button" disabled={saving} onClick={save}>Retirar tarjeta</button>
        </div>
      </> : <>
        <label className={s.confirm}>
          <input type="checkbox" checked={confirmed} disabled={blocked || !ready}
            onChange={e => setConfirmed(e.target.checked)} />
          El cliente confirmó el pedido, el total y la entrega. Aún no reportó el pago.
        </label>
        <button type="button" className={s.primary} disabled={blocked || disabled || !confirmed || !ready || failed}
          onClick={() => send(card)}><Send size={16} /> {busy ? "Enviando…" : "Enviar " + card.name}</button>
      </>}
    </>}
    {(problem || error) && <p role="alert">{problem || error}</p>}
  </section>;
}
