import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backoff, failureKind, latestRange, proxyUrl } from '../src/core.ts'

test('latest 20 sequence numbers, including empty or small inboxes', () => {
  assert.equal(latestRange(0), null)
  assert.equal(latestRange(3), '1:3')
  assert.equal(latestRange(20), '1:20')
  assert.equal(latestRange(21), '2:21')
  assert.throws(() => latestRange(-1))
})
test('recognize transient errors separately from credentials and TLS', () => {
  assert.equal(failureKind({ code: 'ECONNRESET' }), 'network')
  assert.equal(failureKind({ code: 'CONNECT_TIMEOUT' }), 'network')
  assert.equal(failureKind({ code: 'EAUTH' }), 'auth')
  assert.equal(failureKind({ authenticationFailed: true }), 'auth')
  assert.equal(failureKind({ code: 'CERT_HAS_EXPIRED' }), 'tls')
  assert.equal(failureKind(null), 'other')
})
test('backoff grows and is capped', () => {
  assert.equal(backoff(0, () => 0.5), 2000)
  assert.equal(backoff(2, () => 0.5), 8000)
  assert.equal(backoff(50, () => 0.9), 300000)
})
test('validate proxies separately and reject credentials or URL paths', () => {
  assert.equal(proxyUrl(), undefined)
  assert.equal(proxyUrl('socks5://127.0.0.1:1080', true), 'socks5://127.0.0.1:1080')
  assert.throws(() => proxyUrl('http://a:b@localhost:8080'))
  assert.throws(() => proxyUrl('http://localhost:8080/api'))
  assert.throws(() => proxyUrl('https://localhost:8080', true))
})

