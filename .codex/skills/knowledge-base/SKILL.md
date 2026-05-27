---
name: knowledge-base
description: Install, run, maintain, and repair the local Obsidian-style knowledge-base graph app from choimin1243/knowledge-base. Use when working with this repository, HWP/HWPX/TXT/Markdown document scanning, file-watch updates, local RAG answers, graph search, Codex/MCP-style integration, or reinstalling the app after Windows formatting.
---

# Knowledge Base

## Quick Start

Use this skill for the `knowledge-base` repository. It is a local Node/Electron app that scans a target folder, extracts text from `.hwp`, `.hwpx`, `.txt`, `.md`, and `.markdown`, builds graph nodes, and answers questions from document evidence.

From a fresh clone:

```powershell
npm install
npm start
```

Open `http://127.0.0.1:3737/`.

## Configuration

The app reads `config.json` when present:

```json
{
  "folder": "C:\\Users\\choi2\\OneDrive\\Desktop\\새 폴더"
}
```

If `config.json` is missing, create it or use the in-app folder picker. Do not commit private local `config.json` unless the user explicitly wants a machine-specific config.

## Verification

After install or repair, verify these endpoints:

```powershell
Invoke-RestMethod http://127.0.0.1:3737/api/config
Invoke-RestMethod http://127.0.0.1:3737/api/graph
```

Expected:
- `/api/graph` includes `.hwp`, `.hwpx`, `.txt`, `.md`, and `.markdown` files from the configured folder.
- HWP nodes contain extracted document text, not only file paths.
- New or changed files are reflected after the watcher rescans or after page reload.

## RAG Answers

The `/api/ask` route should:
- Search documents first.
- Select the most relevant document or section.
- Avoid mixing unrelated documents into one answer.
- Return `문서에서 관련 내용을 찾을 수 없습니다.` when no document evidence exists.
- With `ANTHROPIC_API_KEY`, send only retrieved evidence to the model.
- Without an API key, return a concise local evidence-based answer.

Useful checks:

```powershell
$body = @{ question = '최연준 경력 알려줘' } | ConvertTo-Json
Invoke-RestMethod http://127.0.0.1:3737/api/ask -Method Post -ContentType 'application/json; charset=utf-8' -Body $body

$body = @{ question = '화성 이주 비용 알려줘' } | ConvertTo-Json
Invoke-RestMethod http://127.0.0.1:3737/api/ask -Method Post -ContentType 'application/json; charset=utf-8' -Body $body
```

## Troubleshooting

If updates do not appear:
- Check which process owns port `3737`.
- Stop the stale server and restart from this repo.
- Confirm `config.json` points to the intended folder.
- Confirm `src/fileScanner.js` includes the file extension.
- Confirm parsers in `src/fileParser.js`, `src/hwpParser.js`, and `src/hwpxParser.js` return content.

PowerShell process check:

```powershell
Get-NetTCPConnection -LocalPort 3737 -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*server.js*' }
```

Restart:

```powershell
Get-NetTCPConnection -LocalPort 3737 -ErrorAction SilentlyContinue |
  Where-Object State -eq Listen |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }

Start-Process -WindowStyle Hidden -FilePath node -ArgumentList server.js -WorkingDirectory (Get-Location)
```
