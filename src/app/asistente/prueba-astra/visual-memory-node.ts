// Shared Node implementation. Both the Next server and the standalone chat worker run this code.
import sharp from "sharp";
import { companionShopping, companionModel } from "@/lib/astra-catalog-context";
import { z } from "zod";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile, rename, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { prisma } from "@/lib/prisma";
import { currentOptions, identities, stillUnavailable } from "@/lib/astra-catalog-retrieval";
import { isAdultAssistantProduct } from "@/lib/shop-assistant";
import { isBlockedPublicProductCode } from "@/lib/public-product-blocklist";
import { inactiveCodes } from "@/lib/astra-eligibility";
import { unavailableByName, stockAlternatives } from "@/lib/astra-stock-alternative";
import { variantGroupKey, variantColor } from "@/lib/storefront-taxonomy";
import { listVisualReferences, visualOrigin } from "@/lib/product-ad-references";
import { findPublicationScene, publicationStatus } from "@/lib/astra-posts";
import { screenshotHashes } from "@/lib/super-bot-simulator-image-match";
import { createVisualImageHash, visualImageHashDistance } from "@/lib/product-visual-image-index";
import { matchesProductQuery } from "@/lib/catalog-query";
import { orderUnitPrice, webMoney } from "@/lib/web-order";
import { shippingTerms } from "@/lib/astra-commerce";


type Row=Awaited<ReturnType<typeof identities>>[number];
type Card=Awaited<ReturnType<typeof currentOptions>>[number];
const sku=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{1,35}$/);
const list=z.array(sku).max(5);
const item=z.object({code:sku,qty:z.number().int().min(1).max(99)});
const memory=z.object({last:list.default([]), options:list.default([]), before:list.default([]), visual:list.default([]),
  bag:z.array(item).max(5).default([]),budget:z.number().positive().max(100000).optional(),color:z.string().regex(/^[a-z]{3,16}$/).optional()});
type Memo=z.infer<typeof memory>;
const fold=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[¿?¡!,]/g," ").replace(/\s+/g," ").trim();
const unique=<T,>(v:T[])=>[...new Set(v)];
const allowed=(p:Row)=>sku.safeParse(p.code).success && !inactiveCodes.includes(p.code.toUpperCase()) && !isBlockedPublicProductCode(p.code) && !isAdultAssistantProduct(p) && !/https?:|[<>@\r\n]/i.test(p.name);
const active=(p:Row)=>p.isVisible && p.stockUnits>0 && Number(p.unitPrice)>1;
const cardItem=(p:Card)=>({code:p.code,title:p.name,price:p.unitPrice,src:p.catalogPhotos?.[0]||""});
async function fresh(rows:Row[]){
  const distinct=Array.from(new Map(rows.filter(active).map(p=>[p.id,p])).values()).slice(0,16);
  if(!distinct.length)return [];
  return (await currentOptions(distinct)).filter(c=>!c.artwork?.conflict && !isAdultAssistantProduct(c) && c.stockUnits>0 && c.unitPriceValue>1 && /^(?:S\/\.?|PEN)\s/.test(c.unitPrice));
}
type Reply={text:string; codes:string[]; ai:boolean;photo?:{src:string;title:string;code:string};
  catalog?:{query:string;items:ReturnType<typeof cardItem>[];next:number|null};quote?:{code:string;qty:number;cents:number};payment?:boolean;
  trace?:{tools:string[];requests:number;inputTokens:number;outputTokens:number}};
const say=(text:string,codes:string[]=[]):Reply=>({text,codes,ai:false});
function display(cards:Card[],text:string,title="Opciones disponibles"):Reply{
  if(!cards.length)return say(text);
  const page=cards.slice(0,5).map(cardItem);
  const first=page[0];
  const base=say(text,page.map(i=>i.code));
  if(page.length===1)return first.src?{...base,photo:first}:{...base,text:first.title+" · "+first.price+"\n"+text};
  return {...base,catalog:{query:title,items:page,next:null}};
}
const colorPattern=/\b(amarill[oa]|azul|verdes?|roja?|rojo|negro|negra|blanco|blanca|rosa|rosado|gris|naranja|morado|dorado|plateado|celeste)\b/;
const terms=(name:string)=>unique(fold(name.replace(/^\([^)]+\)/," ")).match(/[a-z]{4,}/g)??[]).filter(x=>!['para','tipo','modelo','super','color','diseno','marca','nuevo'].includes(x));
function similar(source:Row,rows:Row[],max=Infinity,cheap=false,color?:string){
  const key=variantGroupKey(source),base=terms(source.name);
  const verified=new Set(source.stockUnits<=0?stockAlternatives(source,rows).map(r=>r.id):[]);
  return rows.flatMap(row=>{
    const price=Number(row.unitPrice);
    if(row.id===source.id||!active(row)||price>max||cheap&&price>=Number(source.unitPrice))return [];
    const words=terms(row.name),same=key===variantGroupKey(row);
    const common=base.filter(k=>words.includes(k));
    if(!same&&!verified.has(row.id)&&(!source.category||row.category!==source.category||!base.length||!words.includes(base[0])||!common.length))return [];
    if(!same&&!verified.has(row.id)&&/\b(repuesto|funda|estuche|soporte|cable|adaptador)\b/.test(fold(row.name))&&!/\b(repuesto|funda|estuche|soporte|cable|adaptador)\b/.test(fold(source.name)))return [];
    const affinity=(same?60:0)+(verified.has(row.id)?30:0)+common.length*4+(row.brand && row.brand===source.brand?2:0)+(color&&words.includes(color)?6:0);
    return [{row,affinity,price}];
  }).sort((a,b)=>b.affinity-a.affinity||a.price-b.price).slice(0,15).map(s=>s.row);
}
async function alternatives(source:Row,rows:Row[],m:Memo,cheap:boolean,sold=false){
  if(sold&&!await stillUnavailable([{...source,soldOut:true}]))return say("La disponibilidad cambió. Vuelve a consultar el código.");
  const options=(await fresh(similar(source,rows,m.budget,cheap,m.color))).filter(c=>c.catalogPhotos?.[0]&&(!m.budget||c.unitPriceValue<=m.budget)&&(!cheap||c.unitPriceValue<Number(source.unitPrice)));
  const name=source.name.replace(/^\([^)]+\)\s*/,"").trim();
  const intro=sold?"Se nos acabó el stock de "+(/\bemo\b/i.test(name)?"EMO":name.length<=48?name:source.code)+" 😔":"";
  if(!options.length)return say(intro||"No encontré opciones similares con ese presupuesto.",sold?[]:[source.code]);
  return display(options,intro,"Alternativas");
}

// Pixels, OCR text and frame data are transient. A similarity score alone never confirms a SKU.
async function printed(bytes:Buffer){
  const image=await sharp(bytes,{limitInputPixels:24000000}).rotate().resize({width:1550,height:1900,fit:"inside"}).greyscale().normalize().png().toBuffer();
  return new Promise<string>(resolve=>{
    const child=execFile("nice",["-n","14","tesseract","stdin","stdout","-l","spa","--psm","11","tsv"],{timeout:8500,maxBuffer:480000,encoding:"utf8",env:{NODE_ENV:process.env.NODE_ENV,PATH:process.env.PATH,LANG:"C.UTF-8",OMP_THREAD_LIMIT:"1"}},(err,out)=>{
      if(err)return resolve("");
      resolve(out.split("\n").flatMap(line=>{const f=line.split("\t");return f[0]==="5"&&Number(f[10])>=(/\d/.test(f[11]||"")?77:55)?[f[11]]:[];}).join(" ").slice(0,2400));
    });child.stdin?.on("error",()=>resolve(""));child.stdin?.end(image);
  });
}
const visualRows=()=>prisma.product.findMany({where:{imageVisualHash:{not:null}},select:{id:true,imageVisualHash:true}});
async function libraryInfo(rows:Row[]){
  const [refs,status,index]=await Promise.all([listVisualReferences(),publicationStatus(),visualRows()]);
  const by=new Map(rows.map(p=>[p.code,p]));
  const valid=refs.filter(r=>by.has(r.code)&&(!r.productId||r.productId===by.get(r.code)?.id));
  const sources=Object.entries(status?.sources??{}).map(([origin,data])=>origin+" · "+data.ready+" publicaciones · "+data.frames+" fotogramas");
  return say(["Biblioteca privada · "+index.length+" huellas de producto",unique(valid.map(r=>r.code+"/"+r.hash)).length+" referencias revisadas sin duplicados",...sources, status?.running?"Actualizando…":status?.at?"Última actualización · "+status.at:"Sin parte de sincronización"].join("\n"));
}
async function recognize(frames:Buffer[],rows:Row[],m:Memo):Promise<Reply>{
  const [index,refs]=await Promise.all([visualRows(),listVisualReferences().catch(()=>[])]);
  const hashes=new Set<string>(),seen=new Set<string>(),hints:string[]=[],origins=new Set<string>();
  const text:string[]=[];
  for(const frame of frames.slice(0,3)){
    const meta=await sharp(frame,{limitInputPixels:24000000}).metadata();
    if(!["jpeg","png","webp"].includes(meta.format||"")||(meta.pages??1)>1||Math.min(meta.width||0,meta.height||0)<100)continue;
    const bytes=await sharp(frame,{limitInputPixels:24000000}).rotate().resize({width:1600,height:1900,fit:"inside",withoutEnlargement:true}).jpeg({quality:91}).toBuffer();
    const hash=await createVisualImageHash(bytes);
    if(seen.has(hash))continue;
    seen.add(hash);hashes.add(hash);
    for(const h of await screenshotHashes(bytes))hashes.add(h);
    const scene=await findPublicationScene(bytes);
    if(scene){
      origins.add(scene.origin);hints.push(scene.title);
      for(const img of [scene.image,...(scene.details??[])].slice(0,3))hashes.add(await createVisualImageHash(Buffer.from(img.split(",")[1],"base64")));
    }
    if(text.length<2)text.push(await printed(bytes));
  }
  if(!seen.size)return say("Necesito una foto más nítida, de al menos 100 píxeles por lado.");
  const ocr=fold(text.join(" "));
  if(/\b(comprobante|yape|plin|dni|tarjeta|transferencia|deposito|banco|pasaporte)\b/.test(ocr))return say("Solo reviso fotos de productos. No compartas comprobantes ni documentos personales aquí.");
  const exactTokens=new Set(ocr.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g)??[]);
  const evidence=fold(ocr+" "+hints.join(" "));
  const observed=new Set(evidence.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g)??[]);
  const validHashes=[...hashes].filter(h=>!/^([a-f0-9])\1{15}$/.test(h));
  const distance=(h:string)=>validHashes.reduce((n,v)=>Math.min(n,visualImageHashDistance(v,h)),65);
  const images=new Map(index.map(i=>[i.id,i.imageVisualHash?distance(i.imageVisualHash):65]));
  const ad=new Map<string,{distance:number;origin:string}>();
  const lookup=new Map(rows.map(p=>[p.code,p.id]));
  for(const ref of refs){
    if(!lookup.has(ref.code)||ref.productId&&lookup.get(ref.code)!==ref.productId)continue;
    const d=distance(ref.hash);
    if(d<=10&&d<(ad.get(ref.code)?.distance??65))ad.set(ref.code,{distance:d,origin:visualOrigin(ref)});
  }
  const candidates=rows.flatMap(row=>{
    const code=fold(row.code),title=fold(row.name).replace(/^\([^)]+\)/,"");
    const skuRead=/^[a-z]{1,6}\d{3,6}(?:-[a-z0-9]+)?$/.test(code)&&exactTokens.has(code);
    const model=(title.match(/\b[a-z]{1,8}-?\d{2,}[a-z0-9-]*\b/g)??[]).some(w=>w.length>=5&&w!==code&&observed.has(w));
    const brand=!!row.brand&&row.brand.length>=3&&observed.has(fold(row.brand));
    const shared=terms(title).filter(t=>observed.has(t));
    const ref=ad.get(row.code),d=Math.min(ref?.distance??65,images.get(row.id)??65);
    const anchored=skuRead||model||d<=5||!!ref&&d<=7;
    if(!anchored&&!(shared.length>=2&&terms(title).some((w,i)=>i<2&&shared.includes(w)))&&!(d<=10&&shared.length))return [];
    const score=(skuRead?100:0)+(model?52:0)+(brand?7:0)+Math.min(4,shared.length)*5+Math.max(0,13-d)*3+(ref?12:0);
    return [{row,score,skuRead,model,d,ref,anchored}];
  }).sort((a,b)=>b.score-a.score);
  const top=candidates[0];
  if(!top)return say("No pude identificarlo con seguridad. ¿Puedes mostrar el código o decirme para qué sirve? 📷");
  const clear=top.score-(candidates[1]?.score??-50)>=10;
  const loneCode=top.skuRead&&candidates.filter(c=>c.skuRead).length===1;
  const confirmed=loneCode&&(top.model||top.d<=7||new RegExp("\\bcodigo\\s*[:#-]?\\s*"+fold(top.row.code)+"\\b").test(ocr));
  const single=clear&&(confirmed||top.model||top.d<=4||!!top.ref&&top.d<=6);
  const source=top.ref?.origin||[...origins][0];
  const label=source?"Referencia de "+source+". ":"";
  if(single&&top.row.stockUnits<=0 && (confirmed||top.model)){
    m.visual=[top.row.code];
    return alternatives(top.row,rows,m,false,true);
  }
  const options=await fresh((single?[top]:candidates.filter(c=>c.score>=top.score-14)).map(c=>c.row));
  if(!options.length)return say("No pude validar esa referencia en el catálogo disponible. ¿Tienes otra imagen del modelo?");
  m.visual=options.slice(0,5).map(c=>c.code);
  const hint=confirmed&&single?"El código de la foto coincide con "+options[0].code+". ¿Cuántas unidades buscas?":options.length===1?"¿Es este el modelo que buscas? Confírmame la ficha antes de elegirlo.":"Encontré posibles coincidencias. Toca la que buscas para confirmarla.";
  return display(options,label+hint,"Posibles coincidencias");
}

const savedSchema=z.object({at:z.number(),memo:memory});
const directory=join(/* turbopackIgnore: true */ homedir(),".local","state","importadora-astra","memory-v1");
const ownerFile=(id:string)=>join(directory,createHash("sha256").update(id).digest("hex")+".json");
async function save(owner:string,m:Memo){
  await mkdir(directory,{mode:0o700,recursive:true});
  const tmp=join(directory,randomUUID()+".tmp");
  try{await writeFile(tmp,JSON.stringify({at:Date.now(),memo:memory.parse(m)}),{flag:"wx",mode:0o600});await rename(tmp,ownerFile(owner));}
  finally{await unlink(tmp).catch(()=>{});}
}
async function forget(owner:string){await unlink(ownerFile(owner)).catch(e=>{if(e.code!=="ENOENT")throw e;});}
async function stored(owner:string){
  const data=await readFile(ownerFile(owner),"utf8").catch(()=>"");
  if(!data)return;
  const value=savedSchema.parse(JSON.parse(data));
  if(Date.now()-value.at>7*86400000){await forget(owner);return;}
  return value.memo;
}
const remember=(m:Memo,response:Reply)=>{
  if(response.codes.length){
    if(response.codes.join()!==m.last.join()&&m.last.length)m.before=m.last;
    m.last=response.codes.slice(0,5);
    if(m.last.length>1)m.options=m.last;
  }
  if(response.quote){const {code,qty}=response.quote;m.bag=[{code,qty},...m.bag.filter(b=>b.code!==code)].slice(0,5);}
  return {...response,memo:m};
};
export async function identifyPrivate(frames:Buffer[],state:unknown){
  const m=memory.parse(state??{});m.visual=[];
  const rows=(await identities()).filter(allowed);
  return remember(m,await recognize(frames,rows,m));
}
async function basket(m:Memo,rows:Row[]){
  if(!m.bag.length)return say("Tu selección está vacía. Elige una ficha y dime cuántas unidades deseas.",m.last);
  const selected=m.bag.flatMap(b=>rows.find(r=>r.code===b.code)??[]);
  const cards=await fresh(selected);
  let sum=0;
  const lines=m.bag.map(b=>{
    const c=cards.find(p=>p.code===b.code);
    if(!c||b.qty>c.stockUnits)return b.code+" · Verifica la disponibilidad antes de continuar.";
    const cents=Math.round(orderUnitPrice({mode:"unit",quantity:b.qty,unitPrice:c.unitPriceValue,wholesalePrice:c.wholesalePriceValue,wholesaleMinQty:c.wholesaleMinQty,boxPrice:null})*100);
    if(!Number.isSafeInteger(cents)||cents<=100)return b.code+" · Precio pendiente de revisión.";
    sum+=cents*b.qty;
    return b.code+" · "+b.qty+" × "+webMoney(cents,"S/")+" = "+webMoney(cents*b.qty,"S/");
  });
  return display(cards,[...lines,"Subtotal disponible · "+webMoney(sum,"S/")+" sin envío. Solo prueba."].join("\n"),"Mi selección");
}
async function past(owner:string,rows:Row[],week:boolean){
  // Never infer ownership from a name, email, conversation or phone supplied in chat.
  const account=await prisma.user.findUnique({where:{id:owner},select:{email:true}});
  if(!account?.email)return say("No pude verificar la cuenta.");
  const now=new Date(Date.now()-5*3600000);
  const monday=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()-(now.getUTCDay()+6)%7,5);
  const order=await prisma.order.findFirst({where:{userId:owner,customerEmail:account.email,isTest:false,status:{in:["PAID","SHIPPED","DELIVERED"]},
    ...(week?{createdAt:{gte:new Date(monday-604800000),lt:new Date(monday)}}:{})},orderBy:{createdAt:"desc"},
    select:{items:{take:6,orderBy:{createdAt:"asc"},select:{productId:true,code:true,quantity:true}}}});
  if(!order)return say("No encontré una compra confirmada vinculada a tu cuenta en ese periodo. ¿Recuerdas el modelo?");
  const items=order.items.slice(0,5);
  const cards=await fresh(items.flatMap(i=>rows.find(p=>p.id===i.productId&&p.code===i.code)??[]));
  if(!cards.length)return say("Los códigos de esa compra ya no están disponibles para cotizar.");
  return display(cards,"Productos disponibles de tu compra anterior, con precios actuales. No se ha repetido el pedido.\n"+cards.map(p=>p.code+" · "+items.find(i=>i.productId===p.id)?.quantity+" uds. · "+p.unitPrice+" por unidad").join("\n")+(order.items.length>5?"\nMuestro hasta cinco referencias.":""),"Compra anterior");
}
export async function privateContext(owner:string,raw:string,previous:string[],state:unknown,
  normal:(text:string,prior:string[])=>Promise<Reply>,all:()=>Promise<Reply>){
  const m=memory.parse(state??{}),q=fold(raw),end=(reply:Reply)=>remember(m,reply);
  const last=list.parse(previous);
  if(last.length&&last.join()!==m.last.join()){
    if(m.last.length)m.before=m.last;
    m.last=last;if(last.length>1)m.options=last;
  }
  if(/^(?:piloto privado|probar herramientas|verificar piloto|estado del piloto|confirmo rechazo|(?:estado de|pausar|reanudar|actualizar) lectura)\b/.test(q))return {...await normal(raw,last),memo:m};
  if(q==="ver catalogo")return end(await all());
  if(q==="envios y pagos")return end(say("🚚 "+shippingTerms+"\nPara probar el pago, elige un producto, indica una cantidad y confirma la cotización. No hagas transferencias en esta prueba.",last));
  if(q==="guardar memoria"){
    await save(owner,m);return end(say("Guardé los códigos, cantidades y preferencias por 7 días. Usa «Recuperar memoria» u «Olvidar memoria».",last));
  }
  if(q==="olvidar memoria"){await forget(owner);return remember(memory.parse({}),say("Memoria y selección borradas. Puedes empezar de nuevo."));}
  if(q==="vaciar seleccion"){m.bag=[];m.last=[];m.options=[];m.before=[];return end(say("Selección vaciada."));}
  if(/\b(?:clave|dni|tarjeta|pago|pagar|deposito|yape|reembolso|reclamo|comprobante)\b|https?:|@|\d{7}/.test(q))return end(await normal(raw,last));
  const rows=(await identities()).filter(allowed);
  const by=(code?:string)=>rows.find(p=>p.code.toLowerCase()===code?.toLowerCase());
  const get=(codes:string[])=>fresh(codes.flatMap(code=>by(code)??[]));
  if(q==="estado visual"||q==="biblioteca multimedia")return end({...await libraryInfo(rows),codes:last});
  if(q==="recuperar memoria"){
    const data=await stored(owner);
    if(!data)return end(say("No hay una memoria guardada vigente para tu cuenta.",last));
    const cards=await get(data.last);
    data.last=cards.map(p=>p.code);
    const hint=[data.color,data.budget?"hasta S/ "+data.budget:"",data.bag.length?"Consulta «Mi selección» para recalcular cantidades.":""].filter(Boolean).join(" · ");
    return remember(data,display(cards,"Memoria recuperada. "+hint));
  }
  if(/\b(?:mi (?:ultima compra|ultimo pedido)|(?:lo mismo|que|lo que) (?:que )?compre|compra de la semana pasada)\b/.test(q))return end(await past(owner,rows,q.includes("semana pasada")));
  if(q==="mi seleccion"||q==="ver carrito"||q==="mi carrito"){
    if(!m.bag.length&&last.length){const cards=await get(last);return end(display(cards,cards.length?"Indica el código y la cantidad para cotizar.":"Esas fichas ya no están disponibles.","Últimas fichas"));}
    return end(await basket(m,rows));
  }
  const values=q.match(/\b[a-z]{1,8}-?\d{2,}[a-z0-9-]*\b/g)??[];
  const explicit=values.length===1?by(values[0]):undefined;
  const one=explicit??(!values.length&&last.length===1?by(last[0]):undefined);
  const budget=q.match(/(?:hasta|menos de|maximo|presupuesto(?: de)?|tengo)\s*(?:s\/?\.?\s*)?(\d{1,5}(?:\.\d{1,2})?)\b/);
  if(budget&&Number(budget[1])>0)m.budget=Number(budget[1]);
  if(/sin (?:tope|limite|presupuesto)/.test(q))delete m.budget;
  const color=q.match(colorPattern)?.[1];if(color)m.color=color;
  const companion=companionShopping(q.replace(/^(?:hay stock de |tienen stock de |tienes |hay |stock de )/,"").replace(/ (?:disponible|en stock|tienen stock)$/,"").replace(/^emos$/,"emo"));
  if(companion?.model){
    const model=companion.model;
    const family=rows.filter(r=>r.category==="Robots de compañía"&&!/\b(?:repuesto|cargador|base|accesorio)\b/.test(fold(r.name)));
    const exact=family.filter(r=>companionModel(r.name,model));
    const available=await fresh(exact);
    if(available.length)return end(display(available,""));
    const confirmed=exact.length>0&&exact.every(r=>r.stockUnits<=0)&&await stillUnavailable(exact.map(r=>({...r,soldOut:true})));
    const options=await fresh(family.filter(r=>!exact.includes(r)&&(!m.budget||Number(r.unitPrice)<=m.budget)).sort((a,b)=>Number(a.unitPrice)-Number(b.unitPrice)));
    return end(display(options.filter(c=>c.catalogPhotos?.[0]&&(!m.budget||c.unitPriceValue<=m.budget)),confirmed?"Se nos acabó el stock de "+model+" 😔":"Por ahora no tengo stock confirmado de "+model+".","Alternativas"));
  }
  const sold=explicit?.stockUnits!==undefined&&explicit.stockUnits<=0?explicit:unavailableByName(q,rows);
  if(sold)return end(await alternatives(sold,rows,m,false,true));
  const change=q.replace(/\b(uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\b/g,k=>String(k==="una"?1:["","uno","dos","tres","cuatro","cinco","seis","siete","ocho","nueve","diez"].indexOf(k))).match(/^(?:mejor |ahora )?(quitame|quita|resta|agrega|agregame|suma|anade)\s+(\d{1,2})(?:\s+(?:unidades?|mas))?(?:\s+(?:de |del )?([a-z]{1,8}\d[\w-]*|primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa]))?$/);
  if(change){
    const index=["pri","seg","ter","cua","qui"].indexOf(change[3]?.slice(0,3)??"");
    const ref=change[3]?by(index>=0?m.options[index]:change[3]):one??(m.bag.length===1?by(m.bag[0].code):undefined);
    if(!ref)return end(say("¿De qué código quieres modificar la cantidad?",last));
    const current=m.bag.find(i=>i.code===ref.code)?.qty??0;
    const qty=current+(/^(quita|resta)/.test(change[1])?-1:1)*Number(change[2]);
    if(qty<0||qty>99||!Number(change[2]))return end(say("Revisa la cantidad de "+ref.code+". Tienes "+current+" en la selección.",last));
    if(!qty){m.bag=m.bag.filter(i=>i.code!==ref.code);return end(await basket(m,rows));}
    if(!current&&m.bag.length>=5)return end(say("La selección privada admite cinco códigos. Quita uno antes de añadir otro.",last));
    return end(await normal("Quiero "+qty+" unidades de "+ref.code,[ref.code]));
  }
  if(/\b(?:de la foto|de la imagen|del video|de la captura|mostraste antes|producto anterior|el anterior|la anterior)\b/.test(q)&&!explicit){
    const visual=/foto|imagen|video|captura/.test(q);
    const refs=visual?m.visual:m.before;
    if(!refs.length)return end(say(visual?"Envíame la foto del producto para ubicarlo.":"¿Qué modelo estabas viendo?",last));
    if(refs.length===1){const ref=by(refs[0]);if(ref&&ref.stockUnits<=0)return end(await alternatives(ref,rows,m,false,true));
      if(ref&&/precio|stock|cuanto|potencia|watts|unidades/.test(q))return end(await normal(q.replace(/(?:el |la )?(?:de la foto|de la imagen|del video|de la captura|que me mostraste antes|producto anterior|el anterior|la anterior)/,ref.code),[ref.code]));}
    const cards=await get(refs);return end(display(cards,cards.length?"¿Te refieres a esta selección?":"Ya no encuentro esa ficha disponible."));
  }
  const cheaper=/mas (?:barat|economic)|menor precio/.test(q);
  if(cheaper||/alternativa|parecid|similar/.test(q)){
    if(one)return end(await alternatives(one,rows,m,cheaper));
    if(last.length>1&&cheaper){const cards=await get(last);cards.sort((a,b)=>a.unitPriceValue-b.unitPriceValue);return end(display(cards.slice(0,1),"La opción de menor precio de tu lista."));}
  }
  if(color&&(!explicit||/quiero|prefiero|busco/.test(q))&&last.length){
    const group=one?variantGroupKey(one):undefined;
    const candidates=rows.filter(p=>(last.includes(p.code)||group&&variantGroupKey(p)===group)&&new RegExp("\\b"+color+"\\b").test(fold(p.name+" "+p.code)));
    const choices=await fresh(candidates);
    if(choices.length)return end(display(choices,"Encontré esta referencia en "+color+". ¿Cuántas unidades buscas?"));
    if(/^(?:quiero |prefiero |en |dame )?(?:el |la |uno |una )?(?:color |en )?[a-z]+$/.test(q))return end(say("Anoté tu preferencia por "+color+". No puedo confirmar ese color en las fichas actuales.",last));
  }
  if(budget&&m.budget&&!explicit&&!/alternativa|similar|parecid/.test(q)){
    const target=q.replace(budget[0],"").replace(/\b(?:quiero|mi|de|busco|soles|para|presupuesto|es|un|una)\b/g," ").trim();
    const max=m.budget;
    if(!target&&one)return end(await alternatives(one,rows,m,false));
    const found=rows.filter(row=>active(row)&&Number(row.unitPrice)<=max&&(target?matchesProductQuery(row,target):last.includes(row.code)));
    const cards=(await fresh(found)).filter(c=>c.unitPriceValue<=max);
    return end(cards.length?display(cards,"Opciones hasta S/ "+max+" por unidad."):say("Anoté el tope de S/ "+max+". ¿Qué producto quieres buscar?",last));
  }
  const result=await normal(raw,last);
  if(!result.payment&&!result.quote&&/sin stock|se agot[oó]|no (?:tengo|tenemos|hay) stock|agotad[oa]/i.test(result.text)){
    const cards=(await get(result.codes)).filter(c=>c.catalogPhotos?.[0]);
    if(cards.length)return end({...display(cards,"Por ahora no tengo stock confirmado del modelo solicitado.","Alternativas"),trace:result.trace});
  }
  if(result.codes.length===1&&!result.payment&&!result.quote&&!result.trace&&!result.catalog){
    const ref=by(result.codes[0]);
    if(ref&&variantColor(ref)&&result.photo){
      const key=variantGroupKey(ref);
      const variants=await fresh(rows.filter(row=>variantGroupKey(row)===key));
      if(variants.length>1)result.text+="\nVariantes disponibles · "+variants.map(c=>variantColor(c)||c.code).join(", ");
    }
  }
  return end(result);
}

// Strictly read-only. This entry point deliberately accepts no account ID,
// commands, file paths, order identifiers or handles to the private memory.
export async function discoverForStore(raw:string, prior:string[], preferences:{budget?:number;color?:string}){
  const m=memory.parse({...preferences,last:prior});
  const q=fold(raw);
  const rows=(await identities()).filter(allowed);
  const activeRows=rows.filter(active);
  const values=unique(q.match(/\b[a-z]{1,8}-?\d{2,}[a-z0-9-]*\b/g)??[]);
  const explicit=values.length===1?rows.find(r=>r.code.toLowerCase()===values[0]):undefined;
  const one=explicit??(!values.length&&prior.length===1?rows.find(r=>r.code===prior[0]):undefined);
  const cheap=/mas (?:barat|economic)|menor precio/.test(q);
  const color=q.match(colorPattern)?.[1];
  const max=m.budget;
  if(explicit && !explicit.isVisible)return;
  if(one && one.stockUnits<=0 && one.isVisible)return alternatives(one,rows,m,cheap,true);
  if(one && (cheap || /alternativ|parecid|similar|otra opcion/.test(q))){
    const options=await fresh(similar(one,rows,max,cheap,color??m.color));
    const within=options.filter(c=>(!max||c.unitPriceValue<=max)&&(!cheap||c.unitPriceValue<Number(one.unitPrice)));
    return display(within,within.length?"Alternativas para "+one.code:"No encontré alternativas con ese presupuesto.");
  }
  const recent=prior.flatMap(code=>activeRows.find(r=>r.code===code)??[]);
  if(cheap && !values.length && recent.length>1){
    const best=(await fresh(recent)).filter(p=>!max||p.unitPriceValue<=max).sort((a,b)=>a.unitPriceValue-b.unitPriceValue);
    return display(best.slice(0,1),best.length?"La opción de menor precio de tu lista.":"No encontré opciones con ese presupuesto.");
  }
  if(color && recent.length && !values.length && /^(?:(?:quiero|prefiero|en|dame|el|la|uno|una|color) )*[a-z]+$/.test(q)){
    const groups=new Set(recent.map(r=>variantGroupKey(r)));
    const options=await fresh(activeRows.filter(r=>groups.has(variantGroupKey(r)) && new RegExp("\\b"+color+"\\b").test(fold(r.name+" "+r.code))));
    return display(options,options.length?"Encontré estas referencias en "+color+".":"No pude confirmar ese color. ¿Te muestro otras opciones?");
  }
  if(max&&!values.length){
    const target=q.replace(/(?:hasta|menos de|maximo|presupuesto(?: de)?|tengo)\s*(?:s\/?\.?\s*)?\d{1,5}(?:[.,]\d{1,2})?\b/," ")
      .replace(/\b(?:busca|muestrame|recomiendame|quiero|mi|de|busco|soles|para|presupuesto|es|un|una)\b/g," ").trim();
    if(!target&&!recent.length)return say("¿Qué producto buscas por hasta S/ "+max+"?");
    const within=activeRows.filter(r=>Number(r.unitPrice)<=max&&(target?matchesProductQuery(r,target):prior.includes(r.code)));
    const options=(await fresh(within)).filter(p=>p.unitPriceValue<=max);
    return display(options,options.length?"Opciones hasta S/ "+max+" por unidad.":"No encontré opciones con ese presupuesto. ¿Quieres probar otro modelo?");
  }
}

// Called only after resolving a signed-in shop account on the server.
export async function previousShopProducts(owner:string,week:boolean){
  return past(owner,(await identities()).filter(allowed),week);
}
