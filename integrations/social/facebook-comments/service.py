"""Private read/validation adapter for the existing ChatbotX comment inbox.

Does not publish messages or change Meta subscriptions. Public replies go through
ChatbotX's existing queue and authenticated API, with a stable idempotency key.
"""
import hmac
import json
import os
import re
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class CommentError(Exception):
    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,25}", value):
        raise CommentError("Identificador no válido.", 400)
    return value


def literal(value):
    if not isinstance(value, str) or "\x00" in value:
        raise CommentError("Consulta no válida.", 400)
    return "'" + value.replace("'", "''") + "'"


def https_url(value):
    try:
        url = urllib.parse.urlparse(value or "")
        return value if url.scheme == "https" and url.hostname and not url.username else None
    except ValueError:
        return None


class Provider:
    def __init__(self, config):
        self.workspace = identifier(config["workspaceId"])
        self.integration = identifier(config["integrationId"])
        self.page = identifier(config["pageId"])
        self.status_cache = None
        self.status_lock = threading.Lock()

    def sql(self, query):
        try:
            result = subprocess.run(["docker", "exec", "-i", "chatbotx-postgres", "sh", "-c",
                'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At'],
                input=query, text=True, capture_output=True, timeout=20)
            if result.returncode:
                raise ValueError()
            return json.loads(result.stdout.strip() or "null")
        except Exception:
            raise CommentError("No se pudo consultar la bandeja de comentarios.", 503) from None

    def context(self):
        value = self.sql(f'''SELECT row_to_json(t) FROM (SELECT name,"pageId",auth,"inboxId"::text
          FROM "IntegrationMessenger" WHERE id={self.integration} AND "workspaceId"={self.workspace}
          AND "pageId"={literal(self.page)}) t''')
        if not value or not value.get("auth", {}).get("tokens", {}).get("accessToken"):
            raise CommentError("La página de Facebook necesita volver a conectarse.", 503)
        return value

    def graph(self, context, path, params=None, app=False):
        auth = context["auth"]
        version = auth.get("version", "v25.0")
        if not re.fullmatch(r"v[0-9]+\.[0-9]+", version):
            raise CommentError("Versión de Graph no válida.")
        token = auth["clientId"] + "|" + auth["clientSecret"] if app else auth["tokens"]["accessToken"]
        url = "https://graph.facebook.com/" + version + "/" + path
        if params:
            url += "?" + urllib.parse.urlencode(params)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"Authorization": "Bearer " + token}), timeout=15) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            try:
                code = json.load(error).get("error", {}).get("code")
            except Exception:
                code = None
            if code in (10, 200, 190):
                raise CommentError("Meta requiere revisar los permisos o renovar la conexión de la página.", 403) from None
            raise CommentError("Facebook no permitió consultar este comentario o publicación.", 502) from None
        except Exception:
            raise CommentError("No se pudo consultar Facebook. Vuelve a actualizar.", 503) from None

    def status(self):
        with self.status_lock:
            if self.status_cache and time.monotonic() - self.status_cache[0] < (60 if self.status_cache[1]["ready"] else 5):
                return self.status_cache[1]
            context = self.context()
            auth = context["auth"]
            debug = self.graph(context, "debug_token", {"input_token": auth["tokens"]["accessToken"]}, app=True).get("data", {})
            valid = bool(debug.get("is_valid")) and str(debug.get("app_id", auth["clientId"])) == auth["clientId"]
            scopes = set(debug.get("scopes") or [])
            for entry in debug.get("granular_scopes") or []:
                targets = entry.get("target_ids")
                if targets is not None and self.page not in map(str, targets):
                    scopes.discard(entry.get("scope"))
            required = ("pages_read_engagement", "pages_read_user_content", "pages_manage_engagement",
                        "pages_manage_metadata", "pages_show_list")
            missing = [p for p in required if p not in scopes]
            subscriptions = self.graph(context, auth["clientId"] + "/subscriptions", app=True)
            app_feed = any(s.get("object") == "page" and s.get("active") and any(f.get("name") == "feed" for f in s.get("fields", [])) for s in subscriptions.get("data", []))
            page_subs = self.graph(context, self.page + "/subscribed_apps") if valid and "pages_manage_metadata" in scopes else {}
            page_feed = any(s.get("id") == auth["clientId"] and "feed" in s.get("subscribed_fields", []) for s in page_subs.get("data", []))
            result = {"pageName": context["name"], "pageId": self.page, "appId": auth["clientId"],
                "tokenValid": valid, "missingPermissions": missing,
                "appFeedSubscribed": app_feed, "pageFeedSubscribed": page_feed,
                "ready": valid and not missing and app_feed and page_feed,
                "checkedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "reconnectUrl": "https://chatbot.tiendavirtualsuper.com/space/" + self.workspace + "/settings/channels/messenger"}
            self.status_cache = (time.monotonic(), result)
            return result

    def binding(self):
        return f'''FROM "Conversation" c
          JOIN "ContactInbox" ci ON ci."contactId"=c."contactId"
          JOIN "IntegrationMessenger" i ON i."inboxId"=ci."inboxId"
          JOIN "Contact" contact ON contact.id=c."contactId"
          WHERE c."workspaceId"={self.workspace} AND i."workspaceId"={self.workspace}
          AND i.id={self.integration} AND i."pageId"={literal(self.page)} AND ci.channel='messenger'
          AND c."sourceId" IS NOT NULL'''

    def thread(self, cid):
        cid = identifier(cid)
        data = self.sql(f'''SELECT row_to_json(t) FROM (SELECT c.id::text, c."sourceId" AS "postId",
          c."botEnabled",c."archivedAt",c."lastActivityAt",ci.id::text AS "contactInboxId",i."inboxId"::text,
          COALESCE(contact."fullName",'Cliente de Facebook') AS name {self.binding()} AND c.id={cid}) t''')
        if not data:
            raise CommentError("El hilo no pertenece a los comentarios de esta página.", 404)
        return data

    def listing(self, params):
        page = params.get("page", "1")
        if not re.fullmatch(r"[0-9]{1,5}", page) or not 1 <= int(page) <= 10000:
            raise CommentError("Página no válida.", 400)
        status = params.get("status", "all")
        if status not in ("all", "pending", "resolved"):
            raise CommentError("Estado no válido.", 400)
        search = params.get("search", "").strip()[:100]
        post = params.get("postId", "")
        if post and not re.fullmatch(r"[0-9_]{1,100}", post):
            raise CommentError("Publicación no válida.", 400)
        condition = f' AND c."sourceId"={literal(post)}' if post else ""
        state = {"pending": 'WHERE "archivedAt" IS NULL', "resolved": 'WHERE "archivedAt" IS NOT NULL', "all": ""}[status]
        match = ""
        if search:
            escaped = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            pattern = literal("%" + escaped + "%")
            match = f' AND (contact."fullName" ILIKE {pattern} OR c."sourceId" ILIKE {pattern} OR m.text ILIKE {pattern})'
        # Use the same scoped, non-deleted comments for pagination and counts.
        result = self.sql(f'''WITH eligible AS (
          SELECT c.id, c."sourceId" AS "postId", c."archivedAt", c."lastActivityAt", c."botEnabled",
            ci.id AS inbox, COALESCE(contact."fullName",'Cliente de Facebook') AS name
          {self.binding()} {condition}
          AND EXISTS (SELECT 1 FROM "Message" m WHERE m."workspaceId"={self.workspace}
            AND m."conversationId"=c.id AND m."contactInboxId"=ci.id AND m.type='comment'
            AND m."deletedAt" IS NULL {match})
        ), paged AS (
          SELECT * FROM eligible {state}
          ORDER BY "lastActivityAt" DESC NULLS LAST,id DESC LIMIT 26 OFFSET {(int(page)-1)*25}
        )
        SELECT json_build_object('counts',json_build_object('all',count(*),
          'pending', count(*) FILTER (WHERE "archivedAt" IS NULL), 'resolved',count("archivedAt")),
          'data',COALESCE((SELECT json_agg(t) FROM (
          SELECT e.id::text, e."postId",e."archivedAt",e."lastActivityAt",e."botEnabled",e.name,
            (SELECT left(m.text,300) FROM "Message" m WHERE m."workspaceId"={self.workspace}
              AND m."conversationId"=e.id AND m."contactInboxId"=e.inbox AND m.type='comment'
              AND m."messageType"='incoming' AND m."deletedAt" IS NULL
              ORDER BY m."createdAt" DESC,m.id DESC LIMIT 1) AS preview
          FROM paged e ORDER BY e."lastActivityAt" DESC NULLS LAST,e.id DESC) t),'[]'::json))
          FROM eligible''')
        data = result["data"]
        return {"counts": result["counts"], "data": data[:25], "nextPage": int(page)+1 if len(data) > 25 else None}

    def post(self, cid):
        thread = self.thread(cid)
        post_id = thread["postId"]
        if not re.fullmatch(r"[0-9_]{1,100}", post_id):
            raise CommentError("Publicación no válida.", 400)
        post = self.graph(self.context(), post_id, {"fields": "id,message,full_picture,permalink_url,created_time"})
        return {"id": post.get("id"), "text": post.get("message", ""), "imageUrl": https_url(post.get("full_picture")),
            "url": https_url(post.get("permalink_url")), "createdAt": post.get("created_time")}

    def prepare(self, cid, mid):
        thread = self.thread(cid)
        mid = identifier(mid)
        message = self.sql(f'''SELECT row_to_json(t) FROM (SELECT id::text,"sourceId","createdAt"
          FROM "Message" WHERE "workspaceId"={self.workspace} AND "conversationId"={identifier(cid)}
          AND "contactInboxId"={identifier(thread['contactInboxId'])} AND id={mid} AND type='comment'
          AND "messageType"='incoming' AND "deletedAt" IS NULL LIMIT 1) t''')
        if not message or not re.fullmatch(r"[0-9_]{1,100}", message.get("sourceId") or ""):
            raise CommentError("Selecciona un comentario recibido que siga disponible.", 409)
        state = self.status()
        if not state["ready"]:
            raise CommentError("Faltan permisos de Meta para responder comentarios.", 403)
        # Human answers must not overlap autonomous comment replies.
        active = self.sql(f'''SELECT count(*) FROM "CommentAutomation" WHERE "workspaceId"={self.workspace}
            AND type='messenger' AND "isActive"=true''')
        if active:
            raise CommentError("Hay una automatización de comentarios activa. Revisa su alcance antes de responder manualmente.", 409)
        comment = self.graph(self.context(), message["sourceId"], {"fields": "id,can_comment"})
        if comment.get("can_comment") is not True:
            raise CommentError("Facebook no permite responder a este comentario.", 409)
        return {**thread, "replyToMessageId": mid, "replyToMessageCreatedAt": message["createdAt"]}


def handler(provider, token):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass  # Never log client content, tokens or Graph URLs.

        def do_GET(self):
            try:
                if not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + token):
                    raise CommentError("Acceso no autorizado.", 401)
                parsed = urllib.parse.urlparse(self.path)
                params = {k: v[-1] for k, v in urllib.parse.parse_qs(parsed.query).items()}
                if parsed.path == "/status":
                    data = provider.status()
                elif parsed.path == "/threads":
                    data = provider.listing(params)
                elif match := re.fullmatch(r"/threads/([0-9]+)/(?P<action>post|prepare)", parsed.path):
                    data = provider.post(match[1]) if match["action"] == "post" else provider.prepare(match[1], params.get("messageId", ""))
                elif match := re.fullmatch(r"/threads/([0-9]+)", parsed.path):
                    data = provider.thread(match[1])
                else:
                    raise CommentError("Ruta no encontrada.", 404)
                self.respond(200, data)
            except CommentError as error:
                self.respond(error.status, {"error": str(error)})
            except Exception:
                self.respond(500, {"error": "No se pudo completar la consulta de comentarios."})

        def respond(self, status, data):
            body = json.dumps(data).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
    return Handler


if __name__ == "__main__":
    directory = os.environ.get("CREDENTIALS_DIRECTORY")
    with open(os.path.join(directory, "facebook.json") if directory else "/etc/importadora-facebook-comments.json") as file:
        config = json.load(file)
    if not config.get("serviceToken"):
        raise RuntimeError("Falta la configuración del servicio de comentarios.")
    ThreadingHTTPServer(("127.0.0.1", 19121), handler(Provider(config), config["serviceToken"])).serve_forever()
