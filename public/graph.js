'use strict'

class KnowledgeGraph {
  constructor(containerId) {
    this.container = document.getElementById(containerId)
    this.width = this.container.clientWidth
    this.height = this.container.clientHeight
    this.simulation = null
    this.zoomBehavior = null
    this.selectedNodeId = null
    this._nodes = null
    this._nodeSel = null
    this._edgeSel = null
    this._adjacency = {}
    this.onNodeClick = null
    this.onNodeDblClick = null
    this.onDeselect = null

    this._init()
    this._watchResize()
  }

  _init() {
    this.svg = d3.select(this.container)
      .append('svg')
      .attr('width', '100%')
      .attr('height', '100%')
      .style('display', 'block')

    // Background
    this.svg.append('rect')
      .attr('fill', '#0d0d1a')
      .attr('width', '100%')
      .attr('height', '100%')

    // Filters
    const defs = this.svg.append('defs')

    // Glow filter (selected)
    const gf = defs.append('filter').attr('id', 'glow')
      .attr('x', '-60%').attr('y', '-60%').attr('width', '220%').attr('height', '220%')
    gf.append('feGaussianBlur').attr('in', 'SourceGraphic').attr('stdDeviation', '5').attr('result', 'blur')
    const gm = gf.append('feMerge')
    gm.append('feMergeNode').attr('in', 'blur')
    gm.append('feMergeNode').attr('in', 'SourceGraphic')

    // Soft glow (default)
    const sf = defs.append('filter').attr('id', 'soft-glow')
      .attr('x', '-30%').attr('y', '-30%').attr('width', '160%').attr('height', '160%')
    sf.append('feGaussianBlur').attr('in', 'SourceGraphic').attr('stdDeviation', '2.5').attr('result', 'blur')
    const sm = sf.append('feMerge')
    sm.append('feMergeNode').attr('in', 'blur')
    sm.append('feMergeNode').attr('in', 'SourceGraphic')

    // Zoom
    this.zoomBehavior = d3.zoom()
      .scaleExtent([0.06, 6])
      .on('zoom', (e) => {
        this.g.attr('transform', e.transform)
        this._nodeSel && this._nodeSel.selectAll('.node-label')
          .style('opacity', e.transform.k < 0.35 ? 0 : e.transform.k < 0.65 ? (e.transform.k - 0.35) / 0.3 : 1)
      })

    this.svg.call(this.zoomBehavior)
    this.svg.on('dblclick.zoom', null)
    this.svg.on('click', (e) => {
      if (e.target === this.svg.node() || e.target.tagName === 'rect') this._deselect()
    })

    this.g = this.svg.append('g')
    this.edgeG = this.g.append('g').attr('class', 'edges')
    this.nodeG = this.g.append('g').attr('class', 'nodes')
  }

  _watchResize() {
    new ResizeObserver(() => {
      this.width = this.container.clientWidth
      this.height = this.container.clientHeight
      this.simulation?.force('center', d3.forceCenter(this.width / 2, this.height / 2))
    }).observe(this.container)
  }

  _color(ext) {
    return { '.md': '#8b5cf6', '.markdown': '#8b5cf6', '.txt': '#3b82f6', '.hwpx': '#d97706' }[ext] || '#059669'
  }

  _stroke(ext) {
    return { '.md': '#c4b5fd', '.markdown': '#c4b5fd', '.txt': '#93c5fd', '.hwpx': '#fbbf24' }[ext] || '#6ee7b7'
  }

  _edgeColor(type) {
    return { sequential: '#4b5563', keyword: '#6d28d9', tag: '#9d174d' }[type] || '#6b7280'
  }

  update(graphData) {
    if (!graphData?.nodes?.length) return
    this.graphData = graphData
    const { nodes, edges } = graphData

    // Preserve positions
    const pos = {}
    this._nodes?.forEach(n => { pos[n.id] = { x: n.x, y: n.y } })
    nodes.forEach(n => {
      if (pos[n.id]) Object.assign(n, pos[n.id])
      else { n.x = this.width / 2 + (Math.random() - 0.5) * 320; n.y = this.height / 2 + (Math.random() - 0.5) * 240 }
    })
    this._nodes = nodes

    // Adjacency map
    this._adjacency = {}
    edges.forEach(e => {
      const s = typeof e.source === 'object' ? e.source.id : e.source
      const t = typeof e.target === 'object' ? e.target.id : e.target
      if (!this._adjacency[s]) this._adjacency[s] = []
      if (!this._adjacency[t]) this._adjacency[t] = []
      this._adjacency[s].push({ nodeId: t, edge: e })
      this._adjacency[t].push({ nodeId: s, edge: e })
    })

    this._render(nodes, edges)
  }

  _render(nodes, edges) {
    this.simulation?.stop()

    // Edges
    const edgeSel = this.edgeG.selectAll('.edge')
      .data(edges, d => d.id)
      .join(
        enter => enter.append('line').attr('class', 'edge'),
        update => update,
        exit => exit.remove()
      )
      .attr('stroke', d => this._edgeColor(d.type))
      .attr('stroke-opacity', d => d.type === 'sequential' ? 0.28 : 0.2)
      .attr('stroke-width', d => d.type === 'sequential' ? 1 : Math.min(d.weight * 0.7 + 0.3, 2.8))
      .attr('stroke-dasharray', d => d.type === 'tag' ? '4 3' : null)

    // Nodes
    const nodeSel = this.nodeG.selectAll('.node-g')
      .data(nodes, d => d.id)
      .join(
        enter => {
          const g = enter.append('g').attr('class', 'node-g').style('cursor', 'pointer')
          g.append('circle').attr('class', 'node-halo')
          g.append('circle').attr('class', 'node-circle')
          g.append('text').attr('class', 'node-label')
          return g
        },
        update => update,
        exit => exit.transition().duration(200).style('opacity', 0).remove()
      )

    nodeSel.select('.node-halo')
      .attr('r', d => d.size + 7)
      .attr('fill', 'none')
      .attr('stroke', d => this._color(d.ext))
      .attr('stroke-width', 0)
      .attr('stroke-opacity', 0.12)

    nodeSel.select('.node-circle')
      .attr('r', d => d.size)
      .attr('fill', d => this._color(d.ext))
      .attr('fill-opacity', 0.82)
      .attr('stroke', d => this._stroke(d.ext))
      .attr('stroke-width', 1.5)
      .attr('filter', 'url(#soft-glow)')

    nodeSel.select('.node-label')
      .text(d => d.title.length > 16 ? d.title.slice(0, 13) + '…' : d.title)
      .attr('text-anchor', 'middle')
      .attr('dy', d => d.size + 14)
      .attr('font-family', "'Caveat', cursive")
      .attr('font-size', '13px')
      .attr('fill', '#94a3b8')
      .style('pointer-events', 'none')

    // Interactions
    const self = this
    nodeSel
      .on('click', function(event, d) {
        event.stopPropagation()
        self._selectNode(d, nodeSel, edgeSel)
        self.onNodeClick?.(d, self._adjacency[d.id] || [])
      })
      .on('dblclick', function(event, d) {
        event.stopPropagation()
        self.onNodeDblClick?.(d)
      })
      .on('mouseover', function(event, d) {
        if (self.selectedNodeId === d.id) return
        d3.select(this).select('.node-circle')
          .transition().duration(100).attr('r', d.size * 1.28).attr('filter', 'url(#glow)')
        d3.select(this).select('.node-label').transition().duration(100).attr('fill', '#e2e8f0')
        self._highlightConn(d.id, nodeSel, edgeSel, false)
      })
      .on('mouseout', function(event, d) {
        if (self.selectedNodeId === d.id) return
        d3.select(this).select('.node-circle')
          .transition().duration(150).attr('r', d.size).attr('filter', 'url(#soft-glow)')
        d3.select(this).select('.node-label').transition().duration(150).attr('fill', '#94a3b8')
        if (!self.selectedNodeId) self._resetHL(nodeSel, edgeSel)
      })

    // Drag
    nodeSel.call(d3.drag()
      .on('start', (e, d) => { if (!e.active) self.simulation.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y })
      .on('drag', (e, d) => { d.fx = e.x; d.fy = e.y })
      .on('end', (e, d) => { if (!e.active) self.simulation.alphaTarget(0); d.fx = null; d.fy = null })
    )

    // Force simulation
    this.simulation = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(edges)
        .id(d => d.id)
        .distance(d => d.type === 'sequential' ? 85 : 165)
        .strength(d => d.type === 'sequential' ? 0.45 : 0.09)
      )
      .force('charge', d3.forceManyBody().strength(-320).distanceMax(450))
      .force('center', d3.forceCenter(this.width / 2, this.height / 2))
      .force('collision', d3.forceCollide().radius(d => d.size + 20))
      .alpha(0.6)
      .on('tick', () => {
        edgeSel
          .attr('x1', d => d.source.x).attr('y1', d => d.source.y)
          .attr('x2', d => d.target.x).attr('y2', d => d.target.y)
        nodeSel.attr('transform', d => `translate(${d.x},${d.y})`)
      })

    // Auto-fit after settling
    if (!this._hasFit) {
      this._hasFit = true
      this.simulation.on('end', () => this._fitToView())
      setTimeout(() => this._fitToView(), 2500)
    }

    this._nodeSel = nodeSel
    this._edgeSel = edgeSel
  }

  _selectNode(d, nodeSel, edgeSel) {
    this.selectedNodeId = d.id
    nodeSel.select('.node-circle').attr('r', n => n.size).attr('filter', 'url(#soft-glow)')
    nodeSel.filter(n => n.id === d.id).select('.node-circle')
      .attr('r', d.size * 1.32).attr('filter', 'url(#glow)')
    nodeSel.filter(n => n.id === d.id).select('.node-label').attr('fill', '#f0eeff')
    this._highlightConn(d.id, nodeSel, edgeSel, true)
  }

  _highlightConn(nodeId, nodeSel, edgeSel, persistent) {
    const conn = new Set([nodeId])
    edgeSel.each(d => {
      const s = typeof d.source === 'object' ? d.source.id : d.source
      const t = typeof d.target === 'object' ? d.target.id : d.target
      if (s === nodeId || t === nodeId) { conn.add(s); conn.add(t) }
    })

    nodeSel.select('.node-circle').attr('fill-opacity', n => conn.has(n.id) ? 0.9 : 0.1)
    nodeSel.select('.node-circle').attr('stroke-opacity', n => conn.has(n.id) ? 1 : 0.1)
    nodeSel.select('.node-label').style('opacity', n => conn.has(n.id) ? 1 : 0.1)

    edgeSel.attr('stroke-opacity', d => {
      const s = typeof d.source === 'object' ? d.source.id : d.source
      const t = typeof d.target === 'object' ? d.target.id : d.target
      if (s === nodeId || t === nodeId) return 0.9
      return persistent ? 0.03 : 0.07
    }).attr('stroke-width', d => {
      const s = typeof d.source === 'object' ? d.source.id : d.source
      const t = typeof d.target === 'object' ? d.target.id : d.target
      return (s === nodeId || t === nodeId) ? 2.8 : 0.8
    })
  }

  _resetHL(nodeSel, edgeSel) {
    nodeSel.select('.node-circle').attr('fill-opacity', 0.82).attr('stroke-opacity', 1)
    nodeSel.select('.node-label').style('opacity', null)
    edgeSel
      .attr('stroke-opacity', d => d.type === 'sequential' ? 0.28 : 0.2)
      .attr('stroke-width', d => d.type === 'sequential' ? 1 : Math.min(d.weight * 0.7 + 0.3, 2.8))
  }

  _deselect() {
    if (!this.selectedNodeId) return
    this.selectedNodeId = null
    if (this._nodeSel && this._edgeSel) {
      this._nodeSel.select('.node-circle').transition().duration(150).attr('r', d => d.size).attr('filter', 'url(#soft-glow)').attr('fill-opacity', 0.82)
      this._nodeSel.select('.node-label').transition().duration(150).attr('fill', '#94a3b8').style('opacity', null)
      this._resetHL(this._nodeSel, this._edgeSel)
    }
    this.onDeselect?.()
  }

  focusNode(nodeId) {
    const n = this._nodes?.find(n => n.id === nodeId)
    if (!n || n.x == null) return
    const s = 1.6
    const tx = this.width / 2 - n.x * s
    const ty = this.height / 2 - n.y * s
    this.svg.transition().duration(500).call(
      this.zoomBehavior.transform, d3.zoomIdentity.translate(tx, ty).scale(s)
    )
  }

  _fitToView() {
    if (!this._nodes?.length) return
    const xs = this._nodes.map(n => n.x).filter(Boolean)
    const ys = this._nodes.map(n => n.y).filter(Boolean)
    if (!xs.length) return

    const minX = Math.min(...xs), maxX = Math.max(...xs)
    const minY = Math.min(...ys), maxY = Math.max(...ys)
    const gw = maxX - minX || 100
    const gh = maxY - minY || 100
    const pad = 80
    const scale = Math.min(0.95, Math.min((this.width - pad * 2) / gw, (this.height - pad * 2) / gh))
    const tx = this.width / 2 - scale * (minX + gw / 2)
    const ty = this.height / 2 - scale * (minY + gh / 2)

    this.svg.transition().duration(800)
      .call(this.zoomBehavior.transform, d3.zoomIdentity.translate(tx, ty).scale(scale))
  }

  centerView() {
    this._fitToView()
  }

  zoomBy(f) {
    this.svg.transition().duration(220).call(this.zoomBehavior.scaleBy, f)
  }

  highlightFile(filePath) {
    if (!this._nodeSel) return
    if (!filePath) { this._deselect(); return }
    this._nodeSel.select('.node-circle').attr('fill-opacity', d => d.sourceFile === filePath ? 0.95 : 0.1)
    this._nodeSel.select('.node-label').style('opacity', d => d.sourceFile === filePath ? 1 : 0.08)
  }
}

window.KnowledgeGraph = KnowledgeGraph
