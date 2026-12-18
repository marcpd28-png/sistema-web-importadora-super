"""Read-only discovery of the store's own posts. No chat, sending or OpenAI credentials."""
import base64
import concurrent.futures
import datetime
import fcntl
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request

from PIL import Image, ImageStat

ROOT = Path(os.environ.get("ASTRA_POSTS_DIR", "/home/IMPORTADORA-media/astra-posts"))
PAGE = os.environ.get("ASTRA_FACEBOOK_PAGE_ID", "")
FFMPEG = os.environ.get("ASTRA_FFMPEG", "/opt/astra-publications/ffmpeg")
MAX_BYTES = 220 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 16000000


def stamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def execute(argv, text=None, timeout=30):
    return subprocess.run(argv, input=text, timeout=timeout, capture_output=True, check=True, text=True).stdout


def read(path, default):
    try:
        return json.loads(path.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def atomic(path, data):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as f:
        json.dump(data, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(f.name, path)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def connect(url, headers=None, body=None):
    request = urllib.request.Request(url, data=body, headers=headers or {})
    return urllib.request.build_opener(NoRedirect).open(request, timeout=45)


def api(url, token, body=None):
    with connect(url, {"Authorization": "Bearer " + token, "Content-Type": "application/json"},
                 json.dumps(body).encode() if body is not None else None) as response:
        return json.loads(response.read(12 * 1024 * 1024))


def facebook():
    if not re.fullmatch(r"\d{5,25}", PAGE):
        raise ValueError("Missing page")
    # Only the existing store Page token, never personal or other workspace accounts.
    sql = """SELECT json_build_object('version',auth::jsonb->>'version',
      'token',auth::jsonb->'tokens'->>'accessToken') FROM "IntegrationMessenger" WHERE "pageId"='%s' LIMIT 1;""" % PAGE
    auth = json.loads(execute(["docker", "exec", "-i", "chatbotx-postgres", "sh", "-c",
                               'psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1'], sql))
    if not re.fullmatch(r"v[0-9]+\.[0-9]+", auth["version"]):
        raise ValueError("version")
    base = "https://graph.facebook.com/" + auth["version"] + "/"
    after = ""
    found = {}
    for _ in range(300):
        result = api(base + PAGE + "/videos?fields=id,source,title,length,description,created_time,updated_time&limit=50" + after, auth["token"])
        for v in result["data"]:
            if re.fullmatch(r"\d{5,25}", v["id"]):
                key = "fb-" + v["id"]
                found[key] = dict(key=key, origin="Facebook", url=v.get("source"),
                                  duration=v.get("length", 0), created=v.get("created_time"),
                                  text=(v.get("title") or "") + " " + (v.get("description") or ""))
        paging = result.get("paging", {})
        if not paging.get("next"):
            return found
        cursor = "&after=" + urllib.parse.quote(paging["cursors"]["after"], safe="")
        if after == cursor:
            raise ValueError("Repeated cursor")
        after = cursor
    raise ValueError("Incomplete pagination")


AUTH = Path(os.environ.get("ASTRA_VIDEO_AUTH_DIR", "/home/IMPORTADORA-media/astra-video-auth"))


def tiktok_token(slot):
    file = AUTH / (slot + ".json")
    token = read(file, {})
    if token.get("expires", 0) > time.time() + 300:
        return token["access_token"]
    # Same lock as the admin callback. Never overwrite a rotation with another user's grant.
    lock = AUTH / "accounts.lock"
    with lock.open("x"):
        try:
            token = read(file, {})
            keys = read(AUTH / "app.json", {})
            body = urllib.parse.urlencode(dict(client_key=keys["client_key"], client_secret=keys["client_secret"],
                                               refresh_token=token["refresh_token"], grant_type="refresh_token")).encode()
            with connect("https://open.tiktokapis.com/v2/oauth/token/",
                         {"Content-Type": "application/x-www-form-urlencoded"}, body) as resp:
                new = json.loads(resp.read(32768))
            if (new.get("open_id") != token["open_id"] or not new.get("access_token") or not new.get("refresh_token")
                    or "video.list" not in re.split(r"[\s,]+", new.get("scope", ""))):
                raise ValueError("Invalid TikTok permission")
            new["expires"] = int(time.time()) + int(new["expires_in"])
            atomic(file, new)
            return new["access_token"]
        finally:
            lock.unlink(missing_ok=True)


def tiktok(slot, name):
    token = tiktok_token(slot)
    query = "https://open.tiktokapis.com/v2/video/list/?fields=id,create_time,title,video_description,cover_image_url,duration"
    payload = {"max_count": 20}
    found = {}
    for _ in range(1500):
        result = api(query, token, payload)
        if result.get("error", {}).get("code") != "ok":
            raise ValueError("Listing unavailable")
        data = result["data"]
        for v in data["videos"]:
            if re.fullmatch(r"\d{5,25}", v["id"]):
                key = slot + "-" + v["id"]
                found[key] = dict(key=key, origin=name, url=v.get("cover_image_url"), cover=True,
                                  duration=v.get("duration", 0), created=v.get("create_time"),
                                  text=(v.get("title") or "") + " " + (v.get("video_description") or ""))
        if not data["has_more"]:
            return found
        if payload.get("cursor") == data["cursor"]:
            raise ValueError("Repeated cursor")
        payload["cursor"] = data["cursor"]
    raise ValueError("Incomplete pagination")


def safe_words(raw):
    # Clues, never facts. Exclude prices, contact and links even if the post is still online.
    clean = re.sub(r"https?://\S+|www\.\S+|@\S+|\S+@\S+|\b(?:\+?\d[\s.-]?){7,}|(?:s/\.?|\$)\s*[\d,.]+", " ", raw, flags=re.I)
    return " ".join(re.findall(r"[a-z0-9áéíóúüñ][-a-z0-9áéíóúüñ.]{1,32}", clean.lower()))[:380]


def source_ok(url, origin):
    if not url:
        return False
    link = urllib.parse.urlsplit(url)
    endings = (".fbcdn.net", ".facebook.com") if origin == "Facebook" else (".tiktokcdn.com", ".tiktokcdn-us.com", ".tiktokcdn-eu.com", ".tiktokv.com")
    return (link.scheme == "https" and link.hostname and link.hostname.endswith(endings)
            and link.port in (None, 443) and not link.username and not link.password)


def download(item, dest):
    if not source_ok(item.get("url"), item["origin"]):
        raise ValueError("No official source")
    deadline = time.monotonic() + 120
    with connect(item["url"]) as r, dest.open("wb") as out:
        size = int(r.headers.get("Content-Length", "0"))
        if size > MAX_BYTES:
            raise OverflowError()
        total = 0
        while part := r.read(512 * 1024):
            total += len(part)
            if total > MAX_BYTES or time.monotonic() > deadline:
                raise OverflowError()
            out.write(part)
        if total < 200 or size and size != total:
            raise ValueError("Short response")


def picture(path):
    with Image.open(path) as img:
        small = img.convert("RGB").resize((12, 16), Image.Resampling.BILINEAR)
        if ImageStat.Stat(small.convert("L")).stddev[0] < 11:
            return None
        return small.tobytes()


def extract(video, folder, length):
    if not 0 < length <= 1800:
        raise ValueError("Invalid duration")
    count = min(180, max(1, math.ceil(length / 1.6)))
    execute([FFMPEG, "-hide_banner", "-loglevel", "error", "-nostdin", "-threads", "1", "-filter_threads", "1",
             "-protocol_whitelist", "file,pipe", "-f", "mov", "-i", str(video), "-an", "-sn", "-dn",
             "-vf", f"fps={count}/{length},scale=432:720:force_original_aspect_ratio=decrease",
             "-frames:v", str(count), "-q:v", "5", "-threads", "1", str(folder / "%03d.jpg")], timeout=190)


def analyze(item):
    if shutil.disk_usage(ROOT).free < 4 * 1024**3:
        raise OSError("disk")
    key = item["key"]
    assert re.fullmatch(r"(fb|tt1|tt2)-\d{5,25}", key)
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        temp = Path(tmp)
        folder = temp / "frames"
        folder.mkdir()
        media = temp / "original"
        if item.get("cover"):
            download(item, media)
            with Image.open(media) as im:
                im.thumbnail((432, 720))
                im.convert("RGB").save(folder / "001.jpg", quality=85)
        else:
            download(item, media)
            extract(media, folder, float(item["duration"]))
        # Duplicate stills and flat transitions add no evidence.
        frames = []
        prev = None
        for file in sorted(folder.glob("*.jpg")):
            raw = picture(file)
            if raw is None or (prev and sum(abs(x-y) for x, y in zip(raw, prev)) < 4 * len(raw)):
                file.unlink()
                continue
            frames.append([int(file.stem), base64.b64encode(raw).decode()])
            prev = raw
        if not frames:
            raise ValueError("No usable scene")
        report = dict(key=key, origin=item["origin"], created=item.get("created"), text=safe_words(item["text"]),
                      cover=bool(item.get("cover")), frames=frames, analyzed=stamp())
        atomic(folder / "post.json", report)
        os.rename(folder, ROOT / key)
        return report


def publish(sources, done, failed, running, error=None):
    by_source = {}
    for source, keys in sources.items():
        rows = [done[key] for key in keys if key in done]
        by_source[source] = dict(found=len(keys), ready=len(rows), frames=sum(len(r["frames"]) for r in rows),
                                 failed=sum(k in failed for k in keys), covers=sum(r["cover"] for r in rows))
    atomic(ROOT / "index.json", list(done.values()))
    atomic(ROOT / "status.json", dict(at=stamp(), running=running, sources=by_source, error=error))


def sync():
    tasks = {"Facebook": facebook}
    for slot, name in [("tt1", "TikTok 1"), ("tt2", "TikTok 2")]:
        if (AUTH / (slot + ".json")).is_file():
            tasks[name] = lambda s=slot, n=name: tiktok(s, n)
    errors, sources, posts = [], {}, {}
    for name, task in tasks.items():
        try:
            found = task()
            if name == "Facebook" and not found:
                raise ValueError("Empty response")
            sources[name] = list(found)
            posts.update(found)
        except Exception as exc:
            errors.append(name)
            print(name, type(exc).__name__, flush=True)
    issue = ", ".join(errors) or None
    if not sources:
        previous = read(ROOT / "status.json", {})
        atomic(ROOT / "status.json", dict(previous, running=False, at=stamp(), error=issue))
        return
    done, failed, pending = {}, {}, []
    for key, item in posts.items():
        folder = ROOT / key
        cached = read(folder / "post.json", None)
        if cached and cached.get("key") == key and cached.get("frames") and all(
                (folder / ("%03d.jpg" % n)).is_file() for n, _ in cached["frames"]):
            cached["text"] = safe_words(item["text"])
            done[key] = cached
        else:
            if folder.is_dir() and not folder.is_symlink():
                # Only our own incomplete per-post cache. Never touch the reviewed library.
                os.rename(folder, ROOT / ("incomplete-" + key + "-" + str(time.time_ns())))
            pending.append(item)
    publish(sources, done, failed, True, issue)
    last = time.monotonic()
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        futures = {pool.submit(analyze, item): item["key"] for item in pending}
        for future in concurrent.futures.as_completed(futures):
            key = futures[future]
            try:
                done[key] = future.result()
            except Exception as exc:
                failed[key] = type(exc).__name__
            if time.monotonic() - last > 14:
                publish(sources, done, failed, True, issue)
                print("ready", len(done), "retry", len(failed), flush=True)
                last = time.monotonic()
    atomic(ROOT / "failures.json", failed)
    publish(sources, done, failed, False, issue)
    print("completed", len(done), len(failed), flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (ROOT / "sync.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit(0)
        sync()
