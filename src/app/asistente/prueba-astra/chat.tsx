"use client";

import Image from "next/image";
import { RotateCcw, SendHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import styles from "@/components/catalog/assistant-workspace.module.css";

type Answer = { text: string; codes: string[]; ai: boolean };
type Turn = { text: string; mine?: boolean; ai?: boolean };
export default function Chat({ ask }: { ask: (text: string, codes: string[], consent: boolean) => Promise<Answer> }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const codes = useRef<string[]>([]);
  const lock = useRef(false);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, busy]);
  async function send(raw: string) {
    const text = raw.trim();
    if (!text || lock.current) return;
    lock.current = true;
    setBusy(true);
    setDraft("");
    setTurns(old => [...old.slice(-78), { text, mine: true }]);
    try {
      const result = await ask(text, codes.current, consent);
      codes.current = result.codes;
      setTurns(old => [...old, { text: result.text, ai: result.ai }]);
    } catch {
      setTurns(old => [...old, { text: "No pude consultar la tienda. Revisa tu sesión y vuelve a intentarlo." }]);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return <main className={styles.page} style={{height:"100dvh"}}>
    <section className={styles.chat} aria-label="Prueba privada de ASTRA">
      <header className={styles.topbar}>
        <Image className={styles.avatar} unoptimized src="/brand/importaciones-super-dayana.png" alt="" width={40} height={40} />
        <div className={styles.identity}><strong>ASTRA · Importaciones Super</strong><span>Prueba privada · Solo consultas</span></div>
        <button aria-label="Reiniciar chat" disabled={busy} onClick={() => { codes.current=[]; setDraft(""); setTurns([]); setConsent(false); }}><RotateCcw size={21}/></button>
      </header>
      <div className={styles.chatBody} role="log" ref={list}>
        <article className={styles.incoming}><p>¿Qué producto buscas? Escribe el nombre o código, o usa el dictado del teclado. No se crean pedidos ni se procesan pagos.</p></article>
        {!turns.length && <div className={styles.prompts}>{["Ventiladores", "Parlantes", "Audífonos"].map(q => <button key={q} onClick={() => void send(q)}>{q}</button>)}</div>}
        {turns.map((m,i) => <article key={i} className={m.mine ? styles.outgoing : styles.incoming}>
          {!m.mine && <small>{m.ai ? "IA + catálogo" : "ASTRA"}</small>}<p>{m.text}</p>
        </article>)}
        {busy && <article className={styles.incoming}>Consultando…</article>}
      </div>
      <label style={{display:"flex",alignItems:"center",gap:10,padding:"9px 16px",background:"white",fontSize:14}}>
        <input type="checkbox" checked={consent} disabled={busy} onChange={e => setConsent(e.target.checked && window.confirm("¿Activar IA para interpretar tus consultas? Se enviarán el mensaje y las opciones visibles a OpenAI. Evita datos personales. GPT-6.3-Astra estándar cuesta US$8 por millón de tokens de entrada y US$40 de salida. Ejemplo sin extras de caché: US$0.028 por 1000 de entrada y 500 de salida. El costo varía según el uso."))}/>
        Usar IA para interpretar consultas (con costo)
      </label>
      <form className={styles.composer} onSubmit={e=>{e.preventDefault();void send(draft);}}>
        <div className={styles.inputBar}><textarea rows={1} maxLength={160} aria-label="Mensaje" placeholder="Mensaje" value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter" && !e.shiftKey && !e.nativeEvent.isComposing){e.preventDefault();void send(draft);}}}/></div>
        <button className={styles.send} disabled={busy || !draft.trim()} aria-label="Enviar"><SendHorizontal/></button>
      </form>
    </section>
  </main>;
}
