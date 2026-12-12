import { createPublicKey, verify, type JsonWebKey } from 'node:crypto'
import { emailAddress } from './accounts.ts'

const identities={
  google:{endpoint:'https://www.googleapis.com/oauth2/v3/certs',issuers:['https://accounts.google.com','accounts.google.com']},
  microsoft:{endpoint:'https://login.microsoftonline.com/consumers/discovery/v2.0/keys',
    issuers:['https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0']}
}
export type IdentityProvider=keyof typeof identities
type SigningKey=JsonWebKey & {kid?:string;use?:string;alg?:string}
const parse=(s:string)=>JSON.parse(Buffer.from(s,'base64url').toString('utf8')) as Record<string,unknown>
export function emailFromSignedToken(p:IdentityProvider,raw:string,audience:string,nonce:string,keys:SigningKey[],now=Date.now()/1000) {
  const parts=raw.split('.')
  if(raw.length>24576||parts.length!==3||parts.some(s=>!s||!/^[-_a-zA-Z0-9]+$/.test(s)))throw new Error('Invalid token format')
  const h=parse(parts[0]),v=parse(parts[1])
  const jwk=keys.find(k=>typeof h.kid==='string'&&k.kid===h.kid&&k.kty==='RSA'&&(!k.use||k.use==='sig')&&(!k.alg||k.alg==='RS256'))
  if(h.alg!=='RS256'||!jwk||!verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),createPublicKey({key:jwk,format:'jwk'}),Buffer.from(parts[2],'base64url')))
    throw new Error('Invalid identity signature')
  if(!identities[p].issuers.includes(String(v.iss))||v.aud!==audience||(v.azp!==undefined&&v.azp!==audience)||v.nonce!==nonce||
    typeof v.exp!=='number'||v.exp<now-60||typeof v.iat!=='number'||v.iat>now+60||
    (v.nbf!==undefined&&(typeof v.nbf!=='number'||v.nbf>now+60))||typeof v.sub!=='string'||!v.sub)
    throw new Error('Invalid identity claims')
  if(p==='google'){
    if(v.email_verified!==true)throw new Error('Email not verified')
    return emailAddress(v.email)
  }
  // Only use this as a mailbox locator; actual access is proved separately by IMAP.
  for(const name of [v.preferred_username,v.email]){
    try{return emailAddress(name)}catch{}
  }
  throw new Error('No usable mailbox address')
}
export async function identityFromResponse(p:IdentityProvider,raw:string,audience:string,nonce:string) {
  const response=await fetch(identities[p].endpoint,{signal:AbortSignal.timeout(12000),redirect:'error'})
  if(!response.ok)throw new Error('Identity keys unavailable')
  const data=await response.json() as {keys?:SigningKey[]}
  if(!Array.isArray(data.keys))throw new Error('Identity keys invalid')
  return emailFromSignedToken(p,raw,audience,nonce,data.keys)
}
