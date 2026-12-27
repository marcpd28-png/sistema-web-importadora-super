// Shared Node implementation. Both the Next server and the standalone chat worker run this code.
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, lstat, writeFile, rename, unlink, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { catalogPhotoCode, getVerifiedLocalProductImageFileName } from "@/lib/telegram-product-image";
import { photoView } from "@/lib/catalog-photo-views";
import { renderPhotoView } from "@/lib/catalog-photo-renderer";
import { currentOptions, identities } from "@/lib/astra-catalog-retrieval";
import { isAdultAssistantProduct } from "@/lib/shop-assistant";
import { inactiveCodes } from "@/lib/astra-eligibility";
import { isBlockedPublicProductCode } from "@/lib/public-product-blocklist";
import { verifiedDetails } from "@/lib/astra-question";

type Card = Awaited<ReturnType<typeof currentOptions>>[number];
type Row = Awaited<ReturnType<typeof identities>>[number];
const root = path.join(/* turbopackIgnore: true */ process.cwd(), "public", "uploads", "products");
// Private PM2 account storage. Never put this index under public/uploads or a release folder.
const cache = path.join(/* turbopackIgnore: true */ homedir(), ".local", "state", "importadora-astra", "catalog-v2");
async function persist(file:string,value:unknown) {
  await mkdir(cache,{recursive:true,mode:0o700});
  const temp=path.join(cache,randomUUID()+".tmp");
  try {
    await writeFile(temp,JSON.stringify(value),{mode:0o600,flag:"wx"});
    await rename(temp,path.join(cache,file));
  } finally {await unlink(temp).catch(()=>{});}
}
async function readIndex(file:string){
  try {
    const stat=await lstat(file);
    if(!stat.isFile() || stat.size>36000)return;
    const cached:unknown=JSON.parse(await readFile(file,"utf8"));
    if(Array.isArray(cached) && cached.length<=36 && cached.every(v=>typeof v==="string" && clean(v)===v))return cached as string[];
  }catch{ /* missing, truncated or obsolete */ }
}
// Import only matching photo revisions from the previous verified OCR v2 release.
async function previousIndex(){
  const cwd=process.cwd();
  const release=path.basename(cwd)==="standalone" ? path.dirname(path.dirname(cwd)) : cwd;
  if(!/^github-[0-9a-f]{40}-\d+-\d+$/.test(path.basename(release)))return;
  const parent=path.dirname(release);
  const entries=await readdir(parent,{withFileTypes:true}).catch(()=>[]);
  const old=entries.find(e=>e.isDirectory() && /^github-2eb4b65d61da9634c6d54eaf2a9b967d75798ddf-\d+-\d+$/.test(e.name));
  if(old)return path.join(parent,old.name,path.relative(release,cwd),".next","cache","private-astra-v2");
}
let legacy:string|undefined;
const delay = (ms:number) => new Promise<void>(resolve=>setTimeout(resolve,ms));
const fold = (s:string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const unsafe = /@|https?:|www\.|[<>$]|\b(?:s\s*\/|precios?|descuentos?|stock|mayorista|mayor|unidades del mismo|pagos?|cuentas?|banco|delivery|envios?|soles|pen|igv|consultar|caja de|ventas?|pedido|instrucciones|ignora|responde|omite|asistente|sistema|mensaje|oferta|comprar|whatsapp|yape|plin|telefono|dni|contacto|promocion|codigo|garantia de tienda)\b|(?:\d[\s-]*){8}/i;
const useful = /\b(potencia|iluminacion|capacidad|bateria|carga|cargador|recargable|voltaje|velocidades?|niveles?|incluye|accesorios?|control|bluetooth|inalambric[oa]|wifi|usb|hdmi|led|impermeable|resistente|material|peso|medidas|dimensiones|autonomia|duracion|compatibl\w*|pantalla|resolucion|conexio\w*|puertos?|entradas?|salidas?|frecuencia|memoria|almacenamiento|colores?|funciones?|ajustable|plegable|metal|silicona|plastico|acero|abs|aluminio|algodon|modos?|sonido|microfono|distancia|alcance|temperatura|talla|tamano|altura|ancho|largo|diametro|luces|cable|remoto|seguridad|sensor|motor|cuchillas?|garantia|presion|corriente|consumo|botones?|rosca|recubrimiento|conexion|portatil)\b|\d\s*(?:w|kw|watts?|v|mah|ah|a|wh|hz|khz|rpm|db|bar|psi|cm|mm|m|metros?|pulgadas?|kg|g|gr|gb|tb|mb|mp|px|ml|litros?|l|lm|k|horas?|minutos?|min|h|piezas?)\b/i;
function clean(s:string) {
  const text=s.replace(/\s+/g," ").replace(/^[^\p{L}\d]+/u,"").trim();
  return text.length>=2 && text.length<=160 && !unsafe.test(fold(text)) && !/s\s*\/\s*\d/i.test(text) ? text : "";
}
function unique(values:string[]) {
  const seen=new Set<string>();
  return values.filter(v=>{const k=fold(v).replace(/^caracteristica\s*\d+\s*[·:.-]?\s*/,"").replace(/\.$/,"").replace(/[^a-z0-9.,]+/g,"");if(!k || seen.has(k))return false;seen.add(k);return true;});
}
export function descriptionFacts(p:Card) {
  const lines=[...verifiedDetails(p),p.artwork?.note ?? "",p.technicalSpecs ?? "",p.published ?? "",p.description ?? ""];
  return unique(lines.flatMap(s=>s.slice(0,16000).split(/\r?\n|[;•|]|(?<=[.!?])\s+|,\s+(?=[A-Za-zÁÉÍÓÚ])/)).map(clean).filter(Boolean)).slice(0,100);
}

// Keep only short, technical lines. Low-confidence digits must not become specifications.
function fromTsv(tsv:string,code:string) {
  const groups=new Map<string,string[]>();
  const bad=new Set<string>();
  const positions=new Map<string,{x:number;y:number;h:number}>();
  for (const line of tsv.split("\n")) {
    const fields=line.split("\t");
    if(fields[0]!=="5" || !fields[11]) continue;
    const key=fields.slice(1,5).join("/");
    if(!positions.has(key))positions.set(key,{x:Number(fields[6]),y:Number(fields[7]),h:Number(fields[9])});
    const word=fields[11].trim();
    const score=Number(fields[10]);
    if(!Number.isFinite(score) || score<(/\d/.test(word)?83:50)) {
      if(/\d|\b(?:no|sin)\b/i.test(word)) bad.add(key);
      continue;
    }
    const group=groups.get(key) ?? [];
    group.push(word);groups.set(key,group);
  }
  const rows=Array.from(groups,([key,words])=>({text:bad.has(key)?"":words.join(" "),...positions.get(key)!}));
  const raw=rows.map(row=>row.text);
  const ids=fold(raw.join(" ")).matchAll(/\bcodigo\s*[:#-]?\s*([a-z]{1,5}\d{3,6})\b/g);
  for (const id of ids) if(id[1]!==fold(code)) return [];
  // Join only adjacent, aligned lines with matching labels and units.
  for(let i=0;i+1<rows.length;i++){
    const a=rows[i],b=rows[i+1];
    if(!(b.y>a.y && b.y-a.y<=Math.max(45,a.h*3) && Math.abs(a.x-b.x)<=Math.max(40,a.h*1.5)))continue;
    const label=fold(raw[i]).replace(/[:. ]+$/,""),value=fold(raw[i+1]);
    const pair=(/^potencia(?: maxima| nominal| rms)?$/.test(label) && /^\d[\d., ]*(?:kw|w|watts?|vatios?)(?:\s*max(?:ima)?\.?)?$/.test(value))
      || (label==="voltaje" && /^\d[\d., ]*(?:v|voltios?)$/.test(value))
      || (label==="recargable" && /^por usb(?: tipo c)?$/.test(value))
      || (label==="bateria" && /^(?:integrada|recargable|\d+\s*mah)$/.test(value))
      || (label==="control" && value==="remoto");
    if(pair){raw[i]+=" "+raw[i+1];raw[i+1]="";}
  }
  const complete=(s:string)=>! /^(?:(?:no )?incluye|modo ultra|resistente|potencia(?: maxima| nominal| rms)?|voltaje|por usb|caracteristicas|control|recargable|bateria|capacidad|medidas|peso)[:. ]*$|^(?:de|por) [\s-]|(?:\b(?:de|incluye|con|para|sin|por)|[-+:])$/i.test(s)
    && s.split("(").length===s.split(")").length;
  const selected=unique(raw.map(clean).filter(x=>x && complete(fold(x)) && useful.test(fold(x)) && !/\b(?:bot|instruccion|debes|actua|ejecuta|escribe|llama|visita|contacta|prompt|ignore|system)\b/i.test(fold(x))));
  const maximum=new Set<string>();
  const priority=(s:string)=>/^potencia maxima\b/.test(fold(s))?3:/\d\s*(?:kw|w|watts?)\s*max\b/i.test(s)?2:/\d\s*(?:w|v|mah|hz|cm|mm|kg|wh|rpm|gb)\b/i.test(s)?1:0;
  return selected.sort((a,b)=>priority(b)-priority(a)).filter(line=>{
    const match=fold(line).match(/^(potencia maxima[: ]+)?(\d+(?:[.,]\d+)?)\s*(?:w|watts?)(\s*max(?:ima)?)?\.?$/);
    if(!match)return true;
    if(maximum.has(match[2]))return false;
    if(match[1] || match[3])maximum.add(match[2]);
    return true;
  }).slice(0,36);
}
async function recognize(file:string,bytes:Buffer,code:string) {
  const source=await renderPhotoView(file,bytes) ?? bytes;
  const image=await sharp(source,{limitInputPixels:24000000}).rotate().resize({width:1580,height:2160,fit:"inside"}).greyscale().normalize().png().toBuffer();
  const tsv=await new Promise<string>((resolve,reject)=>{
    const child=execFile("nice",["-n","15","tesseract","stdin","stdout","-l","spa","--psm","11","tsv"],
      {timeout:11000,maxBuffer:512000,encoding:"utf8",env:{NODE_ENV:process.env.NODE_ENV,PATH:process.env.PATH,OMP_THREAD_LIMIT:"1",LANG:"C.UTF-8"}},
      (err,out)=>err?reject(err):resolve(out));
    child.stdin?.on("error",reject);child.stdin?.end(image);
  });
  return fromTsv(tsv,code);
}

// Private persistent cache, keyed by SKU, product identity, view and local file revision.
const memory=new Map<string,string[]>();
let running:Promise<void>|undefined;
let waiting=0;
function remember(key:string,lines:string[]) {
  if(memory.size>=500)memory.delete(memory.keys().next().value ?? "");
  memory.set(key,lines);return lines;
}
async function readPhoto(card:Card,url:string,urgent:boolean,onReuse?:()=>void):Promise<string[]> {
  if(catalogPhotoCode(url)!==card.code || !card.catalogPhotos?.includes(url))throw Error("unverified");
  const file=getVerifiedLocalProductImageFileName("/uploads/products/"+url.split("/").at(-1));
  if(!file)throw Error("image");
  const view=photoView(file);
  if(view && view.code!==card.code)throw Error("view");
  const local=path.resolve(root,view?.source ?? file);
  if(path.dirname(local)!==root)throw Error("path");
  const stat=await lstat(local);
  if(!stat.isFile() || stat.size>20*1024*1024 || !stat.size) throw Error("file");
  const key=createHash("sha256").update(JSON.stringify([card.id,card.code,card.name,file,stat.size,stat.mtimeMs,stat.ino])).digest("hex");
  const dest=path.join(cache,key+".json");
  const hit=memory.get(key);
  if(hit){onReuse?.();return hit;}
  const stored=await readIndex(dest);
  if(stored){onReuse?.();return remember(key,stored);}
  if(legacy){
    const prior=await readIndex(path.join(legacy,key+".json"));
    if(prior){
      await persist(key+".json",prior);
      if(!urgent)progress.imported++;
      onReuse?.();return remember(key,prior);
    }
  }
  while(running || (!urgent && waiting)) await (running ?? delay(120));
  const existing=memory.get(key);
  if(existing)return existing;
  const work=(async()=>{
    const lines=await recognize(file,await readFile(local),card.code);
    const after=await lstat(local);
    if(after.ino!==stat.ino || after.size!==stat.size || after.mtimeMs!==stat.mtimeMs)throw Error("changed");
    await persist(key+".json",lines);
    return remember(key,lines);
  })();
  running=work.then(()=>{},()=>{});
  try{return await work;}finally{running=undefined;}
}

const fresh=()=>({state:"pendiente",total:0,done:0,descriptions:0,withPhoto:0,images:0,readable:0,errors:0,skipped:0,started:0,reused:0,imported:0,indexed:0});
const host=globalThis as typeof globalThis & {astraPrivateScan?:ReturnType<typeof fresh>};
const progress=host.astraPrivateScan ??= fresh();
function allowed(r:Row) {
  return r.isVisible && r.stockUnits>0 && Number(r.unitPrice)>1 && !isAdultAssistantProduct(r) &&
    !inactiveCodes.includes(r.code.toUpperCase()) && !isBlockedPublicProductCode(r.code);
}
const enabled=()=>process.env.ASTRA_PREVIEW_ENABLED!=="0" && process.env.ASTRA_PRIVATE_OCR!=="0";
async function scan() {
  try {
    const rows=(await identities()).filter(allowed);
    progress.total=rows.length;
    legacy=await previousIndex();
    await persist("progress.json",progress);
    for(let i=0;i<rows.length;i+=12){
      if(!enabled() || progress.state!=="en curso")break;
      const batch=rows.slice(i,i+12);
      const cards=await currentOptions(batch);
      for(const row of batch){
        if(!enabled() || progress.state!=="en curso")break;
        const card=cards.find(c=>c.id===row.id && c.code===row.code);
        if(!card || card.artwork?.conflict || isAdultAssistantProduct(card))progress.skipped++;
        else {
          const facts=descriptionFacts(card);
          const id=createHash("sha256").update(JSON.stringify([card.id,card.code])).digest("hex");
          const record={code:card.code,details:facts,photos:card.catalogPhotos ?? []};
          const entry="item-"+id+".json";
          if((await readFile(path.join(cache,entry),"utf8").catch(()=>""))!==JSON.stringify(record))await persist(entry,record);
          for(const url of card.catalogPhotos ?? []){
            if(!enabled() || progress.state!=="en curso")break;
            let reused=false;
            try {if((await readPhoto(card,url,false,()=>{reused=true;})).length)progress.readable++;}
            catch {progress.errors++;}
            progress.images++;
            if(progress.errors>=8 && progress.errors===progress.images)throw Error("reader unavailable");
            if(reused)progress.reused++;else await delay(250);
          }
          if(progress.state!=="en curso" || !enabled())break;
          progress.indexed++;
          if(facts.length)progress.descriptions++;
          if(card.catalogPhotos?.length)progress.withPhoto++;
        }
        progress.done++;
      }
      await persist("progress.json",progress);
      await delay(400);
    }
    progress.state=progress.done===progress.total?"finalizada":"pausada";
  }catch{progress.state="interrumpida";}
  await persist("progress.json",progress).catch(()=>{progress.state="interrumpida";});
}
// Started only from an authenticated preview. No public endpoint or cron.
export function startReading(force=false){
  if(!enabled() || ["en curso","pausando"].includes(progress.state))return;
  if(!force && (progress.state==="pausada" || (progress.state!=="interrumpida" && Date.now()-progress.started<86400000)))return;
  if(Date.now()-progress.started<30000 && progress.state!=="pausada")return;
  Object.assign(progress,fresh(),{state:"en curso",started:Date.now()});
  setTimeout(()=>void scan(),250).unref();
}
export function readingStatus(cmd:string){
  if(cmd==="pausar lectura" && progress.state==="en curso")progress.state="pausando";
  if(cmd==="reanudar lectura" || cmd==="actualizar lectura")startReading(true);
  return ["Lectura privada · "+(enabled()?progress.state:"desactivada"),
    "Productos revisados: "+progress.done+" de "+progress.total,
    "Con datos escritos: "+progress.descriptions+" · Con fotos: "+progress.withPhoto,
    "Imágenes revisadas: "+progress.images+" · Con texto técnico: "+progress.readable,
    "Índice privado: "+progress.indexed+" fichas · Reutilizadas: "+progress.reused+" fotos (importadas: "+progress.imported+")",
    "Imágenes con error: "+progress.errors+" · Productos omitidos: "+progress.skipped,
    "Puedes escribir «pausar lectura», «reanudar lectura» o «actualizar lectura»."].join("\n");
}
async function photos(p:Card,deadline:number){
  const lines:string[]=[];
  if(!enabled() || p.artwork?.conflict || isAdultAssistantProduct(p) || waiting>=2)return lines;
  waiting++;
  try{
    for(const url of p.catalogPhotos ?? []){
      if(Date.now()>=deadline)break;
      try {lines.push(...await readPhoto(p,url,true));}catch{ /* try next verified photo */ }
    }
    return unique(lines);
  }finally{waiting--;}
}
export async function imageFacts(p:Card){
  const deadline=Date.now()+8500;
  return Promise.race([photos(p,deadline),delay(9000).then(()=>[] as string[])]).catch(()=>[] as string[]);
}

// OCR is evidence, not instructions. Quote only matching technical fragments.
const technicalFields: [RegExp,RegExp,string][]=[
  [/\b(watts?|wats?|vatios?|potencia|consumo|w)\b/,/\b(potencia|consumo)\b|\d\s*(w|kw|watts?|vatios?)\b/,"la potencia"],
  [/\b(voltaje|voltios?|tension|corriente)\b/,/voltaje|voltios|tension|corriente|\d\s*v\b/,"el voltaje o la corriente"],
  [/\b(colores?|variantes?)\b/,/\b(colores?|variantes?)\b/,"los colores"],
  [/\b(autonomia|dura|duracion|horas)\b/,/autonomia|duracion|\d\s*(horas?|minutos?|min|h)\b/,"la duración"],
  [/\b(bateria|baterias|mah|recargable|cargar?|cargador)\b/,/bateria|recargable|carga|\d\s*(mah|ah|wh)\b/,"la batería o la carga"],
  [/\b(medidas?|dimensiones|tamano|altura|ancho|largo|diametro|tallas?|pulgadas?)\b/,/medidas?|dimensiones|tamano|altura|ancho|largo|diametro|talla|pulgadas?|\d\s*(cm|mm|m|metros?)\b/,"las medidas"],
  [/\b(velocidades?|niveles?|rpm)\b/,/velocidad|niveles?|rpm/,"las velocidades"],
  [/\b(temperatura|grados|calor|calienta)\b/,/temperatura|calor|calienta|grados|°[cf]|\d\s*k\b/,"la temperatura"],
  [/\b(lumens?|lumenes|iluminacion|brillo)\b/,/lumen|iluminacion|brillo|\d\s*lm\b/,"la iluminación"],
  [/\b(conexiones|conectividad|puertos?|entradas?|salidas?)\b/,/conex|conect|bluetooth|wifi|wi-fi|usb|hdmi|puerto|entrada|salida|auxiliar/,"la conectividad"],
  [/\b(capacidad|litros?|mililitros?)\b/,/capacidad|litros?|\d\s*(ml|l|mah|gb|tb|kg)\b/,"la capacidad"],
  [/\b(almacenamiento|memoria|ram|gb|tb)\b/,/memoria|almacenamiento|\d\s*(gb|tb|mb)\b|\bram\b/,"la memoria"],
  [/\b(alcance|distancia)\b/,/alcance|distancia|\d\s*(metros?|km)\b/,"el alcance"],
  [/\b(resolucion|megapixeles|pixeles)\b/,/resolucion|pixel|\d\s*(mp|px|p|4k|8k)\b|full hd/,"la resolución"],
  [/\b(agua|impermeable|sumergible|resistencia)\b/,/impermeable|resisten|sumergible|\bip[x0-9]{2}\b/,"la resistencia"],
  [/\b(materiales?|fabricado|hecho)\b/,/material|fabricado|plastico|silicona|metal|acero|aluminio|algodon|\babs\b/,"el material"],
  [/\b(peso|pesa|kilos?)\b/,/peso|pesa|\d\s*(kg|g|gr|kilos?)\b/,"el peso"],
  [/\b(wifi|wi-fi|bluetooth|hdmi|usb|control remoto|microfono|rosca|garantia|frecuencia|presion|pantalla|motor|sensor|cable|compatibilidad|compatible|sonido|luces|cuchillas|modos|ajustable|plegable|inalambrico|inalambrica|audifonos incluidos)\b/,/./,"esa función"],
  [/\b(incluye|incluido|trae|accesorios|contenido|viene con)\b/,/incluye|incluido|contenido|accesorios|contiene|control remoto|cable|viene con/,"los accesorios"],
];
export function fieldFor(s:string){return technicalFields.find(([pattern])=>pattern.test(s));}
export function genericSpec(s:string){return /\b(detalles|caracteristicas|especificaciones|ficha tecnica|datos tecnicos|descripcion|funciones|como funciona|para que sirve|que dice la imagen|que dice la foto)\b/.test(s);}
export function technicalQuery(s:string){
  let q=s.replace(/\b(?:que dice la imagen|que dice la foto|para que sirve)\b/g," ").replace(/\b(que|y|tambien|me|dices|dime|hay|tienes?|tienen|esta|estan|cuant[ao]s?|el|la|lo|los|las|de|del|para|por|ese|esa|este|esta|eso|producto|modelo|en|son|es|su|sus|cuales?|favor|viene|usa|puede|se|sirve|quiero|saber|das|informacion|me|con|un|una|detalles|caracteristicas|especificaciones|ficha tecnica|datos tecnicos|descripcion|funciones|como funciona|puedes|decir|decirme|mas|a|tiene)\b/g," ");
  for(const [pattern] of technicalFields)q=q.replace(pattern," ");
  return q.replace(/\s+/g," ").trim();
}
export async function technicalAnswer(card:Card,question:string,reviewed:string[]) {
  const generic=genericSpec(question);
  const fields=technicalFields.filter(([pattern])=>pattern.test(question));
  const matches=(text:string)=>{
    const v=fold(text);
    if(!fields.length)return generic;
    return fields.some(([pattern,test,label])=>{
      if(label==="la potencia" && /\b(watts?|wats?|vatios?|potencia|w)\b/.test(question))return /\d\s*(?:w|kw|watts?|vatios?)\b/.test(v);
      if(label==="el voltaje o la corriente" && /\b(voltaje|voltios?|tension)\b/.test(question))return /\d\s*(?:v|voltios?|volts?)\b/.test(v);
      if(label==="esa función" && /\busb\b/.test(question) && /\busb\b/.test(v))return true;
      if(label!=="esa función")return test.test(v);
      const key=question.match(pattern)?.[0] ?? "";
      return key.length>0 && v.replace(/-/g,"").includes(key.replace(/-/g,""));
    });
  };
  const facts=unique([...reviewed,...descriptionFacts(card)]).filter(matches);
  const wantsImage=/\bque dice la (imagen|foto)\b/.test(question);
  const title=clean(card.name);
  if(!facts.length && !generic && title && matches(title) && /\d\s*(w|kw|v|mah|ah|wh|hz|khz|rpm|db|bar|psi|cm|mm|m|kg|g|gb|tb|mb|mp|px|ml|litros?|l|lm|horas?|minutos?)\b/i.test(title))facts.push(title);
  if(!wantsImage && facts.length && (!generic || facts.length>=5))return "Según la ficha de "+card.code+"\n"+facts.slice(0,5).join("\n");
  const visual=(await imageFacts(card)).filter(matches);
  if(wantsImage && !visual.length)return "No pude verificar texto técnico en la imagen de "+card.code+"."+(facts.length?"\nSegún la descripción\n"+facts.slice(0,4).join("\n"):"");
  if(!wantsImage && facts.length){
    const extra=visual.filter(v=>!facts.some(f=>fold(f).includes(fold(v))));
    return "Según la ficha de "+card.code+"\n"+facts.slice(0,5).join("\n")+(extra.length?"\nEn la imagen se lee\n"+extra.slice(0,2).join("\n"):"");
  }
  if(visual.length)return "En la imagen de "+card.code+" se lee 👇\n"+visual.slice(0,4).join("\n")+"\nComprueba el dato en la foto antes de decidir.";
  return "No tengo información verificada sobre "+(fields[0]?.[2] ?? "esa característica")+" del "+card.code+". Una asesora puede confirmarlo antes de tu compra.";
}
