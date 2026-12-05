import { prisma } from '../src/lib/prisma';
import { socialRequest, type SocialPage } from '../src/lib/social-inbox';
import { queueState, syncQueueConversations, type QueueSource } from '../src/lib/social-advisor-queue';

let running = true;
process.on('SIGTERM',()=>{running=false;});
process.on('SIGINT',()=>{running=false;});

async function tick() {
  const state = await queueState();
  const started = new Date();
  // Overlap protects activity changes while the provider is paging the inbox.
  const since = new Date(Math.max(state.startedAt.getTime(), (state.lastSyncedAt?.getTime() || state.startedAt.getTime()) - 120000));
  let cursor:string|null = null;
  const batch:QueueSource[] = [];
  const seen = new Set<string>();
  for (let pageNumber=0;pageNumber<200;pageNumber++) {
    const params = new URLSearchParams({channel:'messenger',botCategory:'all',perPage:'50'});
    if(cursor) params.set('cursor',cursor);
    const page = await socialRequest<SocialPage<QueueSource>>(`/conversations?${params}`);
    batch.push(...page.data);
    const oldest = page.data.at(-1);
    if (!page.nextCursor || !oldest || Date.parse(oldest.lastActivityAt || oldest.createdAt)<since.getTime()) {
      await syncQueueConversations(batch);
      await prisma.$executeRaw`UPDATE "SocialAdvisorQueueState" SET "lastSyncedAt"=GREATEST(COALESCE("lastSyncedAt",${started}),${started}) WHERE channel='messenger'`;
      return;
    }
    if(seen.has(page.nextCursor)) throw new Error('Provider repeated cursor');
    seen.add(page.nextCursor);cursor=page.nextCursor;
  }
  throw new Error('Queue sync exceeded page limit; watermark preserved');
}

async function main() {
  while(running) {
    try { await tick(); } catch(e) { console.error('[advisor-queue]',e instanceof Error?e.message:'Sync failed'); }
    if(running) await new Promise(resolve=>setTimeout(resolve,5000));
  }
  await prisma.$disconnect();
}
void main();
