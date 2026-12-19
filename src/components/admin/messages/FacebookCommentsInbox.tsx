"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight, Check, CheckCheck, CheckCircle2, ChevronDown, CircleAlert, Clock3, FlaskConical, Globe2, Headphones, Image as ImageIcon, Lightbulb, MessageCircle, MessageSquareText, Projector, RotateCcw, Search, Send, ShieldCheck, Sparkles, X } from "lucide-react";
import { addFacebookDemoReply, facebookDemoComments, facebookDemoPosts, filterFacebookDemoComments, initialFacebookDemoState, isDemoResolved, type FacebookDemoPost } from "@/lib/facebook-comments-demo";
import { facebookCommentsPermissionAudit as audit } from "@/lib/facebook-comments-permissions";
import { updateFacebookDemo, useFacebookDemo } from "./facebook-comments-demo-store";
import styles from "./FacebookCommentsInbox.module.css";

function FacebookMark({ small = false }: { small?: boolean }) {
  return <span aria-hidden="true" className={`${styles.facebook} ${small ? styles.facebookSmall : ""}`}>f</span>;
}

function PostArtwork({ post, small = false }: { post: FacebookDemoPost; small?: boolean }) {
  const Icon = post.category === "projector" ? Projector : post.category === "audio" ? Headphones : Lightbulb;
  return <div className={`${styles.artwork} ${styles[post.category]} ${small ? styles.artworkSmall : ""}`} aria-hidden="true">
    {!small && <><span className={styles.artBrand}>SUPER<span>IMPORTACIONES</span></span><span className={styles.artCaption}>{post.caption}</span><strong>{post.headline}</strong></>}
    <div className={styles.artObject}><Icon strokeWidth={1.1} /></div>
    {!small && <span className={styles.artFoot}>DESCUBRE ALGO NUEVO.</span>}
  </div>;
}

function PostCard({ post }: { post: FacebookDemoPost }) {
  return <div className={styles.postCard}>
    <div className={styles.postAccount}><div className={styles.brandAvatar}>S</div><div><strong>Importaciones Super</strong><span>Publicación de ejemplo · <Globe2 size={11} /></span></div><FacebookMark small /></div>
    <PostArtwork post={post} />
    <div className={styles.postCopy}><strong>{post.title}</strong><p>{post.text}</p></div>
    <div className={styles.postFooter}><MessageCircle size={14} /> {facebookDemoComments.filter(comment => comment.postId === post.id).length} comentarios de ejemplo</div>
  </div>;
}

export function FacebookCommentsInbox() {
  const state = useFacebookDemo();
  const [selectedId, setSelectedId] = useState(facebookDemoComments[0].id);
  const [filter, setFilter] = useState<"all" | "pending" | "resolved">("all");
  const [search, setSearch] = useState("");
  const [postFilter, setPostFilter] = useState("all");
  const [mobileDetail, setMobileDetail] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [quickReplies, setQuickReplies] = useState(false);
  const permissions = useRef<HTMLDialogElement>(null);
  const postDialog = useRef<HTMLDialogElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const threadEnd = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const comment = facebookDemoComments.find(item => item.id === selectedId)!;
  const post = facebookDemoPosts.find(item => item.id === comment.postId)!;
  const items = filterFacebookDemoComments(state, filter, search, postFilter);
  const pending = facebookDemoComments.filter(item => !isDemoResolved(item, state)).length;
  const resolved = isDemoResolved(comment, state);
  const draft = state.drafts[comment.id] ?? "";
  const replies = state.replies[comment.id] ?? [];
  const replyCount = replies.length + (comment.reply ? 1 : 0);
  const setDraft = (value: string) => updateFacebookDemo(previous => ({ ...previous, drafts: { ...previous.drafts, [comment.id]: value } }));

  function select(id: string) {
    setSelectedId(id); setMobileDetail(true); setFeedback(""); setQuickReplies(false);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || draft.trim().length > 2000 || submitting.current) return;
    submitting.current = true;
    // Preview only: this action deliberately has no fetch, form action or provider call.
    const saved = updateFacebookDemo(previous => addFacebookDemoReply(previous, comment.id, {
      id: crypto.randomUUID(), text: draft, createdAt: new Date().toISOString(),
    }));
    setFeedback(saved ? "Respuesta de prueba guardada. No se publicó en Facebook." : "Respuesta de prueba creada en esta pestaña. El navegador no permite guardarla al cerrar.");
    setQuickReplies(false);
    requestAnimationFrame(() => { threadEnd.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); submitting.current = false; textarea.current?.focus(); });
  }

  function toggleResolved() {
    const saved = updateFacebookDemo(previous => ({ ...previous, resolved: { ...previous.resolved, [comment.id]: !isDemoResolved(comment, previous) } }));
    setFeedback(`${resolved ? "Marcado como pendiente" : "Marcado como atendido"} en ${saved ? "este navegador" : "esta pestaña"}.`);
  }

  return <section className={styles.workspace} aria-label="Bandeja de comentarios de Facebook">
    <header className={styles.header}>
      <div className={styles.heading}><FacebookMark /><div><div className={styles.eyebrow}>CENTRO DE MENSAJES / COMENTARIOS</div><h1>Comentarios de Facebook</h1><p>Convierte cada consulta pública en una buena conversación.</p></div></div>
      <button className={styles.connectionButton} aria-label="Conexión pendiente: ver permisos" onClick={() => permissions.current?.showModal()}><span className={styles.amberDot} /><span>Conexión pendiente</span><ChevronDown size={14} /></button>
    </header>

    <div className={styles.previewNotice}><FlaskConical size={17} /><p><strong>Prueba tu nueva bandeja.</strong> Comentarios de ejemplo; tus respuestas se guardan en este navegador.</p><button onClick={() => permissions.current?.showModal()}>Ver permisos <ArrowUpRight size={14} /></button></div>

    <div className={`${styles.inbox} ${mobileDetail ? styles.showDetail : ""}`}>
      <aside className={styles.listPane} aria-label="Lista de comentarios">
        <div className={styles.listControls}>
          <div className={styles.listTitle}><h2>Comentarios</h2><span>{facebookDemoComments.length}</span></div>
          <label className={styles.search}><Search size={17} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar persona o comentario…" aria-label="Buscar comentarios" />{search && <button onClick={() => setSearch("")} aria-label="Limpiar búsqueda"><X size={14} /></button>}</label>
          <div className={styles.filters} aria-label="Filtrar por estado">
            {([{ key: "all", label: "Todos", count: facebookDemoComments.length }, { key: "pending", label: "Pendientes", count: pending }, { key: "resolved", label: "Atendidos", count: facebookDemoComments.length - pending }] as const).map(item => <button key={item.key} aria-pressed={filter === item.key} onClick={() => setFilter(item.key)}>{item.label}<span>{item.count}</span></button>)}
          </div>
          <label className={styles.postFilter}><ImageIcon size={14} /><select value={postFilter} onChange={event => setPostFilter(event.target.value)} aria-label="Filtrar por publicación"><option value="all">Todas las publicaciones</option>{facebookDemoPosts.map(post => <option key={post.id} value={post.id}>{post.title}</option>)}</select></label>
        </div>
        <div className={styles.commentList}>
          {items.map(item => {
            const itemResolved = isDemoResolved(item, state);
            const itemPost = facebookDemoPosts.find(post => post.id === item.postId)!;
            return <button key={item.id} className={`${styles.commentItem} ${selectedId === item.id ? styles.selected : ""}`} onClick={() => select(item.id)} aria-current={selectedId === item.id ? "true" : undefined}>
              <span className={`${styles.avatar} ${styles[item.color]}`}>{item.initials}<FacebookMark small /></span>
              <span className={styles.commentSummary}><span className={styles.commentName}><strong>{item.author}</strong><time>{item.time}</time></span><span className={styles.excerpt}>{item.text}</span><span className={styles.itemBottom}><span><ImageIcon size={11} />{itemPost.title}</span>{itemResolved ? <CheckCheck size={15} aria-label="Atendido" className={styles.doneIcon} /> : <span className={styles.unreadDot} aria-label="Pendiente" />}</span></span>
            </button>;
          })}
          {items.length === 0 && <div className={styles.empty}><Search size={28} /><strong>No hay comentarios aquí</strong><p>Prueba otra búsqueda o cambia los filtros.</p><button onClick={() => { setSearch(""); setFilter("all"); setPostFilter("all"); }}>Ver todos</button></div>}
        </div>
        <div className={styles.listFooter}><span className={styles.localDot} />{items.length} comentarios · Vista de ejemplo</div>
      </aside>

      <section className={styles.threadPane} aria-label={`Hilo de ${comment.author}`}>
        <div className={styles.threadHeader}>
          <button className={styles.mobileBack} onClick={() => setMobileDetail(false)} aria-label="Volver a los comentarios"><ArrowLeft size={19} /></button>
          <span className={`${styles.avatar} ${styles[comment.color]}`}>{comment.initials}</span>
          <div className={styles.threadPerson}><h2>{comment.author}</h2><span><Globe2 size={12} /> Comentario público</span></div>
          <button className={`${styles.resolveButton} ${resolved ? styles.resolved : ""}`} onClick={toggleResolved}>{resolved ? <CheckCheck size={16} /> : <Check size={16} />}<span>{resolved ? "Atendido" : "Marcar atendido"}</span></button>
        </div>
        <button className={styles.postContext} onClick={() => postDialog.current?.showModal()}><PostArtwork post={post} small /><span><small>COMENTÓ EN TU PUBLICACIÓN</small><strong>{post.title}</strong></span><ArrowUpRight size={16} /></button>
        <div className={styles.threadScroll}>
          <div className={styles.dateSeparator}><span>Hoy · conversación de ejemplo</span></div>
          <article className={styles.incoming}><span className={`${styles.avatar} ${styles[comment.color]}`}>{comment.initials}</span><div><div className={styles.bubble}><strong>{comment.author}</strong><p>{comment.text}</p></div><div className={styles.messageMeta}><time>{comment.time}</time><span>Comentario de Facebook</span></div></div></article>
          {(comment.reply ? [{ id: "seed", text: comment.reply, createdAt: "" }, ...replies] : replies).map(reply => <article className={styles.outgoing} key={reply.id}><div><div className={styles.bubble}><strong><span>Importaciones Super</span><span className={styles.replyTag}>Página</span></strong><p>{reply.text}</p></div><div className={styles.messageMeta}><FlaskConical size={11} /><span>{reply.id === "seed" ? "Respuesta de ejemplo" : "Respuesta de prueba · solo local"}</span>{reply.createdAt && <time>{new Date(reply.createdAt).toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" })}</time>}</div></div><span className={styles.brandAvatar}>S</span></article>)}
          {replyCount === 0 && <div className={styles.firstReply}><MessageSquareText size={19} /><p>La siguiente respuesta puede ser el inicio de una venta.</p></div>}
          <div ref={threadEnd} />
        </div>
        <div className={styles.composerArea}>
          {feedback && <p className={styles.feedback} role="status"><CheckCircle2 size={14} />{feedback}</p>}
          <div className={styles.replyMode}><span><Globe2 size={13} /><strong>Respuesta pública</strong><span className={styles.modeDot}>·</span>como Importaciones Super</span><span className={styles.testBadge}>PRUEBA LOCAL</span></div>
          {quickReplies && <div className={styles.quickOptions} aria-label="Respuestas rápidas">{[
            ["Saludar", `¡Hola, ${comment.author.split(" ")[0]}! Gracias por escribirnos. ¿En qué podemos ayudarte?`],
            ["Consultar envío", `¡Hola, ${comment.author.split(" ")[0]}! Indícanos tu ciudad y distrito para confirmar las opciones de envío.`],
            ["Confirmar modelo", `¡Hola, ${comment.author.split(" ")[0]}! ¿Qué modelo te interesa? Te ayudamos a confirmar precio y disponibilidad.`],
          ].map(([label, text]) => <button key={label} onClick={() => { setDraft(draft ? `${draft}\n${text}`.slice(0, 2000) : text); setQuickReplies(false); textarea.current?.focus(); }}>{label}</button>)}</div>}
          <form className={styles.composer} onSubmit={submit}>
            <textarea ref={textarea} value={draft} onChange={event => setDraft(event.target.value)} maxLength={2000} placeholder={`Responde al comentario de ${comment.author.split(" ")[0]}…`} aria-label={`Respuesta pública a ${comment.author}`} onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
            <div className={styles.composerTools}><button type="button" className={styles.quickButton} onClick={() => setQuickReplies(!quickReplies)} aria-expanded={quickReplies}><Sparkles size={15} /><span>Respuestas rápidas</span></button><span className={styles.charCount}>{draft.length}/2000</span><button type="submit" className={styles.sendButton} disabled={!draft.trim()}><span>Probar respuesta</span><Send size={16} /></button></div>
          </form>
          <p className={styles.composerHelp}>En la versión conectada, la respuesta aparecerá debajo del comentario en Facebook.</p>
        </div>
      </section>

      <aside className={styles.contextPane} aria-label="Contexto de la publicación">
        <div className={styles.contextTitle}><h2>Publicación original</h2><span><ImageIcon size={15} /></span></div>
        <PostCard post={post} />
        <div className={styles.attentionCard}><h3>Seguimiento del comentario</h3><div><span>Estado</span><span className={`${styles.statusPill} ${resolved ? styles.statusDone : ""}`}>{resolved ? <CheckCircle2 size={12} /> : <Clock3 size={12} />}{resolved ? "Atendido" : "Pendiente"}</span></div><div><span>Respuestas</span><strong>{replyCount}</strong></div><div><span>Canal</span><strong><FacebookMark small /> Facebook</strong></div><p>El seguimiento de esta prueba se guarda solo en tu navegador.</p></div>
        <button className={styles.permissionCard} onClick={() => permissions.current?.showModal()}><ShieldCheck size={19} /><span><strong>Preparemos la conexión</strong><small>2 permisos por habilitar en Meta</small></span><ArrowUpRight size={16} /></button>
      </aside>
    </div>

    <dialog ref={permissions} className={styles.dialog} aria-labelledby="facebook-permissions-title" onClick={event => { if (event.target === permissions.current) permissions.current?.close(); }}>
      <div className={styles.dialogBody}><button className={styles.dialogClose} onClick={() => permissions.current?.close()} aria-label="Cerrar permisos"><X size={20} /></button><div className={styles.dialogIcon}><ShieldCheck size={27} /></div><span className={styles.eyebrow}>CONEXIÓN CON META</span><h2 id="facebook-permissions-title">Esto falta para conectar tu página</h2><p>La conexión de <strong>{audit.pageName}</strong> tiene un token válido. La consulta real de comentarios fue rechazada por falta de permisos.</p><div className={styles.auditDate}>Revisión del 4 dic. 2026, 15:41 h (Perú). No es un estado en tiempo real.</div>
        <div className={styles.permissionList}>{audit.permissions.map(permission => <div key={permission.name}>{permission.granted ? <CheckCircle2 size={18} className={styles.doneIcon} /> : <CircleAlert size={18} className={styles.warningIcon} />}<span><strong>{permission.label}</strong><code>{permission.name}</code></span><span className={permission.granted ? styles.granted : styles.missing}>{permission.granted ? "Disponible" : "Falta"}</span></div>)}</div>
        <div className={styles.webhookNote}><CircleAlert size={18} /><div><strong>También falta activar los avisos de comentarios</strong><p>La página está suscrita a <code>feed</code>, pero la app de Meta aún no. Deben estar habilitados ambos extremos para recibir comentarios nuevos.</p></div></div>
        <p className={styles.nextSteps}>Para activar el uso real: habilitar los permisos en la app, volver a autorizar la página y configurar la recepción de eventos. Esta vista local permite revisar el diseño mientras tanto.</p>
        <div className={styles.dialogActions}><button onClick={() => { updateFacebookDemo(() => initialFacebookDemoState); setFeedback("Prueba restablecida."); permissions.current?.close(); }}><RotateCcw size={15} />Restablecer demo</button><button className={styles.primaryButton} onClick={() => permissions.current?.close()}>Seguir probando</button></div>
      </div>
    </dialog>
    <dialog ref={postDialog} className={`${styles.dialog} ${styles.postDialog}`} aria-labelledby="facebook-post-title" onClick={event => { if (event.target === postDialog.current) postDialog.current?.close(); }}><div className={styles.dialogBody}><button className={styles.dialogClose} onClick={() => postDialog.current?.close()} aria-label="Cerrar publicación"><X size={20} /></button><h2 id="facebook-post-title">Publicación original</h2><PostCard post={post} /></div></dialog>
  </section>;
}
