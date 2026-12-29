import {canManageMessaging, getMessageCenterSession, type SessionUser} from "@/lib/auth";
import {canTestAstra} from "../chat";
import {getWebAsset, webAssetDir as root, webAssetPrefix as prefix} from "@/lib/web-chat";
import {webIdentity} from "@/lib/web-inbox";
import {prisma} from "@/lib/prisma";
import {audioKind} from "@/lib/astra-media-files";
import {mkdir,readFile,writeFile,rename,unlink} from "node:fs/promises";
import {createHash, randomUUID} from "node:crypto";
import {join} from "node:path";
import {z} from "zod";
import {isAdvisorConversationAccessible} from "@/lib/messages-service";
import {buildRequestUrl} from "@/lib/request-url";

const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const reject=(error="No disponible.",status=403)=>Response.json({error},{status,headers});
function bookPath(user: SessionUser) {
  if (canTestAstra(user)) return join(root, "quick.json");
  const key = createHash("sha256").update(user.userId).digest("hex");
  return join(root, "quick-" + key + ".json");
}

function ownsShortcut(user: SessionUser, asset: { chat: string; ownerId?: string }) {
  return asset.chat === "" && (asset.ownerId === user.userId || (!asset.ownerId && canTestAstra(user)));
}

async function canUploadToChat(user: SessionUser, chat: string) {
  if (user.role === "ASESOR" && !(await isAdvisorConversationAccessible(chat, user.userId, "WEB"))) return false;
  return Boolean(await prisma.conversation.findFirst({
    where: { id: chat, channel: "WEB", botEnabled: false, status: { not: "CERRADO" },
      assignedUserId: canManageMessaging(user) ? { not: null } : user.userId },
    select: { id: true },
  }));
}

async function isSentAsset(chat: string, url: string) {
  return Boolean(await prisma.chatMessage.findFirst({
    where: { conversationId: chat, mediaUrl: url, direction: "OUTBOUND", senderType: "AGENT", status: { in: ["sent", "read"] } },
    select: { id: true },
  }));
}
const attachment = z.object({ file: z.string().min(1).max(180), label: z.string().max(130) });
const quickReply = z.object({
  name: z.string().regex(/^[a-z0-9_-]{1,32}$/),
  content: z.string().max(4000),
  keywords: z.string().max(500),
  mode: z.enum(["exact", "words", "similar"]),
  attachments: z.array(attachment).optional(),
  file: z.string().max(180).optional(),
  label: z.string().max(130).optional(),
}).transform(({ file, label, attachments, ...entry }) => ({
  ...entry,
  attachments: attachments ?? (file ? [{ file, label: label ?? "" }] : []),
}));
const data = z.object({ version: z.string().max(36), items: z.array(quickReply).max(100) });
async function load(book: string){
  const raw=await readFile(book,"utf8").catch(e=>{if(e.code!=="ENOENT")throw e;return "";});
  return raw?data.parse(JSON.parse(raw)):{version:"",items:[]};
}
export async function GET(req:Request){
  const key=new URL(req.url).searchParams.get("file");
  const token=req.headers.get("x-web-session");
  const user = token === null ? await getMessageCenterSession() : null;
  if (!key) return user ? Response.json(await load(bookPath(user)), { headers }) : reject();

  const url = prefix + key;
  const meta = await getWebAsset(url);
  if (!meta) return reject();
  if (token !== null) {
    if (!z.string().uuid().safeParse(token).success || !meta.chat ||
        webIdentity(token, "").conversationId !== meta.chat || !(await isSentAsset(meta.chat, url))) return reject();
  } else if (!user) {
    return reject();
  } else if (!meta.chat) {
    if (!ownsShortcut(user, meta)) return reject();
  } else if (meta.ownerId || !canTestAstra(user)) {
    if (user.role === "ASESOR" && !(await isAdvisorConversationAccessible(meta.chat, user.userId, "WEB"))) return reject();
    if (!(await isSentAsset(meta.chat, url)) &&
        (meta.ownerId !== user.userId || !(await canUploadToChat(user, meta.chat)))) return reject();
  }
  const bytes=await readFile(join(root,key)).catch(()=>null);
  if(!bytes)return reject();
  return new Response(new Uint8Array(bytes),{headers:{...headers,"Content-Security-Policy":"default-src 'none'; sandbox","Content-Type":meta.mime,"Content-Disposition":(meta.type==="DOCUMENT"?"attachment":"inline")+'; filename="'+meta.name+'"',"X-File-Name":meta.name}});
}
const mb=1024*1024;
const writing = new Set<string>();

export async function POST(req:Request){
  const origin = req.headers.get("origin");
  if (!origin) return reject();
  try {
    if (origin !== new URL(buildRequestUrl(req.headers, "/")).origin) return reject();
  } catch {
    return reject();
  }

  const user = await getMessageCenterSession();
  if (!user) return reject();
  const size=Number(req.headers.get("content-length"));
  if (!Number.isSafeInteger(size) || size <= 0 || size > 13 * mb) return reject("El límite por archivo es 12 MB.", 413);
  if (writing.has(user.userId)) return reject("Hay otra carga en curso. Intenta nuevamente.", 409);
  writing.add(user.userId);
  try{
    const chat = new URL(req.url).searchParams.get("chat") || "";
    if (chat && !(await canUploadToChat(user, chat))) return reject();
    await mkdir(root,{mode:0o700,recursive:true});
    if(req.headers.get("content-type")?.startsWith("application/json")){
      if (chat) return reject();
      if(size>2*mb)return reject("Demasiadas respuestas.",413);
      const book = bookPath(user);
      const next=data.parse(await req.json());
      if((await load(book)).version!==next.version)return reject("Hubo cambios en otro dispositivo. Abre nuevamente el chat.",409);
      const names = new Set<string>();
      const files = new Set<string>();
      for (const item of next.items) {
        if (names.has(item.name)) return reject("Revisa el nombre del atajo.", 400);
        names.add(item.name);
        for (const attachment of item.attachments) files.add(attachment.file);
      }
      for (const file of files) {
        const asset = await getWebAsset(file);
        if (!asset || !ownsShortcut(user, asset)) return reject("Revisa los archivos del atajo.", 400);
      }
      next.version=randomUUID();
      const tmp=book+"."+next.version;
      try{await writeFile(tmp,JSON.stringify(next),{mode:0o600,flag:"wx"});await rename(tmp,book);}finally{await unlink(tmp).catch(()=>{});}
      return Response.json(next,{headers});
    }
    const file=(await req.formData()).get("file");
    if(!(file instanceof File)||file.size<1||file.size>12*mb)return reject("Archivo vacío o de más de 12 MB.",400);
    const b=Buffer.from(await file.arrayBuffer()),head=b.subarray(0,12).toString("hex"),mime=file.type.split(";")[0].toLowerCase();
    const image=mime==="image/jpeg"&&head.startsWith("ffd8ff")||mime==="image/png"&&head.startsWith("89504e470d0a1a0a")||mime==="image/webp"&&head.startsWith("52494646")&&head.endsWith("57454250")||mime==="image/gif"&&head.startsWith("47494638");
    const video=/^video\/(mp4|quicktime|webm)$/.test(mime)&&/^(webm|m4a)$/.test(audioKind(b)||"");
    const audio=/^audio\/(mpeg|mp3|mp4|aac|webm|ogg|flac|wav|x-wav|x-m4a|amr)$/.test(mime)&&!!audioKind(b);
    const doc=mime==="application/pdf"&&head.startsWith("255044462d")||/^(text\/plain|text\/csv)$/.test(mime)&&!b.includes(0)||
      /^application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)$/.test(mime)&&head.startsWith("504b0304");
    const type=image?"IMAGE":video?"VIDEO":audio?"AUDIO":doc?"DOCUMENT":"";
    if(!type)return reject("Formato no compatible. Usa foto, MP4, WebM, MOV, audio, PDF, TXT, CSV, DOCX, XLSX o PPTX.",400);
    const key=randomUUID();
    const name=file.name.replace(/[^a-zA-Z0-9_. -]/g,"_").slice(-110).replace(/^\.+/,"")||"archivo";
    if(!/\.(?:jpe?g|png|gif|webp|mp4|mov|webm|m4a|ogg|oga|opus|wav|amr|flac|aac|mp3|pdf|txt|csv|docx|xlsx|pptx)$/i.test(name))return reject("Revisa la extensión del archivo.",400);
    const filePath = join(root, key);
    await writeFile(filePath, b, { mode: 0o600, flag: "wx" });
    try {
      await writeFile(filePath + ".json", JSON.stringify({ type, name, mime, chat, ownerId: user.userId }), { mode: 0o600, flag: "wx" });
    } catch (error) {
      await unlink(filePath).catch(() => {});
      throw error;
    }
    return Response.json({url:prefix+key,name},{headers});
  } catch {
    return reject("No se pudo guardar. Revisa los datos e inténtalo otra vez.", 400);
  } finally {
    writing.delete(user.userId);
  }
}
