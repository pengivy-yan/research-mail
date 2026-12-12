import { ImapFlow } from 'imapflow'
import nodemailer from 'nodemailer'
import socks from 'socks'
import { simpleParser } from 'mailparser'
import { latestRange, proxyUrl } from './core.ts'

export type Account = { email: string; secret: string }
export type Routes = { imap?: string; smtp?: string }
export function getRoutes(): Routes {
  return { imap: proxyUrl(process.env.RESEARCHMAIL_IMAP_PROXY), smtp: proxyUrl(process.env.RESEARCHMAIL_SMTP_PROXY, true) }
}

export async function inboxProbe(account: Account, routes: Routes) {
  const c = new ImapFlow({
    host: 'imap.163.com', port: 993, secure: true, auth: { user: account.email, pass: account.secret },
    clientInfo: { name: 'Research Mail', version: '0.0.1', os: 'Windows' },
    logger: false, disableAutoIdle: true, proxy: routes.imap, connectionTimeout: 12000,
    greetingTimeout: 10000, socketTimeout: 20000, tls: { rejectUnauthorized: true }
  })
  c.on('error', () => { /* commands report their own failures; never print raw connection data */ })
  try {
    await c.connect()
    const folders = await c.list()
    const info = await c.mailboxOpen('INBOX', { readOnly: true })
    const range = latestRange(info.exists)
    let metadata = 0
    let parseUid: number | undefined
    if (range) for await (const item of c.fetch(range, { uid: true, envelope: true, size: true })) {
      metadata++
      if (item.size && item.size <= 1_000_000 && (parseUid === undefined || item.uid > parseUid)) parseUid = item.uid
    }
    let parsed = false
    if (parseUid !== undefined) {
      const item = await c.fetchOne(String(parseUid), { source: { start: 0, maxLength: 1_000_000 } }, { uid: true })
      if (item && item.source) {
        await simpleParser(item.source, { skipImageLinks: true, skipHtmlToText: true, skipTextToHtml: true })
        parsed = true
      }
    }
    return { folders: folders.length, inbox: info.exists, metadata, parsed }
  } finally { c.close() }
}

export function smtpTransport(account: Account, routes: Routes) {
  const t = nodemailer.createTransport({
    host: 'smtp.163.com', port: 465, secure: true, auth: { user: account.email, pass: account.secret },
    proxy: routes.smtp, tls: { rejectUnauthorized: true }, logger: false, debug: false,
    connectionTimeout: 12000, greetingTimeout: 10000, socketTimeout: 20000
  })
  if (routes.smtp?.startsWith('socks')) t.set('proxy_socks_module', socks)
  return t
}

