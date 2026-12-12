const {contextBridge,ipcRenderer}=require('electron')
const invoke=(name,...args)=>ipcRenderer.invoke('research-mail:'+name,...args)
contextBridge.exposeInMainWorld('mail',{
  oauthDeveloper:process.argv.includes('--rm-dev-oauth'),
  translate:(text,engine)=>invoke('translate',text,engine),
  translationConfig:engine=>invoke('translation-config',engine),
  translationSave:(engine,fields)=>invoke('translation-save',engine,fields),
  translationRemove:engine=>invoke('translation-remove',engine),
  account:()=>invoke('account'),
  oauthStatus:()=>invoke('oauth-status'),
  oauthConfig:(provider,id,pin)=>invoke('oauth-config',provider,id,pin),
  oauthAdd:provider=>invoke('oauth-add',provider),
  add:(email,secret)=>invoke('add',email,secret),
  forget:email=>invoke('forget',email),
  folders:email=>invoke('folders',email),
  list:(email,folder)=>invoke('list',email,folder),
  read:(email,folder,uid,version)=>invoke('read',email,folder,uid,version),
  send:(email,to,subject,body)=>invoke('send',email,to,subject,body)
})

