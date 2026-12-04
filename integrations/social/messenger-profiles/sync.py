"""Recover missing Messenger names using exact Page conversation participants.

Runs on the ChatbotX host; credentials stay in the existing integration table.
Never sends messages or modifies bot ownership.
"""
import argparse
import concurrent.futures
import json
import os
from pathlib import Path
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request

STATE = Path(os.environ.get("MESSENGER_PROFILE_STATE", "/var/lib/importadora-messenger-profiles/retries.json"))


def sql_literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def sql(query):
    result = subprocess.run(
        ["docker", "exec", "-i", "chatbotx-postgres", "sh", "-c",
         'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At'],
        input=query, text=True, capture_output=True, timeout=45,
    )
    if result.returncode:
        raise RuntimeError("Database operation failed")
    return json.loads(result.stdout or "null")


def participant_name(payload, source_id, page_id):
    """Never infer identity from array order or accept the Page's own name."""
    if str(source_id) == str(page_id):
        return None
    names = {
        " ".join(p["name"].split())
        for conversation in payload.get("data", [])
        for p in conversation.get("participants", {}).get("data", [])
        if str(p.get("id")) == str(source_id) and isinstance(p.get("name"), str)
        and p["name"].strip()
    }
    if len(names) != 1:
        return None
    name = names.pop()
    if name.casefold() in {"cliente", "facebook user", "usuario de facebook"}:
        return None
    return name


def lookup(candidate, integration):
    auth = integration["auth"]
    version = auth.get("metadata", {}).get("version") or auth["version"]
    query = urllib.parse.urlencode({
        "user_id": candidate["sourceId"], "fields": "participants",
        "platform": "messenger", "limit": "10",
    })
    url = "https://graph.facebook.com/" + version + "/" + str(integration["pageId"]) + "/conversations?" + query
    request = urllib.request.Request(url, headers={
        "Authorization": "Bearer " + auth["tokens"]["accessToken"],
    })
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.load(response)
        name = participant_name(payload, candidate["sourceId"], integration["pageId"])
        return (name, "found" if name else "unavailable")
    except urllib.error.HTTPError as error:
        return (None, "http_" + str(error.code))
    except Exception:
        return (None, "failed")


def update_names(items):
    if not items:
        return 0
    values = ",".join("(" + ",".join(sql_literal(x) for x in (
        name, c["id"], c["workspaceId"], c["contactInboxId"], c["inboxId"], c["sourceId"]
    )) + ")" for c, name in items)
    return sql("""
WITH changed AS (
 UPDATE "Contact" c SET "firstName"=v.name, "lastName"=NULL, "updatedAt"=now()
 FROM (VALUES %s) AS v(name,id,workspace,contact_inbox,inbox,source)
 WHERE c.id::text=v.id AND c."workspaceId"::text=v.workspace
 AND coalesce(trim(c."firstName"),'')='' AND coalesce(trim(c."lastName"),'')=''
 AND EXISTS (SELECT 1 FROM "ContactInbox" ci WHERE ci.id::text=v.contact_inbox
   AND ci."contactId"=c.id AND ci."inboxId"::text=v.inbox
   AND ci."sourceId"=v.source AND ci.channel='messenger')
 RETURNING c.id
) SELECT count(*) FROM changed;
""" % values)


def update_name(candidate, name):
    return update_names([(candidate, name)])


def cycle(limit=100):
    integrations = sql('SELECT coalesce(json_agg(t),\'[]\'::json) FROM (SELECT "pageId","inboxId","workspaceId",auth FROM "IntegrationMessenger") t')
    candidates = sql("""
SELECT coalesce(json_agg(t),'[]'::json) FROM (
 SELECT c.id,c."workspaceId",ci.id AS "contactInboxId",ci."inboxId",ci."sourceId"
 FROM "Contact" c JOIN "ContactInbox" ci ON ci."contactId"=c.id
 WHERE ci.channel='messenger'
 AND coalesce(trim(c."firstName"),'')='' AND coalesce(trim(c."lastName"),'')=''
 ORDER BY ci."lastIncomingMessageAt" DESC NULLS LAST
) t;
""")
    try:
        retries = json.loads(STATE.read_text())
    except FileNotFoundError:
        retries = {}
    now = time.time()
    keys = {str(c["contactInboxId"]) for c in candidates}
    retries = {k: v for k, v in retries.items() if k in keys}
    bindings = {(str(i["workspaceId"]), str(i["inboxId"])): i for i in integrations}
    pending = [c for c in candidates if retries.get(str(c["contactInboxId"]), 0) <= now
               and (str(c["workspaceId"]), str(c["inboxId"])) in bindings][:limit]
    stats = {"missing_before": len(candidates), "checked": len(pending), "updated": 0, "unavailable": 0, "failed": 0}
    def process(c):
        return c, lookup(c, bindings[(str(c["workspaceId"]), str(c["inboxId"]))])
    batch = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for c, (name, status) in pool.map(process, pending):
            key = str(c["contactInboxId"])
            if name:
                batch.append((c, name))
                retries.pop(key, None)
            else:
                stats["unavailable" if status == "unavailable" else "failed"] += 1
                retries[key] = now + (21600 if status == "unavailable" else 3600)
            if len(batch) >= 25:
                stats["updated"] += update_names(batch)
                batch.clear()
    stats["updated"] += update_names(batch)
    STATE.parent.mkdir(parents=True, exist_ok=True)
    temp = STATE.with_suffix(".tmp")
    temp.write_text(json.dumps(retries))
    os.chmod(temp, 0o600)
    temp.replace(STATE)
    print(json.dumps(stats), flush=True)
    return stats


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--limit", type=int, default=100)
    args = parser.parse_args()
    while True:
        try:
            cycle(args.limit)
        except Exception as error:
            print(json.dumps({"event": "profile-sync-failed", "type": type(error).__name__}), flush=True)
            if args.once:
                raise SystemExit(1)
        if args.once:
            break
        time.sleep(60)
