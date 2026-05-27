const express = require('express')
const path = require('path')
const http = require('http')
const fs = require('fs')
const { WebSocketServer } = require('ws')
const { exec, execFile } = require('child_process')
const { scanAndBuild } = require('./src/knowledgeBuilder')

// ─── Config ───
const CONFIG_FILE = path.join(__dirname, 'config.json')
const DEFAULT_FOLDER = path.join('C:', 'Users', 'choi2', 'OneDrive', 'Desktop', '새 폴더')

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8')) }
  catch { return { folder: DEFAULT_FOLDER } }
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf-8')
}

let config = loadConfig()
let currentFolder = config.folder

// ─── Anthropic (optional) ───
let anthropic = null
try {
  const Anthropic = require('@anthropic-ai/sdk')
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (apiKey) {
    anthropic = new Anthropic({ apiKey })
    console.log('  ✦  Claude AI 연결됨')
  } else {
    console.log('  ℹ  ANTHROPIC_API_KEY 없음 - 로컬 검색 모드')
  }
} catch (e) {
  console.warn('  ℹ  Anthropic SDK 로드 실패:', e.message)
}

const PORT = 3737
const app = express()
const server = http.createServer(app)
const wss = new WebSocketServer({ server })

app.use(express.static(path.join(__dirname, 'public')))
app.use(express.json({ type: '*/*' }))

// ─── Broadcast ───
function broadcast(msg) {
  wss.clients.forEach(client => {
    if (client.readyState === 1) client.send(JSON.stringify(msg))
  })
}

// ─── File Watcher ───
const WATCH_EXTS = new Set(['.txt', '.md', '.markdown', '.hwpx', '.pdf', '.pptx'])
let currentWatcher = null

function setupWatcher(folderPath) {
  if (currentWatcher) {
    currentWatcher.close()
    currentWatcher = null
  }
  if (!fs.existsSync(folderPath)) return

  try {
    const chokidar = require('chokidar')
    currentWatcher = chokidar.watch(folderPath, {
      ignored: /(^|[\/\\])\../,
      persistent: true,
      ignoreInitial: true,
      depth: 0,
      // 파일 쓰기 완료 후 이벤트 발생 (PDF/PPTX 대용량 파일 대응)
      awaitWriteFinish: { stabilityThreshold: 2000, pollInterval: 100 }
    })

    const rescan = debounce(async (filePath) => {
      try {
        const data = await scanAndBuild(currentFolder)
        broadcast({ type: 'graph-updated', data })
        const name = filePath ? path.basename(filePath) : '파일'
        broadcast({ type: 'toast', message: `📄 ${name} 반영됐어요 ✨` })
      } catch (e) {
        console.error('Rescan error:', e.message)
      }
    }, 500)

    const onChanged = (filePath) => {
      if (!WATCH_EXTS.has(path.extname(filePath).toLowerCase())) return
      rescan(filePath)
    }

    currentWatcher.on('add', onChanged)
    currentWatcher.on('change', onChanged)
    currentWatcher.on('unlink', onChanged)
    console.log(`  👁  폴더 감시 중: ${folderPath}`)
  } catch (e) {
    console.warn('Watcher error:', e.message)
  }
}

setupWatcher(currentFolder)

// ─── API: graph data ───
app.get('/api/graph', async (req, res) => {
  try {
    const data = await scanAndBuild(currentFolder)
    res.json(data)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// ─── API: config ───
app.get('/api/config', (req, res) => {
  res.json({ folder: currentFolder })
})

app.post('/api/config/folder', async (req, res) => {
  const { folder } = req.body || {}
  if (!folder?.trim()) return res.status(400).json({ error: '폴더 경로가 없습니다' })

  const newFolder = path.normalize(folder.trim().replace(/['"]/g, ''))

  if (!fs.existsSync(newFolder)) {
    return res.status(400).json({ error: '폴더를 찾을 수 없어요. 경로를 다시 확인해주세요.' })
  }
  if (!fs.statSync(newFolder).isDirectory()) {
    return res.status(400).json({ error: '파일이 아닌 폴더 경로를 입력해주세요.' })
  }

  currentFolder = newFolder
  config.folder = newFolder
  saveConfig(config)

  setupWatcher(newFolder)

  try {
    const data = await scanAndBuild(newFolder)
    broadcast({ type: 'graph-updated', data })
    broadcast({ type: 'folder-changed', folder: newFolder })
    broadcast({ type: 'toast', message: `📂 ${path.basename(newFolder)} 폴더로 변경됐어요 ✨` })
    res.json({ ok: true, folder: newFolder })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// ─── API: native folder picker ───
app.get('/api/pick-folder', (req, res) => {
  const os = require('os')
  const tmpScript = path.join(os.tmpdir(), 'kb_folder_picker.ps1')
  const tmpResult = path.join(os.tmpdir(), 'kb_folder_result.txt')

  // stdout 인코딩 대신 임시 파일로 결과 전달 → 한글 경로 깨짐 방지
  const psContent = `
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form
$form.TopMost = $true
$form.ShowInTaskbar = $false
$form.Size = New-Object System.Drawing.Size(1,1)
$form.StartPosition = 'CenterScreen'
$form.Show()
$form.Activate()
$form.BringToFront()
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.ShowNewFolderButton = $true
$result = $dialog.ShowDialog($form)
$form.Dispose()
$outPath = "${tmpResult.replace(/\\/g, '\\\\')}"
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
    [System.IO.File]::WriteAllText($outPath, $dialog.SelectedPath, [System.Text.Encoding]::UTF8)
} else {
    [System.IO.File]::WriteAllText($outPath, "", [System.Text.Encoding]::UTF8)
}
`

  // UTF-8 BOM 포함해서 저장 → PowerShell 5.1이 한글 스크립트 올바르게 읽음
  fs.writeFileSync(tmpScript, '﻿' + psContent, 'utf8')

  execFile('powershell',
    ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', tmpScript],
    { timeout: 60000 },
    (err) => {
      try { fs.unlinkSync(tmpScript) } catch (_) {}
      let selected = ''
      try { selected = fs.readFileSync(tmpResult, 'utf8').trim() } catch (_) {}
      try { fs.unlinkSync(tmpResult) } catch (_) {}
      res.json({ folder: selected || null })
    }
  )
})

// ─── API: open file ───
app.get('/api/open', (req, res) => {
  const filePath = req.query.path
  if (!filePath) return res.status(400).json({ error: 'No path' })
  if (!filePath.startsWith(currentFolder)) {
    return res.status(403).json({ error: 'Access denied' })
  }

  const cmd = process.platform === 'win32'
    ? `start "" "${filePath}"`
    : `open "${filePath}"`

  exec(cmd, (err) => {
    if (err) res.status(500).json({ error: err.message })
    else res.json({ ok: true })
  })
})

// ─── API: reveal in explorer ───
app.get('/api/reveal', (req, res) => {
  const filePath = req.query.path
  if (!filePath || !filePath.startsWith(currentFolder)) {
    return res.status(403).json({ error: 'Access denied' })
  }
  const cmd = `explorer /select,"${filePath}"`
  exec(cmd, () => res.json({ ok: true }))
})

// ─── API: AI status ───
app.get('/api/ai-status', (req, res) => {
  res.json({ hasAI: !!anthropic })
})

// ─── API: AI Q&A ───
function kbEscapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function kbQueryTerms(question) {
  const stopwords = new Set([
    '그리고', '그런데', '하지만', '있는', '없는', '으로', '에서', '에게', '보다',
    '관련', '대해', '알려줘', '찾아줘', '뭐야', '무엇', '어떤', '어떻게', '있나요',
    'the', 'and', 'for', 'with', 'about'
  ])
  const suffixes = [
    '으로부터', '로부터', '에게서', '에서', '에게', '으로', '로서', '까지',
    '처럼', '보다', '하고', '라는', '이다', '에도', '의', '이', '가',
    '은', '는', '을', '를', '과', '와', '도', '만', '에', '로'
  ]
  const words = String(question).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
  return [...new Set(words.map(word => {
    for (const suffix of suffixes) {
      if (word.endsWith(suffix) && word.length > suffix.length + 1) {
        return word.slice(0, -suffix.length)
      }
    }
    return word
  }).filter(word => word.length >= 2 && !stopwords.has(word)))]
}

function kbScoreNode(node, terms) {
  const title = String(node.title || '').toLowerCase()
  const content = String(node.content || '').toLowerCase()
  const keywords = (node.keywords || []).join(' ').toLowerCase()
  let score = 0

  for (const term of terms) {
    const re = new RegExp(kbEscapeRegExp(term), 'g')
    score += ((title.match(re) || []).length) * 12
    score += ((keywords.match(re) || []).length) * 8
    const contentCount = (content.match(re) || []).length
    score += Math.min(contentCount, 8) * (term.length >= 3 ? 4 : 2)
    if (contentCount > 0) score += 10
    if (term.length >= 3 && contentCount === 0 && title.includes(term)) score -= 12
  }

  if (kbLooksLikeBlankForm(node)) score -= 30
  if (terms.some(term => content.includes(term))) score += 12

  return score
}

function kbLooksLikeBlankForm(node) {
  const title = String(node.title || '').toLowerCase()
  const content = String(node.content || '').toLowerCase()
  const formSignals = [
    '표준양식', '응시원서', '작성요령', '지원직무', '접수번호',
    '□□□□', '<><>', '□ 재학', '□ 졸업'
  ]
  const hits = formSignals.reduce((sum, signal) => {
    return sum + (title.includes(signal.toLowerCase()) || content.includes(signal.toLowerCase()) ? 1 : 0)
  }, 0)
  return hits >= 3
}

function kbSnippet(content, terms, limit = 900) {
  const text = String(content || '').replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const lower = text.toLowerCase()
  const hits = terms.map(term => lower.indexOf(term)).filter(index => index >= 0)
  const start = Math.max(0, (hits.length ? Math.min(...hits) : 0) - 180)
  return `${start > 0 ? '...' : ''}${text.slice(start, start + limit)}${start + limit < text.length ? '...' : ''}`
}

function kbFindRelevant(graphData, question) {
  const terms = kbQueryTerms(question)
  if (!terms.length) return { terms, relevant: [] }
  const ranked = graphData.nodes
    .map(node => ({ node, score: kbScoreNode(node, terms) }))
    .filter(item => item.score >= 4)
    .sort((a, b) => b.score - a.score)

  const best = ranked[0]
  if (!best) return { terms, relevant: [] }

  const relevant = ranked
    .filter(item => item === best || item.score >= Math.max(best.score - 10, best.score * 0.82))
    .slice(0, 3)

  return { terms, relevant }
}

function kbSources(relevant) {
  return relevant.map(({ node, score }) => ({
    title: node.title,
    fileName: node.fileName,
    sourceFile: node.sourceFile,
    id: node.id,
    score
  }))
}

function kbContext(relevant, terms) {
  return relevant.map(({ node, score }, index) => [
    `[${index + 1}] ${node.fileName} / ${node.title} / relevance=${score}`,
    kbFocusedText(node.content, terms, 1200)
  ].join('\n')).join('\n\n---\n\n')
}

function kbLocalAnswer(relevant, terms) {
  if (!relevant.length) return '문서에서 관련 내용을 찾을 수 없습니다.'
  const best = relevant[0].node
  const evidence = kbEvidencePoints(best.content, terms)
  const answerLines = evidence.length
    ? evidence.map(line => `- ${line}`)
    : [`- ${kbFocusedText(best.content, terms, 500)}`]

  return [
    `${best.title} 문서 기준으로 답변하면 다음과 같습니다.`,
    '',
    ...answerLines,
    '',
    `참고: ${best.fileName}`
  ].join('\n')
}

function kbEvidenceUnits(content) {
  return String(content || '')
    .replace(/<\s*>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\s*([■○])\s*/g, '\n$1 ')
    .replace(/\s*([\u25a0\u25cb])\s*/g, '\n$1 ')
    .replace(/\s+-\s*/g, '\n- ')
    .split(/\r?\n|(?<=[.!?。])\s+/)
    .map(piece => piece.replace(/\s+/g, ' ').trim())
    .filter(piece => piece.length >= 8 && piece.length <= 800)
}

function kbUnitScore(piece, terms) {
  const lower = piece.toLowerCase()
  let score = terms.reduce((sum, term) => {
    if (!lower.includes(term)) return sum
    return sum + (term.length >= 3 ? 2 : 1)
  }, 0)
  if (/^<.+>$/.test(piece) || /^<.+>\s*$/.test(piece)) score -= 3
  if (/^[<\s]*.+안내\s*[>\s]*$/.test(piece)) score -= 2
  return score
}

function kbRankEvidenceUnits(units, terms) {
  return units
    .map(piece => ({ piece, score: kbUnitScore(piece, terms) }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(item => item.piece)
}

function kbSectionEvidenceUnits(units, terms) {
  const scored = units
    .map((piece, index) => ({ piece, index, score: kbUnitScore(piece, terms) }))
    .filter(item => item.score > 0)

  const sectionCandidates = scored.filter(item => item.piece.startsWith('\u25cb'))
  const fallbackSectionCandidates = scored.filter(item => /^[\u25a0\u25cb]/.test(item.piece))
  const section = (sectionCandidates.length ? sectionCandidates : fallbackSectionCandidates)
    .sort((a, b) => {
      const aDetail = a.piece.startsWith('\u25cb') ? 1 : 0
      const bDetail = b.piece.startsWith('\u25cb') ? 1 : 0
      return (b.score + bDetail) - (a.score + aDetail)
    })[0]

  if (!section) return []

  const result = []
  for (let i = section.index; i < units.length && result.length < 7; i++) {
    if (i > section.index && /^[\u25a0\u25cb]/.test(units[i])) break
    result.push(units[i])
  }
  return result.filter(unit => unit.length >= 8)
}

function kbIsShortKoreanName(value) {
  const text = String(value || '')
  const nonNameSignals = ['학급', '교육', '가정', '협조', '사항', '안내', '예방', '도박', '운영', '문서']
  if (nonNameSignals.some(signal => text.includes(signal))) return false
  const chars = [...text]
  return chars.length === 3 && chars.every(ch => {
    const code = ch.codePointAt(0)
    return code >= 0xac00 && code <= 0xd7a3
  })
}

function kbEvidencePoints(content, terms) {
  const focused = kbFocusedLines(content, terms)
  const lines = focused.length ? focused : String(content || '')
    .split(/\r?\n/)
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

  const personTerm = kbFindPersonTerm(content, terms)
  if (!personTerm) {
    const units = kbEvidenceUnits(content)
    const sectionUnits = kbSectionEvidenceUnits(units, terms)
    if (sectionUnits.length) return sectionUnits
    const rankedUnits = kbRankEvidenceUnits(units, terms)
    if (rankedUnits.length) return rankedUnits.slice(0, 6)
  }

  const anchor = lines.findIndex(line => {
    const lower = line.toLowerCase()
    return terms.some(term => lower.includes(term))
  })

  if (anchor >= 0) {
    return lines
      .slice(anchor, anchor + 8)
      .filter(line => line.length >= 2 && line.length <= 180)
      .slice(0, 6)
  }

  const pieces = String(content || '')
    .split(/\r?\n|(?<=[.!?。]|다\.|요\.)\s+/)
    .map(piece => piece.replace(/\s+/g, ' ').trim())
    .filter(piece => piece.length >= 8 && piece.length <= 180)

  return pieces
    .map(piece => {
      const lower = piece.toLowerCase()
      const score = terms.reduce((sum, term) => sum + (lower.includes(term) ? 1 : 0), 0)
      return { piece, score }
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(item => item.piece)
}

function kbFocusedLines(content, terms) {
  const lines = String(content || '')
    .split(/\r?\n/)
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  if (!lines.length) return []

  const personTerm = kbFindPersonTerm(content, terms)
  const anchor = personTerm
    ? lines.findIndex(line => line.toLowerCase() === personTerm || line.toLowerCase().includes(personTerm))
    : lines.findIndex(line => terms.some(term => line.toLowerCase().includes(term)))
  if (anchor < 0) return []

  const result = []
  for (let i = anchor; i < lines.length && result.length < 10; i++) {
    if (i > anchor && personTerm && kbIsShortKoreanName(lines[i]) && !lines[i].toLowerCase().includes(personTerm)) {
      break
    }
    result.push(lines[i])
  }
  return result
}

function kbFindPersonTerm(content, terms) {
  const lines = String(content || '')
    .split(/\r?\n/)
    .map(line => line.replace(/\s+/g, ' ').trim().toLowerCase())
  return terms.find(term => kbIsShortKoreanName(term) && lines.includes(term))
}

function kbFocusedText(content, terms, limit = 900) {
  const lines = kbFocusedLines(content, terms)
  if (lines.length) return lines.join('\n').slice(0, limit)
  return kbSnippet(content, terms, limit)
}

function kbSendSse(res, event) {
  res.write(`data: ${JSON.stringify(event)}\n\n`)
}

app.post('/api/ask', async (req, res) => {
  const { question } = req.body || {}
  if (!question?.trim()) return res.status(400).json({ error: '질문이 없습니다.' })

  try {
    const graphData = await scanAndBuild(currentFolder)
    const { terms, relevant } = kbFindRelevant(graphData, question)
    const sources = kbSources(relevant)

    if (!relevant.length) {
      if (anthropic) {
        res.setHeader('Content-Type', 'text/event-stream')
        res.setHeader('Cache-Control', 'no-cache')
        res.setHeader('Connection', 'keep-alive')
        kbSendSse(res, { type: 'text', text: '문서에서 관련 내용을 찾을 수 없습니다.' })
        kbSendSse(res, { type: 'done', sources: [] })
        return res.end()
      }
      return res.json({
        type: 'not_found',
        answer: '문서에서 관련 내용을 찾을 수 없습니다.',
        sources: [],
        hasAI: false
      })
    }

    if (!anthropic) {
      return res.json({
        type: 'local',
        answer: kbLocalAnswer(relevant, terms),
        sources,
        hasAI: false
      })
    }

    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')

    const stream = anthropic.messages.stream({
      model: 'claude-sonnet-4-6',
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: `당신은 로컬 문서 지식베이스를 사용하는 RAG 답변 도우미입니다.
아래 [근거 문서]에 있는 내용만 근거로 한국어로 답하세요.
문서에 없는 내용은 추측하지 말고 "문서에서 관련 내용을 찾을 수 없습니다."라고 답하세요.
문서 원문을 길게 복사하지 말고, 사용자의 질문에 대한 결론과 핵심 근거를 간결하게 정리하세요.
답변 마지막에 참고한 파일명을 "참고: ..." 형식으로 적으세요.

[근거 문서]
${kbContext(relevant, terms)}

[질문]
${question}`
      }]
    })

    stream.on('text', text => kbSendSse(res, { type: 'text', text }))
    stream.on('message', () => {
      kbSendSse(res, { type: 'done', sources })
      res.end()
    })
    stream.on('error', err => {
      kbSendSse(res, { type: 'error', message: err.message })
      res.end()
    })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/ask', async (req, res) => {
  const { question } = req.body || {}
  if (!question?.trim()) return res.status(400).json({ error: '질문이 없습니다' })

  try {
    const graphData = await scanAndBuild(currentFolder)

    const JOSA = ['에게서', '으로부터', '로부터', '에서의', '으로서', '로서', '에서', '에게', '으로', '부터', '까지', '처럼', '보다', '한테', '이나', '에서', '에서', '이며', '이고', '이다', '이라', '에는', '에도', '으로', '들의', '에서', '로의', '들이', '는데', '는지', '으나', '이랑', '이랑', '에서', '는가', '이가', '을까', '로는', '도록', '에서', '이지', '은지', '의해', '은데', '은가', '에서', '에도', '는']
    const JOSA2 = ['은', '는', '이', '가', '을', '를', '의', '와', '과', '도', '만', '나', '랑', '야', '아', '여', '로', '도']

    function stripJosa(word) {
      for (const j of JOSA) {
        if (word.endsWith(j) && word.length > j.length + 1) return word.slice(0, -j.length)
      }
      for (const j of JOSA2) {
        if (word.endsWith(j) && word.length > j.length + 1) return word.slice(0, -j.length)
      }
      return word
    }

    const ngrams = new Set()
    const rawWords = question.split(/\s+/).filter(w => w.length >= 2)
    rawWords.forEach(w => {
      const root = stripJosa(w.toLowerCase())
      if (root.length >= 2) ngrams.add(root)
      if (w.toLowerCase() !== root) ngrams.add(w.toLowerCase())
    })

    const relevantNodes = graphData.nodes
      .map(n => {
        const text = (n.title + ' ' + n.content).toLowerCase()
        let score = 0
        ngrams.forEach(ng => {
          const cnt = (text.match(new RegExp(ng.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length
          score += cnt * (ng.length >= 3 ? 3 : 1)
        })
        return { node: n, score }
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)

    if (anthropic && graphData.nodes.length > 0) {
      res.setHeader('Content-Type', 'text/event-stream')
      res.setHeader('Cache-Control', 'no-cache')
      res.setHeader('Connection', 'keep-alive')

      const contextDocs = relevantNodes.length > 0
        ? relevantNodes.map(({ node: n }) => `[${n.fileName}] ${n.title}\n${n.content.slice(0, 800)}`).join('\n\n---\n\n')
        : graphData.nodes.slice(0, 5).map(n => `[${n.fileName}] ${n.title}\n${n.content.slice(0, 800)}`).join('\n\n---\n\n')

      const stream = anthropic.messages.stream({
        model: 'claude-sonnet-4-6',
        max_tokens: 1024,
        messages: [{
          role: 'user',
          content: `당신은 지식베이스 문서 검색 도우미입니다. 아래 문서들을 참고하여 사용자의 질문에 한국어로 간결하고 정확하게 답변해주세요. 답변 마지막에 참고한 파일명을 표시해주세요.

[문서]
${contextDocs}

[질문]
${question}`
        }]
      })

      stream.on('text', (text) => {
        res.write(`data: ${JSON.stringify({ type: 'text', text })}\n\n`)
      })
      stream.on('message', () => {
        const sources = relevantNodes.map(({ node: n }) => ({
          title: n.title, fileName: n.fileName, sourceFile: n.sourceFile, id: n.id
        }))
        res.write(`data: ${JSON.stringify({ type: 'done', sources })}\n\n`)
        res.end()
      })
      stream.on('error', (err) => {
        res.write(`data: ${JSON.stringify({ type: 'error', message: err.message })}\n\n`)
        res.end()
      })
    } else {
      const answer = relevantNodes.length > 0
        ? `다음 문서에서 관련 내용을 찾았습니다:\n\n` +
          relevantNodes.map(({ node: n }) => {
            const firstWord = [...ngrams][0] || ''
            const idx = n.content.toLowerCase().indexOf(firstWord)
            const excerpt = idx >= 0
              ? '...' + n.content.slice(Math.max(0, idx - 60), idx + 200) + '...'
              : n.content.slice(0, 200)
            return `📋 **${n.title}** (${n.fileName})\n${excerpt}`
          }).join('\n\n')
        : '관련 문서를 찾지 못했습니다. 다른 키워드로 검색해보세요.'

      res.json({
        type: 'local',
        answer,
        sources: relevantNodes.map(({ node: n }) => ({
          title: n.title, fileName: n.fileName, sourceFile: n.sourceFile, id: n.id
        })),
        hasAI: false
      })
    }
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// ─── Utils ───
function debounce(fn, delay) {
  let timer
  return (...args) => {
    clearTimeout(timer)
    timer = setTimeout(() => fn(...args), delay)
  }
}

// ─── Start ───
server.listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}`
  console.log(`\n  ✦  지식 베이스 실행 중\n  →  ${url}\n  📂  ${currentFolder}\n`)
  exec(process.platform === 'win32' ? `start ${url}` : `open ${url}`)
})
