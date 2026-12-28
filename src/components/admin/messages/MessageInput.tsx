import { useState, useRef, useEffect } from "react";
import type { KeyboardEvent, ChangeEvent, ClipboardEvent, DragEvent } from "react";
import { QuickBook, webAccept } from "@/app/asistente/prueba-astra/quick-book";
import { Zap, Paperclip, Send, Loader2, X, MessageSquareText } from "lucide-react";
import type { MessageReply } from "@/lib/message-reply";
import { clipboardFiles } from "@/lib/clipboard-files";
import { AudioRecorder } from "./AudioRecorder";
import { ChatThumbnail } from "./SocialImageAttachment";
import { AstraDraft } from "./AstraDraft";
import { ReviewModels } from "./AstraModels";
import { deliverSuggestion, type ModelList, type SendPart } from "@/lib/astra-suggestion";
import type { DraftTarget } from "@/lib/astra-review";

interface Props {
  webTools?: { incoming: string };
  astraDraft?: DraftTarget & { advisor?: boolean };
  showAstraSuggestion?: boolean;
  initialDraft?: string;
  onDraftChange?: (text: string) => void;
  initialAttachment?: File | null;
  onAttachmentChange?: (file: File | null) => void;
  disabled?: boolean;
  maxFileSizeMB?: number;
  maxLength?: number;
  attachmentsEnabled?: boolean;
  accept?: string;
  uploadEndpoint?: string;
  onUploadFile?: (file: File) => Promise<string>;
  replyTo?: MessageReply | null;
  replyPhoto?: string | null;
  onCancelReply?: () => void;
  onSendMessage: (content: string, mediaUrl?: string, type?: string) => Promise<void> | void;
  /** A short-lived hold while an adviser is actively composing. It never
   * changes the conversation's permanent bot ownership. */
  onDraftActivity?: (active: boolean) => void;
  /** Keep the short typing lease during send when the transport has no
   * durable human handoff (for example the TikTok bridge). */
  releaseDraftOnSend?: boolean;
}

type QueuedAttachment = { file: File; previewUrl: string | null };

export function MessageInput({ webTools, astraDraft, showAstraSuggestion = true, initialDraft = "", onDraftChange, initialAttachment = null, onAttachmentChange, onSendMessage, replyTo, replyPhoto, onCancelReply, disabled = false, maxFileSizeMB = 25, maxLength, attachmentsEnabled = true, accept = "image/*,video/*,audio/*,application/pdf", uploadEndpoint = "/api/admin/uploads", onUploadFile, onDraftActivity, releaseDraftOnSend = true }: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const draftActivityRef = useRef(onDraftActivity);
  useEffect(() => { if (replyTo) textareaRef.current?.focus({ preventScroll: true }); }, [replyTo]);
  useEffect(() => { draftActivityRef.current = onDraftActivity; }, [onDraftActivity]);
  useEffect(() => () => { draftActivityRef.current?.(false); }, []);
  const [message, setMessage] = useState(initialDraft);
  const [models, setModels] = useState<ModelList>();
  useEffect(() => {
    const resize = () => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.style.height = "auto";
      textarea.style.height = Math.min(textarea.scrollHeight, 120) + "px";
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [message]);
  const [isUploading, setIsUploading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [attachment, setAttachment] = useState<File | null>(initialAttachment);
  const [queuedAttachments, setQueuedAttachments] = useState<QueuedAttachment[]>([]);
  const queuedAttachmentsRef = useRef<QueuedAttachment[]>([]);
  const [webPhoto, setWebPhoto] = useState<string>();
  const [proposal, setProposal] = useState<{ turn:string; file?:File }>();
  const turn = astraDraft && JSON.stringify([astraDraft.channel,astraDraft.conversationId,astraDraft.messageId]);
  const outdated = !!proposal && proposal.turn!==turn;
  const clearProposalMedia = () => {
    setWebPhoto(undefined);
    if (proposal?.file && attachment===proposal.file) {
      setAttachment(null);
      onAttachmentChange?.(null);
    }
  };
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sendingRef = useRef(false);
  const attachmentBatch = useRef<AbortController | null>(null);
  useEffect(() => () => attachmentBatch.current?.abort(), []);
  // Sending the first part removes the suggestion from the thread. Keep
  // the remaining batch in the composer, scoped to this conversation.
  const direct = useRef<{ id: string; controller: AbortController } | null>(null);
  const [progress, setProgress] = useState("");
  const [blockedTurn, setBlockedTurn] = useState<string>();
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(false);
  const [quickReplies, setQuickReplies] = useState<Array<{ id: string; name: string; content: string; category: string | null }>>([]);
  const [quickRepliesLoading, setQuickRepliesLoading] = useState(false);
  const quickReplySearch = /^\/([\w-]*)$/.exec(message.trim())?.[1]?.toLowerCase();
  useEffect(() => () => direct.current?.controller.abort(), []);
  useEffect(() => {
    if (direct.current && astraDraft && astraDraft.messageId !== direct.current.id)
      direct.current.controller.abort();
  }, [astraDraft]);

  useEffect(() => {
    const url = attachment && (attachment.type.startsWith("image/") || attachment.type.startsWith("audio/")) ? URL.createObjectURL(attachment) : null;
    const frame = window.requestAnimationFrame(() => setPreviewUrl(url));
    return () => {
      window.cancelAnimationFrame(frame);
      if (url) URL.revokeObjectURL(url);
    };
  }, [attachment]);

  useEffect(() => () => {
    for (const queued of queuedAttachmentsRef.current) if (queued.previewUrl) URL.revokeObjectURL(queued.previewUrl);
  }, []);

  const selectAttachment = (file: File) => {
    if (disabled || !attachmentsEnabled) return;
    if (!file.size || file.size > maxFileSizeMB * 1024 * 1024) {
      setUploadError(file.size ? `El archivo supera el tamaño permitido de ${maxFileSizeMB} MB.` : "El archivo está vacío.");
      return;
    }
    setUploadError(null);
    setAttachment(file);
    onAttachmentChange?.(file);
  };

  const queueFiles = (files: File[], deduplicate = true) => {
    if (disabled || sendingRef.current || isRecording || !attachmentsEnabled || !files.length) return;
    const existing = queuedAttachmentsRef.current;
    const next = [...existing];
    const errors: string[] = [];
    for (const file of files) {
      if (!file.size || file.size > maxFileSizeMB * 1024 * 1024) {
        errors.push(file.size ? `${file.name} supera el límite de ${maxFileSizeMB} MB.` : `${file.name} está vacío.`);
        continue;
      }
      if (deduplicate && existing.some(item =>
        item.file.name === file.name && item.file.size === file.size && item.file.lastModified === file.lastModified
      )) continue;
      const previewUrl = file.type.startsWith("image/") || file.type.startsWith("audio/") ? URL.createObjectURL(file) : null;
      next.push({ file, previewUrl });
    }
    queuedAttachmentsRef.current = next;
    setQueuedAttachments(next);
    setUploadError(errors.join(" ") || null);
  };

  const clearQueuedAttachments = () => {
    for (const queued of queuedAttachmentsRef.current) if (queued.previewUrl) URL.revokeObjectURL(queued.previewUrl);
    queuedAttachmentsRef.current = [];
    setQueuedAttachments([]);
  };

  const removeQueuedAttachment = (file: File) => {
    const next = queuedAttachmentsRef.current.filter(item => {
      if (item.file !== file) return true;
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      return false;
    });
    queuedAttachmentsRef.current = next;
    setQueuedAttachments(next);
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!attachmentsEnabled) return;
    const files = clipboardFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    queueFiles(files);
  };

  const handleSend = async () => {
    if (disabled || sendingRef.current || isRecording || outdated) return;
    if(webTools&&quickReplySearch!==undefined){if(!quickRepliesOpen)void toggleQuickReplies();return;}
    // A real send (text or attachment) takes over durably in the message
    // transport. Release the short typing lease before beginning either path.
    if (releaseDraftOnSend) onDraftActivity?.(false);
    const queuedFiles = queuedAttachments.map(item => item.file);
    if (queuedFiles.length || attachment) {
      void uploadAndSend([...queuedFiles, ...(attachment ? [attachment] : [])], new Set(queuedFiles));
      return;
    }
    if (message.trim()) {
      sendingRef.current = true;
      setIsUploading(true);
      setUploadError(null);
      try {
        if (webPhoto) await onSendMessage(message.trim(), webPhoto, "IMAGE");
        else await onSendMessage(message.trim());
        setProposal(undefined);
        setWebPhoto(undefined);
        setMessage(""); onDraftChange?.("");
      }
      catch (error) { setUploadError(error instanceof Error ? error.message : "No se pudo enviar el mensaje."); }
      finally {
        if (!releaseDraftOnSend) onDraftActivity?.(false);
        sendingRef.current = false; setIsUploading(false);
      }
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && replyTo && !e.nativeEvent.isComposing) onCancelReply?.();
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !window.matchMedia('(pointer: coarse)').matches) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;

    // Reset input
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    queueFiles(files);
  };

  const sendFile = async (file: File, caption: string, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    if (onUploadFile) {
      const mediaId = await onUploadFile(file);
      signal?.throwIfAborted();
      if (!mediaId) throw new Error("No se pudo confirmar la carga del archivo.");
      await onSendMessage(caption, mediaId);
      return;
    }
    const formData = new FormData();
    formData.append("file", file);
    formData.append("folder", "documents");
    const res = await fetch(uploadEndpoint, { method: "POST", body: formData, signal });
    if (!res.ok) {
      const error = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(error.error || "No se pudo subir el archivo. Intenta nuevamente.");
    }
    const data = await res.json();
    signal?.throwIfAborted();
    if (!data.url) throw new Error("No se pudo confirmar la carga del archivo.");
    let type = "DOCUMENT";
    if (file.type.startsWith("image/")) type = "IMAGE";
    else if (file.type.startsWith("video/")) type = "VIDEO";
    else if (file.type.startsWith("audio/")) type = "AUDIO";
    await onSendMessage(caption || `Archivo adjunto: ${file.name}`, data.url, type);
  };

  const uploadAndSend = async (files: File[], queuedFiles: Set<File>) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setIsUploading(true);
    setUploadError(null);
    const controller = new AbortController();
    attachmentBatch.current = controller;
    try {
      for (const file of files) {
        await sendFile(file, message.trim(), controller.signal);
        if (controller.signal.aborted) return;
        if (queuedFiles.has(file)) removeQueuedAttachment(file);
      }
      setProposal(undefined);
      setMessage(""); onDraftChange?.("");
      setAttachment(null); onAttachmentChange?.(null);
      setPreviewUrl(null);
      setWebPhoto(undefined);
      clearQueuedAttachments();
    } catch (err) {
      if (controller.signal.aborted) return;
      setUploadError(err instanceof Error ? err.message : "No se pudo enviar el archivo. Revisa tu conexión e intenta nuevamente.");
    } finally {
      attachmentBatch.current = null;
      if (!controller.signal.aborted) {
        if (!releaseDraftOnSend) onDraftActivity?.(false);
        sendingRef.current = false;
        setIsUploading(false);
      }
    }
  };

  const triggerFileInput = () => {
    fileInputRef.current?.click();
  };

  const sendPart: SendPart = async (text, photo, signal) => {
    if (typeof photo === "string") await onSendMessage(text, photo, "IMAGE");
    else if (photo) await sendFile(photo, text, signal);
    else await onSendMessage(text);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!attachmentsEnabled || disabled || isUploading || isRecording) return;
    if (event.dataTransfer.types.includes("Files")) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    const files = Array.from(event.dataTransfer.files);
    if (!files.length || !attachmentsEnabled) return;
    event.preventDefault();
    event.stopPropagation();
    queueFiles(files);
  };

  const toggleQuickReplies = async () => {
    if (quickRepliesOpen) {
      setQuickRepliesOpen(false);
      return;
    }
    setQuickRepliesOpen(true);
    if (quickReplies.length || quickRepliesLoading) return;
    setQuickRepliesLoading(true);
    try {
      const response = await fetch("/api/admin/message-templates", { cache: "no-store" });
      if (!response.ok) throw new Error("No se pudieron cargar las respuestas rápidas.");
      const data = await response.json() as { templates?: typeof quickReplies };
      setQuickReplies(data.templates || []);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "No se pudieron cargar las respuestas rápidas.");
    } finally {
      setQuickRepliesLoading(false);
    }
  };

  const applyQuickReply = (content: string) => {
    const next = message.trim() && quickReplySearch === undefined ? `${message.trim()}\n${content}` : content;
    if (maxLength && next.length > maxLength) {
      setUploadError("El mensaje supera el máximo de caracteres del canal.");
      return;
    }
    setMessage(next);
    onDraftChange?.(next);
    setQuickRepliesOpen(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const sendSuggestion = async (list: ModelList) => {
    const id = list.target.messageId;
    if (disabled || sendingRef.current || isRecording || !astraDraft || astraDraft.messageId !== id ||
        astraDraft.conversationId !== list.target.conversationId || astraDraft.channel !== list.target.channel) return;
    const controller = new AbortController();
    direct.current = { id, controller };
    sendingRef.current = true;
    setIsUploading(true);
    setUploadError(null);
    setProgress("Verificando la sugerencia…");
    onDraftActivity?.(true);
    try {
      const result = await deliverSuggestion(list, controller, async (text, photo, signal) => {
        if (releaseDraftOnSend) onDraftActivity?.(false);
        setProgress("Enviando sugerencia…");
        await sendPart(text, photo, signal);
      }, sent => setProgress(sent + " de " + list.products.length + " enviados"));
      if (result) setUploadError(result.error);
      if (!result || result.attempted) setBlockedTurn(id);
    } finally {
      onDraftActivity?.(false);
      direct.current = null;
      sendingRef.current = false;
      setProgress("");
      setIsUploading(false);
    }
  };

  if (models) return <div className="chat-input-container">
    <ReviewModels list={models} disabled={disabled} close={() => setModels(undefined)}
      newMessage={!!astraDraft && astraDraft.messageId !== models.target.messageId}
      send={sendPart} />
  </div>;

  const composing = Boolean(message || attachment || webPhoto || queuedAttachments.length) && !outdated;
  return (
    <div className="chat-input-container" onDragOver={handleDragOver} onDrop={handleDrop}>
      {progress && <div className="chat-reply-preview" role="status"><Loader2 className="animate-spin" size={15} /> {progress}
        <button type="button" className="icon-btn" aria-label="Detener envío de Astra"
          onClick={() => direct.current?.controller.abort()}><X size={18} /></button></div>}
      {outdated && !isUploading && <div className="chat-reply-preview" role="alert">
        <span>El chat cambió. Revisa el texto antes de enviarlo.</span>
        <button type="button" className="btn btn-outline" onClick={()=>{
          clearProposalMedia(); setProposal(undefined); setMessage(""); onDraftChange?.("");
        }}>Descartar borrador</button>
        {message.trim() && <button type="button" className="btn btn-outline" onClick={()=>{
          clearProposalMedia(); setProposal(turn ? {turn} : undefined); textareaRef.current?.focus();
        }}>Revisé el texto</button>}
      </div>}
      {showAstraSuggestion && astraDraft && turn && astraDraft.messageId !== blockedTurn && !disabled && !isUploading && !isRecording
        && (!replyTo || replyTo.id === astraDraft.messageId) && (
        <AstraDraft key={[astraDraft.channel, astraDraft.conversationId, astraDraft.messageId].join(":")} {...astraDraft}
          composing={composing} onSend={sendSuggestion} onReview={composing ? undefined : setModels} onUse={(text, photo) => {
            // The adviser can keep typing while a catalog check is in flight.
            if (textareaRef.current?.value !== message) return;
            clearProposalMedia();
            setProposal({turn,file:typeof photo==="string" ? undefined : photo});
            if (typeof photo === "string") setWebPhoto(photo);
            else if (photo) selectAttachment(photo);
            setMessage(text);
            onDraftChange?.(text);
            textareaRef.current?.focus();
          }} />
      )}
      {webTools&&<QuickBook open={quickRepliesOpen} incoming={replyTo?.content||webTools.incoming} query={quickReplySearch} legacy={quickReplies}
        close={()=>setQuickRepliesOpen(false)} disabled={disabled||isUploading||isRecording||!!attachment||!!webPhoto||queuedAttachments.length>0||outdated}
        onUse={(content, files) => {
          if (sendingRef.current || attachment || webPhoto || queuedAttachmentsRef.current.length) return;
          if (maxLength && content.length + (quickReplySearch === undefined ? message.length + 1 : 0) > maxLength) {
            setUploadError("Mensaje demasiado largo.");
            return;
          }
          setProposal(undefined);
          applyQuickReply(content);
          if (files.length === 1) selectAttachment(files[0]);
          else queueFiles(files, false);
        }}/>}
      {replyTo && <div className="chat-reply-preview" role="status">
        <div className="message-quoted-reply"><strong>Respondiendo al cliente</strong><span>{replyTo.content}</span></div>
        {replyPhoto && <ChatThumbnail key={replyPhoto} url={replyPhoto} alt="" recent />}
        <button type="button" className="icon-btn" aria-label="Cancelar respuesta" onClick={onCancelReply}><X size={18} /></button>
      </div>}
      {attachment || webPhoto ? (
        <div className="chat-input-attachment" role="group" aria-label="Archivo listo para enviar">
          {previewUrl && attachment?.type.startsWith("audio/") ? <audio className="chat-audio-preview" controls src={previewUrl} aria-label="Escuchar audio antes de enviar" /> : webPhoto || previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={webPhoto || previewUrl!} alt="Vista previa de la imagen adjunta" />
          ) : <Paperclip size={24} aria-hidden="true" />}
          <span>{webPhoto ? "Foto del catálogo" : attachment?.name || "Imagen pegada"}<small>Listo para enviar</small></span>
          <button type="button" className="icon-btn" aria-label="Quitar archivo adjunto" disabled={isUploading} onClick={() => { setWebPhoto(undefined); setAttachment(null); onAttachmentChange?.(null); setPreviewUrl(null); setUploadError(null); }}><X size={18} /></button>
        </div>
      ) : null}
      {queuedAttachments.length ? <div className="chat-input-attachments" role="list" aria-label={`${queuedAttachments.length} archivos listos para enviar`}>
        {queuedAttachments.map(({ file, previewUrl }, index) => (
          <div className="chat-input-attachment" role="listitem" key={`${file.name}-${file.lastModified}-${index}`}>
            {previewUrl && file.type.startsWith("audio/") ? <audio className="chat-audio-preview" controls src={previewUrl} aria-label={`Escuchar ${file.name}`} /> : previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewUrl} alt={`Vista previa del archivo ${index + 1}`} />
            ) : <Paperclip size={24} aria-hidden="true" />}
            <span>{file.name}<small>Listo para enviar</small></span>
            <button type="button" className="icon-btn" aria-label={`Quitar ${file.name}`} disabled={isUploading} onClick={() => removeQueuedAttachment(file)}><X size={18} /></button>
          </div>
        ))}
      </div> : null}
      <div className={`chat-input-wrapper${isRecording ? " is-recording" : ""}`}>
        <input 
          type="file" 
          ref={fileInputRef} 
          style={{ display: "none" }} 
          onChange={handleFileChange}
          multiple
          accept={webTools?webAccept:accept}
        />
        {attachmentsEnabled && <button
          aria-label="Adjuntar archivo"
          className="icon-btn" 
          title="Adjuntar" 
          type="button" 
          onClick={triggerFileInput}
          disabled={disabled || isUploading || isRecording}
        >
          {isUploading ? <Loader2 size={18} className="animate-spin" /> : <Paperclip size={18} />}
        </button>}
        
        <textarea 
          ref={textareaRef}
          aria-describedby="message-input-help"
          aria-label="Mensaje para el cliente"
          className="chat-input-textarea" 
          placeholder={isUploading ? "Enviando..." : replyTo ? "Escribe tu respuesta…" : "Mensaje..."}
          enterKeyHint="enter"
          value={message}
          maxLength={maxLength}
          onChange={(e) => {
            const nextMessage = e.target.value;
            setMessage(nextMessage);
            if ((nextMessage === "/" || (webTools && /^\/[\w-]+$/.test(nextMessage))) && !quickRepliesOpen) void toggleQuickReplies();
            onDraftChange?.(nextMessage);
            onDraftActivity?.(Boolean(nextMessage.trim()));
          }}
          onFocus={() => onDraftActivity?.(Boolean(message.trim()))}
          onBlur={() => onDraftActivity?.(false)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          disabled={disabled || isUploading || isRecording}
          rows={1}
        />
        
        <div className="chat-input-actions">
          <button type="button" className="icon-btn quick-replies-trigger" aria-label="Respuestas rápidas" title="Respuestas rápidas" onClick={() => void toggleQuickReplies()} disabled={disabled || isUploading || isRecording}>
            {webTools?<Zap size={20} color="#007660"/>:<MessageSquareText size={18} />}
          </button>
          {attachmentsEnabled && !message.trim() && !attachment && !queuedAttachments.length && <AudioRecorder disabled={disabled || isUploading || Boolean(attachment) || Boolean(message.trim()) || queuedAttachments.length > 0} onRecorded={selectAttachment} onBusyChange={setIsRecording} onError={setUploadError} />}
          {!isRecording ? <button 
            aria-label="Enviar mensaje"
            className="icon-btn chat-send-button"
            onMouseDown={(event) => { if (document.activeElement === textareaRef.current) event.preventDefault(); }} 
            onClick={handleSend}
            disabled={disabled || outdated || (!message.trim() && !attachment && !queuedAttachments.length) || isUploading || isRecording}
            title="Enviar"
            type="button"
          >
            {isUploading ? <Loader2 size={20} className="animate-spin" /> : <Send size={20} />}
          </button> : null}
        </div>
      </div>
      {quickRepliesOpen && !webTools ? <div className="quick-replies-menu" role="dialog" aria-label="Respuestas rápidas">
        <div className="quick-replies-menu-head"><strong>Respuestas rápidas</strong><button type="button" className="icon-btn" aria-label="Cerrar respuestas rápidas" onClick={() => setQuickRepliesOpen(false)}><X size={16} /></button></div>
        {quickRepliesLoading ? <p className="quick-replies-empty">Cargando…</p> : quickReplies.length ? quickReplies
          .filter(reply => quickReplySearch === undefined || reply.name.toLowerCase().startsWith(quickReplySearch))
          .map(reply => <button type="button" className="quick-replies-item" key={reply.id} onClick={() => applyQuickReply(reply.content)}><strong>/{reply.name}</strong><span>{reply.content}</span></button>) :
          <p className="quick-replies-empty">No hay respuestas activas. Configúralas en Plantillas.</p>}
      </div> : null}
      <div className="chat-input-help" id="message-input-help">
        {attachmentsEnabled ? "Adjunta varios archivos, arrástralos o pégalos con Ctrl+V (⌘+V en Mac). " : ""}Enter para enviar y Shift + Enter para cambiar de línea.
      </div>
      {uploadError ? <p className="chat-input-error" role="alert">{uploadError}</p> : null}
    </div>
  );
}
