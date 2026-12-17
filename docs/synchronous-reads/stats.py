from statistics import median
import json
from pathlib import Path
def records(path,name):
 r=[v for v in map(json.loads,Path(path).read_text().splitlines()) if v['name']==name and not v['warm']]
 assert len(r)==30
 return r
def compare(data,rows):
 print('| Metric | Registry 2.3.0 | Candidate | Change |\n|---|---:|---:|---:|')
 for name,metric in rows.items():
  a,b=[median(map(metric,r)) for r in data]
  print(f'| {name} | {a:,.2f} | {b:,.2f} | {100*(b/a-1):+.1f}% |')
pair=[records('pair/visits.jsonl',n) for n in ['before','after']]
for r in pair: assert all(i['clickMs'] is not None and not i['xhr'] for i in r)
compare(pair,{'LCP (ms)':lambda i:i['lcp'],'TTFB (ms)':lambda i:i['ttfb'],'First click (ms)':lambda i:i['clickMs'],'Main-thread CPU (ms)':lambda i:i['cpuMs'],'Transfer (bytes)':lambda i:i['bytes'],'Peak server RSS (MiB)':lambda i:i['rssKiB']/1024})
if Path('active.json').exists():
 print('\n## Active use with 1,000 tasks\n')
 active=json.loads(Path('active.json').read_text())['measurements']
 compare([[i for i in active if i['label']==name] for name in ['before','after']],{'Main-thread CPU (ms)':lambda i:i['mainThreadCpuMs'],'First append (ms)':lambda i:i['appendMs'][0],'Later appends (ms)':lambda i:median(i['appendMs'][1:]),'GPU process CPU (ms)':lambda i:i['gpuProcessCpuMs']})
