'use strict'
const $=id=>document.getElementById(id)
const state={accounts:[],email:null,composeOwner:null, demo:false, folder:'INBOX', folders:[{path:'INBOX',name:'收件箱'}], rows:[], total:0, version:'', selected:null, busy:false}
const samples=[
 {uid:1,from:'Editorial Office · 示例',subject:'Decision on your manuscript DEMO-2026-0142',date:'2026-12-04T08:00:00Z',unread:true,text:'Dear Researcher,\n\nWe invite you to submit a revised version of manuscript DEMO-2026-0142. In your response, please note where each reviewer comment was addressed.\n\nKind regards,\nEditorial Office\n\n这是一封离线示例，不代表你的实际投稿状态。',attachments:[{name:'Reviewer comments.pdf（示例）',size:0}]},
 {uid:2,from:'Research Seminar · 示例',subject:'Workshop on local public finance',date:'2026-12-02T03:00:00Z',unread:false,text:'The next research workshop is scheduled for Friday. Please bring a short outline and your questions.\n\n这是一封离线示例。',attachments:[]}
]
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e}
const labelFor=()=>state.folders.find(f=>f.path===state.folder)?.name??'收件箱'
const status=msg=>{$('status').textContent=msg??(state.demo?'离线示例':state.email?'本地账户':'未配置邮箱')}
const notice=msg=>{$('notice').hidden=!msg;$('notice').textContent=msg||''}
async function call(method,...args) {
  const r=await window.mail[method](...args)
  if(!r?.ok)throw new Error(r?.error||'操作未完成，请重试。')
  return r.data
}
function errorText(error){return error instanceof Error?error.message:'操作未完成。'}
function showEmpty(title,detail,label,action){
  const wrap=node('div',undefined,'empty')
  wrap.append(node('span','✉','empty-icon'),node('h2',title),node('p',detail))
  if(label){const b=node('button',label,'outline');b.type='button';b.addEventListener('click',action);wrap.append(b)}
  $('message').replaceChildren(wrap)
}
function renderFolders(){
  $('folders').replaceChildren(...state.folders.map(f=>{
    const b=node('button',f.name,'rail-button'+(f.path===state.folder?' active':''));b.type='button'
    b.addEventListener('click',()=>{if(state.busy||f.path===state.folder)return; state.folder=f.path;state.rows=[];state.total=0;state.selected=null;renderFolders();renderRows();void refresh()})
    return b
  }))
  $('folder-title').textContent=labelFor()
}
function displayDate(date) {const d=new Date(date);return Number.isNaN(d.valueOf())?'':d.toLocaleDateString('zh-CN')}
function renderRows(){
  const q=$('search').value.trim().toLocaleLowerCase()
  const visible=state.rows.filter(m=>!q||[m.subject,m.from].some(v=>v.toLocaleLowerCase().includes(q)))
  $('list-meta').textContent=state.demo?'离线示例 · '+visible.length+' 封':state.email?'当前显示 '+visible.length+' 封 · 文件夹共 '+state.total+' 封':'邮箱尚未连接'
  $('message-list').replaceChildren(...(visible.length?visible.map(m=>{
    const b=node('button',undefined,'mail-row'+(m.uid===state.selected?' selected':''));b.type='button'
    const top=node('div');top.append(node('strong',(m.unread?'● ':'')+m.from,m.unread?'unread':''),node('time',displayDate(m.date)))
    b.append(top,node('span',m.subject,'row-subject'))
    b.addEventListener('click',()=>void openMessage(m));return b
  }):[node('p',q?'当前列表没有匹配项。':'暂时没有可显示的邮件。','list-empty')]))
}
const translatorNames={local:'本机翻译',deepl:'DeepL',google:'Google Cloud 翻译',niutrans:'小牛翻译',openai:'OpenAI 兼容 AI',anthropic:'Anthropic Claude'}
async function loadTranslationFields(){
  const p=$('translation-provider').value
  const ai=p==='openai'||p==='anthropic'
  $('translation-tier').hidden=p!=='deepl'
  $('translation-endpoint-label').hidden=!ai
  $('translation-model-label').hidden=!ai
  $('translation-key').value=''
  $('translation-endpoint').value=''
  $('translation-endpoint').placeholder=p==='anthropic'?'https://api.anthropic.com/v1':'https://api.openai.com/v1'
  $('translation-model').value=''
  $('translation-tier-value').value='free'
  $('translation-settings-status').textContent=''
  $('translation-remove').disabled=true
  try{
    const info=await call('translationConfig',p)
    if($('translation-provider').value!==p)return
    $('translation-key').placeholder=info.configured?'已保存，留空则保留旧密钥':'请填自己的 API 密钥'
    if(info.configured){
      $('translation-remove').disabled=false
      if(p==='deepl')$('translation-tier-value').value=info.endpoint.includes('api-free')?'free':'pro'
      if(ai){$('translation-endpoint').value=info.endpoint;$('translation-model').value=info.model}
    }
  }catch(e){$('translation-settings-status').textContent=errorText(e)}
}
function translationSettings(p){
  if(p!=='local')$('translation-provider').value=p
  $('translation-settings').showModal()
  void loadTranslationFields()
}
$('translation-close').onclick=()=>$('translation-settings').close()
$('translation-settings').addEventListener('close',()=>{$('translation-key').value=''})
$('translation-provider').onchange=()=>void loadTranslationFields()
$('translation-remove').onclick=async()=>{
  try{await call('translationRemove',$('translation-provider').value);await loadTranslationFields();$('translation-settings-status').textContent='本机配置已移除。'}
  catch(e){$('translation-settings-status').textContent=errorText(e)}
}
$('translation-form').addEventListener('submit',async e=>{
  e.preventDefault()
  const p=$('translation-provider').value,submit=$('translation-form').querySelector('button[type="submit"]')
  submit.disabled=true
  try{
    await call('translationSave',p,{endpoint:p==='deepl'?$('translation-tier-value').value:$('translation-endpoint').value,
      model:$('translation-model').value,key:$('translation-key').value})
    await loadTranslationFields()
    $('translation-settings-status').textContent='已保存。本机会在你确认后才调用在线服务。'
  }catch(e){$('translation-settings-status').textContent=errorText(e)}
  finally{submit.disabled=false}
})

function renderReader(row,details){
  const body=node('pre',details.text);body.id='mail-reader-body'
  const content=[node('h2',row.subject),node('p',row.from+' · '+displayDate(row.date))]
  const prose=(details.text??'').replace(/https?:\/\/\S+|[^\s]+@[^\s]+/giu,'')
  const english=(prose.match(/\b[a-z]{2,}\b/gi)??[]).length
  const han=(prose.match(/[\u3400-\u9fff]/gu)??[]).length
  if(english>=3&&english*3>=han){
    const toolbar=node('div',undefined,'translate-toolbar')
    const button=node('button','翻译成中文','outline');button.type='button';button.id='mail-translate'
    const hint=node('span','本机翻译 · 不上传正文');hint.setAttribute('role','status')
    const choose=node('select');choose.id='mail-translation-engine';choose.setAttribute('aria-label','翻译引擎')
    for(const [id,name] of Object.entries(translatorNames)){const o=node('option',name);o.value=id;choose.append(o)}
    const settings=node('button','翻译设置','outline');settings.type='button';settings.id='mail-translation-settings'
    settings.onclick=()=>translationSettings(choose.value)
    const translations=new Map()
    let showChinese=false
    const toggle=()=>{
      showChinese=!showChinese
      body.textContent=showChinese?translations.get(choose.value):details.text
      body.lang=showChinese?'zh-CN':'en'
      button.textContent=showChinese?'查看原文':'翻译成中文'
      hint.textContent=showChinese?'机器翻译 · 请以原文为准':choose.value==='local'?'本机翻译 · 不上传正文':'在线翻译 · 提交前需确认'
    }
    choose.addEventListener('change',()=>{
      showChinese=true;toggle()
    })
    button.addEventListener('click',async()=>{
      const engine=choose.value
      if(translations.has(engine)){toggle();return}
      button.disabled=true;choose.disabled=true;settings.disabled=true;button.textContent='正在翻译…'
      hint.textContent=engine==='local'?'首次翻译需要载入本机模型':'准备调用 '+translatorNames[engine]
      try{
        const data=await call('translate',details.text,engine)
        if(!body.isConnected)return
        if(data.cancelled){button.textContent='翻译成中文';hint.textContent='已取消，未发送正文。';return}
        translations.set(engine,data.text);toggle()
      }catch(e){if(body.isConnected){button.textContent='重试翻译';hint.textContent=errorText(e)}}
      finally{button.disabled=false;choose.disabled=false;settings.disabled=false}
    })
    toolbar.append(button,choose,settings,hint);content.push(toolbar)

  }
  content.push(body)
  if(details.attachments?.length){
    const pills=node('div',undefined,'pills')
    for(const a of details.attachments){pills.append(node('span',a.name+(a.size?' · '+Math.ceil(a.size/1024)+' KB':'')))}
    content.push(pills)
  }
  $('message').replaceChildren(...content)
}
async function openMessage(row){
  if(state.busy)return
  state.selected=row.uid;renderRows()
  if(state.demo){renderReader(row,row);return}
  state.busy=true;status('加载邮件…')
  try {renderReader(row,await call('read',state.email,state.folder,row.uid,state.version))}
  catch(e){showEmpty('无法打开邮件',errorText(e))}
  finally{state.busy=false;status()}
}
function emptyHome(){
  if(state.demo||state.email)showEmpty('选择一封邮件','正文以纯文本显示，不加载追踪图片，也不会把邮件标成已读。')
  else showEmpty('添加你的第一个邮箱','不登录也能体验界面。添加邮箱后，这里会显示所选账户的收件列表。','添加邮箱',openSettings)
}
async function refresh(withFolders=false) {
  if(state.busy)return
  if(state.demo){renderRows();return}
  if(!state.email){openSettings();return}
  state.busy=true;status('正在同步…');$('refresh').disabled=true
  try {
    if (withFolders) {
      try {state.folders=await call('folders',state.email);renderFolders()}
      catch {notice('未能读取其他文件夹，继续尝试同步收件箱。')}
    }
    const result=await call('list',state.email,state.folder)
    state.rows=result.items;state.total=result.total;state.version=result.version;state.selected=null
    renderRows();emptyHome()
  } catch(e){notice(errorText(e))}
  finally{state.busy=false;$('refresh').disabled=false;status()}
}
function applyAccount(){
  const options=state.accounts.map(a=>{const o=node('option',a.email);o.value=a.email;return o})
  if(!options.length){const o=node('option','未添加邮箱');o.value='';options.push(o)}
  $('account').replaceChildren(...options);$('account').value=state.email??'';$('account').disabled=!state.accounts.length
  $('demo').textContent=state.demo?'◇　退出示例':'◇　体验示例'
  status();renderFolders();renderRows();emptyHome()
}
function setMode(demo){
  state.demo=demo;state.folders=[{path:'INBOX',name:'收件箱'}];state.folder='INBOX';state.rows=demo?samples:[];state.total=state.rows.length;state.selected=null
  $('search').value='';notice(demo?'当前内容均为内置示例，不读取邮箱，不发送邮件。':'');applyAccount()
  if(!demo&&state.email)void refresh(true)
}
function updateLoginHint(){
  const domain=$('email').value.split('@').at(-1)?.trim().toLowerCase()
  const campus=['pop.zjgsu.edu.cn','zjgsu.edu.cn','mail.zjgsu.edu.cn'].includes(domain)
  const auth=['163.com','126.com','qq.com','foxmail.com'].includes(domain)
  const gmail=['gmail.com','googlemail.com'].includes(domain)
  const microsoft=['outlook.com','hotmail.com','live.com','msn.com'].includes(domain)
  $('password-title').textContent=campus?'客户端专用密码':auth?'密码 / 客户端授权码':gmail?'密码 / 应用专用密码':'密码'
  $('provider-hint').textContent=campus?'浙工商校园邮箱已自动匹配。请在学校网页版邮箱的安全设置里生成客户端专用密码。':auth?'这个服务商请用邮箱设置里生成的客户端授权码，不是网页登录密码。':
    gmail?'建议点「使用 Google 登录」。如果改用密码方式，仅接受 Gmail 应用专用密码。':
    microsoft?'暂不支持添加 Outlook.com、Hotmail、Live 或 MSN 邮箱。':'客户端先尝试自动识别服务器；凭据仅在连接成功后加密保存在本机。'
  $('save-account').disabled=state.busy||microsoft
}
function openSettings(){
  if(state.busy||$('account-dialog').open)return
  $('account-form').reset();$('email').value='';$('secret').value='';$('account-error').textContent=''
  $('server-details').open=false
  $('forget').hidden=!state.email
  $('forget').textContent=state.email?'移除当前邮箱':'移除邮箱'
  updateLoginHint()
  $('oauth-settings').open=false
  $('oauth-settings').hidden=!window.mail.oauthDeveloper
  oauthFields()
  oauthNotice()
  $('account-dialog').showModal()

}
let mailDomain=''
$('email').oninput=()=>{
  const domain=$('email').value.split('@').at(-1)?.trim().toLowerCase()
  if(domain!==mailDomain){$('imap-host').value='';$('smtp-host').value='';$('user').value='';mailDomain=domain}
  updateLoginHint()
}
for(const [prefix,tls,start] of [['imap','993','143'],['smtp','465','587']]){
  $(prefix+'-mode').onchange=()=>{const p=$(prefix+'-port');if(!p.value||p.value===tls||p.value===start)p.value=$(prefix+'-mode').value==='tls'?tls:start}
}
$('account').onchange=()=>{
  if(state.busy){$('account').value=state.email??'';return}
  state.email=$('account').value||null
  setMode(false)
}
function formConfig(){
  const email=$('email').value
  if(!$('server-details').open||![$('imap-host').value,$('smtp-host').value,$('user').value].some(v=>v.trim()))return email
  const endpoint=prefix=>({host:$(prefix+'-host').value,port:$(prefix+'-port').value,mode:$(prefix+'-mode').value})
  return {email,user:$('user').value,imap:endpoint('imap'),smtp:endpoint('smtp')}
}

function oauthNotice(text=''){
  $('oauth-state').textContent=text
}
function oauthFields(){
  $('oauth-pin-label').hidden=$('oauth-service').value!=='google'
  $('oauth-client').value='';$('oauth-pin').value=''
}
$('oauth-service').onchange=oauthFields
$('oauth-save').onclick=async()=>{
  if(state.busy)return
  const p=$('oauth-service').value, id=$('oauth-client').value, pin=$('oauth-pin').value
  state.busy=true
  try{
    await call('oauthConfig',p,id,pin)
    oauthNotice('Google 已配置。')
    oauthFields()
  }catch(e){oauthNotice(errorText(e))}
  finally{state.busy=false;updateLoginHint()}
}
async function webLogin(p){
  if(state.busy)return
  state.busy=true
  for(const id of ['oauth-google','save-account','oauth-save','forget'])$(id).disabled=true
  $('account-error').textContent='请在默认浏览器选账号并授权。无需在客户端输入邮箱地址或密码。'
  try{
    const a=await call('oauthAdd',p)
    state.accounts=a.accounts;state.email=a.email;$('account-dialog').close();state.busy=false;setMode(false);notice(a.notice)
  }catch(e){$('account-error').textContent=errorText(e)}
  finally{
    state.busy=false
    for(const id of ['oauth-google','oauth-save','forget'])$(id).disabled=false
    updateLoginHint()
  }
}

$('oauth-google').onclick=()=>void webLogin('google')

$('settings').onclick=openSettings
$('close-account').onclick=()=>{if(!state.busy)$('account-dialog').close()}
$('account-dialog').addEventListener('cancel',e=>{if(state.busy)e.preventDefault()})
$('account-dialog').addEventListener('close',()=>{$('secret').value='';$('oauth-pin').value=''})
$('demo').onclick=()=>{if(!state.busy)setMode(!state.demo)}
$('refresh').onclick=()=>void refresh(true)
$('search').oninput=renderRows
$('account-form').onsubmit=async e=>{
  e.preventDefault();if(state.busy)return
  state.busy=true;$('save-account').disabled=true;$('forget').disabled=true;$('account-error').textContent='正在连接并验证…'
  const pass=$('secret').value
  try{
    const a=await call('add',formConfig(),pass)
    state.accounts=a.accounts;state.email=a.email;$('account-dialog').close();state.busy=false;setMode(false);notice(a.notice)
  }catch(error){$('account-error').textContent=errorText(error);state.busy=false}
  finally{$('save-account').disabled=false;$('forget').disabled=false}
}
$('forget').onclick=async()=>{
  if(state.busy)return
  state.busy=true;$('save-account').disabled=true;$('forget').disabled=true
  try{const left=await call('forget',state.email);if(left){state.accounts=left;state.email=left[0]?.email??null;$('account-dialog').close();setMode(false)}}
  catch(e){$('account-error').textContent=errorText(e)}
  finally{state.busy=false;$('save-account').disabled=false;$('forget').disabled=false}
}
$('compose').onclick=()=>{
  if(state.busy)return
  if(state.composeOwner!==state.email){$('compose-form').reset();state.composeOwner=state.email}
  $('compose-error').textContent=''
  $('compose-hint').textContent=state.demo?'当前是离线示例，不会发信。':state.email?'发件账户：'+state.email+'。发送前会显示确认窗口。':'还没有添加邮箱。可体验编辑界面，配置邮箱后才能发送。'
  $('send').disabled=state.demo||!state.email
  $('compose-dialog').showModal()
}
$('close-compose').onclick=()=>{if(!state.busy)$('compose-dialog').close()}
$('compose-dialog').addEventListener('cancel',e=>{if(state.busy)e.preventDefault()})
$('compose-form').onsubmit=async e=>{
  e.preventDefault();if(state.demo||!state.email||state.busy)return
  state.busy=true;$('send').disabled=true;$('compose-error').textContent=''
  try{
    const result=await call('send',state.composeOwner,$('to').value,$('subject').value,$('body').value)
    if(result.sent){$('compose-dialog').close();$('compose-form').reset();notice('邮件已被发件服务器接收。')}
  } catch(e){$('compose-error').textContent=errorText(e)}
  finally{state.busy=false;$('send').disabled=false}
}
void (async()=>{
  try {state.accounts=(await call('account')).accounts;state.email=state.accounts[0]?.email??null;applyAccount();if(state.email)await refresh(true)}
  catch(e){applyAccount();notice(errorText(e))}
})()

