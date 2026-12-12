import tls from 'node:tls'
import nodemailer from 'nodemailer'
import { emailAddress, type Config, type Server } from './accounts.ts'

const profiles = new Map([
  // Zhejiang Gongshang University: the account suffix is not the mail server.
  ['pop.zjgsu.edu.cn',['mail.zjgsu.edu.cn','mail.zjgsu.edu.cn']],
  ['zjgsu.edu.cn',['mail.zjgsu.edu.cn','mail.zjgsu.edu.cn']],
  ['mail.zjgsu.edu.cn',['mail.zjgsu.edu.cn','mail.zjgsu.edu.cn']],
  ['163.com',['imap.163.com','smtp.163.com']],
  ['126.com',['imap.126.com','smtp.126.com']],
  ['qq.com',['imap.qq.com','smtp.qq.com']],
  ['foxmail.com',['imap.qq.com','smtp.qq.com']],
  ['gmail.com',['imap.gmail.com','smtp.gmail.com']],
  ['googlemail.com',['imap.gmail.com','smtp.gmail.com']]
])
const browserOnly = new Set(['outlook.com','hotmail.com','live.com','msn.com'])
const tlsServer=(host:string,port:number):Server=>({host,port,mode:'tls'})
export function hintAddress(value:unknown) {
  const email=emailAddress(value)
  const domain=email.split('@')[1].toLowerCase()
  const pair=profiles.get(domain)
  if(browserOnly.has(domain))return {kind:'oauth' as const,email,domain}
  if(!pair)return {kind:'discover' as const,email,domain}
  return {kind:'preset' as const,email,domain,profile:{email,user:email,imap:tlsServer(pair[0],993),smtp:tlsServer(pair[1],465)}}
}
export function candidates(domain:string) {
  return {
    imap:[tlsServer('imap.'+domain,993),tlsServer('mail.'+domain,993)],
    smtp:[tlsServer('smtp.'+domain,465),{host:'smtp.'+domain,port:587,mode:'starttls'} as Server,tlsServer('mail.'+domain,465),{host:'mail.'+domain,port:587,mode:'starttls'} as Server]
  }
}
function greeting(endpoint:Server,pattern:RegExp):Promise<boolean> {
  return new Promise(resolve=>{
    let data='', done=false
    const s=tls.connect({host:endpoint.host,port:endpoint.port,servername:endpoint.host,
      minVersion:'TLSv1.2',rejectUnauthorized:true})
    function finish(result:boolean){if(done)return;done=true;clearTimeout(timer);s.destroy();resolve(result)}
    const timer=setTimeout(()=>finish(false),3000)
    s.on('error',()=>finish(false));s.on('close',()=>finish(false))
    s.on('data',(chunk:Buffer)=>{
      data+=chunk.toString('ascii')
      const end=data.indexOf('\n')
      if(end>=0)finish(pattern.test(data.slice(0,end)))
      else if(data.length>1024)finish(false)
    })
  })
}
async function smtpProbe(s:Server) {
  if(s.mode==='tls')return greeting(s,/^220[ -]/)
  const t=nodemailer.createTransport({host:s.host,port:s.port,secure:false,requireTLS:true,
    tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},connectionTimeout:2500,greetingTimeout:2500,socketTimeout:2500})
  try {return await t.verify()} catch{return false} finally{t.close()}
}
export async function discoverAddress(email:string,domain:string):Promise<Config|null> {
  const {imap,smtp}=candidates(domain)
  const [ri,rs]=await Promise.all([
    Promise.all(imap.map(s=>greeting(s,/^\* OK\b/i))),
    Promise.all(smtp.map(s=>smtpProbe(s)))
  ])
  const i=ri.indexOf(true),j=rs.indexOf(true)
  return i<0||j<0?null:{email,user:email,imap:imap[i],smtp:smtp[j]}
}
