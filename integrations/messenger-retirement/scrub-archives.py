"""Rewrite existing database archives without retired-channel rows; never dump live data."""
import collections,gzip,hashlib,json,os,re,shutil,subprocess,sys
from pathlib import Path

IDENT=r'(?:"[^"]+"|\w+)'
COPY=re.compile(r'^COPY public\.('+IDENT+r') \(([^)]+)\) FROM stdin;')
def unquote(value):return value.strip().strip('"')
def columns(value):return tuple(unquote(c) for c in value.split(','))
def key(row,cols):return tuple(row.get(c,r'\N') for c in cols)
def records(lines):
 table=None;cols=()
 for line in lines:
  if table:
   if line.rstrip('\n')==r'\.':table=None
   else:yield table,dict(zip(cols,line.rstrip('\n').split('\t')))
  else:
   match=COPY.match(line)
   if match:table=unquote(match[1]);cols=columns(match[2])

def archive_lines(file,*options):
 process=subprocess.Popen(['nice','-n','15','pg_restore','--no-owner','--no-privileges','--file=-',*options,str(file)],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
 try:
  yield from process.stdout
 finally:
  process.stdout.close()
  error=process.stderr.read();code=process.wait()
  if code:raise RuntimeError('pg_restore failed: '+error[:300])

def deletion_plan(rows,primary,foreign):
 wa_conversations={r['id'] for t,r in rows if t=='Conversation' and r.get('channel','').lower()=='whatsapp'}
 contacts={r['contactId'] for t,r in rows if t=='Conversation' and r['id'] in wa_conversations}
 contacts.update(r['id'] for t,r in rows if t=='ChatContact' and r.get('channel','').lower()=='whatsapp')
 contacts.difference_update(r['contactId'] for t,r in rows if t=='Conversation' and r['id'] not in wa_conversations)
 deleted=collections.defaultdict(set)
 references=collections.defaultdict(set)
 referenced_cols=collections.defaultdict(set)
 for child,childcols,parent,parentcols in foreign:referenced_cols[parent].add(parentcols)
 def add(table,row):
  row_key=key(row,primary[table])
  if row_key in deleted[table]:return False
  deleted[table].add(row_key)
  for cols in referenced_cols[table]:references[table,cols].add(key(row,cols))
  return True
 for table,row in rows:
  retired=(table=='Conversation' and row['id'] in wa_conversations) or (table=='ChatContact' and row['id'] in contacts) or 'whatsapp' in table.lower() or 'ycloud' in table.lower()
  if table not in ['Conversation','ChatContact'] and row.get('channel','').lower()=='whatsapp':retired=True
  if table=='ShopAssistantLog' and row.get('sessionId') in wa_conversations:retired=True
  if retired:add(table,row)
 by_child=collections.defaultdict(list)
 for child,childcols,parent,parentcols in foreign:by_child[child].append((childcols,parent,parentcols))
 for _ in range(30):
  count=0
  for table,row in rows:
   if key(row,primary[table]) in deleted[table]:continue
   if any(key(row,childcols) in references[parent,parentcols] for childcols,parent,parentcols in by_child[table]):count+=add(table,row)
  if not count:break
 else:raise RuntimeError('Dependency graph did not converge')
 return deleted

def scrub(file):
 schema=''.join(archive_lines(file,'--schema-only'))
 primary={unquote(t):columns(cols) for t,cols in re.findall(r'ALTER TABLE ONLY public\.('+IDENT+r')\s+ADD CONSTRAINT [^;]+? PRIMARY KEY \(([^)]+)\);',schema)}
 foreign=[(unquote(t),columns(c),unquote(p),columns(pc)) for t,c,p,pc in re.findall(r'ALTER TABLE ONLY public\.('+IDENT+r')\s+ADD CONSTRAINT [^;]+? FOREIGN KEY \(([^)]+)\) REFERENCES public\.('+IDENT+r')\(([^)]+)\)',schema)]
 important={'Conversation','ChatContact','WhatsappIntegration','RockyAiConversation','SuperBotEvent','ShopAssistantLog','SocialAdvisorQueue','SocialAdvisorQueueState'}
 for _ in range(20):
  expanded=important|{child for child,_,parent,_ in foreign if parent in important}
  if expanded==important:break
  important=expanded
 needed=collections.defaultdict(set)
 for table,cols in primary.items():needed[table].update(cols)
 for child,cc,parent,pc in foreign:needed[child].update(cc);needed[parent].update(pc)
 for table in important:needed[table].update(['id','channel','contactId','sessionId'])
 rows=[];counts=collections.Counter()
 for table,row in records(archive_lines(file,'--data-only')):
  counts[table]+=1
  if table in important or 'whatsapp' in table.lower() or 'ycloud' in table.lower():
   assert table in primary,'No primary key for affected table '+table
   rows.append((table,{c:v for c,v in row.items() if c in needed[table]}))
 deleted=deletion_plan(rows,primary,foreign)
 out=file.with_suffix('.without-whatsapp.sql.gz')
 tmp=out.with_suffix(out.suffix+'.partial')
 removed=collections.Counter();written=collections.Counter();table=None;cols=()
 with gzip.open(tmp,'wt',encoding='utf-8',compresslevel=3) as target:
  for line in archive_lines(file):
   if table:
    if line.rstrip('\n')==r'\.':table=None
    else:
     values=line.rstrip('\n').split('\t');row=dict(zip(cols,values))
     if table in primary and key(row,primary[table]) in deleted[table]:removed[table]+=1;continue
     if table=='StoreSettings':
      for i,col in enumerate(cols):
       if re.search('whatsapp|ycloud',col,re.I) and values[i]!=r'\N':
        declaration=re.search(r'^\s*"?'+re.escape(col)+r'"?\s+([^\n]+)',schema,re.M)
        spec=declaration[1].lower() if declaration else ''
        values[i]=r'\N' if 'not null' not in spec else 'f' if 'boolean' in spec else '0' if 'integer' in spec else ''
      line='\t'.join(values)+'\n'
     written[table]+=1
   else:
    match=COPY.match(line)
    if match:table=unquote(match[1]);cols=columns(match[2])
   target.write(line)
 for name,count in counts.items():assert written[name]+removed[name]==count,'Archive row mismatch: '+name
 check=collections.Counter()
 with gzip.open(tmp,'rt',encoding='utf-8') as source:
  for name,row in records(source):
   assert not (name in primary and key(row,primary[name]) in deleted[name]),'Retired data remained'
   check[name]+=1
 assert check==+written,'Compressed archive validation failed'
 os.chmod(tmp,0o600);tmp.replace(out)
 file.unlink()
 return {'removedRows':dict(+removed),'preservedRows':sum(written.values()),'archive':str(out)}

def self_test():
 rows=[('ChatContact',{'id':'shared','channel':'WHATSAPP'}),('ChatContact',{'id':'exclusive','channel':'WHATSAPP'}),('Conversation',{'id':'wa','channel':'WHATSAPP','contactId':'shared'}),('Conversation',{'id':'wa2','channel':'WHATSAPP','contactId':'exclusive'}),('Conversation',{'id':'tg','channel':'TELEGRAM','contactId':'shared'}),('ChatMessage',{'id':'m1','conversationId':'wa'}),('ChatMessage',{'id':'m2','conversationId':'tg'})]
 primary={t:('id',) for t,r in rows}
 foreign=[('Conversation',('contactId',),'ChatContact',('id',)),('ChatMessage',('conversationId',),'Conversation',('id',))]
 result=deletion_plan(rows,primary,foreign)
 assert result['ChatContact']=={('exclusive',)}
 assert result['Conversation']=={('wa',),('wa2',)}
 assert result['ChatMessage']=={('m1',)}
 print('Backup redaction preserves shared contacts and other channels.')

if __name__=='__main__':
 self_test()
 if '--apply' in sys.argv:
  cache={};results=[]
  bases=[Path('/home/IMPORTADORA-backups'),Path('/home/IMPORTADORA-releases'),Path('/home/IMPORTADORA')]
  candidates=[]
  for base in bases:
   if not base.exists():continue
   for folder,dirs,files in os.walk(base,followlinks=False):
    dirs[:]=[d for d in dirs if d not in ['node_modules','.git','public','cache']]
    candidates.extend(Path(folder)/name for name in files if name.endswith('.dump'))
  for file in candidates:
   resolved=file.resolve()
   assert any(resolved.is_relative_to(base.resolve()) for base in bases),'Backup escaped permitted roots'
   if not file.stat().st_size:file.unlink();continue
   digest=hashlib.sha256(file.read_bytes()).hexdigest()
   if digest in cache:
    target=file.with_suffix('.without-whatsapp.sql.gz');shutil.copy2(cache[digest],target);file.unlink()
    result={'archive':str(target),'reusedSanitizedArchive':True}
   else:
    result=scrub(file);cache[digest]=Path(result['archive'])
   results.append(result);print(json.dumps(result),flush=True)
  Path('/home/IMPORTADORA-builds/messenger-urgent-20261204/scrub-result.json').write_text(json.dumps(results,indent=2))
  print('BACKUPS_SCRUBBED',len(results),flush=True)
