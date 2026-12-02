// Pictures with a known subject, drawn for the visual search test and benchmark.
import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas'
import { MONO, SANS, SERIF } from './ocr-render.ts'

type Draw = (g: SKRSContext2D, w: number, h: number) => void

const COLORS = ['#3b6fb6', '#d9822b', '#4c9a52', '#b23a48', '#7a5ba6', '#3aa6a0']

function text(g: SKRSContext2D, s: string, x: number, y: number, px = 22, color = '#222', family = SANS, weight = 400) {
  g.font = weight + ' ' + px + 'px "' + family + '"'
  g.fillStyle = color
  g.fillText(s, x, y)
}

function box(g: SKRSContext2D, label: string, x: number, y: number, w = 170, h = 64) {
  g.strokeStyle = '#335'
  g.lineWidth = 2
  g.fillStyle = '#e8eef8'
  g.fillRect(x, y, w, h)
  g.strokeRect(x, y, w, h)
  text(g, label, x + 18, y + 40, 20)
}

function arrow(g: SKRSContext2D, x0: number, y0: number, x1: number, y1: number) {
  const a = Math.atan2(y1 - y0, x1 - x0)
  g.strokeStyle = g.fillStyle = '#335'
  g.lineWidth = 2
  g.beginPath()
  g.moveTo(x0, y0)
  g.lineTo(x1, y1)
  g.stroke()
  g.beginPath()
  g.moveTo(x1, y1)
  g.lineTo(x1 - 12 * Math.cos(a - 0.4), y1 - 12 * Math.sin(a - 0.4))
  g.lineTo(x1 - 12 * Math.cos(a + 0.4), y1 - 12 * Math.sin(a + 0.4))
  g.fill()
}

function axes(g: SKRSContext2D, w: number, h: number, title: string) {
  text(g, title, 80, 50, 28, '#222', SANS, 600)
  g.strokeStyle = '#444'
  g.lineWidth = 2
  g.beginPath()
  g.moveTo(80, 80)
  g.lineTo(80, h - 70)
  g.lineTo(w - 40, h - 70)
  g.stroke()
}

function disc(g: SKRSContext2D, x: number, y: number, r: number, color: string) {
  g.fillStyle = color
  g.beginPath()
  g.arc(x, y, r, 0, 7)
  g.fill()
}

function polygon(g: SKRSContext2D, color: string, points: number[][]) {
  g.fillStyle = color
  g.beginPath()
  for (const [x, y] of points) g.lineTo(x, y)
  g.fill()
}

const PROSE = ['The committee met on the third of March to review the annual report.', 'Members agreed that the budget should be revised before the summer.', 'A second reading will take place once the figures have been checked.', 'No further objections were raised and the meeting closed at noon.']

const DRAW: Record<string, Draw> = {
  'bar-chart': (g, w, h) => {
    axes(g, w, h, 'Sales by region')
    ;[120, 260, 180, 330, 220].forEach((v, i) => {
      g.fillStyle = COLORS[0]
      g.fillRect(120 + i * 130, h - 70 - v, 80, v)
      text(g, ['North', 'South', 'East', 'West', 'Centre'][i], 125 + i * 130, h - 40, 20)
    })
  },
  'line-chart': (g, w, h) => {
    axes(g, w, h, 'Temperature over the year')
    for (const [c, k] of [[COLORS[1], 1], [COLORS[0], 0.6]] as const) {
      g.strokeStyle = c
      g.lineWidth = 4
      g.beginPath()
      for (let i = 0; i < 12; i++) g.lineTo(100 + i * 55, h - 120 - k * 260 * Math.sin((i / 11) * Math.PI) - (i % 3) * 12)
      g.stroke()
    }
  },
  'pie-chart': (g, w, h) => {
    text(g, 'Market share', 60, 50, 28, '#222', SANS, 600)
    let a = 0
    ;[0.35, 0.25, 0.2, 0.12, 0.08].forEach((v, i) => {
      g.fillStyle = COLORS[i]
      g.beginPath()
      g.moveTo(w / 2 - 80, h / 2 + 20)
      g.arc(w / 2 - 80, h / 2 + 20, 190, a, (a += v * Math.PI * 2))
      g.fill()
      g.fillRect(w - 190, 160 + i * 44, 24, 24)
      text(g, 'ABCDE'[i] + '  ' + v * 100 + '%', w - 150, 181 + i * 44, 22)
    })
  },
  'scatter-plot': (g, w, h) => {
    axes(g, w, h, 'Height and weight')
    for (let i = 0; i < 90; i++) disc(g, 110 + ((i * 97) % 600), h - 110 - ((i * 97) % 600) * 0.55 - ((i * 53) % 90) + 30, 6, COLORS[4])
  },
  flowchart: (g) => {
    box(g, 'Start', 310, 40)
    box(g, 'Read file', 310, 160)
    polygon(g, '#f6e3c5', [[395, 270], [500, 330], [395, 390], [290, 330]])
    text(g, 'Valid?', 367, 337, 20)
    box(g, 'Report error', 570, 298)
    box(g, 'Save result', 310, 450)
    arrow(g, 395, 104, 395, 158)
    arrow(g, 395, 224, 395, 268)
    arrow(g, 500, 330, 568, 330)
    arrow(g, 395, 390, 395, 448)
    text(g, 'yes', 405, 425, 18)
    text(g, 'no', 520, 320, 18)
  },
  'org-chart': (g) => {
    box(g, 'Director', 310, 40)
    ;['Finance', 'Research', 'Support'].forEach((s, i) => {
      box(g, s, 60 + i * 250, 220)
      arrow(g, 395, 104, 145 + i * 250, 218)
      for (const k of [0, 1]) {
        box(g, ['Team A', 'Team B'][k], 20 + i * 250 + k * 118, 400, 104, 54)
        arrow(g, 145 + i * 250, 284, 72 + i * 250 + k * 118, 398)
      }
    })
  },
  network: (g) => {
    const at = [[400, 300], [150, 120], [400, 90], [650, 130], [680, 420], [420, 510], [130, 450]]
    for (const [x, y] of at.slice(1)) arrow(g, 400, 300, x, y)
    at.forEach(([x, y], i) => {
      disc(g, x, y, 46, i ? COLORS[2] : COLORS[3])
      text(g, i ? 'PC ' + i : 'Server', x - 28, y + 7, 18, '#fff')
    })
  },
  table: (g, w) => {
    const rows = [['Item', 'Quantity', 'Price', 'Total'], ['Paper', '12', '4.50', '54.00'], ['Pens', '40', '1.20', '48.00'], ['Folders', '25', '2.10', '52.50'], ['Ink', '6', '18.00', '108.00'], ['Staples', '9', '3.00', '27.00']]
    rows.forEach((r, y) => {
      if (!y) {
        g.fillStyle = '#d7e0ee'
        g.fillRect(60, 60, w - 120, 70)
      }
      r.forEach((s, x) => {
        g.strokeStyle = '#888'
        g.strokeRect(60 + x * 170, 60 + y * 70, 170, 70)
        text(g, s, 80 + x * 170, 104 + y * 70, 24)
      })
    })
  },
  'text-page': (g) => {
    text(g, 'Minutes of the meeting', 80, 90, 38, '#111', SERIF)
    for (let i = 0; i < 12; i++) text(g, PROSE[i % 4], 80, 150 + i * 36, 21, '#222', SERIF)
  },
  receipt: (g) => {
    text(g, 'CORNER SHOP', 300, 80, 28, '#222', MONO, 700)
    ;['Milk            1.10', 'Bread           1.85', 'Apples          2.40', 'Coffee          4.99', '--------------------', 'TOTAL          10.34', 'CASH           20.00', 'CHANGE          9.66', '', 'Thank you!'].forEach((s, i) => text(g, s, 240, 140 + i * 40, 24, '#222', MONO))
  },
  code: (g, w, h) => {
    g.fillStyle = '#1e1e1e'
    g.fillRect(0, 0, w, h)
    ;['import json', '', 'def load(path):', '    with open(path) as f:', '        data = json.load(f)', '    for item in data:', '        if item["size"] > 10:', '            yield item', '', 'print(list(load("a.json")))'].forEach((s, i) => text(g, s, 50, 70 + i * 48, 26, ['#9cdcfe', '#c586c0', '#dcdcaa'][i % 3], MONO))
  },
  calendar: (g) => {
    text(g, 'October 2026', 300, 60, 32, '#222', SANS, 700)
    for (let d = 0; d < 35; d++) {
      const x = 60 + (d % 7) * 98, y = 120 + Math.floor(d / 7) * 88
      g.strokeStyle = '#999'
      g.strokeRect(x, y, 98, 88)
      if (d > 2 && d < 34) text(g, String(d - 2), x + 10, y + 28, 22)
    }
    ;['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].forEach((s, i) => text(g, s, 90 + i * 98, 108, 20))
  },
  equation: (g) => {
    text(g, 'E = m c²', 230, 220, 80, '#111', SERIF)
    text(g, '∫ x² dx = x³ / 3 + C', 130, 380, 56, '#111', SERIF)
  },
  'red-circle': (g, w, h) => disc(g, w / 2, h / 2, 200, '#e02020'),
  'blue-square': (g) => {
    g.fillStyle = '#1f4fd0'
    g.fillRect(220, 120, 360, 360)
  },
  'green-triangle': (g) => polygon(g, '#189a3c', [[400, 80], [650, 520], [150, 520]]),
  'yellow-star': (g) => polygon(g, '#f5c518', Array.from({ length: 10 }, (_, i) => [400 + (i % 2 ? 95 : 240) * Math.sin((i * Math.PI) / 5), 300 - (i % 2 ? 95 : 240) * Math.cos((i * Math.PI) / 5)])),
  chessboard: (g) => {
    for (let i = 0; i < 64; i++) {
      g.fillStyle = (i + Math.floor(i / 8)) % 2 ? '#222' : '#eee'
      g.fillRect(120 + (i % 8) * 70, 20 + Math.floor(i / 8) * 70, 70, 70)
    }
  },
  rainbow: (g, w, h) => {
    g.fillStyle = '#bfe3ff'
    g.fillRect(0, 0, w, h)
    ;['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa'].forEach((c, i) => {
      g.strokeStyle = c
      g.lineWidth = 32
      g.beginPath()
      g.arc(w / 2, h, 380 - i * 32, Math.PI, 0)
      g.stroke()
    })
  },
  'traffic-light': (g) => {
    g.fillStyle = '#333'
    g.fillRect(300, 40, 200, 520)
    ;['#e02020', '#f0b000', '#20b040'].forEach((c, i) => disc(g, 400, 130 + i * 170, 70, c))
  },
  house: (g, w, h) => {
    g.fillStyle = '#9fd4ff'
    g.fillRect(0, 0, w, h)
    g.fillStyle = '#5aa845'
    g.fillRect(0, 440, w, 160)
    g.fillStyle = '#f0dcb4'
    g.fillRect(250, 260, 300, 220)
    polygon(g, '#a83232', [[220, 260], [400, 120], [580, 260]])
    g.fillStyle = '#6b4226'
    g.fillRect(370, 360, 70, 120)
    g.fillStyle = '#cfefff'
    g.fillRect(280, 300, 60, 60)
    g.fillRect(465, 300, 60, 60)
    disc(g, 690, 90, 50, '#ffd83a')
  },
  smiley: (g) => {
    disc(g, 400, 300, 230, '#ffd83a')
    disc(g, 320, 240, 30, '#222')
    disc(g, 480, 240, 30, '#222')
    g.strokeStyle = '#222'
    g.lineWidth = 16
    g.beginPath()
    g.arc(400, 320, 120, 0.3, Math.PI - 0.3)
    g.stroke()
  },
  clock: (g) => {
    disc(g, 400, 300, 240, '#222')
    disc(g, 400, 300, 225, '#fff')
    for (let i = 1; i <= 12; i++) text(g, String(i), 390 + 190 * Math.sin((i * Math.PI) / 6), 312 - 190 * Math.cos((i * Math.PI) / 6), 34)
    g.strokeStyle = '#222'
    g.lineWidth = 12
    g.beginPath()
    g.moveTo(310, 230)
    g.lineTo(400, 300)
    g.lineTo(520, 200)
    g.stroke()
  },
  'french-flag': (g, w, h) =>
    ['#0055a4', '#fff', '#ef4135'].forEach((c, i) => {
      g.fillStyle = c
      g.fillRect((i * w) / 3, 0, w / 3 + 1, h)
    }),
}

export const DRAWINGS = Object.keys(DRAW)

export function drawing(name: string): Canvas {
  const canvas = createCanvas(800, 600)
  const g = canvas.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, 800, 600)
  DRAW[name](g, 800, 600)
  return canvas
}
