import nodemailer from 'nodemailer'
import { simpleParser } from 'mailparser'
const root='https://gmail.googleapis.com/gmail/v1/users/me'
const messageId=/^[a-z0-9_-]{1,128}$/i
const labelId=/^[a-z0-9_-]{1,120}$/i
const maxMail=4_000_000
type ObjectData=Record<string,unknown>
type GmailReason='network'|'permission'|'missing'|'oversize'|'invalid'
export class GmailError extends Error {
  readonly reason:GmailReason
  constructor(reason:GmailReason) { super('Gmail '+reason); this.reason=reason }
}
const record=(o:unknown):ObjectData=>o!==null&&typeof o==='object'?o as ObjectData:{}
const records=(o:unknown):ObjectData[]=>Array.isArray(o)?o.map(record):[]
const string=(v:unknown)=>typeof v==='string'?v:''
const size=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:undefined
async function request(path:string,access:string,body?:string,limit=1_000_000) {
  let r:Response
  try{
    r=await fetch(root+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+access,
      ...(body?{'Content-Type':'application/json'}:{})},body,redirect:'error',signal:AbortSignal.timeout(18000)})
  }catch{throw new GmailError('network')}
  if(!r.ok){
    await r.body?.cancel().catch(()=>{})
    throw new GmailError(r.status===401||r.status===403?'permission':r.status===404?'missing':'network')
  }
  if(!r.body)throw new GmailError('invalid')
  const reader=r.body.getReader()
  const chunks:Buffer[]=[]
  let count=0
  try{
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      count+=value.byteLength
      if(count>limit){await reader.cancel().catch(()=>{});throw new GmailError('oversize')}
      chunks.push(Buffer.from(value))
    }
  } catch(e){throw e instanceof GmailError?e:new GmailError('network')}
  finally{reader.releaseLock()}
  try{return record(JSON.parse(Buffer.concat(chunks).toString('utf8')))}
  catch{throw new GmailError('invalid')}
}
export async function verifyGmailAPI(access:string,expected:string) {
  const p=await request('/profile',access)
  if(string(p.emailAddress).toLowerCase()!==expected.toLowerCase())throw new GmailError('invalid')
}
const labels:Record<string,string>={INBOX:'收件箱',SENT:'已发送',DRAFT:'草稿',STARRED:'已加星标',IMPORTANT:'重要',SPAM:'垃圾邮件',TRASH:'已删除'}
export async function gmailFolders(access:string) {
  const all=records((await request('/labels',access)).labels)
  return [{path:'INBOX',name:labels.INBOX},...all.filter(v=>{
    const id=string(v.id)
    return id!=='INBOX'&&labelId.test(id)&&(Object.hasOwn(labels,id)||v.type==='user')
  }).slice(0,50).map(v=>({path:string(v.id),name:(labels[string(v.id)]||string(v.name)||string(v.id)).slice(0,250)}))]
}
export async function gmailList(access:string,label:string) {
  if(!labelId.test(label))throw new GmailError('invalid')
  const params=new URLSearchParams({labelIds:label,maxResults:'40'})
  if(label==='SPAM'||label==='TRASH')params.set('includeSpamTrash','true')
  const [page,details]=await Promise.all([request('/messages?'+params,access),request('/labels/'+encodeURIComponent(label),access)])
  const ids=records(page.messages).map(m=>string(m.id)).filter(x=>messageId.test(x)).slice(0,40)
  const meta=new URLSearchParams({format:'metadata'})
  meta.append('metadataHeaders','Subject')
  meta.append('metadataHeaders','From')
  const items=[]
  for(let i=0;i<ids.length;i+=6){
    const chunk=await Promise.all(ids.slice(i,i+6).map(async id=>{
      let m:ObjectData
      try{m=await request('/messages/'+encodeURIComponent(id)+'?'+meta,access)}
      catch(e){if(e instanceof GmailError&&e.reason==='missing')return null;throw e}
      const h=records(record(m.payload).headers)
      const header=(name:string)=>string(h.find(v=>string(v.name).toLowerCase()===name)?.value)
      const time=new Date(Number(string(m.internalDate)))
      return {uid:id,subject:header('subject').slice(0,400)||'（无主题）',from:header('from').slice(0,250)||'未知发件人',
        date:string(m.internalDate)&&!Number.isNaN(time.valueOf())?time.toISOString():'',unread:Array.isArray(m.labelIds)&&m.labelIds.includes('UNREAD'),size:size(m.sizeEstimate)??0}
    }))
    for(const item of chunk)if(item)items.push(item)
  }
  return {version:'gmail-v1',total:size(details.messagesTotal)??size(page.resultSizeEstimate)??items.length,items}
}
export async function gmailRead(access:string,label:string,id:unknown,version:unknown) {
  if(typeof id!=='string'||!messageId.test(id)||!labelId.test(label)||version!=='gmail-v1')throw new GmailError('invalid')
  const path='/messages/'+encodeURIComponent(id)
  const tooBig={text:'此邮件超过 4 MB，请在 Gmail 网页端查看完整内容。',attachments:[]}
  const m=await request(path+'?format=minimal',access)
  if(!Array.isArray(m.labelIds)||!m.labelIds.includes(label))throw new GmailError('missing')
  if((size(m.sizeEstimate)??0)>maxMail)return tooBig
  let raw:string
  try{raw=string((await request(path+'?format=raw',access,undefined,Math.ceil(maxMail*4/3)+50_000)).raw)}
  catch(e){if(e instanceof GmailError&&e.reason==='oversize')return tooBig;throw e}
  if(!raw||!/^[a-z0-9_=-]+$/i.test(raw))throw new GmailError('invalid')
  const bytes=Buffer.from(raw,'base64url')
  if(bytes.length>maxMail)return tooBig
  const parsed=await simpleParser(bytes,{skipImageLinks:true,skipTextToHtml:true})
  return {text:(parsed.text||'（没有可显示的文本）').slice(0,150000),
    attachments:parsed.attachments.slice(0,40).map(a=>({name:(a.filename||'未命名附件').slice(0,200),size:a.size}))}
}
export async function sendGmail(access:string,email:string,to:string,subject:string,text:string) {
  const t=nodemailer.createTransport({streamTransport:true,buffer:true,newline:'windows'})
  const m=await t.sendMail({from:email,to,subject,text,disableFileAccess:true,disableUrlAccess:true})
  if(!Buffer.isBuffer(m.message))throw new Error('Gmail message encoding failed')
  const delivered=await request('/messages/send',access,JSON.stringify({raw:m.message.toString('base64url')}))
  if(typeof delivered.id!=='string'||!delivered.id)throw new Error('Gmail API delivery unconfirmed')
}