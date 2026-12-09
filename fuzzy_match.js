// Fuzzy matching for dsh-session-find.
//
// Two modes, both word-local (they never match across arbitrary message text):
//   typo        - an OSA (optimal string alignment) edit distance between the
//                 query word and a candidate word. Short query words allow 0
//                 edits, 4-7 characters allow 1, 8+ allow 2.
//   subsequence - the query word's characters appear in order inside one
//                 candidate word ('wrkspc' finds 'workspace').
//
// Multi-word queries form a contiguous phrase in query order with flexible
// whitespace, which is what the exact matcher already does. Everything here
// works on Unicode code points so CJK text is not split into halves.

const WORD_AT = /[\p{L}\p{N}_]+/gu

// CJK ideographs carry one character of meaning each, so a whole CJK run is
// not a comparable word. Inside a CJK run every adjacent character pair is a
// word-like unit and single characters stay individually addressable.
const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/u

export function isCjk(ch) {
  return CJK.test(ch)
}

// Split a text run into comparable units with their UTF-16 offsets.
//   - Latin/digit runs are one unit each.
//   - A CJK run of length n yields n single characters plus n-1 bigrams,
//     all sharing the run's offsets, so '工作区' can match '工作区' or '作区'.
export function units(text, base) {
  const out = []
  const offset = typeof base === 'number' ? base : 0
  let i = 0
  while (i < text.length) {
    const ch = String.fromCodePoint(text.codePointAt(i))
    const width = ch.length
    if (isCjk(ch)) {
      const run = []
      let j = i
      while (j < text.length) {
        const c = String.fromCodePoint(text.codePointAt(j))
        if (!isCjk(c)) break
        run.push({ ch: c, at: offset + j })
        j += c.length
      }
      for (let k = 0; k < run.length; k++) {
        out.push({ text: run[k].ch, start: run[k].at, end: run[k].at + run[k].ch.length })
      }
      for (let k = 0; k + 1 < run.length; k++) {
        out.push({ text: run[k].ch + run[k + 1].ch, start: run[k].at, end: run[k + 1].at + run[k + 1].ch.length })
      }
      i = j
      continue
    }
    if (/[\p{L}\p{N}_]/u.test(ch)) {
      let j = i
      while (j < text.length) {
        const c = String.fromCodePoint(text.codePointAt(j))
        if (isCjk(c) || !/[\p{L}\p{N}_]/u.test(c)) break
        j += c.length
      }
      out.push({ text: text.slice(i, j), start: offset + i, end: offset + j })
      i = j
      continue
    }
    i += width
  }
  return out
}

function foldCase(text) {
  // toLowerCase() can change length for a few code points; only used for
  // comparison, never for offsets, so that is acceptable here.
  return text.toLowerCase()
}

export function tokenize(query) {
  const words = []
  const literals = []
  const parts = String(query).trim().split(/\s+/u).filter((part) => part.length > 0)
  for (const part of parts) {
    const found = part.match(WORD_AT)
    if (found === null) literals.push(part)
    else for (const word of found) words.push(word)
  }
  return { words: words, literals: literals }
}

function editsFor(word) {
  const length = Array.from(word).length
  if (length <= 3) return 0
  if (length <= 7) return 1
  return 2
}

// Optimal string alignment: Levenshtein plus adjacent transposition.
export function osa(a, b, limit) {
  const left = Array.from(a)
  const right = Array.from(b)
  const n = left.length
  const m = right.length
  if (Math.abs(n - m) > limit) return limit + 1
  if (n === 0) return m
  if (m === 0) return n
  let prev2 = null
  let prev = new Array(m + 1)
  let curr = new Array(m + 1)
  for (let j = 0; j <= m; j++) prev[j] = j
  for (let i = 1; i <= n; i++) {
    curr[0] = i
    let rowMin = curr[0]
    for (let j = 1; j <= m; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1
      let value = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        value = Math.min(value, prev2[j - 2] + 1)
      }
      curr[j] = value
      if (value < rowMin) rowMin = value
    }
    if (rowMin > limit) return limit + 1
    prev2 = prev
    prev = curr
    curr = new Array(m + 1)
  }
  return prev[m]
}

// Characters of the query word appear in order inside the candidate word.
// Returns the matched code point indices, or null.
export function subsequenceIndices(query, candidate) {
  const want = Array.from(query)
  const have = Array.from(candidate)
  if (want.length === 0) return null
  const indices = []
  let k = 0
  for (let i = 0; i < have.length && k < want.length; i++) {
    if (have[i] === want[k]) {
      indices.push(i)
      k++
    }
  }
  return k === want.length ? indices : null
}

const CJK_RUN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+/u

// A CJK query word is matched literally against CJK units. CJK text has no
// word boundaries, so a multi-character query is split into overlapping
// two-character pieces ('工作区' -> 工作, 作区) and a candidate unit satisfies
// it when it contains at least one of those pieces.
function cjkPieces(queryWord) {
  const chars = Array.from(queryWord)
  if (chars.length <= 2) return [chars.join('')]
  const pieces = []
  for (let i = 0; i + 1 < chars.length; i++) pieces.push(chars[i] + chars[i + 1])
  return pieces
}

function cjkLiteral(queryWord, candidate) {
  if (!CJK_RUN.test(queryWord)) return null
  if (candidate === queryWord) return { literal: true }
  if (!CJK_RUN.test(candidate)) return null
  for (const piece of cjkPieces(queryWord)) {
    if (candidate.includes(piece)) return { literal: true }
  }
  return null
}

// Try to match one query word against one candidate word.
// Returns {edits} for typo mode, {indices} for subsequence mode, or null.
export function matchWord(mode, queryWord, candidate, caseSensitive) {
  const q = caseSensitive ? queryWord : foldCase(queryWord)
  const c = caseSensitive ? candidate : foldCase(candidate)
  if (CJK_RUN.test(q)) return cjkLiteral(q, c)
  if (mode === 'subsequence') {
    const limit = 4 * Array.from(q).length + 8
    if (Array.from(c).length > limit) return null
    const indices = subsequenceIndices(q, c)
    return indices === null ? null : { indices: indices }
  }
  const allowed = editsFor(q)
  // Very long candidate words are almost never what a short query meant.
  if (Array.from(c).length > 2 * Array.from(q).length + 4) return null
  const distance = osa(q, c, allowed)
  if (distance > allowed) return null
  // Equal-length words only match when they are genuinely a slip away: a
  // substitution in every position is a different word, not a typo.
  if (Array.from(c).length === Array.from(q).length && distance > 1) return null
  return { edits: distance }
}

// Match a whole query phrase against a document body.
// Returns {ranges: [{start,end}], fuzzy: bool} where ranges are UTF-16 offsets.
// A contiguous phrase is required: the query words must appear in order with
// only whitespace between them.
export function fuzzyMatch(mode, query, body, caseSensitive) {
  const { words, literals } = tokenize(query)
  if (words.length === 0 || literals.length > 0) return null
  // Latin runs and CJK characters/bigrams, each with its UTF-16 offsets.
  const candidates = units(body, 0)
  if (candidates.length === 0) return null
  const hits = []
  // One document contributes at most a handful of snippets: matches closer
  // than this many characters are folded into the first one.
  const MERGE = 200
  for (let i = 0; i < candidates.length; i++) {
    const first = matchWord(mode, words[0], candidates[i].text, caseSensitive)
    if (first === null) continue
    let cursor = i
    let ok = true
    const spans = [candidates[i]]
    for (let w = 1; w < words.length; w++) {
      let found = -1
      for (let j = cursor + 1; j < candidates.length; j++) {
        const gap = body.slice(candidates[cursor].end, candidates[j].start)
        if (/[^\s]/u.test(gap)) break
        if (matchWord(mode, words[w], candidates[j].text, caseSensitive) !== null) { found = j; break }
      }
      if (found < 0) { ok = false; break }
      cursor = found
      spans.push(candidates[found])
    }
    if (!ok) continue
    const start = spans[0].start
    const end = spans[spans.length - 1].end
    const previous = hits[hits.length - 1]
    if (previous !== undefined && start - previous.end < MERGE) {
      if (end > previous.end) previous.end = end
      continue
    }
    hits.push({ start: start, end: end })
    if (hits.length >= 64) break
  }
  if (hits.length === 0) return null
  return { ranges: hits, fuzzy: true }
}

// Move an offset outward to a code point boundary. Slicing UTF-16 in the
// middle of a surrogate pair yields U+FFFD once the text reaches the client,
// so both snippet edges are aligned before slicing.
function alignLeft(text, index) {
  let i = index
  while (i > 0 && i < text.length && /[\uDC00-\uDFFF]/u.test(text[i])) i--
  return i
}

export function makeSnippet(body, ranges, radius) {
  const pad = typeof radius === 'number' ? radius : 90
  const first = ranges[0]
  const start = alignLeft(body, Math.max(0, first.start - pad))
  const end = alignLeft(body, Math.min(body.length, first.end + pad))
  return (start > 0 ? '…' : '') + body.slice(start, end).replace(/[\r\n]+/g, ' ') + (end < body.length ? '…' : '')
}
