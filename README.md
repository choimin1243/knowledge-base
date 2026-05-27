# Knowledge Base

Local Obsidian-style knowledge graph for school documents. It scans a folder, extracts text from HWP/HWPX/text/Markdown files, shows a graph, opens source files, and answers questions from document evidence.

## Fresh Install After Formatting

1. Install [Node.js](https://nodejs.org/) 18 or newer.
2. Clone this repository.

```powershell
git clone https://github.com/choimin1243/knowledge-base.git
cd knowledge-base
npm install
npm start
```

3. Open `http://127.0.0.1:3737/`.
4. In the app, choose the folder to scan. Or create `config.json`:

```json
{
  "folder": "C:\\Users\\choi2\\OneDrive\\Desktop\\새 폴더"
}
```

## Supported Files

- `.hwp`
- `.hwpx`
- `.txt`
- `.md`
- `.markdown`

HWP text is extracted through `src/hwpParser.js`; HWPX text is extracted through `src/hwpxParser.js`.

## AI / RAG Search

The `/api/ask` endpoint searches documents first, uses only relevant evidence, and returns:

```text
문서에서 관련 내용을 찾을 수 없습니다.
```

when no document evidence exists.

For generated AI answers, set `ANTHROPIC_API_KEY` before starting the server:

```powershell
$env:ANTHROPIC_API_KEY="your_key_here"
npm start
```

Without an API key, the app still returns concise local evidence-based answers.

## Codex Skill

This repository includes a Codex skill at:

```text
.codex/skills/knowledge-base/SKILL.md
```

After formatting, clone the repo and copy or symlink `.codex/skills/knowledge-base` into your Codex skills folder if needed.

## Useful Checks

```powershell
Invoke-RestMethod http://127.0.0.1:3737/api/config
Invoke-RestMethod http://127.0.0.1:3737/api/graph
```

If port `3737` is occupied by an old server:

```powershell
Get-NetTCPConnection -LocalPort 3737 -ErrorAction SilentlyContinue |
  Where-Object State -eq Listen |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```
