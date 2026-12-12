import assert from 'node:assert/strict'
import { test } from 'node:test'
import { config, legacy, savedRecords, upsert } from '../src/desktop/accounts.ts'
const raw={email:'Academic@example.edu',imap:{host:'imap.example.edu',port:'993',mode:'tls'},smtp:{host:'smtp.example.edu',port:'587',mode:'starttls'}}
test('custom mail configuration preserves separate authentication and required TLS modes',()=>{
  const r=config({...raw,user:'faculty-id'})
  assert.equal(r.user,'faculty-id')
  assert.equal(r.smtp.port,587)
  assert.equal(r.smtp.mode,'starttls')
  assert.throws(()=>config({...raw,smtp:{...raw.smtp,mode:'plain'}}))
  assert.throws(()=>config({...raw,smtp:{...raw.smtp,host:'https://example.edu/a'}}))
})
test('multiple records round trip; updating one does not overwrite the other',()=>{
  const prev=legacy({email:'old@163.com',cipher:'ZA=='})
  const added=upsert(prev,{...config(raw),cipher:'YQ=='})
  const after=upsert(added,{...config({...raw,email:'academic@example.edu'}),cipher:'Yg=='})
  assert.deepEqual(savedRecords(after).map(a=>[a.email,a.cipher]),[['old@163.com','ZA=='],['academic@example.edu','Yg==']])
  assert.throws(()=>savedRecords([...after,after[0]]))
})
