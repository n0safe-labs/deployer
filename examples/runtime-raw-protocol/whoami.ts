/**
 * Raw Runtime API example: no SDK, only Node's `http` module.
 *
 * This is the executable version of the SDK-less promise. If this file needs a
 * package to work, the open protocol is not real.
 */

import { request } from 'node:http'

const socketPath =
    process.env.DEPLOYER_RUNTIME_SOCKET ?? '/run/deployer-runtime/runtime.sock'
const token = process.env.DEPLOYER_RUNTIME_TOKEN

if (token === undefined || token === '') {
    throw new Error(
        'DEPLOYER_RUNTIME_TOKEN is not set; this process is not a Deployer workload.'
    )
}

type RawResponse = {
    status: number
    headers: Record<string, string | string[] | undefined>
    body: string
}

function get(path: string): Promise<RawResponse> {
    return new Promise((resolve, reject) => {
        const req = request(
            {
                socketPath,
                path,
                method: 'GET',
                headers: {
                    authorization: `Bearer ${token}`,
                    accept: 'application/json',
                    'x-deployer-runtime-version': '1',
                },
            },
            (res) => {
                const chunks: Buffer[] = []
                res.on('data', (chunk: Buffer) => chunks.push(chunk))
                res.on('end', () => {
                    resolve({
                        status: res.statusCode ?? 0,
                        headers: res.headers,
                        body: Buffer.concat(chunks).toString('utf8'),
                    })
                })
                res.on('error', reject)
            }
        )
        req.on('error', (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') {
                reject(
                    new Error(
                        `Runtime socket is not reachable at ${socketPath} (${String(error.code)}). Is this process deployed by Deployer?`
                    )
                )
                return
            }
            reject(error)
        })
        req.end()
    })
}

async function getJson(path: string): Promise<unknown> {
    const response = await get(path)
    let parsed: unknown
    try {
        parsed = JSON.parse(response.body) as unknown
    } catch {
        throw new Error(
            `Runtime API returned non-JSON (${String(response.status)}): ${response.body.slice(0, 200)}`
        )
    }
    if (response.status >= 400) {
        const error = parsed as { code?: string; message?: string }
        throw new Error(
            `Runtime API ${String(response.status)} ${error.code ?? ''}: ${error.message ?? response.body}`
        )
    }
    return parsed
}

const info = await getJson('/api/v1/meta')
const me = await getJson('/api/v1/meta/whoami')

console.log(JSON.stringify({ info, me }, null, 2))
