import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';

async function main() {
  const target = new URL(process.env.DATABASE_URL!);
  assert.equal(target.hostname, "127.0.0.1");
  const schema = `messenger_queue_test_${Date.now()}`;
  assert.match(schema,/^messenger_queue_test_\d+$/);
  const admin = new PrismaClient();
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set('schema',schema); process.env.DATABASE_URL=url.toString();
  const { prisma } = await import('../src/lib/prisma');
  try {
    await prisma.$executeRawUnsafe(`CREATE TYPE "UserRole" AS ENUM ('ADMIN','ASESOR','USERSHOP','PROMOTOR')`);
    await prisma.$executeRawUnsafe(`CREATE TABLE "User" (id TEXT PRIMARY KEY,email TEXT,name TEXT,role "UserRole","createdAt" TIMESTAMPTZ)`);
    for (const migration of ['20261204193000_social_advisor_queue', '20261218150000_messenger_needs_reply', '20261218154000_messenger_wait_time']) {
      const sql = await readFile(`prisma/migrations/${migration}/migration.sql`, 'utf8');
      for(const statement of sql.split(';').filter(s=>s.trim())) await prisma.$executeRawUnsafe(statement);
    }
    const base = target.searchParams.get("schema") || "public";
    assert.match(base, /^[a-zA-Z0-9_]+$/);
    for (const table of ["AdvisorTool","AstraHandoff","AstraSale","Order","OrderItem","AstraProof"])
      await prisma.$executeRawUnsafe(`CREATE TABLE "${table}" (LIKE "${base}"."${table}" INCLUDING ALL)`);
    await prisma.$executeRawUnsafe(`CREATE TYPE "OrderStatus" AS ENUM ('PENDING','PAID','FAILED','CANCELED','SHIPPED','DELIVERED')`);
    await prisma.$executeRawUnsafe(`ALTER TABLE "Order" ALTER COLUMN status DROP DEFAULT, ALTER COLUMN status TYPE "OrderStatus" USING status::text::"OrderStatus"`);
    await prisma.$executeRawUnsafe(`INSERT INTO "User" VALUES ('c','candy@importadora.com','Candy','ASESOR','2020-01-01'),('k','kimberlin@importadora.com','Kimberlin','ASESOR','2020-01-01'),('g','geydy@importadora.com','Geydy','ASESOR','2020-01-01')`);
    await prisma.$executeRaw`UPDATE "SocialAdvisorQueueState" SET "startedAt"='2026-12-04T00:00:00Z' WHERE channel='messenger'`;
    const q = await import('../src/lib/social-advisor-queue');
    const make = (n:number,createdAt='2026-12-05T00:00:00Z') => ({id:String(n),createdAt,lastActivityAt:createdAt,botEnabled:true,contact:{fullName:`Test ${n}`},contactInboxes:[{id:'1',inboxId:'2',channel:'messenger',lastIncomingMessageAt:createdAt,inbox:{name:'Test'}}]});
    const batch = Array.from({length:10},(_,i)=>make(i+1));
    await Promise.all([q.syncQueueConversations([...batch].reverse()),q.syncQueueConversations(batch)]);
    const rows=await prisma.$queryRaw<{conversationId:string;advisorId:string}[]>`SELECT "conversationId","advisorId" FROM "SocialAdvisorQueue" ORDER BY "conversationId"::int`;
    assert.deepEqual(rows.map(r=>r.advisorId),Array(10).fill(null));
    await q.syncQueueConversations([make(99,'2020-01-01T00:00:00Z')]);
    for (const userId of ['c','k','g']) {
      assert.equal((await q.listAdvisorQueue(userId,'inbox','',null)).data.length,10);
      await q.requireSocialQueueAccess({role:'ASESOR',userId},'messenger','1');
    }
    // Seed the manual claim for the transfer and wait-time cases below.
    await prisma.$executeRaw`UPDATE "SocialAdvisorQueue" SET "advisorId"='c', "assignedAt"=now() WHERE "conversationId"='1'`;
    await assert.rejects(q.requireSocialQueueAccess({role:'ASESOR',userId:'k'},'messenger','1'),/no está asignada/);
    await q.requireSocialQueueAccess({role:'ADMIN',userId:'admin'},'messenger','1');
    const revision = () => q.requireSocialQueueAccess({role:'ASESOR',userId:'c'},'messenger','1');
    const beforeSync = await revision();
    assert.ok(beforeSync);
    await q.syncQueueConversations([make(1)]);
    assert.equal(await revision(), beforeSync, 'identical synchronization preserves the prepared page');
    await q.transferQueueConversations(['1'], 'c', 'k');
    await assert.rejects(revision, /no está asignada/);
    await q.transferQueueConversations(['1'], 'k', 'c');
    const afterTransfer = await revision();
    assert.notEqual(afterTransfer, beforeSync, 'returning to the previous advisor requires reloading');
    await prisma.$executeRawUnsafe(`INSERT INTO "User" VALUES ('n','new@example.test','New','ASESOR','2026-12-04')`);
    await q.syncQueueConversations([make(11),make(12),make(13)]);
    const added=await prisma.$queryRaw<{advisorId:string}[]>`SELECT "advisorId" FROM "SocialAdvisorQueue" WHERE "conversationId"::int>10 ORDER BY "conversationId"::int`;
    assert.deepEqual(added.map(r=>r.advisorId),[null,null,null]);
    const firstRow = async (advisorId = 'c') => {
      let cursor: string | null = null;
      do {
        const page = await q.listAdvisorQueue(advisorId, 'inbox', 'Test 1', cursor);
        const hit = page.data.find(row => row.id === '1');
        if (hit) return hit;
        cursor = page.nextCursor;
      } while (cursor);
    };
    const incoming = {
      id: '101', text: 'Consulta', messageType: 'incoming', contactInboxId: '1',
      createdAt: '2026-12-05T00:01:00Z', deletedAt: null, sendError: null,
    };
    await q.syncQueueConversations([{ ...make(1), messages: [incoming] }]);
    assert.notEqual(await revision(), afterTransfer, 'a new message invalidates the prepared page');
    const team = (advisorId: string | null = null, keyword = '', cursor: string | null = null) =>
      q.listAdvisorQueue({ admin: true, advisorId }, 'unanswered', keyword, cursor);
    const mine = (advisorId: string) => q.listAdvisorQueue(advisorId, 'unanswered', '', null);
    assert.deepEqual((await team()).replyCounts, { total: 1, byAdvisor: { c: 1 } });
    assert.deepEqual((await mine('c')).replyCounts, { total: 1 });
    assert.deepEqual((await mine('g')).replyCounts, { total: 0 });
    assert.equal((await mine('c')).data[0]?.botEnabled, true);
    assert.equal((await q.listAdvisorQueue('c', 'pending', '', null)).data.length, 0);
    assert.equal((await firstRow())?.assignedAdvisorName, 'Candy');
    assert.equal((await firstRow())?.needsReply, true);
    const reply = { ...incoming, id: '102', text: 'Test', messageType: 'outgoing', createdAt: '2026-12-05T00:02:00Z' };
    const followUp = { ...incoming, id: '104', createdAt: '2026-12-05T00:01:30Z' };
    await q.syncQueueConversations([{ ...make(1), messages: [followUp] }]);
    assert.equal((await firstRow())?.pendingSince, Date.parse(incoming.createdAt));
    await q.markQueueHumanReply('1', { ...reply, sendError: 'Error' });
    assert.equal((await firstRow())?.pendingSince, Date.parse(incoming.createdAt));
    assert.equal((await mine('c')).data.length, 1);
    assert.equal((await firstRow())?.needsReply, true);
    await q.markQueueHumanReply('1', reply);
    await q.syncQueueConversations([{ ...make(1), messages: [incoming] }]);
    assert.equal((await firstRow())?.needsReply, false);
    assert.equal((await firstRow())?.pendingSince, null);
    assert.deepEqual((await team()).replyCounts, { total: 0, byAdvisor: {} });
    assert.equal((await mine('c')).data.length, 0);
    assert.equal((await q.listAdvisorQueue('c','pending','',null)).data.length,1);
    const newer = { ...incoming, id: '103', text: 'Otra consulta', createdAt: '2026-12-05T00:03:00Z' };
    await q.syncQueueConversations([{ ...make(1), messages: [newer] }]);
    await q.markQueueHumanReply('1', reply);
    await q.markQueueHumanReply('1', { ...reply, createdAt: newer.createdAt });
    await q.syncQueueConversations([{ ...make(1), messages: [{ ...reply, createdAt: newer.createdAt }] }]);
    assert.equal((await firstRow())?.needsReply, true);
    assert.equal((await firstRow())?.preview, newer.text);
    await q.syncQueueConversations(batch);
    assert.equal((await q.listAdvisorQueue('c','inbox','',null)).data.length,13);
    await q.transferQueueConversations(['1'], 'c', 'k');
    assert.equal(await firstRow(), undefined);
    assert.equal((await firstRow('k'))?.assignedAdvisorName, 'Kimberlin');
    assert.equal((await firstRow('k'))?.needsReply, true);
    assert.equal((await firstRow('k'))?.pendingSince, Date.parse(newer.createdAt));
    const { reconcileSocialWaits } = await import('../src/lib/messenger-wait');
    const originalFetch = global.fetch;
    const originalToken = process.env.SOCIAL_INBOX_API_TOKEN;
    process.env.SOCIAL_INBOX_API_TOKEN = 'test';
    const earlier = { ...newer, id: '105', createdAt: '2026-12-05T00:02:15Z' };
    try {
      // A preview with just one message can hide an older unanswered question.
      global.fetch = async input => {
        const url = new URL(String(input));
        if (!url.pathname.endsWith('/messages')) return Response.json({ data: make(1) });
        return Response.json(url.searchParams.has('cursor')
          ? { data: [earlier, reply, incoming], nextCursor: 'unneeded' }
          : { data: [newer, { ...reply, contactInboxId: 'other' }], nextCursor: 'older' });
      };
      assert.deepEqual(await reconcileSocialWaits('messenger', '', 5), { next: '', failed: 0 });
      assert.equal((await firstRow('k'))?.pendingSince, Date.parse(earlier.createdAt));
      await q.syncQueueConversations([{ ...make(1), messages: [newer] }]);
      assert.equal((await firstRow('k'))?.pendingSince, Date.parse(earlier.createdAt));
      assert.equal((await q.queueDetails(['1'])).get('1')?.pendingSince?.getTime(), Date.parse(earlier.createdAt));
    } finally {
      global.fetch = originalFetch;
      if (originalToken == null) delete process.env.SOCIAL_INBOX_API_TOKEN;
      else process.env.SOCIAL_INBOX_API_TOKEN = originalToken;
    }
    assert.deepEqual((await team()).replyCounts, { total: 1, byAdvisor: { k: 1 } });
    assert.equal((await mine('c')).data.length, 0);
    assert.equal((await mine('k')).data.length, 1);
    const extra = Array.from({ length: 36 }, (_, i) => ({
      ...make(100 + i), messages: [newer, { ...incoming, createdAt: new Date(Date.parse(incoming.createdAt) + i * 1000).toISOString() }], botEnabled: i % 2 === 0,
    }));
    await q.syncQueueConversations(extra);
    const page1 = await team();
    assert.equal(page1.replyCounts.total, 37);
    assert.equal(page1.data.length, 30);
    assert.equal(page1.nextCursor, '30');
    const page2 = await team(null, '', page1.nextCursor);
    assert.equal(page2.nextCursor, null);
    assert.deepEqual(page2.replyCounts, page1.replyCounts);
    const all = [...page1.data, ...page2.data];
    assert.deepEqual(all.map(r => r.id), [...extra.map(r => r.id), '1']);
    assert.ok(all.every((r, i) => !i || r.pendingSince! > all[i-1].pendingSince!));
    assert.equal(new Set(all.map(row => row.id)).size, 37);
    assert.ok(all.every(row => row.needsReply === true));
    const selected = await team('k');
    assert.deepEqual(selected.replyCounts, page1.replyCounts);
    assert.equal(selected.data.length, selected.replyCounts.byAdvisor?.k);
    assert.ok(selected.data.every(row => row.assignedAdvisorName === 'Kimberlin'));
    assert.equal((await mine('k')).replyCounts.total,37);
    assert.equal((await mine('c')).replyCounts.total,36);
    assert.equal(page1.replyCounts.byAdvisor?.unassigned,36);
    assert.equal(selected.data.at(-1)?.id, '1');
    assert.equal((await team(null, 'test 12')).replyCounts.total, 10);
    assert.equal((await team(null, '%')).replyCounts.total, 0);
    // TikTok shares the same provider IDs and clock, but never the Messenger
    // assignee, automation handoff or team counts.
    await prisma.$executeRaw`INSERT INTO "SocialAdvisorQueueState" ("channel","startedAt") VALUES ('tiktok','1970-01-01')`;
    const tik = { ...make(1), contactInboxes: [{ ...make(1).contactInboxes[0], channel: 'tiktok' }] };
    const shared = () => q.listAdvisorQueue({ shared: 'tiktok' }, 'unanswered', '', null);
    await q.syncQueueConversations([{ ...tik, messages: [incoming] }], 'tiktok');
    await q.syncQueueConversations([{ ...tik, messages: [followUp] }], 'tiktok');
    const tiktok = await shared();
    assert.deepEqual(tiktok.replyCounts, { total: 1 });
    assert.equal(tiktok.data[0].assignedAdvisorName, null);
    assert.equal(tiktok.data[0].pendingSince, Date.parse(incoming.createdAt));
    const live = await q.socialListPage('tiktok', [{ ...tik, messages: [followUp] }], null, '');
    assert.equal(live.data[0].pendingSince, tiktok.data[0].pendingSince);
    const handover = { ...reply, senderType: 'system' };
    await q.markQueueHumanReply('1', handover, 'tiktok');
    const afterHandover = await q.socialListPage('tiktok', [{ ...tik, messages: [handover] }], null, '');
    assert.equal(afterHandover.data[0].pendingSince, tiktok.data[0].pendingSince);
    await q.markQueueHumanReply('1', { ...reply, sendError: 'Error' }, 'tiktok');
    assert.equal((await shared()).data.length, 1);
    await q.markQueueHumanReply('1', reply, 'tiktok');
    assert.equal((await shared()).replyCounts.total, 0);
    assert.equal((await q.socialListPage('tiktok', [tik], null, '')).data[0].needsReply, false);
    assert.equal((await q.listAdvisorQueue({ shared: 'tiktok' }, 'inbox', '', null)).data[0].botEnabled, true);
    assert.deepEqual((await team()).replyCounts, page1.replyCounts);
    assert.equal((await firstRow('k'))?.pendingSince, Date.parse(earlier.createdAt));
    await assert.rejects(team(null, '', 'bad'), /Cursor/);
    const {readInboxResponse}=await import('../src/lib/inbox-response');
    assert.deepEqual(await readInboxResponse(Response.json({data:[]})),{data:[]});
    await assert.rejects(readInboxResponse(new Response('<!DOCTYPE html>',{status:504,headers:{'content-type':'text/html'}})),/tardó demasiado/);
    await assert.rejects(readInboxResponse(Response.json({}, {status:403})),/sesión/);
    await assert.rejects(readInboxResponse(new Response('{',{headers:{'content-type':'application/json'}})),/incompleta/);
    console.log('PASS: shared Messenger and permissions, shared TikTok, waits, reply counts, pagination, HTML/auth/JSON recovery');
  } finally {
    await prisma.$disconnect();
    await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.$disconnect();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
