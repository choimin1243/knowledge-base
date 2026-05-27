const fs = require('fs')
const { parseHwpx } = require('./hwpxParser')
const { parseHwp } = require('./hwpParser')

async function parsePdf(filePath) {
  try {
    const pdfParse = require('pdf-parse')
    const buf = fs.readFileSync(filePath)
    const data = await pdfParse(buf)
    return data.text?.trim() || null
  } catch (e) {
    console.error(`pdf parse error [${require('path').basename(filePath)}]:`, e.message)
    return null
  }
}

async function parsePptx(filePath) {
  try {
    const officeParser = require('officeparser')
    const text = await officeParser.parseOfficeAsync(filePath)
    return text?.trim() || null
  } catch (e) {
    console.error(`pptx parse error [${require('path').basename(filePath)}]:`, e.message)
    return null
  }
}

const STOPWORDS = new Set([
  'the','a','an','and','or','but','in','on','at','to','for','of','with','by',
  'from','is','are','was','were','be','been','has','have','had','do','does',
  'did','will','would','could','should','may','might','can','this','that',
  'these','those','it','its','as','if','then','than','so','not','no',
  '이','그','저','것','수','있','하','나','우리','때','년','들','이다',
  '그리고','하지만','또는','그러나','또한','때문에','위해','통해','에서',
  '으로','에게','이나','이며','같은','있는','없는','하는','되는','이런'
])

let idCounter = 0
function uid() { return `n${Date.now()}${idCounter++}` }

function extractKeywords(text) {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9가-힣\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2 && !STOPWORDS.has(w))

  const freq = {}
  words.forEach(w => { freq[w] = (freq[w] || 0) + 1 })

  return Object.entries(freq)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 20)
    .map(([w]) => w)
}

function extractTags(text) {
  const matches = text.match(/#[a-zA-Z가-힣][a-zA-Z가-힣0-9_-]*/g) || []
  return [...new Set(matches)]
}

function makeChunk(title, content, fileInfo, level = 2) {
  const combined = title + ' ' + content
  return {
    id: uid(),
    title: title.trim(),
    content: content.trim(),
    level,
    sourceFile: fileInfo.path,
    fileName: fileInfo.name,
    ext: fileInfo.ext,
    keywords: extractKeywords(combined),
    tags: extractTags(combined),
    size: Math.min(Math.max(Math.sqrt(content.length) * 0.8, 8), 20)
  }
}

function parseMarkdown(content, fileInfo) {
  const chunks = []
  const lines = content.split('\n')

  let currentTitle = fileInfo.name.replace(/\.[^.]+$/, '')
  let currentLevel = 1
  let currentLines = []

  function flush() {
    const text = currentLines.join('\n').trim()
    if (text.length > 5) {
      chunks.push(makeChunk(currentTitle, text, fileInfo, currentLevel))
    }
    currentLines = []
  }

  for (const line of lines) {
    const m = line.match(/^(#{1,3})\s+(.+)/)
    if (m) {
      flush()
      currentTitle = m[2].trim()
      currentLevel = m[1].length
    } else {
      currentLines.push(line)
    }
  }
  flush()

  // If nothing was chunked (no headings, short file), create one node
  if (chunks.length === 0) {
    chunks.push(makeChunk(fileInfo.name.replace(/\.[^.]+$/, ''), content, fileInfo, 1))
  }

  return chunks
}

function parsePlainText(content, fileInfo) {
  const paras = content.split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length > 15)

  if (paras.length <= 1) {
    return [makeChunk(fileInfo.name.replace(/\.[^.]+$/, ''), content, fileInfo, 1)]
  }

  return paras.map((para, i) => {
    const firstLine = para.split('\n')[0].trim()
    const title = firstLine.length > 50 ? firstLine.slice(0, 47) + '…' : firstLine
    return makeChunk(title || `단락 ${i + 1}`, para, fileInfo, 2)
  })
}

async function parseFile(fileInfo) {
  try {
    if (fileInfo.ext === '.hwpx') {
      const content = parseHwpx(fileInfo.path)
      if (!content) return []
      return parsePlainText(content, fileInfo)
    }
    if (fileInfo.ext === '.pdf') {
      const content = await parsePdf(fileInfo.path)
      if (!content) return []
      return parsePlainText(content, fileInfo)
    }
    if (fileInfo.ext === '.pptx') {
      const content = await parsePptx(fileInfo.path)
      if (!content) return []
      return parsePlainText(content, fileInfo)
    }
    if (fileInfo.ext === '.hwp') {
      const content = parseHwp(fileInfo.path)
      if (!content) return []
      return parsePlainText(content, fileInfo)
    }
    const content = fs.readFileSync(fileInfo.path, 'utf-8')
    if (fileInfo.ext === '.md' || fileInfo.ext === '.markdown') {
      return parseMarkdown(content, fileInfo)
    }
    return parsePlainText(content, fileInfo)
  } catch (e) {
    console.error(`Parse error ${fileInfo.path}:`, e.message)
    return []
  }
}

module.exports = { parseFile }
