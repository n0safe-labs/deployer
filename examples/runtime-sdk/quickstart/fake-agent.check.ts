/**
 * Offline runnable check for the quickstart SDK surface.
 *
 * Starts the SDK fake agent on a temporary Unix socket and exercises the calls
 * the quickstart makes; no deployed runtime or network is involved.
 *
 * Run: bun --bun examples/runtime-sdk/quickstart/fake-agent.check.ts
 */
import assert from 'node:assert/strict'

import {
    RuntimeClient,
    isRuntimeError,
} from '../../../packages/runtime-sdk/src/index.ts'
import {
    FakeRuntimeAgent,
    loadVectors,
} from '../../../packages/runtime-sdk/src/testing/index.ts'

const agent = await FakeRuntimeAgent.start()
const runtime = new RuntimeClient({
    socketPath: agent.socketPath,
    token: 'tok_app_full',
})
try {
    assert.equal(runtime.isAvailable(), true)
    const info = await runtime.info()
    assert.equal(info.protocolVersion, 1)
    assert.ok(info.features.includes('identity'))

    const me = await runtime.whoami()
    assert.equal(me.serviceId, 'svc_conformance')
    assert.equal(me.protocolVersion, 1)

    const config = await runtime.config.all()
    assert.equal(config.revision, 'rev_conformance_1')

    const evaluation = await runtime.flags.evaluate('checkout.new', {
        fallback: false,
    })
    assert.equal(evaluation.value, true)
    assert.equal(evaluation.key, 'checkout.new')

    const lines = []
    for await (const line of runtime.logs.stream(
        { level: 'info', follow: false },
        { signal: AbortSignal.timeout(5_000) }
    )) {
        lines.push(line)
        break
    }
    assert.ok(lines.length >= 1)
    assert.equal(typeof lines[0]?.text, 'string')

    const minted = await runtime.peer.assertion({
        audience: 'peer',
        targetServiceId: 'svc_target',
        scopes: ['peer.read'],
    })
    assert.equal(minted.tokenType, 'Bearer')
    const verified = await runtime.peer.verify({
        assertion: minted.assertion,
        audience: 'peer',
    })
    assert.equal(verified.verified, true)
    assert.equal(verified.targetServiceId, 'svc_conformance')

    const accessLog = await runtime.accessLog.query({
        window: '1h',
        limit: 2,
    })
    assert.equal(accessLog.serviceId, 'svc_conformance')
    assert.equal(accessLog.window, '1h')
    assert.ok(accessLog.events.length >= 1)

    const vectors = await loadVectors()
    assert.equal(vectors.available, true)
    if (vectors.available) assert.ok(vectors.vectors.length >= 100)

    // Typed error check: a token that is not accepted yields UNAUTHENTICATED.
    const bad = new RuntimeClient({
        socketPath: agent.socketPath,
        token: 'wrong-token',
        autoNegotiate: false,
    })
    try {
        await bad.whoami()
        assert.fail('expected wrong-token whoami to fail')
    } catch (error) {
        assert.ok(isRuntimeError(error))
        assert.equal(error.kind, 'http')
        assert.equal(error.status, 401)
        assert.equal(error.code, 'UNAUTHENTICATED')
        assert.ok(!String(error.message).includes('wrong-token'))
    } finally {
        await bad.close()
    }

    console.log('ok: quickstart runtime-sdk calls work against the fake agent')
} finally {
    await runtime.close()
    await agent.close()
}
