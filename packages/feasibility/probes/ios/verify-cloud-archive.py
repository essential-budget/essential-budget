"""Opt-in cloud-only archive verification; uses the shared covered VM ownership guard."""

if not __debug__:
    raise RuntimeError("Optimized Python would disable required fixture checks")
import datetime,hashlib,json,os,pathlib,subprocess,sys,time,uuid
root=pathlib.Path(__file__).resolve().parent
repository=root.parents[3]
assert len(sys.argv)==2, 'Provide the private cloud ledger path'
cloud_path=pathlib.Path(sys.argv[1]).resolve()
assert cloud_path.is_relative_to(repository / '.local') and cloud_path.name=='ledger.json'
os.umask(0o077)
cloud=json.loads(cloud_path.read_text())
assert cloud.get('hasArchiveOutput') and cloud.get('awaitingArchiveVerification')
project=cloud['project']; token=str(uuid.uuid4()); name='eb-native-'+token; zone='us-central1-a';region='us-central1'
private=repository/'.local'/'ios-verifiers'/token;private.mkdir(parents=True,mode=0o700)
ledger={'project':project,'zone':zone,'token':token,'resources':[],'workload':'ios-download-integrity','cloudLedger':str(cloud_path)}
source=root/'verify-download-on-vm.py'; ledger['source_sha256']=hashlib.sha256(source.read_bytes()).hexdigest()
cloud['verifierLedger']=str(private/'ledger.json');cloud_path.write_text(json.dumps(cloud,indent=2))
env=dict(os.environ,CLOUDSDK_PYTHON=sys.executable); sequence=0

def save(): (private/'ledger.json').write_text(json.dumps(ledger,indent=2))
def command(step,args,parse=True,input_text=None,timeout=180,selected_project=None):
    global sequence
    sequence+=1
    with (private/f'{sequence:03d}-{step}.stdout').open('w+') as out,(private/f'{sequence:03d}-{step}.stderr').open('w') as err:
        p=subprocess.run(['gcloud',*args,'--quiet','--project='+(selected_project or project),*(['--format=json'] if parse else [])],input=input_text,text=True,stdout=out,stderr=err,env=env,timeout=timeout)
        assert p.returncode==0,step+' failed; private log retained'
        out.seek(0);return json.load(out) if parse else out.read()
def guard(observation):
    expected={k:ledger[k] for k in ['project','zone','token']};expected['id']=ledger['instance_id']
    subprocess.run(['bun','run','--cwd','packages/feasibility','verify:cloud-target'],input=json.dumps({'observation':observation,'expected':expected}),text=True,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=30)

def objects(value):
    if isinstance(value,list):
        for x in value:yield from objects(x)
    elif isinstance(value,dict):
        if 'name' in value and 'bucket' in value and 'size' in value:yield value
        else:
            for x in value.values():yield from objects(x)

save()
# Validate the exact owned bucket before reading any test output.
observed=command('bucket-identity',['storage','buckets','describe','gs://'+cloud['bucket']])
assert all(cloud['bucketObservation'].get(k) and observed.get(k)==cloud['bucketObservation'][k] for k in ['name','generation','creation_time'])
listing=command('list-artifacts',['storage','objects','list','gs://'+cloud['bucket']+'/**'])
items=list(objects(listing))
archives=[x for x in items if x['name'].endswith('/download.zip')]
receipts=[x for x in items if x['name'].endswith('/download-receipt.json')]
assert len(archives)==1 and len(receipts)==1, 'One pulled archive and import receipt required'
archive,receipt=archives[0],receipts[0]
assert int(receipt['size'])<4096
receipt_file=private/'import-receipt.json'
command('fetch-import-receipt',['storage','cp','gs://'+cloud['bucket']+'/'+receipt['name'],str(receipt_file)],parse=False)
expected=json.loads(receipt_file.read_text());assert expected['proof']=='physical-safari-file-import' and expected['zipSignature'] is True
assert int(archive['size'])==expected['bytes'] and 1_000_000_000<expected['bytes']<1_100_000_000
configuration={'bucket':cloud['bucket'],'object':archive['name'],'generation':archive['generation'],'bytes':expected['bytes'],'sha256':expected['sha256']}
ledger['archive']={k:configuration[k] for k in ['bytes','sha256','generation']};save()
try:
    image=command('resolve-image',['compute','images','describe-from-family','ubuntu-2404-lts-amd64'],selected_project='ubuntu-os-cloud');assert image.get('architecture')=='X86_64'
    for kind,group,scope,creation in [
        ('network',['compute','networks'],[],['--subnet-mode=custom']),
        ('subnet',['compute','networks','subnets'],['--region='+region],['--network='+name,'--range=10.77.0.0/24']),
        ('firewall',['compute','firewall-rules'],[],['--network='+name,'--direction=INGRESS','--action=ALLOW','--rules=tcp:22','--source-ranges=35.235.240.0/20','--target-tags='+name])]:
        [resource]=command('create-'+kind,[*group,'create',name,*scope,*creation,'--description=Disposable native test '+token]);ledger['resources'].append({'group':group,'scope':scope,'id':resource['id'],'selfLink':resource['selfLink']});save()
    [instance]=command('create-instance',['compute','instances','create',name,'--zone='+zone,'--machine-type=e2-standard-2','--image='+image['selfLink'],'--boot-disk-size=20GB','--boot-disk-type=pd-balanced','--boot-disk-auto-delete','--network='+name,'--subnet='+name,'--tags='+name,'--labels=essential-budget-native-run='+token,'--metadata=block-project-ssh-keys=TRUE,enable-oslogin=FALSE','--no-service-account','--no-scopes','--no-deletion-protection','--no-restart-on-failure','--max-run-duration=2h','--instance-termination-action=DELETE'],timeout=300)
    ledger['instance_id']=instance['id'];save();guard(command('observe-instance',['compute','instances','describe',name,'--zone='+zone]))
    key=private/'ssh-key';subprocess.run(['ssh-keygen','-q','-t','ed25519','-N','','-C','disposable-archive-probe','-f',str(key)],check=True)
    connection=['--zone='+zone,'--tunnel-through-iap','--ssh-key-file='+str(key),'--ssh-key-expire-after=1h','--ssh-flag=-T']
    for attempt in range(6):
        try:
            result=command('copy-verifier',['compute','ssh','probe@'+name,*connection,'--command=umask 077 && cat > /tmp/eb-archive-verify.py && sha256sum /tmp/eb-archive-verify.py'],parse=False,input_text=source.read_text(),timeout=120)
            assert result.split()[0]==ledger['source_sha256'];break
        except (AssertionError,subprocess.TimeoutExpired):
            if attempt==5:raise
            time.sleep(10)
    token_result=subprocess.run(['gcloud','auth','print-access-token'],capture_output=True,text=True,timeout=30,env=env);assert token_result.returncode==0
    configuration['accessToken']=token_result.stdout.strip();assert configuration['accessToken']
    try:
        output=command('verify-archive',['compute','ssh','probe@'+name,*connection,'--command=python3 /tmp/eb-archive-verify.py'],parse=False,input_text=json.dumps(configuration),timeout=600)
    finally:configuration.pop('accessToken',None);token_result=None
    result=json.loads(output);assert result['proof']=='physical-safari-download-integrity' and result['bytes']==expected['bytes'] and result['sha256']==expected['sha256'] and result['zipCrcVerified'] is True and result['ageHeadersVerified'] is True
    ledger['proof']=result;save();cloud=json.loads(cloud_path.read_text());cloud['archiveIntegrity']=result;cloud_path.write_text(json.dumps(cloud,indent=2));print('Physical Safari saved archive passes independent cloud SHA-256, ZIP CRC, and age-header verification',flush=True)
finally:
    if 'instance_id' in ledger:
        entries=command('observe-before-delete',['compute','instances','list','--filter=name='+name])
        if entries:
            assert len(entries)==1;guard(entries[0]);command('delete-instance',['compute','instances','delete',name,'--zone='+zone],parse=False,timeout=300)
        assert command('boot-disk-absence',['compute','disks','list','--filter=name='+name])==[]
    for resource in reversed(ledger['resources']):
        observed=command('observe-network-resource',[*resource['group'],'describe',name,*resource['scope']]);assert observed['id']==resource['id'] and observed['selfLink']==resource['selfLink'] and observed.get('description')=='Disposable native test '+token
        command('delete-network-resource',[*resource['group'],'delete',name,*resource['scope']],parse=False);resource['deleted']=True;save()
    audit={}
    for group in [['compute','instances'],['compute','disks'],['compute','firewall-rules'],['compute','networks','subnets'],['compute','networks']]:
        entries=command('independent-'+group[-1],[*group,'list']);assert not any(x.get('name')==name for x in entries);audit[group[-1]]=True
    ledger['independentAbsence']=audit;save();print('Integrity VM and all associated resources independently absent',flush=True)
