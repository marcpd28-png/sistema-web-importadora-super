-- Apply to the ChatbotX database only during the approved release.
-- No data backfill: existing conversations start at revision zero.
CREATE OR REPLACE FUNCTION super_automation_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(OLD."botEnabled",OLD."assignedUserId",OLD."assignedInboxTeamId",OLD."archivedAt")
    IS DISTINCT FROM ROW(NEW."botEnabled",NEW."assignedUserId",NEW."assignedInboxTeamId",NEW."archivedAt") THEN
   NEW."additionalAttributes"=jsonb_set(COALESCE(NEW."additionalAttributes",'{}'::jsonb),'{superAutomationRevision}',
     to_jsonb(COALESCE((OLD."additionalAttributes"->>'superAutomationRevision')::bigint,0)+1),true);
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS super_automation_revision ON "Conversation";
CREATE TRIGGER super_automation_revision BEFORE UPDATE ON "Conversation"
FOR EACH ROW EXECUTE FUNCTION super_automation_revision();

CREATE OR REPLACE FUNCTION super_human_message_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."senderType"='user' AND NEW."messageType"='outgoing' THEN
   UPDATE "Conversation" SET "additionalAttributes"=jsonb_set(COALESCE("additionalAttributes",'{}'::jsonb),
    '{superAutomationRevision}',to_jsonb(COALESCE(("additionalAttributes"->>'superAutomationRevision')::bigint,0)+1),true)
    WHERE id=NEW."conversationId" AND "workspaceId"=NEW."workspaceId";
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS super_human_message_revision ON "Message";
CREATE TRIGGER super_human_message_revision AFTER INSERT ON "Message"
FOR EACH ROW EXECUTE FUNCTION super_human_message_revision();

CREATE OR REPLACE FUNCTION super_assign_if_unassigned(p_workspace bigint,p_conversation bigint,p_target text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE current_row "Conversation"%ROWTYPE; target_id bigint;
BEGIN
 SELECT * INTO current_row FROM "Conversation" WHERE id=p_conversation AND "workspaceId"=p_workspace FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'conversation_not_found'; END IF;
 IF current_row."botEnabled" THEN RAISE EXCEPTION 'pause_not_confirmed'; END IF;
 IF current_row."assignedUserId" IS NOT NULL OR current_row."assignedInboxTeamId" IS NOT NULL THEN
   RETURN jsonb_build_object('preserved',true,'userId',current_row."assignedUserId"::text,'teamId',current_row."assignedInboxTeamId"::text);
 END IF;
 IF p_target !~ '^[ut]_[0-9]+$' THEN RAISE EXCEPTION 'invalid_assignee'; END IF;
 target_id=substring(p_target from 3)::bigint;
 IF left(p_target,2)='u_' THEN
   IF NOT EXISTS(SELECT 1 FROM "WorkspaceMember" WHERE "workspaceId"=p_workspace AND "userId"=target_id) THEN RAISE EXCEPTION 'assignee_not_in_workspace'; END IF;
   UPDATE "Conversation" SET "assignedUserId"=target_id,"assignedInboxTeamId"=NULL,"updatedAt"=now() WHERE id=p_conversation AND "workspaceId"=p_workspace;
 ELSE
   IF NOT EXISTS(SELECT 1 FROM "InboxTeam" WHERE id=target_id AND "workspaceId"=p_workspace) THEN RAISE EXCEPTION 'team_not_in_workspace'; END IF;
   IF NOT EXISTS(SELECT 1 FROM "InboxTeamMember" tm JOIN "WorkspaceMember" m ON m."userId"=tm."userId" WHERE tm."inboxTeamId"=target_id AND m."workspaceId"=p_workspace) THEN RAISE EXCEPTION 'team_has_no_workspace_members'; END IF;
   UPDATE "Conversation" SET "assignedInboxTeamId"=target_id,"assignedUserId"=NULL,"updatedAt"=now() WHERE id=p_conversation AND "workspaceId"=p_workspace;
 END IF;
 RETURN jsonb_build_object('preserved',false,'assignedId',p_target);
END $$;
