import {test} from 'node:test'
import assert from 'node:assert/strict'
import {translationRows,translateMail,maxTranslationInput} from '../src/desktop/translate.ts'
test('translation preserves line breaks and isolated URLs, and breaks up long English input',()=>{
  const rows=translationRows('Dear author,\r\n\r\nhttps://example.org/editor\n'+'An English sentence. '.repeat(200))
  assert.deepEqual(rows.slice(0,6),[
    {text:'Dear author,',translate:true},{text:'\r\n',translate:false},{text:'',translate:false},{text:'\r\n',translate:false},
    {text:'https://example.org/editor',translate:false},{text:'\n',translate:false}
  ])
  assert.ok(rows.filter(r=>r.translate).every(r=>r.text.length<=600))
})
test('translation rejects over-limit input before model loading and leaves purely Chinese text alone',async()=>{
 await assert.rejects(()=>translateMail('x'.repeat(maxTranslationInput+1),'missing-model'))
 assert.equal(await translateMail('这封邮件不需要翻译。','missing-model'),'这封邮件不需要翻译。')
})