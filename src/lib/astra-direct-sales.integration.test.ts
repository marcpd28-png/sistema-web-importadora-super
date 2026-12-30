import { registerTestContact } from "./web-contact.fixture";
import { catalogPhotoCode } from "./telegram-product-image";
import { salesAttention } from "./astra-attention";
import { completeQuote, pendingQuote } from "./astra-quote";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { decodeYCloudEvent, saveYCloudEvent } from "./ycloud-events";
import { directSales, notifySales, salesIO } from "./astra-direct-sales";
import { salesReport } from "./astra-sales-report";
import { listChatPayments, reviewOrder, reviewChatPayment } from "./order-review";
import { readSalesThread, sendSalesAnswer, uploadSheet, type Thread } from "./astra-sales-provider";
import { collectProof } from "./astra-collection";
import { salesChat, proofLink } from "./astra-sales-links";
import { planCart } from "./astra-chat-cart";
import { continueNegotiation } from "./astra-affirmative";

const url = new URL(process.env.DATABASE_URL || "https://invalid");
const local =
  process.env.WEB_CHAT_TEST === "1" &&
  url.hostname === "127.0.0.1" &&
  url.searchParams.get("schema") === "astra_direct_test";
test("Pedido directo, QR, comprobantes, revisión y conteo en ambas bandejas", { skip: !local }, async (t) => {
  const db = prisma;
  const actorId = randomUUID(),
    from = "+51900000001",
    sender = "+51900000002";
  process.env.YCLOUD_WHATSAPP_FROM = from;
  process.env.YCLOUD_API_KEY = "test-only";
  async function clean() {
    await db.astraHandoff.deleteMany();
    await db.socialAdvisorQueue.deleteMany();
    await db.astraProof.deleteMany();
    await db.order.deleteMany();
    await db.astraCheckout.deleteMany();
    await db.chatContact.deleteMany();
    await db.astraDeliveryChannel.deleteMany();
    await db.product.deleteMany();
    await db.storeSettings.deleteMany();
    await db.user.deleteMany();
  }
  t.after(async () => {
    await clean();
    await db.$disconnect();
  });
  await clean();
  // Seed before the first lookup, which caches catalog identities for 45 seconds.
  await db.product.createMany({data:[
    ["N1434","MAQUINA PARA HACER HIELO TX-H334"],["QAICE","COOLER PARA CELULAR HIELO"],
    ["QAKID","ASISTENTE ALEXA ECHO POP KIDS"],["QAFAN","FOCO VENTILADOR CON CONTROL 48W"]
  ].map(([code,name])=>({code,name,slug:"qa-w-"+code.toLowerCase(),category:"Tecnología",unitPrice:128,stockUnits:5,
    isVisible:true,localImageUrl:"/uploads/products/"+code+".webp",imageUrl:"/uploads/products/"+code+".webp"}))});
  await db.user.create({
    data: { id: actorId, role: "ADMIN", email: "demo@example.invalid", name: "QA", passwordHash: "disabled" },
  });
  const advisor = { userId: randomUUID(), role: "ASESOR" };
  await db.user.create({
    data: {
      id: advisor.userId,
      role: "ASESOR",
      name: "Prueba",
      email: "agent@example.invalid",
      passwordHash: "disabled",
    },
  });
  await db.astraDeliveryChannel.createMany({
    data: ["MESSENGER", "MESSENGER_VENTAS", "WHATSAPP_VENTAS"].map((channel) => ({
      channel,
      enabledFrom: new Date(Date.now() - 60000),
    })),
  });
  await db.storeSettings.create({ data: { id: 1, botMasterSwitch: true } });
  for (const channel of ["MESSENGER","WHATSAPP"] as const){
    const prior={choices:["VM120","VM121"],asking:true};
    const shipping=await planCart(db,channel,"Hace envíos","test",prior);
    assert.match(shipping?.text??"",/asesora cotiza.*distrito/);
    assert.deepEqual(shipping?.cart.choices,prior.choices);
    const use=await planCart(db,channel,"Si puede cargar laptop y parlante","test");
    assert.match(use?.text??"",/watts/);
    assert.equal(use?.cart.webOrder,undefined);
  }
  await db.product.createMany({data:[180,130].map(n=>({
    code:"PQ"+n,name:"(PQ"+n+") PISCINA INFLABLE "+n+"*85*55CM",slug:"piscina"+n,
    stockUnits:n===180?0:9,isVisible:n!==180,unitPrice:75,wholesaleMinQty:3,wholesalePrice:60,
    localImageUrl:"/uploads/products/prueba"+n+".webp",imageUrl:"/uploads/products/prueba"+n+".webp",
  }))});
  for(const ch of ["MESSENGER","WHATSAPP"] as const){
    const offer=await planCart(db,ch,"Hola la piscina de 180","test");
    assert.match(offer?.text??"",/180 cm está agotada[\s\S]+alternativa[\s\S]+130/);
    const repeat=await planCart(db,ch,"La de 180 cm","test",offer?.cart);
    assert.match(repeat?.text??"",/180 cm está agotada/);
    assert.deepEqual(repeat?.cart.choices,["PQ130"]);
  }
  await db.product.update({where:{code:"PQ180"},data:{stockUnits:3,isVisible:true}});
  const returned=await planCart(db,"MESSENGER","Precio de piscina de 180 cm","test");
  assert.deepEqual(returned?.cart.choices,["PQ180"]);
  assert.doesNotMatch(returned?.text??"",/agotada|alternativa/);
  await db.product.deleteMany({where:{code:{in:["PQ130","PQ180"]}}});
  for (const [i, name] of [
    "Ventilador de techo Opalux 30W",
    "Ventilador de pared Opalux 50W",
    "Lámpara de escritorio",
  ].entries()) {
    await db.product.create({
      data: {
        code: "VM12" + i,
        name,
        localImageUrl: "/uploads/products/super-qa" + i + ".jpg",
        slug: "producto" + i,
        stockUnits: 100 - i,
        unitPrice: 50,
        wholesalePrice: 40,
        wholesaleMinQty: 3,
        unitsPerBox: 6,
        boxPrice: 210,
        isVisible: true,
        imageUrl: "/uploads/products/qa.webp",
      },
    });
  }
  const fixture = [
    { code: "O843", name: "(O843-BLUE) TABLET TAB 20 WIFI 4+8/64GB BLUE", unitPrice:419, wholesalePrice:389 },
    { code: "N1213", name: "(N1213) SOPORTE DE TABLET MY-7671", unitPrice:27, wholesalePrice:22 },
    { code: "O1150-BLUE", name: "TABLET BLACKVIEW LINK MINI KIDS", unitPrice:319, wholesalePrice:289 },
    { code: "N2544", name: "(N2544) MINI VENTILADOR CON LUZ D-H6801-50W", unitPrice:65, wholesalePrice:60 },
    { code: "SP901", name: "PARLANTE XBR 20W", unitPrice: 90, wholesalePrice: 60 },
    { code: "SP902", name: "PARLANTE XBR 10W", unitPrice: 68, wholesalePrice: 65 },
    { code: "SP903", name: "PARLANTE MINI", unitPrice: 75, wholesalePrice: 49 },
    { code: "SP904", name: "FUNDA PARA PARLANTE", unitPrice: 9, wholesalePrice: 7 },
    {
      code: "CM100",
      name: "CAMARA C301",
      technicalSpecs: "Almacenamiento: MicroSD de 8 a 256 GB\nIncluye: Cámara y cable",
      unitPrice: 100,
      wholesalePrice: 85,
    },
    { code: "SD-16", name: "MEMORIA MICRO SD 16GB", unitPrice: 19, wholesalePrice: 15 },
    { code: "SD512", name: "MEMORIA MICRO SD 512GB", unitPrice: 9, wholesalePrice: 7 },
    { code: "BT454", name: "Audífonos PRO", unitPrice: 8, wholesalePrice: 7 },
  ];
  for (const p of fixture)
    await db.product.create({
      data: {
        ...p,
        category: "Test",
        slug: "test-" + p.code,
        wholesaleMinQty: 3,
        stockUnits: 10,
        isVisible: true,
        imageUrl: "/uploads/products/qa.webp",
      },
    });
  await db.product.update({
    where: { code: "CM100" },
    data: {
      digitalProfile: { create: { status: "PUBLICADA" } },
      specifications: { create: { name: "Incluye", value: "Cámara y cable" } },
    },
  });
  const number = "P-9876543210";
  const tablets = await planCart(db,"MESSENGER","presio de tablte",number);
  for(const channel of ["WHATSAPP","MESSENGER"] as const){
    const prior={choices:["SP901"],asking:true};
    const affordable=await planCart(db,channel,"solo tengo S/ 70",number,prior);
    assert.equal(affordable?.kind,"ask");
    assert.deepEqual(affordable.cart.choices,["SP902"]);
    assert.equal(affordable.cart.webOrder,undefined);
    const accepted=await continueNegotiation(db,channel,"sí",number,affordable.cart,affordable.text);
    assert.equal(accepted?.kind,"summary");
    assert.equal(accepted.cart.webOrder?.items[0].code,"SP902");
    assert.equal(accepted.cart.webOrder?.items[0].quantity,1);
    const shipment=await planCart(db,channel,"3 unidades con envío a Lima",number,prior);
    assert.equal(shipment?.kind,"summary");
    assert.equal(shipment.cart.webOrder?.items[0].quantity,3);
    assert.equal(shipment.cart.webOrder?.items[0].priceCents,6000);
    assert.equal(shipment.cart.webOrder?.delivery,"delivery");
    assert.equal(shipment.cart.webOrder?.shippingPending,true);
    assert.match(shipment.cart.webOrder?.note??"",/Lima/);
  }
  for (const channel of ["WHATSAPP","MESSENGER"] as const) {
    const inquiry = await planCart(db,channel,"Consulta por soporte de tablet",number);
    assert.deepEqual(inquiry?.cart.choices,["N1213"]);
    assert.equal(inquiry?.cart.webOrder,undefined);
  }
  assert.deepEqual(tablets?.cart.choices?.sort(),["O1150-BLUE","O843"]);
  assert.deepEqual((await planCart(db,"MESSENGER","precio de soporte de tablet",number))?.cart.choices,["N1213"]);
  assert.deepEqual((await planCart(db,"MESSENGER","soporte para tablet",number))?.cart.choices,["N1213"]);
  assert.match((await planCart(db,"MESSENGER","Tienes catálogo con precios de tablet Consolas de juegos y Los robot",number))?.text??"",/tiendavirtualsuper.com\/catalogo/);
  const quoted = await planCart(db,"MESSENGER","MINI VENTILADOR CON LUZ D-H6801-50W (N2544) a S/ 1.00 por unidad.",number);
  assert.match(quoted?.text??"",/65\.00/);
  assert.equal(quoted?.kind,"ask");
  assert.match((await planCart(db,"MESSENGER","Tiene YouTube",number,{choices:["O843"]}))?.text??"",/no confirma/);
  assert.match((await planCart(db,"MESSENGER","me indica a que hora se puede pasar por tiends",number))?.text??"",/lunes a sábado/);
  const budget = await planCart(db, "WHATSAPP", "quiero 3 SP901 para recojo", number);
  const cheaper = await planCart(db, "WHATSAPP", "tienes algo mas barato", number, budget?.cart);
  assert.equal(cheaper?.kind, "select");
  assert.deepEqual(cheaper?.cart.choices, ["SP901", "SP903"]);
  assert.match(cheaper!.text, /147\.00.*Ahorras S\/ 33\.00/);
  const chosenUnits = await planCart(db, "WHATSAPP", "la opción 2, 4 unidades", number, cheaper!.cart);
  assert.equal(chosenUnits?.cart.webOrder?.totalCents, 19600);
  assert.equal(chosenUnits?.cart.webOrder?.items.length, 1);
  const chosen = await planCart(db, "WHATSAPP", "2", number, cheaper!.cart);
  assert.equal(chosen?.cart.webOrder?.items.length, 1);
  assert.equal(chosen?.cart.webOrder?.totalCents, 14700);
  assert.equal(chosen?.cart.deliverySet, true);
  const camera = await planCart(db, "MESSENGER", "quiero 1 CM100", number);
  const box = await planCart(db, "MESSENGER", "Qué incluye en la caja?", number, camera?.cart);
  assert.match(box?.text ?? "", /incluye cámara y cable/i);
  assert.equal(
    (await planCart(db, "MESSENGER", "cuánto me salen 3 unidades", number, box?.cart))?.cart.webOrder
      ?.totalCents,
    25500,
  );
  assert.equal(await planCart(db, "MESSENGER", "-2", number, box?.cart), undefined);
  assert.match(
    (await planCart(db, "WHATSAPP", "me interesa este producto", number, {}, ["CM100"]))?.text ?? "",
    /CM100/,
  );
  assert.match((await planCart(db, "WHATSAPP", "como comprar por mayor", number))?.text ?? "", /3 unidades/);
  for(const medium of ["WHATSAPP","MESSENGER"] as const){
    const sale=await planCart(db,medium,"quiero 1 CM100",number);
    const province=await planCart(db,medium,"Para envío a provincia por favor",number,sale?.cart);
    assert.equal(province?.cart.deliverySet,false);
    assert.notEqual((await planCart(db,medium,"confirmo mi pedido",number,province?.cart))?.kind,"pay");
    const update=await planCart(db,medium,"Lima",number,province?.cart);
    assert.equal(update?.cart.webOrder?.delivery,"delivery");
    assert.equal(update?.cart.webOrder?.shippingPending,true);
    assert.equal(update?.cart.webOrder?.items[0].code,"CM100");
    assert.equal((await planCart(db,medium,"tienen CM100",number))?.kind,"ask");
  }
  const rec = await planCart(db, "MESSENGER", "que mas necesito", number, camera?.cart);
  assert.equal(rec?.cart.extra, "SD-16");
  assert.match(rec!.text, /Falta verificar/);
  assert.equal(rec?.cart.webOrder?.totalCents, 10000);
  const extra = await planCart(db, "MESSENGER", "agrega la memoria", number, rec?.cart);
  assert.equal(extra?.cart.webOrder?.totalCents, 11900);
  assert.equal(extra?.cart.webOrder?.items.length, 2);
  assert.equal((await planCart(db, "MESSENGER", "precio BT454", number))?.kind, "stop");
  assert.equal(
    (await planCart(db, "MESSENGER", "precio de los ventiladores al por mayor y menor", number))?.kind,
    "select",
  );
  let messenger = "1234567";
  for(const channel of ["MESSENGER","WHATSAPP"] as const){
    const qty=await planCart(db,channel,"quiero tres con envío a Huánuco",number);
    assert.equal(qty?.cart.pendingUnits,3);
    assert.equal(qty.cart.destination,"Huánuco");
    const purchase=await planCart(db,channel,"VM120",number,qty.cart);
    assert.equal(purchase?.kind,"summary");
    assert.equal(purchase.cart.webOrder?.subtotalCents,12000);
    assert.match(purchase.text,/Huánuco/);
    assert.equal(await db.order.count(),0);
  }
  let mid = 0,
    ms: Thread = {
      channel: "MESSENGER",
      conversationId: messenger,
      address: "",
      enabled: true,
      name: "Demo",
      inboxId: "12",
      previousBot: false,
      hadAgent: false,
      incoming: [],
      previousText: "",
      previousId: "",
      lastId: "",
      canNotify: true,
    };
  const sent: string[] = [];
  const visuals: string[][] = [];
  const io: typeof salesIO = {
    products: async (channel, products) => ({
      products,
      ...(channel === "MESSENGER"
        ? { messenger: { url: "test", path: "test", size: 1, mimeType: "image/jpeg", name: "product.jpg" } }
        : { wa: "catalog" }),
    }),
    enabled: async () => true,
    read: async () => ms,
    upload: async () => ({
      messenger: { url: "test", path: "test", size: 1, mimeType: "image/jpeg", name: "demo" },
    }),
    post: async (_, text, key, file) => {
      sent.push(text);
      if (file?.products) visuals.push(file.products.map((p) => p.code));
      else if (file) assert.match(text, /QR|Yape/);
      const out = "out" + mid + "-" + sent.length;
      ms = {...ms, incoming:[], lastId:out, previousId:out, previousBot:true, previousText:text};
      return out;
    },
  };
  const step = async (text: string, photo = false, priorText?:string) => {
    const msg = {
      channel: "MESSENGER" as const,
      conversationId: messenger,
      messageId: "in" + ++mid,
      receivedAt: new Date(),
      text,
      files: photo ? [{ attachmentId: "adj" + mid, kind: "IMAGE" as const }] : [],
    };
    ms = { ...ms, lastId: msg.messageId, lastCustomer: msg.receivedAt, incoming: priorText?[msg,{...msg,messageId:msg.messageId+"first",text:priorText}]:[msg] };
    const n = sent.length;
    const job = { ...msg, state: "running" };
    await directSales(job, io);
    if (sent.length > n) {
      const delivered = sent.length;
      assert.equal(await directSales(job, io), true);
      assert.equal(sent.length, delivered);
      ms = {...ms,incoming:[msg]};
      return sent.at(-1)!;
    }
    return "";
  };
  await db.astraCheckout.create({data:{id:randomUUID(),channel:"MESSENGER",conversationId:messenger,messageId:"power-in",outgoingId:"power-choice",status:"accepted",kind:"ask",createdAt:new Date(Date.now()-2000),payload:{asking:true,technicalChoice:"power"}}});
  ms={...ms,previousBot:true,previousId:"power-choice",previousText:"1. Estación 3K3200 de 3000 W\n2. Necesito una salida de 3200 W"};
  assert.match(await step("Una salida de 3200"),/3000 W de salida/);
  assert.equal(await db.astraCheckout.count({where:{kind:"summary"}}),0);
  assert.match(await step("Confirmo"), /producto|modelo/i);
  assert.equal(await db.order.count(), 0);
  assert.match(await step("Quiero 2 ventiladores Opalux"), /Cuál prefieres/);
  assert.deepEqual(visuals, [["VM120"], ["VM121"]]);
  assert.match(sent.at(-2)!,/^1\. .*\(VM120\)/);
  assert.match(sent.at(-1)!,/^2\. .*\(VM121\)/);
  assert.match(await step("Siiiiii por favor"), /1\. VM120.*\n2\. VM121/);
  assert.match(await step("con envío a Huánuco",false,"quiero dos"),/Qué modelo quieres para 2 unidades/);
  assert.equal(await db.order.count(),0);
  assert.match(await step("1"), /100\.00/);
  assert.match(sent.at(-1)!,/Huánuco/);
  assert.equal(visuals.length, 2);
  assert.match(await step("Agrega una lampara de escritorio"), /150\.00/);
  assert.deepEqual(visuals.at(-1), ["VM122"]);
  assert.match(await step("recojo en tienda"), /Confirmo mi pedido/);
  assert.match(await step("sí"), /Confirmo mi pedido/);
  assert.equal(await db.order.count(), 0);
  await db.product.update({ where: { code: "VM120" }, data: { stockUnits: 0 } });
  assert.match(await step("Confirmo mi pedido"), /stock|disponible/i);
  assert.equal(await db.order.count(), 0);
  await db.product.update({ where: { code: "VM120" }, data: { stockUnits: 100 } });
  assert.match(await step("Quiero 3 ventiladores de techo Opalux 30w para recojo"), /120\.00/);
  assert.match(await step("Confirmo mi pedido"), /Yape/);
  assert.match(await step("Confirmo"), /pendiente/);
  assert.equal(await db.order.count(), 1);
  const order = await db.order.findFirstOrThrow();
  assert.match(await step("", true), /verificar/);
  const {saveReceiptEvidence} = await import("./astra-receipt-ocr");
  const {extractReceipt} = await import("./receipt-fields");
  const messengerFile = await db.astraProof.findFirstOrThrow({where:{orderId:order.id}});
  assert.equal((await salesReport(db,"todas",1,"review",new Date(),"MESSENGER")).reviews,0);
  await saveReceiptEvidence(messengerFile,extractReceipt("Yapeaste S/ 110.00 Operación QA001124"));
  const report = await salesReport(db, "todas", 1, "review", new Date(), "MESSENGER");
  assert.equal(report.closed, 0);
  assert.equal(report.reviews, 1);
  const sale = report.rows[0].astraSale!;
  assert.equal(sale.proofs.length, 1);
  assert.equal(salesChat(sale).href, "/admin/mensajes/messenger?chat=" + messenger);
  assert.match(proofLink(sale.proofs[0]), /messenger\/attachments\/1234567\/in/);
  const originalPhoto = ms.incoming[0];
  const {publishReceiptNotice} = await import("./astra-receipt-balance");
  const demoReceipt = (await import("./receipt-fields")).extractReceipt("Yapeaste S/ 110.00 Operación QA001124")!;
  const setPartial = async (orderId:string, channel:string, conversationId:string) => {
    await db.astraProof.updateMany({where:{orderId},data:{receiptDetails:demoReceipt.details}});
    await Promise.all([1,2].map(()=>publishReceiptNotice(orderId,channel,conversationId)));
    assert.equal(await db.astraCheckout.count({where:{conversationId,kind:"balance",status:"queued"}}),1);
  };
  await setPartial(order.id,"MESSENGER",messenger);
  await notifySales(io);
  await notifySales(io);
  assert.equal(sent.filter(text=>text.includes("Faltan S/ 10.00")).length,1);
  assert.match(sent.at(-1)!,/otro comprobante/);
  assert.match(await step("Aquí está el saldo",true),/verificar/);
  const rest=(await import("./receipt-fields")).extractReceipt("Yapeaste S/ 10.00 Operación QA000076")!;
  await saveReceiptEvidence(await db.astraProof.findFirstOrThrow({where:{orderId:order.id,messageId:ms.incoming[0].messageId}}),rest);
  await publishReceiptNotice(order.id,"MESSENGER",messenger);
  await notifySales(io);
  assert.match(sent.at(-1)!,/cubren el total de S\/ 120.00/);
  const other = { ...originalPhoto, conversationId: "9911", text: "comprobante " + order.orderNumber };
  await db.$transaction((tx) => collectProof(tx, other));
  assert.equal(await db.astraProof.count({ where: { orderId: null } }), 1);
  await reviewOrder(db, { orderId: order.id, actorId, action: "CANCELED", note: "Prueba" });
  await notifySales(io);
  assert.match(sent.at(-1)!, /cancelado/);
  assert.match(await step("kiero 2 cajones de VM120"), /asesora.*cajón/);
  const chat = { channel: "MESSENGER" as const, conversationId: messenger };
  await assert.rejects(pendingQuote(chat, advisor));
  await db.socialAdvisorQueue.update({where:{channel_conversationId:{channel:"messenger",conversationId:messenger}},data:{advisorId:advisor.userId}});
  const carton = await pendingQuote(chat, advisor);
  assert.equal(carton?.kind, "carton");
  assert.equal((await salesAttention("MESSENGER")).open, 1);
  assert.equal(await step("quiero un VM120"), "");
  assert.match(await completeQuote(chat, advisor, carton!.id), /atendida/);
  ms.enabled = false;
  assert.equal(await step("quiero 1 VM120"), "");

  const calls: { to?: string; text?: { body: string }; image?: { caption: string; id: string } }[] = [];
  const http: typeof fetch = async (url, init) => {
    if (String(url).endsWith("/upload")) {
      assert.ok(init?.body instanceof FormData);
      assert.equal((init.body.get("file") as File).size, 329857);
      return Response.json({ id: "999" });
    }
    assert.ok(String(url).endsWith("/sendDirectly"));
    calls.push(JSON.parse(String(init?.body)));
    return Response.json({ id: "m" + calls.length, wamid: "wamid." + calls.length, status: "sent" });
  };
  const wa: typeof salesIO = {
    ...io,
    read: readSalesThread,
    post: (a, b, c, d, _, owner) => sendSalesAnswer(a, b, c, d, http, owner),
    upload: async () => (process.env.ASTRA_TEST_SHEET_DIR ? uploadSheet("WHATSAPP", http) : { wa: "999" }),
  };
  async function incoming(text: string, pdf = false, customer=sender) {
    const event = decodeYCloudEvent(
      {
        type: "whatsapp.inbound_message.received",
        whatsappInboundMessage: {
          wamid: "wamid.in" + ++mid,
          from: customer,
          to: from,
          type: pdf ? "document" : "text",
          text: { body: text },
          document: {
            link: "https://api.ycloud.com/v2/whatsapp/media/123",
            caption: text,
            filename: "comprobante.pdf",
          },
        },
      },
      from,
    )!;
    await saveYCloudEvent(event);
    await saveYCloudEvent(event);
    const msg = await db.chatMessage.findFirstOrThrow({ where: { externalMessageId: event.wamid } });
    const job = {
      channel: "WHATSAPP",
      conversationId: msg.conversationId,
      messageId: msg.id,
      state: "running",
      receivedAt: msg.createdAt,
    };
    assert.equal(await directSales(job, wa), true);
    await directSales(job, wa);
    return job;
  }
  await incoming("Hola");
  assert.match(calls.at(-1)?.text?.body || "", /^¡Hola! Soy Superbot/);
  await incoming("kiero el presio del vemtilador d techo opalux 30w");
  assert.equal(calls.at(-1)?.image?.id, "catalog");
  const sentPhoto = await db.chatMessage.findFirstOrThrow({
    where: { senderType: "BOT", messageType: "IMAGE", conversation: { channel: "WHATSAPP" } },
  });
  assert.equal((sentPhoto.metadata as { paymentSheet: boolean }).paymentSheet, false);
  assert.match(sentPhoto.mediaUrl ?? "", /super-qa0.jpg$/);
  assert.match(calls.at(-1)?.image?.caption || "", /VM120.*\n.*50\.00.*Desde 3.*40\.00/);
  await incoming("y el presio x mallor");
  assert.match(calls.at(-1)?.text?.body || "", /Desde 3.*40\.00/);
  await incoming("mándame la foto");
  assert.equal(calls.at(-1)?.image?.id, "catalog");
  await incoming("kiero 3");
  assert.equal(calls.filter((x) => x.image?.id === "catalog").length, 2);
  assert.match(calls.at(-1)?.text?.body || "", /120\.00/);
  await incoming("confimo mi pedido");
  assert.equal(calls.filter((x) => x.image?.id === "999").length, 0);
  await incoming("Recojo");
  assert.match(calls.at(-1)?.text?.body || "", /Confirmo mi pedido/);
  await incoming("confirmo");
  assert.equal(calls.at(-1)?.image?.id, "999");
  assert.equal(calls.filter((x) => x.image?.id === "999").length, 1);
  assert.equal(calls.at(-1)?.to, sender);
  const job = await incoming("Ya pagué", true);
  assert.match(calls.at(-1)?.text?.body ?? "", /verificar/);
  const pending = await salesReport(db, "todas", 1, "review", new Date(), "WHATSAPP");
  const row = pending.rows[0];
  assert.equal(row.astraSale?.proofs.length, 1);
  assert.match(proofLink(row.astraSale!.proofs[0]), /\/messages\/.+\/media/);
  assert.equal(salesChat(row.astraSale!).href, "/admin/mensajes/whatsapp?chat=" + job.conversationId);
  assert.equal(row.status, "PENDING");
  await setPartial(row.id,"WHATSAPP",job.conversationId);
  const payment = { method: "YAPE", amountCents: 12000, reference: "TEST0001" };
  const check = { actorId, orderId: row.id, action: "PAYMENT_CONFIRMED" as const, payment };
  await assert.rejects(reviewOrder(db, { ...check, payment: { ...payment, amountCents: 100 } }));
  await reviewOrder(db, check);
  await assert.rejects(reviewOrder(db, check));
  await notifySales(wa);
  await notifySales(wa);
  assert.match(calls.at(-1)?.text?.body ?? "", /Pago confirmado/);
  assert.ok(!calls.some(c=>c.text?.body.includes("Faltan S/")));
  assert.equal(calls.filter((c) => c.text?.body.includes("Pago confirmado")).length, 1);
  const done = await salesReport(db, "todas", 1);
  assert.equal(done.closed, 1);
  assert.equal(done.amount, 120);
  assert.equal(done.reviews, 0);
  assert.equal(done.stats.find((s) => s.key === "ASTRA_REVIEWED")?.count, 1);
  assert.equal((await salesReport(db, "todas", 1, "paid", new Date(), "MESSENGER")).total, 0);
  assert.equal(
    (await planCart(db, "MESSENGER", "quiero dos VM120 con envío", "P-12345678AA"))?.cart.webOrder?.totalCents,
    10000,
  );
  const stats = await salesAttention("WHATSAPP");
  assert.equal(stats.quoted, 1);
  assert.equal(stats.orders, 1);
  assert.equal(stats.paid, 1);
  await incoming("kiero dos VM120 con enbio a Lima");
  assert.match(calls.at(-1)?.image?.caption || "", /Lima/);
  assert.match(calls.at(-1)?.image?.caption || "", /cotiza.*envío/);
  await incoming("Confirmo mi pedido");
  assert.match(calls.at(-1)?.text?.body || "", /asesora.*envío/);
  assert.equal(calls.filter((x) => x.image?.id === "999").length, 1);
  const key = { channel: "WHATSAPP" as const, conversationId: job.conversationId };
  await assert.rejects(pendingQuote(key, advisor));
  await (await import("./messages-service")).claimConversation(key.conversationId,advisor.userId);
  const task = await pendingQuote(key, advisor);
  assert.equal(task?.subtotal, 10000);
  assert.equal(
    (await db.conversation.findUniqueOrThrow({ where: { id: key.conversationId } })).botEnabled,
    false,
  );
  const saved = process.env.SUPER_BOT_LIVE_AI_ENABLED;
  process.env.SUPER_BOT_LIVE_AI_ENABLED = "true";
  try {
    assert.match(
      await completeQuote(key, advisor, task!.id, 875, {
        read: wa.read,
        upload: wa.upload,
        send: (thread, text, id, file, _, owner) => sendSalesAnswer(thread, text, id, file, http, owner),
      }),
      /108.75.*enviada/,
    );
  } finally {
    process.env.SUPER_BOT_LIVE_AI_ENABLED = saved;
  }
  assert.equal(calls.filter((x) => x.image?.id === "999").length, 2);
  assert.match(calls.at(-1)?.image?.caption ?? "", /8.75.*108.75/);
  assert.equal((await salesAttention("WHATSAPP")).open, 0);
  const before = calls.length;
  await incoming("Quiero 2 ventiladores Opalux",false,"+51900000003");
  assert.equal(calls.length,before+2);
  assert.match(calls[before].image?.caption ?? "",/^1\. .*\(VM12[01]\)/);
  assert.match(calls[before+1].image?.caption ?? "",/^2\. .*\(VM12[01]\).*\n¿Cuál prefieres/);
  assert.deepEqual(calls.slice(before).map(c=>c.image?.caption?.match(/VM12[01]/)?.[0]).sort(),["VM120","VM121"]);
  const {webIdentity,syncWebTurn}=await import("./web-inbox");
  const {readWebAgents}=await import("./web-chat");
  await db.astraDeliveryChannel.create({data:{channel:"WEB",enabledFrom:new Date(Date.now()-60000)}});
  const oldLive=process.env.SUPER_BOT_LIVE_AI_ENABLED;
  process.env.SUPER_BOT_LIVE_AI_ENABLED="true";
  t.after(()=>{process.env.SUPER_BOT_LIVE_AI_ENABLED=oldLive;});
  const session=randomUUID();
  const chatId=webIdentity(session,"").conversationId;
  async function webTurn(text:string,sessionId=session,pending:string[]=[]) {
    await registerTestContact(sessionId);
    const conversationId=webIdentity(sessionId,"").conversationId;
    await db.$transaction(async tx=>{
      for(const [i,content] of pending.entries()){
        const row=await tx.shopAssistantLog.create({data:{sessionId,userMessage:content,intent:"web-astra",
          ...(content==="Foto de producto"?{id:"photo-"+randomUUID().replaceAll("-","").repeat(2)}:{}),
          createdAt:new Date(Date.now()-1000*(pending.length-i))}});
        await syncWebTurn(tx,row,{customerText:content});
      }
      const log=await tx.shopAssistantLog.create({data:{sessionId,userMessage:text,intent:"web-astra"}});
      await syncWebTurn(tx,log,{customerText:text});
      await tx.conversation.updateMany({where:{id:conversationId,assignedUserId:null},data:{status:"REQUIERE_ASESOR",botEnabled:true}});
    });
    const msg=await db.chatMessage.findFirstOrThrow({where:{conversationId,senderType:"CUSTOMER"},orderBy:{createdAt:"desc"}});
    const job={channel:"WEB",conversationId,messageId:msg.id,receivedAt:msg.createdAt,state:"running"};
    const handled=await directSales(job,{...salesIO,enabled:async()=>true});
    const messages=await readWebAgents(sessionId);
    const reply=messages.filter(m=>!m.catalogPhoto).at(-1);
    const photos=messages.filter(m=>reply && m.id.startsWith(reply.id+"-photo-")).map(m=>catalogPhotoCode(m.catalogPhoto));
    return {handled,reply,job,photos};
  }
  const webSummary=await webTurn("Quiero 3 VM120");
  assert.ok(webSummary.handled,"web summary");
  const svc=await import("./messages-service");
  const list=()=>svc.getConversations(svc.getConversationsSchema.parse({channel:"WEB"}),{advisorId:advisor.userId});
  assert.ok(await svc.isAdvisorConversationAccessible(chatId,advisor.userId));
  assert.ok((await list()).items.some(c=>c.id===chatId && c.lastMessage));
  assert.match(webSummary.reply?.text??"",/120\.00/);
  assert.equal(await db.astraSale.count({where:{channel:"WEB"}}),0);
  const pickup=await webTurn("recojo en tienda");
  assert.match(pickup.reply?.text??"",/Confirmo mi pedido/);
  assert.equal((await webTurn("Confirmo mi pedido",randomUUID())).handled,false);
  const orderNumber=pickup.reply?.text.match(/^Pedido (P[0-9]{3,10})\n/)?.[1];
  assert.ok(orderNumber);
  const confirm=await webTurn("Confirmo mi pedido "+orderNumber);
  assert.ok(confirm.handled,"web confirmation");
  const registrations = await db.shopAssistantLog.count({ where: { sessionId: session, intent: "web-contact" } });
  assert.equal(registrations, 1);
  const activeChat = (await list()).items.find(c => c.id === chatId);
  assert.ok(activeChat?.webInboxPhone);
  assert.equal(activeChat.contact.phone, activeChat.webInboxPhone);
  assert.ok(await directSales(confirm.job,{...salesIO,enabled:async()=>true}));
  const webSale=await db.astraSale.findFirstOrThrow({where:{conversationId:chatId},include:{order:true}});
  assert.equal(webSale.order.status,"PENDING");
  assert.equal(Number(webSale.order.total),120);
  assert.equal(webSale.webOffer,true);
  const page=await (await svc.getConversationMessages({conversationId:chatId,limit:20},null)).json();
  assert.equal(page.items.find((m:{id:string})=>m.id===confirm.job.messageId)?.orderLabel,"Pendiente de pago");
  assert.equal(page.items.filter((m:{metadata?:{webOrder?:{number:string}}})=>m.metadata?.webOrder?.number===orderNumber).length,1);
  await svc.claimConversation(chatId,advisor.userId);
  assert.deepEqual(await listChatPayments(db,advisor.userId,chatId),[]);
  assert.equal(await svc.isAdvisorConversationAccessible(chatId,randomUUID()),false);
  const {sheetOrder}=await import("./astra-payment-sheet");
  assert.equal((await sheetOrder(db,chatId,orderNumber))?.orderId,webSale.order.id);
  assert.equal(await sheetOrder(db,webIdentity(randomUUID(),"").conversationId,orderNumber),undefined);
  assert.equal(await db.astraSale.count({where:{conversationId:chatId}}),1);
  const {saveWebAttachment}=await import("./web-voice");
  const {inspectReceipt}=await import("./astra-receipt-ocr");
  const {downloadIncoming}=await import("./astra-media-files");
  const {mkdtemp,rm}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const dir=await mkdtemp(join(tmpdir(),"web-proof-"));
  const oldDir=process.env.WEB_VOICE_DIR;
  process.env.WEB_VOICE_DIR=dir;
  t.after(async()=>{if(oldDir)process.env.WEB_VOICE_DIR=oldDir;else delete process.env.WEB_VOICE_DIR;
    await rm(dir,{recursive:true,force:true});});
  const requestId=randomUUID(), sample=Buffer.from("¡Yapeaste! S/ 110.00 Original JJ SAC Nro. de operación QA001122");
  const attachment=await saveWebAttachment(session,requestId,sample,true);
  assert.equal(attachment.message.text,"Imagen");
  await saveWebAttachment(session,requestId,sample,true);
  const proofs=await db.astraProof.findMany({where:{conversationId:chatId}});
  assert.equal(proofs.length,1);
  assert.equal(proofs[0].orderId,webSale.orderId);
  const proofId=proofs[0].messageId;
  await assert.rejects(downloadIncoming({channel:"WEB",conversationId:chatId,source:{id:proofId,media:{id:proofId,kind:"image"}}}));
  assert.deepEqual(await listChatPayments(db,advisor.userId,chatId),[]);
  await inspectReceipt(async bytes=>extractReceipt(bytes.toString()));
  assert.equal((await db.astraProof.findUniqueOrThrow({where:{id:proofs[0].id}})).detectedMethod,"Yape");
  const proofPage=await (await svc.getConversationMessages({conversationId:chatId,limit:20},null)).json();
  assert.match(proofPage.items.find((m:{id:string})=>m.id===proofId).content,/Posible Yape/);
  assert.equal((await db.order.findUniqueOrThrow({where:{id:webSale.orderId}})).status,"PENDING");
  const manual={...check,orderId:webSale.orderId,payment:{...payment,reference:"WEBTEST123"}};
  await assert.rejects(reviewOrder(db,{...manual,payment:{...manual.payment,amountCents:500}}));
  await assert.rejects(reviewOrder(db,{...manual,payment}));
  const payload={conversationId:chatId,orderId:webSale.orderId,proofId:proofs[0].id,verifiedInBank:true,payment:manual.payment};
  const [{evidence:proofEvidence,details:readDetails,...webPaymentRow}]=await listChatPayments(db,advisor.userId,chatId);
  assert.equal(proofEvidence.key,"yape");
  assert.equal(readDetails?.operation,"QA001122");
  assert.deepEqual([webPaymentRow],[
    {orderId:webSale.orderId,proofId:payload.proofId,number:orderNumber,total:"120.00",pickup:true,localDelivery:undefined,method:"Yape",balance:{review:false,detectedCents:11000,differenceCents:1000,repeated:false}}]);
  assert.equal((await db.order.findUniqueOrThrow({where:{id:webSale.orderId}})).status,"PENDING");
  const settle=(extra:object={})=>reviewChatPayment(db,advisor.userId,{...payload,...extra});
  await assert.rejects(settle({verifiedInBank:false}),/Verifica/);
  await assert.rejects(settle({conversationId:randomUUID()}),/este chat/);
  await assert.rejects(settle({proofId:randomUUID()}),/Falta la foto/);
  await assert.rejects(settle({payment}),/ya se registró/);
  await assert.rejects(settle({payment:{...manual.payment,amountCents:500}}),/no coincide/);
  const secondAdvisor=await db.user.create({data:{role:"ASESOR",name:"Otra",email:"other@example.invalid",passwordHash:"disabled"}});
  await assert.rejects(reviewChatPayment(db,secondAdvisor.id,payload),/atiende este chat/);
  assert.deepEqual(await listChatPayments(db,secondAdvisor.id,chatId),[]);
  await db.conversation.update({where:{id:chatId},data:{assignedUserId:secondAdvisor.id}});
  await assert.rejects(settle(),/atiende este chat/);
  await db.conversation.update({where:{id:chatId},data:{assignedUserId:advisor.userId}});
  const attempts=await Promise.allSettled([settle(),settle()]);
  assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1);
  assert.deepEqual(await listChatPayments(db,advisor.userId,chatId),[]);
  assert.equal((await db.order.findUniqueOrThrow({where:{id:webSale.orderId}})).paymentMethod,"YAPE");
  const closedPage=await (await svc.getConversationMessages({conversationId:chatId,limit:20},null)).json();
  assert.equal(closedPage.items.find((m:{id:string})=>m.id===confirm.job.messageId)?.orderLabel,"Pagado");
  assert.equal(await db.orderReview.count({where:{orderId:webSale.orderId,actorId:advisor.userId,action:"PAYMENT_CONFIRMED"}}),1);
  await assert.rejects(reviewOrder(db,manual));
  assert.equal((await db.order.findUniqueOrThrow({where:{id:webSale.orderId}})).status,"PAID");
  assert.equal((await readWebAgents(session)).filter(m=>m.text.includes("Pago confirmado")).length,1);
  const shippingSession=randomUUID();
  assert.ok((await webTurn("precio de VM120",shippingSession)).handled);
  const summary=await webTurn("2 unidades",shippingSession);
  assert.match(summary.reply?.text??"",/¿Recojo en tienda o envío/);
  const shipment=await webTurn("Quiero envío",shippingSession);
  assert.match(shipment.reply?.text??"",/cotiza/);
  assert.ok((await webTurn("Confirmo mi pedido",shippingSession)).handled,"shipping confirmation");
  const shippingChat=webIdentity(shippingSession,"").conversationId;
  assert.equal(await db.astraHandoff.count({where:{conversationId:shippingChat,kind:"shipping"}}),1);
  assert.equal((await readWebAgents(shippingSession)).some(m=>m.paymentSheet),false);
  assert.equal((await webTurn("quiero 2 VM121",shippingSession)).handled,false);
  const province=randomUUID();
  await webTurn("precio de VM120",province);
  const toProvince=await webTurn("Quiero 3 unidades con envío a Huánuco",province);
  assert.match(toProvince.reply?.text??"",/Huánuco/i);
  const provinceChat={channel:"WEB" as const,conversationId:toProvince.job.conversationId};
  const placed=await webTurn("Confirmo mi pedido",province);
  assert.ok(placed.handled);
  assert.doesNotMatch(placed.reply?.text??"",/distrito y ciudad/);
  assert.equal((await readWebAgents(province)).some(m=>m.paymentSheet),false);
  await svc.claimConversation(provinceChat.conversationId,advisor.userId);
  const freight=await pendingQuote(provinceChat,advisor);
  assert.equal(freight?.destination,"Huánuco");
  assert.equal(freight?.subtotal,12000);
  await assert.rejects(completeQuote(provinceChat,{...advisor,userId:randomUUID()},freight!.id,1500));
  const freightReply=await completeQuote(provinceChat,advisor,freight!.id,1500);
  assert.match(freightReply,/135\.00/);
  await assert.rejects(completeQuote(provinceChat,advisor,freight!.id,1500));
  assert.equal((await sheetOrder(db,provinceChat.conversationId,freight!.number!))?.original.totalCents,13500);
  const thread=await (await svc.getConversationMessages({conversationId:provinceChat.conversationId,limit:20},null)).json();
  const updated=thread.items.find((m:{id:string})=>m.id===placed.job.messageId).metadata.webOrder;
  assert.equal(updated.shippingPending,false);
  assert.equal(updated.shippingCents,1500);
  assert.equal(updated.totalCents,13500);
  const depositPhoto=await saveWebAttachment(province,randomUUID(),Buffer.from("SIMULACIÓN"),true,
    {number:freight!.number!,method:"Deposito"});
  assert.match(depositPhoto.message.text,/verificar el pago/);
  const depositSale=await db.astraSale.findFirstOrThrow({where:{...provinceChat,order:{orderNumber:freight!.number!}},
    include:{order:true,proofs:true}});
  assert.equal(depositSale.reportedMethod,"Depósito");
  assert.equal(depositSale.order.status,"PENDING");
  assert.equal(depositSale.proofs.length,1);
  const {findUnassignedWebReceipts}=await import("./web-unassigned-receipts");
  const unassignedSession=randomUUID();
  const unassignedId=webIdentity(unassignedSession,"").conversationId;
  await registerTestContact(unassignedSession);
  await saveWebAttachment(unassignedSession,randomUUID(),sample,true);
  await db.chatMessage.create({data:{conversationId:unassignedId,direction:"INBOUND",senderType:"CUSTOMER",
    messageType:"TEXT",content:"Te envié el comprobante"}});
  const scan=async(bytes:Buffer)=>extractReceipt(bytes.toString());
  const checkFrom=new Date(Date.now()-86400000);
  assert.equal((await findUnassignedWebReceipts(checkFrom,new Date(),scan)).added,0);
  const later=new Date(Date.now()+15*60000);
  assert.equal((await findUnassignedWebReceipts(checkFrom,later,scan)).added,1);
  assert.equal((await findUnassignedWebReceipts(checkFrom,later,scan)).added,0);
  const loose=await db.astraProof.findFirstOrThrow({where:{conversationId:unassignedId}});
  assert.equal(loose.orderId,null);
  assert.equal(loose.detectedMethod,null);
  assert.equal((loose.receiptDetails as {warning:string}).warning,"reused");
  assert.equal(await db.astraSale.count({where:{conversationId:unassignedId}}),0);
  const expired=randomUUID();
  await webTurn("Quiero 2 VM120 con recojo en tienda",expired);
  await db.product.update({where:{code:"VM120"},data:{stockUnits:0}});
  const rejected=await webTurn("Confirmo mi pedido",expired);
  assert.match(rejected.reply?.text??"",/No pagues/);
  await db.product.update({where:{code:"VM120"},data:{stockUnits:100}});
  const follow=randomUUID();
  const inquiry=await webTurn("precio de VM120",follow);
  const conversationId=inquiry.job.conversationId;
  const {resumeWebQuote}=await import("./astra-resume-quote");
  const when=new Date();
  when.setUTCDate(when.getUTCDate()-1);
  when.setUTCHours(15,0,0,0);
  await db.astraDeliveryChannel.update({where:{channel:"WEB"},data:{enabledFrom:new Date(+when-1000)}});
  await db.astraCheckout.updateMany({where:{conversationId},data:{kind:"reminder",createdAt:when}});
  await db.chatMessage.updateMany({where:{conversationId},data:{createdAt:new Date(+when-500)}});
  await db.chatMessage.update({where:{id:inquiry.reply!.id},data:{createdAt:when}});
  const due=new Date(+when+3660000);
  assert.equal(await resumeWebQuote(conversationId,due),true);
  assert.equal(await resumeWebQuote(conversationId,due),false);
  assert.equal(calls.length,before+2);

  async function closeAssigned(channel:"WHATSAPP"|"MESSENGER", conversationId:string, amountCents:number, reference:string) {
    const {deskSignals}=await import("./desk-priority");
    assert.equal((await deskSignals(channel)).get(conversationId)?.rank,1);
    if(channel==="MESSENGER"){
      const {listAdvisorQueue}=await import("./social-advisor-queue");
      const inbox=await listAdvisorQueue(advisor.userId,"inbox","",null);
      assert.equal(inbox.data.find(row=>row.id===conversationId)?.brief?.rank,1);
    }else{
      const inbox=await svc.getConversations(svc.getConversationsSchema.parse({channel}),{advisorId:advisor.userId});
      assert.equal(inbox.items.find(row=>row.id===conversationId)?.brief?.rank,1);
    }
    const rows=await listChatPayments(db,advisor.userId,conversationId,channel);
    assert.equal(rows.length,1,channel+" debe mostrar un pago");
    const [{orderId,proofId,total}]=rows;
    const {extractReceipt}=await import("./receipt-fields");
    const evidence=extractReceipt("Constancia de depósito en cuenta BCP S/ 10.00 Operación TEST0001")!;
    await db.astraProof.update({where:{id:proofId},data:{detectedMethod:evidence.method,receiptDetails:evidence.details}});
    const [flagged]=await listChatPayments(db,advisor.userId,conversationId,channel);
    assert.equal(flagged.details?.duplicate,true);
    assert.equal(flagged.details?.amountCents,1000);
    assert.ok(["deposit","conflict"].includes(flagged.evidence.key));
    assert.equal(flagged.method,null);
    assert.equal(total,(amountCents/100).toFixed(2));
    const data={channel,conversationId,orderId,proofId,verifiedInBank:true,payment:{method:"YAPE",amountCents,reference}};
    const pay=(extra:object={})=>reviewChatPayment(db,advisor.userId,{...data,...extra});
    assert.deepEqual(await listChatPayments(db,secondAdvisor.id,conversationId,channel),[]);
    await assert.rejects(reviewChatPayment(db,secondAdvisor.id,data),/atiende este chat/);
    await assert.rejects(pay({channel:"WEB"}),/este chat/);
    await assert.rejects(pay({proofId:payload.proofId}),/Falta la foto/);
    await assert.rejects(pay({verifiedInBank:false}),/Verifica/);
    await assert.rejects(pay({payment:{...data.payment,amountCents:100}}),/no coincide/);
    await assert.rejects(pay({payment:{...data.payment,reference:"TEST0001"}}),/ya se registró/);
    const results=await Promise.allSettled([pay(),pay()]);
    assert.equal(results.filter(r=>r.status==="fulfilled").length,1,JSON.stringify(results));
    assert.deepEqual(await listChatPayments(db,advisor.userId,conversationId,channel),[]);
    const paid=await db.order.findUniqueOrThrow({where:{id:orderId},include:{astraSale:true}});
    assert.equal(paid.status,"PAID");
    assert.equal(paid.paymentMethod,"YAPE");
    assert.equal(paid.astraSale?.attribution,"ASSISTED");
    assert.equal(await db.orderReview.count({where:{orderId,actorId:advisor.userId,action:"PAYMENT_CONFIRMED"}}),1);
    assert.ok(paid.orderNumber);
    return paid.orderNumber;
  }
  await incoming("Ya pagué por Yape "+task!.number,true);
  const waNumber=await closeAssigned("WHATSAPP",key.conversationId,10875,"WAQA00001");
  await notifySales(wa);
  await notifySales(wa);
  assert.equal(calls.filter(c=>c.text?.body.includes("Pago confirmado") && c.text.body.includes(waNumber)).length,1);
  assert.equal(calls.at(-1)?.to,sender);
  assert.equal((await db.conversation.findUniqueOrThrow({where:{id:key.conversationId}})).botEnabled,false);

  messenger="7654321";
  ms={...ms,conversationId:messenger,enabled:true,canNotify:true,previousBot:false,previousText:"",previousId:"",lastId:"",incoming:[]};
  assert.match(await step("Quiero 3 ventiladores de techo Opalux 30w para recojo"),/120\.00/);
  assert.match(await step("Confirmo mi pedido"),/Yape/);
  await db.socialAdvisorQueue.create({data:{channel:"messenger",conversationId:messenger,advisorId:advisor.userId,
    name:"Demo",botEnabled:false,lastActivityAt:new Date(),createdAt:new Date()}});
  ms.enabled=false;
  ms.canNotify=false;
  await step("Ya pagué por Yape",true);
  const msNumber=await closeAssigned("MESSENGER",messenger,12000,"MSQA00001");
  await notifySales(io);
  await notifySales(io);
  assert.equal(sent.filter(text=>text.includes("Pago confirmado")&&text.includes(msNumber)).length,1);
  assert.equal((await salesReport(db,"todas",1,"paid",new Date(),"MESSENGER")).total,1);
  const {readCrm,writeCrm,readNote}=await import("./chat-crm");
  const {openAfterSales}=await import("./astra-after-sales");
  const webKey={channel:"WEB" as const,conversationId:chatId};
  const stranger={role:"ASESOR",userId:secondAdvisor.id};
  const qaCase=await openAfterSales({sessionId:session,requestId:randomUUID(),receipt:orderNumber!,
    product:"VM120",action:"Revisión",fault:"Se recalienta el motor"});
  assert.ok(qaCase);
  const mine=await readCrm(db,advisor);
  assert.ok(mine.orders.some(o=>o.number===msNumber&&o.stage==="prepare"));
  assert.ok(mine.orders.some(o=>o.number===waNumber&&o.stage==="prepare"));
  const webRow=mine.orders.find(o=>o.id===webSale.orderId)!;
  const ticket=mine.tickets.find(t=>t.number===qaCase.number)!;
  assert.equal(ticket.stage,"service");
  assert.equal((await readCrm(db,stranger)).orders.some(o=>o.id===webRow.id||o.number===msNumber||o.number===waNumber),false);
  await assert.rejects(readCrm(db,stranger,webKey));
  const buyer={...webKey,kind:"buyer",id:webRow.id,version:webRow.version,name:"Demo tienda",phone:"900 000 000",address:"Agencia de prueba"};
  assert.ok(await writeCrm(db,stranger,buyer));
  assert.ok(await writeCrm(db,advisor,{...buyer,phone:"33"}));
  assert.equal(await writeCrm(db,advisor,buyer),null);
  assert.ok(await writeCrm(db,advisor,buyer));
  const buyerResult=(await readCrm(db,advisor,webKey)).orders.find(o=>o.id===webRow.id)!;
  assert.equal(buyerResult.phone,"900000000");
  assert.equal(buyerResult.total,webRow.total);
  assert.equal(buyerResult.paid,true);
  const updateCase={...webKey,id:ticket.id,kind:"case",stage:"En revisión",body:"Verificar la compra",previous:ticket.action,previousNote:""};
  assert.ok(await writeCrm(db,stranger,updateCase));
  assert.equal(await writeCrm(db,advisor,updateCase),null);
  assert.ok(await writeCrm(db,advisor,updateCase));
  assert.equal((await readCrm(db,advisor,webKey)).tickets[0].action,"En revisión");
  const note={...webKey,kind:"note",body:"Nota de prueba",previous:""};
  assert.equal(await writeCrm(db,advisor,note),null);
  assert.equal(await readNote(db,advisor,webKey),note.body);
  assert.equal(await readNote(db,{role:"ADMIN",userId:actorId},webKey),"");
  await db.advisorTool.deleteMany({where:{conversationId:chatId,kind:{in:["note","crm-case"]}}});
  await db.product.createMany({data:["EMO1","Looi"].map((model,index)=>({
    code:"QAEM"+index,name:"MINI ROBOT INTELIGENTE "+model,slug:"qa-robot-"+index,category:"Robots de compañía",
    stockUnits:4,isVisible:true,unitPrice:290+index,wholesaleMinQty:3,wholesalePrice:280,
    localImageUrl:"/uploads/products/robot"+index+".webp",imageUrl:"/uploads/products/robot"+index+".webp",
  }))});
  const robotSession=randomUUID();
  const requested=await webTurn("El emo go home",robotSession);
  assert.match(requested.reply?.text??"",/No tengo stock confirmado de EMO Go Home/);
  const prices=await webTurn("Me indica el precio",robotSession);
  assert.match(prices.reply?.text??"",/EMO1.*290\.00/);
  assert.doesNotMatch(prices.reply?.text??"",/proyector/i);
  const changed=await webTurn("Me indica el precio del VM120",robotSession);
  assert.match(changed.reply?.text??"",/VM120/);
  const colors=randomUUID();
  const unavailable=await webTurn("Eilik",colors);
  assert.match(unavailable.reply?.text??"",/stock confirmado de Eilik/);
  for(const [request, expected] of [["Es uno rosa","rosa"],["O.asul","azul"],["Tienes??","alternativas"]]){
    const reply=await webTurn(request,colors);
    assert.ok(reply.handled);
    assert.match(reply.reply?.text??"",new RegExp("Eilik.*"+expected,"s"));
    assert.doesNotMatch(reply.reply?.text??"",/teclado|audifono|vibrador/i);
  }
  const shippingQuery=await webTurn("Y hacen envios para arequip",randomUUID());
  assert.match(shippingQuery.reply?.text??"",/Arequipa/);
  const unknown=await webTurn("Busco una máquina de tatuajes",randomUUID());
  assert.match(unknown.reply?.text??"",/máquina de tatuajes.*foto/);
  assert.equal(unknown.reply?.proposal,undefined);
  const ice=await webTurn("Precio",randomUUID(),["Maquina para hielo en cubitos"]);
  assert.match(ice.reply?.text??"",/N1434[\s\S]*128\.00/);
  assert.doesNotMatch(ice.reply!.text,/QAICE/);
  assert.equal(ice.reply?.proposal,undefined);
  const fanProvince=await webTurn("Deseo saber precio",randomUUID(),["Foco ventilador para Moquegua"]);
  assert.match(fanProvince.reply?.text??"",/Moquegua/);
  assert.match(fanProvince.reply?.text??"",/QAFAN/);
  const change=randomUUID();
  assert.match((await webTurn("Buen día el precio del robot mascota con inteligencia artificial",change)).reply?.text??"",/QAEM/);
  const alexa = await webTurn("Y Alexa kid", change);
  assert.equal(alexa.reply?.photoOnly, true);
  assert.equal(alexa.reply.text, "");
  assert.deepEqual(alexa.photos, ["QAKID"]);
  assert.equal(alexa.reply?.proposal, undefined);
  for (const question of ["Alexa Kids", "Alexa Echo Pop Kids", "¿Tienen stock del Echo Pop Kids?"]) {
    const response = await webTurn(question, randomUUID());
    assert.deepEqual(response.photos, ["QAKID"]);
    if (question.includes("stock")) {
      assert.match(response.reply?.text ?? "", /Alexa Echo Pop Kids \(QAKID\)[\s\S]*S\/ 128\.00/i);
      assert.equal(response.reply?.photoOnly, false);
    } else {
      assert.equal(response.reply?.photoOnly, true);
      assert.equal(response.reply.text, "");
    }
    assert.equal(response.reply?.proposal, undefined);
  }
  const unavailableAlexa = await webTurn("Precio del Echo Dot Kids", randomUUID());
  assert.match(unavailableAlexa.reply?.text ?? "", /No tengo stock confirmado de Echo Dot Kids\./);
  assert.doesNotMatch(unavailableAlexa.reply?.text ?? "", /QAKID|S\//);
  const repeatPrice=await webTurn("Precio",change,["Quiero comprar"]);
  assert.equal(repeatPrice.handled,true);
  assert.match(repeatPrice.reply?.text??"",/QAKID[\s\S]*128\.00/);
  assert.equal(repeatPrice.reply?.proposal,undefined);
  assert.match((await webTurn("Y hacen envios para arequip",change,["Quiero comprar","Precio"])).reply?.text??"",/Arequipa/);
  const large=await webTurn("Una unidad ventiladores grandes",randomUUID());
  assert.match(large.reply?.text??"",/pedestal/i);
  assert.equal(large.reply?.proposal,undefined);
  const fanDetails=await webTurn("Precio del ventilador de 180w",randomUUID(),["Foto de producto","Foto de producto","Cotizar","Precio?"]);
  assert.match(fanDetails.reply?.text??"",/180 W.*etiqueta/);
  assert.doesNotMatch(fanDetails.reply!.text,/S\/|QAFAN|VM120/);
  assert.equal(fanDetails.reply?.proposal,undefined);
  const noisy=await webTurn("Precio del ventilador de 180w",randomUUID(),["Ya pagué","Foto de producto"]);
  assert.equal(noisy.handled,false);
  for(const pending of [["Ya pagué"],["Quiero una asesora"],["Confirmo mi pedido"],["Y Alexa kid","Foco ventilador"],["precio","no quiero"]]){
    assert.equal((await webTurn("Precio",randomUUID(),pending)).handled,false);
  }
  await db.astraDeliveryChannel.update({where:{channel:"WEB"},data:{enabledFrom:new Date(Date.now()-3600000)}});
  for(const minutes of [3,20]){
    const sessionId=randomUUID();
    await registerTestContact(sessionId);
    await db.$transaction(async tx=>{
      const row=await tx.shopAssistantLog.create({data:{sessionId,userMessage:"Máquina de hielo",intent:"web-astra",
        createdAt:new Date(Date.now()-minutes*60000)}});
      await syncWebTurn(tx,row,{customerText:row.userMessage});
    });
    const response=await webTurn("Precio?",sessionId);
    assert.equal(response.handled,minutes===3);
    if(minutes===3)assert.match(response.reply?.text??"",/N1434/);
  }
});
