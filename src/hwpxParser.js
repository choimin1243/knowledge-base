const AdmZip = require('adm-zip')
const path = require('path')

function parseHwpx(filePath) {
  try {
    const zip = new AdmZip(filePath)

    // 가장 쉬운 방법: 미리보기 텍스트 파일 사용
    const prvEntry = zip.getEntry('Preview/PrvText.txt')
    if (prvEntry) {
      const raw = prvEntry.getData().toString('utf-8')
      return cleanHwpxPreviewText(raw)
    }

    // 없으면 section XML에서 추출
    const entries = zip.getEntries()
    const sectionEntries = entries
      .filter(e => /^Contents\/section\d+\.xml$/i.test(e.entryName))
      .sort((a, b) => a.entryName.localeCompare(b.entryName))

    if (!sectionEntries.length) return null

    const texts = sectionEntries.map(entry => {
      const xml = entry.getData().toString('utf-8')
      return extractTextFromXml(xml)
    })
    const result = texts.join('\n\n').trim()
    return result || null
  } catch (e) {
    console.error(`hwpx parse error [${path.basename(filePath)}]:`, e.message)
    return null
  }
}

function cleanHwpxPreviewText(raw) {
  return raw
    // 표 셀 구분자 <...> 처리: 내용 있는 건 공백으로, 빈 건 제거
    .replace(/<([^>]+)>/g, (_, inner) => inner.trim() ? inner.trim() + ' ' : '')
    // 여러 공백 -> 단일 공백
    .replace(/[ \t]+/g, ' ')
    // 각 줄 정리
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0)
    .join('\n')
    .trim()
}

function extractTextFromXml(xml) {
  const paras = []
  const paraReg = /<hp:p[\s>][\s\S]*?<\/hp:p>/g
  let m
  while ((m = paraReg.exec(xml)) !== null) {
    const runs = []
    const runReg = /<hp:t[^>]*>([\s\S]*?)<\/hp:t>/g
    let rm
    while ((rm = runReg.exec(m[0])) !== null) {
      const t = rm[1]
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>').replace(/&quot;/g, '"')
        .replace(/<[^>]+>/g, '')
      if (t) runs.push(t)
    }
    const line = runs.join('').trim()
    if (line) paras.push(line)
  }
  return paras.join('\n')
}

module.exports = { parseHwpx }
