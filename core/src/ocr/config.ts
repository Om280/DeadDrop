// Reads the few values needed from PaddleOCR's inference.yml: scalars by key and block lists of scalars.

export interface DetConfig {
  thresh: number
  boxThresh: number
  unclipRatio: number
  maxCandidates: number
  mean: number[]
  std: number[]
}

export interface RecConfig {
  /** [channels, height, base width] */
  imageShape: number[]
  dict: string[]
}

const ESCAPES: Record<string, string> = { 0: '\0', a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' }

/** Only ASCII blanks are trimmed: the dictionary holds characters that String.trim() would eat. */
export function scalar(raw: string): string {
  const s = raw.replace(/^[ \t]+|[ \t\r]+$/g, '')
  if (s.length >= 2 && s[0] === "'" && s.endsWith("'")) return s.slice(1, -1).replaceAll("''", "'")
  if (s.length >= 2 && s[0] === '"' && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|U([\da-fA-F]{8})|(.))/gs, (_, x, u, U, c) => (c ? (ESCAPES[c] ?? c) : String.fromCodePoint(parseInt(x ?? u ?? U, 16))))
  }
  return s
}

export function readList(yml: string, key: string): string[] {
  const lines = yml.split('\n')
  const at = lines.findIndex((l) => l.trim() === key + ':')
  if (at < 0) throw new Error('OCR config: missing ' + key)
  const out: string[] = []
  let indent = ''
  for (let i = at + 1; i < lines.length; i++) {
    const m = /^( *)-(?: (.*))?$/s.exec(lines[i].replace(/\r$/, ''))
    if (!m || (out.length && m[1] !== indent)) break
    indent = m[1]
    out.push(scalar(m[2] ?? ''))
  }
  return out
}

function readNumber(yml: string, key: string): number {
  const m = new RegExp('^[ ]*' + key + ':[ ]*(\\S+)[ \\r]*$', 'm').exec(yml)
  const n = m ? Number(scalar(m[1])) : NaN
  if (!Number.isFinite(n)) throw new Error('OCR config: missing ' + key)
  return n
}

function readNumbers(yml: string, key: string): number[] {
  const n = readList(yml, key).map(Number)
  if (n.length !== 3 || n.some((v) => !Number.isFinite(v))) throw new Error('OCR config: bad ' + key)
  return n
}

export const parseDet = (yml: string): DetConfig => ({
  thresh: readNumber(yml, 'thresh'),
  boxThresh: readNumber(yml, 'box_thresh'),
  unclipRatio: readNumber(yml, 'unclip_ratio'),
  maxCandidates: readNumber(yml, 'max_candidates'),
  mean: readNumbers(yml, 'mean'),
  std: readNumbers(yml, 'std'),
})

export const parseRec = (yml: string): RecConfig => ({ imageShape: readNumbers(yml, 'image_shape'), dict: readList(yml, 'character_dict') })

/** Class 0 is the CTC blank; PaddleOCR appends a space unless the model was trained without one. */
export function charset(dict: string[], classes: number): string[] {
  if (classes === dict.length + 2) return ['', ...dict, ' ']
  if (classes === dict.length + 1) return ['', ...dict]
  throw new Error('OCR model mismatch: ' + classes + ' classes for a dictionary of ' + dict.length + ' characters')
}
