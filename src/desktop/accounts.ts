export type Server = {host:string;port:number;mode:'tls'|'starttls'}
export type Config = {email:string;user:string;imap:Server;smtp:Server}
export type Stored = Config & {cipher:string;oauth?:'google'|'microsoft'}
const domain = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
const localPart = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/i
const plain = (x:unknown):Record<string,unknown> => x !== null && typeof x === 'object' && !Array.isArray(x) ? x as Record<string,unknown> : {}
const input = (x:unknown) => typeof x==='string' ? x.trim() : ''
function server(value:unknown):Server {
  const x=plain(value),host=input(x.host).toLowerCase(),mode=x.mode
  const port=typeof x.port==='number'?x.port:/^[0-9]{1,5}$/.test(input(x.port))?Number(input(x.port)):0
  if(!domain.test(host)||/^\d+(?:\.\d+)+$/.test(host)||!Number.isInteger(port)||port<1||port>65535||
     (mode!=='tls'&&mode!=='starttls'))throw new Error('请输入邮件服务器的完整域名、有效端口和加密方式。')
  return {host,port,mode}
}
export function emailAddress(value:unknown):string {
  const email=input(value),[local,host,...extra]=email.split('@')
  if(email.length>254||!localPart.test(local)||!domain.test(host??'')||extra.length)throw new Error('请输入有效邮箱地址。')
  return email
}
export function config(value:unknown):Config {
  const x=plain(value),email=emailAddress(x.email),user=input(x.user)||email
  if(user.length>254||/[\x00-\x1f\x7f]/u.test(user))throw new Error('请输入有效登录用户名。')
  return {email,user,imap:server(x.imap),smtp:server(x.smtp)}
}

export const key=(email:string)=>email.toLowerCase()
export function savedRecords(value:unknown):Stored[] {
  if(!Array.isArray(value)||value.length>30)throw new Error('Invalid account list')
  const records=value.map((entry):Stored=>{
    const parsed=config(entry),cipher=plain(entry).cipher
    if(typeof cipher!=='string'||!cipher||cipher.length>8192||! /^[A-Za-z0-9+/=]+$/.test(cipher))throw new Error('Invalid credential')
    const oauth=plain(entry).oauth
    if(oauth!==undefined&&oauth!=='google'&&oauth!=='microsoft')throw new Error('Invalid OAuth provider')
    return {...parsed,cipher,oauth}
  })
  if(new Set(records.map(x=>key(x.email))).size!==records.length)throw new Error('Duplicate account')
  return records
}
export function legacy(value:unknown):Stored[] {
  const x=plain(value)
  if(!input(x.email).toLowerCase().endsWith('@163.com'))throw new Error('Invalid legacy account')
  return savedRecords([{...x,imap:{host:'imap.163.com',port:993,mode:'tls'},smtp:{host:'smtp.163.com',port:465,mode:'tls'}}])
}
export function upsert(accounts:Stored[],entry:Stored):Stored[] {
  const i=accounts.findIndex(a=>key(a.email)===key(entry.email))
  if(i===-1)return [...accounts,entry]
  return accounts.map((a,j)=>j===i?entry:a)
}
