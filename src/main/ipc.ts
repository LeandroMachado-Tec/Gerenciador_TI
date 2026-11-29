import { ipcMain, dialog, clipboard, BrowserWindow, app, shell } from "electron";
import { credObter, credRemover, credSalvar } from "./core/credentials";
import { validarCredencialAdm } from "./core/validation";
import { pingHost, resolveHost, obterInventarioRemoto } from "./core/net";
import {
  cancelarRustdesk,
  configurarRustdesk,
  consultarRustdeskRemoto,
  desinstalarRustdesk,
  instalarRustdesk,
  listarVersoesRustdesk,
  obterEstadoRustdesk,
  obterUltimaVersaoRepositorio,
  atualizarRepositorio,
  verificarConfiguracaoRustdesk
} from "./core/rustdesk";
import {
  scannerCancelar,
  scannerEmExecucao,
  scannerIniciar,
  ScannerOpcoes
} from "./core/scanner";
import { admExecutar, AdmOpcoes } from "./core/admLocal";
import {
  verificarTasy,
  instalarTasy,
  reinstalarTasy,
  desinstalarTasy,
  limparCacheTasy,
  obterUltimaVersaoTasy
} from "./core/tasy";
import { carregarUsuariosRemotos, reiniciarRemoto, resolverComplemento } from "./core/net";
import {
  detectarOutlook,
  enviarEmail,
  listarContatos,
  listarPadroes,
  pastaPadroes,
  registrarContatos,
  removerContato,
  removerPadrao,
  salvarPadrao,
  smtpObter,
  smtpSalvar,
  ConfigSmtp,
  DadosEmail,
  DadosPadrao
} from "./core/outlook";
import { criarEmissor, emitir } from "./core/events";
import {
  acessarPainel,
  atualizarInfosPaineis,
  cancelarAtualizacaoInfos,
  coletarInfos,
  configObter as paineisConfigObter,
  configSalvar as paineisConfigSalvar,
  garantirPasta as paineisGarantirPasta,
  listarLocais as paineisListarLocais,
  listarPaineis as paineisListar,
  listarSetores,
  pastaAtiva as paineisPastaAtiva,
  registrarLocal as paineisRegistrarLocal,
  removerLocal as paineisRemoverLocal,
  removerPainel as paineisRemover,
  salvarPainel as paineisSalvar,
  verificarDuplicidadePainel,
  Painel
} from "./core/paineis";
import {
  enviarPorGraph,
  graphConfigSalvar,
  graphConectar,
  graphDesconectar,
  graphStatus
} from "./core/graph";
import { verificarAtualizacao, instalarAtualizacao } from "./core/updater";
import { SCANNER_COLUNAS } from "../shared";
import fs from "fs";
import path from "path";

const SCANNER_COLUNAS_IDS = SCANNER_COLUNAS.map((c) => c.id);

const CONFIRM_CHANNEL = "evt:confirmar";
let pendenteConfirmacao: ((valor: boolean) => void) | null = null;

/** Confirmação estilizada exibida na interface (equivalente ao perguntar). */
function confirmar(titulo: string, mensagem: string): Promise<boolean> {
  return new Promise((resolve) => {
    pendenteConfirmacao = resolve;
    emitir(CONFIRM_CHANNEL, { titulo, mensagem });
  });
}

function caminhoColunas(): string {
  return path.join(app.getPath("userData"), "scanner_config.json");
}

function caminhoPreferencias(): string {
  return path.join(app.getPath("userData"), "preferencias.json");
}

export type TemaPreferido = "escuro" | "claro";

export function corFundo(tema: TemaPreferido): string {
  return tema === "claro" ? "#F1F5F9" : "#0B1220";
}

export function temaPreferido(): TemaPreferido {
  try {
    const obj = JSON.parse(fs.readFileSync(caminhoPreferencias(), "utf8"));
    return obj?.tema === "claro" ? "claro" : "escuro";
  } catch {
    return "escuro";
  }
}

export function registrarHandlers(): void {
  // ------------------------- Aplicação -------------------------
  ipcMain.handle("app:info", () => {
    const os = require("os") as typeof import("os");
    let ipLocal = "";
    for (const interfaces of Object.values(os.networkInterfaces())) {
      for (const iface of interfaces || []) {
        if (iface.family === "IPv4" && !iface.internal) {
          ipLocal = iface.address;
          break;
        }
      }
      if (ipLocal) break;
    }
    return {
      versao: app.getVersion(),
      userData: app.getPath("userData"),
      auditoria: path.join(app.getPath("userData"), "auditoria.log"),
      hostname: process.env.COMPUTERNAME || "",
      usuario: process.env.USERNAME || "",
      ipLocal
    };
  });

  ipcMain.handle("app:copia", (_e, texto: string) => {
    clipboard.writeText(String(texto || ""));
    return true;
  });

  // ------------------------- Preferências (tema) -------------------------
  ipcMain.handle("app:preferenciasObter", () => {
    try {
      const obj = JSON.parse(fs.readFileSync(caminhoPreferencias(), "utf8"));
      return { tema: obj?.tema === "claro" ? "claro" : "escuro" };
    } catch {
      return { tema: "escuro" as TemaPreferido };
    }
  });

  ipcMain.handle("app:preferenciasSalvar", (_e, prefs: { tema?: string }) => {
    const tema: TemaPreferido = prefs?.tema === "claro" ? "claro" : "escuro";
    try {
      fs.writeFileSync(caminhoPreferencias(), JSON.stringify({ tema }, null, 2), "utf8");
    } catch {
      /* ignora */
    }
    const janela = BrowserWindow.getAllWindows()[0];
    if (janela) janela.setBackgroundColor(corFundo(tema));
    return { tema };
  });

  ipcMain.handle("app:confirmar-resposta", (_e, valor: boolean) => {
    if (pendenteConfirmacao) {
      pendenteConfirmacao(valor);
      pendenteConfirmacao = null;
    }
    return true;
  });

  // ------------------------- Credenciais -------------------------
  ipcMain.handle("cred:obter", () => credObter());

  ipcMain.handle("cred:salvar", (_e, usuario: string, senha: string) => {
    credSalvar(String(usuario || ""), String(senha || ""));
    return true;
  });

  ipcMain.handle("cred:remover", () => {
    credRemover();
    return true;
  });

  ipcMain.handle("cred:validar", () => validarCredencialAdm());

  // ------------------------- Rede -------------------------
  ipcMain.handle("net:ping", (_e, host: string) => pingHost(String(host || "")));

  ipcMain.handle("net:resolver", (_e, valor: string) => resolveHost(String(valor || "")));

  ipcMain.handle("net:usuarios", async (_e, hostname: string) =>
    carregarUsuariosRemotos(String(hostname || ""), (t) =>
      emitir("evt:log", { escopo: "rustdesk", texto: t, ts: Date.now() })
    )
  );

  // ------------------------- RustDesk -------------------------
  ipcMain.handle("rustdesk:verificar", async (_e, hostname: string) => {
    const host = String(hostname || "");
    const emissor = criarEmissor("rustdesk");

    const cred = credObter();
    const semCredenciais = !cred.usuario || !cred.senha;

    if (semCredenciais) {
      emissor.log(
        "[ERRO] Credenciais administrativas não configuradas — a consulta remota exige usuário e senha (domínio padrão REDEDOR)."
      );
    }

    const estado = await obterEstadoRustdesk(host, emissor.log);
    const configurado = estado.IsInstalled ? await verificarConfiguracaoRustdesk(host) : false;
    return {
      instalado: estado.IsInstalled,
      caminho: estado.ExecutablePath
        ? `\\\\${host}\\c$\\${estado.ExecutablePath.replace(/^[A-Za-z]:\\/, "")}`
        : null,
      versao: estado.Version || "-",
      configurado,
      installType: estado.InstallType,
      productCode: estado.ProductCode,
      serviceExists: estado.ServiceExists,
      semCredenciais
    };
  });

  ipcMain.handle("rustdesk:consultar", async (_e, hostname: string) => {
    const emissor = criarEmissor("rustdesk");
    return consultarRustdeskRemoto(String(hostname || ""), emissor.log);
  });

  ipcMain.handle("net:inventario", (_e, host: string) => obterInventarioRemoto(String(host || "")));

  ipcMain.handle("rustdesk:configurar", async (_e, payload: { hostname: string; senha: string }) => {
    const emissor = criarEmissor("rustdesk");
    return configurarRustdesk(
      String(payload.hostname || ""),
      String(payload.senha || ""),
      emissor.log,
      emissor.progresso
    );
  });

  ipcMain.handle(
    "rustdesk:instalar",
    async (_e, payload: { hostname: string; versao?: string }) => {
      const emissor = criarEmissor("rustdesk");
      return instalarRustdesk(
        String(payload.hostname || ""),
        confirmar,
        emissor.log,
        emissor.progresso,
        {
          versao: payload.versao ? String(payload.versao) : undefined
        }
      );
    }
  );

  ipcMain.handle("rustdesk:desinstalar", async (_e, payload: { hostname: string }) => {
    const emissor = criarEmissor("rustdesk");
    return desinstalarRustdesk(String(payload.hostname || ""), emissor.log, emissor.progresso);
  });

  ipcMain.handle("rustdesk:cancelar", () => cancelarRustdesk());

  ipcMain.handle("rustdesk:versaoRepositorio", () => obterUltimaVersaoRepositorio());

  ipcMain.handle("rustdesk:versoesRepositorio", () => listarVersoesRustdesk());

  ipcMain.handle("rustdesk:atualizarRepositorio", async () => {
    const emissor = criarEmissor("rustdesk");
    await atualizarRepositorio(emissor.log);
    return true;
  });

  // ------------------------- IP Scanner -------------------------
  ipcMain.handle("scanner:iniciar", async (_e, opcoes: ScannerOpcoes) => {
    if (scannerEmExecucao()) return false;
    void scannerIniciar(opcoes, () => undefined);
    return true;
  });

  ipcMain.handle("scanner:cancelar", () => {
    scannerCancelar();
    return true;
  });

  ipcMain.handle("scanner:colunasObter", () => {
    // Padrão 1.0.15: somente as colunas obrigatórias (IP e Hostname)
    const padrao = ["ip", "hostname"];
    try {
      const conteudo = JSON.parse(fs.readFileSync(caminhoColunas(), "utf8"));
      // Formato novo (1.0.15+): { formato: 2, colunas: [...] }
      if (conteudo && typeof conteudo === "object" && conteudo.formato === 2) {
        const salvas: string[] = Array.isArray(conteudo.colunas) ? conteudo.colunas : [];
        const filtradas = salvas.filter((c: string) => SCANNER_COLUNAS_IDS.includes(c));
        for (const obrigatoria of padrao) {
          if (!filtradas.includes(obrigatoria)) filtradas.push(obrigatoria);
        }
        return filtradas;
      }
    } catch {
      /* usa padrão */
    }
    return padrao;
  });

  ipcMain.handle("scanner:colunasSalvar", (_e, colunas: string[]) => {
    try {
      const filtradas = colunas.filter((c: string) => SCANNER_COLUNAS_IDS.includes(c));
      for (const obrigatoria of ["ip", "hostname"]) {
        if (!filtradas.includes(obrigatoria)) filtradas.push(obrigatoria);
      }
      fs.writeFileSync(
        caminhoColunas(),
        JSON.stringify({ formato: 2, colunas: filtradas }),
        "utf8"
      );
    } catch {
      /* ignora */
    }
    return true;
  });

  // ------------------------- ADM Local -------------------------
  let canceladoAdm = false;

  ipcMain.handle("adm:executar", async (_e, opcoes: AdmOpcoes) => {
    canceladoAdm = false;
    const ctx = {
      linha: (texto: string) => emitir("evt:adm:linha", { texto }),
      cancelado: () => canceladoAdm
    };

    const resultado = await admExecutar(opcoes, ctx);
    emitir("evt:adm:finalizado", resultado);
    return resultado;
  });

  ipcMain.handle("adm:cancelar", () => {
    canceladoAdm = true;
    return true;
  });

  // ------------------------- Tasy Manager -------------------------
  const logTasy = (texto: string) => emitir("evt:tasy:linha", { texto });
  const progressoTasy = (fracao: number, texto?: string) =>
    emitir("evt:tasy:progresso", { fracao, texto });

  ipcMain.handle("tasy:verificar", async (_e, hostname: string) =>
    verificarTasy(String(hostname || ""), logTasy)
  );

  ipcMain.handle("tasy:instalar", async (_e, hostname: string) =>
    instalarTasy(String(hostname || ""), logTasy, progressoTasy)
  );

  ipcMain.handle("tasy:reinstalar", async (_e, hostname: string) =>
    reinstalarTasy(String(hostname || ""), logTasy, progressoTasy)
  );

  ipcMain.handle("tasy:desinstalar", async (_e, hostname: string) =>
    desinstalarTasy(String(hostname || ""), logTasy, progressoTasy)
  );

  ipcMain.handle("tasy:limparCache", async (_e, hostname: string) =>
    limparCacheTasy(String(hostname || ""), logTasy, progressoTasy)
  );

  ipcMain.handle("tasy:versaoRepositorio", () => obterUltimaVersaoTasy());

  // ------------------------- Outlook -------------------------
  const logOutlook = (texto: string) => emitir("evt:outlook:linha", { texto });

  ipcMain.handle("outlook:detectar", () => detectarOutlook());

  ipcMain.handle("outlook:pastaPadroes", () => pastaPadroes());

  ipcMain.handle("outlook:padroesListar", () => listarPadroes());

  ipcMain.handle("outlook:padroesSalvar", (_e, dados: DadosPadrao) => salvarPadrao(dados));

  ipcMain.handle("outlook:padroesRemover", (_e, arquivo: string) => removerPadrao(arquivo));

  ipcMain.handle("outlook:contatosObter", () => listarContatos());

  ipcMain.handle("outlook:contatosRegistrar", (_e, dados: { para?: string; cc?: string }) =>
    registrarContatos(String(dados?.para || ""), String(dados?.cc || ""))
  );

  ipcMain.handle("outlook:contatosRemover", (_e, tipo: string, email: string) =>
    removerContato(tipo === "cc" ? "cc" : "para", String(email || ""))
  );

  ipcMain.handle("outlook:smtpObter", () => smtpObter());

  ipcMain.handle("outlook:smtpSalvar", (_e, config: ConfigSmtp) => {
    return smtpSalvar(config);
  });

  ipcMain.handle("outlook:anexosSelecionar", async () => {
    const janela = BrowserWindow.getFocusedWindow();
    const resultado = janela
      ? await dialog.showOpenDialog(janela, {
          title: "Selecionar anexos",
          properties: ["openFile", "multiSelections"]
        })
      : await dialog.showOpenDialog({
          title: "Selecionar anexos",
          properties: ["openFile", "multiSelections"]
        });
    if (resultado.canceled) return [];
    return resultado.filePaths;
  });

  ipcMain.handle("outlook:enviar", (_e, dados: DadosEmail) => enviarEmail(dados, logOutlook));

  // ------------------------- Microsoft 365 / Graph -------------------------
  ipcMain.handle("outlook:graphStatus", () => graphStatus());

  ipcMain.handle("outlook:graphConfigSalvar", (_e, clientId: string) =>
    graphConfigSalvar(String(clientId || ""))
  );

  ipcMain.handle("outlook:graphConectar", async (_e, clientId: string) => {
    const id = String(clientId || "").trim();
    const atual = graphStatus();
    const effective = id || atual.clientId;
    if (!effective) throw new Error("Informe o Client ID do aplicativo do Entra ID.");
    graphConfigSalvar(effective);
    return graphConectar(effective, logOutlook);
  });

  ipcMain.handle("outlook:graphDesconectar", () => graphDesconectar());

  ipcMain.handle("outlook:abrirExterno", async (_e, url: string) => {
    const alvo = String(url || "");
    if (!/^(https:\/\/|ms-settings:)/i.test(alvo)) return false;
    await shell.openExternal(alvo);
    return true;
  });

  // ------------------------- Gerenciador de Painéis -------------------------
  ipcMain.handle("paineis:configObter", () => paineisConfigObter());

  ipcMain.handle("paineis:configSalvar", (_e, config: { modo?: string; pastaRede?: string; diretorioLocal?: string }) =>
    paineisConfigSalvar({
      modo: config?.modo === "local" ? "local" : config?.modo === "rede" ? "rede" : undefined,
      pastaRede: config?.pastaRede,
      diretorioLocal: config?.diretorioLocal
    })
  );

  ipcMain.handle("paineis:pastaAtiva", () => paineisPastaAtiva());

  ipcMain.handle("paineis:escolherDiretorio", async () => {
    const janela = BrowserWindow.getFocusedWindow();
    const resultado = janela
      ? await dialog.showOpenDialog(janela, {
          title: "Escolher diretório dos painéis",
          properties: ["openDirectory", "createDirectory"]
        })
      : await dialog.showOpenDialog({
          title: "Escolher diretório dos painéis",
          properties: ["openDirectory", "createDirectory"]
        });
    if (resultado.canceled || !resultado.filePaths.length) return "";
    return resultado.filePaths[0];
  });

  ipcMain.handle("paineis:locaisListar", async () => {
    paineisGarantirPasta();
    return paineisListarLocais();
  });

  ipcMain.handle("paineis:locaisRegistrar", (_e, nome: string) => paineisRegistrarLocal(nome));

  ipcMain.handle("paineis:locaisRemover", (_e, nome: string) => paineisRemoverLocal(nome));

  ipcMain.handle("paineis:listar", async () => {
    paineisGarantirPasta();
    return paineisListar();
  });

  ipcMain.handle("paineis:salvar", (_e, painel: Painel) => paineisSalvar(painel));

  ipcMain.handle("paineis:remover", (_e, id: string) => paineisRemover(id));

  ipcMain.handle("paineis:coletarInfos", (_e, host: string) => coletarInfos(host));

  ipcMain.handle("paineis:setores", () => listarSetores());

  ipcMain.handle("paineis:resolver", (_e, host: string) => resolverComplemento(host));

  ipcMain.handle(
    "paineis:verificarDuplicidade",
    (_e, dados: { host: string; hostname?: string; ip?: string; ignorarId?: string }) =>
      verificarDuplicidadePainel(dados)
  );

  ipcMain.handle("paineis:acessar", (_e, painel: Painel) => acessarPainel(painel, logOutlook));

  let loteInfosEmAndamento = false;

  ipcMain.handle("paineis:atualizarInfos", (_e, idsAlvo?: string[]) => {
    if (loteInfosEmAndamento) {
      return { iniciado: false, motivo: "Já existe uma atualização de informações em andamento." };
    }
    loteInfosEmAndamento = true;
    emitir("evt:paineis:progressoInfos", { indice: 0, total: 0, host: "", nome: "", ok: true });

    void atualizarInfosPaineis(
      (p) => emitir("evt:paineis:progressoInfos", p),
      Array.isArray(idsAlvo) ? idsAlvo : undefined
    )
      .then((resultado) => {
        emitir("evt:paineis:progressoInfosFim", resultado);
      })
      .catch((erro) => {
        emitir("evt:paineis:progressoInfosFim", {
          total: 0,
          atualizados: 0,
          falhas: 0,
          cancelado: false,
          erro: erro instanceof Error ? erro.message : String(erro)
        });
      })
      .finally(() => {
        loteInfosEmAndamento = false;
      });

    return { iniciado: true, motivo: "" };
  });

  ipcMain.handle("paineis:atualizarInfosCancelar", () => {
    cancelarAtualizacaoInfos();
    return true;
  });

  ipcMain.handle("paineis:reiniciar", async (_e, host: string) => {
    const resultado = await reiniciarRemoto(String(host || ""));
    emitir("evt:log", {
      escopo: "paineis",
      texto: resultado.ok
        ? `[OK] Reinício do equipamento ${host} solicitado.`
        : `[ERRO] Falha ao reiniciar ${host}: ${resultado.mensagem}`,
      ts: Date.now()
    });
    return resultado;
  });

  // ------------------------- Atualização (pasta na rede) -------------------------
  ipcMain.handle("update:verificar", () => verificarAtualizacao());

  ipcMain.handle("update:instalar", async () => {
    const estado = await verificarAtualizacao();
    if (!estado.disponivel || !estado.arquivo) return false;
    return instalarAtualizacao(estado.arquivo, (p) => {
      emitir("evt:update:progresso", p);
      if (p.etapa === "copiando") {
        emitir("evt:update", { estado: "baixando", percentual: Math.round(p.percentual) });
      }
    });
  });

  // ------------------------- Diálogos nativos (fallback) -------------------------
  ipcMain.handle("dialog:mensagem", async (_e, opts: { titulo: string; mensagem: string; tipo?: "info" | "error" | "warning" }) => {
    const janela = BrowserWindow.getAllWindows()[0];
    if (janela) {
      await dialog.showMessageBox(janela, {
        type: opts.tipo || "info",
        title: opts.titulo,
        message: opts.mensagem,
        buttons: ["OK"]
      });
    }
    return true;
  });
}
