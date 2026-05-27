const fs = require('fs')
const path = require('path')

const SUPPORTED = new Set(['.txt', '.md', '.markdown', '.hwpx', '.hwp', '.pdf', '.pptx'])

function scanFolder(folderPath) {
  if (!fs.existsSync(folderPath)) return []

  const files = []
  try {
    const entries = fs.readdirSync(folderPath, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const ext = path.extname(entry.name).toLowerCase()
      if (!SUPPORTED.has(ext)) continue

      const fullPath = path.join(folderPath, entry.name)
      const stat = fs.statSync(fullPath)
      files.push({ name: entry.name, path: fullPath, ext, size: stat.size, mtime: stat.mtime })
    }
  } catch (e) {
    console.error('Scan error:', e)
  }

  return files.sort((a, b) => b.mtime - a.mtime)
}

module.exports = { scanFolder }
