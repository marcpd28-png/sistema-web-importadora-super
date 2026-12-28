import { PrismaClient } from "@prisma/client";
import { channels, defaults, policySchema } from "../src/lib/astra-policy";
import { learningEnabled } from "../src/lib/astra-learning";
import { listVisualReferences, ownViews, visualOrigin } from "../src/lib/product-ad-references";

const db=new PrismaClient({log:[]});
const authorId="deploy:astra-product-views-v1";

async function run(){
  const mode=process.argv[2];
  if(mode!=="activate-once" && mode!=="status")throw Error("mode");
  // Keep earlier revisions for recovery. Don't overwrite subsequent operator
  // choices, restore an inactive bot, or change unrelated policy fields.
  if(mode==="activate-once")await db.$transaction(async tx=>{
    for(const channel of channels){
      const latest=await tx.astraPolicy.findFirst({where:{channel},orderBy:{revision:"desc"}});
      const config=policySchema.parse(latest?.config??defaults);
      if(config.multipleViews!==undefined || await tx.astraPolicy.findFirst({where:{channel,authorId},select:{revision:true}}))continue;
      await tx.astraPolicy.create({data:{
        channel,revision:(latest?.revision??0)+1,authorId,config:{...config,multipleViews:true},
      }});
    }
  },{isolationLevel:"Serializable"});

  const live=process.env.SUPER_BOT_LIVE_AI_ENABLED==="true" && !!process.env.OPENAI_API_KEY?.trim();
  console.log("Astra views | visual service configured="+live);
  for(const channel of channels){
    const latest=await db.astraPolicy.findFirst({where:{channel},orderBy:{revision:"desc"}});
    const config=policySchema.parse(latest?.config??defaults);
    const control=await db.astraDeliveryChannel.findUnique({where:{channel}});
    const ready=learningEnabled(config,true) && config.catalog!=="advisor";
    console.log("Astra views | "+channel+" revision="+(latest?.revision??0)+" multipleViews="+(config.multipleViews===true)+
      " policyReady="+ready+" delivery="+!!control?.enabledFrom);
  }
  const refs=(await listVisualReferences(true)).filter(r=>r.productId && visualOrigin(r)==="Foto propia");
  const codes=[...new Set(["O802","O1009",...refs.map(r=>r.code)])];
  const products=await db.product.findMany({where:{code:{in:codes}},select:{id:true,code:true}});
  const groups=new Map<string,typeof refs>();
  for(const ref of refs) {
    const group=groups.get(ref.code)??[];
    group.push(ref);
    groups.set(ref.code,group);
  }
  const counts=new Map(products.map(row=>[row.code,ownViews(groups.get(row.code)??[],row).length]));
  console.log("Astra views | approved pairs="+[...counts.values()].filter(n=>n===2).length+
    " O802="+(counts.get("O802")??0)+" O1009="+(counts.get("O1009")??0));
}

run().catch(()=>{
  console.error("Astra views | Unable to apply or verify configuration. Check the current policy and reference library.");
  process.exitCode=1;
}).finally(()=>db.$disconnect());
