// Parse one bounded page in an isolated process. No public files or OCR transcript on disk.
import { fileURLToPath } from "node:url";
import {getDocument} from "pdfjs-dist/legacy/build/pdf.mjs";
const chunks=[];
for await(const chunk of process.stdin)chunks.push(chunk);
const data=new Uint8Array(Buffer.concat(chunks));
const task=getDocument({data,verbosity:0,disableFontFace:true,isEvalSupported:false,
  standardFontDataUrl:fileURLToPath(new URL("../node_modules/pdfjs-dist/standard_fonts",import.meta.url))+"/",
  useSystemFonts:false,maxImageSize:16000000,stopAtErrors:true});
const pdf=await task.promise;
try{
  if (pdf.numPages !== 1) throw new Error("Only one page per receipt");
  const page=await pdf.getPage(1);
  if(process.argv[2]==="text"){
    const {items}=await page.getTextContent();
    process.stdout.write(items.map(i=>i.str||"").join(" ").slice(0,24000));
  }else{
    const view=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:1700/Math.max(view.width,view.height)});
    const {createCanvas}=await import("@napi-rs/canvas");
    const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
    await page.render({canvas,canvasContext:canvas.getContext("2d"),viewport}).promise;
    process.stdout.write(canvas.toBuffer("image/png"));
  }
}finally{await task.destroy()}
