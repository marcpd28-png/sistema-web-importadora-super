import { readFile, writeFile } from "node:fs/promises";
import { loadEnvConfig } from "@next/env";
import { FacturadorClient } from "@/lib/facturador/client";
import { extractCatalogTechnicalAttributes } from "@/lib/catalog-technical-attributes";
import { getStorefrontCategorySlug, STOREFRONT_CATEGORIES, STOREFRONT_FAMILIES } from "@/lib/storefront-taxonomy";

loadEnvConfig(process.cwd());
type Row = {
  stock:number; activoERP:boolean; imagenERP:string|null;
  idERP: string; sku: string; titulo: string; descripcionERP: string; categoriaActualERP: string | null; categoriaPropuesta: string | null;
  categoriaLegible: string | null; familiaPropuesta: string | null; categoriaIdERP: string | null;
  valorMarcaDescripcionERP: string | null; marcasMencionadas: string[]; marcaFichaLocal: string | null;
  especificacionesFichaLocal: {name: string; value: string}[]; textoEmpaqueOCR: string[];
};
type Reference = {sku: string[]; marca: string; modelo: string; tipo: string; hoja?:string; fuente: string};
type Logistics = {idERP:string; codigoInterno:string|null; codigoArticulo:string|null; codigoBarras:string|null;
  segundoNombre:string|null; unidad:string|null; esConjuntoERP:boolean; codigoPadre:string|null;
  presentaciones:{nombre:string|null; unidad:string|null; cantidadERP:string|null}[]};
const normalize = (s: string) => s.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ");
const generic = new Set(["S/M", "SIN MARCA", "NULL", "ORIGINAL", "TV BOX", "SUPER", "E99", "HDD"]);
const usable = (s: string | null | undefined) => s && !generic.has(normalize(s)) ? normalize(s) : null;

// Familias y tipos del catálogo de revisión. Un patrón debe nombrar el artículo vendido.
const productTypes: [RegExp,string,string][] = [
  [/\b(?:SMATWATCH|SMART WHATCH|RELOJ INTELIGENTE|SMART MINI BAND|XIAOMI WATCH)\b/, "Relojes inteligentes", "Relojes y pulseras inteligentes"],
  [/\b(?:ALTAVOZ|MINIALTAVOZ)\b/, "Audio", "Parlantes"],
  [/\b(?:MICROFOMO INALAMBRICO)\b/, "Audio", "Micrófonos"],
  [/\b(?:BLUETOOTH VINCHA|VINCHA SPACE)\b/, "Audio", "Audífonos"],
  [/\b(?:MAUSE INALAMBRICO)\b/, "Computación", "Mouse y teclados"],
  [/\bUSB HIKSEMI HS-USB\b/, "Computación", "Memorias USB y microSD"],
  [/\bCARD READER\b/, "Computación", "Lectores de tarjetas de memoria"],
  [/\b(?:IMPRESORA OCOM|ESCANER DE CODIGOS)\b/, "Computación", "Impresión y punto de venta"],
  [/\b(?:ADAPTADOR \w+ DE TIPO C A JACK|MULTIFUNCION ADAPTER)\b/, "Cargadores y accesorios", "Cables y adaptadores"],
  [/\b(?:DADO DE \d+W|DADO (?:MARCA )?TRANSFORMERS?\b.*\d+W)/, "Cargadores y accesorios", "Cargadores"],
  [/\b(?:POWE BANK|BATTERY PACK DE \d+)\b/, "Cargadores y accesorios", "Power banks y energía"],
  [/\b(?:EXTENSION (?:DE ENCHUFE|TOMACORRIENTE)|EXTENSION REDONDO \d+ PUERTOS)\b/, "Cargadores y accesorios", "Extensiones y regletas eléctricas"],
  [/\b(?:AIR FRYER|RICE COOKER|INDUCTION COOKER|(?:GLASS|MULTIFUNCIONAL) KETTLE|TOASTER|MOLINILLO MULTIFUNCIONAL)\b/, "Hogar y cocina", "Cocina y electrodomésticos"],
  [/\b(?:FAN HEATER|AIRE ACONDICIONADO)\b/, "Hogar y cocina", "Ventiladores y climatización"],
  [/\b(?:ESTANTE (?:PARA BANO|DE FRUTAS)|TACHO DE BASURA|PUFF SILLON|SILLON PUFF)\b/, "Hogar y cocina", "Organización y accesorios del hogar"],
  [/\b(?:MINI ASPIRADOR|KIT DE HERRAMIENTAS BIYOTI|LLAVE DE IMPACTO)\b/, "Hogar y cocina", "Herramientas y limpieza"],
  [/\b(?:RECHARGEABLE LAMP|ROLLO DE LUZ DE NAVIDAD|LUZ LED RECARGABLE)\b/, "Hogar y cocina", "Iluminación"],
  [/\b(?:TENDEDERO DE ROPA|QUITA PELUSA PORTATIL)\b/, "Hogar y cocina", "Lavandería y planchado"],
  [/\b(?:RIZADOR (?:PROFESIONAL )?DE CABELLO|HAIR DRYER)\b/, "Cuidado personal", "Secadoras y alisadores"],
  [/\b(?:MAQUINA DE CORTE DE PELO|DEPILADOR PORTATIL)\b/, "Cuidado personal", "Afeitadoras y cortadoras"],
  [/\b(?:POLIDORA DE UNA|CORTAUNAS|MANICURE MACHINE|ELIMINADOR FACIAL)\b/, "Cuidado personal", "Masajeadores y cuidado personal"],
  [/\b(?:MONOPOD SELFIE|LUZ LED PARA SELFIE)\b/, "Drones, foto y video", "Cámaras y accesorios de foto y video"],
  [/\b(?:KIDS ELECTRIC SCOOTER)\b/, "Autos y motos", "Movilidad eléctrica"],
  [/\b(?:SET DE ARTE|GEL PEN)\b/, "Juguetes y escolares", "Útiles escolares"],
  [/\bBATTERY PACK MAGSAFE\b/, "Cargadores y accesorios", "Power banks y energía"],
  [/\b(?:ESTACION DE CARGA YY-203|INVERSOR DE CORRIENTE)\b/, "Cargadores y accesorios", "Baterías y respaldo eléctrico"],
  [/\b(?:PURIFICADOR DE AIRE|AIR PURIFICADOR)\b/, "Hogar y cocina", "Ventiladores y climatización"],
  [/\bVASO FIESTA DE VIDRIO\b/, "Hogar y cocina", "Cocina y electrodomésticos"],
  [/\bDADO (?:SAMSUNG|DOBLE PUERTO) \d+\s*W\b|\bTRANSFORMERS DADO \d+\s*W\b/, "Cargadores y accesorios", "Cargadores"],
  [/\b(?:MINI PC|BLACKVIEW MP100 PRO)\b/, "Computación", "Mini PC"],
  [/\b(?:PLANCHA DE ROPA|SECADOR DE ZAPATILLA)\b/, "Hogar y cocina", "Lavandería y planchado"],
  [/\b(?:PEINE PARA MASCOTAS|PLATO PARA MASCOTA|SMART PET FEEDER)\b/, "Hogar y cocina", "Accesorios para mascotas"],
  [/\b(?:BATERIA JBL BATTERY|BATTERY (?:400|600) JBL)\b/, "Audio", "Baterías y accesorios para parlantes"],
  [/\b(?:TAG RASTREADOR BLUETOOTH|FOCOS WIFI|FOCOS WI-FI)\b/, "Hogar inteligente y seguridad", "Enchufes y hogar inteligente"],
  [/\b(?:ESTANTE DE BANO|SILLON PUFF INFLABLE|ALARM CLOCK)\b/, "Hogar y cocina", "Organización y accesorios del hogar"],
  [/\b(?:CANO CALENTADOR DE AGUA)\b/, "Hogar y cocina", "Grifería y calentadores de agua"],
  [/\b(?:AUDIFIONO BLUETOOTH)\b/, "Audio", "Audífonos"],
  [/\bSILLA GAMER\b/, "Computación", "Sillas gamer"],
  [/\b(?:DISCO EXT\.|DISCO (?:DURO|EXTERNO)|SSD EXTERNO)\s/, "Computación", "Discos duros y SSD"],
  [/\b(?:BINOCULAR(?:ES)?|LARGAVISTA|TELESCOPIO)\b/, "Drones, foto y video", "Binoculares y telescopios"],
  [/\b(?:ESTABILIZADOR.*\bAVR\b|BATERIA BOSSNEY.*\d\s*AH\b|ESTACION DE CARGA.*(?:PORTATIL|\d\s*W\b)|INVERSOR BOSSNEY)\b/, "Cargadores y accesorios", "Baterías y respaldo eléctrico"],
  [/\b(?:ROBOT INTELIGENTE (?:EBO SE|LOOI|EILIK|EMO\d|LOONA|AIBI))\b/, "Hogar inteligente y seguridad", "Robots de compañía"],
  [/\b(?:RELOJ DE MANO|SET (?:\d EN \d )?RELOJ PARA HOMBRE|RELOJ BRAZALETE)\b/, "Moda y accesorios", "Relojes de pulsera"],
  [/\b(?:DOMINO|JENGA|TROMPO|JUEGO DE LEGOS|CASTILLO BARBIE)\b/, "Juguetes y escolares", "Juguetes"],
  [/\b(?:CORTADOR DE VERDURA|MICROONDAS?|ESCURRIDOR DE PLATOS?|ESTANTE PARA CONDIMENTOS|CONDIMENTERO|HORNO ELECTRICO|EXTRACTOR DE JUGOS|CALENTADOR DE BIBERONES|EXPRESSO MACHINE|VASO TOMATODO)\b/, "Hogar y cocina", "Cocina y electrodomésticos"],
  [/\b(?:PEINE SECADOR|CEPILLO ALISADOR)\b/, "Cuidado personal", "Secadoras y alisadores"],
  [/\bSECADOR(?:A)? DE ROPA\b/, "Hogar y cocina", "Lavandería y planchado"],
  [/\b(?:SWITCH CUDY|DESKTOP SWITCH|ETHERNET ADAPTER)\b/, "Computación", "Redes y conectividad"],
  [/\b(?:USB-C TO HDMI ADAPTER|ADAPTADOR DE TIPO C A JACK)\b/, "Cargadores y accesorios", "Cables y adaptadores"],
  [/\b(?:ROPEROS?|JOYEROS?|COJIN (?:PARA CUELLO|DE GEL)|ORGANIZADOR DE \d NIVELES)\b/, "Hogar y cocina", "Organización y accesorios del hogar"],
  [/\b(?:RUEDAS? PARA ABDOMINALES|SET DE GIMNASIO|MUNEQUERA DEPORTIVA|PESAS? .*PARA EJERCICIO)\w*/, "Deportes y fitness", "Fitness y accesorios deportivos"],
  [/\b(?:DESTORNILLADOR|PISTOLA PARA SILICONA|CEPILLO DE LIMPIEZA|MINI PULIDOR)\b/, "Hogar y cocina", "Herramientas y limpieza"],
  [/\b(?:LUZ SOLAR|SMART CEILING LIGHT|LUZ DE ESCENARIO)\b/, "Hogar y cocina", "Iluminación"],
  [/\b(?:CHROMECAST TV|ANDROIDTV|STREAMING DEVICE|ONN GOOGLE TV)\b/, "TV, proyectores y videojuegos", "TV Box y streaming"],
  [/\b(?:CAMARA WEB|LUZ DE VIDEO)\b/, "Drones, foto y video", "Cámaras y accesorios de foto y video"],
  [/\b(?:CAMARA VEHICULAR|DASH CAM|ESPEJO RETROVISOR|CAR JUMP STARTER)\b/, "Autos y motos", "Accesorios para autos y motos"],
  [/\b(?:APPLE WATCH (?:SERIES|ULTRA))\b/, "Relojes inteligentes", "Relojes y pulseras inteligentes"],
];

const additionalFields: [string, RegExp][] = [
  ["Modelo indicado", /^\s*[•*-]?\s*(?:modelo?|model no\.?)\s*:\s*([A-Z0-9][\w ./+-]{1,40})\s*$/i],
  ["Color indicado", /^\s*[•*-]?\s*colou?r(?:es)?\s*:\s*([a-záéíóúñ][a-záéíóúñ ,/-]{1,45})\s*$/i],
  ["Conexión de audio mencionada", /\b((?:jack|aux(?:iliar)?)\s*(?:de\s*)?3[.,]5\s*mm)\b/i],
  ["Conector mencionado", /\b(lightning|micro[ -]?USB|RJ[ -]?45|displayport|VGA)\b/i],
  ["Códec mencionado", /\b(LDAC|aptX(?:\s+(?:HD|Adaptive))?|SBC|AAC)\b/i],
  ["Capacidad de batería (Ah)", /\b(\d+(?:[.,]\d+)?\s*Ah)\b/i],
  ["Unidades por caja", /\b(\d+)\s*(?:pcs|piezas)\s*\/\s*(?:ctn|cart[oó]n)\b/i],
  ["Material declarado", /\bmaterial\s*[:=-]?\s*(ABS\b|PVC\b|nylon\b|silicona\b|aluminio\b|acero inoxidable\b|goma\b|pl[aá]stico\b)/i],
  ["Dimensiones indicadas", /\bdimensiones?\s*[:=-]?\s*(\d+(?:[.,]\d+)?\s*(?:cm|mm)?\s*[x*×]\s*\d+(?:[.,]\d+)?(?:\s*(?:cm|mm)?\s*[x*×]\s*\d+(?:[.,]\d+)?)?\s*(?:cm|mm))\b/i],
  ["Impedancia", /\b(?:impedancia|impedance)\s*[:=-]?\s*(\d+(?:[.,]\d+)?\s*(?:ohm(?:ios|s)?|Ω))/i],
  ["Sensibilidad indicada", /\bsensibilidad\s*[:=-]?\s*(\d+(?:[.,]\d+)?\s*dB)\b/i],
  ["Peso declarado", /\bpeso(?: neto)?\s*[:=-]?\s*(\d+(?:[.,]\d+)?\s*(?:kg|g|gramos))\b/i],
  ["Autonomía declarada", /\bautonom[ií]a\s*[:=-]?\s*(?:de\s+)?((?:hasta\s+)?\d+(?:[.,]\d+)?\s*(?:horas?|h))\b/i],
  ["Tiempo de carga", /\btiempo de carga\s*[:=-]?\s*((?:hasta\s+)?\d+(?:[.,]\d+)?\s*(?:horas?|h|minutos|min))\b/i],
  ["Longitud del cable", /\b(?:longitud del cable|largo del cable|cable de)\s*[:=-]?\s*(\d+(?:[.,]\d+)?\s*(?:metros?|cm|m))\b/i],
  ["Capacidad en volumen", /\bcapacidad\s*[:=-]?\s*(?:de\s+)?(\d+(?:[.,]\d+)?\s*(?:ml|litros?|L))\b/i],
  ["Tasa de refresco", /\b(?:tasa de refresco|refresh rate)\s*[:=-]?\s*(\d+\s*Hz)\b/i],
  ["Velocidad de red indicada", /\b(\d+(?:[.,]\d+)?\s*(?:Mbps|Gbps))\b/i],
];
function imageTypeEvidence(lines: string[]) {
  const types = new Map<string,string>();
  const heading = /^(?:AUD[IÍ]FONOS?|AURICULARES?|HEADPHONES?|PARLANTES?|SPEAKER|POWER BANK|TABLET|SMARTWATCH|TECLADO|MOUSE|ROUTER|PROYECTOR|HERVIDOR|LICUADORA|VENTILADOR|CALEFACTOR|ASPIRADORA|FREIDORA|MICROONDAS|LINTERNA|DRON|TRIPODE|SECADORA|MOCHILA|BATIDORA|LAMPARA|CAFETERA|AFEITADORA)\b/;
  for (const line of lines) {
    const cleaned=normalize(line).replace(/^[\s•:-]+/,"");
    if (!heading.test(cleaned) || /\b(?:INCORPORAD[OA]|INCLUID[OA]|INTEGRA[DO]+|COMPATIBLE)S?\b/.test(cleaned))continue;
    const slug=getStorefrontCategorySlug({code:"",name:cleaned});
    const label=STOREFRONT_CATEGORIES.find(c=>c[0]===slug && slug!=="otros")?.[1];
    if (label && !types.has(label)) types.set(label,line);
  }
  return [...types].map(([tipo,evidencia])=>({tipo,evidencia}));
}
function extraAttributes(title: string, lines: string[]) {
  const facts = new Map<string, {nombre:string; valor:string; fuente:string; evidencia:string}>();
  for (const [source, entries] of [["Título ERP", [title]], ["Imagen OCR por revisar", lines]] as const) {
    for (const line of entries) {
      for (const [name, pattern] of additionalFields) {
        const value = line.match(pattern)?.[1];
        if (value) facts.set(JSON.stringify([source,name,normalize(value)]), {nombre:name, valor:value, fuente:source, evidencia:line});
      }
    }
  }
  return [...facts.values()];
}

async function main() {
  const [input, output, referencesFile, packagingFile, observationsFile, pilotFile] = process.argv.slice(2);
  if (!input || !output || !referencesFile || !packagingFile || !observationsFile || !pilotFile) {
    throw new Error("Indique seis rutas JSON: inventario, salida nueva, modelos contrastados, presentaciones, lecturas visuales y evidencia del piloto.");
  }
  const rows: Row[] = JSON.parse(await readFile(input, "utf8"));
  const refs: Reference[] = JSON.parse(await readFile(referencesFile, "utf8"));
  const logistics: Logistics[] = JSON.parse(await readFile(packagingFile,"utf8"));
  const packingById=new Map(logistics.map(r=>[r.idERP,r]));
  const visuals: {idERP:string; sku:string; familia:string; tipo:string; atributos:Record<string,string>; observacion:string}[]=JSON.parse(await readFile(observationsFile,"utf8"));
  const visualById=new Map(visuals.map(v=>[v.idERP,v]));
  const pilot: {ids:string[];tipo:string;atributos:Record<string,string>;observacion:string}[]=JSON.parse(await readFile(pilotFile,"utf8"));
  for (const group of pilot) for(const id of group.ids){
    const r=rows.find(x=>x.idERP===id);
    if(!r || !r.imagenERP || visualById.has(id) || r.categoriaLegible!==group.tipo || !r.familiaPropuesta)throw Error("Verificar ficha del piloto "+id);
    visualById.set(id,{idERP:id,sku:r.sku,familia:r.familiaPropuesta,tipo:group.tipo,atributos:group.atributos,observacion:group.observacion});
  }
  const master = await new FacturadorClient().getBrands();
  const masterNames = new Set(master.map(b=>normalize(String(b.name))));
  const lexicon = new Set([...master.map(b=>String(b.name)), ...rows.map(r=>r.marcaFichaLocal??"")].map(usable).filter((s):s is string=>!!s));
  const escapedBrands=[...lexicon].sort((a,b)=>b.length-a.length).map(s=>s.replace(/[.*+?^$${}()|[\]\\]/g,"\\$&"));
  const mentionRE=new RegExp("(?<![A-Z0-9])(?:"+escapedBrands.join("|")+")(?![A-Z0-9])","g");
  const idBySku = Map.groupBy(rows, r=>r.sku);
  const idsByImage=Map.groupBy(rows.filter(r=>r.imagenERP),r=>r.imagenERP);
  if (new Set(rows.map(r=>r.idERP)).size !== rows.length) throw Error("IDs ERP repetidos.");
  const enriched = rows.map(row => {
    const ref = idBySku.get(row.sku)?.length === 1 ? refs.find(r=>r.sku.includes(row.sku)) : undefined;
    const title = normalize(row.titulo);
    const packing=packingById.get(row.idERP);
    if (!packing) throw Error("Faltan presentaciones para "+row.idERP);
    const visual=visualById.get(row.idERP);
    if(visual && visual.sku!==row.sku) throw Error("Verificar identificación de la imagen "+row.idERP);
    const colorToken = row.sku.toUpperCase().match(/[- ](NEGRO|BLACK|BLANCO|WHITE|AZUL|BLUE|ROJO|RED|VERDE|GREEN|ROSADO|PINK|GRIS|GRAY|GREY|BEIGE|PURPLE|MORADO|SILVER)\.?$/)?.[1];
    const colors: Record<string,string> = {BLACK:"Negro",NEGRO:"Negro",BLANCO:"Blanco",WHITE:"Blanco",AZUL:"Azul",BLUE:"Azul",ROJO:"Rojo",RED:"Rojo",VERDE:"Verde",GREEN:"Verde",ROSADO:"Rosado",PINK:"Rosado",GRIS:"Gris",GRAY:"Gris",GREY:"Gris",BEIGE:"Beige",PURPLE:"Morado",MORADO:"Morado",SILVER:"Plateado"};
    const localType = row.especificacionesFichaLocal.find(x=>normalize(x.name)==="TIPO DE PRODUCTO")?.value;
    const localCat = localType ? getStorefrontCategorySlug({code:"", name:localType}) : "otros";
    const titleCat = getStorefrontCategorySlug({code:"", name:row.titulo});
    const skuCat = getStorefrontCategorySlug({code:row.sku, name:row.titulo});
    const leadingName = title.replace(/^\s*\([^)]*\)\s*/, "").replace(/^SQ\s+/, "");
    const localAgreement = localCat!=="otros" && [
      ["cables",/^(?:PLA )?CABLE\b/],["cocina", /^(?:VASO|TERMO|TAZA)\b/],
      ["bolsos", /^(?:MOCHILA|MORRAL|BOLSO)\b/],["cargadores", /^CARGADOR\b/],
      ["ventiladores", /^VENTILADOR\b/],["microfonos",/^MICROFONO\b/],["radios",/^INTERCOMUNICADOR\b/],
    ].some(([cat,expression])=>cat===localCat && (expression as RegExp).test(leadingName));
    const kind = /^(DELIVERY DE MI TIENDA|COMISION TARJETA|CARGO POR VISA)(?:\b|$)/.test(leadingName) ? "Servicio o comisión"
      : /^ANTICIPO POR MERCADERIA\b/.test(leadingName) ? "Anticipo comercial"
      : /^(?:CODIGO LIBRE|PRUEBA|NO|-)$/.test(leadingName) ? "Registro provisional"
      : /ACCESORIOS VARIOS EN OFERTA/.test(title) ? "Lote genérico"
      : packing.esConjuntoERP ? "Conjunto declarado en ERP"
      : /\b(COMBO|KIT|PACK|SET)\b/.test(title.replace(/\bBATTERY PACK\b|\bSET TOP BOX\b/g,"")) ? "Posible conjunto" : "Artículo";
    const broadFamily: Record<string,string> = {"4":"Cargadores y accesorios","7":"Computación","8":"Relojes inteligentes","10":"Cargadores y accesorios",
      "12":"Cuidado personal","15":"Computación","19":"Hogar y cocina","20":"Cuidado personal","25":"Audio"};
    const toySeries = /^\(JUGT\d+\)/.test(title);
    const toyWords = /\b(?:JGT[E]?|JDTE|JUGUETE|JGO|JUEGO|DIDACTIC\w*|ROMPECABEZA\w*|BLOQUES?|BLOC|PLAY DOO?H|PICTIONARY|AJEDREZ|MONOPOL[YI]|SONAJA|SMASHERS|SMARSHERS|PETS ALIVE|BABY ALIVE|ROBO ALIVE|FISHER PRICE|HOT WHEELS|MATCHBOX|CAT PLAY|CAT VEHICULO|FIGURA|POTATO HEAD|CARA DE PAPA|PARA ARMAR|PLAY SET|SET DE (?:BELLEZA|DOCTOR|COCINA|TOCADOR|HERRAMIENTAS|PARQUEO|LIGAS|TE)|PARA TEJER|CARRITO|CARRO DE ARRASTRE|LANZADOR|LANZA DARDO|ARQUEO JUGANDO|DOLLHOUSE|TABLERO|VASOS APILABLES?|SPIDEY|TITAN HERO|KIT DE EXPLORACION|PROYECTOR PARA DIBUJO|PISTA PARA ARMAR|TABLET APRENDIZAJE|MALETIN COCINA|MALETA DE (?:BELLEZA|TE)|DISFRAZ|COCINA MUSICAL|PATITO MUSICAL|PIZARRA DE DIBUJO|JOKER SMILE)\b/;
    const toyInTitle = toySeries && toyWords.test(leadingName);
    const broad = toySeries ? "Juguetes y escolares" : row.categoriaPropuesta && skuCat==="otros" ? broadFamily[row.categoriaIdERP??""] : null;
    const primaryType = /^(?:SQ )?PARLANTE\b.*\b(?:CON|SIN) MICROFONOS?\b/.test(leadingName) ? "parlantes"
      : /^CALEFACTOR\b/.test(leadingName) ? "ventiladores"
      : /^(?:CARG(?:ADOR)?|DADO)\.? MOTO\b/.test(leadingName) && row.categoriaIdERP==="4" ? "cargadores" : null;
    const ambiguousProjectionTable = /^MESA CON PROYECTOR\b/.test(leadingName);
    const cls = ref ? (ref.hoja ?? getStorefrontCategorySlug({code:"",name:ref.tipo})) : toyInTitle ? "juguetes" : toySeries && ["juguetes","escolares"].includes(row.categoriaPropuesta??"") ? row.categoriaPropuesta : ambiguousProjectionTable ? null : primaryType ?? (localAgreement ? localCat : broad ? null : row.categoriaPropuesta);
    const category = STOREFRONT_CATEGORIES.find(c=>c[0]===cls && cls!=="otros");
    const extra = !category || /\bVASO TOMATODO\b/.test(title) ? productTypes.find(([pattern])=>pattern.test(title)) : undefined;
    const typeConflict = !extra && category && localCat!=="otros" && localCat!==cls;
    const basis = ref ? "Fabricante y modelo" : toyInTitle ? "Serie infantil y descripción del juguete" : extra || primaryType ? "Tipo explícito en título" : localAgreement ? "Título y tipo en ficha local" : !cls ? (toySeries?"Serie infantil, tipo pendiente":broad?"Familia ERP, tipo pendiente":null) : cls===titleCat ? "Título" : cls===skuCat ? "Regla por SKU" : "Categoría ERP de respaldo";
    const sourcePrefix = [packing.codigoInterno,row.titulo,row.categoriaActualERP].filter(Boolean).join(" - ")+" - ";
    const suffixFromInternalCode=row.descripcionERP.startsWith(sourcePrefix) ? normalize(row.descripcionERP.slice(sourcePrefix.length)) : "";
    const suffix = row.valorMarcaDescripcionERP || (masterNames.has(suffixFromInternalCode) ? suffixFromInternalCode : null);
    const brandSuffix = usable(suffix);
    const brandLocal = usable(row.marcaFichaLocal);
    const titleBrands = row.marcasMencionadas.map(usable).filter((b): b is string=>!!b);
    if (toySeries) {
      const toyBrands: [RegExp,string][] = [[/\bPLAY DOO?H\b/,"PLAY-DOH"],[/\bFISHER PRICE\b/,"FISHER-PRICE"],[/\bHOT WHEELS\b/,"HOT WHEELS"],[/\bSPIN MASTER\b/,"SPIN MASTER"],[/\bHASBRO\b/,"HASBRO"],[/\bCLEMENTONI\b/,"CLEMENTONI"]];
      for (const [pattern,name] of toyBrands) if(pattern.test(leadingName) && !titleBrands.some(b=>b.replace(/[ -]/g,"")===name.replace(/[ -]/g,"")))titleBrands.push(name);
    }
    const imageBrands = [...new Set(row.textoEmpaqueOCR.flatMap(s=>normalize(s).match(mentionRE)??[]))];
    const structured = [...new Set([brandSuffix,brandLocal].filter((b): b is string=>!!b))];
    const definitive = ref ? normalize(ref.marca) : usable(visual?.atributos["Marca visible en empaque"]);
    const candidates = definitive ? [definitive] : structured.length ? structured : titleBrands.length ? titleBrands : imageBrands;
    const conflicting = structured.length>1 || !!(definitive&&structured.some(s=>s!==definitive));
    const compatibility = /\b(PARA|COMPATIBLE|REEMPLAZO)\b/.test(title);
    const brand = candidates.length===1 && !conflicting && (definitive || structured.length || !compatibility && titleBrands.length===1) ? candidates[0] : null;
    const notes = [];
    const provisional = kind === "Registro provisional";
    if (provisional) notes.push("Identificar el producto antes de asignar familia o tipo");
    if (visual && ["8833","7262"].includes(row.idERP)) notes.push(visual.observacion);
    if (row.imagenERP && (idsByImage.get(row.imagenERP)?.length??0)>1) notes.push("Imagen compartida entre registros. Comprobar variante");
    if (!visual && !category && !extra && kind!=="Servicio o comisión" && kind!=="Lote genérico") notes.push("Tipo de producto pendiente");
    if (idBySku.get(row.sku)!.length>1) notes.push("Código compartido. Usar ID ERP");
    if (kind==="Lote genérico") notes.push("Identificar el contenido del lote");
    if (kind==="Servicio o comisión") notes.push("Revisar fuera del inventario de mercancías");
    if (typeConflict) notes.push("El tipo local difiere de la propuesta");
    if (basis==="Categoría ERP de respaldo") notes.push("Sólo hay respaldo de la categoría existente");
    if (conflicting || titleBrands.length>1 || (brand && titleBrands.length && !titleBrands.includes(brand))) notes.push("Contrastar las marcas");
    if (!brand && compatibility && titleBrands.length) notes.push("Comprobar si la marca indica compatibilidad");
    const imageAttributes = row.textoEmpaqueOCR.flatMap(line=>extractCatalogTechnicalAttributes(line).map(a=>({...a,evidencia:line})));
    const uniqueImageAttributes = [...new Map(imageAttributes.map(v=>[v.key+"="+v.value,v])).values()];
    const extraFacts = extraAttributes(row.titulo,row.textoEmpaqueOCR);
    if (toySeries) {
      const styles: [RegExp,string][] = [[/ROMPECABEZA/,"Rompecabezas"],[/AJEDREZ|PICTIONARY|MONOPOL[YI]|JGO (?:DE )?MESA/,"Juego de mesa"],[/BLOQUES?|MEGA BLOC/,"Bloques de construcción"],[/PLAY DOO?H|PLASTILINA/,"Modelado"],[/SONAJA/,"Sonaja"],[/SET DE (?:DOCTOR|COCINA|BELLEZA|HERRAMIENTAS)/,"Juego de imitación"]];
      for (const [pattern,style] of styles) if(pattern.test(leadingName))extraFacts.push({nombre:"Modalidad de juego",valor:style,fuente:"Título ERP",evidencia:row.titulo});
    }
    if (visual) for (const [nombre,valor] of Object.entries(visual.atributos)) extraFacts.push({nombre,valor,fuente:"Imagen revisada visualmente",evidencia:visual.observacion});
    const imageTypes = imageTypeEvidence(row.textoEmpaqueOCR);
    for (const hit of imageTypes) extraFacts.push({nombre:"Posible tipo leído en imagen",valor:hit.tipo,fuente:"Imagen OCR por revisar",evidencia:hit.evidencia});
    if (packing.segundoNombre && normalize(packing.segundoNombre)!==title) {
      extraFacts.push({nombre:"Nombre alternativo ERP",valor:packing.segundoNombre,fuente:"Segundo nombre ERP",evidencia:packing.segundoNombre});
      for(const a of extractCatalogTechnicalAttributes(packing.segundoNombre)) extraFacts.push({nombre:a.label,valor:a.value,fuente:"Segundo nombre ERP",evidencia:packing.segundoNombre});
    }
    if (colorToken) extraFacts.push({nombre:"Color en código de variante",valor:colors[colorToken],fuente:"SKU del ERP",evidencia:row.sku});
    for(const present of packing.presentaciones){
      const name=present.nombre;
      if (!name) continue;
      const box = name.match(/^\s*(CAJ[ÓO]N|CAJA|BL[IÍ]STER|PACK)\s*(?:[X×]|DE)\s*(\d{1,5})\s*(?:UND?S?\.?|PCS)?\s*$/i);
      if (box && Number(box[2])>0) extraFacts.push({nombre:"Cantidad por presentación "+box[1].toLowerCase(),valor:box[2],fuente:"Presentación ERP",evidencia:name});
    }
    return {...row,...packing,marcasMencionadas:titleBrands,valorMarcaDescripcionERP:suffix, atributosDelTexto:extractCatalogTechnicalAttributes(row.descripcionERP || row.titulo),
      atributosCandidatosOCR:uniqueImageAttributes, atributosComplementarios:extraFacts,
      familiaPropuesta: provisional ? null : visual?.familia??extra?.[1]??STOREFRONT_FAMILIES.find(f=>f[0]===category?.[2])?.[1]??broad??null,
      categoriaLegible: provisional ? null : visual?.tipo??extra?.[2]??category?.[1]??null, fundamentoCategoria:provisional ? null : visual?"Imagen revisada visualmente":basis,
      tipoRegistro:kind, disponibilidad:row.activoERP ? (row.stock>0?"Activo con stock":"Activo sin stock positivo") : (row.stock>0?"Inactivo con stock":"Inactivo sin stock positivo"),
      tipoDeclaradoLocal:localType??null, marcaCandidata:brand,
      fundamentoMarca: !brand ? null : ref ? "Fabricante y modelo" : definitive ? "Marca visible en empaque" : brandSuffix ? "Descripción ERP" : brandLocal ? "Ficha local" : "Mención en título",
      marcasLeidasEnImagen:imageBrands, modeloDeclarado:ref?.modelo??row.especificacionesFichaLocal.find(x=>normalize(x.name)==="MODELO")?.value??null,
      fuenteModeloFabricante:ref?.fuente??null, motivosRevision:notes};
  });
  await writeFile(output, JSON.stringify(enriched, null, 2), {flag:"wx",mode:0o600});
}
main().catch(e=>{console.error(e); process.exitCode=1});
