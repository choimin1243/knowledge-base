'use strict'

let graph = null
let currentData = null
let ws = null

// ─── 초기화 ───
document.addEventListener('DOMContentLoaded', () => {
  graph = new KnowledgeGraph('graph-container')

  graph.onNodeClick = (node, connections) => {
    showDetail(node, connections)
  }

  graph.onNodeDblClick = (node) => {
    fetch(`/api/open?path=${encodeURIComponent(node.sourceFile)}`)
  }

  graph.onDeselect = () => {
    hideDetail()
  }

  setupControls()
  setupSearch()
  setupSearchModal()
  setupAI()
  setupFolderPicker()
  setupWebSocket()
  loadData()
  loadConfig()
})

// ─── Config ───
async function loadConfig() {
  try {
    const cfg = await fetch('/api/config').then(r => r.json())
    setFolderDisplay(cfg.folder)
  } catch (e) {}
}

function setFolderDisplay(folderPath) {
  const strip = document.getElementById('folder-strip-path')
  const hint = document.getElementById('folder-hint-current')
  const input = document.getElementById('folder-input')
  const name = folderPath ? folderPath.split(/[/\\]/).filter(Boolean).pop() : '?'
  if (strip) strip.textContent = folderPath || '폴더 없음'
  if (hint) hint.textContent = folderPath || '-'
  if (input && !input.value) input.value = folderPath || ''
}

// ─── Folder Picker ───
function setupFolderPicker() {
  const strip = document.getElementById('folder-strip')
  const modal = document.getElementById('folder-modal')
  const backdrop = document.getElementById('folder-backdrop')
  const closeBtn = document.getElementById('folder-dialog-close')
  const input = document.getElementById('folder-input')
  const confirmBtn = document.getElementById('folder-confirm-btn')
  const browseBtn = document.getElementById('folder-browse-btn')
  const errorEl = document.getElementById('folder-error')

  function openModal() {
    modal.style.display = 'flex'
    errorEl.classList.remove('show')
    errorEl.textContent = ''
    setTimeout(() => input.focus(), 30)
  }

  function closeModal() {
    modal.style.display = 'none'
  }

  strip.addEventListener('click', openModal)
  backdrop.addEventListener('click', closeModal)
  closeBtn.addEventListener('click', closeModal)

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') confirmFolder()
    if (e.key === 'Escape') closeModal()
  })

  confirmBtn.addEventListener('click', confirmFolder)

  browseBtn.addEventListener('click', async () => {
    browseBtn.disabled = true
    browseBtn.innerHTML = '<div class="spinner" style="width:14px;height:14px;border-width:2px"></div>'
    errorEl.classList.remove('show')
    try {
      const res = await fetch('/api/pick-folder')
      if (!res.ok) throw new Error('서버 오류 — 서버를 재시작한 후 다시 시도해주세요')
      const ct = res.headers.get('content-type') || ''
      if (!ct.includes('json')) throw new Error('서버 응답 오류 — 서버를 재시작해주세요')
      const data = await res.json()
      if (data.folder) {
        input.value = data.folder
      }
    } catch (e) {
      errorEl.textContent = e.message
      errorEl.classList.add('show')
    } finally {
      browseBtn.disabled = false
      browseBtn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>'
    }
  })

  async function confirmFolder() {
    const folder = input.value.trim()
    if (!folder) return

    confirmBtn.disabled = true
    confirmBtn.textContent = '변경 중...'
    errorEl.classList.remove('show')

    try {
      const res = await fetch('/api/config/folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder })
      })
      const data = await res.json()

      if (!res.ok) {
        errorEl.textContent = data.error || '오류가 발생했어요'
        errorEl.classList.add('show')
      } else {
        setFolderDisplay(data.folder)
        closeModal()
      }
    } catch (e) {
      errorEl.textContent = '서버 오류: ' + e.message
      errorEl.classList.add('show')
    } finally {
      confirmBtn.disabled = false
      confirmBtn.textContent = '변경'
    }
  }
}

// ─── WebSocket ───
function setupWebSocket() {
  function connect() {
    ws = new WebSocket(`ws://${location.host}`)
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data)
      if (msg.type === 'graph-updated') {
        currentData = msg.data
        applyData(msg.data)
      } else if (msg.type === 'folder-changed') {
        setFolderDisplay(msg.folder)
        document.getElementById('folder-input').value = msg.folder || ''
      } else if (msg.type === 'toast') {
        showToast(msg.message)
      }
    }
    ws.onclose = () => setTimeout(connect, 2000)
    ws.onerror = () => ws.close()
  }
  connect()
}

// ─── 데이터 ───
async function loadData() {
  try {
    showLoading()
    const res = await fetch('/api/graph')
    const data = await res.json()
    currentData = data
    applyData(data)
  } catch (e) {
    console.error('Load error:', e)
    showToast('데이터를 불러오지 못했어요 😢')
    hideLoading()
  }
}

function applyData(data) {
  renderFileList(data.files || [])
  updateStats(data.nodes || [], data.edges || [])

  const empty = document.getElementById('empty-state')
  const legend = document.getElementById('legend')

  if (!data.nodes || data.nodes.length === 0) {
    empty.style.display = 'flex'
    legend.style.display = 'none'
  } else {
    empty.style.display = 'none'
    legend.style.display = 'flex'
    graph.update(data)
  }
}

// ─── 파일 목록 ───
function renderFileList(files) {
  const list = document.getElementById('file-list')
  const count = document.getElementById('file-count')
  count.textContent = files.length

  if (!files.length) {
    list.innerHTML = '<div style="padding:12px 8px;color:var(--t3);font-size:12px">파일 없음</div>'
    return
  }

  const icons = { '.md': '📝', '.markdown': '📝', '.txt': '📄', '.hwpx': '📋', '.pdf': '🔴', '.pptx': '🟠' }
  const colors = { '.md': '#8b5cf6', '.markdown': '#8b5cf6', '.txt': '#3b82f6', '.hwpx': '#d97706', '.pdf': '#ef4444', '.pptx': '#f97316' }

  list.innerHTML = files.map(f => `
    <div class="file-item" data-path="${esc(f.path)}">
      <span class="file-icon">${icons[f.ext] || '📄'}</span>
      <div class="file-info">
        <div class="file-name" title="${esc(f.name)}">${esc(f.name)}</div>
        <div class="file-meta" style="color:${colors[f.ext] || '#6ee7b7'}">노드 ${f.nodeCount}개</div>
      </div>
    </div>
  `).join('')

  list.querySelectorAll('.file-item').forEach(item => {
    item.addEventListener('click', () => {
      list.querySelectorAll('.file-item').forEach(i => i.classList.remove('active'))
      item.classList.add('active')
      graph.highlightFile(item.dataset.path)
    })
    item.addEventListener('dblclick', () => {
      fetch(`/api/open?path=${encodeURIComponent(item.dataset.path)}`)
    })
  })
}

// ─── 디테일 ───
function showDetail(node, connections) {
  const colors = { '.md': '#8b5cf6', '.markdown': '#8b5cf6', '.txt': '#3b82f6', '.hwpx': '#d97706', '.pdf': '#ef4444', '.pptx': '#f97316' }
  const color = colors[node.ext] || '#059669'

  const tagsHtml = node.tags?.length
    ? `<div class="tags-row">${node.tags.map(t => `<span class="tag-pill">${esc(t)}</span>`).join('')}</div>` : ''

  const kwHtml = node.keywords?.length
    ? `<div class="kw-row">${node.keywords.slice(0, 10).map(k => `<span class="kw-chip">${esc(k)}</span>`).join('')}</div>` : ''

  const bodyText = node.content
    ? `<div class="detail-body">${esc(node.content.length > 600 ? node.content.slice(0, 597) + '…' : node.content)}</div>` : ''

  let connHtml = ''
  if (connections?.length) {
    const nodeMap = {}
    currentData?.nodes?.forEach(n => { nodeMap[n.id] = n })

    const items = connections.slice(0, 8).map(({ nodeId, edge }) => {
      const cn = nodeMap[nodeId]
      if (!cn) return ''
      const typeLabel = edge.type === 'sequential' ? '같은 파일' : edge.type === 'keyword' ? '키워드 연결' : '태그 연결'
      const dotColor = edge.type === 'sequential' ? '#6b7280' : edge.type === 'keyword' ? '#7c3aed' : '#9d174d'
      const shared = [...(edge.sharedKeywords || []), ...(edge.sharedTags || [])].slice(0, 3).join(', ')

      return `
        <div class="conn-item" data-node-id="${esc(cn.id)}">
          <span class="conn-dot" style="background:${dotColor}"></span>
          <div>
            <div class="conn-title">${esc(cn.title)}</div>
            <div class="conn-meta">${typeLabel}${shared ? ` · ${esc(shared)}` : ''}</div>
          </div>
        </div>`
    }).join('')

    connHtml = `
      <div class="divider"></div>
      <div class="section-label">연결된 노드 (${connections.length})</div>
      ${items}
    `
  }

  document.getElementById('detail-empty').style.display = 'none'
  const content = document.getElementById('detail-content')
  content.style.display = 'block'
  content.innerHTML = `
    <div class="detail-title">${esc(node.title)}</div>
    <div class="detail-file">
      <span class="file-dot" style="background:${color}"></span>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(node.sourceFile)}">${esc(node.fileName)}</span>
    </div>
    ${tagsHtml}
    ${kwHtml}
    ${bodyText}
    ${connHtml}
    <div class="actions">
      <button class="action-btn primary" onclick="fetch('/api/open?path=${encodeURIComponent(node.sourceFile)}')">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
        파일 열기
      </button>
      <button class="action-btn secondary" onclick="fetch('/api/reveal?path=${encodeURIComponent(node.sourceFile)}')">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3h6l2 3h10a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/></svg>
        탐색기
      </button>
    </div>
  `

  // Connection click handlers
  content.querySelectorAll('.conn-item').forEach(item => {
    item.addEventListener('click', () => {
      const nid = item.dataset.nodeId
      const n = currentData?.nodes?.find(nd => nd.id === nid)
      if (!n) return
      graph.focusNode(nid)
      graph._selectNode(n, graph._nodeSel, graph._edgeSel)
      showDetail(n, graph._adjacency[nid] || [])
    })
  })
}

function hideDetail() {
  document.getElementById('detail-empty').style.display = 'flex'
  document.getElementById('detail-content').style.display = 'none'
}

// ─── 검색 (헤더 바) ───
function setupSearch() {
  const input = document.getElementById('search-input')

  // 헤더 검색창 클릭 → 모달 열기
  input.addEventListener('focus', (e) => {
    e.preventDefault()
    input.blur()
    openSearchModal()
  })
  input.addEventListener('mousedown', (e) => {
    e.preventDefault()
    openSearchModal()
  })
}

// ─── 검색 모달 ───
let searchSelectedIdx = -1
let searchResults = []
let searchFilter = 'all'

function openSearchModal() {
  const modal = document.getElementById('search-modal')
  modal.style.display = 'flex'
  setTimeout(() => document.getElementById('sdlg-input').focus(), 30)
  renderSearchResults('', searchFilter)
}

function closeSearchModal() {
  document.getElementById('search-modal').style.display = 'none'
  document.getElementById('sdlg-input').value = ''
  searchSelectedIdx = -1
  searchResults = []
}

function setupSearchModal() {
  const modal = document.getElementById('search-modal')
  const input = document.getElementById('sdlg-input')
  const backdrop = document.getElementById('search-backdrop')
  const closeBtn = document.getElementById('sdlg-close-btn')

  // Ctrl+K / Ctrl+F global shortcut
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'f')) {
      e.preventDefault()
      if (modal.style.display === 'none') openSearchModal()
      else document.getElementById('sdlg-input').focus()
    }
    if (e.key === 'Escape' && modal.style.display !== 'none') {
      closeSearchModal()
    }
  })

  backdrop.addEventListener('click', closeSearchModal)
  closeBtn.addEventListener('click', closeSearchModal)

  // Typing
  let timer
  input.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(() => renderSearchResults(input.value, searchFilter), 120)
  })

  // Keyboard navigation
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      searchSelectedIdx = Math.min(searchSelectedIdx + 1, searchResults.length - 1)
      updateSelectedResult()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      searchSelectedIdx = Math.max(searchSelectedIdx - 1, 0)
      updateSelectedResult()
    } else if (e.key === 'Enter' && searchSelectedIdx >= 0) {
      e.preventDefault()
      selectSearchResult(searchResults[searchSelectedIdx])
    }
  })

  // Filter buttons
  document.getElementById('sdlg-filters').querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'))
      btn.classList.add('active')
      searchFilter = btn.dataset.type
      renderSearchResults(document.getElementById('sdlg-input').value, searchFilter)
    })
  })
}

// ─── 검색 실행 ───
function renderSearchResults(query, filter) {
  const resultsEl = document.getElementById('sdlg-results')
  const countEl = document.getElementById('sdlg-count')
  const q = query.trim()
  searchSelectedIdx = -1

  if (!currentData?.nodes?.length) {
    resultsEl.innerHTML = '<div class="sdlg-empty"><div class="sdlg-empty-icon">📂</div><div>파일이 없어요</div></div>'
    countEl.textContent = ''
    searchResults = []
    return
  }

  // 필터링
  let pool = currentData.nodes
  if (filter !== 'all') pool = pool.filter(n => n.ext === filter)

  if (!q) {
    // 최근 파일 목록 표시 (쿼리 없을 때)
    searchResults = pool.slice(0, 20)
    renderResultList(searchResults, '', '전체 파일')
    countEl.textContent = `${pool.length}개`
    return
  }

  // 점수 계산 및 정렬
  const scored = pool
    .map(n => ({ node: n, score: scoreNode(n, q) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)

  searchResults = scored.map(s => s.node)
  countEl.textContent = `${searchResults.length}개 결과`

  if (!searchResults.length) {
    resultsEl.innerHTML = `<div class="sdlg-empty"><div class="sdlg-empty-icon">🔍</div><div>"${esc(q)}"에 대한 결과가 없어요</div></div>`
    return
  }

  renderResultList(searchResults, q, '검색 결과')
}

function renderResultList(nodes, query, sectionLabel) {
  const resultsEl = document.getElementById('sdlg-results')
  const icons = { '.md': '📝', '.markdown': '📝', '.txt': '📄', '.hwpx': '📋' }
  const colors = { '.md': '#8b5cf6', '.txt': '#3b82f6', '.hwpx': '#d97706', '.markdown': '#8b5cf6', '.pdf': '#ef4444', '.pptx': '#f97316' }

  const items = nodes.map((node, i) => {
    const icon = icons[node.ext] || '📄'
    const color = colors[node.ext] || '#059669'
    const titleHtml = query ? highlightText(node.title, query) : esc(node.title)
    const excerptHtml = node.content ? getExcerpt(node.content, query) : ''
    const keywordMatch = query && node.keywords?.filter(k => k.includes(query.toLowerCase())).slice(0, 3)

    return `
      <div class="result-item" data-idx="${i}" role="option">
        <div class="result-icon">${icon}</div>
        <div class="result-body">
          <div class="result-title">${titleHtml}</div>
          <div class="result-meta">
            <span class="result-file-badge" style="color:${color};border-color:${color}22;background:${color}15">
              ${esc(node.fileName)}
            </span>
          </div>
          ${excerptHtml ? `<div class="result-excerpt">${excerptHtml}</div>` : ''}
          ${keywordMatch?.length ? `<div class="result-score">키워드: ${keywordMatch.map(k => esc(k)).join(', ')}</div>` : ''}
        </div>
      </div>
    `
  }).join('')

  resultsEl.innerHTML = `
    <div class="sdlg-section-label">${sectionLabel}</div>
    ${items}
  `

  // 클릭 핸들러
  resultsEl.querySelectorAll('.result-item').forEach(item => {
    const idx = parseInt(item.dataset.idx)
    item.addEventListener('click', () => selectSearchResult(nodes[idx]))
    item.addEventListener('mouseover', () => {
      searchSelectedIdx = idx
      updateSelectedResult()
    })
  })
}

function updateSelectedResult() {
  document.querySelectorAll('.result-item').forEach((item, i) => {
    item.classList.toggle('selected', i === searchSelectedIdx)
    if (i === searchSelectedIdx) {
      item.scrollIntoView({ block: 'nearest' })
    }
  })
}

function selectSearchResult(node) {
  closeSearchModal()
  // 그래프에서 해당 노드로 이동
  graph.focusNode(node.id)
  setTimeout(() => {
    if (graph._nodeSel && graph._edgeSel) {
      graph._selectNode(node, graph._nodeSel, graph._edgeSel)
    }
    const adj = graph._adjacency?.[node.id] || []
    showDetail(node, adj)
  }, 300)

  // 사이드바 파일 하이라이트
  document.querySelectorAll('.file-item').forEach(item => {
    item.classList.toggle('active', item.dataset.path === node.sourceFile)
    item.style.opacity = '1'
  })
}

// ─── AI Q&A ───
let aiHasAPI = false

async function setupAI() {
  const btn = document.getElementById('ai-btn')
  const modal = document.getElementById('ai-modal')
  const backdrop = document.getElementById('ai-backdrop')
  const closeBtn = document.getElementById('ai-close-btn')
  const sendBtn = document.getElementById('ai-send-btn')
  const textarea = document.getElementById('ai-textarea')
  const statusDot = document.getElementById('ai-status-dot')
  const statusText = document.getElementById('ai-status-text')
  const hintEl = document.getElementById('ai-api-hint')

  // API 상태 확인
  try {
    const status = await fetch('/api/ai-status').then(r => r.json())
    aiHasAPI = status.hasAI
    if (aiHasAPI) {
      statusDot.classList.add('online')
      statusText.textContent = 'Claude AI 연결됨'
    } else {
      statusText.textContent = '로컬 검색 모드'
      hintEl.style.display = 'block'
    }
  } catch (e) {
    statusText.textContent = '오프라인'
  }

  btn.addEventListener('click', () => {
    modal.style.display = 'flex'
    textarea.focus()
  })

  backdrop.addEventListener('click', closeAI)
  closeBtn.addEventListener('click', closeAI)

  sendBtn.addEventListener('click', () => sendAIQuestion())

  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendAIQuestion()
    }
  })

  // auto-resize textarea
  textarea.addEventListener('input', () => {
    textarea.style.height = 'auto'
    textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px'
  })
}

function closeAI() {
  document.getElementById('ai-modal').style.display = 'none'
}

async function sendAIQuestion() {
  const textarea = document.getElementById('ai-textarea')
  const question = textarea.value.trim()
  if (!question) return

  const sendBtn = document.getElementById('ai-send-btn')
  const thinkingEl = document.getElementById('ai-thinking')
  const answerArea = document.getElementById('ai-answer-area')
  const answerText = document.getElementById('ai-answer-text')
  const sourcesEl = document.getElementById('ai-sources')

  sendBtn.disabled = true
  thinkingEl.style.display = 'block'
  answerArea.classList.remove('has-content')
  answerText.textContent = ''
  sourcesEl.innerHTML = ''

  try {
    const res = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question })
    })

    if (!res.ok) throw new Error(await res.text())

    if (aiHasAPI) {
      // 스트리밍 응답 처리
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let fullText = ''

      answerArea.classList.add('has-content')
      thinkingEl.style.display = 'none'

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        const lines = buffer.split('\n')
        buffer = lines.pop()

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          try {
            const event = JSON.parse(line.slice(6))
            if (event.type === 'text') {
              fullText += event.text
              answerText.textContent = fullText
              answerArea.scrollTop = answerArea.scrollHeight
            } else if (event.type === 'done' && event.sources?.length) {
              renderAISources(event.sources)
            }
          } catch (_) {}
        }
      }
    } else {
      // 로컬 응답
      const data = await res.json()
      thinkingEl.style.display = 'none'
      answerArea.classList.add('has-content')
      answerText.textContent = data.answer
      if (data.sources?.length) renderAISources(data.sources)
    }
  } catch (e) {
    thinkingEl.style.display = 'none'
    answerArea.classList.add('has-content')
    answerText.textContent = '오류가 발생했어요: ' + e.message
  } finally {
    sendBtn.disabled = false
  }
}

function renderAISources(sources) {
  const el = document.getElementById('ai-sources')
  if (!sources?.length) return
  const icons = { '.md': '📝', '.txt': '📄', '.hwpx': '📋', '.markdown': '📝', '.pdf': '🔴', '.pptx': '🟠' }
  el.innerHTML = '<span style="font-size:10px;color:var(--t3);align-self:center">출처:</span>' +
    sources.map(s => {
      const ext = '.' + s.fileName.split('.').pop()
      return `<span class="ai-source-chip" data-node-id="${esc(s.id)}" data-file="${esc(s.sourceFile)}" title="${esc(s.fileName)}">${icons[ext] || '📄'} ${esc(s.title)}</span>`
    }).join('')

  el.querySelectorAll('.ai-source-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      fetch(`/api/open?path=${encodeURIComponent(chip.dataset.file)}`)
      closeAI()
      const nid = chip.dataset.nodeId
      const n = currentData?.nodes?.find(nd => nd.id === nid)
      if (!n) return
      graph.focusNode(nid)
      setTimeout(() => {
        graph._selectNode(n, graph._nodeSel, graph._edgeSel)
        showDetail(n, graph._adjacency?.[nid] || [])
      }, 300)
    })
  })
}

// ─── 검색 알고리즘 ───
function scoreNode(node, query) {
  const q = query.toLowerCase()
  const title = node.title.toLowerCase()
  const content = (node.content || '').toLowerCase()
  let score = 0

  // 제목 매칭 (가장 중요)
  if (title === q) score += 200
  else if (title.startsWith(q)) score += 100
  else if (title.includes(q)) score += 50

  // 본문 매칭 (발생 횟수 기반)
  let pos = 0, cnt = 0
  while ((pos = content.indexOf(q, pos)) !== -1) { cnt++; pos += q.length }
  score += Math.min(cnt * 4, 40)

  // 키워드 매칭
  node.keywords?.forEach(k => {
    if (k === q) score += 20
    else if (k.startsWith(q)) score += 10
    else if (k.includes(q)) score += 4
  })

  // 태그 매칭
  node.tags?.forEach(t => {
    if (t.toLowerCase().includes(q)) score += 15
  })

  return score
}

function getExcerpt(content, query, ctxLen = 90) {
  if (!content) return ''
  const safe = content.replace(/\s+/g, ' ').trim()

  if (!query) {
    const txt = safe.slice(0, 120)
    return esc(txt) + (safe.length > 120 ? '…' : '')
  }

  const idx = safe.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) {
    return esc(safe.slice(0, 120)) + (safe.length > 120 ? '…' : '')
  }

  const start = Math.max(0, idx - ctxLen)
  const end = Math.min(safe.length, idx + query.length + ctxLen)
  let snippet = safe.slice(start, end)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < safe.length ? '…' : ''

  return prefix + highlightText(snippet, query) + suffix
}

function highlightText(text, query) {
  if (!query) return esc(text)
  // Split on query boundaries, escape each part, wrap matches
  const re = new RegExp('(' + escRegex(query) + ')', 'gi')
  const parts = text.split(re)
  return parts.map((part, i) =>
    i % 2 === 1 ? `<mark>${esc(part)}</mark>` : esc(part)
  ).join('')
}

function escRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// ─── 컨트롤 ───
function setupControls() {
  document.getElementById('btn-refresh').addEventListener('click', loadData)
  document.getElementById('btn-center').addEventListener('click', () => graph.centerView())
  document.getElementById('btn-zoom-in').addEventListener('click', () => graph.zoomBy(1.4))
  document.getElementById('btn-zoom-out').addEventListener('click', () => graph.zoomBy(0.7))
}

// ─── 유틸 ───
function showLoading() {
  document.getElementById('file-list').innerHTML =
    '<div class="loading-state"><div class="spinner"></div><span>분석 중...</span></div>'
}
function hideLoading() { /* no-op if applyData handles it */ }

function updateStats(nodes, edges) {
  document.getElementById('graph-stats').textContent =
    nodes.length ? `노드 ${nodes.length} · 연결 ${edges.length}` : ''
}

function showToast(msg) {
  const el = document.getElementById('toast')
  el.textContent = msg
  el.classList.add('show')
  setTimeout(() => el.classList.remove('show'), 3000)
}

function esc(s) {
  if (!s) return ''
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
