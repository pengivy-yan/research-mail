export function latestRange(exists: number, limit = 20): string | null {
  if (!Number.isSafeInteger(exists) || exists < 0 || !Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError('Invalid mailbox count or limit')
  }
  return exists ? [Math.max(1, exists - limit + 1), exists].join(':') : null
}

export function proxyUrl(value?: string, smtp = false): string | undefined {
  if (!value) return undefined
  let u: URL
  try { u = new URL(value) } catch { throw new Error('INVALID_PROXY') }
  const protocols = smtp ? ['http:', 'socks4:', 'socks4a:', 'socks5:'] : ['http:', 'https:', 'socks:', 'socks4:', 'socks4a:', 'socks5:']
  if (!protocols.includes(u.protocol) || !u.hostname || u.username || u.password ||
      (u.pathname !== '' && u.pathname !== '/') || u.hash || u.search) {
    throw new Error('INVALID_PROXY')
  }
  return u.href
}

export function failureKind(err: unknown): 'auth' | 'network' | 'tls' | 'other' {
  const e = (err && typeof err === 'object' ? err : {}) as Record<string, unknown>
  const code = String(e.code ?? '')
  // Provider refusal may mean a revoked code, an IP restriction, or an IMAP setting.
  if (e.authenticationFailed === true || ['EAUTH', 'AUTHENTICATIONFAILED', 'AUTHENTICATIONFAILED-EXHAUSTED'].includes(code)) return 'auth'
  if (/CERT|TLS|SSL/.test(code)) return 'tls'
  if (/^(EAI_AGAIN|ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EPIPE|ESOCKET|EDNS|ECONNECTION|NoConnection)$/.test(code) || /TIMEOUT/i.test(code)) return 'network'
  return 'other'
}

export function backoff(attempt: number, random = Math.random): number {
  return Math.min(300_000, Math.round(2_000 * 2 ** Math.min(8, Math.max(0, attempt)) * (0.8 + random() * 0.4)))
}

