import { app, BrowserWindow, screen, shell } from "electron";
import { join } from "path";
import { corFundo, registrarHandlers, temaPreferido } from "./ipc";
import { emitir } from "./core/events";

/**
 * Calcula o tamanho da janela conforme a tela disponível (área de trabalho),
 * para que o app nunca ultrapasse a resolução do monitor.
 */
function dimensoesJanela(): { width: number; height: number; x: number; y: number } {
  const area = screen.getPrimaryDisplay().workArea;
  const largura = Math.max(1024, Math.min(1440, Math.round(area.width * 0.94)));
  const altura = Math.max(680, Math.min(940, Math.round(area.height * 0.92)));
  return {
    width: largura,
    height: altura,
    x: Math.round(area.x + (area.width - largura) / 2),
    y: Math.round(area.y + (area.height - altura) / 2)
  };
}

function criarJanela(): BrowserWindow {
  const medidas = dimensoesJanela();
  const area = screen.getPrimaryDisplay().workArea;

  const janela = new BrowserWindow({
    width: medidas.width,
    height: medidas.height,
    x: medidas.x,
    y: medidas.y,
    minWidth: Math.min(900, area.width),
    minHeight: Math.min(620, area.height),
    show: false,
    backgroundColor: corFundo(temaPreferido()),
    title: "Gerenciador TI — by Machado_Scripts",
    autoHideMenuBar: true,
    icon: join(__dirname, "../../resources/icon.ico"),
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });

  janela.once("ready-to-show", () => {
    janela.show();
  });

  janela.webContents.setWindowOpenHandler((detalhes) => {
    void shell.openExternal(detalhes.url);
    return { action: "deny" };
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void janela.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void janela.loadFile(join(__dirname, "../renderer/index.html"));
  }

  return janela;
}

const travaInstanciaUnica = app.requestSingleInstanceLock();

if (!travaInstanciaUnica) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [janela] = BrowserWindow.getAllWindows();
    if (janela) {
      if (janela.isMinimized()) janela.restore();
      janela.focus();
    }
  });

  app.whenReady().then(() => {
    registrarHandlers();
    criarJanela();
    configurarAtualizacaoAutomatica();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) criarJanela();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}

/**
 * Atualização automática (electron-updater).
 * Configure a URL de publicação em package.json -> build.publish.
 * Enquanto nenhuma URL real estiver configurada, os erros são
 * silenciosos e registrados apenas no log da interface.
 */
function configurarAtualizacaoAutomatica(): void {
  if (!app.isPackaged) return;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { autoUpdater } = require("electron-updater");
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on("checking-for-update", () => {
      emitir("evt:update", { estado: "verificando" });
    });
    autoUpdater.on("update-available", (info: { version: string }) => {
      emitir("evt:update", { estado: "disponivel", versao: info.version });
    });
    autoUpdater.on("update-not-available", () => {
      emitir("evt:update", { estado: "atualizado" });
    });
    autoUpdater.on("download-progress", (progresso: { percent: number }) => {
      emitir("evt:update", { estado: "baixando", percentual: Math.round(progresso.percent) });
    });
    autoUpdater.on("update-downloaded", (info: { version: string }) => {
      emitir("evt:update", { estado: "baixado", versao: info.version });
    });
    autoUpdater.on("error", (erro: Error) => {
      emitir("evt:update", { estado: "erro", mensagem: String(erro?.message || erro) });
    });

    setTimeout(() => {
      autoUpdater.checkForUpdatesAndNotify().catch(() => undefined);
    }, 5000);

    // Canal para verificação manual (botão "Verificar atualizações")
    const { ipcMain } = require("electron");
    ipcMain.handle("app:atualizacaoVerificar", async () => {
      try {
        await autoUpdater.checkForUpdatesAndNotify();
        return true;
      } catch (erro) {
        return String(erro instanceof Error ? erro.message : erro);
      }
    });
    ipcMain.handle("app:atualizacaoInstalar", () => {
      autoUpdater.quitAndInstall();
    });
  } catch {
    /* electron-updater indisponível */
  }
}
