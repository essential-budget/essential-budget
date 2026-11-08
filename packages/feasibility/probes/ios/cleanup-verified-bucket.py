"""Delete only the exact verified test bucket after verifier-resource absence is established."""

if not __debug__:
    raise RuntimeError("Optimized Python would disable required fixture checks")
import json,os,pathlib,subprocess,sys
repository=pathlib.Path(__file__).resolve().parents[4]
assert len(sys.argv)==2, 'Provide the private cloud ledger path'
path=pathlib.Path(sys.argv[1]).resolve()
assert path.is_relative_to(repository / '.local') and path.name=='ledger.json'
ledger=json.loads(path.read_text());assert ledger.get('archiveIntegrity',{}).get('zipCrcVerified') is True
verifier_path=pathlib.Path(ledger['verifierLedger']).resolve()
assert verifier_path.is_relative_to(repository / '.local') and verifier_path.name=='ledger.json'
verifier=json.loads(verifier_path.read_text());assert len(verifier.get('independentAbsence',{}))==5 and all(verifier['independentAbsence'].values())
env=dict(os.environ,CLOUDSDK_PYTHON=sys.executable)
def run(name,args):
 p=subprocess.run(['gcloud',*args,'--project='+ledger['project'],'--quiet'],capture_output=True,env=env,timeout=180)
 (path.parent/(name+'.stdout')).write_bytes(p.stdout);(path.parent/(name+'.stderr')).write_bytes(p.stderr)
 assert p.returncode==0,name+' failed; private logs retained'
 return p.stdout
observed=json.loads(run('verified-bucket-identity',['storage','buckets','describe','gs://'+ledger['bucket'],'--format=json']))
assert all(ledger['bucketObservation'].get(k) and observed.get(k)==ledger['bucketObservation'][k] for k in ['name','generation','creation_time'])
run('verified-bucket-delete',['storage','rm','--recursive','gs://'+ledger['bucket']])
listing=json.loads(run('verified-bucket-absence',['storage','buckets','list','--format=json']))
assert not any(x.get('name')==ledger['bucket'] for x in listing)
ledger['bucketAbsenceAudited']=True;ledger['awaitingArchiveVerification']=False;path.write_text(json.dumps(ledger,indent=2))
print('Verified archive bucket independently absent')
