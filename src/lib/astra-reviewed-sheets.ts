import {createHash} from "node:crypto";
import {words} from "./astra-policy";
import type {ShopAssistantProductCard as Card} from "./shop-assistant-types";

// Reviewed images only. Never use the album position, a pictured price or a fuzzy match as identity.
export const sheets = {
  logic: {label:"kit Logic G1L",question:"¿Buscas el kit Logic G1L completo o solo el mando o los audífonos?",code:"",match:"",note:""},
  thermos: {label:"termo y tazas",question:"¿Te sirve un termo con dos tazas de otro diseño?",code:"L241",match:"termo con diseno y juego de dos tazas",note:"Alternativa al JD-2557"},
  collage: {label:"varios artículos",question:"Veo varios artículos. ¿Cuál quieres cotizar? Envíame un recorte del que te interesa.",code:"",match:"",note:""},
  speaker: {label:"soporte con parlante",question:"¿Te interesa otro soporte con parlante?",code:"N1368",match:"soporte con parlante cod wys 2301bt",note:"exact"},
  screens: {label:"extensor de pantalla",question:"¿Necesitas tres pantallas de 16 pulgadas o te sirven dos de 14?",code:"PC401",match:"2 pantallas de 14",note:"Alternativa con dos pantallas de 14″ en lugar de tres de 16″"},
  printer: {label:"impresora A4",question:"No tengo confirmada la POS-A401S. ¿Necesitas que imprima en A4 y sea portátil?",code:"",match:"",note:""},
  blackview: {label:"extensor SCM8",question:"¿Te interesa otro extensor de pantalla?",code:"O970",match:"blackview extensor screen grey black scm8",note:"exact"},
  dryer: {label:"secador de calzado",question:"¿Necesitas que el secador tenga luz UV?",code:"N445",match:"secador de zapatilla electrico",note:"Alternativa sin función UV confirmada"},
  console: {label:"consola X2",question:"¿Necesitas la versión GD10 o te sirve otra consola?",code:"N156",match:"x2 3d games",note:"Alternativa X2, versión GD10 sin confirmar"},
  wifi: {label:"adaptador USB",question:"¿Necesitas WiFi y Bluetooth en el mismo adaptador?",code:"N1573",match:"adaptador usb wifi lk 600m",note:"Alternativa WiFi, Bluetooth sin confirmar"},
  square: {label:"reloj cuadrado",question:"¿Necesitas contestar desde el reloj o solo recibir avisos?",code:"N1337",match:"smartwatch hk 11 ultra3",note:"Alternativa con avisos de llamadas, sin confirmar que permita contestar"},
  laptop: {label:"MacBook",question:"¿Qué modelo y capacidad de MacBook buscas?",code:"O1123-INDIGO",match:"macbook neo apple 8gb 256gb",note:"Alternativa en color índigo, modelo de la foto por confirmar"},
  keyboard: {label:"teclado y mouse",question:"¿Necesitas Bluetooth o te sirve una conexión de 2,4 GHz?",code:"PC350-BLACK",match:"wt801 teclado mouse",note:"Alternativa de 2,4 GHz, Bluetooth sin confirmar"},
  stand: {label:"cable CA611",question:"¿Quieres otro cable de tipo C a C con soporte?",code:"CB08",match:"soporte de celular 2 en 1 usb tipo c a c",note:"Alternativa al CA611 con otro soporte"},
  buds: {label:"audífonos o funda",question:"¿Buscas los audífonos o solo la funda del estuche?",code:"",match:"",note:""},
  fold: {label:"cable CA605",question:"¿Te sirve otro cable de tipo C a C con soporte plegable?",code:"CA634",match:"c a c con soporte plegable",note:"Alternativa al código CA605"},
  cooler: {label:"cooler para celular",question:"¿Qué modelo de celular tienes para revisar el cooler?",code:"N2017",match:"n09 cooler para celular",note:"Alternativa con doble ventilador, modelo de la foto por confirmar"},
  supplement: {label:"suplemento",question:"No encuentro una ficha de ese suplemento para cotizarlo. ¿Buscas algún otro producto?",code:"",match:"",note:""},
  stick: {label:"Game Stick",question:"¿Buscas una consola HDMI con dos mandos?",code:"N88",match:"m8 color verde lite gamepad",note:"Alternativa M8 Lite, modelo de la foto por confirmar"},
  seal: {label:"base del envase",question:"Solo veo la base del envase. ¿Puedes mostrarme la etiqueta frontal con el nombre?",code:"",match:"",note:""},
} as const;
export type SheetKey=keyof typeof sheets;
const references=new Map<string,SheetKey|"watch"|"gimbal">([
  ["04f66dc49356a7ee55919348591414e5d448537a316bb4c494657b1820bb8bab","supplement"],
  ["4ed56bc46e255e89f83bb2cc003aad117495e82801787944cb3694dec9491e45","blackview"],
  ["545ef9b5b4590afeb2f8fc3a98dae200651dc17dfd9ecbfc455efc3deceada82","fold"],
  ["569de74f55b7cd92219fb9c09719f559f175a85a1f85bf4a16817900f2e4c7cf","stand"],
  ["661e42b3a5c6fc2e226822df9ff1d45129f1999e156e8f2da05df56c71d2f172","printer"],
  ["6bacaf0cac87b237c5cf5265df43e3cd13eb104395b4af6f5154a7909bb4479b","speaker"],
  ["6cf40ec0865f6b14ea86cd23b06a0c3a70ca13cac73723a0a38b1ba34d7cdbcb","cooler"],
  ["6dcd77797e272808009cb1c68957cdd9d4206b4ead1d8468c6baf500995f7ed8","thermos"],
  ["71feb9793efc3c22b42ccb905dbe8c4fdc40e22f3e5fc3f2bd5c1fe677f96da7","laptop"],
  ["7c9f13d54c9d2264650b985084659b80a1d1a81d05fccc558f9dbf7189756d18","logic"],
  ["86b6f841b0a17e081ac76569934f42be4374607d623462e9b339a3f405a93b3b","square"],
  ["9a33216b251acbd1660d527351a8bf458ae89bf6d1cb456107527e34e06a8bf8","buds"],
  ["9ac202216b214da4f942b7af90e2de35614080c65af69e93c881bfbfedf2112b","supplement"],
  ["b0b851a19384e881d3fb87d5dad5757e928ee81789f37e1d2663c754492b5ab2","wifi"],
  ["b2fd867f089eddb08ecc87267eebdb3e5c35f481d381eea911d4be093cfa3575","gimbal"],
  ["b36760f566150b4acf87157c006ae7508ecfcb6511db312837d5477dbf1aae38","watch"],
  ["c88ebc2504c4ca9445d1264ae9bea2a7cc622d8436d925223fb911fc5c6fe212","dryer"],
  ["cc55f80e2fdfba8610ce607ca439236bc2a01aef8f000b276a8295adee7f2a41","logic"],
  ["cf15a122fdb5bc7e87031bfb63cf5e5178d3255b5fc34d302d3047014d5c09ef","seal"],
  ["d0b4b7b6e341b179d603456d33125cace14fb24740e343fb8cca988121fda4d1","stick"],
  ["d2b40a32c572e74aa5f366a2df3e215091d8645919b6c51026b1962257b1dd71","console"],
  ["dd71dac9008abcd1698d7e2c0ae3da487f894af9055674fd20a68d8e2439002c","keyboard"],
  ["f725114569ed8b2137d962a8c8f28aab1deb10bb160e7baaff8f7dcc46e6c394","screens"],
  ["fb9f5b0da27157e203da9d63400561162e1a36970f884b32b28dc73ae52fee71","collage"],
]);
export function reviewedSheet(bytes:Buffer){
  return references.get(createHash("sha256").update(bytes).digest("hex"));
}
export function sheetFor(key:string){
  return Object.hasOwn(sheets,key)?sheets[key as SheetKey]:undefined;
}
export function matchesSheet(key:string,c:Card){
  const sheet=sheetFor(key);
  if(!sheet?.code || !c.id || c.code!==sheet.code || c.artwork?.conflict ||
    !(c.stockUnits>0 && c.unitPriceValue>1) || /[\r\n]|https?:|www\./i.test(c.name))return false;
  const spec=words(c.technicalSpecs||"");
  if(key==="square" && !spec.includes("notificaciones llamadas"))return false;
  if(key==="keyboard" && !spec.includes("2 4 ghz"))return false;
  if(key==="cooler" && !spec.includes("doble cooler"))return false;
  return words(c.name).includes(sheet.match);
}
export function sheetField(field:"code"|"question"|"label"){
  return Object.fromEntries(Object.entries(sheets).map(([key,value])=>[key,value[field]])) as Record<SheetKey,string>;
}
