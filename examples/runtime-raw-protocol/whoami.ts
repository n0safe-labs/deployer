/**
 * Raw Runtime API example: no SDK, only Node's `http` module.
 *
 * This is the executable version of the SDK-less promise. If this file needs a
 * package to work, the open protocol is not real.
 */

import { request } from 'node:http'

const socketPath =
    process.env.DEPLOYER_RUNTIME_SOCKET ??
    '/run/deployer-runtime/runtime.sock'
const token = process.env.DEPLOYER_RUNTIME_TOKEN

if (token === undefined || token === '') {
    throw new Error(
        'DEPLOYER_RUNTIME_TOKEN is not set; this process is not a Deployer workload.'
    )
}

function get(path: string): Promise<unknown> {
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
                    const body = Buffer.concat(chunks).toString('utf8')
                    if (res.statusCode === undefined || res.statusCode >= 400) {
                        reject(
                            new Error(
                                `Runtime API ${String(res.statusCode)}: ${body}`
                            )
                        )
                        return
                    }
                    try {
                        resolve(JSON.parse(body) as unknown)
                    } catch {
                        reject(
                            new Error(
                                `Runtime API returned non-JSON: ${body.slice(0, 200)}`
                            )
                        )
                    }
                })
            }
        )
        req.on('error', (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') {
                reject(
                    new Error(
                        `Runtime socket is not reachable at ${socketPath}. Is this process deployed by Deployer?`
                    )
                )
                return
            }
            reject(error)
        })
        req.end()
    })
}

const info = await get('/api/v1/meta')
const me = await get('/api/v1/meta/whoami')

console.log(JSON.stringify({ info, me }, null, 2))
