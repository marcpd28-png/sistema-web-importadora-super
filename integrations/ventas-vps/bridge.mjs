import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { unlinkSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { makeWASocket, useSqliteAuthState as openSession, generateMessageIDV2, jidNormalizedUser, DisconnectReason } from "@whiskeysockets/baileys";
import pino from "pino";
import { destination, accepted, journal, groupName } from "./delivery.mjs";

process.umask(0o077);
const base = process.env.STATE_DIRECTORY;
const socketPath = process.env.RUNTIME_DIRECTORY + "/bridge.sock";
if (!base || !socketPath.startsWith("/run/")) throw Error("Service directories required");
const db = new DatabaseSync(base+"/delivery.sqlite");
const jobs = journal(db);
db.exec("CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
const get = k => db.prepare("SELECT value FROM config WHERE key=?").get(k)?.value;
const set = (k,v) => db.prepare("INSERT OR REPLACE INTO config VALUES(?,?)").run(k,String(v));
const sample="demo-v1";
let status="offline", qr="", socket, pairingUntil=0, busy=false, starting=false;
let tries=0;
function crash(){ process.exit(1); }
process.on("uncaughtException",crash);
process.on("unhandledRejection",crash);

async function connect(){
  if(starting || socket) return;
  starting=true;
  status="connecting";
  const auth = await openSession({dbPath:base+"/account-"+(get("generation")||"1")+".sqlite",driver:"node:sqlite"});
  if(!auth.state.creds.me && pairingUntil<Date.now()){
    status="offline"; starting=false; auth.close(); return;
  }
  const current=makeWASocket({
    auth:auth.state, logger:pino({level:"silent"}), markOnlineOnConnect:false,
    syncFullHistory:false, shouldSyncHistoryMessage:()=>false,
    defaultQueryTimeoutMs:30000, connectTimeoutMs:30000,
    browser:["Ubuntu","Chrome","124.0.0"], getMessage:async()=>undefined
  });
  socket=current;
  starting=false;
  current.ev.on("creds.update",auth.saveCreds);
  current.ev.on("connection.update", async event=>{
    if(socket!==current) return;
    if(event.qr){
      if(pairingUntil<Date.now()){current.end(undefined);return;}
      status="qr"; qr=event.qr;
    }
    if(event.connection==="open"){
      qr=""; status="checking"; tries=0;
      await auth.saveCreds();
      await verify(current);
    }
    if(event.connection==="close"){
      const code=event.lastDisconnect?.error?.output?.statusCode;
      socket=undefined;qr="";status="offline";
      await sleep(500);
      auth.close();
      if(code===DisconnectReason.loggedOut || code===DisconnectReason.badSession){
        set("generation",Number(get("generation")||"1")+1); pairingUntil=0; return;
      }
      if(code===DisconnectReason.connectionReplaced) return;
      await sleep(code===DisconnectReason.restartRequired ? 500 : Math.min(60000,3000*2**Math.min(tries++,5)));
      await connect();
    }
  });
}

async function verify(current){
  const account=jidNormalizedUser(current.user?.id);
  if(!account || (get("account") && get("account")!==account)){status="account";return false;}
  try{
    const groups=await current.groupFetchAllParticipating();
    if(socket!==current) return false;
    const id=destination(groups,get("group"));
    if(!id){status="group";return false;}
    if(!get("group")){
      set("account",account);set("group",id);
    }
    status="online";return true;
  }catch{ if(socket===current) status="checking";return false; }
}
setInterval(()=>{
  if(status==="qr" && Date.now()>pairingUntil){qr="";socket?.end(undefined);}
  if(socket && ["checking","group"].includes(status) && !busy) void verify(socket);
},30000);

function view(){
  return {status,group:groupName,paused:get("paused")==="1",since:Number(get("since")||0),
    test:jobs.read(sample)||"pending",busy,
    last:db.prepare("SELECT state,modified FROM dispatch ORDER BY modified DESC LIMIT 1").get()};
}
function parseFiles(data){
  if(!Array.isArray(data.files)||data.files.length!==2||typeof data.text!=="string"||!data.text.trim()||data.text.length>6000) throw Error();
  return data.files.map(({name,mime,data:encoded},i)=>{
    if(!/^[\w.-]{1,128}$/.test(name)) throw Error();
    const bytes=Buffer.from(encoded,"base64");
    if(!bytes.length || bytes.length>12582912) throw Error();
    const pdf=mime==="application/pdf" && bytes.subarray(0,5).toString()==="%PDF-";
    if(!pdf && (!i || !["image/jpeg","image/png"].includes(mime))) throw Error();
    return {...(pdf?{document:bytes}:{image:bytes}),mimetype:mime,fileName:name,
      caption:i?data.proofLabel:data.text};
  });
}
async function route({action,user,id,...data}){
  if(action==="status")return {...view(),managed:!!user && get("owner")===user};
  if(action==="pair" && user){
    if(get("owner") && get("owner")!==user) return {denied:true};
    set("owner",user);
    if(!socket){
      pairingUntil=Date.now()+240000;
      void connect();
    }
    return {...view(),managed:true};
  }
  if(action==="qr" && user && get("owner")===user) return {...view(),managed:true,qr:status==="qr"?qr:""};
  if(["pause","resume"].includes(action) && user===get("owner") && user){
    set("paused",action==="pause"?"1":"0");
    return {...view(),managed:true};
  }
  if(action!=="deliver" || !/^(demo-v1|order:[\w-]{1,160})$/.test(id)) throw Error();
  if(jobs.read(id)) return {result:jobs.read(id)};
  if(busy || !socket || status!=="online" || get("paused")==="1") return {result:"wait"};
  if(id!==sample && (jobs.read(sample)!=="sent" || !get("since") || !(data.at>Number(get("since"))))) throw Error();
  const files=parseFiles(data);
  busy=true;
  const current=socket;
  try{
    if(!await verify(current) || get("paused")==="1")return {result:"wait"};
    const jid=get("group");
    const result=await jobs.deliver(id,files,async file=>{
      if(socket!==current || status!=="online" || get("paused")==="1") return false;
      return accepted(current,jid,file,generateMessageIDV2(current.user.id));
    });
    if(id===sample && result==="sent" && !get("since"))set("since",Date.now());
    return {result};
  }finally{busy=false;}
}
try{unlinkSync(socketPath);}catch(e){if(e.code!=="ENOENT")throw e;}
createServer(async(req,res)=>{
  try{
    if(req.method!=="POST"||req.url!=="/"||Number(req.headers["content-length"])>36*1024*1024)throw Error();
    const chunks=[];let size=0;
    for await(const c of req){size+=c.length;if(size>36*1024*1024) throw Error();chunks.push(c);}
    const answer=await route(JSON.parse(Buffer.concat(chunks).toString()));
    res.end(JSON.stringify(answer));
  }catch{res.writeHead(400);res.end("{}");}
}).listen(socketPath);
if(jobs.read(sample)==="sent" && !get("since"))set("since",Date.now());
if(get("owner")) void connect();
