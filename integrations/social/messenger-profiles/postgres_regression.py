import sys,subprocess
sys.path.insert(0,'/opt/importadora-messenger-profiles')
import sync
sync.sql=lambda q:q
items=[
({"id":"1","workspaceId":"2","contactInboxId":"3","inboxId":"4","sourceId":"5"},"José O'Connor"),
({"id":"6","workspaceId":"2","contactInboxId":"7","inboxId":"4","sourceId":"8"},"Overwrite"),
({"id":"9","workspaceId":"WRONG","contactInboxId":"10","inboxId":"4","sourceId":"11"},"Wrong workspace"),
({"id":"12","workspaceId":"2","contactInboxId":"13","inboxId":"4","sourceId":"WRONG"},"Wrong identity"),
]
setup="""
BEGIN;
CREATE TEMP TABLE "Contact"(id text,"workspaceId" text,"firstName" text,"lastName" text,"updatedAt" timestamptz);
CREATE TEMP TABLE "ContactInbox"(id text,"contactId" text,"inboxId" text,"sourceId" text,channel text);
INSERT INTO "Contact" VALUES ('1','2',NULL,NULL,NULL),('6','2','Adviser name',NULL,NULL),('9','2',NULL,NULL,NULL),('12','2',NULL,NULL,NULL);
INSERT INTO "ContactInbox" VALUES ('3','1','4','5','messenger'),('7','6','4','8','messenger'),('10','9','4','11','messenger'),('13','12','4','14','messenger');
"""
assertion="""
DO $$ BEGIN
IF (SELECT "firstName" FROM "Contact" WHERE id='1') <> 'José O''Connor' THEN RAISE EXCEPTION 'missing recovery'; END IF;
IF (SELECT "firstName" FROM "Contact" WHERE id='6') <> 'Adviser name' THEN RAISE EXCEPTION 'overwritten adviser'; END IF;
IF EXISTS(SELECT 1 FROM "Contact" WHERE id IN ('9','12') AND "firstName" IS NOT NULL) THEN RAISE EXCEPTION 'identity mismatch'; END IF;
END $$;
ROLLBACK;
"""
r=subprocess.run(['docker','exec','-i','chatbotx-postgres','sh','-c','psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At'],input=setup+sync.update_names(items)+assertion,text=True,capture_output=True)
print(r.stdout);print(r.stderr);assert r.returncode==0
print('Real PostgreSQL temporary-table regression passed; transaction rolled back')
