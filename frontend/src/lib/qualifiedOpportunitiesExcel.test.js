import test from 'node:test'
import assert from 'node:assert/strict'
import {
  dealSourceInfo,
  effectiveCountry,
  effectiveDigestionMethods,
  effectiveIcpTier,
  effectiveSectors,
  prePipelineAgingSeverity,
  prePipelineStageKey,
  qualifiedAttentionReasons,
} from './qualifiedOpportunities.js'
import { buildQualifiedOpportunitiesWorkbook } from './qualifiedOpportunitiesExcel.js'

test('pre-pipeline helpers resolve contact enrichment fallbacks and SLAs', () => {
  const now = new Date('2026-12-13T16:00:00Z')
  const webDeal = {
    deal_id: 'Q-1',
    name: 'Nordic Battery Metals',
    pipeline: 'Active Sales Pipeline',
    stage: 'Qualified Opportunity - uncontacted',
    owner: null,
    create_date: '2026-12-01T14:00:00Z',
    last_contacted_date: null,
    last_activity_date: '2026-12-01T14:00:00Z',
    stage_history: [{ stage: 'Qualified Opportunity - uncontacted', changed_at: '2026-12-01T14:00:00Z' }],
    object_source: 'AUTOMATION_PLATFORM',
    source_detail: 'Create Deal from Website Form Submission',
    analytics_source: 'ORGANIC_SEARCH',
    overdue_tasks_count: 2,
    country: null,
    sectors: [],
    icp_tier: null,
    current_digestion_methods: [],
    contact_enrichment: {
      country: 'Sweden',
      subsectors: ['Recycling / Black Mass'],
      icp_tier: 'Tier 1',
      digestion_systems: ['Microwave'],
    },
  }

  const stageKey = prePipelineStageKey(webDeal)
  assert.equal(stageKey, 'qualified_uncontacted')
  assert.equal(dealSourceInfo(webDeal).primary, 'Website Form')
  assert.equal(effectiveCountry(webDeal), 'Sweden')
  assert.deepEqual(effectiveSectors(webDeal), ['Recycling / Black Mass'])
  assert.equal(effectiveIcpTier(webDeal), 'Tier 1')
  assert.deepEqual(effectiveDigestionMethods(webDeal), ['Microwave'])
  assert.equal(prePipelineAgingSeverity(webDeal, stageKey, now), 'bad')

  const reasons = qualifiedAttentionReasons(webDeal, stageKey, now)
  assert.ok(reasons.includes('Unassigned owner'))
  assert.ok(reasons.includes('Never contacted'))
  assert.ok(reasons.includes('2 overdue tasks'))
  assert.ok(reasons.includes('Past stage SLA'))
})

test('Qualified Opportunities Excel workbook exports stage colors, enriched contact fields, and notes', async () => {
  const now = new Date('2026-12-13T16:00:00Z')
  const deal = {
    deal_id: 'Q-1',
    name: 'Nordic Battery Metals',
    pipeline: 'Active Sales Pipeline',
    stage: 'Qualified Opportunity - uncontacted',
    owner: null,
    amount: 45000,
    currency: 'USD',
    create_date: '2026-12-01T14:00:00Z',
    last_contacted_date: null,
    last_activity_date: '2026-12-01T14:00:00Z',
    stage_history: [{ stage: 'Qualified Opportunity - uncontacted', changed_at: '2026-12-01T14:00:00Z' }],
    source_detail: 'Create Deal from Website Form Submission',
    overdue_tasks_count: 1,
    contacts: [{ id: 'c1', name: 'Astrid Lindholm', email: 'alindholm@nordic.se', phone: '+46 8 555 0144', job_title: 'Lab Director' }],
    contact_enrichment: { country: 'Sweden', subsectors: ['Recycling / Black Mass'], icp_tier: 'Tier 1', digestion_systems: ['Microwave'] },
  }

  const wb = await buildQualifiedOpportunitiesWorkbook(
    [{ key: 'qualified_uncontacted', title: 'Qualified Opportunity', rows: [{ deal, stageKey: 'qualified_uncontacted' }] }],
    { 'Q-1': { text: 'Assign to Kathy on Monday' } },
    now,
  )
  const sheet = wb.getWorksheet('Qualified Opportunities')
  assert.ok(sheet)
  // Row 1 = header, Row 2 = group banner, Row 3 = data row
  const row = sheet.getRow(3)
  assert.equal(row.getCell(1).value, 'Nordic Battery Metals')
  assert.equal(row.getCell(4).value, 'alindholm@nordic.se')
  assert.equal(row.getCell(6).value, 'Unassigned')
  assert.equal(row.getCell(10).value, 'Sweden')
  assert.equal(row.getCell(18).value, 'Never contacted')
  assert.equal(row.getCell(22).value, 'Assign to Kathy on Monday')
  assert.equal(row.getCell(1).fill.fgColor.argb, 'FFFFE4E6')
})
