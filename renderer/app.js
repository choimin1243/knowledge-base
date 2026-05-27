'use strict'

let graph = null
let currentData = null
let selectedNode = null

// ─── 초기화 ───
document.addEventListener('DOMContentLoaded', async () => {
  graph = new KnowledgeGraph('graph-container')

  graph.onNodeClick = (node, connections) => {
    selectedNode = node
    showDetail(node, connections)
  }

  graph.onNodeDblClick = (node) => {
    api.openFile(node.sourceFile)
  }

  graph.onDeselect = () => {
    selectedNode = null
    hideDetail()
  }

  setupControls()
  setupSearch()
  await loadData()

  // 파일 변경 감지
  api.onGraphUpdated((data) => {
    currentData = data
    applyData(data)
  })

  // 토스트 알림
  api.onShowToast((msg) => showToast(msg))
})

// ─── 데이터 로드 ───
async function loadData() {
  try {
    showLoading(true)
    const data = await api.getGraphData()
    currentData = data
    applyData(data)
  } catch (e) {
    console.error('Data load error:', e)
    showToast('데이터를 불러오지 못했어요 😢')
  } finally {
    showLoading(false)
  }
}

function applyData(data) {
  renderFileList(data.files || [])
  updateStats(data.nodes || [], data.edges || [])

  if (!data.nodes || data.nodes.length === 0) {
    document.getElementById('empty-state').style.display = 'flex'
    return
  }
  document.getElementById('empty-state').style.display = 'none'
  graph.update(data)
}

// ─── 파일 목록 ───
function renderFileList(files) {
  const list = document.getElementById('file-list')
  const countEl = document.getElementById('file-count')
  countEl.textContent = files.length

  if (!files.length) {
    list.innerHTML = '<div style="padding:12px 8px;color:var(--text3);font-size:12px">파일 없음</div>'
    return
  }

  const iconMap = { '.md': '📝', '.markdown': '📝', '.txt': '📄', '.hwpx': '📋' }
  const colorMap = { '.md': '#8b5cf6', '.markdown': '#8b5cf6', '.txt': '#3b82f6', '.hwpx': '#f59e0b' }

  list.innerHTML = files.map(f => `
    <div class="file-item" data-path="${escHtml(f.path)}" data-name="${escHtml(f.name)}">
      <span class="file-icon">${iconMap[f.ext] || '📄'}</span>
      <div class="file-info">
        <div class="file-name" title="${escHtml(f.name)}">${escHtml(f.name)}</div>
        <div class="file-meta" style="color:${colorMap[f.ext] || '#6ee7b7'}">노드 ${f.nodeCount}개</div>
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
      api.openFile(item.dataset.path)
    })
  })
}

// ─── 디테일 패널 ───
function showDetail(node, connections) {
  const empty = document.getElementById('detail-empty')
  const content = document.getElementById('detail-content')

  empty.style.display = 'none'
  content.style.display = 'block'

  // 제목
  document.getElementById('detail-title').textContent = node.title

  // 파일 정보
  const colorMap = { '.md': '#8b5cf6', '.markdown': '#8b5cf6', '.txt': '#3b82f6' }
  const color = colorMap[node.ext] || '#059669'
  document.getElementById('detail-file').innerHTML = `
    <span class="detail-file-dot" style="background:${color}"></span>
    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(node.sourceFile)}">${escHtml(node.fileName)}</span>
  `

  // 태그
  const tagsEl = document.getElementById('detail-tags')
  if (node.tags && node.tags.length) {
    tagsEl.innerHTML = node.tags.map(t => `<span class="tag-pill">${escHtml(t)}</span>`).join('')
    tagsEl.style.display = 'flex'
  } else {
    tagsEl.style.display = 'none'
  }

  // 키워드
  const kwEl = document.getElementById('detail-keywords')
  if (node.keywords && node.keywords.length) {
    kwEl.innerHTML = node.keywords.slice(0, 10).map(k => `<span class="keyword-chip">${escHtml(k)}</span>`).join('')
    kwEl.style.display = 'flex'
  } else {
    kwEl.style.display = 'none'
  }

  // 본문
  const bodyEl = document.getElementById('detail-body')
  if (node.content) {
    bodyEl.textContent = node.content.length > 600 ? node.content.slice(0, 597) + '…' : node.content
    bodyEl.style.display = 'block'
  } else {
    bodyEl.style.display = 'none'
  }

  // 연결 노드
  const connEl = document.getElementById('detail-connections')
  if (connections && connections.length) {
    const nodeMap = {}
    if (currentData && currentData.nodes) {
      currentData.nodes.forEach(n => { nodeMap[n.id] = n })
    }

    const items = connections.slice(0, 8).map(({ nodeId, edge }) => {
      const connNode = nodeMap[nodeId]
      if (!connNode) return ''
      const typeLabel = edge.type === 'sequential' ? '같은 파일' : edge.type === 'keyword' ? '키워드 연결' : '태그 연결'
      const dotColor = edge.type === 'sequential' ? '#6b7280' : edge.type === 'keyword' ? '#8b5cf6' : '#be185d'
      const shared = (edge.sharedKeywords || edge.sharedTags || []).slice(0, 3).join(', ')

      return `
        <div class="connection-item" data-node-id="${escHtml(connNode.id)}">
          <span class="conn-dot" style="background:${dotColor}"></span>
          <div class="conn-text">
            <div class="conn-title">${escHtml(connNode.title)}</div>
            <div class="conn-meta">${typeLabel}${shared ? ` · ${escHtml(shared)}` : ''}</div>
          </div>
        </div>
      `
    }).join('')

    connEl.innerHTML = `
      <div class="detail-divider"></div>
      <div class="detail-section-title">연결된 노드 (${connections.length})</div>
      ${items}
    `

    connEl.querySelectorAll('.connection-item').forEach(item => {
      item.addEventListener('click', () => {
        const nid = item.dataset.nodeId
        const n = currentData && currentData.nodes.find(nd => nd.id === nid)
        if (!n) return
        graph.focusNode(nid)
        const adj = graph._adjacency[nid] || []
        graph._selectNode(n, graph._nodeSel, graph._edgeSel)
        showDetail(n, adj)
      })
    })
  } else {
    connEl.innerHTML = ''
  }

  // 버튼 연결
  document.getElementById('btn-open-file').onclick = () => api.openFile(node.sourceFile)
  document.getElementById('btn-reveal-file').onclick = () => api.revealFile(node.sourceFile)
}

function hideDetail() {
  document.getElementById('detail-empty').style.display = 'flex'
  document.getElementById('detail-content').style.display = 'none'
}

// ─── 검색 ───
function setupSearch() {
  const input = document.getElementById('search-input')
  let debounceTimer

  input.addEventListener('input', () => {
    clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      const q = input.value.trim().toLowerCase()
      if (!currentData) return

      if (!q) {
        // Reset file list highlight
        document.querySelectorAll('.file-item').forEach(i => i.classList.remove('active'))
        graph.highlightFile(null)
        renderFileList(currentData.files || [])
        return
      }

      // Filter and highlight nodes
      const matchedFiles = new Set()
      if (currentData.nodes) {
        currentData.nodes.forEach(n => {
          if (n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)) {
            matchedFiles.add(n.sourceFile)
          }
        })
      }

      // Highlight files in sidebar
      document.querySelectorAll('.file-item').forEach(item => {
        const matches = matchedFiles.has(item.dataset.path)
        item.style.opacity = matches ? '1' : '0.3'
      })

      // Highlight in graph: fade non-matching
      if (graph._nodeSel) {
        graph._nodeSel.select('.node-circle')
          .attr('fill-opacity', d => {
            const matches = d.title.toLowerCase().includes(q) || d.content.toLowerCase().includes(q)
            return matches ? 0.95 : 0.1
          })
        graph._nodeSel.select('.node-label')
          .style('opacity', d => {
            const matches = d.title.toLowerCase().includes(q) || d.content.toLowerCase().includes(q)
            return matches ? 1 : 0.1
          })
      }
    }, 200)
  })

  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      input.value = ''
      input.dispatchEvent(new Event('input'))
      input.blur()
    }
  })
}

// ─── 컨트롤 ───
function setupControls() {
  document.getElementById('btn-minimize').addEventListener('click', () => api.windowMinimize())
  document.getElementById('btn-maximize').addEventListener('click', () => api.windowMaximize())
  document.getElementById('btn-close').addEventListener('click', () => api.windowClose())

  document.getElementById('btn-center').addEventListener('click', () => graph.centerView())
  document.getElementById('btn-zoom-in').addEventListener('click', () => graph.zoomBy(1.4))
  document.getElementById('btn-zoom-out').addEventListener('click', () => graph.zoomBy(0.7))
  document.getElementById('btn-refresh').addEventListener('click', () => loadData())
}

// ─── 유틸 ───
function showLoading(on) {
  if (on) {
    document.getElementById('file-list').innerHTML = `
      <div class="loading-state"><div class="spinner"></div><span>분석 중...</span></div>`
  }
}

function updateStats(nodes, edges) {
  const el = document.getElementById('graph-stats')
  el.textContent = nodes.length ? `노드 ${nodes.length} · 연결 ${edges.length}` : ''
}

function showToast(msg) {
  const toast = document.getElementById('toast')
  toast.textContent = msg
  toast.classList.add('visible')
  setTimeout(() => toast.classList.remove('visible'), 3000)
}

function escHtml(str) {
  if (!str) return ''
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
