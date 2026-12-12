import assert from 'node:assert/strict'
import { test } from 'node:test'
import { candidates, hintAddress } from '../src/desktop/discover.ts'

test('address only chooses the common service profile without server inputs',()=>{
  const entry=hintAddress('Research@QQ.COM')
  if(entry.kind!=='preset')assert.fail('expected preset')
  assert.deepEqual(entry.profile.imap,{host:'imap.qq.com',port:993,mode:'tls'})
  assert.equal(entry.profile.smtp.host,'smtp.qq.com')
  assert.equal(entry.profile.user,'Research@QQ.COM')
  assert.equal(hintAddress('name@outlook.com').kind,'oauth')
  assert.throws(()=>hintAddress('one@bad.com@another.com'))
})
test('unknown providers are probed only within the address domain and only with encryption',()=>{
  const entry=hintAddress('research@university.example')
  assert.equal(entry.kind,'discover')
  const endpoints=candidates(entry.domain)
  assert.ok([...endpoints.imap,...endpoints.smtp].every(s=>s.host.endsWith('.university.example')))
  assert.ok(endpoints.smtp.some(s=>s.port===587&&s.mode==='starttls'))
})

test('campus account suffix maps to the documented shared TLS host and full login',()=>{
  const email='sample@pop.zjgsu.edu.cn'
  const item=hintAddress(email)
  if(item.kind!=='preset')assert.fail('expected campus preset')
  assert.equal(item.profile.user,email)
  assert.deepEqual(item.profile.imap,{host:'mail.zjgsu.edu.cn',port:993,mode:'tls'})
  assert.deepEqual(item.profile.smtp,{host:'mail.zjgsu.edu.cn',port:465,mode:'tls'})
})
