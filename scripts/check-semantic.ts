import { setTimeout as pause } from "node:timers/promises";
import { identities, semanticOffer } from "../src/lib/astra-catalog-retrieval";
import { semanticEnabled, semanticIndexSize, indexable } from "../src/lib/astra-semantic";
import { prisma } from "../src/lib/prisma";

async function check() {
  if (!semanticEnabled()) return console.log("Astra semantic disabled");
  const query = "Quiero ver películas en la pared";
  const rows = await identities();
  const expected = rows.filter(indexable).length;
  let indexed = 0;
  for (let i = 0; i < 20; i++) {
    indexed = await semanticIndexSize();
    if (indexed >= expected) break;
    await pause(2000);
  }
  console.log("Astra semantic indexed", indexed, "eligible", expected);
  if (indexed) {
    const hits = await semanticOffer(query, rows, 3);
    console.log("Astra semantic validated", hits.length, "projectors", hits.filter(r=>/pro[yj]ector/i.test(r.name)).length);
  }
}
void check().catch(()=>console.log("Astra semantic unavailable")).finally(()=>prisma.$disconnect());
