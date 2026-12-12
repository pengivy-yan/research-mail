import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { get } from 'node:http'
import { test } from 'node:test'
import { authorizeURL, browserLogin, client, mailProfile, refreshAccess } from '../src/desktop/oauth.ts'
import { emailFromSignedToken } from '../src/desktop/oidc.ts'

const google=client('google','123-example.apps.googleusercontent.com','demo-pin')
const ms=client('microsoft','11111111-2222-3333-4444-555555555555',undefined)
const keys=generateKeyPairSync('rsa',{modulusLength:2048})
const jwk={...keys.publicKey.export({format:'jwk'}),kid:'unit-test',use:'sig',alg:'RS256'}
const base64=(x:unknown)=>Buffer.from(JSON.stringify(x)).toString('base64url')
function makeJWT(value:Record<string,unknown>){
  const head=base64({alg:'RS256',kid:'unit-test'})+'.'+base64(value)
  return head+'.'+sign('RSA-SHA256',Buffer.from(head),keys.privateKey).toString('base64url')
}
const request=(url:URL)=>new Promise<number>((resolve,reject)=>get(url,res=>{res.resume();res.on('end',()=>resolve(res.statusCode??0))}).on('error',reject))
const msIssuer='https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0'
const gIssuer='https://accounts.google.com'
const claims=(iss:string,aud:string,nonce:string)=>({iss,aud,nonce,sub:'anon',iat:Date.now()/1000,exp:Date.now()/1000+3600})

test('direct browser URL contains no email hint or credential',()=>{
  for(const [p,c,host] of [['google',google,'accounts.google.com'],['microsoft',ms,'login.microsoftonline.com']] as const){
    const u=new URL(authorizeURL(p,c,'http://localhost:888/oauth/callback','state','verifier','nonce'))
    assert.equal(u.hostname,host)
    assert.equal(u.searchParams.get('code_challenge_method'),'S256')
    assert.equal(u.searchParams.has('client_secret'),false)
    assert.equal(u.searchParams.has('login_hint'),false)
    assert.equal(u.searchParams.get('nonce'),'nonce')
    assert.match(u.searchParams.get('scope')??'',/openid/)
  }
  assert.equal(mailProfile('microsoft','u@outlook.com').smtp.mode,'starttls')
})
test('signed Microsoft identity selects mailbox; bad nonce, issuer, audience and signature are rejected',()=>{
  const v={...claims(msIssuer,ms.id,'n'),preferred_username:'person@outlook.com'}
  const jwt=makeJWT(v)
  assert.equal(emailFromSignedToken('microsoft',jwt,ms.id,'n',[jwk]),'person@outlook.com')
  assert.throws(()=>emailFromSignedToken('microsoft',jwt,ms.id,'other',[jwk]))
  assert.throws(()=>emailFromSignedToken('microsoft',jwt,google.id,'n',[jwk]))
  assert.throws(()=>emailFromSignedToken('microsoft',makeJWT({...v,iss:gIssuer}),ms.id,'n',[jwk]))
  const altered=jwt.split('.');altered[1]=base64({...v,preferred_username:'other@outlook.com'})
  assert.throws(()=>emailFromSignedToken('microsoft',altered.join('.'),ms.id,'n',[jwk]))
  assert.throws(()=>emailFromSignedToken('google',makeJWT({...claims(gIssuer,google.id,'n'),email:'u@gmail.com',email_verified:false}),google.id,'n',[jwk]))
})
test('real localhost callback derives Google address without prefill; token renewal uses mock endpoint',async()=>{
  const original=globalThis.fetch
  let calls=0,nonce=''
  globalThis.fetch=async(url,opts)=>{
    if(url==='https://www.googleapis.com/oauth2/v3/certs')return Response.json({keys:[jwk]})
    assert.equal(url,'https://oauth2.googleapis.com/token')
    calls++
    const fields=opts?.body as URLSearchParams
    if(calls===1){
      assert.equal(fields.get('code'),'test-code')
      assert.match(fields.get('code_verifier')??'',/^[\w-]{43,128}$/)
      const id_token=makeJWT({...claims(gIssuer,google.id,nonce),email:'browser@gmail.com',email_verified:true})
      return Response.json({access_token:'faux-access',refresh_token:'faux-refresh',id_token,expires_in:3600})
    }
    assert.equal(fields.get('refresh_token'),'faux-refresh')
    return Response.json({access_token:'new-access',expires_in:3600})
  }
  try{
    const result=await browserLogin('google',google,async url=>{
      const u=new URL(url),cb=new URL(u.searchParams.get('redirect_uri')??'')
      nonce=u.searchParams.get('nonce')??''
      assert.equal(cb.hostname,'127.0.0.1')
      cb.searchParams.set('state','wrong');cb.searchParams.set('code','test-code')
      assert.equal(await request(cb),400);assert.equal(calls,0)
      cb.searchParams.set('state',u.searchParams.get('state')??'')
      assert.equal(await request(cb),200)
    })
    assert.equal(result.email,'browser@gmail.com')
    assert.equal((await refreshAccess('google',google,result.token.refresh)).access,'new-access')
  }finally{globalThis.fetch=original}
})
