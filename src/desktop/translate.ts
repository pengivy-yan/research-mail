import { existsSync } from 'node:fs'
import { join, sep } from 'node:path'

export const maxTranslationInput=24000
const maxChunk=600
const model='Xenova/opus-mt-en-zh'
type Row={text:string; translate:boolean}
type TranslationResult={translation_text?:string}
type TranslateBatch=(value:string,opts?:{max_new_tokens:number;num_beams:number})=>Promise<TranslationResult[]>
let loaded:Promise<TranslateBatch>|undefined

export function translationRows(source:string):Row[] {
  const result:Row[]=[]
  for(const line of source.split(/(\r\n|\n|\r)/u)){
    if(!/[A-Za-z]{2}/u.test(line)||/^\s*(?:https?:\/\/\S+|[^\s]+@[^\s]+)\s*$/iu.test(line)){
      result.push({text:line,translate:false});continue
    }
    let tail=line
    while(tail.length>maxChunk){
      const candidate=tail.slice(0,maxChunk)
      const at=Math.max(candidate.lastIndexOf('. '),candidate.lastIndexOf('! '),candidate.lastIndexOf('? '))
      const cut=at>=180?at+1:candidate.lastIndexOf(' ')>=180?candidate.lastIndexOf(' '):maxChunk
      result.push({text:tail.slice(0,cut),translate:true})
      result.push({text:' ',translate:false})
      tail=tail.slice(cut).trimStart()
    }
    if(tail)result.push({text:tail,translate:true})
  }
  return result
}
async function load(root:string):Promise<TranslateBatch> {
  if(!existsSync(join(root,model,'onnx','encoder_model_quantized.onnx')) ||
     !existsSync(join(root,model,'onnx','decoder_model_merged_quantized.onnx')))throw new Error('Local translation model missing')
  const {env,pipeline}=await import('@huggingface/transformers')
  env.allowLocalModels=true
  env.allowRemoteModels=false
  env.useBrowserCache=false
  env.useFSCache=false
  env.localModelPath=root+sep
  const t=await pipeline('translation',model,{dtype:'q8',device:'cpu',local_files_only:true})
  return (value,opts)=>t(value,opts as Parameters<typeof t>[1]) as Promise<TranslationResult[]>
}
export async function translateMail(source:string,root:string):Promise<string> {
  if(!source.trim()||source.length>maxTranslationInput)throw new Error('Invalid translation input')
  const rows=translationRows(source)
  if(!rows.some(x=>x.translate))return source
  const t=await (loaded??=load(root).catch(err=>{loaded=undefined;throw err}))
  const visual:string[]=[]
  for(const row of rows){
    if(!row.translate){visual.push(row.text);continue}
    const result=await t('>>cmn_Hans<< '+row.text,{max_new_tokens:384,num_beams:2})
    const output=result[0]?.translation_text?.trim()
    if(!output)throw new Error('Translation could not be produced')
    visual.push(output)
  }
  return visual.join('')
}