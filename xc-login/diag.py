import json, os, ssl, urllib.request, urllib.error
BASE='https://api.xingchiapi.com/api/v1'
UA='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
CTX=ssl._create_unverified_context()
RTF=os.path.expanduser('~/xc-login/rt.txt')

def req(method,path,body=None,token=None):
    data=json.dumps(body).encode() if body is not None else None
    h={'Accept':'application/json','User-Agent':UA}
    if data: h['Content-Type']='application/json'
    if token: h['Authorization']='Bearer '+token
    r=urllib.request.Request(BASE+path,data=data,headers=h,method=method)
    try:
        with urllib.request.urlopen(r,timeout=25,context=CTX) as x:
            return x.status, json.loads(x.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode() or '{}')

rt=open(RTF).read().strip()
st,j=req('POST','/auth/refresh',{'refresh_token':rt})
d=j.get('data') or {}
print('REFRESH',st,'has_at',bool(d.get('access_token')),'has_rt',bool(d.get('refresh_token')))
if d.get('refresh_token'):
    open(RTF,'w').write(d['refresh_token']); os.chmod(RTF,0o600)
    print('rt rotated, saved')
at=d.get('access_token')
if at:
    st2,j2=req('GET','/user/checkin',token=at)
    print('GET',st2,json.dumps(j2,ensure_ascii=False)[:400])
