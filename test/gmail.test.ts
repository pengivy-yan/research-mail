import {test} from 'node:test'
import assert from 'node:assert/strict'
import { verifyGmailAPI, gmailFolders, gmailList, gmailRead, GmailError } from '../src/desktop/gmail.ts'

test('Gmail HTTPS keeps folders, mail listing and reading read-only',async t=>{
  const calls:URL[]=[]
  t.mock.method(globalThis,'fetch',async (input:unknown,init?:RequestInit)=>{
    assert.equal(init?.method,'GET')
    const u=new URL(String(input));calls.push(u)
    assert.equal(u.origin,'https://gmail.googleapis.com')
    assert.equal(new Headers(init?.headers).get('authorization'),'Bearer dummy')
    const path=u.pathname.replace('/gmail/v1/users/me','')
    if(path==='/profile')return Response.json({emailAddress:'sample@gmail.com'})
    if(path==='/labels')return Response.json({labels:[{id:'INBOX'},{id:'SENT'},{id:'Label_7',type:'user',name:'Work'}]})
    if(path==='/labels/INBOX')return Response.json({messagesTotal:8})
    if(path==='/messages')return Response.json({messages:[{id:'aa01'}]})
    if(u.searchParams.get('format')==='metadata')return Response.json({labelIds:['INBOX','UNREAD'],internalDate:'1700000000000',payload:{headers:[{name:'Subject',value:'Example'},{name:'From',value:'sender@example.com'}]}})
    if(u.searchParams.get('format')==='minimal')return Response.json({sizeEstimate:100,labelIds:['INBOX']})
    return Response.json({raw:Buffer.from('Subject: Example\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHello!').toString('base64url')})
  })
  await verifyGmailAPI('dummy','sample@gmail.com')
  await assert.rejects(()=>verifyGmailAPI('dummy','someone@gmail.com'),{reason:'invalid'})
  assert.deepEqual((await gmailFolders('dummy')).map(f=>f.path),['INBOX','SENT','Label_7'])
  const x=await gmailList('dummy','INBOX')
  assert.equal(x.total,8)
  assert.equal(x.items[0]?.uid,'aa01')
  assert.equal(x.items[0]?.unread,true)
  assert.equal(x.items[0]?.subject,'Example')
  assert.equal((await gmailRead('dummy','INBOX','aa01',x.version)).text,'Hello!')
  const count=calls.length
  await assert.rejects(()=>gmailRead('dummy','INBOX','../wrong',x.version),{reason:'invalid'})
  assert.equal(calls.length,count)
  await assert.rejects(()=>gmailRead('dummy','SENT','aa01',x.version),{reason:'missing'})
})
test('Gmail distinguishes revoked permission and prevents oversized message retrieval',async t=>{
  t.mock.method(globalThis,'fetch',async (input:unknown)=>{
    if(String(input).endsWith('/profile'))return Response.json({}, {status:403})
    assert.equal(new URL(String(input)).searchParams.get('format'),'minimal')
    return Response.json({sizeEstimate:4_000_001,labelIds:['INBOX']})
  })
  await assert.rejects(()=>verifyGmailAPI('dummy','sample@gmail.com'),(e)=>e instanceof GmailError&&e.reason==='permission')
  const x=await gmailRead('dummy','INBOX','aa01','gmail-v1')
  assert.ok(x.text.includes('4 MB'))
})