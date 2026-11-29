import fsp from "fs/promises";
import fs from "fs";
import os from "os";
import path from "path";
import { app, safeStorage, shell } from "electron";
import { runExe } from "./exec";
import { enviarPorGraph } from "./graph";

export type MetodoEnvio = "outlook" | "smtp" | "mailto" | "graph";

export interface OutlookStatus {
  instalado: boolean;
  versao: string | null;
  perfis: string[];
  caminho: string | null;
  novoInstalado: boolean;
  versaoNovo: string | null;
}

export interface PadraoMensagem {
  nome: string;
  assunto: string;
  corpo: string;
  arquivo: string;
  atualizado: string;
}

export interface DadosPadrao {
  nome: string;
  assunto: string;
  corpo: string;
  arquivo?: string | null;
}

export interface ConfigSmtp {
  host: string;
  porta: number;
  usuario: string;
  senha: string;
  ssl: boolean;
  remetente: string;
}

export interface DadosEmail {
  para: string;
  cc: string;
  bcc: string;
  assunto: string;
  corpo: string;
  anexos: string[];
  metodo: MetodoEnvio;
  smtp: ConfigSmtp;
}

export interface EnvioResultado {
  ok: boolean;
  mensagem: string;
  metodo: string;
}

const NOME_PASTA_PADROES = "PadroesGerenciadorTI";
const ARQUIVO_SMTP = "smtp.bin";

/** Pasta pessoal do usuário onde ficam os padrões de mensagem. */
export function pastaPadroes(): string {
  let documentos = "";
  try {
    documentos = app.getPath("documents");
  } catch {
    documentos = "";
  }
  if (!documentos) documentos = path.join(os.homedir(), "Documents");
  return path.join(documentos, NOME_PASTA_PADROES);
}

function mensagemErro(erro: unknown): string {
  return erro instanceof Error ? erro.message : String(erro);
}

// ------------------------------------------------------------------ //
// Padrões de mensagem (arquivos .md na pasta pessoal do usuário)
// ------------------------------------------------------------------ //

function sanitizarNome(nome: string): string {
  const limpo = (nome || "")
    .trim()
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 80);
  return limpo || "Padrao";
}

function formatarData(date: Date): string {
  const d = String(date.getDate()).padStart(2, "0");
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const a = date.getFullYear();
  const h = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${d}/${m}/${a} ${h}:${min}`;
}

function parsePadrao(conteudo: string, arquivo: string): PadraoMensagem {
  let nome = arquivo.replace(/\.md$/i, "");
  let assunto = "";
  let corpo = conteudo;
  let atualizado = "";

  try {
    atualizado = fs.statSync(path.join(pastaPadroes(), arquivo)).mtime.toISOString();
  } catch {
    atualizado = "";
  }

  if (conteudo.startsWith("---")) {
    const fim = conteudo.indexOf("\n---", 3);
    if (fim > 0) {
      const front = conteudo.slice(3, fim);
      corpo = conteudo.slice(fim + 4).replace(/^(\r?\n)+/, "");
      for (const linha of front.split(/\r?\n/)) {
        const separador = linha.indexOf(":");
        if (separador < 0) continue;
        const chave = linha.slice(0, separador).trim().toLowerCase();
        const valor = linha.slice(separador + 1).trim();
        if (chave === "nome" && valor) nome = valor;
        if (chave === "assunto") assunto = valor;
      }
    }
  }

  return { nome, assunto, corpo, arquivo, atualizado };
}

function montarPadrao(dados: DadosPadrao): string {
  const linhas = ["---", `nome: ${dados.nome.trim()}`, `assunto: ${dados.assunto.trim()}`, "---", ""];
  return `${linhas.join("\n")}\n${dados.corpo.replace(/\r\n/g, "\n")}`;
}

/** Lista os padrões de mensagem salvos na pasta pessoal do usuário. */
export async function listarPadroes(): Promise<PadraoMensagem[]> {
  const pasta = pastaPadroes();
  try {
    await fsp.mkdir(pasta, { recursive: true });
  } catch {
    /* ignora */
  }

  let arquivos: string[] = [];
  try {
    arquivos = await fsp.readdir(pasta);
  } catch {
    return [];
  }

  const padroes: PadraoMensagem[] = [];

  for (const arquivo of arquivos.filter((a) => a.toLowerCase().endsWith(".md"))) {
    try {
      const conteudo = await fsp.readFile(path.join(pasta, arquivo), "utf8");
      padroes.push(parsePadrao(conteudo, arquivo));
    } catch {
      /* ignora arquivo inválido */
    }
  }

  return padroes.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

/** Cria ou atualiza um padrão de mensagem. */
export async function salvarPadrao(dados: DadosPadrao): Promise<PadraoMensagem> {
  const pasta = pastaPadroes();
  await fsp.mkdir(pasta, { recursive: true });

  const nome = sanitizarNome(dados.nome);
  let arquivo = dados.arquivo ? path.basename(dados.arquivo) : "";

  if (!arquivo) {
    arquivo = `${nome}.md`;
    let contador = 1;
    while (fs.existsSync(path.join(pasta, arquivo))) {
      arquivo = `${nome} (${contador++}).md`;
    }
  }

  if (!arquivo.toLowerCase().endsWith(".md")) arquivo += ".md";

  await fsp.writeFile(path.join(pasta, arquivo), montarPadrao(dados), "utf8");

  return {
    nome: dados.nome.trim() || nome,
    assunto: dados.assunto,
    corpo: dados.corpo,
    arquivo,
    atualizado: new Date().toISOString()
  };
}

/** Remove um padrão de mensagem. */
export async function removerPadrao(arquivo: string): Promise<boolean> {
  const nome = path.basename(String(arquivo || ""));
  if (!nome.toLowerCase().endsWith(".md")) return false;
  try {
    await fsp.rm(path.join(pastaPadroes(), nome), { force: true });
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ //
// E-mails usados em Para/Cc (arquivo local PARA-CC/para-cc.txt)
// ------------------------------------------------------------------ //

const SUBDIR_CONTATOS = "PARA-CC";
const ARQUIVO_CONTATOS = "para-cc.txt";

export interface ListaContatos {
  para: string[];
  cc: string[];
}

export function pastaContatos(): string {
  return path.join(pastaPadroes(), SUBDIR_CONTATOS);
}

export function arquivoContatos(): string {
  return path.join(pastaContatos(), ARQUIVO_CONTATOS);
}

function dedupe(lista: string[]): string[] {
  const vistas = new Set<string>();
  const saida: string[] = [];
  for (const item of lista) {
    const chave = item.toLowerCase();
    if (!vistas.has(chave)) {
      vistas.add(chave);
      saida.push(item);
    }
  }
  return saida;
}

function parseContatos(conteudo: string): ListaContatos {
  const para: string[] = [];
  const cc: string[] = [];

  for (const linha of conteudo.split(/\r?\n/)) {
    const texto = linha.trim();
    if (!texto || texto.startsWith("#")) continue;
    const separador = texto.indexOf("|");
    if (separador < 0) continue;
    const tipo = texto.slice(0, separador).trim().toUpperCase();
    const email = texto.slice(separador + 1).trim();
    if (!email) continue;
    if (tipo === "PARA") para.push(email);
    else if (tipo === "CC") cc.push(email);
  }

  return { para: dedupe(para), cc: dedupe(cc) };
}

function dividirEmails(valor: string): string[] {
  return dedupe(
    (valor || "")
      .split(/[;,\n]/)
      .map((v) => v.trim())
      .filter((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
  );
}

async function gravarContatos(lista: ListaContatos): Promise<void> {
  const linhas = [
    "# E-mails usados em Para/Cc - Gerenciador TI",
    "# Formato: PARA|email@empresa.com",
    ...lista.para.map((e) => `PARA|${e}`),
    ...lista.cc.map((e) => `CC|${e}`)
  ];
  await fsp.mkdir(pastaContatos(), { recursive: true });
  await fsp.writeFile(arquivoContatos(), `${linhas.join("\n")}\n`, "utf8");
}

/** Lê os e-mails já usados em Para/Cc; cria a pasta e o arquivo se não existirem. */
export async function listarContatos(): Promise<ListaContatos> {
  try {
    await fsp.mkdir(pastaContatos(), { recursive: true });
    if (!fs.existsSync(arquivoContatos())) {
      await fsp.writeFile(
        arquivoContatos(),
        "# E-mails usados em Para/Cc - Gerenciador TI\n# Formato: PARA|email@empresa.com\n",
        "utf8"
      );
    }
    const conteudo = await fsp.readFile(arquivoContatos(), "utf8");
    return parseContatos(conteudo);
  } catch {
    return { para: [], cc: [] };
  }
}

/** Registra os e-mails usados em um envio (os mais recentes ficam no topo). */
export async function registrarContatos(para: string, cc: string): Promise<ListaContatos> {
  const atuais = await listarContatos();

  const novosPara = dividirEmails(para).filter(
    (e) => !atuais.para.some((x) => x.toLowerCase() === e.toLowerCase())
  );
  const novosCc = dividirEmails(cc).filter(
    (e) => !atuais.cc.some((x) => x.toLowerCase() === e.toLowerCase())
  );

  const lista: ListaContatos = {
    para: dedupe([...novosPara, ...atuais.para]),
    cc: dedupe([...novosCc, ...atuais.cc])
  };

  if (novosPara.length || novosCc.length) {
    try {
      await gravarContatos(lista);
    } catch {
      /* ignora */
    }
  }

  return lista;
}

/** Apaga um e-mail da lista de contatos salvos. */
export async function removerContato(tipo: "para" | "cc", email: string): Promise<ListaContatos> {
  const lista = await listarContatos();
  const chave = (email || "").trim().toLowerCase();

  if (tipo === "cc") lista.cc = lista.cc.filter((e) => e.toLowerCase() !== chave);
  else lista.para = lista.para.filter((e) => e.toLowerCase() !== chave);

  try {
    await gravarContatos(lista);
  } catch {
    /* ignora */
  }

  return lista;
}

// ------------------------------------------------------------------ //
// Configuração do SMTP (criptografada com DPAPI)
// ------------------------------------------------------------------ //

function caminhoSmtp(): string {
  return path.join(app.getPath("userData"), ARQUIVO_SMTP);
}

export function smtpObter(): ConfigSmtp {
  const vazio: ConfigSmtp = {
    host: "",
    porta: 587,
    usuario: "",
    senha: "",
    ssl: true,
    remetente: ""
  };
  try {
    const buf = fs.readFileSync(caminhoSmtp());
    let json: string;
    if (buf.subarray(0, 6).toString("latin1") === "PLAIN:") {
      json = buf.subarray(6).toString("utf8");
    } else if (safeStorage.isEncryptionAvailable()) {
      json = safeStorage.decryptString(buf);
    } else {
      return vazio;
    }
    const obj = JSON.parse(json);
    return {
      host: obj.host ?? "",
      porta: Number(obj.porta) || 587,
      usuario: obj.usuario ?? "",
      senha: obj.senha ?? "",
      ssl: obj.ssl !== false,
      remetente: obj.remetente ?? ""
    };
  } catch {
    return vazio;
  }
}

export function smtpSalvar(config: ConfigSmtp): boolean {
  try {
    const json = JSON.stringify({
      host: config.host,
      porta: config.porta,
      usuario: config.usuario,
      senha: config.senha,
      ssl: config.ssl,
      remetente: config.remetente
    });
    const payload = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(json)
      : Buffer.concat([Buffer.from("PLAIN:"), Buffer.from(json, "utf8")]);
    fs.writeFileSync(caminhoSmtp(), payload);
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ //
// Detecção do Outlook instalado
// ------------------------------------------------------------------ //

function extrairValorSaida(saida: string): string | null {
  const m = saida.match(/REG_SZ\s+(.+)/);
  return m ? m[1].trim() : null;
}

function listarSubchaves(saida: string): string[] {
  const chaves: string[] = [];
  for (const linha of saida.split(/\r?\n/)) {
    const m = linha.match(/^(HKEY_[A-Z_]+(?:\\[^\s]+)+)\s*$/);
    if (m) chaves.push(m[1].split("\\").pop() as string);
  }
  return chaves;
}

/** Detecta o novo Outlook (Microsoft Outlook for Windows), instalado como AppX. */
export async function detectarNovoOutlook(): Promise<{ instalado: boolean; versao: string | null }> {
  const consulta = await runExe(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      "(Get-AppxPackage -Name Microsoft.OutlookForWindows).Version.ToString()"
    ],
    20000
  );

  const versao = consulta.code === 0 ? consulta.stdout.trim() : "";
  if (versao && /^\d+\.\d+/.test(versao)) {
    return { instalado: true, versao: versao.split(/\s+/)[0] };
  }

  try {
    const pasta = path.join(os.homedir(), "AppData", "Local", "Microsoft", "Outlook", "NewOutlookMigration");
    if (fs.existsSync(pasta)) return { instalado: true, versao: null };
  } catch {
    /* ignora */
  }

  return { instalado: false, versao: null };
}

/** Verifica se o Outlook está instalado e lista os perfis do usuário. */
export async function detectarOutlook(): Promise<OutlookStatus> {
  const resultado: OutlookStatus = {
    instalado: false,
    versao: null,
    perfis: [],
    caminho: null,
    novoInstalado: false,
    versaoNovo: null
  };

  const chavesAppPaths = [
    "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\OUTLOOK.EXE",
    "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\OUTLOOK.EXE"
  ];

  for (const chave of chavesAppPaths) {
    const consulta = await runExe("reg", ["query", chave, "/ve"]);
    if (consulta.code === 0) {
      resultado.instalado = true;
      resultado.caminho = extrairValorSaida(consulta.stdout);
      break;
    }
  }

  const clickToRun = await runExe(
    "reg",
    ["query", "HKLM\\SOFTWARE\\Microsoft\\Office\\ClickToRun\\Configuration", "/v", "ClientVersionToReport"]
  );
  if (clickToRun.code === 0) {
    const versao = extrairValorSaida(clickToRun.stdout);
    if (versao) resultado.versao = versao.split(".").slice(0, 2).join(".");
  }

  const perfis = await runExe("reg", ["query", "HKCU\\Software\\Microsoft\\Office\\16.0\\Outlook\\Profiles"]);
  if (perfis.code === 0) {
    resultado.perfis = listarSubchaves(perfis.stdout).filter((p) => !p.startsWith("Outlook"));
  }

  const novo = await detectarNovoOutlook();
  resultado.novoInstalado = novo.instalado;
  resultado.versaoNovo = novo.versao;

  return resultado;
}

// ------------------------------------------------------------------ //
// Envio de e-mail
// ------------------------------------------------------------------ //

const PS_ENVIO_COM = [
  "param([string]$ArquivoDados)",
  "$ErrorActionPreference = 'Stop'",
  "$dados = Get-Content -LiteralPath $ArquivoDados -Raw -Encoding UTF8 | ConvertFrom-Json",
  "$outlook = New-Object -ComObject Outlook.Application",
  "$item = $outlook.CreateItem(0)",
  "if ($dados.para) { $item.To = $dados.para }",
  "if ($dados.cc) { $item.CC = $dados.cc }",
  "if ($dados.bcc) { $item.BCC = $dados.bcc }",
  "if ($dados.assunto) { $item.Subject = $dados.assunto }",
  "$item.Body = [string]$dados.corpo",
  "foreach ($anexo in @($dados.anexos)) {",
  "  if ($anexo -and (Test-Path -LiteralPath $anexo)) { $null = $item.Attachments.Add($anexo) }",
  "}",
  "$item.Send()"
].join("\r\n");

const PS_ENVIO_SMTP = [
  "param([string]$ArquivoDados)",
  "$ErrorActionPreference = 'Stop'",
  "$dados = Get-Content -LiteralPath $ArquivoDados -Raw -Encoding UTF8 | ConvertFrom-Json",
  "$cred = $null",
  "if ($dados.smtp.usuario -and $dados.smtp.senha) {",
  "  $segura = ConvertTo-SecureString $dados.smtp.senha -AsPlainText -Force",
  "  $cred = New-Object System.Management.Automation.PSCredential($dados.smtp.usuario, $segura)",
  "}",
  "$para = @($dados.para -split '[;,]' | ForEach-Object { $_.Trim() } | Where-Object { $_ })",
  "$cc = @($dados.cc -split '[;,]' | ForEach-Object { $_.Trim() } | Where-Object { $_ })",
  "$bcc = @($dados.bcc -split '[;,]' | ForEach-Object { $_.Trim() } | Where-Object { $_ })",
  "$params = @{",
  "  SmtpServer = $dados.smtp.host",
  "  Port = [int]$dados.smtp.porta",
  "  From = $dados.smtp.remetente",
  "  To = $para",
  "  Body = [string]$dados.corpo",
  "  Encoding = 'UTF8'",
  "}",
  "if ($dados.assunto) { $params.Subject = [string]$dados.assunto }",
  "if ($cc.Count -gt 0) { $params.Cc = $cc }",
  "if ($bcc.Count -gt 0) { $params.Bcc = $bcc }",
  "if ($cred) { $params.Credential = $cred }",
  "if ($dados.smtp.ssl) { $params.UseSsl = $true }",
  "$anexos = @($dados.anexos | Where-Object { $_ -and (Test-Path -LiteralPath $_) })",
  "if ($anexos.Count -gt 0) { $params.Attachments = $anexos }",
  "Send-MailMessage @params"
].join("\r\n");

function arquivoTemporario(conteudo: string, prefixo: string): string {
  const pasta = path.join(os.tmpdir(), "gerenciador-ti");
  fs.mkdirSync(pasta, { recursive: true });
  const arquivo = path.join(pasta, `${prefixo}-${Date.now()}.ps1`);
  fs.writeFileSync(arquivo, conteudo, "utf8");
  return arquivo;
}

export function montarUrlMailto(dados: DadosEmail): string {
  const params: string[] = [];
  if (dados.para) params.push(`to=${encodeURIComponent(dados.para)}`);
  if (dados.cc) params.push(`cc=${encodeURIComponent(dados.cc)}`);
  if (dados.bcc) params.push(`bcc=${encodeURIComponent(dados.bcc)}`);
  if (dados.assunto) params.push(`subject=${encodeURIComponent(dados.assunto)}`);
  if (dados.corpo) params.push(`body=${encodeURIComponent(dados.corpo)}`);
  return `mailto:?${params.join("&")}`;
}

/**
 * Envia (ou prepara) um e-mail conforme o método escolhido:
 *  - outlook: usa o Outlook clássico instalado no computador (perfil do usuário);
 *  - smtp: envia pelo servidor SMTP configurado;
 *  - mailto: abre o cliente de e-mail padrão com a mensagem pronta;
 *  - graph: envia pela Graph API (Microsoft 365 / Outlook Web).
 */
export async function enviarEmail(
  dados: DadosEmail,
  log?: (texto: string) => void
): Promise<EnvioResultado> {
  if (!dados.para.trim()) {
    return { ok: false, mensagem: "Informe ao menos um destinatário.", metodo: dados.metodo };
  }

  if (dados.metodo === "graph") {
    const resultado = await enviarPorGraph(
      {
        para: dados.para,
        cc: dados.cc,
        bcc: dados.bcc,
        assunto: dados.assunto,
        corpo: dados.corpo,
        anexos: dados.anexos
      },
      log
    );
    return { ok: resultado.ok, mensagem: resultado.mensagem, metodo: "graph" };
  }

  if (dados.metodo === "mailto") {
    try {
      if (dados.anexos.length) {
        log?.("[AVISO] O link mailto não transporta anexos — envie pelo Outlook ou SMTP.");
      }
      await shell.openExternal(montarUrlMailto(dados));
      await registrarContatos(dados.para, dados.cc).catch(() => undefined);
      log?.("[OK] Mensagem aberta no cliente de e-mail padrão.");
      return {
        ok: true,
        mensagem: "A mensagem foi aberta no seu programa de e-mail. Revise e clique em Enviar.",
        metodo: "mailto"
      };
    } catch (erro) {
      return { ok: false, mensagem: mensagemErro(erro), metodo: "mailto" };
    }
  }

  let smtpEfetivo = dados.smtp;

  if (dados.metodo === "smtp") {
    if (!dados.smtp.host.trim()) {
      return { ok: false, mensagem: "Informe o servidor SMTP.", metodo: "smtp" };
    }
    const remetente = dados.smtp.remetente.trim() || dados.smtp.usuario.trim();
    if (!remetente) {
      return { ok: false, mensagem: "Informe o remetente (usuário do SMTP).", metodo: "smtp" };
    }
    smtpEfetivo = { ...dados.smtp, remetente };
  }

  const dadosJson = path.join(os.tmpdir(), "gerenciador-ti", `email-${Date.now()}.json`);
  fs.mkdirSync(path.dirname(dadosJson), { recursive: true });
  fs.writeFileSync(
    dadosJson,
    JSON.stringify(
      {
        para: dados.para,
        cc: dados.cc,
        bcc: dados.bcc,
        assunto: dados.assunto,
        corpo: dados.corpo,
        anexos: dados.anexos,
        smtp: smtpEfetivo
      },
      null,
      2
    ),
    "utf8"
  );

  const script = dados.metodo === "smtp" ? PS_ENVIO_SMTP : PS_ENVIO_COM;
  const ps = arquivoTemporario(script, "enviar-email");

  try {
    if (dados.metodo === "smtp") {
      log?.(`[INFO] Enviando via SMTP ${smtpEfetivo.host}:${smtpEfetivo.porta}...`);
    } else {
      log?.("[INFO] Enviando pelo Outlook instalado...");
    }

    const limite = dados.metodo === "smtp" ? 45000 : 60000;
    const execucao = await runExe(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps, dadosJson],
      limite
    );

    const saida = `${execucao.stdout}\n${execucao.stderr}`.trim();

    if (execucao.code === 0) {
      await registrarContatos(dados.para, dados.cc).catch(() => undefined);
      log?.("[OK] E-mail enviado com sucesso.");
      return {
        ok: true,
        mensagem:
          dados.metodo === "smtp"
            ? "E-mail enviado com sucesso pelo servidor SMTP."
            : "E-mail enviado com sucesso pelo Outlook.",
        metodo: dados.metodo
      };
    }

    if (!saida) {
      log?.("[ERRO] Tempo limite aguardando o Outlook.");
      return {
        ok: false,
        mensagem:
          "Tempo limite ao falar com o Outlook. Na primeira utilização ele abre uma janela de configuração — conclua-a e tente de novo, ou use \"Abrir no cliente de e-mail padrão\".",
        metodo: dados.metodo
      };
    }

    log?.(`[ERRO] Falha no envio: ${saida}`);
    return {
      ok: false,
      mensagem: saida || `Falha no envio (código ${execucao.code}).`,
      metodo: dados.metodo
    };
  } catch (erro) {
    const msg = mensagemErro(erro);
    log?.(`[ERRO] ${msg}`);
    return { ok: false, mensagem: msg, metodo: dados.metodo };
  } finally {
    fs.rm(dadosJson, { force: true }, () => undefined);
    fs.rm(ps, { force: true }, () => undefined);
  }
}
