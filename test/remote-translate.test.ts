import { test } from 'node:test'
import assert from 'node:assert/strict'
import { remoteEngine,remoteConfig,translateRemote } from '../src/desktop/remote-translate.ts'
test('fixed vendor endpoints and HTTPS-only compatible API settings',()=>{
 assert.equal(remoteConfig('openai',{key:'fake',endpoint:'https://gateway.example/v1',model:'vendor/ai'}).endpoint,'https://gateway.example/v1/chat/completions')
 assert.equal(remoteConfig('deepl',{key:'fake',endpoint:'pro'}).endpoint,'https://api.deepl.com/v2/translate')
 assert.equal(remoteConfig('anthropic',{key:'fake',endpoint:'https://gateway.example/v1/messages',model:'claude-name'}).endpoint,'https://gateway.example/v1/messages')
 for(const endpoint of ['http://example.org','https://u:p@example.org','https://example.org/?key=fake'])assert.throws(()=>remoteConfig('openai',{key:'fake',endpoint,model:'ai'}))
 assert.throws(()=>remoteEngine('unknown'))
})
test('online translation adapters use documented style and only send the provided body',async()=>{
 const configs={
  deepl:{headers:'Authorization',reply:{translations:[{text:'译文'}]}},
  google:{headers:'x-goog-api-key',reply:{data:{translations:[{translatedText:'译文'}]}}},
  niutrans:{headers:'Content-Type',reply:{tgt_text:'译文'}},
  openai:{headers:'Authorization',reply:{choices:[{message:{content:'译文'}}]}},
  anthropic:{headers:'x-api-key',reply:{content:[{type:'text',text:'译文'}]}}
 }
 for(const [name,val] of Object.entries(configs)){
  const c=remoteConfig(remoteEngine(name),{key:'synthetic-key',model:'model'})
  const mocked:typeof fetch=async (url,opts)=>{
   assert.equal(String(url),c.endpoint)
   assert.equal(opts?.redirect,'error')
   assert.ok(new Headers(opts?.headers).has(val.headers))
   const data=JSON.parse(String(opts?.body))
   assert.equal(data.text?.[0]??data.q?.[0]??data.src_text??data.messages?.find((m:{role:string})=>m.role==='user')?.content,'Example message body')
   assert.ok(!Object.hasOwn(data,'attachments'))
   return Response.json(val.reply)
  }
  assert.equal(await translateRemote(c,'Example message body',mocked),'译文')
 }
})
test('provider failures never echo response content or keys',async()=>{
 const config=remoteConfig('openai',{key:'secret-test',model:'model'})
 await assert.rejects(translateRemote(config,'fake text',async()=>new Response('secret-test',{status:401})),{message:'翻译服务拒绝认证，请检查密钥和服务权限。'})
 await assert.rejects(translateRemote(config,'fake text',async()=>Response.json({choices:[{finish_reason:'length',message:{content:'partial'}}]})),/超出输出限制/)
})