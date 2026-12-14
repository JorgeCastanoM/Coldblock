import { daysInCurrentStage, daysSinceLastActivity } from './deals.js'
import { parseFishbowlDate } from './format.js'
import {
  PRE_PIPELINE_STAGES,
  dealSourceInfo,
  daysSinceLastContactOnly,
  effectiveCountry,
  effectiveDigestionMethods,
  effectiveIcpTier,
  effectiveSectors,
  isNeverContacted,
  personLabel,
  primaryContactOf,
  stageEnteredDateOf,
  unitsForDeal,
} from './qualifiedOpportunities.js'

// Matches the light Meeting view palette in index.css.
const COLORS = {
  qualified_uncontacted: ['FFE4E6', 'BE123C'],
  outreach_underway: ['FEF3C7', 'B45309'],
  deferred_dialogue: ['F3E8FF', '7E22CE'],
  deferred_confirmed: ['CFFAFE', '0E7490'],
}

const COLUMNS = [
  ['Account / Deal', 34],
  ['Origin', 20],
  ['Contact', 24],
  ['Contact Email', 28],
  ['Contact Phone', 18],
  ['Owner', 20],
  ['Stage', 30],
  ['ICP Tier', 12],
  ['Sector / Application', 24],
  ['Country', 16],
  ['Digestion Method', 20],
  ['Samples / Day', 14],
  ['Expected Unit', 22],
  ['Est. Amount', 16],
  ['Currency', 10],
  ['Created', 14],
  ['Days in Stage', 14],
  ['Last Contact', 16],
  ['Days Since Activity', 16],
  ['Overdue Tasks', 14],
  ['Next Step', 30],
  ['Notes', 40],
]

const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${argb}` } })

function toUtcDate(date) {
  if (!date) return null
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
}

export async function buildQualifiedOpportunitiesWorkbook(groups, notes, now = new Date()) {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Coldblock'
  workbook.created = now
  const sheet = workbook.addWorksheet('Qualified Opportunities', {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 1, zoomScale: 70 }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '1:1',
    },
  })

  sheet.columns = COLUMNS.map(([header, width]) => ({ header, width }))
  sheet.getRow(1).height = 28
  sheet.getRow(1).eachCell((cell) => {
    cell.fill = fill('111111')
    cell.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFFFFFFF' } }
    cell.alignment = { vertical: 'middle', wrapText: true }
  })

  const counts = new Map()
  for (const group of groups) {
    if (group.rows.length === 0) continue
    const heading = sheet.addRow([
      `${group.title}${group.subtitle ? ` · ${group.subtitle}` : ''} · ${group.rows.length} ${group.rows.length === 1 ? 'deal' : 'deals'}`,
    ])
    sheet.mergeCells(heading.number, 1, heading.number, COLUMNS.length)
    heading.height = 25
    heading.getCell(1).fill = fill('F3F4F6')
    heading.getCell(1).font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF334155' } }

    for (const { deal, stageKey } of group.rows) {
      counts.set(stageKey, (counts.get(stageKey) ?? 0) + 1)
      const contact = primaryContactOf(deal)
      const source = dealSourceInfo(deal)
      const created = parseFishbowlDate(deal.create_date)
      const contactDays = daysSinceLastContactOnly(deal, now)
      const activityDays = daysSinceLastActivity(deal, now)
      const contactName = contact
        ? [contact.name, contact.job_title ? `(${contact.job_title})` : null].filter(Boolean).join(' ')
        : '—'
      const overdueCount = deal.overdue_tasks_count ?? 0

      const row = sheet.addRow([
        deal.name || 'Untitled deal',
        [source.primary, source.detail].filter(Boolean).join(' · '),
        contactName,
        contact?.email ?? '—',
        contact?.phone ?? '—',
        personLabel(deal.owner),
        deal.stage ?? '—',
        effectiveIcpTier(deal) ?? '—',
        effectiveSectors(deal).join(', ') || '—',
        effectiveCountry(deal) ?? '—',
        effectiveDigestionMethods(deal).join(', ') || '—',
        deal.samples_per_day ?? null,
        unitsForDeal(deal).join(', ') || '—',
        deal.amount == null ? null : Number(deal.amount),
        deal.amount == null ? '' : deal.currency || 'USD',
        toUtcDate(created),
        daysInCurrentStage(deal, now),
        isNeverContacted(deal) ? 'Never contacted' : contactDays != null ? `${contactDays}d ago` : '—',
        activityDays,
        overdueCount > 0 ? overdueCount : null,
        deal.next_step ?? '—',
        notes[deal.deal_id]?.text ?? '',
      ])

      const [background, accent] = COLORS[stageKey] ?? ['FFFFFF', '334155']
      let lines = 1
      row.eachCell({ includeEmpty: true }, (cell, index) => {
        cell.fill = fill(background)
        cell.font = { name: 'Calibri', size: 12, color: { argb: 'FF111111' } }
        cell.alignment = { vertical: 'middle', wrapText: true }
        cell.border = {
          bottom: { style: 'thin', color: { argb: 'FFD0D7DE' } },
          right: { style: 'thin', color: { argb: 'FFD0D7DE' } },
        }
        const text = typeof cell.value === 'string' ? cell.value : ''
        const capacity = Math.max(10, COLUMNS[index - 1][1] - 3)
        const wrapped = text
          .split(/\r?\n/)
          .reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / capacity)), 0)
        lines = Math.max(lines, wrapped)
      })
      row.height = Math.max(24, lines * 16 + 8)
      row.getCell(1).font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF111111' } }
      row.getCell(7).font = { name: 'Calibri', size: 12, bold: true, color: { argb: `FF${accent}` } }
      row.getCell(14).numFmt = '$#,##0'
      row.getCell(16).numFmt = 'mmm d, yyyy'
      row.getCell(12).alignment = { vertical: 'middle', horizontal: 'right' }
      row.getCell(14).alignment = { vertical: 'middle', horizontal: 'right' }
      row.getCell(17).alignment = { vertical: 'middle', horizontal: 'right' }
      row.getCell(19).alignment = { vertical: 'middle', horizontal: 'right' }
      row.getCell(20).alignment = { vertical: 'middle', horizontal: 'right' }
      if (isNeverContacted(deal)) {
        row.getCell(18).font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFB91C1C' } }
      }
      if (!deal.owner) {
        row.getCell(6).font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFB91C1C' } }
      }
      if (overdueCount > 0) {
        row.getCell(20).font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFB91C1C' } }
      }
      // Keep stageEnteredDateOf referenced cleanly if future dates are needed
      void stageEnteredDateOf
    }
  }

  sheet.addRow([])
  for (const stage of PRE_PIPELINE_STAGES) {
    const count = counts.get(stage.key)
    if (!count) continue
    const [background, accent] = COLORS[stage.key]
    const row = sheet.addRow([stage.label, count])
    row.height = 22
    row.getCell(1).fill = fill(background)
    row.getCell(1).font = { name: 'Calibri', size: 11, bold: true, color: { argb: `FF${accent}` } }
    row.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' }
  }

  return workbook
}

export async function downloadQualifiedOpportunitiesExcel(groups, notes, filename) {
  const workbook = await buildQualifiedOpportunitiesWorkbook(groups, notes)
  const buffer = await workbook.xlsx.writeBuffer()
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
