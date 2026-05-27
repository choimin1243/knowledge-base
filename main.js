const { app, BrowserWindow, ipcMain, shell } = require('electron')
const path = require('path')
const fs = require('fs')

const TARGET_FOLDER = path.join('C:', 'Users', 'choi2', 'OneDrive', 'Desktop', '새 폴더')

let mainWindow
let watcher

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    },
    frame: false,
    backgroundColor: '#0f0f1a',
    show: false,
    titleBarStyle: 'hidden'
  })

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'))

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  setupWatcher()
}

function setupWatcher() {
  if (!fs.existsSync(TARGET_FOLDER)) return

  try {
    const chokidar = require('chokidar')
    watcher = chokidar.watch(TARGET_FOLDER, {
      ignored: /(^|[\/\\])\../,
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 600 }
    })

    const rescan = debounce(async () => {
      try {
        const { scanAndBuild } = require('./src/knowledgeBuilder')
        const data = await scanAndBuild(TARGET_FOLDER)
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('graph-updated', data)
          mainWindow.webContents.send('show-toast', '지식베이스가 업데이트되었어요 ✨')
        }
      } catch (e) {
        console.error('Rescan error:', e)
      }
    }, 1200)

    watcher.on('add', rescan)
    watcher.on('change', rescan)
    watcher.on('unlink', rescan)
  } catch (e) {
    console.warn('File watcher setup failed:', e.message)
  }
}

function debounce(fn, delay) {
  let timer
  return (...args) => {
    clearTimeout(timer)
    timer = setTimeout(() => fn(...args), delay)
  }
}

app.whenReady().then(createWindow)

app.on('window-all-closed', () => {
  if (watcher) watcher.close()
  if (process.platform !== 'darwin') app.quit()
})

ipcMain.handle('get-graph-data', async () => {
  const { scanAndBuild } = require('./src/knowledgeBuilder')
  return await scanAndBuild(TARGET_FOLDER)
})

ipcMain.handle('open-file', async (_, filePath) => {
  return await shell.openPath(filePath)
})

ipcMain.handle('reveal-file', async (_, filePath) => {
  shell.showItemInFolder(filePath)
})

ipcMain.on('window-minimize', () => mainWindow?.minimize())
ipcMain.on('window-maximize', () => {
  if (mainWindow?.isMaximized()) mainWindow.unmaximize()
  else mainWindow?.maximize()
})
ipcMain.on('window-close', () => mainWindow?.close())
