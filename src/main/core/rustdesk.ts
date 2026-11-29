import fsp from "fs/promises";
import fs from "fs";
import path from "path";
import { credObter } from "./credentials";
import { runCmd, runExe, sleep } from "./exec";
import {
  autenticarCompartilhamento,
  caminhoExiste,
  carregarUsuariosRemotos,
  conectarIpc,
  desconectarCompartilhamento,
  desconectarIpc,
  lerArquivoCp850,
  obterVersaoArquivo,
  servicoRustdeskExiste,
  normalizarUsuarioDominio
} from "./net";
import { logAuditoria } from "./events";
import { REPO_RUSTDESK, RUSTDESK_KEY, SERVER_IP } from "../../shared";

export interface Emissor {
  log(texto: string): void;
  progresso(fracao: number, texto?: string): void;
}

export interface ResumoConfiguracao {
  hostname: string;
  total: number;
  sucesso: number;
  falha: number;
  senha: string;
  servidor: string;
}

export interface ResultadoConfiguracao {
  erro: "nao-instalado" | "sem-usuarios" | "sem-credenciais" | null;
  resumo: ResumoConfiguracao | null;
}

/** Canal remoto usado para executar um comando na máquina alvo. */
export type CanalRemoto = "schtasks" | "wmi" | "wsman" | "wmic";

/** Tipo do instalador do RustDesk. */
export type TipoInstalador = "EXE" | "MSI";

/** Instalador disponível no repositório de rede. */
export interface InstaladorRustdesk {
  versao: string;
  tipo: TipoInstalador;
  nome: string;
  caminho: string;
  tamanho: number;
}

/** Versão disponível no repositório de rede. */
export interface VersaoRustdesk {
  versao: string;
  tipos: TipoInstalador[];
}

/** Estado consolidado do RustDesk na máquina alvo. */
export interface EstadoRustdesk {
  IsInstalled: boolean;
  Version: string;
  ServiceExists: boolean;
  ExecutableExists: boolean;
  InstallType: TipoInstalador | "NAO_ENCONTRADO";
  ExecutablePath: string;
  InstallLocation: string;
  UninstallString: string;
  QuietUninstallString: string;
  ProductCode: string;
  RegistryPresent: boolean;
  MsiProductRegistryPresent: boolean;
  ExecutableRegistryPresent: boolean;
  /** Indica que a coleta remota falhou (não significa ausência do RustDesk). */
  ColetaFalhou: boolean;
}

/** Resultado da sondagem automática do destino. */
export interface ConsultaRustdesk {
  sucesso: boolean;
  semCredenciais: boolean;
  acessoCompartilhamento: boolean;
  instalado: boolean;
  versao: string;
  erro: string | null;
}

export interface OpcoesInstalacao {
  versao?: string;
  tipo?: TipoInstalador;
}

const ESTADO_INICIAL: EstadoRustdesk = {
  IsInstalled: false,
  Version: "",
  ServiceExists: false,
  ExecutableExists: false,
  InstallType: "NAO_ENCONTRADO",
  ExecutablePath: "",
  InstallLocation: "",
  UninstallString: "",
  QuietUninstallString: "",
  ProductCode: "",
  RegistryPresent: false,
  MsiProductRegistryPresent: false,
  ExecutableRegistryPresent: false,
  ColetaFalhou: false
};

/** Destinos que recusam a criação de tarefas agendadas remotas. */
const destinosSemTarefaAgendada = new Set<string>();

/** Cache de estado por destino (chave: host|caminhoDoExecutavel|dataDeModificacao). */
const cacheEstado = new Map<string, { estado: EstadoRustdesk; dataArquivo: number }>();

/** Sinal de cancelamento da operação em andamento. */
let operacaoCancelada = false;

function defaultToml(): string {
  return "[options]\nview_style = 'adaptive'\n";
}

function tomlConfig(): string {
  return (
    `\nrendezvous_server = '${SERVER_IP}:21116'\n` +
    `nat_type = 1\n` +
    `serial = 0\n\n` +
    `[options]\n` +
    `allow-remote-config-modification = 'Y'\n` +
    `relay-server = '${SERVER_IP}'\n` +
    `allow-auto-update = 'N'\n` +
    `key = '${RUSTDESK_KEY}'\n` +
    `custom-rendezvous-server = '${SERVER_IP}'\n` +
    `verification-method = 'use-permanent-password'\n` +
    `direct-server = 'Y'\n` +
    `direct-access-port = '21118'\n` +
    `enable-rdp = 'Y'\n`
  );
}

// ------------------------------------------------------------------ //
// Versões
// ------------------------------------------------------------------ //

/** Extrai os segmentos numéricos de um nome de arquivo (1.5.3+68 -> [1,5,3]). */
export function extrairVersao(nome: string): number[] {
  const m = nome.match(/(\d+(?:\.\d+)+)/);
  if (!m) return [0];
  return m[1].split(".").map((n) => parseInt(n, 10));
}

function compararVersoes(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

/** Versão-base (3 primeiros segmentos) de uma string de versão. */
export function versaoBase(versao: string): number[] {
  const m = String(versao || "").match(/(\d+(?:\.\d+){0,2})/);
  if (!m) return [0];
  const partes = m[1].split(".").map((n) => parseInt(n, 10));
  while (partes.length < 3) partes.push(0);
  return partes.slice(0, 3);
}

/** Compara a versão instalada com a esperada (ignora sufixo de build). */
export function versaoCoincide(esperada: string, instalada: string): boolean {
  const alvo = versaoBase(esperada);
  const atual = versaoBase(instalada);
  if (!alvo[0]) return true;
  return alvo[0] === atual[0] && alvo[1] === atual[1] && alvo[2] === atual[2];
}

/** Compara duas versões: -1 quando a primeira é menor, 0 igual, 1 maior. */
export function compararVersoesTexto(a: string, b: string): number {
  return compararVersoes(versaoBase(a), versaoBase(b));
}

// ------------------------------------------------------------------ //
// Repositório de instaladores (rede)
// ------------------------------------------------------------------ //

function ehInstalador(nome: string): TipoInstalador | null {
  const base = nome.toLowerCase();
  if (!base.startsWith("rustdesk")) return null;
  if (base.endsWith(".exe")) return "EXE";
  if (base.endsWith(".msi")) return "MSI";
  return null;
}

/**
 * Lista os instaladores disponíveis no repositório de rede.
 * Aceita o layout por versão (Rustdesk\<versão>\rustdesk-<versão>-x86_64.exe)
 * e o layout antigo (arquivo diretamente na raiz do repositório).
 */
export async function listarInstaladoresRustdesk(
  log?: (t: string) => void
): Promise<InstaladorRustdesk[]> {
  const instaladores: InstaladorRustdesk[] = [];

  let entradas: fs.Dirent[] = [];
  try {
    entradas = await fsp.readdir(REPO_RUSTDESK, { withFileTypes: true });
  } catch (erro) {
    if (log) log(`[ERRO] Repositório: ${erro instanceof Error ? erro.message : String(erro)}`);
    return instaladores;
  }

  const adicionar = async (
    caminho: string,
    nome: string,
    versaoPasta: string | null
  ): Promise<void> => {
    const tipo = ehInstalador(nome);
    if (!tipo) return;
    const m = nome.match(/(\d+(?:\.\d+)+)/);
    const versao = versaoPasta || (m ? m[1] : "");
    if (!versao) return;
    let tamanho = 0;
    try {
      tamanho = (await fsp.stat(caminho)).size;
    } catch {
      tamanho = 0;
    }
    instaladores.push({ versao, tipo, nome, caminho, tamanho });
  };

  for (const entrada of entradas) {
    if (entrada.isFile()) {
      await adicionar(path.join(REPO_RUSTDESK, entrada.name), entrada.name, null);
      continue;
    }

    if (!entrada.isDirectory()) continue;
    if (!/^\d+(\.\d+)*$/.test(entrada.name)) continue;

    const pasta = path.join(REPO_RUSTDESK, entrada.name);
    let arquivos: string[] = [];
    try {
      arquivos = await fsp.readdir(pasta);
    } catch {
      continue;
    }

    for (const arquivo of arquivos) {
      await adicionar(path.join(pasta, arquivo), arquivo, entrada.name);
    }
  }

  instaladores.sort(
    (a, b) => compararVersoes(extrairVersao(b.versao), extrairVersao(a.versao)) || a.tipo.localeCompare(b.tipo)
  );

  return instaladores;
}

/** Versões disponíveis no repositório (da mais nova para a mais antiga). */
export async function listarVersoesRustdesk(log?: (t: string) => void): Promise<VersaoRustdesk[]> {
  const instaladores = await listarInstaladoresRustdesk(log);
  const mapa = new Map<string, TipoInstalador[]>();

  for (const instalador of instaladores) {
    const tipos = mapa.get(instalador.versao) || [];
    if (!tipos.includes(instalador.tipo)) tipos.push(instalador.tipo);
    mapa.set(instalador.versao, tipos);
  }

  return [...mapa.entries()]
    .map(([versao, tipos]) => ({ versao, tipos }))
    .sort((a, b) => compararVersoes(extrairVersao(b.versao), extrairVersao(a.versao)));
}

/** Versão mais recente disponível no repositório de rede. */
export async function obterUltimaVersaoRepositorio(log?: (t: string) => void): Promise<string | null> {
  const versoes = await listarVersoesRustdesk(log);
  return versoes.length ? versoes[0].versao : null;
}

/**
 * Localiza o instalador de uma versão (padrão: a mais recente do repositório).
 * O tipo preferred define a preferência entre EXE e MSI.
 */
export async function localizarInstalador(
  log: (t: string) => void,
  versao?: string,
  tipo?: TipoInstalador
): Promise<InstaladorRustdesk | null> {
  const instaladores = await listarInstaladoresRustdesk(log);

  if (!instaladores.length) {
    log("[ERRO] Nenhum instalador encontrado no repositório de rede.");
    return null;
  }

  const alvo = versao
    ? instaladores.filter((i) => versaoCoincide(i.versao, versao))
    : instaladores;

  if (!alvo.length) {
    log(`[ERRO] Nenhum instalador encontrado para a versão ${versao}.`);
    return null;
  }

  const escolhido =
    (tipo ? alvo.find((i) => i.tipo === tipo) : undefined) ||
    alvo.find((i) => i.tipo === "EXE") ||
    alvo[0];

  log(
    `[REPOSITORIO] Versão ${escolhido.versao} (${escolhido.tipo}) — ${escolhido.nome}`
  );

  return escolhido;
}

/**
 * Atualiza o repositório de rede: baixa a última release oficial do GitHub
 * (EXE e MSI) para a pasta da versão e mantém as versões anteriores.
 */
export async function atualizarRepositorio(log: (t: string) => void): Promise<void> {
  try {
    log("Atualizando repositório RustDesk...");

    await fsp.mkdir(REPO_RUSTDESK, { recursive: true });

    const url = "https://api.github.com/repos/rustdesk/rustdesk/releases";
    const resposta = await fetch(url, { signal: AbortSignal.timeout(30000) });
    const releases = (await resposta.json()) as Array<{
      prerelease: boolean;
      tag_name: string;
      assets: Array<{ name: string; browser_download_url: string }>;
    }>;

    const release = releases.find((r) => !r.prerelease);

    if (!release) {
      log("[ERRO] Nenhuma release encontrada.");
      return;
    }

    const mVersao = release.tag_name.match(/(\d+(?:\.\d+)+)/);
    const versao = mVersao ? mVersao[1] : release.tag_name.replace(/^v/, "");
    const pastaVersao = path.join(REPO_RUSTDESK, versao);

    let baixados = 0;

    for (const asset of release.assets) {
      const nome = asset.name.toLowerCase();
      if (!nome.startsWith("rustdesk")) continue;
      if (!nome.includes("x86_64") || nome.includes("arm")) continue;
      if (!nome.endsWith(".exe") && !nome.endsWith(".msi")) continue;

      const destino = path.join(pastaVersao, asset.name);

      if (fs.existsSync(destino)) {
        log(`Versão já existe: ${asset.name}`);
        baixados++;
        continue;
      }

      log(`Baixando ${asset.name}...`);

      const download = await fetch(asset.browser_download_url, {
        signal: AbortSignal.timeout(600000)
      });
      if (!download.ok || !download.body) {
        log(`[ERRO] Falha no download: HTTP ${download.status}`);
        continue;
      }

      await fsp.mkdir(pastaVersao, { recursive: true });
      const buffer = Buffer.from(await download.arrayBuffer());
      await fsp.writeFile(destino, buffer);
      baixados++;
    }

    if (!baixados) {
      log("[AVISO] Nenhum instalador baixado — a release não possui arquivos x86_64.");
      return;
    }

    log(`[REPOSITORIO] Versão disponível: ${versao} (pasta ${pastaVersao})`);
    log("Repositório atualizado. As versões anteriores foram mantidas.");
  } catch (erro) {
    log(`[ERRO] Repositório: ${erro instanceof Error ? erro.message : String(erro)}`);
  }
}

// ------------------------------------------------------------------ //
// Execução remota (schtasks -> WMI -> WSMan -> wmic)
// ------------------------------------------------------------------ //

function mascaraSenha(valor: string): string {
  return valor ? "******" : "";
}

/**
 * Remove a senha administrativa de qualquer texto antes de gravar no log
 * (as mensagens de erro do SO ecoam a linha de comando com /P).
 */
function mascararSegredo(texto: string): string {
  let saida = String(texto || "");

  try {
    const { senha } = credObter();

    if (senha && senha.length >= 3) {
      saida = saida.split(senha).join("******");
    }
  } catch {
    /* ignora */
  }

  return saida;
}

function detalheExecucao(resultado: {
  stdout: string;
  stderr: string;
  erro: string;
}): string {
  return [resultado.stdout, resultado.stderr, resultado.erro]
    .map((t) => mascararSegredo(String(t || "").trim()))
    .filter(Boolean)
    .join(" | ");
}

async function executarComMensagem(
  exe: string,
  args: string[],
  timeoutMs: number
): Promise<{ code: number; stdout: string; stderr: string; erro: string }> {
  const r = await runExe(exe, args, timeoutMs);
  return { code: r.code, stdout: r.stdout, stderr: r.stderr, erro: r.erro };
}

/** Destino sem suporte ao Agendador de Tarefas remoto. */
function tarefaNaoSuportada(resultado: {
  stdout: string;
  stderr: string;
  erro: string;
}): boolean {
  const texto = `${resultado.stdout} ${resultado.stderr} ${resultado.erro}`.toLowerCase();
  return (
    texto.includes("suporte para o pedido") ||
    texto.includes("not supported") ||
    texto.includes("request is not supported")
  );
}

/**
 * Executa um comando remoto via tarefa agendada (schtasks) como SYSTEM.
 * Loga stdout, stderr e a mensagem de exceção, com a senha mascarada.
 */
async function executarTarefaAgendada(
  hostname: string,
  nomeTarefa: string,
  comando: string,
  log: (t: string) => void
): Promise<boolean> {
  const { usuario, senha } = credObter();
  if (!usuario || !senha) {
    log("[ERRO] Credenciais administrativas não configuradas.");
    return false;
  }

  const credUsuario = normalizarUsuarioDominio(usuario);

  logAuditoria(`${credUsuario} | ${hostname} | ${nomeTarefa}`);

  if (destinosSemTarefaAgendada.has(hostname)) {
    log("[INFO] Tarefa agendada indisponível neste destino — execução por WMI.");
    return false;
  }

  log(
    `[SCHTASKS CREATE] ${[
      "/create",
      "/S",
      hostname,
      "/U",
      credUsuario,
      "/P",
      mascaraSenha(senha),
      "/TN",
      nomeTarefa,
      "/TR",
      comando,
      "/SC",
      "ONCE",
      "/ST",
      "23:59",
      "/RU",
      "SYSTEM",
      "/RL",
      "HIGHEST",
      "/F"
    ].join(" ")}`
  );

  let criar = { code: -1, stdout: "", stderr: "", erro: "" };

  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    criar = await executarComMensagem(
      "schtasks",
      [
        "/create",
        "/S",
        hostname,
        "/U",
        credUsuario,
        "/P",
        senha,
        "/TN",
        nomeTarefa,
        "/TR",
        comando,
        "/SC",
        "ONCE",
        "/ST",
        "23:59",
        "/RU",
        "SYSTEM",
        "/RL",
        "HIGHEST",
        "/F"
      ],
      30000
    );

    if (criar.code === 0) break;

    log(
      `[SCHTASKS CREATE] tentativa ${tentativa}/3 falhou (retorno=${criar.code}): ${detalheExecucao(criar)}`
    );

    if (tarefaNaoSuportada(criar)) {
      destinosSemTarefaAgendada.add(hostname);
      log("[AVISO] Este destino não suporta tarefas agendadas remotas — as execuções usarão WMI.");
      return false;
    }

    if (tentativa < 3) await sleep(2000 * tentativa);
  }

  if (criar.code !== 0) {
    log(`[ERRO] Falha ao criar a tarefa remota: ${detalheExecucao(criar)}`);
    return false;
  }

  try {
    let executar = { code: -1, stdout: "", stderr: "", erro: "" };

    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      executar = await executarComMensagem(
        "schtasks",
        ["/run", "/S", hostname, "/U", credUsuario, "/P", senha, "/TN", nomeTarefa],
        30000
      );

      if (executar.code === 0) break;

      log(
        `[SCHTASKS RUN] tentativa ${tentativa}/3 falhou (retorno=${executar.code}): ${detalheExecucao(executar)}`
      );

      if (tentativa < 3) await sleep(2000 * tentativa);
    }

    log(`[SCHTASKS RUN] retorno=${executar.code} ${detalheExecucao(executar)}`);

    return executar.code === 0;
  } finally {
    const remover = await executarComMensagem(
      "schtasks",
      ["/delete", "/S", hostname, "/U", credUsuario, "/P", senha, "/TN", nomeTarefa, "/F"],
      30000
    );
    log(`[LIMPEZA] Tarefa ${nomeTarefa} removida (retorno=${remover.code}).`);
  }
}

const SCRIPT_WMI = [
  "$ErrorActionPreference = 'Stop'",
  "$p = ConvertTo-SecureString $env:GTI_SENHA -AsPlainText -Force",
  "$c = New-Object System.Management.Automation.PSCredential($env:GTI_USER, $p)",
  "$opt = New-CimSessionOption -Protocol DCOM",
  "$s = New-CimSession -ComputerName $env:GTI_HOST -Credential $c -SessionOption $opt",
  "$r = Invoke-CimMethod -CimSession $s -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$env:GTI_CMD}",
  "Write-Output ('RETORNO=' + $r.ReturnValue)",
  "Remove-CimSession $s"
].join("\n");

/** Executa um comando remoto via WMI/DCOM (Win32_Process.Create). */
async function executarWmiRemoto(
  hostname: string,
  comando: string,
  log: (t: string) => void
): Promise<boolean> {
  const { usuario, senha } = credObter();
  if (!usuario || !senha) return false;

  const encoded = Buffer.from(SCRIPT_WMI, "utf16le").toString("base64");

  try {
    const r = await runExe(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      60000,
      {
        GTI_USER: normalizarUsuarioDominio(usuario),
        GTI_SENHA: senha,
        GTI_HOST: hostname,
        GTI_CMD: `cmd.exe /c ${comando}`
      }
    );

    const m = r.stdout.match(/RETORNO=(\d+)/i);
    const retorno = m ? parseInt(m[1], 10) : -1;
    log(`[WMI] Win32_Process.Create retorno=${retorno} ${detalheExecucao(r)}`);

    if (retorno === 0) return true;
  } catch (erro) {
    log(`[WMI] Falha: ${erro instanceof Error ? erro.message : String(erro)}`);
  }

  return false;
}

const SCRIPT_WSMAN = [
  "$ErrorActionPreference = 'Stop'",
  "$p = ConvertTo-SecureString $env:GTI_SENHA -AsPlainText -Force",
  "$c = New-Object System.Management.Automation.PSCredential($env:GTI_USER, $p)",
  "Invoke-Command -ComputerName $env:GTI_HOST -Credential $c -ScriptBlock {",
  "  param($cmd)",
  "  cmd.exe /c $cmd | Out-Null",
  "} -ArgumentList $env:GTI_CMD"
].join("\n");

/** Executa um comando remoto via PowerShell Remoting (WSMan). */
async function executarWsmanRemoto(
  hostname: string,
  comando: string,
  log: (t: string) => void
): Promise<boolean> {
  const { usuario, senha } = credObter();
  if (!usuario || !senha) return false;

  const encoded = Buffer.from(SCRIPT_WSMAN, "utf16le").toString("base64");

  try {
    const r = await runExe(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      60000,
      {
        GTI_USER: normalizarUsuarioDominio(usuario),
        GTI_SENHA: senha,
        GTI_HOST: hostname,
        GTI_CMD: comando
      }
    );

    if (r.code === 0) {
      log("[WSMAN] Comando executado via PowerShell Remoting.");
      return true;
    }

    log(`[WSMAN] Falha (retorno=${r.code}): ${detalheExecucao(r)}`);
  } catch (erro) {
    log(`[WSMAN] Falha: ${erro instanceof Error ? erro.message : String(erro)}`);
  }

  return false;
}

/** Executa um comando remoto via wmic /node (último recurso). */
async function executarWmicRemoto(
  hostname: string,
  comando: string,
  log: (t: string) => void
): Promise<boolean> {
  try {
    const r = await runExe(
      "wmic",
      ["/node:" + hostname, "process", "call", "create", `cmd.exe /c ${comando}`],
      60000
    );

    log(`[WMIC] retorno=${r.code} ${detalheExecucao(r)}`);

    return r.code === 0 && /\b0\s*=\s*0\b/.test(r.stdout);
  } catch (erro) {
    log(`[WMIC] Falha: ${erro instanceof Error ? erro.message : String(erro)}`);
  }

  return false;
}

/**
 * Executa um comando na máquina alvo usando a cadeia de canais:
 * schtasks (SYSTEM) -> WMI/DCOM -> WSMan -> wmic.
 * Devolve o canal usado ou null quando todos falharam.
 */
export async function executarComandoRemoto(
  hostname: string,
  nomeTarefa: string,
  comando: string,
  log: (t: string) => void
): Promise<CanalRemoto | null> {
  // Nenhum log pode exibir a senha administrativa.
  const registrar = (t: string) => log(mascararSegredo(t));

  if (await executarTarefaAgendada(hostname, nomeTarefa, comando, registrar)) return "schtasks";

  registrar("[INFO] Tarefa agendada indisponível — executando o comando por WMI.");
  if (await executarWmiRemoto(hostname, comando, registrar)) return "wmi";

  registrar("[INFO] WMI indisponível — tentando PowerShell Remoting (WSMan).");
  if (await executarWsmanRemoto(hostname, comando, registrar)) return "wsman";

  registrar("[INFO] WSMan indisponível — tentando wmic.");
  if (await executarWmicRemoto(hostname, comando, registrar)) return "wmic";

  registrar(`[ERRO] Não foi possível executar o comando remoto: ${comando}`);
  return null;
}

/**
 * Equivalente ao executar_tarefa_remota do gui.py:
 * cria e executa uma tarefa agendada remota (schtasks) como SYSTEM,
 * com gravação no log de auditoria. Usa os canais alternativos quando
 * o destino não suporta o Agendador de Tarefas remoto.
 */
export async function executarTarefaRemota(
  hostname: string,
  nomeTarefa: string,
  comando: string,
  log: (t: string) => void
): Promise<boolean> {
  const canal = await executarComandoRemoto(hostname, nomeTarefa, comando, log);
  if (canal) log(`[CANAL] Comando executado via ${canal}.`);
  return canal !== null;
}

// ------------------------------------------------------------------ //
// Estado do RustDesk no destino
// ------------------------------------------------------------------ //

const ARQUIVO_ESTADO_REMOTO = "gti_rustdesk_estado.txt";
const SCRIPT_ESTADO_REMOTO = "gti_rustdesk_estado.ps1";

/** Script PowerShell (executado como SYSTEM no destino) que coleta o estado. */
const PS_ESTADO = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$out = New-Object System.Collections.Generic.List[string]",
  "function Add-Info($k, $v) { $out.Add(($k + '=' + [string]$v)) }",
  "$roots = @(",
  "  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',",
  "  'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'",
  ")",
  "$entries = New-Object System.Collections.Generic.List[object]",
  "foreach ($root in $roots) {",
  "  if (-not (Test-Path -LiteralPath $root)) { continue }",
  "  foreach ($key in @(Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue)) {",
  "    $props = $null",
  "    try { $props = Get-ItemProperty -LiteralPath $key.PSPath -ErrorAction Stop } catch { continue }",
  "    $displayName = [string]$props.DisplayName",
  "    $childName = [string]$key.PSChildName",
  "    if ($displayName -notlike '*RustDesk*' -and $childName -ne 'RustDesk') { continue }",
  "    $entries.Add([pscustomobject]@{",
  "      Key = $childName",
  "      DisplayName = $displayName",
  "      DisplayVersion = [string]$props.DisplayVersion",
  "      UninstallString = [string]$props.UninstallString",
  "      QuietUninstallString = [string]$props.QuietUninstallString",
  "      InstallLocation = [string]$props.InstallLocation",
  "      WindowsInstaller = $props.WindowsInstaller",
  "    })",
  "  }",
  "}",
  "$installState = $null",
  "$installStatePath = 'HKLM:\\SOFTWARE\\RustDesk\\InstallState\\RustDesk'",
  "if (Test-Path -LiteralPath $installStatePath) {",
  "  try { $installState = Get-ItemProperty -LiteralPath $installStatePath -ErrorAction Stop } catch { $installState = $null }",
  "}",
  "$msiEntries = @($entries | Where-Object { $_.WindowsInstaller -eq 1 })",
  "$exact = @($entries | Where-Object { $_.Key -eq 'RustDesk' })",
  "$selected = $null",
  "$installType = 'NAO_ENCONTRADO'",
  "if ($msiEntries.Count -gt 0) {",
  "  $selected = $msiEntries[0]",
  "  $installType = 'MSI'",
  "} elseif ($exact.Count -gt 0) {",
  "  $selected = $exact[0]",
  "  if ([string]$exact[0].WindowsInstaller -eq '1') { $installType = 'MSI' } else { $installType = 'EXE' }",
  "} elseif ($entries.Count -gt 0) {",
  "  $selected = $entries[0]",
  "  $installType = 'EXE'",
  "}",
  "$version = ''",
  "$uninstallString = ''",
  "$quietUninstallString = ''",
  "$installLocation = ''",
  "$productCode = ''",
  "if ($null -ne $selected) {",
  "  $version = [string]$selected.DisplayVersion",
  "  $uninstallString = [string]$selected.UninstallString",
  "  $quietUninstallString = [string]$selected.QuietUninstallString",
  "  $installLocation = [string]$selected.InstallLocation",
  "  if ($selected.Key -match '^\\{[0-9A-Fa-f-]{36}\\}$') { $productCode = $selected.Key }",
  "}",
  "if ($null -ne $installState) {",
  "  if (-not $version) { $version = [string]$installState.Version }",
  "  if (-not $installLocation) { $installLocation = [string]$installState.InstallLocation }",
  "  if ((-not $productCode) -and $installState.MsiProductCode) { $productCode = [string]$installState.MsiProductCode }",
  "}",
  "if ((-not $productCode) -and $uninstallString -match '\\{[0-9A-Fa-f-]{36}\\}') { $productCode = $Matches[0] }",
  "$programFiles = [Environment]::GetFolderPath('ProgramFiles')",
  "$programFilesX86 = [Environment]::GetFolderPath('ProgramFiles(x86)')",
  "$candidates = @()",
  "if ($installLocation) { $candidates += (Join-Path $installLocation 'RustDesk.exe') }",
  "$candidates += (Join-Path (Join-Path $programFiles 'RustDesk') 'RustDesk.exe')",
  "$candidates += (Join-Path (Join-Path $programFilesX86 'RustDesk') 'RustDesk.exe')",
  "$candidates += 'C:\\RustDesk\\RustDesk.exe'",
  "$exePath = ''",
  "foreach ($candidate in $candidates) {",
  "  if (Test-Path -LiteralPath $candidate -PathType Leaf) { $exePath = $candidate; break }",
  "}",
  "$exeExists = ($exePath -ne '')",
  "if ((-not $version) -and $exeExists) {",
  "  try { $version = [string](Get-Item -LiteralPath $exePath).VersionInfo.ProductVersion } catch { $version = '' }",
  "}",
  "$msiProductEntries = @($entries | Where-Object { $_.Key -match '^\\{[0-9A-Fa-f-]{36}\\}$' })",
  "$exeEntries = @($entries | Where-Object { $_.WindowsInstaller -ne 1 })",
  "Add-Info 'INSTALL_TYPE' $installType",
  "Add-Info 'VERSION' $version",
  "Add-Info 'DISPLAY_NAME' $(if ($null -ne $selected) { $selected.DisplayName } else { '' })",
  "Add-Info 'UNINSTALL_STRING' $uninstallString",
  "Add-Info 'QUIET_UNINSTALL_STRING' $quietUninstallString",
  "Add-Info 'INSTALL_LOCATION' $installLocation",
  "Add-Info 'PRODUCT_CODE' $productCode",
  "Add-Info 'EXE_PATH' $exePath",
  "Add-Info 'EXE_EXISTS' $exeExists",
  "Add-Info 'MSI_PRODUCT_REGISTRY' ($msiProductEntries.Count -gt 0)",
  "Add-Info 'EXE_REGISTRY' ($exeEntries.Count -gt 0)",
  "Add-Info 'REGISTRY_PRESENT' ($entries.Count -gt 0)",
  `$out | Out-File -FilePath 'C:\\Temp\\${ARQUIVO_ESTADO_REMOTO}' -Encoding ascii -Force`
].join("\r\n");

function valorBooleano(texto: string): boolean {
  const t = String(texto || "").trim().toLowerCase();
  return t === "true" || t === "1" || t === "sim";
}

function interpretarEstado(texto: string): EstadoRustdesk {
  const mapa = new Map<string, string>();

  for (const linha of String(texto || "").split(/\r?\n/)) {
    const indice = linha.indexOf("=");
    if (indice <= 0) continue;
    mapa.set(linha.slice(0, indice).trim().toUpperCase(), linha.slice(indice + 1).trim());
  }

  const tipo = (mapa.get("INSTALL_TYPE") || "").toUpperCase();

  return {
    ...ESTADO_INICIAL,
    InstallType: tipo === "MSI" ? "MSI" : tipo === "EXE" ? "EXE" : "NAO_ENCONTRADO",
    Version: mapa.get("VERSION") || "",
    UninstallString: mapa.get("UNINSTALL_STRING") || "",
    QuietUninstallString: mapa.get("QUIET_UNINSTALL_STRING") || "",
    InstallLocation: mapa.get("INSTALL_LOCATION") || "",
    ProductCode: mapa.get("PRODUCT_CODE") || "",
    ExecutablePath: mapa.get("EXE_PATH") || "",
    ExecutableExists: valorBooleano(mapa.get("EXE_EXISTS") || ""),
    RegistryPresent: valorBooleano(mapa.get("REGISTRY_PRESENT") || ""),
    MsiProductRegistryPresent: valorBooleano(mapa.get("MSI_PRODUCT_REGISTRY") || ""),
    ExecutableRegistryPresent: valorBooleano(mapa.get("EXE_REGISTRY") || "")
  };
}

/** Lê o estado do RustDesk no destino (exige o compartilhamento C$ montado). */
async function lerEstadoRustdesk(
  hostname: string,
  log?: (t: string) => void
): Promise<EstadoRustdesk> {
  const host = hostname.trim();
  const pastaTemp = `\\\\${host}\\c$\\Temp`;
  const scriptRemoto = `${pastaTemp}\\${SCRIPT_ESTADO_REMOTO}`;
  const saidaRemota = `${pastaTemp}\\${ARQUIVO_ESTADO_REMOTO}`;

  try {
    await fsp.mkdir(pastaTemp, { recursive: true });
    await fsp.writeFile(scriptRemoto, PS_ESTADO, "utf8");
    await fsp.rm(saidaRemota, { force: true });
  } catch (erro) {
    log?.(`[ERRO] Não foi possível preparar a coleta de estado: ${erro instanceof Error ? erro.message : String(erro)}`);
    return { ...ESTADO_INICIAL, ColetaFalhou: true };
  }

  const canal = await executarComandoRemoto(
    host,
    `RustDeskEstado_${host}_${Math.floor(Date.now() / 1000)}`,
    `powershell.exe -ExecutionPolicy Bypass -File C:\\Temp\\${SCRIPT_ESTADO_REMOTO}`,
    (t) => log?.(t)
  );

  if (!canal) {
    log?.("[ERRO] Falha ao coletar o estado do RustDesk no destino.");
    return { ...ESTADO_INICIAL, ColetaFalhou: true };
  }

  let conteudo = "";

  for (let i = 0; i < 20; i++) {
    if (operacaoCancelada) break;
    await sleep(1000);
    conteudo = lerArquivoCp850(saidaRemota) || "";
    if (conteudo.includes("INSTALL_TYPE=")) break;
  }

  if (!conteudo) {
    log?.("[ERRO] O destino não devolveu o estado do RustDesk.");
    return { ...ESTADO_INICIAL, ColetaFalhou: true };
  }

  const estado = interpretarEstado(conteudo);
  estado.ServiceExists = await servicoRustdeskExiste(host);
  estado.IsInstalled =
    estado.RegistryPresent || estado.ServiceExists || estado.ExecutableExists;

  return estado;
}

/**
 * Estado consolidado do RustDesk no destino.
 * Quando o compartilhamento permanece montado (durante instalação/desinstalação)
 * a conexão é preservada.
 */
export async function obterEstadoRustdesk(
  hostname: string,
  log?: (t: string) => void
): Promise<EstadoRustdesk> {
  const host = hostname.trim();
  if (!host) return { ...ESTADO_INICIAL };

  const conectado = await autenticarCompartilhamento(host, "c$", log);
  if (!conectado) {
    log?.("[ERRO] Falha ao conectar no C$ da máquina remota.");
    return { ...ESTADO_INICIAL };
  }

  try {
    const estado = await lerEstadoRustdesk(host, log);

    if (estado.ColetaFalhou) {
      log?.(
        "[AVISO] Coleta remota indisponível — verificando o executável pelo compartilhamento administrativo."
      );

      const caminho = await localizarRustdeskSemAuth(host);

      if (caminho) {
        const versao = await obterVersaoArquivo(caminho);
        estado.ExecutableExists = true;
        estado.ExecutablePath = caminho;
        estado.Version = versao && versao !== "-" ? versao : "";
        estado.IsInstalled = true;
        estado.ColetaFalhou = false;
        log?.(`[INFO] RustDesk localizado pelo compartilhamento: ${caminho}`);
      }
    }

    return estado;
  } finally {
    await desconectarCompartilhamento(host, "c$");
  }
}

/**
 * Sondagem leve do destino (equivalente ao probe do script de referência):
 * consulta a versão instalada sem alterar nada no estado do app.
 */
export async function consultarRustdeskRemoto(
  hostname: string,
  log?: (t: string) => void
): Promise<ConsultaRustdesk> {
  const host = hostname.trim();

  if (!host) {
    return {
      sucesso: false,
      semCredenciais: false,
      acessoCompartilhamento: false,
      instalado: false,
      versao: "-",
      erro: "Informe o IP ou hostname."
    };
  }

  const { usuario, senha } = credObter();

  if (!usuario || !senha) {
    return {
      sucesso: false,
      semCredenciais: true,
      acessoCompartilhamento: false,
      instalado: false,
      versao: "-",
      erro: "Credenciais administrativas não informadas."
    };
  }

  const conectado = await autenticarCompartilhamento(host, "c$", log);

  if (!conectado) {
    return {
      sucesso: false,
      semCredenciais: false,
      acessoCompartilhamento: false,
      instalado: false,
      versao: "-",
      erro: "Sem acesso ao compartilhamento administrativo do destino."
    };
  }

  try {
    const estado = await lerEstadoRustdesk(host, log);

    if (estado.ColetaFalhou) {
      return {
        sucesso: false,
        semCredenciais: false,
        acessoCompartilhamento: true,
        instalado: false,
        versao: "-",
        erro: "Falha ao consultar o destino."
      };
    }

    return {
      sucesso: true,
      semCredenciais: false,
      acessoCompartilhamento: true,
      instalado: estado.IsInstalled,
      versao: estado.Version || "-",
      erro: null
    };
  } finally {
    await desconectarCompartilhamento(host, "c$");
  }
}

/** Verificação rápida (executável + serviço), usada nos loops de espera. */
async function estadoLeve(hostname: string): Promise<{ executavel: boolean; servico: boolean }> {
  const candidatos = [
    `\\\\${hostname}\\c$\\Program Files\\RustDesk\\rustdesk.exe`,
    `\\\\${hostname}\\c$\\Program Files (x86)\\RustDesk\\rustdesk.exe`,
    `\\\\${hostname}\\c$\\RustDesk\\rustdesk.exe`
  ];

  let executavel = false;
  for (const candidato of candidatos) {
    if (await caminhoExiste(candidato)) {
      executavel = true;
      break;
    }
  }

  const servico = await servicoRustdeskExiste(hostname);

  return { executavel, servico };
}

// ------------------------------------------------------------------ //
// Localização e Uninstallers
// ------------------------------------------------------------------ //

/**
 * Localiza o rustdesk.exe remoto — exige sessão IPC$ já estabelecida
 * (conectarIpc) para que as leituras seguintes (versão/TOML) funcionem.
 */
export async function localizarRustdeskSemAuth(hostname: string): Promise<string | null> {
  const caminhos = [
    `\\\\${hostname}\\c$\\Program Files\\RustDesk\\rustdesk.exe`,
    `\\\\${hostname}\\c$\\Program Files (x86)\\RustDesk\\rustdesk.exe`,
    `\\\\${hostname}\\c$\\RustDesk\\rustdesk.exe`
  ];

  for (const caminho of caminhos) {
    if (await caminhoExiste(caminho)) return caminho;
  }
  return null;
}

/** Equivalente ao obter_versao_rustdesk: autentica, localiza e encerra a sessão. */
export async function obterCaminhoRustdesk(hostname: string): Promise<string | null> {
  const conectado = await conectarIpc(hostname);
  try {
    return conectado ? await localizarRustdeskSemAuth(hostname) : null;
  } finally {
    await desconectarIpc(hostname);
  }
}

/** Equivalente ao verificar_configuracao_rustdesk. */
export async function verificarConfiguracaoRustdesk(hostname: string): Promise<boolean> {
  const host = hostname.trim();

  const conectado = await autenticarCompartilhamento(host, "c$");

  try {
    const caminho =
      `\\\\${host}\\c$\\Windows\\ServiceProfiles` +
      `\\LocalService\\AppData\\Roaming\\RustDesk\\config\\RustDesk2.toml`;

    if (!(await caminhoExiste(caminho))) return false;

    const conteudo = await fsp.readFile(caminho, "utf8");
    return conteudo.includes(SERVER_IP) && conteudo.includes(RUSTDESK_KEY);
  } catch {
    return false;
  } finally {
    if (conectado) await desconectarCompartilhamento(host, "c$");
  }
}

/** Pasta de instalação do RustDesk no destino (via registro ou executável). */
async function pastaInstalacaoRemota(
  hostname: string,
  estado: EstadoRustdesk
): Promise<{ pasta: string; arquivos: string[] }> {
  const prefixo = `\\\\${hostname}\\c$`;
  const candidatos: string[] = [];

  const paraUnc = (caminho: string): string => {
    const limpo = caminho.replace(/\//g, "\\").replace(/\\+$/, "");
    if (/^[A-Za-z]:\\/.test(limpo)) return `${prefixo}${limpo.slice(2)}`;
    return limpo;
  };

  if (estado.InstallLocation) candidatos.push(paraUnc(estado.InstallLocation));

  if (estado.ExecutablePath) {
    const exe = paraUnc(estado.ExecutablePath);
    const pai = exe.slice(0, exe.lastIndexOf("\\"));
    if (pai) candidatos.push(pai);
  }

  candidatos.push(
    `${prefixo}\\Program Files\\RustDesk`,
    `${prefixo}\\Program Files (x86)\\RustDesk`,
    `${prefixo}\\RustDesk`
  );

  for (const candidato of candidatos) {
    if (!candidato) continue;
    let arquivos: string[] = [];
    try {
      arquivos = await fsp.readdir(candidato);
    } catch {
      arquivos = [];
    }
    if (arquivos.length) return { pasta: candidato, arquivos };
  }

  return { pasta: candidatos[0] || "", arquivos: [] };
}

/** Detecta o tipo do instalador (Inno Setup / NSIS) pela assinatura do arquivo. */
function detectarTipoInstalador(caminho: string): "InnoSetup" | "NSIS" | "DESCONHECIDO" {
  try {
    const fd = fs.openSync(caminho, "r");
    try {
      const tamanho = Math.min(4 * 1024 * 1024, fs.fstatSync(fd).size);
      const buffer = Buffer.alloc(tamanho);
      fs.readSync(fd, buffer, 0, tamanho, 0);
      const ascii = buffer.toString("latin1");
      const unicode = buffer.toString("utf16le");
      if (ascii.includes("Inno Setup") || unicode.includes("Inno Setup")) return "InnoSetup";
      if (ascii.includes("Nullsoft Install System") || unicode.includes("Nullsoft Install System")) {
        return "NSIS";
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    /* ignora */
  }
  return "DESCONHECIDO";
}

interface UninstallerCandidato {
  encontrado: boolean;
  caminho: string;
  arquivo: string;
  tipo: string;
  argumentos: string;
}

/** Procura o uninstaller na pasta do RustDesk (ou o fallback RustDesk.exe --uninstall). */
async function procurarUninstaller(
  pasta: string,
  arquivos: string[]
): Promise<UninstallerCandidato> {
  const padroes = ["unins*.exe", "uninstall*.exe", "uninstaller*.exe", "uninst.exe"];

  for (const padrao of padroes) {
    const regex = new RegExp(
      "^" + padrao.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$",
      "i"
    );
    const encontrado = arquivos.filter((a) => regex.test(a)).sort();
    if (!encontrado.length) continue;

    const arquivo = encontrado[0];
    const caminho = `${pasta}\\${arquivo}`;
    const tipo = detectarTipoInstalador(caminho);

    const argumentos =
      tipo === "InnoSetup"
        ? "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-"
        : tipo === "NSIS"
          ? "/S"
          : "/S";

    return { encontrado: true, caminho, arquivo, tipo, argumentos };
  }

  const exe = `${pasta}\\RustDesk.exe`;
  if (arquivos.some((a) => a.toLowerCase() === "rustdesk.exe") || (await caminhoExiste(exe))) {
    return {
      encontrado: true,
      caminho: exe,
      arquivo: "RustDesk.exe",
      tipo: "RustDesk-EXE",
      argumentos: "--uninstall"
    };
  }

  return { encontrado: false, caminho: "", arquivo: "", tipo: "", argumentos: "" };
}

/** Converte um caminho UNC em caminho local do destino (usa 8.3 quando existe). */
async function caminhoLocalRemoto(caminhoUnc: string, hostname: string): Promise<string> {
  const prefixo = `\\\\${hostname}\\c$`;
  const local = caminhoUnc.startsWith(prefixo)
    ? `C:${caminhoUnc.slice(prefixo.length)}`
    : caminhoUnc;

  const curto = local.replace(/Program Files/g, "Progra~1");
  if (curto === local) return local;

  const caminhoCurtoUnc = `${prefixo}${curto.slice(2)}`;

  return (await caminhoExiste(caminhoCurtoUnc)) ? curto : local;
}

/** Monta o comando remoto de execução de um arquivo (com aspas quando necessário). */
function comandoDeArquivo(caminhoLocal: string, argumentos: string): string {
  const comando = `${caminhoLocal} ${argumentos}`.trim();
  if (!/\s/.test(caminhoLocal)) return comando;
  return `cmd.exe /c ""${caminhoLocal}" ${argumentos}"`.trim();
}

// ------------------------------------------------------------------ //
// Serviço
// ------------------------------------------------------------------ //

/** Para o serviço RustDesk no destino (sc stop + taskkill via canal alternativo). */
async function pararServicoRustdesk(
  hostname: string,
  log: (t: string) => void
): Promise<boolean> {
  const parar = await runCmd(`sc \\\\${hostname} stop rustdesk`, 60000);

  if (parar.code === 0) {
    log("[OK] Serviço RustDesk parado.");
    return true;
  }

  log(`[AVISO] sc stop rustdesk retornou ${parar.code}: ${detalheExecucao(parar)}`);
  log("[INFO] Parando o serviço no destino via canal alternativo (sc stop + taskkill).");

  await executarComandoRemoto(
    hostname,
    `RustDeskStop_${hostname}_${Math.floor(Date.now() / 1000)}`,
    "sc stop rustdesk",
    log
  );
  await sleep(3000);
  await executarComandoRemoto(
    hostname,
    `RustDeskKill_${hostname}_${Math.floor(Date.now() / 1000)}`,
    "taskkill /F /IM rustdesk.exe /T",
    log
  );
  await sleep(2000);

  const consulta = await runCmd(`sc \\\\${hostname} query rustdesk`, 30000);
  const parou = consulta.code !== 0;

  log(parou ? "[OK] Serviço RustDesk finalizado." : "[AVISO] Serviço RustDesk continua ativo.");

  return parou;
}

/** Inicia o serviço RustDesk no destino. */
async function iniciarServicoRustdesk(
  hostname: string,
  log: (t: string) => void
): Promise<boolean> {
  const iniciar = await runCmd(`sc \\\\${hostname} start rustdesk`, 60000);

  if (iniciar.code === 0) {
    log("[OK] Serviço RustDesk iniciado.");
    return true;
  }

  log(`[AVISO] sc start rustdesk retornou ${iniciar.code}: ${detalheExecucao(iniciar)}`);
  return false;
}

/** Equivalente ao reiniciar_rustdesk (sc stop/start). */
export async function reiniciarRustdesk(hostname: string, log: (t: string) => void): Promise<void> {
  await pararServicoRustdesk(hostname, log);
  await sleep(3000);
  await iniciarServicoRustdesk(hostname, log);
}

// ------------------------------------------------------------------ //
// Senha e configuração
// ------------------------------------------------------------------ //

/** Equivalente ao aplicar_senha_rustdesk (tarefa RustDeskPwd_*). */
export async function aplicarSenhaRustdesk(
  hostname: string,
  senha: string,
  log: (t: string) => void
): Promise<void> {
  try {
    log(`[INFO] Aplicando senha para ${hostname}`);

    const sucesso = await executarTarefaRemota(
      hostname,
      `RustDeskPwd_${hostname}`,
      `C:\\Progra~1\\RustDesk\\RustDesk.exe --password ${senha}`,
      log
    );

    if (sucesso) {
      log("[OK] Senha aplicada");
    } else {
      log("[ERRO] Senha não aplicada");
    }
  } catch (erro) {
    log(`[ERRO] Senha: ${erro instanceof Error ? erro.message : String(erro)}`);
  }
}

/** Equivalente ao configurar do rustdesk.py — fluxo completo. */
export async function configurarRustdesk(
  hostname: string,
  senhaRustdesk: string,
  log: (t: string) => void,
  progresso: (fracao: number, texto?: string) => void
): Promise<ResultadoConfiguracao> {
  const { usuario } = credObter();
  if (!usuario) {
    log("[ERRO] Credenciais administrativas não configuradas.");
    return { erro: "sem-credenciais", resumo: null };
  }

  const caminhoRustdesk = await obterCaminhoRustdesk(hostname);

  if (!caminhoRustdesk) {
    log("[ERRO] Tentativa de configurar RustDesk não instalado.");
    return { erro: "nao-instalado", resumo: null };
  }

  progresso(0, "Preparando configuração...");
  progresso(0, "Iniciando configuração...");

  const usuarios = await carregarUsuariosRemotos(hostname, log);
  const total = usuarios.length;

  if (total === 0) {
    return { erro: "sem-usuarios", resumo: null };
  }

  const sucesso: string[] = [];
  const falha: string[] = [];
  const toml = tomlConfig();
  const tomlDefault = defaultToml();

  for (let i = 0; i < total; i++) {
    const usuario = usuarios[i];
    try {
      const configDir =
        `\\\\${hostname}\\c$\\Users\\${usuario}` + `\\AppData\\Roaming\\RustDesk\\config`;

      await fsp.mkdir(configDir, { recursive: true });

      const arquivo = path.join(configDir, "RustDesk2.toml");
      await fsp.writeFile(arquivo, toml, "utf8");

      if (await caminhoExiste(arquivo)) {
        log(`[CONFIRMADO] TOML criado para ${usuario}`);
      } else {
        log(`[ERRO] TOML não encontrado para ${usuario}`);
      }

      const arquivoDefault = path.join(configDir, "RustDesk_default.toml");
      await fsp.writeFile(arquivoDefault, tomlDefault, "utf8");

      if (await caminhoExiste(arquivoDefault)) {
        log(`[CONFIRMADO] DEFAULT criado para ${usuario}`);
      } else {
        log(`[ERRO] DEFAULT não criado para ${usuario}`);
      }

      log(`[OK] ${usuario}`);
      sucesso.push(usuario);
    } catch (erro) {
      falha.push(usuario);
      log(`[ERRO] ${usuario}: ${erro instanceof Error ? erro.message : String(erro)}`);
    }

    progresso((i + 1) / total, `Configurando ${i + 1}/${total}`);
  }

  try {
    const localService =
      `\\\\${hostname}\\c$\\Windows\\ServiceProfiles` +
      `\\LocalService\\AppData\\Roaming\\RustDesk\\config`;

    await fsp.mkdir(localService, { recursive: true });

    const arquivoLocalService = path.join(localService, "RustDesk2.toml");
    await fsp.writeFile(arquivoLocalService, toml, "utf8");

    if (await caminhoExiste(arquivoLocalService)) {
      log("[CONFIRMADO] TOML criado para LocalService");
    } else {
      log("[ERRO] TOML não encontrado para LocalService");
    }

    const arquivoDefaultLocal = path.join(localService, "RustDesk_default.toml");
    await fsp.writeFile(arquivoDefaultLocal, tomlDefault, "utf8");

    if (await caminhoExiste(arquivoDefaultLocal)) {
      log("[CONFIRMADO] DEFAULT criado para LocalService");
    } else {
      log("[ERRO] DEFAULT não criado para LocalService");
    }

    log("[OK] LocalService");
    sucesso.push("LocalService");
  } catch (erro) {
    falha.push("LocalService");
    log(`[ERRO] LocalService: ${erro instanceof Error ? erro.message : String(erro)}`);
  }

  await reiniciarRustdesk(hostname, log);
  await aplicarSenhaRustdesk(hostname, senhaRustdesk, log);

  log("Configuração concluída.");

  progresso(1, "✅ Configuração concluída");

  return {
    erro: null,
    resumo: {
      hostname,
      total,
      sucesso: sucesso.length,
      falha: falha.length,
      senha: senhaRustdesk,
      servidor: SERVER_IP
    }
  };
}

// ------------------------------------------------------------------ //
// Auto-update
// ------------------------------------------------------------------ //

/**
 * Grava allow-auto-update = 'N' na seção [options] preservando
 * as demais chaves do TOML existente.
 */
async function mesclarAllowAutoUpdate(caminho: string, valor = "N"): Promise<boolean> {
  try {
    await fsp.mkdir(path.dirname(caminho), { recursive: true });

    let atual = "";
    try {
      atual = await fsp.readFile(caminho, "utf8");
    } catch {
      atual = "";
    }

    const linhas = atual
      .split(/\r?\n/)
      .filter((linha) => !/^\s*allow-auto-update\s*=/i.test(linha));

    const definicao = `allow-auto-update = '${valor}'`;
    const indiceOpcoes = linhas.findIndex((linha) => /^\s*\[options\]\s*$/i.test(linha));

    if (indiceOpcoes >= 0) {
      let insercao = linhas.length;
      for (let i = indiceOpcoes + 1; i < linhas.length; i++) {
        if (/^\s*\[/.test(linhas[i])) {
          insercao = i;
          break;
        }
      }
      linhas.splice(insercao, 0, definicao);
    } else {
      if (linhas.length && linhas[linhas.length - 1].trim() !== "") linhas.push("");
      linhas.push("[options]", definicao);
    }

    await fsp.writeFile(caminho, `${linhas.join("\r\n")}\r\n`, "utf8");

    return true;
  } catch {
    return false;
  }
}

/** Desativa o auto-update do RustDesk no destino e reinicia o serviço. */
async function desativarAutoUpdate(
  hostname: string,
  log: (t: string) => void
): Promise<void> {
  const prefixo = `\\\\${hostname}\\c$`;

  const pastas = [
    `${prefixo}\\Windows\\ServiceProfiles\\LocalService\\AppData\\Roaming\\RustDesk\\config`,
    `${prefixo}\\Windows\\ServiceProfiles\\NetworkService\\AppData\\Roaming\\RustDesk\\config`,
    `${prefixo}\\ProgramData\\RustDesk\\config`
  ];

  try {
    const usuarios = await fsp.readdir(`${prefixo}\\Users`);
    for (const usuario of usuarios) {
      if (["public", "default", "default user", "all users"].includes(usuario.toLowerCase())) {
        continue;
      }
      pastas.push(`${prefixo}\\Users\\${usuario}\\AppData\\Roaming\\RustDesk\\config`);
    }
  } catch {
    /* sem perfis legíveis */
  }

  for (const pasta of pastas) {
    for (const arquivo of ["RustDesk2.toml", "RustDesk.toml"]) {
      const alvo = `${pasta}\\${arquivo}`;
      const ok = await mesclarAllowAutoUpdate(alvo);
      if (ok) {
        log(`[AUTO-UPDATE] allow-auto-update = 'N' gravado em ${alvo}`);
      } else {
        log(`[AUTO-UPDATE] Não foi possível gravar a configuração em ${alvo}`);
      }
    }
  }

  await pararServicoRustdesk(hostname, log);
  await sleep(2000);
  await iniciarServicoRustdesk(hostname, log);
}

// ------------------------------------------------------------------ //
// Desinstalação
// ------------------------------------------------------------------ //

/** Aguarda a remoção do RustDesk no destino (verificação leve + estado final). */
async function aguardarRemocao(
  hostname: string,
  log: (t: string) => void,
  segundos: number
): Promise<{ removido: boolean; estado: EstadoRustdesk }> {
  const limite = Math.floor(segundos / 5);

  for (let i = 0; i < limite; i++) {
    if (operacaoCancelada) {
      log("[AVISO] Operação cancelada durante a espera da remoção.");
      break;
    }

    await sleep(5000);

    const leve = await estadoLeve(hostname);
    log(
      `[AGUARDA] executavel=${leve.executavel ? "sim" : "não"} servico=${leve.servico ? "sim" : "não"}`
    );

    if (!leve.executavel && !leve.servico) {
      const estado = await lerEstadoRustdesk(hostname, log);
      const registro =
        estado.InstallType === "MSI"
          ? !estado.MsiProductRegistryPresent
          : !estado.ExecutableRegistryPresent;

      if (registro) return { removido: true, estado };
    }
  }

  const estado = await lerEstadoRustdesk(hostname, log);
  const removido = !estado.ExecutableExists && !estado.ServiceExists;

  return { removido, estado };
}

/** Remove o RustDesk do destino (serviço -> pasta -> uninstaller -> confirmar). */
async function desinstalarRustdeskInterno(
  hostname: string,
  log: (t: string) => void,
  progresso: (fracao: number, texto?: string) => void,
  estadoInicial?: EstadoRustdesk
): Promise<boolean> {
  const host = hostname.trim();
  const estampa = Math.floor(Date.now() / 1000);

  let estado = estadoInicial || (await lerEstadoRustdesk(host, log));

  if (!estado.IsInstalled) {
    log("[INFO] RustDesk não está instalado no destino.");
    return true;
  }

  log(
    `[ESTADO] instalado=${estado.IsInstalled} versão=${estado.Version} tipo=${estado.InstallType} serviço=${estado.ServiceExists}`
  );

  await pararServicoRustdesk(host, log);
  progresso(0.15, "Serviço parado...");

  const { pasta, arquivos } = await pastaInstalacaoRemota(host, estado);

  log(`[INFO] Pasta do RustDesk: ${pasta || "não localizada"}`);
  if (arquivos.length) log(`[INFO] Arquivos na pasta: ${arquivos.join(", ")}`);

  const uninstaller = await procurarUninstaller(pasta, arquivos);

  let comando = "";
  let removido = false;

  if (uninstaller.encontrado) {
    log(
      `[INFO] Uninstaller encontrado: ${uninstaller.arquivo} [${uninstaller.tipo}] argumentos: ${uninstaller.argumentos}`
    );
    comando = comandoDeArquivo(
      await caminhoLocalRemoto(uninstaller.caminho, host),
      uninstaller.argumentos
    );
    log(`[INFO] Comando de desinstalação: ${comando}`);

    const canal = await executarComandoRemoto(
      host,
      `RustDeskRemoveUninst_${host}_${estampa}`,
      comando,
      log
    );

    if (canal) {
      log(`[INFO] Comando disparado via ${canal}.`);
      const espera = await aguardarRemocao(host, log, 120);
      removido = espera.removido;
      estado = espera.estado;
    }
  } else {
    log(
      "[AVISO] UNINSTALLER_NOT_FOUND: nenhum uninstaller encontrado na pasta do RustDesk; tentando método alternativo."
    );
  }

  if (!removido) {
    const guid = estado.ProductCode || (await obterGuidRemoto(host, log));

    const alternativas: Array<{ nome: string; comando: string }> = [];

    if (guid) {
      alternativas.push({
        nome: "RustDeskRemoveMSI",
        comando: `cmd.exe /c start /wait C:\\Windows\\System32\\msiexec.exe /qn /X ${guid} /norestart`
      });
    }

    if (estado.ExecutablePath) {
      const caminhoExe = await caminhoLocalRemoto(estado.ExecutablePath, host);
      alternativas.push({
        nome: "RustDeskRemoveExe",
        comando: comandoDeArquivo(caminhoExe, "--uninstall")
      });
    }

    alternativas.push({
      nome: "RustDeskRemoveWmic",
      comando: `cmd.exe /c wmic product where "name like '%RustDesk%'" call uninstall /nointeractive`
    });

    alternativas.push({
      nome: "RustDeskRemoveReg",
      comando:
        `cmd.exe /c reg query "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\RustDesk" /v UninstallString`
    });

    for (let i = 0; i < alternativas.length; i++) {
      const alternativa = alternativas[i];
      log(`[INFO] Tentando estratégia (${i + 1}/${alternativas.length}): ${alternativa.comando}`);

      const canal = await executarComandoRemoto(
        host,
        `${alternativa.nome}_${host}_${estampa}`,
        alternativa.comando,
        log
      );

      if (!canal) continue;

      const espera = await aguardarRemocao(host, log, 120);
      estado = espera.estado;
      removido = espera.removido;
      comando = alternativa.comando;

      if (removido) break;
    }
  }

  if (!removido && estado.InstallType === "MSI" && estado.ProductCode) {
    log("[INFO] Registro do produto MSI ainda presente — executando msiexec /x como segunda etapa.");
    const comandoMsi = `cmd.exe /c start /wait C:\\Windows\\System32\\msiexec.exe /qn /X ${estado.ProductCode} /norestart`;
    await executarComandoRemoto(host, `RustDeskRemoveMSI2_${host}_${estampa}`, comandoMsi, log);
    const espera = await aguardarRemocao(host, log, 120);
    estado = espera.estado;
    removido = espera.removido;
    comando = comandoMsi;
  }

  if (!removido) {
    const detalhe = arquivos.length
      ? `Pasta: ${pasta} | Arquivos: ${arquivos.join(", ")}`
      : `Pasta: ${pasta || "não localizada"} | A pasta não foi encontrada ou está vazia.`;

    log(`[ERRO] UNINSTALLER_NOT_FOUND — nenhuma estratégia removeu o RustDesk. ${detalhe}`);
    progresso(0, "⚠ Falha na desinstalação");
    return false;
  }

  log("[OK] RustDesk removido do destino.");
  progresso(1, "✅ RustDesk removido");

  return true;
}

/** Equivalente ao desinstalar_rustdesk do rustdesk.py. */
export async function desinstalarRustdesk(
  hostname: string,
  log: (t: string) => void,
  progresso: (fracao: number, texto?: string) => void
): Promise<boolean> {
  const host = hostname.trim();
  log(`[INFO] Iniciando desinstalação em ${host}`);
  progresso(0, "Removendo RustDesk...");

  operacaoCancelada = false;

  const conectado = await autenticarCompartilhamento(host, "c$", log);
  if (!conectado) {
    log("[ERRO] Falha ao conectar no C$ da máquina remota.");
    progresso(0, "⚠ Falha na desinstalação");
    return false;
  }

  try {
    return await desinstalarRustdeskInterno(host, log, progresso);
  } catch (erro) {
    log(`[ERRO] Desinstalação: ${erro instanceof Error ? erro.message : String(erro)}`);
    progresso(0, "⚠ Falha na desinstalação");
    return false;
  } finally {
    await desconectarCompartilhamento(host, "c$");
  }
}

// ------------------------------------------------------------------ //
// Instalação
// ------------------------------------------------------------------ //

/** Monta o comando de instalação conforme o tipo do instalador e a versão. */
function comandoInstalacao(tipo: TipoInstalador, versao: string): string {
  if (tipo === "MSI") {
    let comando =
      `cmd.exe /c C:\\Windows\\System32\\msiexec.exe /i C:\\Temp\\RustDesk.msi /qn /norestart ` +
      `INSTALLFOLDER=C:\\Progra~1\\RustDesk CREATESTARTMENUSHORTCUTS=N CREATEDESKTOPSHORTCUTS=N`;
    if (compararVersoesTexto(versao, "1.3.9") >= 0) comando += " INSTALLPRINTER=0";
    return comando;
  }

  let comando = "C:\\Temp\\RustDesk.exe --silent-install";
  if (compararVersoesTexto(versao, "1.4.9") >= 0) comando += " printer=0";

  return comando;
}

/** Tentativa de instalação: instalador + comando + número de verificações. */
interface TentativaInstalacao {
  instalador: InstaladorRustdesk;
  comando: string;
  descricao: string;
  verificacoes: number;
}

/**
 * Monta as variações de comando do instalador EXE.
 * A primeira é a oficial (--silent-install); as demais são os fallbacks
 * por assinatura do instalador e pela forma simples.
 */
function variacoesComandoExe(
  versao: string,
  caminhoInstalador: string
): Array<{ comando: string; descricao: string }> {
  const assinatura = detectarTipoInstalador(caminhoInstalador);

  if (assinatura === "InnoSetup") {
    return [
      {
        comando: "C:\\Temp\\RustDesk.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-",
        descricao: "instalador Inno Setup (/VERYSILENT)"
      }
    ];
  }

  if (assinatura === "NSIS") {
    return [
      {
        comando: "C:\\Temp\\RustDesk.exe /S",
        descricao: "instalador NSIS (/S)"
      }
    ];
  }

  const oficial = comandoInstalacao("EXE", versao);

  return [
    { comando: oficial, descricao: "instalador EXE (--silent-install)" },
    {
      comando: "C:\\Temp\\RustDesk.exe --silent-install",
      descricao: "instalador EXE (--silent-install sem opções extras)"
    }
  ];
}

/**
 * Plano de instalação: o padrão é sempre o instalador EXE; os fallbacks
 * (variações do EXE e o MSI da mesma versão) só entram em cena quando
 * a tentativa anterior falha.
 */
async function planejarInstalacao(
  log: (t: string) => void,
  versao?: string
): Promise<TentativaInstalacao[]> {
  const instaladores = await listarInstaladoresRustdesk(log);

  if (!instaladores.length) {
    log("[ERRO] Nenhum instalador encontrado no repositório de rede.");
    return [];
  }

  const alvo = versao
    ? instaladores.filter((i) => versaoCoincide(i.versao, versao))
    : instaladores;

  if (!alvo.length) {
    log(`[ERRO] Nenhum instalador encontrado para a versão ${versao}.`);
    return [];
  }

  const exe = alvo.find((i) => i.tipo === "EXE");
  const msi = alvo.find((i) => i.tipo === "MSI");

  const plano: TentativaInstalacao[] = [];

  if (exe) {
    const variacoes = variacoesComandoExe(exe.versao, exe.caminho);
    variacoes.forEach((variacao, indice) => {
      plano.push({
        instalador: exe,
        comando: variacao.comando,
        descricao: `${variacao.descricao} — ${exe.nome}`,
        verificacoes: indice === 0 ? 18 : 9
      });
    });
  }

  if (msi) {
    plano.push({
      instalador: msi,
      comando: comandoInstalacao("MSI", msi.versao),
      descricao: `instalador MSI (msiexec /qn) — ${msi.nome}`,
      verificacoes: 12
    });

    plano.push({
      instalador: msi,
      comando:
        `cmd.exe /c C:\\Windows\\System32\\msiexec.exe /i C:\\Temp\\RustDesk.msi /qn /norestart ` +
        `INSTALLFOLDER=C:\\Progra~1\\RustDesk CREATESTARTMENUSHORTCUTS=N CREATEDESKTOPSHORTCUTS=N`,
      descricao: `instalador MSI (msiexec /qn sem opções extras) — ${msi.nome}`,
      verificacoes: 6
    });
  }

  if (!plano.length) {
    const escolhido = alvo[0];
    plano.push({
      instalador: escolhido,
      comando: comandoInstalacao(escolhido.tipo, escolhido.versao),
      descricao: `${escolhido.tipo} — ${escolhido.nome}`,
      verificacoes: 12
    });
  }

  log(
    `[REPOSITORIO] Plano de instalação: ${plano.map((p) => p.descricao).join(" | ")}`
  );

  return plano;
}

/** Copia o instalador para o C$ do destino preservando a extensão. */
async function copiarInstalador(
  hostname: string,
  instalador: InstaladorRustdesk,
  log: (t: string) => void
): Promise<string | null> {
  const tempRemoto = `\\\\${hostname}\\c$\\Temp`;
  const extensao = instalador.tipo === "MSI" ? ".msi" : ".exe";
  const destino = `${tempRemoto}\\RustDesk${extensao}`;

  try {
    await fsp.mkdir(tempRemoto, { recursive: true });
    log(`[INFO] Copiando instalador para ${destino}...`);
    await fsp.copyFile(instalador.caminho, destino);

    if (!(await caminhoExiste(destino))) {
      log("[ERRO] Falha ao copiar o instalador para o destino.");
      return null;
    }

    log("[OK] Instalador copiado.");
    return destino;
  } catch (erro) {
    log(`[ERRO] Cópia do instalador: ${erro instanceof Error ? erro.message : String(erro)}`);
    return null;
  }
}

/** Instala o RustDesk no destino (o compartilhamento C$ já está montado). */
async function instalarRustdeskInterno(
  hostname: string,
  instalador: InstaladorRustdesk,
  comando: string,
  verificacoes: number,
  log: (t: string) => void,
  progresso: (fracao: number, texto?: string) => void
): Promise<boolean> {
  const host = hostname.trim();
  const estampa = Math.floor(Date.now() / 1000);

  const copiado = await copiarInstalador(host, instalador, log);
  if (!copiado) return false;

  log(`[INFO] Comando de instalação: ${comando}`);

  const canal = await executarComandoRemoto(
    host,
    `RustDeskInstall_${host}_${estampa}`,
    comando,
    log
  );

  if (!canal) {
    log("[ERRO] Falha ao iniciar a instalação no destino.");
    return false;
  }

  log(`[OK] Instalação iniciada via ${canal}.`);
  progresso(0.3, "Instalando RustDesk...");

  let estado = await lerEstadoRustdesk(host, log);
  let sucesso = false;

  for (let i = 0; i < verificacoes; i++) {
    if (operacaoCancelada) {
      log("[AVISO] Operação cancelada durante a instalação.");
      return false;
    }

    await sleep(10000);

    estado = await lerEstadoRustdesk(host, log);
    const coincide = versaoCoincide(instalador.versao, estado.Version);

    log(
      `[AGUARDA] versão remota=${estado.Version || "desconhecida"} (esperada ${instalador.versao}) serviço=${estado.ServiceExists ? "sim" : "não"}`
    );

    if (estado.IsInstalled && coincide) {
      sucesso = true;
      break;
    }

    progresso(0.3 + (i / verificacoes) * 0.6, `Aguardando instalação... ${i + 1}/${verificacoes}`);
  }

  if (!sucesso && estado.IsInstalled) {
    log(
      `[AVISO] Outra versão do RustDesk permanece no destino (${estado.Version}) — desinstalando e tentando novamente.`
    );

    const removido = await desinstalarRustdeskInterno(host, log, () => undefined, estado);
    if (!removido) {
      log("[ERRO] Não foi possível remover a versão anterior para a nova tentativa.");
      return false;
    }

    log("[INFO] Nova tentativa de instalação...");

    const canalRetry = await executarComandoRemoto(
      host,
      `RustDeskInstall_${host}_${estampa}_retry`,
      comando,
      log
    );

    if (!canalRetry) {
      log("[ERRO] Falha ao iniciar a nova tentativa de instalação.");
      return false;
    }

    for (let i = 0; i < verificacoes; i++) {
      if (operacaoCancelada) {
        log("[AVISO] Operação cancelada durante a reinstalação.");
        return false;
      }

      await sleep(10000);

      estado = await lerEstadoRustdesk(host, log);
      const coincide = versaoCoincide(instalador.versao, estado.Version);

      log(`[AGUARDA] versão remota=${estado.Version || "desconhecida"} (esperada ${instalador.versao})`);

      if (estado.IsInstalled && coincide) {
        sucesso = true;
        break;
      }
    }
  }

  log(`[VERSAO] Instalada: ${estado.Version || "desconhecida"} (esperada: ${instalador.versao})`);

  if (!sucesso) {
    log(
      `[ERRO] A instalação terminou, mas a versão esperada não foi confirmada no destino (motivo: versão divergente ou instalador não concluído).`
    );
    progresso(0, "⚠ Versão não confirmada");
    return false;
  }

  await desativarAutoUpdate(host, log);
  log("[OK] Auto-update desativado no destino.");

  progresso(1, "✅ Instalação concluída");
  return true;
}

export interface Confirmador {
  (titulo: string, mensagem: string): Promise<boolean>;
}

/** Equivalente ao instalar_rustdesk do rustdesk.py (com confirmações). */
export async function instalarRustdesk(
  hostname: string,
  confirmar: Confirmador,
  log: (t: string) => void,
  progresso: (fracao: number, texto?: string) => void,
  opcoes?: OpcoesInstalacao
): Promise<boolean> {
  const host = hostname.trim();

  operacaoCancelada = false;

  const { usuario, senha } = credObter();
  if (!usuario || !senha) {
    log("[ERRO] Credenciais administrativas não configuradas.");
    return false;
  }

  // O compartilhamento é montado ANTES da leitura de estado: sem ele o app
  // não enxerga a versão instalada e pula a desinstalação prévia.
  const conectado = await autenticarCompartilhamento(host, "c$", log);
  if (!conectado) {
    log("[ERRO] Falha ao conectar no compartilhamento administrativo (C$).");
    return false;
  }

  try {
    const estado = await lerEstadoRustdesk(host, log);

    log(
      `[ESTADO] instalado=${estado.IsInstalled} versão=${estado.Version || "desconhecida"} tipo=${estado.InstallType} serviço=${estado.ServiceExists ? "sim" : "não"}`
    );

    const plano = await planejarInstalacao(log, opcoes?.versao);
    if (!plano.length) {
      log("[ERRO] Nenhum instalador localizado no repositório.");
      return false;
    }

    const principal = plano[0];

    if (estado.IsInstalled) {
      const resposta = await confirmar(
        "Atualização",
        `RustDesk já está instalado (versão ${estado.Version || "desconhecida"}).\n\n` +
          `Deseja remover a versão atual e instalar a versão ${principal.instalador.versao} (${principal.instalador.tipo})?`
      );
      if (!resposta) return false;

      log("[INFO] Removendo a versão atual antes da instalação...");

      const removido = await desinstalarRustdeskInterno(host, log, progresso, estado);
      if (!removido) {
        log("[ERRO] PRE_UNINSTALL_FAILED — a remoção prévia falhou; a instalação foi abortada.");
        progresso(0, "⚠ Falha ao remover a versão atual");
        return false;
      }
    } else {
      const resposta = await confirmar(
        "Instalação",
        `RustDesk não está instalado.\n\nDeseja instalar a versão ${principal.instalador.versao} (${principal.instalador.tipo})?`
      );
      if (!resposta) return false;
    }

    for (let i = 0; i < plano.length; i++) {
      const tentativa = plano[i];

      if (operacaoCancelada) {
        log("[AVISO] Operação cancelada pelo usuário.");
        return false;
      }

      log(
        `[OK] Tentativa ${i + 1}/${plano.length}: ${tentativa.descricao}`
      );
      progresso(0.1, `Instalando RustDesk (${i + 1}/${plano.length})...`);

      const ok = await instalarRustdeskInterno(
        host,
        tentativa.instalador,
        tentativa.comando,
        tentativa.verificacoes,
        log,
        progresso
      );

      if (ok) return true;

      log(`[AVISO] Falha na tentativa ${i + 1}/${plano.length} (${tentativa.descricao}).`);

      if (i < plano.length - 1) {
        const residual = await lerEstadoRustdesk(host, log);

        if (residual.IsInstalled) {
          log("[INFO] Removendo a instalação residual antes da próxima tentativa...");
          await desinstalarRustdeskInterno(host, log, progresso, residual);
        }
      }
    }

    log("[ERRO] Todas as tentativas de instalação falharam.");
    progresso(0, "⚠ Falha na instalação");
    return false;
  } catch (erro) {
    log(`[ERRO] Instalação: ${erro instanceof Error ? erro.message : String(erro)}`);
    return false;
  } finally {
    await desconectarCompartilhamento(host, "c$");
  }
}

/** Cancela a operação de RustDesk em andamento. */
export function cancelarRustdesk(): boolean {
  operacaoCancelada = true;
  return true;
}

// ------------------------------------------------------------------ //
// GUID de desinstalação
// ------------------------------------------------------------------ //

/** Extrai o GUID de desinstalação preferindo a chave que contenha "RustDesk". */
export function selecionarGuidRegistro(texto: string): string | null {
  let chaveAtual = "";
  let fallback: string | null = null;

  for (const linhaBruta of String(texto || "").split(/\r?\n/)) {
    const linha = linhaBruta.trim();

    if (linha.toUpperCase().startsWith("HKEY_")) {
      chaveAtual = linha;
      continue;
    }

    if (!/quietuninstallstring|uninstallstring/i.test(linha)) continue;

    const m = linha.match(/\{[A-F0-9-]{36}\}/i);
    if (!m) continue;

    if (/rustdesk/i.test(chaveAtual)) return m[0];
    if (!fallback) fallback = m[0];
  }

  return fallback;
}

/** Consulta o registro remoto para obter o GUID de desinstalação do RustDesk. */
async function obterGuidRemoto(
  hostname: string,
  log: (t: string) => void
): Promise<string | null> {
  const host = hostname.trim();
  const arquivoRemoto = `\\\\${host}\\c$\\Temp\\rustdesk_guid.txt`;

  const consultas = [
    `reg query "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\RustDesk" /v QuietUninstallString`,
    `reg query "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\RustDesk" /v QuietUninstallString`,
    `reg query "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall" /s /v QuietUninstallString`,
    `reg query "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall" /s /v QuietUninstallString`,
    `reg query "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\RustDesk" /v UninstallString`
  ];

  for (const consulta of consultas) {
    try {
      await fsp.rm(arquivoRemoto, { force: true });
    } catch {
      /* ignora */
    }

    const canal = await executarComandoRemoto(
      host,
      `RustDeskGuid_${host}_${Math.floor(Date.now() / 1000)}`,
      `cmd.exe /c ${consulta} > C:\\Temp\\rustdesk_guid.txt`,
      log
    );

    if (!canal) continue;

    for (let i = 0; i < 5; i++) {
      if (await caminhoExiste(arquivoRemoto)) break;
      await sleep(1000);
    }

    if (!(await caminhoExiste(arquivoRemoto))) continue;

    const conteudo = lerArquivoCp850(arquivoRemoto) || "";
    const guid = selecionarGuidRegistro(conteudo);

    if (guid) {
      log(`[INFO] GUID de desinstalação encontrado: ${guid}`);
      return guid;
    }
  }

  log("[INFO] GUID de desinstalação não encontrado no registro remoto.");
  return null;
}
