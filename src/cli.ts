import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { backoff, failureKind } from './core.ts'

const ps = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const vault = fileURLToPath(new URL('../scripts/vault.ps1', import.meta.url))
const vaultArgs = ['-NoLogo', '-NoProfile', '-File', vault]
function loadAccount() {
  try {
    const { email, secret } = JSON.parse(execFileSync(ps, [...vaultArgs, 'Read'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true
    }))
    if (typeof email !== 'string' || !/^[a-z0-9][a-z0-9._+-]*@163\.com$/i.test(email) || typeof secret !== 'string' || !secret) throw new Error()
    return { email, secret }
  } catch {
    throw new Error('NO_VAULT')
  }
}

async function main() {
  const cmd = process.argv[2]
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log('Research Mail Phase 0: npm run mail -- setup | check | watch | send-self')
    return
  }
  if (!['setup', 'check', 'watch', 'send-self'].includes(cmd) || process.argv.length !== 3) {
    console.error('Unknown command or unexpected arguments. No credential is accepted on the command line.')
    process.exitCode = 2
    return
  }
  if (process.platform !== 'win32') throw new Error('WINDOWS_REQUIRED')
  if (cmd === 'setup') {
    if (!process.stdin.isTTY) throw new Error('INTERACTIVE_REQUIRED')
    process.exitCode = spawnSync(ps, [...vaultArgs, 'Setup'], { stdio: 'inherit' }).status ?? 1
    return
  }
  const account = loadAccount()
  const { getRoutes, inboxProbe, smtpTransport } = await import('./mail.ts')
  const routes = getRoutes()
  async function imap() {
    const result = await inboxProbe(account, routes)
    console.log('IMAP OK:', JSON.stringify(result))
  }
  if (cmd === 'watch') {
    let failures = 0
    while (true) {
      try {
        await imap()
        failures = 0
        await wait(30_000)
      } catch (err) {
        const kind = failureKind(err)
        if (kind !== 'network') {
          console.error('IMAP paused:', kind, '(credentials kept)')
          process.exitCode = 1
          return
        }
        const ms = backoff(failures++)
        console.error('IMAP network error; retry in', Math.round(ms / 1000), 's (credentials kept)')
        await wait(ms)
      }
    }
  }
  if (cmd === 'check') {
    try { await imap() } catch (err) { console.error('IMAP failed:', failureKind(err)); process.exitCode = 1 }
    const t = smtpTransport(account, routes)
    try { await t.verify(); console.log('SMTP authentication OK (no mail sent).') }
    catch (err) { console.error('SMTP failed:', failureKind(err)); process.exitCode = 1 }
    finally { t.close() }
    return
  }
  if (!process.stdin.isTTY) throw new Error('INTERACTIVE_REQUIRED')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    console.log('To:', account.email, '\nSubject: Research Mail Phase 0 test\nBody: Local SMTP delivery test.')
    if ((await rl.question('Send exactly one test to your own mailbox? Type SEND: ')) !== 'SEND') return
  } finally { rl.close() }
  const t = smtpTransport(account, routes)
  try {
    await t.sendMail({ from: account.email, to: account.email, subject: 'Research Mail Phase 0 test', text: 'Local SMTP delivery test.' })
    console.log('SMTP accepted the test. Check your inbox for delivery.')
  } catch (err) {
    console.error('Send not confirmed:', failureKind(err), 'Check inbox before attempting again. Not auto-retried.')
    process.exitCode = 1
  } finally { t.close() }
}

main().catch((err: unknown) => {
  const key = err instanceof Error ? err.message : ''
  const labels: Record<string, string> = {
    NO_VAULT: 'No usable local credential. Run npm run mail -- setup from your Windows terminal.',
    INTERACTIVE_REQUIRED: 'Open an interactive Windows terminal for this command.',
    WINDOWS_REQUIRED: 'The Phase 0 credential store requires Windows.',
    INVALID_PROXY: 'Invalid proxy configuration. Check the supported protocol and URL.'
  }
  console.error(Object.hasOwn(labels, key) ? labels[key] : 'Unexpected local error (details omitted to protect credentials).')
  process.exitCode = 1
})

