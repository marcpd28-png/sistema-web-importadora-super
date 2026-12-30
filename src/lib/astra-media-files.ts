import { usageFetch, usageJson } from "./astra-usage";
import { spawn } from "node:child_process";
import ffmpeg from "ffmpeg-static";
import sharp from "sharp";
import { prisma } from "./prisma";
import { findSocialAttachment } from "./social-inbox-history";
import { socialAttachmentKind } from "./social-inbox";
import { fetchAttachment } from "./social-attachment-download";
import { ycloudMediaKind } from "./ycloud-media";
import type { MediaContext } from "./astra-media";
import { SIMULATOR_IMAGE_MAX_BYTES } from "./super-bot-simulator-image-match";
import { cleanText } from "./astra-clean-text";

export const mediaMax = 12 * 1024 * 1024;

export async function readBounded(response: Response, limit = mediaMax) {
  if (response.status !== 200 || !response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("Adjunto no disponible");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > limit) throw new Error("Adjunto demasiado grande");
      chunks.push(next.value);
    }
    if (!size) throw new Error("Adjunto vacío");
    return Buffer.concat(chunks, size);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// Only the server's copy of this exact inbound message can supply a download URL.
export async function downloadIncoming({ channel, conversationId, source }: MediaContext | (Pick<MediaContext,"channel"|"conversationId"> & {
  source:MediaContext["source"]|{id:string;media:{id:string;kind:"document"|"image"}}
})) {
  const { id, kind } = source.media;
  if (!id || kind === "multiple") throw new Error("Falta el adjunto");
  const signal = AbortSignal.timeout(12_000);
  if (channel === "MESSENGER") {
    const file = await findSocialAttachment("messenger", conversationId, source.id, id);
    if (!file || socialAttachmentKind(file) !== kind) throw new Error("Adjunto no disponible");
    return readBounded(await fetchAttachment(file, null, signal));
  }
  if (channel==="WEB" && kind==="audio" && id===source.id) {
    const voice=id.match(/^shop:(voice-[a-f0-9]{64}):0$/)?.[1];
    if (!voice || !await prisma.chatMessage.findFirst({where:{conversationId,id,direction:"INBOUND",senderType:"CUSTOMER",messageType:"AUDIO",OR:[{status:null},{status:{notIn:["deleted","failed"]}}],conversation:{channel:"WEB"}},select:{id:true}}))
      throw new Error("Nota no disponible");
    const {voiceResponse}=await import("./web-voice");
    return readBounded(await voiceResponse(voice,new Request("http://localhost/voice")));
  }
  if (channel==="WEB" && kind==="image" && id===source.id) {
    const photo=/^shop:(photo-[a-f0-9]{64}):0$/.exec(id);
    if (!photo || await prisma.astraProof.findFirst({where:{channel:"WEB",conversationId,messageId:id},select:{id:true}}) ||
      !await prisma.chatMessage.findFirst({where:{conversationId,id,direction:"INBOUND",senderType:"CUSTOMER",messageType:"IMAGE",conversation:{channel:"WEB"},OR:[{status:null},{status:{notIn:["deleted","failed"]}}]},select:{id:true}}))
      throw new Error("Imagen no disponible");
    const {webPhoto}=await import("./web-voice");
    return webPhoto(photo[1]);
  }
  if (channel !== "WHATSAPP" || id !== source.id) throw new Error("Canal no permitido");
  const row = await prisma.chatMessage.findFirst({
    where: { id, conversationId, direction: "INBOUND", senderType: "CUSTOMER",
      conversation: { channel: "WHATSAPP" }, messageType: kind === "image" ? "IMAGE" : kind==="document"?"DOCUMENT":"AUDIO",
      OR:[{status:null},{status:{notIn:["deleted","failed"]}}] },
    select: { mediaUrl: true },
  });
  const url = row?.mediaUrl;
  const provider = ycloudMediaKind(url ?? null);
  if (!url || !provider) throw new Error("Origen no permitido");
  const headers = new Headers({ "Accept-Encoding": "identity" });
  if (provider === "api") {
    const key = process.env.YCLOUD_API_KEY?.trim();
    if (!key) throw new Error("Proveedor no configurado");
    headers.set("X-API-Key", key);
  }
  return readBounded(await fetch(url, { headers, cache: "no-store", redirect: "error", signal }));
}

export async function cleanImage(bytes: Buffer) {
  const image = sharp(bytes, { limitInputPixels: 32_000_000, failOn: "error" });
  const info = await image.metadata();
  if (!["jpeg", "webp", "png", "gif", "heif"].includes(info.format ?? "") || (info.pages ?? 1) > 1) {
    throw new Error("Se requiere una foto estática");
  }
  // Re-encode a bounded frame. Never forward a provider URL or embedded metadata.
  const jpg = await image.rotate().resize({ width: 1536, height: 1536, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();
  if (!jpg.length || jpg.length > SIMULATOR_IMAGE_MAX_BYTES) throw new Error("Foto demasiado grande");
  return "data:image/jpeg;base64," + jpg.toString("base64");
}

export function audioKind(bytes: Buffer) {
  const ascii = (start: number, end: number) => bytes.toString("ascii", start, end);
  if (bytes.length < 12) return null;
  if (ascii(0, 4) === "OggS") return "ogg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "wav";
  if (ascii(0, 4) === "fLaC") return "flac";
  if (ascii(0, 5) === "#!AMR") return "amr";
  if (ascii(4, 8) === "ftyp") return "m4a";
  if (bytes.readUInt32BE(0) === 0x1a45dfa3) return "webm";
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return "aac";
  if (ascii(0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2)) return "mp3";
  return null;
}

export async function convertVoice(bytes: Buffer, format: NonNullable<ReturnType<typeof audioKind>>, pcm = false) {
  if (!bytes.length || bytes.length > mediaMax) throw new Error("Audio demasiado grande");
  const demux = format === "m4a" ? "mov" : format === "webm" ? "matroska" : format;
  const output = pcm ? ["-c:a","pcm_s16le","-f","wav"] : ["-c:a","libmp3lame","-b:a","64k","-f","mp3"];
  return new Promise<Buffer>((resolve, reject) => {
    const process = spawn(ffmpeg || "ffmpeg", ["-nostdin", "-loglevel", "error", "-protocol_whitelist", "pipe",
      "-threads", "1", "-f", demux, "-i", "pipe:0", "-map", "0:a:0", "-map_metadata", "-1",
      "-vn", "-ac", "1", "-ar", "16000", ...output, "pipe:1"],
    { timeout: 12_000, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const parts: Buffer[] = [];
    let size = 0;
    process.on("error", reject);
    process.stdin.on("error", () => process.kill());
    process.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > mediaMax) process.kill();
      else parts.push(chunk);
    });
    process.on("close", code => {
      if (code || code === null || !size || size > mediaMax) reject(new Error("No se pudo leer la voz"));
      else resolve(Buffer.concat(parts, size));
    });
    process.stdin.end(bytes);
  });
}

async function providerTranscript(bytes: Buffer, http = fetch, key = process.env.OPENAI_API_KEY?.trim()) {
  let kind = audioKind(bytes);
  if (!key || !kind || bytes.length > mediaMax) throw new Error("Audio no disponible");
  if (kind === "aac" || kind === "amr") {
    bytes = await convertVoice(bytes, kind);
    kind = "mp3";
  }
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)], { type: kind === "mp3" ? "audio/mpeg" : "audio/" + kind }), "voz." + kind);
  form.append("model", "gpt-transcribe");
  form.append("languages[]", "es");
  form.append("prompt", "Consulta a una tienda peruana de tecnología. Los códigos de producto pueden incluir una letra seguida de dígitos. Una letra dictada como ene se escribe N. Conserva exactamente los números y los modelos que se oyen.");
  const response = await usageFetch(http, "audio", "gpt-transcribe")("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST", body: form, headers: { Authorization: "Bearer " + key },
    signal: AbortSignal.timeout(35_000), redirect: "error", cache: "no-store",
  });
  if (!response.ok) {
    if (response.status === 429) providerCooldown = Date.now()+300_000;
    throw new Error("Transcripción no disponible");
  }
  const result: unknown = (await usageJson(response, "audio", "gpt-transcribe"))?.text;
  if (typeof result !== "string" || !result.trim() || result.length > 600) throw new Error("Audio ambiguo");
  return cleanText(result);
}

let providerCooldown = 0;
let busy = false;
export async function localTranscript(bytes:Buffer) {
  const format=audioKind(bytes);
  if (!format || busy || process.platform !== "linux") throw new Error("Voz local no disponible");
  busy=true;
  try {
    const wav=await convertVoice(bytes,format,true);
    if (wav.length>32000*90 || wav.length<3200) throw new Error("Duración no admitida");
    // ffmpeg cannot seek on stdout and leaves both WAV sizes at 0xffffffff.
    const data=wav.indexOf("data",12);
    if (data<12 || data+8>=wav.length) throw new Error("Audio incompleto");
    wav.writeUInt32LE(wav.length-8,4);
    wav.writeUInt32LE(wav.length-data-8,data+4);
    const root="/opt/importadora-voice/";
    const text=await new Promise<string>((resolve,reject)=>{
      // A non-dash basename enables the stdout callback even when stdin is a pipe.
      // No file output flags are set, so recordings and transcripts stay in memory.
      const model=wav.length>32000*15?"base.bin":"small.bin";
      const child=spawn(root+"whisper-cli",["-m",root+model,"-l","es","-t","2","-nt","-np","-of","voice","-bs","1","-f","-"],
        {timeout:35000,stdio:["pipe","pipe","ignore"]});
      let out="";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data",part=>{out+=part;if(out.length>4096)child.kill()});
      child.on("error",reject);
      child.stdin.on("error",reject);
      child.on("close",code=>code===0 ? resolve(out.trim()) : reject(new Error("No se pudo leer la voz")));
      child.stdin.end(wav);
    });
    if (!text || text.length>600 || /(.{10,})\1\1/i.test(text) ||
        /^\s*[\[(]|gracias por ver el video|subt[ií]tulos/i.test(text)) throw new Error("Audio ambiguo");
    return cleanText(text);
  } finally {busy=false}
}

export async function transcribe(bytes:Buffer,http=fetch,key=process.env.OPENAI_API_KEY?.trim()){
  if (!audioKind(bytes) || bytes.length>mediaMax) throw new Error("Audio no disponible");
  if (http!==fetch) return providerTranscript(bytes,http,key);
  if(key && Date.now()>=providerCooldown) {
    try {return await providerTranscript(bytes,http,key)}
    catch(error){if(error instanceof Error && error.message==="Audio ambiguo")throw error}
  }
  return localTranscript(bytes);
}
