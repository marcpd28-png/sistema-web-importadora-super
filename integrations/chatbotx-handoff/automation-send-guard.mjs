export const AUTOMATION_PREFIX = '95041204';

export function automationRevision(message) {
  const id = String(message?.clientId ?? '');
  if (message?.senderType !== 'api' || !id.startsWith(AUTOMATION_PREFIX)) return null;
  if (!/^95041204\d{32}$/.test(id)) throw new Error('AUTOMATION_INVALID_DELIVERY_TOKEN');
  return BigInt(id.slice(8,20));
}

/** Hold the same row lock that a pause/assignment update must acquire.
 * Pause first => no dispatch. Dispatch first => pause completes after dispatch settles.
 * Never release the lock via a Promise.race while the provider callback is still running.
 */
export async function guardedAutomationSend(pool, data, send) {
  const revision = automationRevision(data.message);
  if (revision === null) return send();
  const client = await pool.connect();
  let discard;
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='5s'");
    const {rows} = await client.query(`SELECT "botEnabled","assignedUserId","assignedInboxTeamId","archivedAt",
      COALESCE(("additionalAttributes"->>'superAutomationRevision')::bigint,0)::text AS revision
      FROM "Conversation" WHERE id=$1 AND "workspaceId"=$2 FOR UPDATE`,[data.conversation.id,data.conversation.workspaceId]);
    const current=rows[0];
    if (!current || current.botEnabled!==true || current.assignedUserId || current.assignedInboxTeamId || current.archivedAt || BigInt(current.revision)!==revision) {
      await client.query('ROLLBACK');
      const error=new Error('AUTOMATION_PAUSED_OR_STALE');
      error.code='AUTOMATION_PAUSED_OR_STALE';
      throw error;
    }
    const result=await send();
    // The provider already accepted the send. A lost COMMIT acknowledgement
    // must not turn that success into a BullMQ retry and duplicate the message.
    // This transaction only held a read lock; there is no delivery write to lose.
    try { await client.query('COMMIT'); } catch(error) { discard=error; }
    return result;
  } catch(error) {
    await client.query('ROLLBACK').catch(()=>{});
    throw error;
  } finally { client.release(discard); }
}
