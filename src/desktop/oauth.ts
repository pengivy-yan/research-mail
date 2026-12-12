import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { identityFromResponse } from './oidc.ts'
import { emailAddress, type Config } from './accounts.ts'

export type Provider = 'google'|'microsoft'
export type Client = { id:string; pin?:string }
export type Token = { access:string; refresh:string; expires:number }
export class OAuthError extends Error {}
const fail=(s:string):never=>{throw new OAuthError(s)}
export const provider=(p:unknown):Provider=>p==='google'||p==='microsoft'?p:fail('未知的登录服务商。')
const options={
  google:{authorize:'https://accounts.google.com/o/oauth2/v2/auth',token:'https://oauth2.googleapis.com/token',
    scope:'openid email https://mail.google.com/'},
  microsoft:{authorize:'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',token:'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
    scope:'openid profile email offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send'}
}
export function client(p:Provider,id:unknown,pin:unknown):Client {
  const x=typeof id==='string'?id.trim():'', y=typeof pin==='string'?pin.trim():''
  if(p==='google'){
    if(!/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i.test(x)||!y||y.length>512||!/^[-\w]+$/.test(y))
      return fail('请填写 Google 桌面应用注册的 Client ID 和 Client secret，不是邮箱密码。')
    return {id:x,pin:y}
  }
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x))return fail('请填写 Microsoft 应用注册的应用程序（客户端）ID。')
  return {id:x}
}
export function mailProfile(p:Provider,input:unknown):Config {
  const email=emailAddress(input)
  return {email,user:email,imap:{host:p==='google'?'imap.gmail.com':'outlook.office365.com',port:993,mode:'tls'},
    smtp:p==='google'?{host:'smtp.gmail.com',port:465,mode:'tls'}:{host:'smtp-mail.outlook.com',port:587,mode:'starttls'}}
}
export function authorizeURL(p:Provider,c:Client,redirect:string,state:string,verifier:string,nonce:string):string {
  const url=new URL(options[p].authorize)
  url.search=new URLSearchParams({client_id:c.id,redirect_uri:redirect,response_type:'code',scope:options[p].scope,
    state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',nonce,
    ...(p==='google'?{access_type:'offline',prompt:'consent'}:{prompt:'select_account'})}).toString()
  return url.href
}
async function token(p:Provider,c:Client,params:Record<string,string>,old=''):Promise<Token & {idToken?:string}> {
  let r:Response
  try {
    r=await fetch(options[p].token,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({...params,client_id:c.id,...(p==='google'&&c.pin?{client_secret:c.pin}:{})}),
      signal:AbortSignal.timeout(15000),redirect:'error'})
  } catch {return fail('无法连接官方授权服务器，请检查网络后再试。')}
  const data=await r.json().catch(()=>({})) as Record<string,unknown>
  if(!r.ok||typeof data.access_token!=='string'||!data.access_token){
    if(data.error==='invalid_grant')return fail('授权已过期或被撤销，请用官方登录按钮重新连接邮箱。')
    if(data.error==='invalid_client'||data.error==='unauthorized_client')return fail('应用注册信息未获接受，请检查本机的 OAuth 应用设置。')
    return fail('官方授权未完成。请检查应用的邮箱权限、回调地址和测试用户设置。')
  }
  const refresh=typeof data.refresh_token==='string'?data.refresh_token:old
  if(!refresh)return fail('服务商未发放可续期授权，请重新登录并同意邮件权限。')
  const seconds=typeof data.expires_in==='number'?data.expires_in:3600
  return {access:data.access_token,refresh,expires:Date.now()+Math.max(0,seconds)*1000,idToken:typeof data.id_token==='string'?data.id_token:undefined}
}
export function refreshAccess(p:Provider,c:Client,refresh:string) {
  return token(p,c,{grant_type:'refresh_token',refresh_token:refresh},refresh)
}
export async function browserLogin(p:Provider,c:Client,open:(url:string)=>Promise<void>):Promise<{token:Token;email:string}> {
  const state=randomBytes(32).toString('base64url'), verifier=randomBytes(48).toString('base64url'), nonce=randomBytes(32).toString('base64url')
  const server=createServer({maxHeaderSize:8192})
  server.requestTimeout=10000
  server.headersTimeout=10000
  let redirect='', expectedHost=''
  const controller=new AbortController()
  let timer:NodeJS.Timeout|undefined
  try {
    await new Promise<void>((resolve,reject)=>{
      server.once('error',reject)
      server.listen(0,'127.0.0.1',()=>{server.off('error',reject);resolve()})
    }).catch(()=>fail('无法开启本机授权回调，请稍后重试。'))
    const addr=server.address()
    if(!addr||typeof addr==='string')return fail('无法取得本机授权回调地址。')
    expectedHost=(p==='microsoft'?'localhost':'127.0.0.1')+':'+addr.port
    redirect='http://'+expectedHost+'/oauth/callback'
    const code=await new Promise<string>((resolve,reject)=>{
      const denied=()=>reject(new OAuthError('授权已取消、超时或浏览器无法打开。'))
      controller.signal.addEventListener('abort',denied,{once:true})
      timer=setTimeout(()=>controller.abort(),150000)
      server.on('error',denied)
      server.on('request',(req,res)=>{
        const response=(status:number,body:string)=>{
          res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Connection':'close'})
          res.end(body)
        }
        if(req.method!=='GET'||req.headers.host!==expectedHost||!req.url?.startsWith('/oauth/callback?')){response(404,'Not found');return}
        const query=new URLSearchParams(req.url.slice('/oauth/callback?'.length)), returned=query.get('state')??''
        if(returned.length!==state.length||Buffer.byteLength(returned)!==state.length||!timingSafeEqual(Buffer.from(returned),Buffer.from(state))){
          response(400,'Invalid request');return
        }
        const code=query.get('code')
        if(query.has('error')||!code||code.length>4096||query.getAll('code').length!==1){
          response(400,'授权未完成，请返回 Research Mail。');denied();return
        }
        response(200,'已收到授权结果，请返回 Research Mail 完成邮箱验证。')
        resolve(code)
      })
      void open(authorizeURL(p,c,redirect,state,verifier,nonce)).catch(()=>controller.abort())
    })
    const {idToken,...tokens}=await token(p,c,{grant_type:'authorization_code',code,redirect_uri:redirect,code_verifier:verifier})
    if(!idToken)return fail('官方授权没有返回帐号身份，未添加邮箱。')
    let email:string
    try{email=await identityFromResponse(p,idToken,c.id,nonce)}
    catch{return fail('无法验证官方帐号身份或读取邮箱地址，未添加邮箱。')}
    return {token:tokens,email}
  } finally {
    if(timer)clearTimeout(timer)
    server.close()
    server.closeAllConnections()
  }
}
