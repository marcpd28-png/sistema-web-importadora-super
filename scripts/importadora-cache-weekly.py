#!/usr/bin/python3
"""Clean only well-formed old TSX entries and duplicate FFmpeg downloads."""
import collections, hashlib, json, os, re, stat, subprocess, sys, time
from pathlib import Path
TSX=Path('/tmp/tsx-0')
FF=Path('/root/.cache/ffmpeg-static-nodejs')
def log(*args):
    print('METRIC',*args,flush=True)
def stamp(p):
    try:
        s=p.lstat()
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(s.st_mode) or s.st_uid or s.st_gid or s.st_nlink!=1 or s.st_mode&0o002:
        return None
    return (s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns,s.st_blocks*512)
def safe(d):
    if not d.exists():return False
    for a in (d,*d.parents):
        s=a.lstat()
        if not stat.S_ISDIR(s.st_mode) or s.st_uid or s.st_gid or a!=Path('/tmp') and s.st_mode&0o002:return False
    return d.resolve()==d and (d!=FF or stat.S_IMODE(d.stat().st_mode)==0o700)
def idle():
    for p in Path('/proc').glob('[0-9]*'):
        try:
            comm=(p/'comm').read_text().strip()
            if comm.startswith(('npm ci','npm install','npm update','npm rebuild','npm exec','npm run build','yarn','pnpm','apt-get','dpkg')):return False
            if comm.startswith(('node','npm')):
                cmd=(p/'cmdline').read_bytes().replace(b'\0',b' ')
                if any(c in cmd for c in (b'install.js',b'next build',b'npm ci',b'npm install',b'prisma generate')):return False
        except (FileNotFoundError,ProcessLookupError):pass
    return True
def healthy():
    return subprocess.run(['/usr/bin/curl','-q','--max-time','10','-s','-o','/dev/null','-w','%{http_code}','http://127.0.0.1:4000/login'],stdout=subprocess.PIPE).stdout==b'200' and subprocess.run(['/usr/bin/systemctl','is-active','--quiet','importadora-erp.service']).returncode==0
def open_paths():
    out=set()
    for p in Path('/proc').glob('[0-9]*/fd/*'):
        try:out.add(os.readlink(p))
        except (FileNotFoundError,ProcessLookupError):pass
    return out
def digest(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        if f.read(2)!=b'\x1f\x8b':return None
        f.seek(0)
        for data in iter(lambda:f.read(262144),b''):h.update(data)
    return h.digest()
def plan(tsx,ff,cut):
    if safe(tsx):
        for p in tsx.iterdir():
            if not re.fullmatch('[0-9]{3,9}-[a-f0-9]{40}',p.name):continue
            s=stamp(p)
            if not s or max(s[2:4])>=cut or not 1<s[1]<16777216:continue
            try:
                obj=json.loads(p.read_bytes())
                if isinstance(obj,dict) and isinstance(obj.get('code'),str) and 'map' in obj:
                    yield ('tsx',[(p,s)],[])
            except (FileNotFoundError,ValueError,UnicodeError):pass
    if not safe(ff):return
    groups=collections.defaultdict(list)
    for p in ff.glob('*.body'):
        if not re.fullmatch('[a-f0-9]{128}[.]body',p.name):continue
        m=p.with_suffix('.json')
        s,t=stamp(p),stamp(m)
        if not s or not t or not 10485760<s[1]<104857600 or t[1]>65536:continue
        try:
            meta=json.loads(m.read_bytes())
            if not isinstance(meta,dict) or meta.get('statusCode')!=200:continue
            key=digest(p)
            if key and stamp(p)==s and stamp(m)==t:groups[key].append((s[2],p,s,m,t))
        except (FileNotFoundError,ValueError,UnicodeError):pass
    for items in groups.values():
        items.sort(reverse=True)
        keep=[(f,v) for _,p,s,m,t in items[:3] for f,v in ((p,s),(m,t))]
        for _,p,s,m,t in items[3:]:
            if max(*s[2:4],*t[2:4])<cut:yield ('ffmpeg',[(m,t),(p,s)],keep)
def main():
    assert sys.argv[1:] in ([],['--apply'])
    apply=bool(sys.argv[1:])
    if not idle() or not healthy():
        log('skipped_busy_or_unhealthy')
        return
    removed=collections.Counter()
    total=0
    cut=time.time_ns()-7*86400*10**9
    for i,(kind,items,keep) in enumerate(plan(TSX,FF,cut)):
        if i%500==0 or kind=='ffmpeg' and i%25==0:
            if not idle() or not healthy():
                log('paused_busy')
                break
            opened=open_paths()
        if not safe(items[0][0].parent):break
        if any(str(p) in opened or stamp(p)!=s for p,s in items+keep):continue
        if apply:
            for p,s in items:p.unlink()
        total+=sum(s[4] for _,s in items)
        removed[kind]+=1
    log('removed' if apply else 'preview','tsx',removed['tsx'],'ffmpeg',removed['ffmpeg'],'MiB',total//1048576)
    if not healthy():raise RuntimeError('service health check')
if __name__=='__main__':main()
