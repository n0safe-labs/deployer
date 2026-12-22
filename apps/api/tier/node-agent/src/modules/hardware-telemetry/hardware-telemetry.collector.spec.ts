import { describe, expect, it } from 'vitest'

import {
    collectHardwareTelemetry,
    redactHardwareTelemetryFields,
} from './hardware-telemetry.collector'
import {
    createRealHardwareTelemetryReader,
    type HardwareTelemetryReader,
} from './hardware-telemetry.reader'

function fakeReader(
    overrides: Partial<HardwareTelemetryReader> = {}
): HardwareTelemetryReader {
    return {
        cpus: () => [{ model: 'Fake CPU Model' }, { model: 'Fake CPU Model' }],
        totalmem: () => 16_000_000_000,
        freemem: () => 4_000_000_000,
        platform: () => 'linux',
        release: () => '6.8.0-fake',
        arch: () => 'x64',
        version: () => '#1 SMP',
        networkInterfaces: () => ({
            eth0: [
                {
                    address: '10.0.0.2',
                    mac: '00:11:22:33:44:55',
                    internal: false,
                },
            ],
            lo: [
                {
                    address: '127.0.0.1',
                    mac: '00:00:00:00:00:00',
                    internal: true,
                },
            ],
        }),
        statfs: () =>
            Promise.resolve({
                blocks: 1_000_000,
                bsize: 4096,
                bavail: 500_000,
                bfree: 600_000,
            }),
        readFile: (path) => {
            if (path === '/proc/cpuinfo') {
                return Promise.resolve(
                    'processor\t: 0\nphysical id : 0\ncore id : 0\n\nprocessor\t: 1\nphysical id : 0\ncore id : 1\n'
                )
            }
            if (path === '/proc/meminfo') {
                return Promise.resolve('MemAvailable: 8000000 kB\n')
            }
            if (path === '/proc/mounts') {
                return Promise.resolve(
                    '/dev/sda1 / ext4 rw 0 0\nproc /proc proc rw 0 0\n'
                )
            }
            if (path === '/sys/class/net/eth0/operstate') {
                return Promise.resolve('up\n')
            }
            if (path === '/sys/class/net/lo/operstate') {
                return Promise.resolve('unknown\n')
            }
            return Promise.reject(new Error('missing'))
        },
        readdir: () =>
            Promise.reject(
                Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
            ),
        ...overrides,
    }
}

describe('hardware telemetry collector', () => {
    it('collects normalized OS/hardware facts and marks absent GPUs unavailable', async () => {
        const facts = await collectHardwareTelemetry(fakeReader())
        expect(facts.cpu).toEqual({
            model: 'Fake CPU Model',
            logicalCount: 2,
            physicalCount: 2,
            unavailableReason: null,
        })
        expect(facts.memory).toEqual({
            totalBytes: 16_000_000_000,
            availableBytes: 8_192_000_000,
            unavailableReason: null,
        })
        expect(facts.disks.devices).toEqual([
            {
                device: '/dev/sda1',
                mountPoint: '/',
                filesystem: 'ext4',
                totalBytes: 4_096_000_000,
                availableBytes: 2_048_000_000,
                usedBytes: 2_048_000_000,
            },
        ])
        expect(facts.disks.totalBytes).toBe(4_096_000_000)
        expect(facts.os).toEqual({
            name: 'linux',
            version: '#1 SMP',
            kernel: '6.8.0-fake',
            arch: 'x64',
            unavailableReason: null,
        })
        expect(facts.gpus.available).toBe(false)
        expect(facts.gpus.devices).toEqual([])
        expect(facts.gpus.reason).toContain('No GPU probe source')
        expect(facts.network.interfaces).toEqual([
            {
                name: 'eth0',
                addresses: ['10.0.0.2'],
                mac: '00:11:22:33:44:55',
                internal: false,
                up: true,
            },
            {
                name: 'lo',
                addresses: ['127.0.0.1'],
                mac: '00:00:00:00:00:00',
                internal: true,
                up: null,
            },
        ])
        expect(facts.redactedFields).toEqual([])
    })

    it('reports real GPU entries only when the host probe source returns them', async () => {
        const facts = await collectHardwareTelemetry(
            fakeReader({
                readdir: () => Promise.resolve(['0000:01:00.0']),
                readFile: (path) => {
                    if (
                        path ===
                        '/proc/driver/nvidia/gpus/0000:01:00.0/information'
                    ) {
                        return Promise.resolve(
                            'Model: Fake RTX\nGPU UUID: not-stored\n'
                        )
                    }
                    return fakeReader().readFile(path)
                },
            })
        )
        expect(facts.gpus.available).toBe(true)
        expect(facts.gpus.devices).toEqual([
            { index: 0, name: 'Fake RTX', memoryTotalBytes: null },
        ])
        expect(facts.gpus.reason).toContain('/proc/driver/nvidia/gpus')
    })

    it('isolates failing probes to null/empty values with reasons, never 0 or healthy', async () => {
        const facts = await collectHardwareTelemetry(
            fakeReader({
                cpus: () => {
                    throw new Error('cpu probe failed')
                },
                totalmem: () => Number.NaN,
                freemem: () => -1,
                platform: () => {
                    throw new Error('os probe failed')
                },
                release: () => {
                    throw new Error('kernel probe failed')
                },
                arch: () => {
                    throw new Error('arch probe failed')
                },
                version: () => {
                    throw new Error('version probe failed')
                },
                networkInterfaces: () => {
                    throw new Error('network probe failed')
                },
                statfs: () => Promise.reject(new Error('statfs failed')),
                readFile: () => Promise.reject(new Error('proc unavailable')),
                readdir: () => Promise.reject(new Error('gpu probe failed')),
            })
        )
        expect(facts.cpu.model).toBeNull()
        expect(facts.cpu.logicalCount).toBeNull()
        expect(facts.cpu.unavailableReason).not.toBeNull()
        expect(facts.memory.totalBytes).toBeNull()
        expect(facts.memory.availableBytes).toBeNull()
        expect(facts.memory.unavailableReason).not.toBeNull()
        expect(facts.disks.totalBytes).toBeNull()
        expect(facts.disks.availableBytes).toBeNull()
        expect(facts.disks.unavailableReason).not.toBeNull()
        expect(
            facts.disks.devices.every((device) => device.totalBytes === null)
        ).toBe(true)
        expect(facts.os.name).toBeNull()
        expect(facts.os.kernel).toBeNull()
        expect(facts.os.arch).toBeNull()
        expect(facts.os.unavailableReason).not.toBeNull()
        expect(facts.network.interfaces).toEqual([])
        expect(facts.network.unavailableReason).not.toBeNull()
        expect(facts.gpus.available).toBe(false)
        expect(facts.gpus.devices).toEqual([])
        expect(facts.gpus.reason).not.toBeNull()
    })

    it('strips secret-bearing keys if any unexpected field reaches the redactor', () => {
        const result = redactHardwareTelemetryFields({
            cpu: { model: 'CPU', apiKey: 'secret-key' },
            os: { kernel: '6.8', env: { SECRET: 'x' } },
        })
        expect(result.value).toEqual({
            cpu: { model: 'CPU' },
            os: { kernel: '6.8' },
        })
        expect(result.redactedFields).toEqual(['cpu.apiKey', 'os.env'])
    })

    it('collects structurally valid bounded facts from the real OS reader', async () => {
        const facts = await collectHardwareTelemetry(
            createRealHardwareTelemetryReader()
        )
        expect(facts.disks.devices.length).toBeLessThanOrEqual(16)
        expect(facts.network.interfaces.length).toBeLessThanOrEqual(32)
        expect(facts.redactedFields).toEqual([])
        expect(typeof facts.gpus.available).toBe('boolean')
        if (facts.cpu.logicalCount !== null) {
            expect(facts.cpu.logicalCount).toBeGreaterThan(0)
        }
        if (facts.memory.totalBytes !== null) {
            expect(facts.memory.totalBytes).toBeGreaterThanOrEqual(0)
        }
        for (const device of facts.disks.devices) {
            if (device.totalBytes !== null) {
                expect(device.totalBytes).toBeGreaterThanOrEqual(0)
            }
        }
        for (const iface of facts.network.interfaces) {
            expect(iface.addresses.length).toBeLessThanOrEqual(16)
        }
    })
})
