import path from "node:path";

import { app, BrowserWindow, shell } from "electron";

import { initializeDatabase } from "./db/database";
import { registerHandlers } from "./ipc-main-listeners";

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 960,
    minWidth: 920,
    minHeight: 680,
    backgroundColor: "#f4f5f4",
    title: "Our Future",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) void mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  else void mainWindow.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  mainWindow.on("closed", () => { mainWindow = null; });
}

void app.whenReady().then(async () => {
  console.info("[startup] Electron is ready at", app.getPath("userData"));
  await initializeDatabase();
  console.info("[startup] sql.js database initialized");
  registerHandlers();
  createWindow();
  console.info("[startup] Main window created");
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch((error: unknown) => {
  console.error("Failed to initialize Our Future.", error);
  app.quit();
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
