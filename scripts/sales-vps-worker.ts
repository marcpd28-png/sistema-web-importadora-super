import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { writeFileSync, renameSync } from "node:fs";
import { confirmedSales } from "../src/lib/confirmed-sale";
import { prisma } from "../src/lib/prisma";
import { salesBridge } from "../src/lib/sales-vps-socket";
import { demo,prepareOrder } from "./sales-vps-files";

const base="/var/lib/super-ventas-feed";
if(process.env.STATE_DIRECTORY!==base) throw Error("Run via systemd");
// The web app targets Node 20 typings. The isolated worker runs Node 22+.
const { DatabaseSync }=createRequire(process.cwd()+"/package.json")("node:sqlite");
const db=new DatabaseSync(base+"/queue.sqlite");
db.exec("PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS queue (id TEXT PRIMARY KEY, number TEXT, at INTEGER, status TEXT, tries INTEGER, next INTEGER); CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY, at INTEGER)");
const report=()=>{
  const counts=db.prepare("SELECT status, count(*) AS count FROM queue GROUP BY status").all();
  const review=db.prepare("SELECT number,status FROM queue WHERE status IN ('review','sending_pdf','sending_proof') ORDER BY at DESC LIMIT 20").all();
  writeFileSync(base+"/status.tmp",JSON.stringify({updated:Date.now(),counts,review}),{mode:0o600});
  renameSync(base+"/status.tmp",base+"/status.json");
};
async function discover(since:number){
  const now=new Date();
  const last=Number(db.prepare("SELECT at FROM cursor WHERE id=1").get()?.at||since);
  // Re-scan an overlap for late commits. A unique order ID survives concurrent or repeated confirmations.
  const low=Math.max(since,last-3600000);
  let after="";
  for(;;){
    const rows=await prisma.astraSale.findMany({
      where:{...confirmedSales(now),confirmedAt:{gt:new Date(low),lte:now},orderId:{gt:after}},
      select:{orderId:true,confirmedAt:true,order:{select:{orderNumber:true}}},
      orderBy:{orderId:"asc"},take:100});
    for(const row of rows){
      db.prepare("INSERT OR IGNORE INTO queue VALUES (?,?,?,'waiting',0,0)").run(row.orderId,row.order.orderNumber,+row.confirmedAt!);
      after=row.orderId;
    }
    if(rows.length<100)break;
  }
  db.prepare("INSERT OR REPLACE INTO cursor VALUES(1,?)").run(+now);
}
async function tick(){
  const state=await salesBridge({action:"status"});
  if(state.since) await discover(state.since);
  report();
  if(state.paused || state.busy || state.status!=="online")return;
  if(state.test==="pending"){
    await salesBridge({action:"deliver",...await demo()},150000);
    return;
  }
  if(!state.since || state.test!=="sent")return;
  const rows=db.prepare("SELECT id, at, tries FROM queue WHERE status='waiting' AND next<=? ORDER BY at LIMIT 10").all(Date.now());
  for(const row of rows){
    const id=String(row.id);
    let status="waiting";
    let tries=Number(row.tries);
    try{
      const packet=await prepareOrder(id,Number(row.at));
      if(!packet) status="review";
      else {
        const {result}=await salesBridge({action:"deliver",...packet},150000);
        if(result==="wait")return;
        status=result==="sent" || result==="sending_pdf" || result==="sending_proof"?result:"review";
      }
    }catch{
      if(++tries>=9)status="review";
    }
    db.prepare("UPDATE queue SET status=?,tries=?,next=? WHERE id=?").run(status,tries,Date.now()+Math.min(900000,15000*2**tries),id);
    report();
  }
}
async function run(){
  for(;;){
    try{await tick();}catch{console.warn("Sales cycle unavailable");}
    await sleep(15000);
  }
}
void run();
