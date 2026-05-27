const { scanFolder } = require('./fileScanner')
const { parseFile } = require('./fileParser')

async function scanAndBuild(folderPath) {
  const files = scanFolder(folderPath)
  if (!files.length) return { nodes: [], edges: [], files: [] }

  const allChunks = []
  const fileGroups = {}

  for (const file of files) {
    const chunks = await parseFile(file)
    if (!chunks.length) continue
    allChunks.push(...chunks)
    fileGroups[file.path] = chunks.map(c => c.id)
  }

  const nodes = allChunks.map(c => ({
    id: c.id,
    title: c.title,
    content: c.content,
    sourceFile: c.sourceFile,
    fileName: c.fileName,
    ext: c.ext,
    level: c.level,
    keywords: c.keywords,
    tags: c.tags,
    size: c.size
  }))

  const edges = []
  const seen = new Set()

  function addEdge(a, b, type, weight, meta = {}) {
    const key = [a, b].sort().join('||')
    if (seen.has(key)) return
    seen.add(key)
    edges.push({ id: key, source: a, target: b, type, weight, ...meta })
  }

  // Same-file sequential edges
  for (const ids of Object.values(fileGroups)) {
    for (let i = 0; i < ids.length - 1; i++) {
      addEdge(ids[i], ids[i + 1], 'sequential', 1)
    }
  }

  // Cross-file keyword similarity
  for (let i = 0; i < allChunks.length; i++) {
    for (let j = i + 1; j < allChunks.length; j++) {
      const a = allChunks[i]
      const b = allChunks[j]
      if (a.sourceFile === b.sourceFile) continue

      const sharedKw = a.keywords.filter(k => b.keywords.includes(k))
      if (sharedKw.length >= 2) {
        addEdge(a.id, b.id, 'keyword', sharedKw.length, { sharedKeywords: sharedKw.slice(0, 5) })
        continue
      }

      const sharedTags = a.tags.filter(t => b.tags.includes(t))
      if (sharedTags.length > 0) {
        addEdge(a.id, b.id, 'tag', sharedTags.length, { sharedTags })
      }
    }
  }

  return {
    nodes,
    edges,
    files: files.map(f => ({
      name: f.name,
      path: f.path,
      ext: f.ext,
      nodeCount: (fileGroups[f.path] || []).length
    }))
  }
}

module.exports = { scanAndBuild }
