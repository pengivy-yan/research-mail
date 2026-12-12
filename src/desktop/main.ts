import { remoteEngine, remoteConfig, remoteNames, translateRemote, TranslationError, type RemoteEngine, type RemoteConfig } from './remote-translate.ts'
import { maxTranslationInput, translateMail } from './translate.ts'
import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, type IpcMainInvokeEvent } from 'electron'
import { readFile, writeFile, rename, rm, mkdir } from 'node:fs/promises'
import { mkdtempSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { failureKind, latestRange } from '../core.ts'
import nodemailer from 'nodemailer'
import { GmailError, gmailFolders, gmailList, gmailRead, sendGmail, verifyGmailAPI } from './gmail.ts'
import { OAuthError, client as validateClient, mailProfile, browserLogin, refreshAccess, type Provider, type Client, type Token } from './oauth.ts'
import { discoverAddress, hintAddress } from './discover.ts'
import { config, key, legacy, savedRecords, upsert, type Config, type Stored } from './accounts.ts'

const smoke = process.argv.includes('--research-mail-smoke')
const oauthDev=smoke||process.argv.includes('--oauth-developer-setup')
const smokeDir = smoke ? mkdtempSync(join(app.getPath('temp'), 'research-mail-smoke-')) : undefined
if (smokeDir) app.setPath('userData', smokeDir)
const page = join(__dirname, '../desktop/index.html')
const pageURL = pathToFileURL(page).href
let window: BrowserWindow
let busy = false
const file = () => join(app.getPath('userData'), 'accounts-v3.json')
class PublicError extends Error {}
const fail = (message: string): never => { throw new PublicError(message) }
const msg = {
  auth: '邮箱服务器拒绝认证。请确认 IMAP/SMTP 已开启，使用服务商允许的授权码或应用专用密码。',
  network: '连接超时或网络不可用，可稍后刷新。已保存的账户不会被清除。',
  tls: '服务器证书校验失败，已停止连接。请检查网络，不要关闭证书验证。',
  other: '邮箱操作没有完成。可重试，或在网页端检查邮箱设置。'
}
const known = new Set(Object.values(msg))

const recipient = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}$/i
function string(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max) return fail('请检查输入内容。')
  return value
}
type DesktopAccount = Config & ({secret:string; access?:never}|{access:string; secret?:never})
const clientsFile=()=>join(app.getPath('userData'),'oauth-clients-v1.json')
const accessCache=new Map<string,{cipher:string;token:Token}>()
async function clients():Promise<Partial<Record<Provider,string>>> {
  const data=await readJSON(clientsFile())
  return data&&typeof data==='object'?data as Partial<Record<Provider,string>>:{}
}
async function clientFor(p:Provider):Promise<Client> {
  const c=(await clients())[p]
  if(typeof c!=='string')throw new OAuthError('这个服务的网页登录尚未启用。需要先由应用开发者完成一次注册。')
  try {
    const x=JSON.parse(safeStorage.decryptString(Buffer.from(c,'base64'))) as Client
    return validateClient(p,x.id,x.pin)
  }catch{throw new OAuthError('无法读取网页登录设置，请重新配置本机应用注册。')}
}
async function saveJSON(path:string,value:unknown) {
  await mkdir(app.getPath('userData'),{recursive:true})
  const tmp=path+randomUUID()+'.tmp'
  try{await writeFile(tmp,JSON.stringify(value),{flag:'wx'});await rename(tmp,path)}
  finally{await rm(tmp,{force:true}).catch(()=>{})}
}

async function readJSON(path:string):Promise<unknown> {
  try { return JSON.parse(await readFile(path,'utf8')) }
  catch (err) { if((err as NodeJS.ErrnoException).code==='ENOENT') return undefined; throw err }
}
async function saved():Promise<Stored[]> {
  try {
    const data=await readJSON(file())
    if(data!==undefined)return savedRecords(data)
    const v2=await readJSON(join(app.getPath('userData'),'accounts-v2.json'))
    if(v2!==undefined)return savedRecords(v2)
    const old=await readJSON(join(app.getPath('userData'),'account-v1.json'))
    return old===undefined?[]:legacy(old)
  } catch { return fail('本地账户文件无法读取。') }
}
const outlookDisabled='此版本暂不支持 Outlook.com 邮箱。'
const isOutlook=(item:Stored)=>item.oauth==='microsoft'||hintAddress(item.email).kind==='oauth'
const publicAccounts=(items:Stored[])=>items.filter(item=>!isOutlook(item)).map(({email})=>({email}))
const activeOAuth=(raw:unknown):'google'=>raw==='google'?'google':fail(outlookDisabled)
async function getAccount(identity:unknown):Promise<DesktopAccount> {
  if(typeof identity!=='string'||identity.length>254)return fail('请先选择邮箱。')
  const data=(await saved()).find(a=>key(a.email)===key(identity))
  if(!data)return fail('找不到这个邮箱，请重新选择。')
  if(isOutlook(data))return fail(outlookDisabled)
  const {cipher,oauth,...profile}=data
  let secret:string
  try {secret=safeStorage.decryptString(Buffer.from(cipher,'base64'))}
  catch{return fail('当前 Windows 用户无法解密，请重新配置账户。')}
  if(!oauth)return {...profile,secret}
  if(smoke)return {...mailProfile(oauth,profile.email),access:'synthetic-access'}
  const cache=accessCache.get(key(data.email))
  if(cache?.cipher===cipher&&cache.token.expires>Date.now()+60000)return {...mailProfile(oauth,profile.email),access:cache.token.access}
  const t=await refreshAccess(oauth,await clientFor(oauth),secret)
  let activeCipher=cipher
  if(t.refresh!==secret){
    activeCipher=safeStorage.encryptString(t.refresh).toString('base64')
    await saveAccounts(upsert(await saved(),{...data,cipher:activeCipher}))
  }
  accessCache.set(key(data.email),{cipher:activeCipher,token:t})
  return {...mailProfile(oauth,profile.email),access:t.access}

}
async function saveAccounts(accounts:Stored[]) { await saveJSON(file(),accounts) }
function transport(account:DesktopAccount) {
  const {host,port,mode}=account.smtp
  return nodemailer.createTransport({host,port,secure:mode==='tls',requireTLS:mode==='starttls',
    auth:account.access?{type:'OAuth2',user:account.user,accessToken:account.access}:{user:account.user,pass:account.secret},tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},
    debug:false,logger:false,connectionTimeout:12000,greetingTimeout:10000,socketTimeout:20000})
}

async function withInbox<T>(account: DesktopAccount, run:(c:ImapFlow)=>Promise<T>):Promise<T> {
  const c = new ImapFlow({
    host:account.imap.host,port:account.imap.port,secure:account.imap.mode==='tls',doSTARTTLS:account.imap.mode==='starttls',auth:account.access?{user:account.user,accessToken:account.access}:{user:account.user,pass:account.secret},
    clientInfo:{name:'Research Mail',version:app.getVersion(),os:'Windows'},logger:false,
    disableAutoIdle:true,connectionTimeout:12000,greetingTimeout:10000,socketTimeout:20000,
    tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'}
  })
  c.on('error',()=>{})
  try { await c.connect(); return await run(c) }
  catch (err) {
    if (err instanceof PublicError || (err instanceof Error && known.has(err.message))) throw err
    return fail(msg[failureKind(err)])
  } finally { c.close() }
}
const fileRe = /[\x00-\x1f\x7f]/u
const gmailAccess=(a:DesktopAccount)=>a.access && a.imap.host==='imap.gmail.com'?a.access:undefined
async function gmail<T>(fn:()=>Promise<T>):Promise<T> {
  try{return await fn()}
  catch(e){
    if(e instanceof GmailError){
      if(e.reason==='permission')return fail('Gmail 未接受当前授权。请使用 Google 登录按钮重新授权邮件访问。')
      if(e.reason==='network')return fail('暂时无法连接 Gmail 官方 HTTPS 接口。请检查网络后重试。')
      if(e.reason==='missing')return fail('邮件或标签已移动或不存在，请刷新列表。')
    }
    return fail('Gmail 暂未返回可读取的数据，请刷新后重试。')
  }
}
async function folderList(ac:DesktopAccount) {
  return withInbox(ac,async c => {
    const items = await c.list()
    return [{path:'INBOX',name:'收件箱'}, ...items
      .filter(f=>f.path.toUpperCase()!=='INBOX' && f.path.length<=250 && !fileRe.test(f.path) && !f.flags.has('\\Noselect'))
      .slice(0,50).map(f=>({path:f.path,name:({ '\\Sent':'已发送','\\Drafts':'草稿箱','\\Junk':'垃圾邮件','\\Trash':'已删除','\\Archive':'归档' } as Record<string,string>)[f.specialUse ?? ''] ?? f.name}))]
  })
}
function mailDate(value: string|Date|undefined) { const dt = new Date(value ?? ''); return Number.isNaN(dt.valueOf()) ? '' : dt.toISOString() }
function mailbox(value:unknown) {
  const path = string(value,250)
  if (!path || fileRe.test(path)) return fail('无效的邮件文件夹。')
  return path
}
function route(name:string, fn:(...args:unknown[])=>Promise<unknown>,exclusive=true) {
  ipcMain.handle('research-mail:'+name, async (event:IpcMainInvokeEvent,...args:unknown[]) => {
    if (event.sender !== window?.webContents || event.senderFrame?.url !== pageURL || event.senderFrame !== event.sender.mainFrame) {
      return {ok:false,error:'无效的请求来源。'}
    }
    if (exclusive && busy) return {ok:false,error:'另一项操作正在进行，请稍候。'}
    if(exclusive)busy = true
    try { return {ok:true,data:await fn(...args)} }
    catch (err) { return {ok:false,error:(err instanceof PublicError || err instanceof OAuthError) ? err.message : '操作未完成，请重试。'} }
    finally { if(exclusive)busy = false }
  })
}
const translationFile=()=>join(app.getPath('userData'),'translation-providers-v1.json')
async function translationRecords():Promise<Record<string,string>>{
  const data=await readJSON(translationFile())
  return data&&typeof data==='object'&&!Array.isArray(data)?data as Record<string,string>:{}
}
async function translationSetting(engine:RemoteEngine):Promise<RemoteConfig|undefined>{
  const encoded=(await translationRecords())[engine]
  if(typeof encoded!=='string')return
  if(!safeStorage.isEncryptionAvailable())return fail('Windows 加密不可用，无法读取翻译配置。')
  try{
    const data=JSON.parse(safeStorage.decryptString(Buffer.from(encoded,'base64'))) as RemoteConfig
    return remoteConfig(engine,{key:data.key,model:data.model,endpoint:engine==='deepl'?(data.endpoint.includes('api-free')?'free':'pro'):data.endpoint})
  }catch{return fail('无法读取翻译配置，请移除后重新保存。')}
}
let translating=false
app.whenReady().then(async () => {
  route('translation-config',async raw=>{
    const cfg=await translationSetting(remoteEngine(raw))
    return cfg?{configured:true,endpoint:cfg.endpoint,model:cfg.model}:{configured:false}
  })
  route('translation-save',async (raw,fields)=>{
    const engine=remoteEngine(raw)
    if(!safeStorage.isEncryptionAvailable())return fail('Windows 加密不可用，未保存翻译密钥。')
    const existing=await translationSetting(engine)
    const cfg=remoteConfig(engine,fields,existing?.key)
    if(existing&&existing.endpoint!==cfg.endpoint&&(!fields||typeof fields!=='object'||!('key' in fields)||typeof fields.key!=='string'||!fields.key.trim()))
      return fail('服务地址有变化，请重新输入对应的密钥。')
    await saveJSON(translationFile(),{...await translationRecords(),[engine]:safeStorage.encryptString(JSON.stringify(cfg)).toString('base64')})
    return true
  })
  route('translation-remove',async raw=>{
    const engine=remoteEngine(raw), records=await translationRecords()
    delete records[engine]
    await saveJSON(translationFile(),records)
    return true
  })
  route('translate',async (raw,selected)=>{
    if(translating)return fail('正在翻译另一封邮件，请稍候。')
    if(typeof raw!=='string'||!raw.trim())return fail('没有可翻译的正文。')
    if(raw.length>maxTranslationInput)return fail('这封邮件超过单次翻译长度，未截取或上传正文。')
    translating=true
    try{
      if(selected===undefined||selected==='local'){
        const root=app.isPackaged?join(process.resourcesPath,'translation-model'):join(app.getAppPath(),'translation-model')
        return {text:await translateMail(raw,root)}
      }
      const engine=remoteEngine(selected)
      const cfg=await translationSetting(engine)
      if(!cfg)return fail('请先在「翻译设置」保存 '+remoteNames[engine]+' 的 API 密钥。')
      const confirm=smoke?{response:1}:await dialog.showMessageBox(window,{
        type:'question',buttons:['取消','发送正文并翻译'],defaultId:0,cancelId:0,
        message:'将这封邮件的正文发送给 '+remoteNames[engine]+'？',
        detail:'目标：'+new URL(cfg.endpoint).origin+'\n只发送当前正文，不发送附件或账户凭据。对方可能保留文本或计费。机密邮件建议使用本机翻译。'
      })
      if(confirm.response!==1)return {cancelled:true}
      if(smoke)return {text:'离线模拟在线翻译；未联网。'}
      return {text:await translateRemote(cfg,raw)}
    }catch(err){
      if(err instanceof TranslationError)return fail(err.message)
      if(err instanceof PublicError)throw err
      if(smoke)console.error('Translation smoke failed:',err instanceof Error?err.message:'unknown')
      return fail('翻译暂不可用。邮件原文仍可阅读。')
    }finally{translating=false}
  },false)

  route('account',async()=>({accounts:publicAccounts(await saved())}))
  route('oauth-status',async()=>{
    const c=await clients()
    return {google:typeof c.google==='string'}
  })
  route('oauth-config',async (raw,id,pin)=>{
    if(!oauthDev)return fail('仅开发者模式可配置应用注册。')
    const p=activeOAuth(raw),c=validateClient(p,id,pin)
    if(!safeStorage.isEncryptionAvailable())return fail('Windows 加密不可用，未保存设置。')
    const settings=await clients()
    if(settings[p]){
      const prev=await clientFor(p).catch(()=>null)
      if(prev&&prev.id!==c.id&&(await saved()).some(a=>a.oauth===p))return fail('更换应用 ID 前，请先移除该服务商的已授权账户。')
    }
    await saveJSON(clientsFile(),{...settings,[p]:safeStorage.encryptString(JSON.stringify(c)).toString('base64')})
    return true
  })
  route('oauth-add',async raw=>{
    const p=activeOAuth(raw)
    const accounts=await saved()
    if(!safeStorage.isEncryptionAvailable())return fail('Windows 加密不可用，账户未保存。')
    const c=await clientFor(p)
    const {token,email}=smoke?{token:{access:'synthetic-access',refresh:'synthetic-refresh',expires:Date.now()+3600000},
      email:'sample@gmail.com'}:await browserLogin(p,c,url=>shell.openExternal(url))
    const profile=mailProfile(p,email)
    if(accounts.length>=30&&!accounts.some(a=>key(a.email)===key(profile.email)))return fail('已达到 30 个账户上限。')

    if(!smoke)await gmail(()=>verifyGmailAPI(token.access,profile.email))
    const cipher=safeStorage.encryptString(token.refresh).toString('base64')
    const next=upsert(accounts,{...profile,cipher,oauth:p})
    await saveAccounts(next)
    accessCache.set(key(profile.email),{cipher,token})
    const reply={email:profile.email,accounts:publicAccounts(next)}
    if(smoke)return {...reply,notice:'离线模拟授权，未连接真实邮箱。'}
    return {...reply,notice:'Gmail 已连接，收发均走官方 HTTPS 接口。未发送测试邮件。'}
  })

  route('add',async (raw,pw)=>{
    let profile:Config
    const hint=(()=>{
      try{return hintAddress(typeof raw==='string'?raw:(raw as {email?:unknown})?.email)}
      catch{return fail('请输入有效邮箱地址。')}
    })()
    if(hint.kind==='oauth')return fail(outlookDisabled)
    let secret=string(pw,254)
    if(typeof raw==='string' && (hint.domain==='gmail.com'||hint.domain==='googlemail.com'))secret=secret.replace(/ /g,'')
    if(!secret.trim()||fileRe.test(secret))return fail('请输入服务商允许的密码、授权码或应用专用密码。')
    if(!safeStorage.isEncryptionAvailable())return fail('Windows 加密不可用，账户未保存。')
    const accounts=await saved()
    if(typeof raw==='string'){
      const existing=accounts.find(a=>key(a.email)===key(hint.email))
      if(existing)profile={email:existing.email,user:existing.user,imap:existing.imap,smtp:existing.smtp}
      else if(hint.kind==='preset')profile=hint.profile
      else {
        const detected=smoke?null:await discoverAddress(hint.email,hint.domain)
        if(!detected)return fail('没能自动识别服务器。请展开「高级设置」填写服务商给出的参数。密码尚未提交。')
        profile=detected
      }
    } else {
      try{profile=config(raw)}catch(err){return fail(err instanceof Error?err.message:'邮箱设置不正确。')}
    }

    if(accounts.length>=30&&!accounts.some(a=>key(a.email)===key(profile.email)))return fail('最多可添加 30 个账户。')
    const account={...profile,secret}
    if(!smoke)await withInbox(account,c=>c.mailboxOpen('INBOX',{readOnly:true}))
    const cipher=safeStorage.encryptString(secret).toString('base64')
    const next=upsert(accounts,{...profile,cipher})
    await saveAccounts(next)
    const publicReply={email:profile.email,accounts:publicAccounts(next)}
    if(smoke)return {...publicReply,notice:'离线测试账户，未登录。'}
    const t=transport(account)
    try {await t.verify();return {...publicReply,notice:'账户已保存，收件与发件认证均通过。'}}
    catch(err){return {...publicReply,notice:'收件账户已保存。发件验证未通过：'+msg[failureKind(err)]}}
    finally{t.close()}
  })
  route('forget',async identity=>{
    if(typeof identity!=='string')return fail('请先选择邮箱。')
    const account=(await saved()).find(a=>key(a.email)===key(identity))
    if(!account)return fail('找不到这个邮箱，请重新选择。')
    const confirm=await dialog.showMessageBox(window,{type:'warning',buttons:['取消','移除账户'],defaultId:0,cancelId:0,
      message:'从本机移除 '+account.email+'？',detail:'只清除本机保存的这个账户，不会删除服务器邮件。'})
    if(confirm.response!==1)return null
    const next=(await saved()).filter(a=>key(a.email)!==key(account.email))
    await saveAccounts(next)
    const oldPath=join(app.getPath('userData'),'account-v1.json')
    const old=await readJSON(oldPath).catch(()=>undefined)
    if(old && typeof old==='object' && 'email' in old && typeof old.email==='string' && key(old.email)===key(account.email)){
      await rm(oldPath,{force:true})
    }
    return publicAccounts(next)
  })
  route('folders',async identity=>{
    const a=await getAccount(identity)
    if(smoke)return [{path:'INBOX',name:'收件箱'}]
    const access=gmailAccess(a)
    return access?gmail(()=>gmailFolders(access)):folderList(a)
  })

  route('list', async (identity,value)=>{
    const path=mailbox(value), account=await getAccount(identity)
    if(smoke)return {version:'1',total:1,items:[{uid:1,subject:'离线收件测试',from:account.email,date:'',unread:false}]}
    const access=gmailAccess(account)
    if(access)return gmail(()=>gmailList(access,path))
    return withInbox(account,async c=>{
      const info=await c.mailboxOpen(path,{readOnly:true}), range=latestRange(info.exists,40)
      const result=[]
      if(range) for await(const item of c.fetch(range,{uid:true,envelope:true,flags:true,size:true,internalDate:true})){
        const from=item.envelope?.from?.[0]
        result.push({uid:item.uid,subject:item.envelope?.subject?.slice(0,400)||'（无主题）',
          from:(from?.name||from?.address||'未知发件人').slice(0,250),
          date:mailDate(item.internalDate??item.envelope?.date),unread:!item.flags?.has('\\Seen'),size:item.size??0})
      }
      return {version:String(info.uidValidity),total:info.exists,items:result.reverse()}
    })
  })
  route('read',async (identity,value,id,version)=>{
    const path=mailbox(value)
    const account=await getAccount(identity)
    if(smoke)return {text:'离线账户核对：'+account.email,attachments:[]}
    const access=gmailAccess(account)
    if(access)return gmail(()=>gmailRead(access,path,id,version))
    if(typeof id!=='number'||!Number.isSafeInteger(id)||id<1)return fail('无效邮件编号。')
    return withInbox(account,async c=>{
      const info=await c.mailboxOpen(path,{readOnly:true})
      if(String(info.uidValidity)!==version) return fail('邮件索引已更新，请刷新列表。')
      const size=await c.fetchOne(String(id),{size:true},{uid:true})
      if(!size||!size.size) return fail('该邮件不在这个文件夹，或无法读取。')
      if(size.size>4_000_000) return {text:'该邮件超过 4 MB。当前版本请在网页端查看完整内容和附件。',attachments:[]}
      const item=await c.fetchOne(String(id),{source:{start:0,maxLength:4_000_000}},{uid:true})
      if(!item||!item.source) return fail('邮件正文不可用。')
      const parsed=await simpleParser(item.source,{skipImageLinks:true,skipTextToHtml:true})
      return {text:(parsed.text||'（没有可显示的文本）').slice(0,150000),
        attachments:parsed.attachments.slice(0,40).map(a=>({name:(a.filename||'未命名附件').slice(0,200),size:a.size}))}
    })
  })
  route('send',async (identity,toArg,subArg,bodyArg)=>{
    if(smoke)return fail('测试模式不发信。')
    const to=string(toArg,254).trim(),subject=string(subArg,400).trim(),body=string(bodyArg,120000)
    if(!recipient.test(to)||!subject||fileRe.test(subject)||!body.trim()) return fail('请填写一个有效收件地址、主题和正文。')
    const account=await getAccount(identity)
    const confirmation=await dialog.showMessageBox(window,{type:'question',buttons:['取消','发送'],cancelId:0,defaultId:0,
      message:'确认发送这封邮件？',detail:'发件人：'+account.email+'\n收件人：'+to+'\n主题：'+subject})
    if(confirmation.response!==1) return {sent:false}
    if(account.access && account.imap.host==='imap.gmail.com'){
      try {await sendGmail(account.access,account.email,to,subject,body);return {sent:true}}
      catch{return fail('Gmail 没有确认发送成功。请先检查已发送邮件和 Gmail API 配置，不要直接重发。')}
    }
    const t=transport(account)
    try { await t.sendMail({from:account.email,to,subject,text:body}); return {sent:true} }
    catch (err) { return fail('未确认发送成功。请先核对邮件是否已经送达，不要直接重发。'+msg[failureKind(err)]) }
    finally { t.close() }
  })
  window=new BrowserWindow({width:1260,height:820,minWidth:920,minHeight:630,show:!smoke,title:'Research Mail',
    backgroundColor:'#f6f7fb',autoHideMenuBar:true,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,additionalArguments:oauthDev?['--rm-dev-oauth']:[],preload:join(__dirname,'preload.cjs')}})
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  window.webContents.on('will-navigate',e=>e.preventDefault())
  window.webContents.on('will-attach-webview',e=>e.preventDefault())
  window.webContents.session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false))
  await window.loadFile(page)
  if (smoke) {
    const ok=await window.webContents.executeJavaScript(`(async()=>{
      const wait=(f)=>new Promise((resolve,reject)=>{let n=0;const id=setInterval(()=>{if(f()){clearInterval(id);resolve(true)}else if(++n>120){clearInterval(id);reject(new Error('UI not ready'))}},25)})
      await wait(()=>document.querySelector('#status').textContent.includes('未配置'))
      if(window.require || !window.mail) return false
      document.querySelector('#demo').click()
      document.querySelector('.mail-row').click()
      const trButton=document.querySelector('#mail-translate')
      if(!trButton)throw Error('Missing translation control')
      trButton.click()
      const deadline=Date.now()+120000
      while(trButton.disabled && Date.now()<deadline)await new Promise(r=>setTimeout(r,60))
      const translated=document.querySelector('#mail-reader-body')
      const translatedOK=translated?.lang==='zh-CN' && translated.textContent.split('').some(c=>c.charCodeAt(0)>=19968&&c.charCodeAt(0)<=40959)
      trButton.click()
      if(!translatedOK||!translated?.textContent.includes('Dear Researcher'))throw Error('Local translation or original toggle failed')
      const chooseEngine=document.querySelector('#mail-translation-engine')
      if(!chooseEngine||chooseEngine.value!=='local')throw Error('Local translation must be the default')
      document.querySelector('#mail-translation-settings').click()
      if(!document.querySelector('#translation-settings').open)throw Error('Missing translation settings dialog')
      await wait(()=>document.querySelector('#translation-key').placeholder==='请填自己的 API 密钥')
      document.querySelector('#translation-close').click()
      const testConfig=await window.mail.translationSave('deepl',{key:'synthetic-only',endpoint:'free'})
      const info=await window.mail.translationConfig('deepl')
      if(!testConfig.ok||!info.data.configured||Object.hasOwn(info.data,'key'))throw Error('Translation configuration not isolated')
      chooseEngine.value='deepl';chooseEngine.dispatchEvent(new Event('change'))
      trButton.click()
      await wait(()=>!trButton.disabled&&translated.textContent.includes('离线模拟在线翻译'))
      trButton.click()
      if(!translated.textContent.includes('Dear Researcher'))throw Error('Failed to return to original message')
      const reader=document.querySelector('#message').textContent.includes('DEMO-2026-0142')
      document.querySelector('#settings').click()
      const setup=document.querySelector('#account-dialog').open && document.querySelector('#secret').type==='password' &&
        !document.querySelector('#server-details').open && !document.querySelector('#provider')
      const fill=(email)=>{
        document.querySelector('#email').value=email
        document.querySelector('#email').dispatchEvent(new Event('input'))
        document.querySelector('#secret').value='synthetic-only'
        document.querySelector('#account-form').requestSubmit()
      }
      fill('sample@pop.zjgsu.edu.cn')
      const schoolHint=document.querySelector('#password-title').textContent==='客户端专用密码'
      await wait(()=>document.querySelector('#account').value==='sample@pop.zjgsu.edu.cn' && !document.querySelector('#refresh').disabled)
      document.querySelector('#settings').click()
      fill('sample@example.com')
      await wait(()=>document.querySelector('#account-error').textContent.includes('没能自动识别'))
      const fallback=!document.querySelector('#server-details').open
      document.querySelector('#server-details').open=true
      document.querySelector('#imap-host').value='imap.example.com'
      document.querySelector('#smtp-host').value='smtp.example.com'
      document.querySelector('#account-form').requestSubmit()
      await wait(()=>document.querySelector('#account').value==='sample@example.com' && !document.querySelector('#refresh').disabled)

      const accountSelect=document.querySelector('#account')
      const options=Array.from(accountSelect.options).map(x=>x.value)
      accountSelect.value='sample@pop.zjgsu.edu.cn'
      accountSelect.dispatchEvent(new Event('change'))
      await wait(()=>document.querySelector('#list-meta').textContent.includes('共 1 封') && !document.querySelector('#refresh').disabled)
      document.querySelector('.mail-row').click()
      await wait(()=>document.querySelector('#message').textContent.includes('离线账户核对'))
      const isolated=document.querySelector('#message').textContent.includes('sample@pop.zjgsu.edu.cn') && !document.querySelector('#message').textContent.includes('sample@example.com')
      document.querySelector('#compose').click()
      const baseOK=reader && setup && schoolHint && fallback && isolated && options.includes('sample@pop.zjgsu.edu.cn') && options.includes('sample@example.com') &&
        document.querySelector('#compose-dialog').open && document.querySelector('#compose-hint').textContent.includes('sample@pop.zjgsu.edu.cn')

      document.querySelector('#close-compose').click()
      document.querySelector('#settings').click()
      const setupPanel=document.querySelector('#oauth-settings')
      setupPanel.open=true
      document.querySelector('#oauth-service').value='google'
      document.querySelector('#oauth-client').value='123-demo.apps.googleusercontent.com'
      document.querySelector('#oauth-pin').value='GOCSPX-TEST_ONLY'
      document.querySelector('#oauth-save').click()
      await wait(()=>document.querySelector('#oauth-state').textContent.includes('Google 已配置'))
      const noPrefill=document.querySelector('#email').value===''
      document.querySelector('#oauth-google').click()
      await wait(()=>document.querySelector('#account').value==='sample@gmail.com'&&!document.querySelector('#refresh').disabled)
      document.querySelector('#settings').click()
      const removed=!document.querySelector('#oauth-microsoft')&&!document.querySelector('#oauth-service option[value="microsoft"]')
      const removedOAuth=await window.mail.oauthAdd('microsoft')
      const removedConfig=await window.mail.oauthConfig('microsoft','11111111-2222-3333-4444-555555555555','')
      const removedManual=await window.mail.add('sample@outlook.com','test-only')
      document.querySelector('#email').value='sample@outlook.com'
      document.querySelector('#email').dispatchEvent(new Event('input'))
      const blockedInUI=document.querySelector('#save-account').disabled
      return baseOK && noPrefill && removed && !removedOAuth.ok && !removedConfig.ok && !removedManual.ok && blockedInUI &&
        [...document.querySelector('#account').options].some(o=>o.value==='sample@gmail.com')
    })()`)
    if(smokeDir) await rm(smokeDir,{recursive:true,force:true}).catch(()=>{})
    app.exit(ok?0:1)
  }
}).catch(err=>{if(smoke)console.error(err);app.exit(1)})
app.on('window-all-closed',()=>app.quit())

