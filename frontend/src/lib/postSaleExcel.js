import { daysInCurrentStage } from './deals.js'
import {
  POST_SALE_STAGES,
  closeDateOf,
  daysSinceLastContact,
  meetingSummaryOf,
  parsePostSaleDate,
  personLabel,
  primaryContactOf,
  stageEnteredDateOf,
  trialStatusOf,
  unitsForDeal,
} from './postSalePipeline.js'

// Matches the light Meeting view palette in index.css.
const COLORS = {
  ready_to_ship: ['E0E7FF', '3730A3'],
  shipped: ['E0F2FE', '0369A1'],
  customer_received: ['CFFAFE', '0E7490'],
  installation_followup: ['FEF3C7', 'B45309'],
  two_week_followup: ['F3E8FF', '7E22CE'],
  monthly_followup: ['DCFCE7', '15803D'],
}

const COLUMNS = [
  ['Account', 36],
  ['Contact', 24],
  ['Contact Email', 28],
  ['Contact Phone', 18],
  ['Unit', 24],
  ['Sales Owner', 22],
  ['Transaction', 18],
  ['Trial End', 14],
  ['Amount', 18],
  ['Country', 16],
  ['Application', 22],
  ['Stage', 32],
  ['Purchase Date', 15],
  ['Stage Since', 15],
  ['Days in Stage', 14],
  ['Training / Meetings', 32],
  ['Days Since Contact', 16],
  ['Overdue Tasks', 14],
  ['Next Step', 32],
  ['Notes', 42],
]

const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${argb}` } })

function toUtcDate(date) {
  if (!date) return null
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
}

function shortDate(date) {
  if (!date) return ''
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function meetingSummaryText(deal, stageKey, now) {
  const summary = meetingSummaryOf(deal, stageKey, now)
  const parts = []
  if (summary.nextMeeting) {
    const title = summary.nextMeeting.title ? ` — ${summary.nextMeeting.title}` : ''
    parts.push(`Upcoming: ${shortDate(summary.nextMeeting.date)}${title}`)
  } else if (summary.lastMeeting) {
    const title = summary.lastMeeting.title ? ` — ${summary.lastMeeting.title}` : ''
    parts.push(`Last: ${shortDate(summary.lastMeeting.date)}${title}`)
  } else if (summary.needsTrainingCall) {
    parts.push('No meeting yet')
  }
  const installDate = parsePostSaleDate(deal.installation_date)
  if (installDate) parts.push(`Install: ${shortDate(installDate)}`)
  const followupDate = parsePostSaleDate(deal.followup_date)
  if (followupDate) parts.push(`Follow-up: ${shortDate(followupDate)}`)
  return parts.join('\n') || '—'
}

export async function buildPostSaleWorkbook(groups, notes, now = new Date()) {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Coldblock'
  workbook.created = now
  const sheet = workbook.addWorksheet('Post-sale Pipeline', {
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
      const trial = trialStatusOf(deal, now)
      const close = closeDateOf(deal)
      const stageEntered = stageEnteredDateOf(deal)
      const contactName = contact
        ? [contact.name, contact.job_title ? `(${contact.job_title})` : null].filter(Boolean).join(' ')
        : '—'
      const overdueCount = deal.overdue_tasks_count ?? 0

      const row = sheet.addRow([
        deal.name || 'Untitled deal',
        contactName,
        contact?.email ?? '—',
        contact?.phone ?? '—',
        unitsForDeal(deal).join(', ') || '—',
        personLabel(deal.owner),
        deal.purchase_type ?? '—',
        toUtcDate(trial?.endDate),
        deal.amount == null ? null : Number(deal.amount),
        deal.country ?? '—',
        (deal.sectors ?? []).join(', ') || '—',
        deal.stage ?? '—',
        toUtcDate(close),
        toUtcDate(stageEntered),
        daysInCurrentStage(deal, now),
        meetingSummaryText(deal, stageKey, now),
        daysSinceLastContact(deal, now),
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
        lines = Math.max(
          lines,
          ...text.split('\n').map((line) => Math.max(1, Math.ceil(line.length / capacity))),
        )
      })
      row.height = 18 * lines + 6
      row.getCell(1).border = { ...row.getCell(1).border, left: { style: 'medium', color: { argb: `FF${accent}` } } }
      row.getCell(8).numFmt = 'mmm d, yyyy'
      const currency = String(deal.currency || 'USD').replace(/[^A-Za-z]/g, '').toUpperCase()
      row.getCell(9).numFmt = `"$"#,##0" ${currency}"`
      row.getCell(9).alignment = { vertical: 'middle', horizontal: 'right' }
      row.getCell(12).font = { name: 'Calibri', size: 12, bold: true, color: { argb: `FF${accent}` } }
      row.getCell(13).numFmt = 'mmm d, yyyy'
      row.getCell(14).numFmt = 'mmm d, yyyy'
      row.getCell(15).numFmt = '0'
      row.getCell(17).numFmt = '0'
      row.getCell(18).numFmt = '0'
    }
  }

  sheet.addRow([])
  const legend = sheet.addRow(['STAGE KEY', 'Visible deals'])
  legend.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF334155' } }
  // Only include stages that currently have deals ("ignora las que estan en 0").
  for (const stage of POST_SALE_STAGES) {
    const count = counts.get(stage.key) ?? 0
    if (count === 0) continue
    const row = sheet.addRow([stage.label, count])
    const [background, accent] = COLORS[stage.key]
    for (const index of [1, 2]) {
      row.getCell(index).fill = fill(background)
      row.getCell(index).font = { name: 'Calibri', size: 12, bold: true, color: { argb: `FF${accent}` } }
    }
    row.height = 23
  }

  sheet.addRow([
    `Exported ${now.toISOString().slice(0, 10)}. Days in stage, last contact, meetings, and overdue tasks are a live HubSpot snapshot. Notes are from this browser.`,
  ])
  sheet.mergeCells(sheet.rowCount, 1, sheet.rowCount, COLUMNS.length)
  sheet.getRow(sheet.rowCount).font = { name: 'Calibri', size: 11, color: { argb: 'FF475569' } }
  return workbook
}

export async function downloadPostSaleExcel(groups, notes) {
  const now = new Date()
  const workbook = await buildPostSaleWorkbook(groups, notes, now)
  const buffer = await workbook.xlsx.writeBuffer()
  const url = URL.createObjectURL(
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = `post-sale-pipeline-${now.toISOString().slice(0, 10)}.xlsx`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
