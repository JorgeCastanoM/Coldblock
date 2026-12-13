import assert from 'node:assert/strict'
import test from 'node:test'
import ExcelJS from 'exceljs'
import { buildPostSaleWorkbook } from './postSaleExcel.js'

test('Post-sale Excel export preserves stage colors, contact info, meetings, trials, overdue tasks, notes, and skips 0-deal stages', async () => {
  const now = new Date('2026-12-12T15:00:00Z')
  const groups = [
    {
      title: 'Ready to ship',
      subtitle: 'Confirm shipping address, logistics & kickoff',
      rows: [
        {
          stageKey: 'ready_to_ship',
          deal: {
            deal_id: 'D1',
            name: 'Pacific Enviro — CBL',
            stage: 'Ready to ship',
            amount: 52000,
            currency: 'USD',
            close_date: '2026-12-01T12:00:00Z',
            stage_history: [{ stage: 'Ready to ship', changed_at: '2026-12-01T12:00:00Z' }],
            expected_products: ['CBL'],
            purchase_type: 'Purchase',
            country: 'Canada',
            sectors: ['Environmental'],
            owner: { name: 'Sales Rep' },
            onboarding_owner: { name: 'Tech Trainer' },
            last_contacted_date: '2026-12-10T12:00:00Z',
            overdue_tasks_count: 0,
            next_step: 'Confirm crate pickup',
            contacts: [
              { name: 'David Chen', email: 'dchen@pacific.ca', phone: '+1 604-555-0142', job_title: 'Director' },
            ],
            meetings: [
              { id: 'M1', title: 'Installation Kickoff', start_time: '2026-12-18T17:00:00Z', outcome: null },
            ],
          },
        },
      ],
    },
    {
      title: 'Customer Received',
      rows: [],
    },
    {
      title: 'Installation/Technical Follow up',
      rows: [
        {
          stageKey: 'installation_followup',
          deal: {
            deal_id: 'D2',
            name: 'Andes Mining — CBM',
            stage: 'Installation/Technical Follow up',
            amount: 38500,
            currency: 'CAD',
            close_date: '2026-10-15T12:00:00Z',
            stage_history: [{ stage: 'Installation/Technical Follow up', changed_at: '2026-11-05T12:00:00Z' }],
            expected_products: [],
            items: [{ name: 'CBM Lid Assembly', sku: 'L3CBM001' }],
            purchase_type: '90 Day Trial',
            trial_end_date: '2027-01-30',
            country: 'Peru',
            sectors: ['Mining'],
            owner: { name: 'Sales Rep' },
            onboarding_owner: null,
            last_contacted_date: '2026-11-25T12:00:00Z',
            overdue_tasks_count: 3,
            next_step: 'Book remote training',
            contacts: [{ name: 'Camila Rojas', email: 'crojas@andes.pe', phone: '+51 1 555', job_title: null }],
            meetings: [],
          },
        },
      ],
    },
  ]

  const workbook = await buildPostSaleWorkbook(groups, { D2: { text: 'Proposed Tuesday 10am training' } }, now)
  const reopened = new ExcelJS.Workbook()
  await reopened.xlsx.load(await workbook.xlsx.writeBuffer())
  const sheet = reopened.getWorksheet('Post-sale Pipeline')

  assert.equal(sheet.getCell('A1').value, 'Account')
  assert.equal(sheet.getCell('A1').fill.fgColor.argb, 'FF111111')
  assert.equal(sheet.views[0].xSplit, 1)
  assert.equal(sheet.views[0].ySplit, 1)

  // Row 2 = Ready to ship group header, Row 3 = D1
  assert.equal(sheet.getCell('A3').value, 'Pacific Enviro — CBL')
  assert.equal(sheet.getCell('B3').value, 'David Chen (Director)')
  assert.equal(sheet.getCell('C3').value, 'dchen@pacific.ca')
  assert.equal(sheet.getCell('D3').value, '+1 604-555-0142')
  assert.equal(sheet.getCell('E3').value, 'CBL')
  assert.equal(sheet.getCell('F3').value, 'Sales Rep')
  assert.equal(sheet.getCell('I3').value, 52000)
  assert.match(sheet.getCell('P3').value, /Upcoming:.*Installation Kickoff/)
  assert.equal(sheet.getCell('R3').value, null)
  assert.ok(sheet.getCell('A3').fill.fgColor.argb.endsWith('E0E7FF'))

  // Empty Customer Received group was skipped; Row 4 = Installation header, Row 5 = D2
  assert.equal(sheet.getCell('A5').value, 'Andes Mining — CBM')
  assert.equal(sheet.getCell('E5').value, 'CBM Lid Assembly')
  assert.equal(sheet.getCell('F5').value, 'Sales Rep')
  assert.equal(sheet.getCell('H5').value.toISOString(), '2027-01-30T00:00:00.000Z')
  assert.match(sheet.getCell('I5').numFmt, /CAD/)
  assert.equal(sheet.getCell('P5').value, 'No meeting yet')
  assert.equal(sheet.getCell('R5').value, 3)
  assert.equal(sheet.getCell('T5').value, 'Proposed Tuesday 10am training')
  assert.ok(sheet.getCell('A5').fill.fgColor.argb.endsWith('FEF3C7'))

  // Stage key only lists the 2 non-zero stages (rows 8 and 9 after blank row 6 and header row 7)
  assert.equal(sheet.getCell('A7').value, 'STAGE KEY')
  assert.equal(sheet.getCell('A8').value, 'Ready to ship')
  assert.equal(sheet.getCell('B8').value, 1)
  assert.equal(sheet.getCell('A9').value, 'Installation/Technical Follow up')
  assert.equal(sheet.getCell('B9').value, 1)
})
