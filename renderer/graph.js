'use strict'

class KnowledgeGraph {
  constructor(containerId) {
    this.container = document.getElementById(containerId)
    this.width = this.container.clientWidth
    this.height = this.container.clientHeight
    this.simulation = null
    this.currentTransform = d3.zoomIdentity
    this.selectedNodeId = null
    this.graphData = null
    this.zoomBehavior = null

    this.onNodeClick = null
    this.onNodeDblClick = null
    this.onDeselect = null

    this._init()
    this._handleResize()
  }

  _init() {
    this.svg = d3.select(this.container)
      .append('svg')
      .attr('width', '100%')
      .attr('height', '100%')
      .style('display', 'block')

    // Background
    this.svg.append('rect')
      .attr('class', 'graph-bg')
      .attr('width', '100%')
      .attr('height', '100%')

    // Defs
    const defs = this.svg.append('defs')

    // Glow filter for selected
    const glowFilter = defs.append('filter').attr('id', 'glow').attr('x', '-50%').attr('y', '-50%').attr('width', '200%').attr('height', '200%')
    glowFilter.append('feGaussianBlur').attr('in', 'SourceGraphic').attr('stdDeviation', '4').attr('result', 'blur')
    const merge = glowFilter.append('feMerge')
    merge.append('feMergeNode').attr('in', 'blur')
    merge.append('feMergeNode').attr('in', 'SourceGraphic')

    // Soft glow (always on)
    const softGlow = defs.append('filter').attr('id', 'soft-glow').attr('x', '-30%').attr('y', '-30%').attr('width', '160%').attr('height', '160%')
    softGlow.append('feGaussianBlur').attr('in', 'SourceGraphic').attr('stdDeviation', '2.5').attr('result', 'blur')
    const merge2 = softGlow.append('feMerge')
    merge2.append('feMergeNode').attr('in', 'blur')
    merge2.append('feMergeNode').attr('in', 'SourceGraphic')

    // Zoom behavior
    this.zoomBehavior = d3.zoom()
      .scaleExtent([0.08, 5])
      .on('zoom', (event) => {
        this.currentTransform = event.transform
        this.g.attr('transform', event.transform)
        this._updateLabelVisibility(event.transform.k)
      })

    this.svg.call(this.zoomBehavior)
    this.svg.on('dblclick.zoom', null) // disable dblclick zoom

    // Click on background = deselect
    this.svg.on('click', (event) => {
      if (event.target === this.svg.node() || event.target.classList.contains('graph-bg')) {
        this._deselect()
      }
    })

    // Main group
    this.g = this.svg.append('g')
    this.edgeG = this.g.append('g').attr('class', 'edge-layer')
    this.nodeG = this.g.append('g').attr('class', 'node-layer')
  }

  _updateLabelVisibility(scale) {
    if (this.nodeG) {
      this.nodeG.selectAll('.node-label')
        .style('opacity', scale < 0.35 ? 0 : scale < 0.6 ? (scale - 0.35) / 0.25 : 1)
    }
  }

  _handleResize() {
    const ro = new ResizeObserver(() => {
      this.width = this.container.clientWidth
      this.height = this.container.clientHeight
      if (this.simulation) {
        this.simulation.force('center', d3.forceCenter(this.width / 2, this.height / 2))
      }
    })
    ro.observe(this.container)
  }

  _getNodeColor(ext) {
    const map = {
      '.md': '#8b5cf6',
      '.markdown': '#8b5cf6',
      '.txt': '#3b82f6',
      '.hwpx': '#d97706',
    }
    return map[ext] || '#059669'
  }

  _getNodeStroke(ext) {
    const map = {
      '.md': '#c4b5fd',
      '.markdown': '#c4b5fd',
      '.txt': '#93c5fd',
      '.hwpx': '#fbbf24',
    }
    return map[ext] || '#6ee7b7'
  }

  _getEdgeColor(type) {
    if (type === 'sequential') return '#4b5563'
    if (type === 'keyword') return '#7c3aed'
    if (type === 'tag') return '#be185d'
    return '#6b7280'
  }

  update(graphData) {
    if (!graphData) return
    this.graphData = graphData

    const { nodes, edges } = graphData
    if (!nodes.length) return

    // Preserve positions
    const posCache = {}
    if (this._nodes) {
      this._nodes.forEach(n => { posCache[n.id] = { x: n.x, y: n.y, vx: n.vx, vy: n.vy } })
    }
    nodes.forEach(n => {
      if (posCache[n.id]) {
        Object.assign(n, posCache[n.id])
      } else {
        // Random starting position near center
        n.x = this.width / 2 + (Math.random() - 0.5) * 300
        n.y = this.height / 2 + (Math.random() - 0.5) * 300
      }
    })
    this._nodes = nodes

    // Build adjacency for detail panel
    this._adjacency = {}
    edges.forEach(e => {
      const src = typeof e.source === 'object' ? e.source.id : e.source
      const tgt = typeof e.target === 'object' ? e.target.id : e.target
      if (!this._adjacency[src]) this._adjacency[src] = []
      if (!this._adjacency[tgt]) this._adjacency[tgt] = []
      this._adjacency[src].push({ nodeId: tgt, edge: e })
      this._adjacency[tgt].push({ nodeId: src, edge: e })
    })

    this._render(nodes, edges)
  }

  _render(nodes, edges) {
    const self = this

    // Stop old simulation
    if (this.simulation) this.simulation.stop()

    // Edges
    const edgeSel = this.edgeG.selectAll('.edge-line')
      .data(edges, d => d.id)
      .join(
        enter => enter.append('line').attr('class', 'edge-line'),
        update => update,
        exit => exit.remove()
      )
      .attr('stroke', d => self._getEdgeColor(d.type))
      .attr('stroke-opacity', d => d.type === 'sequential' ? 0.25 : 0.18)
      .attr('stroke-width', d => d.type === 'sequential' ? 1 : Math.min(d.weight * 0.6 + 0.4, 2.5))
      .attr('stroke-dasharray', d => d.type === 'keyword' ? null : d.type === 'tag' ? '4 3' : null)

    // Nodes
    const nodeSel = this.nodeG.selectAll('.node-group')
      .data(nodes, d => d.id)
      .join(
        enter => {
          const g = enter.append('g').attr('class', 'node-group').style('cursor', 'pointer')

          // Outer glow ring
          g.append('circle')
            .attr('class', 'node-glow')
            .attr('fill', 'none')
            .attr('stroke-width', 0)

          // Main circle
          g.append('circle')
            .attr('class', 'node-circle')

          // Label
          g.append('text')
            .attr('class', 'node-label')

          return g
        },
        update => update,
        exit => exit.transition().duration(200).style('opacity', 0).remove()
      )

    nodeSel.select('.node-glow')
      .attr('r', d => d.size + 6)
      .attr('stroke', d => self._getNodeColor(d.ext))
      .attr('stroke-opacity', 0.15)

    nodeSel.select('.node-circle')
      .attr('r', d => d.size)
      .attr('fill', d => self._getNodeColor(d.ext))
      .attr('fill-opacity', 0.85)
      .attr('stroke', d => self._getNodeStroke(d.ext))
      .attr('stroke-width', 1.5)
      .attr('filter', 'url(#soft-glow)')

    nodeSel.select('.node-label')
      .text(d => d.title.length > 18 ? d.title.slice(0, 15) + '…' : d.title)
      .attr('text-anchor', 'middle')
      .attr('dy', d => d.size + 14)
      .attr('font-family', "'Caveat', cursive")
      .attr('font-size', '13px')
      .attr('fill', '#94a3b8')
      .style('pointer-events', 'none')

    // Interactions
    nodeSel
      .on('click', function(event, d) {
        event.stopPropagation()
        self._selectNode(d, nodeSel, edgeSel)
        self.onNodeClick && self.onNodeClick(d, self._adjacency[d.id] || [])
      })
      .on('dblclick', function(event, d) {
        event.stopPropagation()
        self.onNodeDblClick && self.onNodeDblClick(d)
      })
      .on('mouseover', function(event, d) {
        if (self.selectedNodeId === d.id) return
        d3.select(this).select('.node-circle')
          .transition().duration(100)
          .attr('r', d.size * 1.25)
          .attr('filter', 'url(#glow)')
        d3.select(this).select('.node-label')
          .transition().duration(100).attr('fill', '#e2e8f0')
        self._highlightConnected(d.id, nodeSel, edgeSel, false)
      })
      .on('mouseout', function(event, d) {
        if (self.selectedNodeId === d.id) return
        d3.select(this).select('.node-circle')
          .transition().duration(150)
          .attr('r', d.size)
          .attr('filter', 'url(#soft-glow)')
        d3.select(this).select('.node-label')
          .transition().duration(150).attr('fill', '#94a3b8')
        if (!self.selectedNodeId) self._resetHighlight(nodeSel, edgeSel)
      })

    // Drag
    nodeSel.call(
      d3.drag()
        .on('start', (event, d) => {
          if (!event.active) self.simulation.alphaTarget(0.3).restart()
          d.fx = d.x; d.fy = d.y
        })
        .on('drag', (event, d) => {
          d.fx = event.x; d.fy = event.y
        })
        .on('end', (event, d) => {
          if (!event.active) self.simulation.alphaTarget(0)
          d.fx = null; d.fy = null
        })
    )

    // Simulation
    this.simulation = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(edges)
        .id(d => d.id)
        .distance(d => d.type === 'sequential' ? 90 : 160)
        .strength(d => d.type === 'sequential' ? 0.4 : 0.08)
      )
      .force('charge', d3.forceManyBody().strength(-280).distanceMax(400))
      .force('center', d3.forceCenter(this.width / 2, this.height / 2))
      .force('collision', d3.forceCollide().radius(d => d.size + 18))
      .alpha(0.6)
      .on('tick', () => {
        edgeSel
          .attr('x1', d => d.source.x).attr('y1', d => d.source.y)
          .attr('x2', d => d.target.x).attr('y2', d => d.target.y)
        nodeSel.attr('transform', d => `translate(${d.x},${d.y})`)
      })

    this._nodeSel = nodeSel
    this._edgeSel = edgeSel

    // Restore selected state
    if (this.selectedNodeId) {
      const node = nodes.find(n => n.id === this.selectedNodeId)
      if (node) this._highlightConnected(this.selectedNodeId, nodeSel, edgeSel, true)
    }
  }

  _selectNode(d, nodeSel, edgeSel) {
    this.selectedNodeId = d.id

    // Reset all
    nodeSel.select('.node-circle')
      .attr('r', n => n.size)
      .attr('filter', 'url(#soft-glow)')
    nodeSel.select('.node-label').attr('fill', '#94a3b8')

    // Highlight selected
    nodeSel.filter(n => n.id === d.id).select('.node-circle')
      .attr('r', d.size * 1.3)
      .attr('filter', 'url(#glow)')
    nodeSel.filter(n => n.id === d.id).select('.node-label')
      .attr('fill', '#f0eeff')

    this._highlightConnected(d.id, nodeSel, edgeSel, true)
  }

  _highlightConnected(nodeId, nodeSel, edgeSel, persistent) {
    const connected = new Set([nodeId])
    edgeSel.each(d => {
      const src = typeof d.source === 'object' ? d.source.id : d.source
      const tgt = typeof d.target === 'object' ? d.target.id : d.target
      if (src === nodeId || tgt === nodeId) {
        connected.add(src)
        connected.add(tgt)
      }
    })

    nodeSel.select('.node-circle')
      .attr('fill-opacity', n => connected.has(n.id) ? 0.9 : 0.15)
      .attr('stroke-opacity', n => connected.has(n.id) ? 1 : 0.15)
    nodeSel.select('.node-label')
      .style('opacity', n => connected.has(n.id) ? 1 : 0.2)

    edgeSel
      .attr('stroke-opacity', d => {
        const src = typeof d.source === 'object' ? d.source.id : d.source
        const tgt = typeof d.target === 'object' ? d.target.id : d.target
        if (src === nodeId || tgt === nodeId) return 0.85
        return persistent ? 0.03 : 0.08
      })
      .attr('stroke-width', d => {
        const src = typeof d.source === 'object' ? d.source.id : d.source
        const tgt = typeof d.target === 'object' ? d.target.id : d.target
        if (src === nodeId || tgt === nodeId) return 2.5
        return 1
      })
  }

  _resetHighlight(nodeSel, edgeSel) {
    nodeSel.select('.node-circle').attr('fill-opacity', 0.85).attr('stroke-opacity', 1)
    nodeSel.select('.node-label').style('opacity', null)
    edgeSel
      .attr('stroke-opacity', d => d.type === 'sequential' ? 0.25 : 0.18)
      .attr('stroke-width', d => d.type === 'sequential' ? 1 : Math.min(d.weight * 0.6 + 0.4, 2.5))
  }

  _deselect() {
    this.selectedNodeId = null
    if (this._nodeSel && this._edgeSel) {
      this._nodeSel.select('.node-circle')
        .transition().duration(150)
        .attr('r', d => d.size)
        .attr('filter', 'url(#soft-glow)')
        .attr('fill-opacity', 0.85)
        .attr('stroke-opacity', 1)
      this._nodeSel.select('.node-label')
        .transition().duration(150)
        .attr('fill', '#94a3b8')
        .style('opacity', null)
      this._resetHighlight(this._nodeSel, this._edgeSel)
    }
    this.onDeselect && this.onDeselect()
  }

  focusNode(nodeId) {
    const node = this._nodes && this._nodes.find(n => n.id === nodeId)
    if (!node || node.x == null) return

    const scale = 1.5
    const tx = this.width / 2 - node.x * scale
    const ty = this.height / 2 - node.y * scale
    const transform = d3.zoomIdentity.translate(tx, ty).scale(scale)

    this.svg.transition().duration(500).call(this.zoomBehavior.transform, transform)
  }

  centerView() {
    const transform = d3.zoomIdentity.translate(this.width / 2, this.height / 2).scale(0.8)
      .translate(-this.width / 2, -this.height / 2)
    this.svg.transition().duration(500).call(this.zoomBehavior.transform, d3.zoomIdentity)
  }

  zoomBy(factor) {
    this.svg.transition().duration(250).call(this.zoomBehavior.scaleBy, factor)
  }

  highlightFile(filePath) {
    if (!this._nodeSel) return
    if (!filePath) { this._deselect(); return }
    this._nodeSel.select('.node-circle')
      .attr('fill-opacity', d => d.sourceFile === filePath ? 0.95 : 0.12)
      .attr('stroke-opacity', d => d.sourceFile === filePath ? 1 : 0.1)
    this._nodeSel.select('.node-label')
      .style('opacity', d => d.sourceFile === filePath ? 1 : 0.1)
  }
}

window.KnowledgeGraph = KnowledgeGraph
