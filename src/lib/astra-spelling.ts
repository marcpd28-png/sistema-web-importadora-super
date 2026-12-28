// Apply only to an interpretation copy. The original turn, payment commands,
// model numbers, order references and the evidence digest are never rewritten.
const variants: Record<string, string> = {
  quiero: "kiero kero qiero qero qro kiro kioero querio qurio quiro quierro quieroo qiuero",
  quisiera: "kisiera kiciera quiciera kisira quisira quisirra qusiera quiziera",
  necesito: "necwsito nesecito nesesito nececito necesiro necsito necesitoo",
  comprar: "conprar comprr comrpar",
  medio: "mwdio mediiio meido",
  pedido: "peddo pediod peiddo",
  interesan: "interezan",
  interesa: "intereza intersa",
  tienes: "tines tieness",
  tienen: "tinen tienn tienem tieenn tienenm teinen tenien",
  cuanto: "kuanto cuantoz cuamto cunto cuato cunato knto cnto qnto cuantoe",
  cuesta: "kuesta cuessta cuetsa",
  cuestan: "kuestan",
  esta: "sta",
  estan: "stan",
  precio: "presio preccio precion prcio preio prico precjo prescio presiyo preico precioo",
  precios: "presios prescios prcios precos preicos presioz precioz",
  mayor: "mayorr mallor mayro myor",
  mayorista: "mayorsta mayorisra mayorirta mayoritaa",
  unidad: "undidad unidd unida umidad",
  unidades: "unidaddes unidaes unidases undades uniddes",
  disponible: "disponble disponivle disponibel",
  disponibilidad: "disponivilidad disponiblidad",
  stock: "stoc stok stck stockk stook",
  informacion: "infomacion informasion imformacion informacon",
  mandame: "mandme madname mandmae mandamee",
  pasame: "pasme pasaem pazame",
  puedes: "pueds pudes",
  catalogo: "ktalogo ctalgo cataogo ktaologo katalogo catlogo catalogoo catalogu",
  incluye: "inclulle inclue inkluye incliye inclye inlcuye incluie incluy incuye inclluye",
  accesorios: "accesoriso ascesorios acesorios",
  viene: "biene vienee",
  fotos: "foots fotso fotoss",
  imagenes: "imajenes imageness imgenes",
  envio: "enbio embio emvio envioo envo",
  envios: "enbios embios emvios envioz envioss enviios",
  envian: "enbian embian emvian",
  enviame: "enbiame embiame emviame envieme",
  provincia: "provinsia probincia provinca",
  provincias: "provinsias probincias provincas",
  hacen: "asen acen hasen",
  costo: "cosot csto",
  costos: "cosots costso",
  recojo: "recogo rekojo recojoo reocjo recoj recoho",
  recoger: "recojer",
  delivery: "delibery deliveri deliberri delvery delivry",
  tienda: "tiendaa teinda tinda tiends tiendqa",
  direccion: "direcion direcsion direcionn",
  ubicacion: "ubicason ubicasion ubicaion",
  horario: "orario horairo",
  queda: "keda qeda",
  donde: "dnd dnde dondee",
  opcion: "opcionn opsion opccion",
  primero: "primreo pirmero primro",
  segundo: "segndo segudno seguno",
  agrega: "agreaga agerga agrege",
  asesor: "acesor ascesor",
  asesora: "acesora ascesora",
  cotizacion: "cotisacion cotizasion cotizacin cotizacionn",
  cajon: "kajon cajonn cajom",
  cajones: "kajones",
  caja: "kaja",
  cajas: "kajas",
  ventilador: "bentilador eventilador vemtilador ventlador ventiladr ventildor ventiador ventiladro vetilador",
  ventiladores: "bentiladores eventiladores vemtiladores ventladores ventiadores vetiladores ventiladorez",
  parlante: "partante parlnte parlnt parlate",
  parlantes: "partantes parlntes parlates parlantez",
  tablet: "tabled tabblet tabet tablert tablte tablett tablt",
  tablets: "tabletsz tableds",
  laptop: "lapto laptp laptpo",
  televisor: "telebisor televsor",
  audifonos: "audifonz audifonoz audiifonos audifnos audiphonos",
  proyector: "proyetor proyctor prollector",
  celular: "selular",
  celulares: "selulares",
  aspiradora: "aspiradra aspradora",
  licuadora: "likuadora licuadroa",
  teclado: "teklado",
  bluetooth: "blutut bluetoo bluetooh blutu",
  inalambrico: "inalamvrico inalamrico inalabrico",
  cargador: "cargdor cargadro",
  camara: "kamara camra camraa camraaa",
  camaras: "kamaras camras",
  microfono: "microfno mikrofono",
};
const fixes = new Map<string, string>();
for (const [term, misspellings] of Object.entries(variants)) {
  for (const word of misspellings.split(" ")) if (word !== term) fixes.set(word, term);
}

// A single missing internal letter, key bounce or adjacent transposition in a
// long product word. Omit collisions and never use this for brands or verbs.
const products =
  "ventilador parlante audifono aspiradora impresora proyector televisor licuadora cargador hervidor adaptador taladro linterna freidora cafetera batidora microfono juguete masajeador protector repetidor lampara auricular purificador humidificador teclado estabilizador procesador lavadora aspirador scooter refrigerador computadora".split(
    " ",
  );
const vocabulary = new Set(products.flatMap((p) => [p, p + (p.endsWith("r") && p !== "scooter" ? "es" : "s")]));
const edits = new Map<string, string | null>();
for (const term of vocabulary) {
  for (let i = 1; i < term.length - 1; i++) {
    const left = term.slice(0, i),
      right = term.slice(i + 1);
    for (const typo of [
      left + right,
      left + term[i] + term[i] + right,
      left + term[i + 1] + term[i] + right.slice(1),
    ]) {
      if (typo.length < 6 || vocabulary.has(typo)) continue;
      edits.set(typo, edits.has(typo) && edits.get(typo) !== term ? null : term);
    }
  }
}

export function customerSpelling(raw: string) {
  if (!raw || raw.length > 1800 || /https?:|www\.|@|\d{8,}/i.test(raw)) return raw;
  const corrected = raw.replace(/[\p{L}\d_]+(?:[.-][\p{L}\d_]+)*/gu, (token, index) => {
    if (!/^[a-z]{3,25}$/i.test(token) || raw[index - 1] === "#") return token;
    const key = token.toLowerCase();
    return fixes.get(key) ?? edits.get(key) ?? token;
  });
  return corrected
    .replace(/\b(?:xfavor|xfavorcito|xfav|xfi|xfa|porfabor|porfavo|porfavor|porfis)\b/gi, "por favor")
    .replace(/\bqprecio\b/gi, "que precio")
    .replace(/\b(?:ke|q)\s+(?=incluye|trae|viene|precio|cuesta|tienen|modelos|horario|accesorios)/gi, "que ")
    .replace(/\b(?:kto|qto)\s+(?=cuesta|estan?|sale|vale)/gi, "cuanto ")
    .replace(
      /\b(?:d|de)\s+(?=techo|pared|pedestal|mesa|piso|mano|pie|ventilador|parlante|audifono|productos)/gi,
      "de ",
    )
    .replace(/\b(?:x\s*|al\s+|por\s*)mayor\b/gi, "por mayor")
    .replace(/\b(?:x\s*|por\s*)menor\b/gi, "por menor")
    .replace(/\b(?:x|por)(?=cajon(?:es)?\b|cajas?\b)/gi, "por ")
    .replace(/\btables(?=\s+(?:infantiles|para ni[nñ]os|kids|de \d+ pulgadas)\b)/gi, "tablets");
}
