import fs from "fs";
import path from "path";
import { app } from "electron";
import { runExe } from "./exec";
import { obterDadosPainel, resolverComplemento, resolverRapido } from "./net";
import { emitir } from "./events";

export type ModoPaineis = "rede" | "local";

export interface ConfigPaineis {
  modo: ModoPaineis;
  pastaRede: string;
  diretorioLocal: string;
}

export interface Painel {
  id: string;
  host: string;
  nome: string;
  local: string;
  setor: string;
  serial: string;
  modelo: string;
  diasLigado: number;
  horasLigado: number;
  atualizado: string;
  hostname: string;
  ip: string;
  mac: string;
}

const ARQUIVO_CONFIG = "paineis.json";
const ARQUIVO_LOCAIS = "locais.csv";
const ARQUIVO_PAINELS = "paineis.csv";
/**
 * Colunas do CSV. As três últimas (Nome do Painel, Hostname e IP) foram
 * acrescentadas ao final para manter a leitura dos arquivos antigos.
 */
const CABECALHO_PAINELS = [
  "Id",
  "Hostname/IP",
  "Local",
  "Setor",
  "Numero de Serie",
  "Modelo do Equipamento",
  "Dias Ligado",
  "Horas Ligado",
  "Atualizado em",
  "Nome do Painel",
  "Hostname",
  "IP",
  "MAC"
];
/** Pasta compartilhada fixa — altere aqui caso o servidor de rede mude. */
const PASTA_COMPARTILHADA = "\\\\rdfscl01\\tax$\\M\\Paineis";
/** CSV com a lista de setores (na rede) usada nas opções do campo Setor. */
const ARQUIVO_SETORES = "\\\\rdfscl01\\tax$\\M\\ArquivosAtualizados\\setores.csv";
const CABECALHO_SETORES = /^(setor|setores|sector|sectors|nome|name|descricao|descrição)\s*$/i;
const TTL_CACHE_SETORES = 5 * 60 * 1000;

let cacheSetores: { expira: number; setores: string[] } = { expira: 0, setores: [] };
const SENHA_RUSTDESK = "@Reded0R";
const CAMINHOS_RUSTDESK = [
  "C:\\Program Files\\RustDesk\\rustdesk.exe",
  "C:\\Program Files (x86)\\RustDesk\\rustdesk.exe"
];

// ------------------------------------------------------------------ //
// CSV
// ------------------------------------------------------------------ //

export function detectarSeparador(conteudo: string): string {
  const primeira = conteudo.split(/\r?\n/)[0] || "";
  return primeira.includes(";") ? ";" : primeira.includes(",") ? "," : ";";
}

export function parseCsv(conteudo: string, separador?: string): string[][] {
  const sep = separador || detectarSeparador(conteudo);
  const linhas: string[][] = [];
  let campo = "";
  let linha: string[] = [];
  let emAspas = false;

  for (let i = 0; i < conteudo.length; i++) {
    const c = conteudo[i];

    if (emAspas) {
      if (c === '"') {
        if (conteudo[i + 1] === '"') {
          campo += '"';
          i++;
        } else {
          emAspas = false;
        }
      } else {
        campo += c;
      }
      continue;
    }

    if (c === '"') {
      emAspas = true;
      continue;
    }
    if (c === sep) {
      linha.push(campo);
      campo = "";
      continue;
    }
    if (c === "\r") continue;
    if (c === "\n") {
      linha.push(campo);
      linhas.push(linha);
      linha = [];
      campo = "";
      continue;
    }
    campo += c;
  }

  if (campo.length > 0 || linha.length > 0) {
    linha.push(campo);
    linhas.push(linha);
  }

  return linhas;
}

function escaparCsv(valor: string, separador: string): string {
  const texto = String(valor ?? "");
  if (texto.includes(separador) || texto.includes('"') || /[\r\n]/.test(texto)) {
    return `"${texto.replace(/"/g, '""')}"`;
  }
  return texto;
}

export function montarCsv(cabecalho: string[], linhas: string[][], separador = ";"): string {
  const partes = [cabecalho.map((c) => escaparCsv(c, separador)).join(separador)];
  for (const linha of linhas) {
    partes.push(linha.map((c) => escaparCsv(c, separador)).join(separador));
  }
  return `${partes.join("\n")}\n`;
}

// ------------------------------------------------------------------ //
// Configuração
// ------------------------------------------------------------------ //

function caminhoConfig(): string {
  return path.join(app.getPath("userData"), ARQUIVO_CONFIG);
}

export function configObter(): ConfigPaineis {
  const padrao: ConfigPaineis = {
    modo: "rede",
    pastaRede: PASTA_COMPARTILHADA,
    diretorioLocal: path.join(app.getPath("documents"), "Paineis")
  };
  try {
    const bruto = fs.readFileSync(caminhoConfig(), "utf8");
    const obj = JSON.parse(bruto);
    return {
      modo: obj?.modo === "local" ? "local" : "rede",
      pastaRede: PASTA_COMPARTILHADA,
      diretorioLocal: String(obj?.diretorioLocal || padrao.diretorioLocal)
    };
  } catch {
    return padrao;
  }
}

export function configSalvar(config: Partial<ConfigPaineis>): ConfigPaineis {
  const atual = configObter();
  const nova: ConfigPaineis = {
    modo: config?.modo === "local" ? "local" : config?.modo === "rede" ? "rede" : atual.modo,
    pastaRede: PASTA_COMPARTILHADA,
    diretorioLocal: String(config?.diretorioLocal || atual.diretorioLocal)
  };
  try {
    fs.writeFileSync(caminhoConfig(), JSON.stringify(nova, null, 2), "utf8");
  } catch {
    /* ignora */
  }
  return nova;
}

/** Pasta onde ficam os arquivos CSV dos painéis (compartilhada ou diretório local). */
export function pastaAtiva(): string {
  const config = configObter();
  if (config.modo === "local") {
    return config.diretorioLocal || path.join(app.getPath("documents"), "Paineis");
  }
  return PASTA_COMPARTILHADA;
}

function caminhoArquivo(nome: string): string {
  return path.join(pastaAtiva(), nome);
}

/** Garante que a pasta de trabalho exista (cria quando é diretório local). */
export function garantirPasta(): string {
  const pasta = pastaAtiva();
  const config = configObter();
  if (config.modo === "local") {
    try {
      fs.mkdirSync(pasta, { recursive: true });
    } catch {
      /* ignora */
    }
  }
  return pasta;
}

// ------------------------------------------------------------------ //
// Locais
// ------------------------------------------------------------------ //

export async function listarLocais(): Promise<string[]> {
  const arquivo = caminhoArquivo(ARQUIVO_LOCAIS);
  let conteudo = "";

  try {
    conteudo = await fs.promises.readFile(arquivo, "utf8");
  } catch {
    if (configObter().modo === "local") {
      try {
        await fs.promises.mkdir(path.dirname(arquivo), { recursive: true });
        await fs.promises.writeFile(arquivo, "Local\n", "utf8");
      } catch {
        /* ignora */
      }
    }
    return [];
  }

  const linhas = parseCsv(conteudo);
  const locais: string[] = [];
  const vistos = new Set<string>();

  linhas.forEach((linha, indice) => {
    const nome = String(linha[0] || "").trim();
    if (!nome) return;
    if (indice === 0 && /^(local|locais)$/i.test(nome)) return;
    const chave = nome.toLowerCase();
    if (vistos.has(chave)) return;
    vistos.add(chave);
    locais.push(nome);
  });

  return locais.sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/** Registra um local novo no CSV (vira um botão na tela). */
export async function registrarLocal(nome: string): Promise<string[]> {
  const limpo = String(nome || "").trim();
  if (!limpo) return listarLocais();

  const atuais = await listarLocais();
  if (atuais.some((l) => l.toLowerCase() === limpo.toLowerCase())) return atuais;

  const arquivo = caminhoArquivo(ARQUIVO_LOCAIS);
  const conteudo = await fs.promises
    .readFile(arquivo, "utf8")
    .catch(() => "Local\n");
  const separador = detectarSeparador(conteudo);
  const semBOM = conteudo.replace(/^\uFEFF/, "");
  const base = semBOM.trimEnd() || "Local";
  await fs.promises.writeFile(arquivo, `${base}\n${escaparCsv(limpo, separador)}\n`, "utf8");

  return listarLocais();
}

/** Remove um local do CSV (os painéis cadastrados nele são mantidos). */
export async function removerLocal(nome: string): Promise<string[]> {
  const alvo = String(nome || "").trim().toLowerCase();
  const atuais = await listarLocais();
  const restantes = atuais.filter((l) => l.toLowerCase() !== alvo);
  if (restantes.length === atuais.length) return atuais;

  const arquivo = caminhoArquivo(ARQUIVO_LOCAIS);
  const separador = ";";

  await fs.promises.writeFile(
    arquivo,
    `\uFEFF${montarCsv(["Local"], restantes.map((l) => [l]), separador)}`,
    "utf8"
  );

  return restantes;
}

// ------------------------------------------------------------------ //
// Painéis
// ------------------------------------------------------------------ //

export async function listarPaineis(): Promise<Painel[]> {
  const arquivo = caminhoArquivo(ARQUIVO_PAINELS);
  let conteudo = "";

  try {
    conteudo = await fs.promises.readFile(arquivo, "utf8");
  } catch {
    if (configObter().modo === "local") {
      try {
        await fs.promises.mkdir(path.dirname(arquivo), { recursive: true });
        await fs.promises.writeFile(
          arquivo,
          `\uFEFF${montarCsv(CABECALHO_PAINELS, [])}`,
          "utf8"
        );
      } catch {
        /* ignora */
      }
    }
    return [];
  }

  const linhas = parseCsv(conteudo);
  const paineis: Painel[] = [];

  linhas.forEach((linha, indice) => {
    if (linha.length < 3) return;
    const host = String(linha[1] || "").trim();
    if (!host) return;
    if (indice === 0 && /^(id|hostname\/ip)$/i.test(String(linha[0] || "").trim())) return;

    // Formato antigo (sem a coluna de horas) continua sendo lido
    const formatoAntigo = linha.length < 9;
    const horas = formatoAntigo ? 0 : Number(String(linha[7]).replace(",", ".")) || 0;
    const atualizado = formatoAntigo ? String(linha[7] || "").trim() : String(linha[8] || "").trim();

    paineis.push({
      id: String(linha[0] || "").trim() || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      host,
      nome: String(linha[9] || "").trim(),
      local: String(linha[2] || "").trim(),
      setor: String(linha[3] || "").trim(),
      serial: String(linha[4] || "").trim(),
      modelo: String(linha[5] || "").trim(),
      diasLigado: Number(String(linha[6] || "0").replace(",", ".")) || 0,
      horasLigado: horas,
      atualizado,
      hostname: String(linha[10] || "").trim(),
      ip: String(linha[11] || "").trim(),
      mac: String(linha[12] || "").trim()
    });
  });

  return paineis;
}

/** Linha do CSV (mesma ordem do cabeçalho). */
function linhaCsvPainel(p: Painel): string[] {
  return [
    p.id,
    p.host,
    p.local,
    p.setor,
    p.serial,
    p.modelo,
    String(p.diasLigado),
    String(p.horasLigado),
    p.atualizado,
    p.nome,
    p.hostname,
    p.ip,
    p.mac
  ];
}

/**
 * Verifica se já existe um painel com o mesmo IP (ou mesmo hostname).
 * A comparação é feita pelo IP resolvido, então cadastrar "10.149.1.145"
 * ou "HBD2-CISSLCPN16" (mesma máquina) é considerado duplicidade.
 */
export async function verificarDuplicidadePainel(
  alvo: { host: string; hostname?: string; ip?: string; ignorarId?: string }
): Promise<{ duplicado: boolean; painel: Painel | null; motivo: string }> {
  const host = String(alvo.host || "").trim();
  if (!host) return { duplicado: false, painel: null, motivo: "" };

  const existentes = await listarPaineis();
  const ignorar = String(alvo.ignorarId || "").trim();

  const alvoEhIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);

  // Chave de comparação: o IP quando possível, senão o hostname
  let ipComparacao = String(alvo.ip || "").trim();
  let hostComparacao = String(alvo.hostname || "").trim().toLowerCase();

  if (!ipComparacao && !hostComparacao) {
    const resolvido = await resolverComplemento(host);
    ipComparacao = resolvido.ip.trim();
    hostComparacao = resolvido.hostname.trim().toLowerCase();
  } else if (!hostComparacao && alvoEhIp) {
    hostComparacao = "";
  } else if (!ipComparacao && !alvoEhIp) {
    hostComparacao = hostComparacao || host.toLowerCase();
  }

  for (const painel of existentes) {
    if (ignorar && painel.id === ignorar) continue;

    let painelIp = String(painel.ip || "").trim();
    let painelHost = String(painel.hostname || "").trim().toLowerCase();

    // Registros antigos podem não ter hostname/IP gravados — resolve pelo DNS
    if (!painelIp && !painelHost) {
      const rapido = await resolverRapido(painel.host);
      painelIp = rapido.ip;
      painelHost = rapido.hostname.toLowerCase();
    } else if (!painelIp && /^\d{1,3}(\.\d{1,3}){3}$/.test(painel.host.trim())) {
      painelIp = painel.host.trim();
    }

    if (ipComparacao && painelIp && painelIp === ipComparacao) {
      return {
        duplicado: true,
        painel,
        motivo: `O IP ${ipComparacao} já está cadastrado no painel "${painel.nome || painel.host}".`
      };
    }

    if (hostComparacao && painelHost && painelHost === hostComparacao) {
      return {
        duplicado: true,
        painel,
        motivo: `O hostname ${hostComparacao.toUpperCase()} já está cadastrado no painel "${painel.nome || painel.host}".`
      };
    }

    // Mesmo texto digitado no campo Hostname/IP
    if (painel.host.trim().toLowerCase() === host.toLowerCase()) {
      return {
        duplicado: true,
        painel,
        motivo: `O endereço ${painel.host} já está cadastrado no painel "${painel.nome || painel.host}".`
      };
    }
  }

  return { duplicado: false, painel: null, motivo: "" };
}

/** Cria ou atualiza um painel no CSV da pasta ativa. */
export async function salvarPainel(painel: Painel): Promise<Painel> {
  const registro: Painel = {
    ...painel,
    id: painel.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    host: String(painel.host || "").trim(),
    nome: String(painel.nome || "").trim(),
    local: String(painel.local || "").trim(),
    setor: String(painel.setor || "").trim(),
    serial: String(painel.serial || "").trim(),
    modelo: String(painel.modelo || "").trim(),
    diasLigado: Number(painel.diasLigado) || 0,
    horasLigado: Number(painel.horasLigado) || 0,
    atualizado: new Date().toISOString(),
    hostname: String(painel.hostname || "").trim(),
    ip: String(painel.ip || "").trim(),
    mac: String(painel.mac || "").trim()
  };

  const arquivo = caminhoArquivo(ARQUIVO_PAINELS);
  const atuais = await listarPaineis();
  const indice = atuais.findIndex((p) => p.id === registro.id);
  if (indice >= 0) atuais[indice] = registro;
  else atuais.push(registro);

  const linhas = atuais.map(linhaCsvPainel);

  await fs.promises.mkdir(path.dirname(arquivo), { recursive: true }).catch(() => undefined);
  await fs.promises.writeFile(arquivo, `\uFEFF${montarCsv(CABECALHO_PAINELS, linhas)}`, "utf8");

  if (registro.local) await registrarLocal(registro.local);

  return registro;
}

/** Remove um painel do CSV da pasta ativa. */
export async function removerPainel(id: string): Promise<boolean> {
  const arquivo = caminhoArquivo(ARQUIVO_PAINELS);
  const atuais = await listarPaineis();
  const restantes = atuais.filter((p) => p.id !== id);
  if (restantes.length === atuais.length) return false;

  const linhas = restantes.map(linhaCsvPainel);

  await fs.promises.writeFile(arquivo, `\uFEFF${montarCsv(CABECALHO_PAINELS, linhas)}`, "utf8");
  return true;
}

/**
 * Lê a lista de setores do CSV da rede (\\rdfscl01\tax$\M\ArquivosAtualizados\setores.csv).
 * Formato: primeira linha é o cabeçalho e as demais linhas têm um setor por linha.
 * Se houver vírgulas, a primeira coluna é considerada.
 */
export async function listarSetores(): Promise<string[]> {
  if (Date.now() < cacheSetores.expira && cacheSetores.setores.length) {
    return cacheSetores.setores;
  }

  try {
    const conteudo = await fs.promises.readFile(ARQUIVO_SETORES, "utf8");
    const separador = detectarSeparador(conteudo);
    const linhas = parseCsv(conteudo, separador);
    const setores: string[] = [];
    const vistos = new Set<string>();

    linhas.forEach((linha, indice) => {
      const nome = String(linha[0] || "").trim();
      if (!nome) return;
      if (indice === 0 && CABECALHO_SETORES.test(nome)) return;
      const chave = nome.toLowerCase();
      if (vistos.has(chave)) return;
      vistos.add(chave);
      setores.push(nome);
    });

    cacheSetores = { expira: Date.now() + TTL_CACHE_SETORES, setores };
    emitir("evt:log", {
      escopo: "app",
      texto: `[SETORES CSV] ${setores.length} setor(es) carregado(s).`,
      ts: Date.now()
    });

    return setores;
  } catch (erro) {
    const msg = (erro instanceof Error ? erro.message : String(erro)).split(ARQUIVO_SETORES).join("setores.csv");
    emitir("evt:log", {
      escopo: "app",
      texto: `[SETORES CSV] Não foi possível ler a lista de setores: ${msg}`,
      ts: Date.now()
    });
    return cacheSetores.setores;
  }
}

/** Coleta serial, modelo, MAC e tempo ligado do equipamento informado. */
export async function coletarInfos(host: string): Promise<{
  serial: string;
  modelo: string;
  mac: string;
  diasLigado: number;
  horasLigado: number;
}> {
  return obterDadosPainel(String(host || "").trim());
}

// ------------------------------------------------------------------ //
// Atualização em lote das informações dos painéis
// ------------------------------------------------------------------ //

let cancelamentoLote = false;

/** Cancela a atualização em lote das informações dos painéis. */
export function cancelarAtualizacaoInfos(): void {
  cancelamentoLote = true;
}

export interface ProgressoInfosPaineis {
  indice: number;
  total: number;
  host: string;
  nome: string;
  ok: boolean;
}

/**
 * Atualiza as informações capturadas (serial, modelo, MAC e tempo ligado)
 * dos painéis informados em `idsAlvo` (quando informado) ou de todos os
 * painéis cadastrados. O progresso é emitido a cada painel.
 *
 * IMPORTANTE: ao final, o CSV é gravado sempre com a lista COMPLETA de
 * painéis — os que não foram processados (cancelamento ou falha) mantêm
 * os dados anteriores. Assim uma interrupção nunca apaga registros.
 */
export async function atualizarInfosPaineis(
  aoProgresso?: (p: ProgressoInfosPaineis) => void,
  idsAlvo?: string[]
): Promise<{ total: number; atualizados: number; falhas: number; cancelado: boolean }> {
  cancelamentoLote = false;

  const paineis = await listarPaineis();
  const filtro = idsAlvo && idsAlvo.length ? new Set(idsAlvo) : null;
  const selecionados = filtro ? paineis.filter((p) => filtro.has(p.id)) : paineis;
  const total = selecionados.length;
  let atualizados = 0;
  let falhas = 0;

  const alterados = new Map<string, Painel>();

  for (let i = 0; i < selecionados.length; i++) {
    if (cancelamentoLote) break;

    const painel = selecionados[i];

    try {
      const dados = await obterDadosPainel(painel.host);
      const semDados =
        !dados.serial && !dados.modelo && !dados.mac && !dados.diasLigado && !dados.horasLigado;

      if (semDados) {
        falhas++;
        aoProgresso?.({
          indice: i + 1,
          total,
          host: painel.host,
          nome: painel.nome || painel.host,
          ok: false
        });
        continue;
      }

      const registro: Painel = {
        ...painel,
        serial: dados.serial || painel.serial,
        modelo: dados.modelo || painel.modelo,
        mac: dados.mac || painel.mac,
        diasLigado: dados.diasLigado,
        horasLigado: dados.horasLigado,
        atualizado: new Date().toISOString()
      };
      alterados.set(painel.id, registro);
      atualizados++;
      aoProgresso?.({
        indice: i + 1,
        total,
        host: painel.host,
        nome: painel.nome || painel.host,
        ok: true
      });
    } catch {
      falhas++;
      aoProgresso?.({
        indice: i + 1,
        total,
        host: painel.host,
        nome: painel.nome || painel.host,
        ok: false
      });
    }
  }

  // Reconstrói a lista completa: painéis não processados ficam intactos.
  const finais = paineis.map((p) => alterados.get(p.id) ?? p);

  // Grava o CSV uma única vez ao final, sempre com todos os painéis.
  if (finais.length && finais.length === paineis.length) {
    const arquivo = caminhoArquivo(ARQUIVO_PAINELS);
    await fs.promises
      .mkdir(path.dirname(arquivo), { recursive: true })
      .catch(() => undefined);
    await fs.promises.writeFile(
      arquivo,
      `\uFEFF${montarCsv(CABECALHO_PAINELS, finais.map(linhaCsvPainel))}`,
      "utf8"
    );
  }

  return { total, atualizados, falhas, cancelado: cancelamentoLote };
}

// ------------------------------------------------------------------ //
// Acesso com 1 clique (RustDesk)
// ------------------------------------------------------------------ //

function scriptAcesso(host: string): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$alvo = "${host.replace(/"/g, '""')}"`,
    "$ip = $null",
    "if ($alvo -match '^\\d{1,3}(\\.\\d{1,3}){3}$') { $ip = $alvo }",
    "else {",
    "  $r = Resolve-DnsName -Name $alvo -Type A -ErrorAction SilentlyContinue |",
    "    Where-Object { $_.IPAddress } | Select-Object -First 1",
    "  if ($r) { $ip = $r.IPAddress }",
    "}",
    "if (-not $ip) { throw ('Nao foi possivel resolver ' + $alvo) }",
    `$exe = @(${CAMINHOS_RUSTDESK.map((c) => `"${c}"`).join(", ")}) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1`,
    "if (-not $exe) { throw 'RustDesk nao esta instalado neste computador.' }",
    `& $exe --connect $ip --password "${SENHA_RUSTDESK}"`,
    "Write-Output ('CONECTADO=' + $ip)"
  ].join("\r\n");
}

/** Abre o painel no RustDesk com um clique (resolve o hostname quando necessário). */
export async function acessarPainel(
  painel: Painel,
  log?: (texto: string) => void
): Promise<{ ok: boolean; mensagem: string }> {
  const host = String(painel.host || "").trim();
  if (!host) return { ok: false, mensagem: "Painel sem hostname/IP." };

  log?.(`[INFO] Conectando ao painel ${host}...`);

  const encoded = Buffer.from(scriptAcesso(host), "utf16le").toString("base64");
  const r = await runExe(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    30000
  );

  const saida = `${r.stdout}\n${r.stderr}`.trim();

  if (r.code === 0) {
    log?.(`[OK] Sessão do painel ${host} iniciada.`);
    return { ok: true, mensagem: `Acesso ao painel ${host} iniciado.` };
  }

  const erro = /Nao foi possivel resolver/.test(saida)
    ? `Não foi possível resolver o endereço ${host}.`
    : saida || `Falha ao abrir o painel (código ${r.code}).`;

  log?.(`[ERRO] ${erro}`);
  return { ok: false, mensagem: erro };
}
