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
