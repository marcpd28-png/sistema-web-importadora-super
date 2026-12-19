import { loadEnvConfig } from "@next/env";
import { readFile, writeFile } from "node:fs/promises";
import { FacturadorClient } from "@/lib/facturador/client";

loadEnvConfig(process.cwd());
type Source = Record<string,unknown>;
type Page = {data:Source[];meta:{last_page:number;total:number}};
const literal=(s:unknown)=>typeof s==="string" || typeof s==="number" ? String(s).trim() : null;
async function main(){
  const [inventory,target]=process.argv.slice(2);
  const catalog: {idERP:string; sku:string; titulo:string}[]=JSON.parse(await readFile(inventory,"utf8"));
  const client=new FacturadorClient();
  const seen=new Map<string,Source>();
  let page=1,last=1;
  do {
    const result:Page=await client.request("/items/records",{query:{page,per_page:500}});
    if(result.meta.total!==catalog.length)throw Error("Inventario cambiado durante la conciliación.");
    last=result.meta.last_page;
    for(const row of result.data){
      const id=String(row.id);
      if(seen.has(id))throw Error("ID repetido "+id);
      seen.set(id,row);
    }
    if(++page<=last)await new Promise(r=>setTimeout(r,500));
  }while(page<=last);
  const mapped=catalog.map(r=>{
    const row=seen.get(r.idERP);
    if(!row || (literal(row.item_code)||literal(row.internal_id)||literal(row.id))!==r.sku)throw Error("Conciliar nuevamente ID "+r.idERP);
    const packaging=(Array.isArray(row.item_unit_types)?row.item_unit_types:[]).map((u:Source)=>({
      nombre:literal(u.description),unidad:literal(u.unit_type_id),cantidadERP:literal(u.quantity_unit)
    }));
    return {idERP:r.idERP,codigoInterno:literal(row.internal_id),codigoArticulo:literal(row.item_code),codigoBarras:literal(row.barcode),
      segundoNombre:literal(row.second_name),unidad:literal(row.unit_type_description),presentaciones:packaging,
      esConjuntoERP:row.is_set===true || row.is_set===1 || row.is_set==="1",codigoPadre:literal(row.parent_internal_id)};
  });
  await writeFile(target,JSON.stringify(mapped,null,2),{flag:"wx",mode:0o600});
  console.log(mapped.length,"presentaciones conciliadas por ID ERP");
}
main().catch(e=>{console.error(e);process.exitCode=1});
