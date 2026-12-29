import { selected } from "./astra-options";
import type { Prisma } from "@prisma/client";
import {behavior} from "./astra-training";
import type {Policy} from "./astra-policy";
import { prisma } from "./prisma";
import {
  technicalReply,
  technicalIntent,
  headsetDetails,
  batteryDetail,
} from "./astra-negotiation";
import { cartFromReceipt, quoteReply, replyTopic } from "./astra-quote-reply";
import { enabledFrom, salesIO } from "./astra-direct-sales";
import { currentPolicy } from "./astra-policy-store";
import type { Destination, Thread } from "./astra-sales-provider";
import { receiptKey } from "./astra-collection";
import { normalizeRequest } from "./astra-sales-context";
import { planCart, type Answer, type Cart } from "./astra-chat-cart";
import { lockWebPhotoStock, salesPhotos } from "./astra-sales-photos";
import { words } from "./astra-policy";
import { preference } from "./astra-selling-points";
import {lockWebChat,notifyWebChat} from "./web-chat";
import {policySchema,defaults} from "./astra-policy";

const minute = 60000;
const day = 1440 * minute;
const reminder =
  /^(?:por favor )?(?:recuerdame|avisame|escribeme) (?:la cotizacion |el precio )?(?:en una hora|en 1 hora)(?: por favor)?$/;

export function followupWindow(elapsed: number, now: Date, requested = false, policy?:Policy) {
  const hour = (now.getUTCHours() + 19) % 24; // Lima
  const settings=behavior(policy);
  return (
    settings.followup!=="off" && (requested || settings.followup==="standard") &&
    hour >= (selected(policy,"hours")?10:9) &&
    hour < (selected(policy,"hours")?18:20) &&
    elapsed >= (requested ? 60 : settings.minutes) * minute &&
    elapsed < (requested ? (selected(policy,"reminder")?75:90) : 1435) * minute
  );
}

export function safeInquiry(messages: string[]) {
  return (
    messages.length > 0 &&
    messages.length <= 4 &&
    messages.every(
      (text) =>
        text.length < 250 &&
        !/[\d]{7}|@|S\/|(?:https?:|www\.)/i.test(text) &&
        !/\b(?:no gracias|no quiero|ya no|no deseo|no me|no insist|no escribas|no contacten|no enviar|no llamar|baja|stop|cancel\w*|gracias|luego|te aviso|asesor\w*|persona|humano|reclam\w*|devolucion|garantia|pago|pague|pagado|abono|transfer\w*|deposit\w*|yape|plin|voucher|comprobante|confirm\w*|pedido|cajon\w*)\b/.test(
          words(text),
        ),
    )
  );
}

// Only reply to a pending question or an explicitly requested reminder.
// Silence, an unsent draft and a previous quote are never consent on their own.
export function pendingIntent(messages: string[], count: number) {
  if (!safeInquiry(messages)) return;
  const parts = messages.map(normalizeRequest).filter(Boolean);
  if (
    parts.length !== 1 ||
    messages.some(
      (m) => !m.trim() || (!normalizeRequest(m) && !/^[?¿ ]+$/.test(m)),
    )
  )
    return;
  const q = parts[0];
  if (reminder.test(q)) return "reminder";
  if (
    /^(?:me puedes? (?:decir )?)?(?:el )?(?:precio|cuanto cuesta|a cuanto esta|precio por mayor|cuanto vale|tiene stock|esta disponible|me cotizas|me puede cotizar)$/.test(
      q,
    )
  )
    return "price";
  if (
    /^(?:y )?(?:las |sus |que )?(?:caracteristicas|especificaciones(?: tecnicas)?)(?: tiene)?$/.test(
      q,
    )
  )
    return "details";
  if (
    /^(?:me (?:puedes? )?)?(?:envia|enviar|manda|mandar|muestra|mostrar|ensenar)?(?:me)? ?(?:la |una )?(?:foto|imagen)(?: del producto)?$/.test(
      q,
    )
  )
    return "photo";
  if (
    count > 1 &&
    /^(?:ese|esa|este|esta|una parecida|el mas grande|uno mas grande)$/.test(q)
  )
    return "choose";
}

export type Review = {
  fingerprint: string;
  code?: string;
  prompt?: string;
  prefix?: string;
};
const fingerprint = (id: string, t: Thread) =>
  receiptKey(
    id,
    t.previousId,
    ...t.incoming.flatMap((m) => [m.messageId, m.text]),
  );
const available = (t: Thread | undefined): t is Thread =>
  !!(
    t?.enabled &&
    t.canNotify &&
    t.previousBot &&
    !t.hadAgent &&
    t.lastCustomer &&
    t.incoming[0] &&
    t.lastId === t.incoming[0].messageId &&
    Math.abs(+t.lastCustomer - +t.incoming[0].receivedAt) < 30000 &&
    Date.now() - +t.lastCustomer < day - 5 * minute
  );

async function eligible(
  tx: Prisma.TransactionClient,
  chat: Destination,
  id: string,
  comparison = false,
) {
  const since = new Date(Date.now() - day);
  const latest = await tx.astraCheckout.findFirst({
    where: chat,
    orderBy: { createdAt: "desc" },
  });
  if (
    latest?.id !== id ||
    latest.status !== "accepted" ||
    latest.createdAt < since
  )
    return false;
  if (
    await tx.astraHandoff.findFirst({
      where: {
        ...chat,
        OR: [{ closedAt: null }, { createdAt: { gte: since } }],
      },
    })
  )
    return false;
  if (
    await tx.astraSale.findFirst({
      where: {
        ...chat,
        OR: [{ createdAt: { gte: since } }, { order: { status: "PENDING" } }],
      },
    })
  )
    return false;
  if (
    await tx.astraProof.findFirst({
      where: { ...chat, receivedAt: { gte: since } },
    })
  )
    return false;
  // A new customer answer may be resolved, but cannot trigger another reminder.
  if (
    (comparison && latest.kind === "select") ||
    (latest.payload as { followup?: boolean })?.followup === true ||
    (latest.kind === "ask" &&
      ["headset", "battery", "power", "wattage"].includes(
        (latest.payload as Cart)?.technicalChoice ?? "",
      ))
  )
    return true;
  return !(await tx.astraCheckout.findFirst({
    where: {
      ...chat,
      createdAt: { gte: since },
      payload: { path: ["followup"], equals: true },
    },
  }));
}

async function compose(
  chat: Destination | {channel:"WEB";conversationId:string},
  prior: Cart,
  intent: string | undefined,
  review?: Review,
  policy?:Policy,
): Promise<Answer | undefined> {
  const codes = prior.choices ?? prior.webOrder?.items.map((p) => p.code) ?? [];
  if (review?.prompt) return { kind: "ask", text: review.prompt, cart: {} };
  if (!review && !intent) return;
  if (!review && codes.length > 1) {
    if (codes.length > 3 || codes.some((c) => !/^[-\w]{1,36}$/.test(c))) return;
    const request =
      intent === "photo"
        ? "ver en foto"
        : intent === "details"
          ? "consultar en detalle"
          : "cotizar";
    return {
      kind: "ask",
      text:
        "¿Qué modelo quieres " +
        request +
        "? " +
        codes.join(", ") +
        (selected(policy,"resume")?". Escríbeme el código y la cantidad.":". Escríbeme el código."),
      cart: { choices: codes },
    };
  }
  const code = review?.code ?? codes[0];
  if (!code || !/^[-\w]{2,36}$/.test(code)) return;
  const number =
    "P-" +
    receiptKey(chat.channel, chat.conversationId).slice(0, 10).toUpperCase();
  const price = await planCart(
    prisma,
    chat.channel,
    "precio de " + code.replaceAll("-", " "),
    number,
    {},[],policy,
  );
  if (
    price?.kind !== "ask" ||
    price.cart.choices?.length !== 1 ||
    price.cart.choices[0] !== code ||
    !price.text.includes("(" + code + ")") ||
    !price.text.includes("S/") ||
    price.cart.webOrder
  )
    return;
  if (intent === "details") {
    const details = await planCart(
      prisma,
      chat.channel,
      "características",
      number,
      { choices: [code] },
      [],policy,
    );
    if (
      !details ||
      details.cart.webOrder ||
      !details.text.includes("(" + code + ")")
    )
      return;
    return { ...details, kind: "ask" };
  }
  if (review?.prefix) price.text = review.prefix + "\n" + price.text;
  if (intent === "reminder")
    price.text = "Como me pediste, te recuerdo la cotización.\n" + price.text;
  if (prior.webOrder && codes.length === 1 && codes[0] === code) {
    price.text = price.text.replace(
      /(?:¿Cuántas unidades deseas|¿Te preparo una unidad de [\w-]+)\?$/,
      "¿Es el modelo que buscabas?",
    );
    price.cart = prior;
  }
  return price;
}

export async function resumeQuote(
  chat: Destination,
  review?: Review,
  preview = false,
  io = salesIO,
) {
  const { channel, conversationId } = chat;
  const since = await enabledFrom(channel);
  if (!since || !(await io.enabled())) return "disabled";
  const quote = await prisma.astraCheckout.findFirst({
    where: chat,
    orderBy: { createdAt: "desc" },
  });
  const headset =
    quote?.kind === "ask" &&
    (quote.payload as Cart)?.technicalChoice === "headset";
  const power =
    quote?.kind === "ask" &&
    ["battery", "power", "wattage"].includes(
      (quote.payload as Cart)?.technicalChoice ?? "",
    );
  const candidate =
    !review &&
    quote?.kind === "select" &&
    (quote.payload as Cart)?.choices?.length;
  const thread = candidate ? await io.read(chat) : undefined;
  const comparison = !!(
    candidate &&
    thread?.incoming.length === 1 &&
    preference(thread.incoming[0].text)
  );
  const replying =
    comparison ||
    headset ||
    power ||
    (quote?.payload as { followup?: boolean })?.followup === true;
  if (
    !quote ||
    (replying && review) ||
    +quote.createdAt < since ||
    !["ask", "select", "summary"].includes(quote.kind) ||
    (quote.kind === "ask" &&
      !replying &&
      !(quote.payload as { quoted?: boolean })?.quoted) ||
    !(await eligible(prisma, chat, quote.id, comparison))
  )
    return "excluded";
  const t = candidate ? thread : await io.read(chat);
  if (!available(t)) return "inactive";
  const mark = fingerprint(quote.id, t);
  if (
    review
      ? mark !== review.fingerprint
      : t.previousId !== quote.outgoingId ||
        t.incoming.some((m) => m.files.length)
  )
    return "changed";
  const latest = t.incoming[0];
  const { messageId } = latest;
  const key = { ...chat, messageId };
  const where = { channel_conversationId_messageId: key };
  const draft = await prisma.astraDraft.findUnique({ where });
  if (
    draft?.state !== "ready" ||
    +draft.receivedAt < +quote.createdAt ||
    Math.abs(+draft.receivedAt - +latest.receivedAt) > 30000
  )
    return "draft";
  const dispatch = await prisma.astraDispatch.findUnique({ where });
  if (dispatch && dispatch.state !== "review") return "dispatch";
  const policy = await currentPolicy(channel);
  const texts = t.incoming.map((m) => m.text);
  if (
    !policy.config.enabled ||
    policy.revision !== draft.policyRevision ||
    texts.some((text) =>
      policy.config.rules.some((r) =>
        (" " + words(text) + " ").includes(" " + words(r.phrase) + " "),
      ),
    ) ||
    !safeInquiry(
      texts.map((s) =>
        review &&
        texts.length > 1 &&
        /^https:\/\/vt\.tiktok\.com\/\w+\/$/.test(s)
          ? ""
          : s,
      ),
    )
  )
    return "policy";
  const prior = quote.payload as Cart;
  const count = prior.choices?.length ?? prior.webOrder?.items.length ?? 0;
  const technical =
    replying && (headset || power || technicalIntent(t.previousText, texts));
  // Only answer a matching new detail, never send a reminder on a technical thread.
  if (headset && !headsetDetails(words(texts.join(" ")), prior))
    return "unresolved";
  if (power && !batteryDetail(texts, prior)) return "unresolved";
  const topic =
    replying && texts.length === 1
      ? replyTopic(latest.text, t.previousText)
      : undefined;
  if (
    replying &&
    ((!topic && !technical) ||
      (t.previousAt && +latest.receivedAt <= +t.previousAt))
  )
    return "unresolved";
  const intent = review || replying ? undefined : pendingIntent(texts, count);
  const inTime = () =>
    followupWindow(
      Date.now() - +latest.receivedAt,
      new Date(),
      intent === "reminder",
      replying || review ? undefined : policy.config,
    );
  if (!inTime() || (!review && !replying && !count)) return "window";
  const build = () =>
    technical
      ? technicalReply(
          prisma,
          channel,
          "P-" +
            receiptKey(channel, conversationId, messageId)
              .slice(0, 10)
              .toUpperCase(),
          t.previousText,
          texts,
          prior,
          policy.config,
        )
      : replying
        ? quoteReply(
            prisma,
            chat,
            latest.text,
            t.previousText,
            "P-" +
              receiptKey(channel, conversationId, messageId)
                .slice(0, 10)
                .toUpperCase(),
            prior,
            policy.config,
          )
        : compose(chat, prior, intent, review,policy.config);
  const answer = await build();
  if (!answer?.text || answer.text.length > 1000 || answer.kind !== "ask")
    return "unresolved";
  const photo =
    (power && !!answer.cart.choices?.length) ||
    (replying && !technical && topic !== "child" && topic !== "comparison") ||
    !!review?.code ||
    (count === 1 &&
      (intent === "photo" || intent === "price" || intent === "reminder"));
  const images =
    (replying || review || intent==="photo" || behavior(policy.config).attachReminder) &&
    policy.config.images &&
    policy.config.matchPhoto &&
    (!prior.noPhotos || intent === "photo" || topic === "photos");
  const pictures =
    photo && images ? await salesPhotos(answer, "manda la foto", prior) : [];
  if (
    !pictures.length &&
    (review?.code || topic === "photos" || (intent === "photo" && count === 1))
  )
    return "missing-photo";
  if (preview) return { text: answer.text, images: pictures.length };
  const upload = pictures.length
    ? await io.products(channel, pictures)
    : undefined;
  if (pictures.length && !upload?.products) return "upload";
  const check = await build();
  if (
    JSON.stringify(check) !== JSON.stringify(answer) ||
    (pictures.length &&
      JSON.stringify(pictures) !==
        JSON.stringify(await salesPhotos(answer, "manda la foto", prior)))
  )
    return "catalog";
  const again = await io.read(chat);
  if (
    !available(again) ||
    again.address !== t.address ||
    again.inboxId !== t.inboxId ||
    fingerprint(quote.id, again) !== mark ||
    again.incoming.some((m, i) => m.text !== texts[i]) ||
    (await currentPolicy(channel)).revision !== policy.revision ||
    (await enabledFrom(channel)) !== since ||
    !(await io.enabled()) ||
    !inTime()
  )
    return "changed";
  const id = receiptKey(channel, conversationId, messageId);
  const reserved = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${channel + ":" + conversationId}, 31))`;
    if (!(await eligible(tx, chat, quote.id, comparison)) || !inTime())
      return false;
    const changed = await tx.astraDraft.updateMany({
      where: { ...key, state: "ready", receivedAt: draft.receivedAt },
      data: { state: "checkout" },
    });
    if (!changed.count) return false;
    const payload = {
      ...cartFromReceipt(answer.cart),
      ...(replying
        ? { replyToFollowup: quote.id }
        : { followup: true, sourceQuote: quote.id }),
      quoted: answer.text.includes("S/"),
      noPhotos: prior.noPhotos && !pictures.length,
      shown: [...(prior.shown ?? []), ...pictures.map((p) => p.url)].slice(-12),
    };
    await tx.astraCheckout.create({
      data: {
        ...key,
        id,
        kind: "ask",
        status: "sending",
        payload: payload as unknown as Prisma.InputJsonObject,
      },
    });
    return true;
  });
  if (!reserved) return "claimed";
  let outgoingId: string | undefined;
  try {
    outgoingId = await io.post(again, answer.text, id, upload);
    return outgoingId ? "accepted" : "unknown";
  } finally {
    // A timeout could be an accepted send. Never replay it automatically.
    await prisma.astraCheckout.update({
      where: { id },
      data: { outgoingId, status: outgoingId ? "accepted" : "unknown" },
    });
  }
}

// A web reminder stays in the originating session. Only an unanswered
// request or a reminder explicitly requested by this visitor is eligible.
export async function resumeWebQuote(conversationId:string,now=new Date()){
  const chat={channel:"WEB" as const,conversationId};
  const change=await prisma.$transaction(async tx=>{
    const state=await lockWebChat(tx,conversationId);
    if(!state?.botEnabled || state.assignedUserId ||
      !(await tx.storeSettings.findUnique({where:{id:1}}))?.botMasterSwitch)return false;
    const enabled=(await tx.astraDeliveryChannel.findUnique({where:{channel:"WEB"}}))?.enabledFrom;
    const saved=await tx.astraPolicy.findFirst({where:{channel:"WEB"},orderBy:{revision:"desc"}});
    const p=saved?policySchema.safeParse(saved.config).data:defaults;
    if(!enabled || !p?.enabled || !p.history || !p.interpretNames || behavior(p).followup==="off")return false;
    const quote=await tx.astraCheckout.findFirst({where:chat,orderBy:{createdAt:"desc"}});
    if(!quote || quote.createdAt<enabled || +now- +quote.createdAt>=day || quote.status!=="accepted" ||
      !["ask","select","reminder"].includes(quote.kind) || !quote.outgoingId)return false;
    const cart=quote.payload as Cart;
    if(cart.webOrder || !cart.choices?.length || cart.box || cart.technicalChoice)return false;
    const messages=await tx.chatMessage.findMany({where:{conversationId},orderBy:[{createdAt:"desc"},{id:"desc"}],take:8});
    const last=messages[0],requested=quote.kind==="reminder";
    if(!last || last.status==="failed" || last.status==="deleted" || last.messageType!=="TEXT")return false;
    const intent=requested?"reminder":pendingIntent([last.content],cart.choices.length);
    if(!intent || !followupWindow(+now- +last.createdAt,now,intent==="reminder",p))return false;
    if(requested){
      if(last.id!==quote.outgoingId || state.status!=="ESPERANDO_CLIENTE" || last.senderType!=="BOT")return false;
    }else{
      const prior=messages.slice(1).find(m=>m.messageType!=="IMAGE" || m.senderType!=="BOT");
      if(last.senderType!=="CUSTOMER" || state.status!=="REQUIERE_ASESOR" || prior?.id!==quote.outgoingId ||
        !await tx.astraDraft.findFirst({where:{...chat,messageId:last.id,state:"ready"}}))return false;
    }
    if(await tx.astraHandoff.findFirst({where:{...chat,closedAt:null}}) ||
       await tx.astraSale.findFirst({where:{...chat,order:{status:"PENDING"}}}))return false;
    const answer=await compose(chat,cart,intent,undefined,p);
    if(!answer || answer.cart.webOrder || answer.kind!=="ask")return false;
    const id=receiptKey("WEB",conversationId,last.id,"followup"),outgoingId="astra-web-"+id;
    const photos=p.matchPhoto && p.images && behavior(p).attachReminder?
      await salesPhotos(answer,"foto",cart,tx):[];
    if (!await lockWebPhotoStock(tx, photos)) return false;
    await tx.chatMessage.create({data:{id:outgoingId,conversationId,externalMessageId:outgoingId,createdAt:now,
      senderType:"BOT",direction:"OUTBOUND",status:"sent",messageType:"TEXT",content:answer.text,metadata:{astra:true}}});
    for(const [i,photo]of photos.entries()){
      const key=outgoingId+"-photo-"+i;
      await tx.chatMessage.create({data:{id:key,conversationId,externalMessageId:key,createdAt:now,
        senderType:"BOT",direction:"OUTBOUND",status:"sent",messageType:"IMAGE",mediaUrl:photo.url,content:photo.code,metadata:{astra:true}}});
    }
    await tx.astraCheckout.create({data:{...chat,id,messageId:last.id,kind:"ask",status:"accepted",outgoingId,
      createdAt:now,payload:JSON.parse(JSON.stringify({...answer.cart,followup:true}))}});
    await tx.conversation.update({where:{id:conversationId},data:{lastMessageAt:now,status:"ESPERANDO_CLIENTE",unreadCount:0}});
    return true;
  });
  if(change)notifyWebChat(conversationId);
  return change;
}

export async function followupLoop() {
  if (!followupWindow(11 * minute, new Date()) || !(await salesIO.enabled()))
    return;
  const now = Date.now();
  const web=await prisma.$queryRaw<{conversationId:string}[]>`
    SELECT c.id AS "conversationId" FROM "Conversation" c
    JOIN LATERAL (SELECT kind,"createdAt" FROM "AstraCheckout" a WHERE a.channel='WEB'
      AND a."conversationId"=c.id ORDER BY "createdAt" DESC LIMIT 1) q ON true
    WHERE c.channel='WEB' AND c."botEnabled" AND c."assignedUserId" IS NULL
      AND c."lastMessageAt" BETWEEN ${new Date(now-90*minute)} AND ${new Date(now-10*minute)}
      AND (q.kind='reminder' OR (q.kind IN ('ask','select') AND c.status='REQUIERE_ASESOR'))
    ORDER BY c."lastMessageAt" LIMIT 40`.catch(()=>{console.warn("[astra] Seguimiento web pendiente");return [];});
  for(const row of web)await resumeWebQuote(row.conversationId).catch(()=>console.warn("[astra] Revisión web pendiente"));
  const rows = await prisma.$queryRaw<Destination[]>`
    SELECT d.channel,d."conversationId" FROM "AstraDraft" d
    JOIN LATERAL (SELECT kind,status,"createdAt",payload FROM "AstraCheckout" a
      WHERE a.channel=d.channel AND a."conversationId"=d."conversationId"
      ORDER BY "createdAt" DESC LIMIT 1) c ON TRUE
    WHERE d.channel IN ('WHATSAPP','MESSENGER') AND d.state='ready'
      AND d."receivedAt" BETWEEN ${new Date(now - 90 * minute)} AND ${new Date(now - 10 * minute)}
      AND c.status='accepted' AND c.kind IN ('select','ask','summary')
      AND c."createdAt"<d."receivedAt" AND c."createdAt">${new Date(now - day)}
      AND NOT EXISTS(SELECT 1 FROM "AstraDraft" n WHERE n.channel=d.channel AND n."conversationId"=d."conversationId"
        AND n."receivedAt">d."receivedAt")
    ORDER BY d."receivedAt" DESC LIMIT 40`;
  for (const row of rows) {
    try {
      await resumeQuote(row);
    } catch {
      console.warn("[astra] seguimiento sin confirmar");
    }
  }
}
