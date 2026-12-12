import { createReadStream } from 'node:fs'
import { mkdir, open, rename, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
const revision='046f55aec303cdee3e0318604406d4df20f1e8ea'
const root='translation-model/Xenova/opus-mt-en-zh'
const base='https://huggingface.co/Xenova/opus-mt-en-zh/resolve/'+revision+'/'
const make=async(u,opts={})=>{
 const response=await fetch(u,{...opts,signal:AbortSignal.timeout(30000)})
 if(!response.ok)throw Error('HTTP '+response.status)
 return response
}
const metadata=await (await make('https://huggingface.co/api/models/Xenova/opus-mt-en-zh/tree/'+revision+'/onnx')).json()
const full=['README.md','config.json','generation_config.json','tokenizer.json','tokenizer_config.json','special_tokens_map.json']
const weights=['onnx/encoder_model_quantized.onnx','onnx/decoder_model_merged_quantized.onnx']
await Promise.all(full.map(async f=>{
 const p=join(root,f);await mkdir(dirname(p),{recursive:true})
 if((await stat(p).catch(()=>null))?.size>3)return
 await writeFile(p,Buffer.from(await (await make(base+f)).arrayBuffer()))
}))
const license=await make('https://www.apache.org/licenses/LICENSE-2.0.txt')
await writeFile(join(root,'LICENSE-2.0.txt'),await license.text())
await Promise.all(weights.map(async f=>{
 const entry=metadata.find(x=>x.path===f),hash=entry?.lfs?.oid,n=entry?.size
 if(!hash||!n)throw Error('Missing checksum for '+f)
 const p=join(root,f);await mkdir(dirname(p),{recursive:true})
 const digest=async(file)=>{const h=createHash('sha256');for await(const b of createReadStream(file))h.update(b);return h.digest('hex')}
 if((await stat(p).catch(()=>null))?.size===n&&await digest(p)===hash){console.log(f+' verified');return}
 const tmp=p+'.range-'+process.pid
 const fd=await open(tmp,'w')
 const step=2*1024*1024
 let next=0
 try{
 await fd.truncate(n)
 await Promise.all(Array.from({length:5},async()=>{for(;;){
  const lo=next;next+=step;if(lo>=n)return
  const hi=Math.min(lo+step,n)-1
  for(let k=0;;k++) {
   try{
    const response=await make(base+f+'?download=true',{headers:{range:'bytes='+lo+'-'+hi}})
    if(response.status!==206||response.headers.get('content-range')!=='bytes '+lo+'-'+hi+'/'+n){await response.body?.cancel();throw Error('Unexpected content range')}
    const b=Buffer.from(await response.arrayBuffer())
    if(b.length!==hi-lo+1)throw Error('Incomplete download')
    const {bytesWritten}=await fd.write(b,0,b.length,lo)
    if(bytesWritten!==b.length)throw Error('Incomplete write')
    break
   }catch(e){if(k>=3)throw e}
  }
 }}))
 }finally{await fd.close()}
 if(await digest(tmp)!==hash)throw Error('Checksum mismatch for '+f)
 await rename(tmp,p)
 console.log(f+' '+n+' SHA-256 verified')
}))