#!/usr/bin/python3
"""Archive inactive Importadora releases. Read-only unless --apply is specified."""
import argparse
import collections
import datetime
import fcntl
import hashlib
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import time

ROOT = Path("/home/IMPORTADORA-releases")
VAULT = Path("/home/IMPORTADORA-backups/versiones-v1")
REPO = VAULT / "borg"
KEY = Path("/root/.config/importadora-retention/passphrase")
CI = re.compile(r"github-[0-9a-f]{40}-[0-9]+-[0-9]+")
LEGACY = re.compile(r"github-[0-9a-f]{7,40}")
MIB = 1024 ** 2
RESERVE = 10 * 1024 * MIB
DATA = {"uploads", "attachments", "chat-history", "backups", ".backups", ".astra-index",
        "postgresql", "pg_wal", "pgdata", ".git"}


def check(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def log(*args):
    print("RETENTION", *args, flush=True)


def run(*cmd, cwd=None):
    return subprocess.check_output(cmd, cwd=cwd, stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def directory(p):
    return (p.is_dir() and p.resolve() == p and not p.is_mount()
            and p.stat().st_uid == 0 and not p.stat().st_mode & 0o002
            and (p.stat().st_gid == 0 or not p.stat().st_mode & 0o020))


def release_dir(p):
    # rsync -a retains the CI runner's numeric uid. Only root can traverse ROOT.
    return (p.parent == ROOT and (CI.fullmatch(p.name) or LEGACY.fullmatch(p.name))
            and p.is_dir() and not p.is_mount() and p.resolve() == p)


def regular(p):
    return p.is_file() and not p.is_symlink()


def complete(d):
    return all(regular(d / f) for f in (".next/BUILD_ID", ".next/standalone/server.js",
                                        "node_modules/.package-lock.json", "package-lock.json"))


def health():
    state = []
    for pid in [run("pm2", "pid", n).strip() for n in ("importadora", "importadora-messenger-queue")] + [
            run("systemctl", "show", "importadora-erp", "-p", "MainPID", "--value").strip()]:
        check(pid.isdigit() and int(pid) > 1, "service unavailable")
        cwd = Path("/proc", pid.decode(), "cwd").resolve(strict=True)
        check(ROOT in cwd.parents and (cwd / "package.json").is_file(), "unexpected service root")
        state.append((pid, cwd))
    run("systemctl", "is-active", "--quiet", "importadora-erp")
    target = (ROOT / ".erp/current").resolve(strict=True)
    check(ROOT in target.parents and (target / "prisma/erp-sync-scheduler.ts").is_file(), "ERP link")
    check(state[0][1] == state[1][1] and complete(state[0][1]), "deployment in progress")
    check(run("curl", "-s", "--max-time", "10", "-o", "/dev/null", "-w", "%{http_code}",
              "http://127.0.0.1:4000/login") == b"200", "login unavailable")
    return state, target


def references():
    # Match paths locally. Never log process arguments, descriptors or configuration.
    refs = []
    for p in [*ROOT.iterdir(), *(ROOT / ".erp").glob("*")]:
        if p.is_symlink():
            refs.append(os.fsencode(p.resolve()))
    for p in [Path("/proc/self/mountinfo"), Path("/root/.pm2/dump.pm2"),
              *Path("/etc/systemd/system").rglob("*.service"), *Path("/etc/nginx").rglob("*.conf"),
              *Path("/etc/cron.d").glob("*"), *Path("/var/spool/cron/crontabs").glob("*")]:
        if p.is_file():
            refs.append(p.read_bytes())
    for p in Path("/proc").glob("[0-9]*"):
        try:
            for k in ("maps", "cmdline"):
                refs.append((p / k).read_bytes())
            for f in (p / "cwd", p / "exe", p / "root", *(p / "fd").glob("*")):
                try:
                    refs.append(os.fsencode(os.readlink(f)))
                except (FileNotFoundError, ProcessLookupError):
                    pass
        except (FileNotFoundError, ProcessLookupError):
            pass
    if shutil.which("docker"):
        ids = run("docker", "ps", "-aq").split()
        if ids:
            refs.append(run("docker", "inspect", "--format", "{{json .Mounts}}", *ids))
    return b"\0".join(refs)


def plan(dirs, active, refs, now, keep=4, legacy=False):
    ordered = sorted(dirs, key=lambda d: d.stat().st_mtime_ns, reverse=True)
    builds = [d for d in ordered if complete(d)]
    protected = set(active)
    for pattern in (CI, LEGACY):
        # Active services may be pinned to a different generation of releases.
        extra = max(3, keep - 1) if pattern is CI else 1
        protected.update([d for d in builds if d not in protected and pattern.fullmatch(d.name)][:extra])
    for d in reversed(ordered):
        if d in protected or os.fsencode(d) in refs:
            continue
        if not regular(d / "package.json") or not regular(d / "package-lock.json"):
            continue
        age = now - d.stat().st_mtime
        if CI.fullmatch(d.name) and age >= (1800 if complete(d) else 86400):
            if not (d / ".git").exists():
                yield d, [d]
        elif legacy and LEGACY.fullmatch(d.name) and age >= 86400:
            # Keep the checkout itself. Never remove a directory holding real uploads.
            parts = [d / "node_modules", d / ".next"]
            parts = [p for p in parts if directory(p) and
                     not ((p / "standalone/public/uploads").is_dir()
                          and not (p / "standalone/public/uploads").is_symlink())]
            if parts:
                yield d, parts


def tree(paths):
    # No links followed. Reject application state, real uploads, nested mounts and special files.
    stamp = hashlib.sha256()
    total = 0
    def visit(p):
        nonlocal total
        s = p.lstat()
        stamp.update(repr((str(p), s.st_ino, s.st_mode, s.st_size, s.st_mtime_ns, s.st_ctime_ns)).encode())
        if stat.S_ISLNK(s.st_mode):
            return
        protected = p.name.lower() in DATA
        if p.name in {"uploads", "attachments"}:
            # Route handlers in source and compiled output are not file stores.
            rel = p.relative_to(base).as_posix()
            protected = not (rel.startswith(("src/app/", ".next/server/app/", ".next/types/app/",
                                              ".next/static/chunks/app/", "static/chunks/app/",
                                              "server/app/", "types/app/", "standalone/.next/server/app/",
                                              ".next/standalone/.next/server/app/")))
        if s.st_dev != device or protected or p.suffix.lower() in (".sqlite", ".sqlite3", ".db", ".dump"):
            raise ValueError("persistent or mounted content")
        if stat.S_ISDIR(s.st_mode):
            for entry in sorted(p.iterdir()):
                visit(entry)
        elif stat.S_ISREG(s.st_mode):
            total += s.st_size
        else:
            raise ValueError("special file")
    for p in paths:
        base = p
        device = p.stat().st_dev
        visit(p)
    return stamp.digest(), total


def borg(*args, cwd=None):
    return run("/usr/bin/borg", *args, cwd=cwd)


def private_vault():
    return (directory(VAULT) and directory(REPO) and not VAULT.stat().st_mode & 0o077
            and regular(KEY) and KEY.stat().st_uid == 0 and KEY.stat().st_mode & 0o077 == 0)


def archive(d, paths, size):
    check(private_vault(), "private vault unavailable")
    check(shutil.disk_usage(VAULT).free > RESERVE + 2 * size, "disk reserve")
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    archive_name = f"{d.name}-{stamp}"
    spec = str(REPO) + "::" + archive_name
    os.environ["BORG_PASSCOMMAND"] = "/bin/cat " + str(KEY)
    names = [str(p.relative_to(ROOT)) for p in paths]
    borg("create", "--files-cache", "disabled", "-C", "zstd,3", spec, *names, cwd=ROOT)
    # A real, isolated restore also checks the encrypted data and detects read errors.
    with tempfile.TemporaryDirectory(dir=VAULT, prefix="check-") as tmp:
        borg("extract", spec, cwd=tmp)
        for source, name in zip(paths, names):
            delta = run("rsync", "-aHAXnci", "--delete", "--", str(source) + "/", str(Path(tmp) / name) + "/")
            check(not delta, "restore comparison failed")
    log("verified", archive_name)
    return archive_name


def candidates(active, keep, legacy):
    dirs = [d for d in ROOT.glob("github-*") if (CI.fullmatch(d.name) or LEGACY.fullmatch(d.name))
            and release_dir(d)]
    return dict(plan(dirs, active, references(), time.time(), keep, legacy))


def retire(d, paths, fingerprint, recheck):
    check(shutil.rmtree.avoids_symlink_attacks, "unsafe removal API")
    check(tree(paths) == fingerprint and recheck(), "source or services changed")
    for p in paths:
        check(p == d or (p.parent == d and p.name in (".next", "node_modules")), "invalid destination")
        check(release_dir(d) and (p == d or directory(p)), "invalid directory")
        shutil.rmtree(p)


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true")
    mode.add_argument("--baseline", action="store_true", help="Back up and test the newest offline reserve without retiring it")
    parser.add_argument("--legacy", action="store_true", help="Also consider old build outputs, never the checkout")
    parser.add_argument("--keep", default=4, type=int)
    parser.add_argument("--limit", default=5, type=int)
    args = parser.parse_args()
    os.umask(0o077)
    check(os.getuid() == 0 and directory(ROOT) and not ROOT.stat().st_mode & 0o077, "wrong root")
    lock = os.open(ROOT, os.O_DIRECTORY | os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        if not args.apply:
            raise
        log("deferred: another verification is running")
        return
    state = health()
    active = [cwd for _, cwd in state[0]] + [state[1]]
    if args.baseline:
        refs = references()
        versions = [d for d in ROOT.glob("github-*") if release_dir(d) and CI.fullmatch(d.name)
                    and complete(d) and d not in active and os.fsencode(d) not in refs
                    and time.time() - d.stat().st_mtime > 600]
        check(versions, "no offline reserve available")
        previous = max(versions, key=lambda d: d.stat().st_mtime_ns)
        archive(previous, [previous], tree([previous])[1])
        check(state == health(), "deployment changed")
        return

    def scan():
        return candidates(active, args.keep, args.legacy)

    stats = collections.Counter()
    free = shutil.disk_usage(ROOT).free
    for d, paths in scan().items():
        if stats["selected"] >= args.limit:
            break
        try:
            fingerprint = tree(paths)
        except ValueError:
            stats["protected"] += 1
            continue
        stats["selected"] += 1
        stats["mib"] += fingerprint[1] // MIB
        if args.apply:
            if state != health():
                log("deferred: deployment changed")
                break
            archive(d, paths, fingerprint[1])
            if state != health():
                log("deferred: version changed during verification, original retained")
                break
            retire(d, paths, fingerprint, lambda: state == health() and scan().get(d) == paths)
            stats["removed"] += 1
            log("retired", stats["removed"], "free_MiB", shutil.disk_usage(ROOT).free // MIB)
            if state != health():
                log("deferred: services changed after verification")
                break
    log("apply" if args.apply else "preview", dict(stats), "delta_MiB", (shutil.disk_usage(ROOT).free-free)//MIB)


if __name__ == "__main__":
    main()
