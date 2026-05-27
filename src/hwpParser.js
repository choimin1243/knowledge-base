const CFB = require('cfb')
const path = require('path')
const zlib = require('zlib')

const HWPTAG_PARA_TEXT = 67

function parseHwp(filePath) {
  try {
    const doc = CFB.read(filePath, { type: 'file' })

    const preview = findEntry(doc, 'PrvText')
    if (preview?.content?.length) {
      const text = cleanHwpText(preview.content.toString('utf16le'))
      if (text) return text
    }

    const compressed = isCompressed(doc)
    const sectionEntries = doc.FileIndex
      .filter(entry => /^Section\d+$/i.test(entry.name) && entry.content?.length)
      .sort((a, b) => Number(a.name.replace(/\D/g, '')) - Number(b.name.replace(/\D/g, '')))

    const sections = sectionEntries
      .map(entry => extractSectionText(entry.content, compressed))
      .filter(Boolean)

    const text = cleanHwpText(sections.join('\n\n'))
    return text || null
  } catch (e) {
    console.error(`hwp parse error [${path.basename(filePath)}]:`, e.message)
    return null
  }
}

function findEntry(doc, name) {
  return doc.FileIndex.find(entry => entry.name === name)
}

function isCompressed(doc) {
  const header = findEntry(doc, 'FileHeader')
  if (!header?.content || header.content.length < 40) return false
  return (header.content.readUInt32LE(36) & 1) === 1
}

function extractSectionText(raw, compressed) {
  let data = raw
  if (compressed) {
    try {
      data = zlib.inflateRawSync(raw)
    } catch (_) {
      data = raw
    }
  }

  const texts = []
  let offset = 0
  while (offset + 4 <= data.length) {
    const header = data.readUInt32LE(offset)
    offset += 4

    const tagId = header & 0x3ff
    let size = header >>> 20
    if (size === 0xfff) {
      if (offset + 4 > data.length) break
      size = data.readUInt32LE(offset)
      offset += 4
    }
    if (size < 0 || offset + size > data.length) break

    if (tagId === HWPTAG_PARA_TEXT && size > 0) {
      texts.push(data.subarray(offset, offset + size).toString('utf16le'))
    }
    offset += size
  }

  return texts.join('\n')
}

function cleanHwpText(raw) {
  return raw
    .replace(/\u0000/g, '')
    .replace(/<\s*>/g, ' ')
    .replace(/<([^>]+)>/g, (_, inner) => inner.trim() ? `${inner.trim()} ` : ' ')
    .replace(/[ \t]+/g, ' ')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim()
}

module.exports = { parseHwp }
