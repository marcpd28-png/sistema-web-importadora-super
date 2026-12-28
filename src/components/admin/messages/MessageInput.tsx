import { useState, useRef, useEffect } from "react";
import type { KeyboardEvent, ChangeEvent, ClipboardEvent, DragEvent } from "react";
import { Paperclip, Send, Loader2, X } from "lucide-react";
import type { MessageReply } from "@/lib/message-reply";
import { AudioRecorder } from "./AudioRecorder";

interface Props {
  disabled?: boolean;
  maxFileSizeMB?: number;
  maxLength?: number;
  attachmentsEnabled?: boolean;
  accept?: string;
  onUploadFile?: (file: File) => Promise<string>;
  uploadEndpoint?: string;
  releaseDraftOnSend?: boolean;
  replyTo?: MessageReply | null;
  onCancelReply?: () => void;
  onDraftActivity?: (typing: boolean) => void;
  onSendMessage: (content: string, mediaUrl?: string, type?: string) => Promise<void> | void;
}

export function MessageInput({ onSendMessage, replyTo, onCancelReply, onDraftActivity, disabled = false, maxFileSizeMB = 25, maxLength, attachmentsEnabled = true, accept = "image/*,video/*,audio/*,application/pdf", onUploadFile }: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (replyTo) textareaRef.current?.focus(); }, [replyTo]);
  const [message, setMessage] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<Array<{ file: File; previewUrl: string | null; selected: boolean }>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sendingRef = useRef(false);

  useEffect(() => {
    return () => { attachments.forEach((item) => { if (item.previewUrl) URL.revokeObjectURL(item.previewUrl); }); };
  }, [attachments]);

  const selectAttachment = (file: File) => {
    if (disabled || !attachmentsEnabled) return;
    if (!file.size || file.size > maxFileSizeMB * 1024 * 1024) {
      setUploadError(file.size ? `El archivo supera el tamaño permitido de ${maxFileSizeMB} MB.` : "El archivo está vacío.");
      return;
    }
    setUploadError(null);
    const previewUrl = file.type.startsWith("image/") || file.type.startsWith("audio/") ? URL.createObjectURL(file) : null;
    setAttachments((current) => [...current, { file, previewUrl, selected: true }]);
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files);
    if (!files.length) {
      for (const item of Array.from(event.clipboardData.items)) {
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
    }
    if (!files.length) return; // Preserve the browser's normal text paste.
    event.preventDefault();
    if (sendingRef.current || isRecording) return;
    files.forEach(selectAttachment);
  };

  const handleSend = async () => {
    if (disabled || sendingRef.current || isRecording) return;
    const selected = attachments.filter((item) => item.selected);
    if (selected.length) {
      void uploadAndSend(selected.map((item) => item.file));
      return;
    }
    if (message.trim()) {
      sendingRef.current = true;
      setIsUploading(true);
      setUploadError(null);
      try { await onSendMessage(message.trim()); setMessage(""); }
      catch (error) { setUploadError(error instanceof Error ? error.message : "No se pudo enviar el mensaje."); }
      finally { sendingRef.current = false; setIsUploading(false); }
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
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
    files.forEach(selectAttachment);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!attachmentsEnabled || disabled || isUploading || isRecording) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!attachmentsEnabled || disabled || isUploading || isRecording) return;
    event.preventDefault();
    const files = Array.from(event.dataTransfer.files);
    files.forEach(selectAttachment);
  };

  const uploadAndSend = async (files: File[]) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setIsUploading(true);
    setUploadError(null);
    try {
      for (const file of files) {
        if (onUploadFile) {
          const mediaId = await onUploadFile(file);
          await onSendMessage(message.trim(), mediaId);
          continue;
        }
        const formData = new FormData();
        formData.append("file", file);
        formData.append("folder", "documents");

        const res = await fetch("/api/admin/uploads", { method: "POST", body: formData });

        if (!res.ok) {
          const error = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(error.error || "No se pudo subir el archivo. Intenta nuevamente.");
        }

        const data = await res.json();
        const type = file.type.startsWith("image/") ? "IMAGE" : file.type.startsWith("video/") ? "VIDEO" : file.type.startsWith("audio/") ? "AUDIO" : "DOCUMENT";
        const label = type === "IMAGE" ? "Imagen adjunta" : type === "VIDEO" ? "Video adjunto" : type === "AUDIO" ? "Audio adjunto" : "Archivo adjunto";
        await onSendMessage(message.trim() || label, data.url, type);
      }
      setMessage("");
      setAttachments([]);
    } catch (err) {
      console.error(err);
      setUploadError(err instanceof Error ? err.message : "No se pudo enviar el archivo. Revisa tu conexión e intenta nuevamente.");
    } finally {
      sendingRef.current = false;
      setIsUploading(false);
    }
  };

  const triggerFileInput = () => {
    fileInputRef.current?.click();
  };

  return (
    <div className="chat-input-container" onDragOver={handleDragOver} onDrop={handleDrop}>
      {replyTo ? <div className="chat-reply-preview" role="status"><div className="message-quoted-reply"><strong>Respondiendo al cliente</strong><span>{replyTo.content}</span></div><button type="button" className="icon-btn" aria-label="Cancelar respuesta" onClick={onCancelReply}><X size={18} /></button></div> : null}
      {attachments.length ? (
        <div className="chat-input-attachment" role="group" aria-label="Archivos listos para enviar">
          {attachments.map((item, index) => <div key={`${item.file.name}-${index}`} className={`chat-input-attachment-item${item.selected ? " is-selected" : ""}`}>
          {item.previewUrl && item.file.type.startsWith("audio/") ? <audio className="chat-audio-preview" controls src={item.previewUrl} aria-label="Escuchar audio antes de enviar" /> : item.previewUrl ? (
            // Clipboard previews use a local blob URL, not a server image.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.previewUrl} alt="Vista previa de imagen adjunta" />
          ) : <Paperclip size={24} aria-hidden="true" />}
          <button type="button" className="attachment-select" aria-label={`${item.selected ? "No enviar" : "Seleccionar"} archivo adjunto ${index + 1}`} onClick={() => setAttachments((current) => current.map((entry, i) => i === index ? { ...entry, selected: !entry.selected } : entry))}>{item.selected ? "Seleccionada" : "No enviar"}</button>
          <span>{item.file.type.startsWith("image/") ? "Imagen lista para enviar" : item.file.type.startsWith("video/") ? "Video listo para enviar" : item.file.type.startsWith("audio/") ? "Audio listo para enviar" : "Archivo listo para enviar"}</span>
          <button type="button" className="icon-btn" aria-label={`Quitar archivo adjunto ${index + 1}`} disabled={isUploading} onClick={() => setAttachments((current) => current.filter((_, i) => i !== index))}><X size={18} /></button>
          </div>)}
        </div>
      ) : null}
      <div className={`chat-input-wrapper${isRecording ? " is-recording" : ""}`}>
        <input 
          type="file" 
          ref={fileInputRef} 
          style={{ display: "none" }} 
          onChange={handleFileChange}
          accept={accept}
          multiple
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
          placeholder={isUploading ? "Subiendo archivo..." : "Escribe un mensaje..."}
          value={message}
          maxLength={maxLength}
          onChange={(e) => { setMessage(e.target.value); onDraftActivity?.(Boolean(e.target.value.trim())); }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          disabled={disabled || isUploading || isRecording}
          rows={1}
        />
        
        <div className="chat-input-actions">
          {attachmentsEnabled && <AudioRecorder disabled={disabled || isUploading || Boolean(attachments.length) || Boolean(message.trim())} onRecorded={selectAttachment} onBusyChange={setIsRecording} onError={setUploadError} />}
          {!isRecording ? <button 
            aria-label="Enviar mensaje"
            className="icon-btn" 
            onClick={handleSend}
            disabled={disabled || (!message.trim() && !attachments.some((item) => item.selected)) || isUploading || isRecording}
            title="Enviar"
            type="button"
          >
            <Send size={18} />
          </button> : null}
        </div>
      </div>
      <div className="chat-input-help" id="message-input-help">
        Puedes pegar texto o imágenes con Ctrl+V (⌘+V en Mac). Enter para enviar; Shift + Enter para salto de línea.
      </div>
      {uploadError ? <p className="chat-input-error" role="alert">{uploadError}</p> : null}
    </div>
  );
}
