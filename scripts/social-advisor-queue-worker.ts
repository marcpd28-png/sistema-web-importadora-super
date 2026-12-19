import { prisma } from '../src/lib/prisma';
import { socialRequest, type SocialChannel, type SocialPage } from '../src/lib/social-inbox';
import { queueState, syncQueueConversations, type QueueSource } from '../src/lib/social-advisor-queue';
import { reconcileSocialWaits } from '../src/lib/messenger-wait';

let running = true;
process.on('SIGTERM',()=>{running=false;});
process.on('SIGINT',()=>{running=false;});

async function tick(channel: SocialChannel) {
  const state = await queueState(channel);
  const started = new Date();
  // Overlap protects activity changes while the provider is paging the inbox.
  const since = new Date(Math.max(state.startedAt.getTime(), (state.lastSyncedAt?.getTime() || state.startedAt.getTime()) - 120000));
  let cursor:string|null = null;
  const batch:QueueSource[] = [];
  const seen = new Set<string>();
  for (let pageNumber=0;pageNumber<200;pageNumber++) {
    const params = new URLSearchParams({channel,botCategory:'all',perPage:'50'});
    if(cursor) params.set('cursor',cursor);
    const page = await socialRequest<SocialPage<QueueSource>>(`/conversations?${params}`);
    // TikTok has no rotation ordering constraint. Commit its historical
    // backlog one page at a time instead of holding a long transaction.
    if (channel === 'tiktok') await syncQueueConversations(page.data, channel);
    else batch.push(...page.data);
    const oldest = page.data.at(-1);
    if (!page.nextCursor || !oldest || Date.parse(oldest.lastActivityAt || oldest.createdAt)<since.getTime()) {
      if (channel === 'messenger') await syncQueueConversations(batch, channel);
      await prisma.$executeRaw`UPDATE "SocialAdvisorQueueState" SET "lastSyncedAt"=GREATEST(COALESCE("lastSyncedAt",${started}),${started}) WHERE channel=${channel}`;
      return;
    }
    if(seen.has(page.nextCursor)) throw new Error('Provider repeated cursor');
    seen.add(page.nextCursor);cursor=page.nextCursor;
  }
  throw new Error('Queue sync exceeded page limit; watermark preserved');
}

// Keep history lookups independent of the five-second assignment loop.
async function checkWaits(channel: SocialChannel) {
  let cursor = '';
  while (running) {
    try {
      const batch = await reconcileSocialWaits(channel, cursor, 5);
      cursor = batch.next;
      if (batch.failed) console.warn('[advisor-queue] Wait history unavailable for', batch.failed, 'chats');
    } catch { console.error('[advisor-queue] Could not check wait times'); }
    if (running) await new Promise(resolve => setTimeout(resolve, cursor ? 1000 : 5000));
  }
}

async function syncChannel(channel: SocialChannel) {
  while(running) {
    try { await tick(channel); } catch(e) { console.error('[advisor-queue]',channel,e instanceof Error?e.message:'Sync failed'); }
    if(running) await new Promise(resolve=>setTimeout(resolve,5000));
  }
}

async function main() {
  await Promise.all([syncChannel('messenger'), checkWaits('messenger'), syncChannel('tiktok'), checkWaits('tiktok')]);
  await prisma.$disconnect();
}
void main();
