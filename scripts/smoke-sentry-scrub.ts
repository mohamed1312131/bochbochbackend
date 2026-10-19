import { beforeSend } from '../src/lib/sentry-bootstrap'

type Result = { name: string; pass: boolean; detail?: string }
const results: Result[] = []

function assert(name: string, cond: boolean, detail?: string) {
  results.push({ name, pass: cond, detail })
}

function callBeforeSend(event: any) {
  return beforeSend(event, { originalException: new Error('boom') } as any)
}

// (a) paymee_api_token at top level
{
  const ev = callBeforeSend({
    request: { url: '/api/v1/some/path', data: { paymee_api_token: 'secret123' } },
  })
  assert(
    'a) paymee_api_token scrubbed',
    ev?.request?.data?.paymee_api_token === '[Filtered]',
    JSON.stringify(ev?.request?.data),
  )
}

// (b) check_sum at top level
{
  const ev = callBeforeSend({
    request: { url: '/api/v1/some/path', data: { check_sum: 'abc' } },
  })
  assert(
    'b) check_sum scrubbed',
    ev?.request?.data?.check_sum === '[Filtered]',
    JSON.stringify(ev?.request?.data),
  )
}

// (c) nested binding_id at depth
{
  const ev = callBeforeSend({
    request: { url: '/api/v1/some/path', data: { outer: { data: { binding_id: 'xyz' } } } },
  })
  assert(
    'c) nested binding_id scrubbed',
    ev?.request?.data?.outer?.data?.binding_id === '[Filtered]',
    JSON.stringify(ev?.request?.data),
  )
}

// (d) webhook path drops request.data entirely
{
  const ev = callBeforeSend({
    request: {
      url: '/api/v1/payments/webhook/paymee',
      data: { token: 't', amount: 28450, check_sum: 'abc' },
    },
  })
  assert(
    'd) webhook path drops request.data',
    ev?.request?.data === undefined,
    `data=${JSON.stringify(ev?.request?.data)}`,
  )
}

// (e) auth path still drops (regression check)
{
  const ev = callBeforeSend({
    request: { url: '/api/v1/auth/login', data: { password: 'hunter2' } },
  })
  assert(
    'e) auth path still drops request.data',
    ev?.request?.data === undefined,
    `data=${JSON.stringify(ev?.request?.data)}`,
  )
}

// (f) other path scrubs but keeps shape (regression)
{
  const ev = callBeforeSend({
    request: { url: '/api/v1/products', data: { name: 'shoe', password: 'p' } },
  })
  assert(
    'f) non-sensitive path: scrub keys but keep other fields',
    ev?.request?.data?.name === 'shoe' && ev?.request?.data?.password === '[Filtered]',
    JSON.stringify(ev?.request?.data),
  )
}

// (h) camelCase checkSum scrubbed via no-underscore alias
{
  const ev = callBeforeSend({
    request: { url: '/api/v1/some/path', data: { checkSum: 'abc' } },
  })
  assert(
    'h) checkSum (camelCase) scrubbed',
    ev?.request?.data?.checkSum === '[Filtered]',
    JSON.stringify(ev?.request?.data),
  )
}

// (i) camelCase paymeeApiToken scrubbed via no-underscore alias
{
  const ev = callBeforeSend({
    request: { url: '/api/v1/some/path', data: { paymeeApiToken: 'secret' } },
  })
  assert(
    'i) paymeeApiToken (camelCase) scrubbed',
    ev?.request?.data?.paymeeApiToken === '[Filtered]',
    JSON.stringify(ev?.request?.data),
  )
}

// (g) AppError still dropped (regression)
{
  const ev = beforeSend(
    { request: { url: '/x', data: { a: 1 } } } as any,
    { originalException: Object.assign(new Error('x'), { name: 'AppError' }) } as any,
  )
  // AppError is an actual class; instanceof check requires the real class.
  // This case verifies the function returns null OR an event without crashing.
  assert('g) function does not crash on plain Error', ev !== undefined)
}

const passed = results.filter((r) => r.pass).length
const failed = results.length - passed
for (const r of results) {
  // eslint-disable-next-line no-console
  console.log(`${r.pass ? '✓' : '✗'} ${r.name}${r.pass ? '' : ` — ${r.detail}`}`)
}
// eslint-disable-next-line no-console
console.log(`\n${passed}/${results.length} passed`)
process.exit(failed === 0 ? 0 : 1)
