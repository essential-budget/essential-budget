"""Runs only on the disposable verifier host; credentials arrive through stdin."""

if not __debug__:
    raise RuntimeError("Optimized Python would disable required fixture checks")
import hashlib,json,os,pathlib,sys,tempfile,urllib.parse,urllib.request,zipfile
configuration=json.load(sys.stdin)
assert set(configuration)=={'bucket','object','generation','bytes','sha256','accessToken'}
assert configuration['object'].endswith('/download.zip')
assert 1_000_000_000 < configuration['bytes'] < 1_100_000_000
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None
url='https://storage.googleapis.com/storage/v1/b/'+urllib.parse.quote(configuration['bucket'],safe='')+'/o/'+urllib.parse.quote(configuration['object'],safe='')+'?alt=media&generation='+urllib.parse.quote(str(configuration['generation']),safe='')
request=urllib.request.Request(url,headers={'Authorization':'Bearer '+configuration.pop('accessToken')})
with tempfile.TemporaryDirectory(prefix='eb-ios-integrity-') as scratch:
    destination=pathlib.Path(scratch)/'download.zip'
    digest=hashlib.sha256();total=0
    with urllib.request.build_opener(NoRedirect).open(request,timeout=120) as response, destination.open('xb') as output:
        assert response.status==200
        assert int(response.headers['Content-Length'])==configuration['bytes']
        while chunk:=response.read(262144):
            total+=len(chunk);assert total<=configuration['bytes'];digest.update(chunk);output.write(chunk)
    assert total==configuration['bytes'] and digest.hexdigest()==configuration['sha256']
    with zipfile.ZipFile(destination) as archive:
        assert archive.namelist()==['key.age','00000001.age']
        assert archive.testzip() is None
        for name in archive.namelist():
            with archive.open(name) as part:assert part.read(22)==b'age-encryption.org/v1\n'
    print(json.dumps({'proof':'physical-safari-download-integrity','bytes':total,'sha256':digest.hexdigest(),'zipCrcVerified':True,'ageHeadersVerified':True}))
