import { Resvg } from '@resvg/resvg-js'
import type { Attribute, FieldFeedback } from '#shared/types/game'
import type { DiscordSession } from './sessionManager'

const CELL_W = 150
const CELL_H = 64
const HEADER_H = 40
const NAME_COL_W = 170
const GAP = 6
const PAD = 16

const GRADIENTS: Record<string, [string, string]> = {
  correct: ['#15803d', '#166534'],
  close: ['#a16207', '#854d0e'],
  wrong: ['#b91c1c', '#991b1b'],
  higher: ['#b91c1c', '#991b1b'],
  lower: ['#b91c1c', '#991b1b'],
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// Même logique que FeedbackCell.vue : la flèche indique dans quel sens est
// la bonne réponse par rapport à la valeur devinée.
function arrowFor(fb: FieldFeedback): string | null {
  if (fb.type === 'higher') return '↓'
  if (fb.type === 'lower') return '↑'
  if (fb.direction === 'higher') return '↓'
  if (fb.direction === 'lower') return '↑'
  return null
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

let gradientCounter = 0

function cellSvg(x: number, y: number, feedback: FieldFeedback | undefined): string {
  const type = feedback?.type ?? 'wrong'
  const [from, to] = GRADIENTS[type] ?? GRADIENTS.wrong!
  const id = `g${gradientCounter++}`
  const label = feedback ? truncate(feedback.label, 16) : '?'
  const arrow = feedback ? arrowFor(feedback) : null

  return `
    <defs>
      <linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${from}" />
        <stop offset="100%" stop-color="${to}" />
      </linearGradient>
    </defs>
    <rect x="${x}" y="${y}" width="${CELL_W}" height="${CELL_H}" rx="10" fill="url(#${id})" />
    <text x="${x + CELL_W / 2}" y="${y + CELL_H / 2 + (arrow ? -4 : 4)}" text-anchor="middle"
      font-size="13" font-weight="700" fill="#ffffff" font-family="DejaVu Sans, sans-serif">${escapeXml(label)}</text>
    ${arrow ? `<text x="${x + CELL_W / 2}" y="${y + CELL_H / 2 + 16}" text-anchor="middle" font-size="13" font-weight="800" fill="#ffffff" font-family="DejaVu Sans, sans-serif">${arrow}</text>` : ''}
  `
}

function headerCellSvg(x: number, y: number, width: number, label: string): string {
  return `<text x="${x + width / 2}" y="${y + HEADER_H / 2 + 4}" text-anchor="middle"
    font-size="11" font-weight="700" fill="#9ca3af" letter-spacing="1"
    font-family="DejaVu Sans, sans-serif">${escapeXml(truncate(label, 14).toUpperCase())}</text>`
}

interface BoardRow {
  name: string | null
  feedback: Record<string, FieldFeedback>
}

function renderGrid(attributes: Attribute[], rows: BoardRow[]): Buffer {
  const hasNameCol = rows.some((r) => r.name !== null)
  const nameColW = hasNameCol ? NAME_COL_W : 0
  const width = PAD * 2 + nameColW + attributes.length * (CELL_W + GAP) - GAP
  const height = PAD * 2 + HEADER_H + GAP + rows.length * (CELL_H + GAP) - GAP

  let body = ''

  if (hasNameCol) body += headerCellSvg(PAD, PAD, nameColW, 'Perso')
  attributes.forEach((attr, i) => {
    const x = PAD + nameColW + i * (CELL_W + GAP)
    body += headerCellSvg(x, PAD, CELL_W, attr.label)
  })

  rows.forEach((row, rIdx) => {
    const y = PAD + HEADER_H + GAP + rIdx * (CELL_H + GAP)
    if (hasNameCol) {
      body += `<rect x="${PAD}" y="${y}" width="${nameColW}" height="${CELL_H}" rx="10" fill="#1f2937" />`
      body += `<text x="${PAD + nameColW / 2}" y="${y + CELL_H / 2 + 4}" text-anchor="middle"
        font-size="12" font-weight="700" fill="#e5e7eb" font-family="DejaVu Sans, sans-serif">${escapeXml(truncate(row.name!, 18))}</text>`
    }
    attributes.forEach((attr, i) => {
      const x = PAD + nameColW + i * (CELL_W + GAP)
      body += cellSvg(x, y, row.feedback[attr.key])
    })
  })

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="${width}" height="${height}" fill="#111827" />
    ${body}
  </svg>`

  const resvg = new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: 'DejaVu Sans' } })
  return resvg.render().asPng()
}

// Génère l'image du plateau à afficher sur le message Discord — reprend
// visuellement AttemptsTable.vue / HardBoard.vue du site (mêmes couleurs de
// feedback), en image plutôt qu'en liste de champs d'embed : plus lisible
// une fois qu'il y a plusieurs tentatives ou beaucoup d'attributs. Pas de
// portrait de personnage (contrairement au site) : éviter un fetch réseau
// supplémentaire dans le court délai de réponse d'une interaction Discord.
export function renderBoardImage(session: DiscordSession): Buffer | null {
  if (session.mode === 'hard') {
    if (Object.keys(session.hardBoard).length === 0) return null
    return renderGrid(session.gameData.attributes, [{ name: null, feedback: session.hardBoard }])
  }

  if (session.attempts.length === 0) return null
  const rows = [...session.attempts].reverse().map((a) => ({ name: a.character.name, feedback: a.feedback }))
  return renderGrid(session.gameData.attributes, rows)
}
