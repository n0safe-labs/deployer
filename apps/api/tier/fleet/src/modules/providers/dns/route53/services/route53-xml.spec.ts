import { describe, expect, it } from 'vitest'

import {
    buildChangeBatchXml,
    parseHostedZones,
    parseResourceRecordSets,
} from './route53-xml'

describe('parseHostedZones', () => {
    it('reads ids, names and delegation nameservers', () => {
        const xml = `
        <ListHostedZonesResponse>
          <HostedZones>
            <HostedZone>
              <Id>/hostedzone/Z123</Id>
              <Name>example.com.</Name>
              <DelegationSet>
                <NameServers>
                  <Name>ns-1.awsdns-01.org.</Name>
                  <Name>ns-2.awsdns-02.co.uk.</Name>
                </NameServers>
              </DelegationSet>
            </HostedZone>
          </HostedZones>
          <IsTruncated>false</IsTruncated>
        </ListHostedZonesResponse>`
        expect(parseHostedZones(xml)).toEqual([
            {
                id: 'Z123',
                name: 'example.com',
                nameServers: ['ns-1.awsdns-01.org', 'ns-2.awsdns-02.co.uk'],
            },
        ])
    })
})

describe('parseResourceRecordSets', () => {
    it('reads value records and alias targets', () => {
        const xml = `
        <ListResourceRecordSetsResponse>
          <ResourceRecordSets>
            <ResourceRecordSet>
              <Name>www.example.com.</Name>
              <Type>A</Type>
              <TTL>300</TTL>
              <ResourceRecords>
                <ResourceRecord><Value>203.0.113.5</Value></ResourceRecord>
              </ResourceRecords>
            </ResourceRecordSet>
            <ResourceRecordSet>
              <Name>example.com.</Name>
              <Type>A</Type>
              <AliasTarget>
                <HostedZoneId>ZALIAS</HostedZoneId>
                <DNSName>dualstack.lb.elb.amazonaws.com.</DNSName>
              </AliasTarget>
            </ResourceRecordSet>
          </ResourceRecordSets>
        </ListResourceRecordSetsResponse>`
        expect(parseResourceRecordSets(xml)).toEqual([
            {
                name: 'www.example.com',
                type: 'A',
                ttl: 300,
                contents: ['203.0.113.5'],
                alias: null,
            },
            {
                name: 'example.com',
                type: 'A',
                ttl: 300,
                contents: [],
                alias: {
                    dnsName: 'dualstack.lb.elb.amazonaws.com',
                    hostedZoneId: 'ZALIAS',
                },
            },
        ])
    })
})

describe('buildChangeBatchXml', () => {
    it('builds a value change', () => {
        const xml = buildChangeBatchXml({
            action: 'UPSERT',
            name: 'www.example.com',
            type: 'CNAME',
            ttl: 60,
            contents: ['edge.example.net'],
            comment: 'managed by deployer',
        })
        expect(xml).toContain('<Action>UPSERT</Action>')
        expect(xml).toContain('<Name>www.example.com</Name>')
        expect(xml).toContain('<Type>CNAME</Type>')
        expect(xml).toContain('<TTL>60</TTL>')
        expect(xml).toContain(
            '<ResourceRecord><Value>edge.example.net</Value></ResourceRecord>'
        )
        expect(xml).toContain('<Comment>managed by deployer</Comment>')
    })

    it('builds an ALIAS change without TTL or ResourceRecords', () => {
        const xml = buildChangeBatchXml({
            action: 'UPSERT',
            name: 'example.com',
            type: 'A',
            alias: {
                dnsName: 'dualstack.lb.elb.amazonaws.com',
                hostedZoneId: 'ZALIAS',
            },
        })
        expect(xml).toContain('<AliasTarget>')
        expect(xml).toContain('<HostedZoneId>ZALIAS</HostedZoneId>')
        expect(xml).toContain(
            '<DNSName>dualstack.lb.elb.amazonaws.com</DNSName>'
        )
        expect(xml).not.toContain('<TTL>')
    })

    it('escapes XML in record values', () => {
        const xml = buildChangeBatchXml({
            action: 'UPSERT',
            name: 'txt.example.com',
            type: 'TXT',
            contents: ['"a&b<c>"'],
        })
        expect(xml).toContain('a&amp;b&lt;c&gt;')
    })
})
