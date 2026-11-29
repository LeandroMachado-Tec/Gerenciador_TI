import fsp from "fs/promises";
import path from "path";
import { sleep } from "./exec";
import {
  autenticarCompartilhamento,
  caminhoExiste,
  carregarUsuariosRemotos,
  desconectarCompartilhamento,
  obterVersaoArquivo
} from "./net";
import { executarTarefaRemota } from "./rustdesk";

/** Instalador do Tasy Native compartilhado na rede. */
export const TASY_INSTALADOR_REDE =
  "\\\\rdfscl01\\tax$\\M\\Programas\\TasyNative-5.7.0-win-x64.msi";

/** Pasta da rede onde ficam os instaladores do Tasy Native. */
export const TASY_PASTA_REDE = "\\\\rdfscl01\\tax$\\M\\Programas";

/** Executável do Tasy Native na máquina remota (relativo ao C$). */
const TASY_EXE_RELATIVO = "Program Files\\Philips EMR\\TasyNative\\TasyNative.exe";

/** Pasta do cache do Tasy Native no perfil do usuário (relativo ao C$). */
const TASY_CACHE_RELATIVO = "AppData\\Roaming\\TasyNative";

/** Arquivos temporários usados na máquina remota. */
const PS_UNINSTALL_REMOTO = "C:\\Temp\\tasy_uninstall.ps1";
const RESULTADO_UNINSTALL_REMOTO = "C:\\Windows\\Temp\\tasy_uninstall_resultado.txt";
const PS_CACHE_REMOTO = "C:\\Windows\\Temp\\tasy_cache.ps1";
const RESULTADO_CACHE_REMOTO = "C:\\Windows\\Temp\\tasy_cache_resultado.txt";

export interface TasyVerificacao {
  instalado: boolean;
  caminho: string | null;
  versao: string;
}

export interface TasyResultadoCache {
  ok: boolean;
  mensagem: string;
  perfis: string[];
}

export type TasyLog = (texto: string) => void;
export type TasyProgresso = (fracao: number, texto?: string) => void;

/** Caminho completo (UNC) do executável do Tasy Native na máquina remota. */
export function caminhoTasyRemoto(hostname: string): string {
  return `\\\\${hostname.trim()}\\c$\\${TASY_EXE_RELATIVO}`;
}

function compararVersoesTexto(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  const tamanho = Math.max(pa.length, pb.length);
  for (let i = 0; i < tamanho; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

/**
 * Versão mais recente do Tasy Native disponível na rede.
 * Lê a pasta de instaladores e considera o maior TasyNative-*.msi.
 */
export async function obterUltimaVersaoTasy(log?: TasyLog): Promise<string | null> {
  try {
    const arquivos = await fsp.readdir(TASY_PASTA_REDE);
    const versoes: string[] = [];

    for (const arquivo of arquivos) {
      if (!/^tasy(native)?[-_].*\.msi$/i.test(arquivo)) continue;
      const m = arquivo.match(/(\d+(?:\.\d+)+)/);
      if (m) versoes.push(m[1]);
    }

    if (!versoes.length) {
      log?.("[ERRO] Nenhum instalador do Tasy Native encontrado na rede.");
      return null;
    }

    versoes.sort(compararVersoesTexto);
    const ultima = versoes[versoes.length - 1];
    log?.(`[INFO] Versão mais recente do Tasy Native na rede: ${ultima}`);
    return ultima;
  } catch (erro) {
    log?.(`[ERRO] Repositório do Tasy Native: ${mensagemErro(erro)}`);
    return null;
  }
}

/**
 * Caminho do instalador do Tasy Native correspondente à versão mais recente
 * disponível na rede (usado para instalar/atualizar).
 */
export async function obterInstaladorTasyRede(log?: TasyLog): Promise<string | null> {
  try {
    const arquivos = await fsp.readdir(TASY_PASTA_REDE);
    const candidatos: Array<{ caminho: string; versao: string }> = [];

    for (const arquivo of arquivos) {
      if (!/^tasy(native)?[-_].*\.msi$/i.test(arquivo)) continue;
      const m = arquivo.match(/(\d+(?:\.\d+)+)/);
      if (!m) continue;
      candidatos.push({ caminho: path.join(TASY_PASTA_REDE, arquivo), versao: m[1] });
    }

    if (!candidatos.length) {
      log?.("[ERRO] Nenhum instalador do Tasy Native encontrado na rede.");
      return null;
    }

    candidatos.sort((a, b) => compararVersoesTexto(b.versao, a.versao));

    log?.(`[INFO] Instalador do Tasy Native selecionado: ${candidatos[0].caminho}`);
    return candidatos[0].caminho;
  } catch (erro) {
    log?.(`[ERRO] Repositório do Tasy Native: ${mensagemErro(erro)}`);
    return null;
  }
}

/** Caminho completo (UNC) do cache do Tasy Native de um perfil remoto. */
function caminhoCacheUsuario(hostname: string, usuario: string): string {
  return `\\\\${hostname.trim()}\\c$\\Users\\${usuario}\\${TASY_CACHE_RELATIVO}`;
}

function mensagemErro(erro: unknown): string {
  return erro instanceof Error ? erro.message : String(erro);
}

/** Remove o BOM de arquivos gravados pelo PowerShell com -Encoding UTF8. */
function limparBom(texto: string): string {
  return texto.replace(/^\uFEFF/, "").trim();
}

/**
 * PowerShell de desinstalação (executado como SYSTEM na máquina remota).
 * Tenta o PackageManagement (Get-Package) e, como alternativa, o registro
 * de desinstalação do Windows. O resultado é gravado em arquivo para que o
 * aplicativo consiga confirmar a conclusão da remoção.
 */
export const PS_UNINSTALL = [
  "$ErrorActionPreference = 'Stop'",
  "$resultado = ''",
  "try {",
  "  $removido = $false",
  "  $pkg = Get-Package -Name 'TasyNative' -ErrorAction SilentlyContinue",
  "  if ($pkg) {",
  "    $pkg | Uninstall-Package -Force -ErrorAction Stop",
  "    $removido = $true",
  "  }",
  "  if (-not $removido) {",
  "    $chaves = @(",
  "      'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',",
  "      'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'",
  "    )",
  "    foreach ($chave in $chaves) {",
  "      $itens = Get-ItemProperty -Path $chave -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*Tasy*' }",
  "      foreach ($item in $itens) {",
  "        $codigo = $item.PSChildName",
  "        if ($codigo -match '^\\{.*\\}$') {",
  '          Start-Process msiexec.exe -ArgumentList "/x $codigo /qn /norestart" -Wait -ErrorAction Stop',
  "        } else {",
  '          Start-Process cmd.exe -ArgumentList "/c", $item.UninstallString -Wait -ErrorAction Stop',
  "        }",
  "        $removido = $true",
  "      }",
  "    }",
  "  }",
  "  if ($removido) { $resultado = 'OK' } else { $resultado = 'NAO_ENCONTRADO' }",
  "} catch {",
  "  $resultado = $_.Exception.Message",
  "}",
  `$resultado | Out-File ${RESULTADO_UNINSTALL_REMOTO} -Encoding UTF8`
].join("\r\n");

/**
 * PowerShell de limpeza de cache (executado como SYSTEM na máquina remota).
 * Encerra processos Tasy, remove a pasta .heimdall\modules e todo o
 * restante do cache do Tasy Native dos perfis informados.
 */
export function psCache(usuarios: string[]): string {
  const lista = usuarios.map((u) => `"${u}"`).join(", ");
  return [
    "$ErrorActionPreference = 'Continue'",
    "$resultado = ''",
    "try {",
    "  Get-Process | Where-Object { $_.ProcessName -like '*Tasy*' } | Stop-Process -Force -ErrorAction SilentlyContinue",
    `  $usuarios = @(${lista})`,
    "  foreach ($usuario in $usuarios) {",
    '    $base = "C:\\Users\\$usuario\\AppData\\Roaming\\TasyNative"',
    "    if (-not (Test-Path $base)) { continue }",
    '    $modules = Join-Path $base ".heimdall\\modules"',
    "    if (Test-Path $modules) {",
    "      Remove-Item $modules -Recurse -Force -ErrorAction SilentlyContinue",
    "    }",
    "    Get-ChildItem $base -Force -ErrorAction SilentlyContinue |",
    '    Where-Object { $_.Name -ne ".heimdall" } |',
    "    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue",
    "  }",
  "  $resultado = 'OK'",
    "} catch {",
    "  $resultado = $_.Exception.Message",
    "}",
    `$resultado | Out-File ${RESULTADO_CACHE_REMOTO} -Encoding UTF8`
  ].join("\r\n");
}

/**
 * Equivalente ao obter_caminho_tasy: localiza o Tasy Native no C$ remoto.
 * Exige sessão administrativa no compartilhamento (autenticada aqui).
 */
export async function verificarTasy(
  hostname: string,
  log?: TasyLog
): Promise<TasyVerificacao> {
  const host = hostname.trim();
  if (!host) return { instalado: false, caminho: null, versao: "-" };

  const caminho = caminhoTasyRemoto(host);

  const conectado = await autenticarCompartilhamento(host, "c$", log);
  if (!conectado) {
    log?.("[ERRO] Falha ao conectar no C$ da máquina remota.");
    return { instalado: false, caminho: null, versao: "-" };
  }

  try {
    if (!(await caminhoExiste(caminho))) {
      log?.("[INFO] Tasy Native não encontrado no computador remoto.");
      return { instalado: false, caminho: null, versao: "-" };
    }

    const versao = await obterVersaoArquivo(caminho);
    log?.(`[OK] Tasy Native encontrado — versão ${versao}`);
    return { instalado: true, caminho, versao };
  } catch (erro) {
    log?.(`[ERRO] Verificação: ${mensagemErro(erro)}`);
    return { instalado: false, caminho: null, versao: "-" };
  } finally {
    await desconectarCompartilhamento(host, "c$");
  }
}

/**
 * Equivalente ao instalar_tasy: copia o MSI da rede para o C$ da máquina
 * remota e executa o msiexec em modo silencioso via tarefa agendada
 * (executada como SYSTEM).
 */
export async function instalarTasy(
  hostname: string,
  log: TasyLog,
  progresso: TasyProgresso
): Promise<boolean> {
  const host = hostname.trim();
  if (!host) return false;

  log("[INFO] Copiando instalador do Tasy Native...");
  progresso(0.05, "Conectando na máquina remota...");

  const conectado = await autenticarCompartilhamento(host, "c$", log);
  if (!conectado) {
    log("[ERRO] Falha ao conectar no C$ da máquina remota.");
    return false;
  }

  try {
    const instaladorRede = (await obterInstaladorTasyRede(log)) || TASY_INSTALADOR_REDE;

    if (!(await caminhoExiste(instaladorRede))) {
      log(`[ERRO] Instalador não encontrado na rede: ${instaladorRede}`);
      return false;
    }

    const tempRemoto = `\\\\${host}\\c$\\Temp`;
    await fsp.mkdir(tempRemoto, { recursive: true });

    const destino = path.join(tempRemoto, "TasyNative.msi");
    log(`[INFO] Copiando ${instaladorRede}`);
    await fsp.copyFile(instaladorRede, destino);
    log("[OK] Instalador copiado.");
    progresso(0.25, "Executando instalação...");

    const iniciou = await executarTarefaRemota(
      host,
      `TasyInstall_${host}`,
      "msiexec.exe /i C:\\Temp\\TasyNative.msi /qn /norestart",
      log
    );

    if (!iniciou) {
      log("[ERRO] Falha ao iniciar a instalação remota.");
      return false;
    }

    log("[OK] Instalação iniciada.");

    for (let i = 0; i < 24; i++) {
      await sleep(5000);
      if (await caminhoExiste(caminhoTasyRemoto(host))) {
        log("[OK] Tasy Native instalado com sucesso.");
        progresso(1, "✅ Instalação concluída");
        return true;
      }
      progresso(0.25 + (i / 24) * 0.7, `Aguardando instalação... ${i + 1}/24`);
    }

    log("[ERRO] Tempo limite aguardando a instalação do Tasy Native.");
    return false;
  } catch (erro) {
    log(`[ERRO] Instalação: ${mensagemErro(erro)}`);
    return false;
  } finally {
    await desconectarCompartilhamento(host, "c$");
  }
}

/**
 * Equivalente ao desinstalar_tasy: executa a rotina de remoção do Tasy
 * Native como SYSTEM e confirma o resultado pelo arquivo de retorno.
 */
export async function desinstalarTasy(
  hostname: string,
  log: TasyLog,
  progresso: TasyProgresso
): Promise<boolean> {
  const host = hostname.trim();
  if (!host) return false;

  log("[INFO] Iniciando desinstalação do Tasy Native...");
  progresso(0.1, "Preparando desinstalação...");

  const conectado = await autenticarCompartilhamento(host, "c$", log);
  if (!conectado) {
    log("[ERRO] Falha ao conectar no C$ da máquina remota.");
    return false;
  }

  const psRemoto = `\\\\${host}\\c$\\Temp\\tasy_uninstall.ps1`;
  const resultadoRemoto = `\\\\${host}\\c$\\Windows\\Temp\\tasy_uninstall_resultado.txt`;

  try {
    await fsp.mkdir(`\\\\${host}\\c$\\Temp`, { recursive: true });
    await fsp.writeFile(psRemoto, PS_UNINSTALL, "utf8");
    log("[OK] Script de desinstalação enviado à máquina remota.");

    const iniciou = await executarTarefaRemota(
      host,
      `TasyUninstall_${host}`,
      "powershell.exe -ExecutionPolicy Bypass -File C:\\Temp\\tasy_uninstall.ps1",
      log
    );

    if (!iniciou) {
      log("[ERRO] Falha ao iniciar a desinstalação remota.");
      return false;
    }

    log("[INFO] Desinstalação iniciada — aguardando conclusão...");

    let retorno = "";
    // A desinstalação do Tasy Native pode levar vários minutos (msiexec)
    for (let i = 0; i < 150; i++) {
      await sleep(2000);
      if (await caminhoExiste(resultadoRemoto)) {
        try {
          retorno = limparBom(await fsp.readFile(resultadoRemoto, "utf8"));
        } catch {
          retorno = "";
        }
        if (retorno) break;
      }
      progresso(0.2 + (i / 150) * 0.7, "Aguardando desinstalação...");
    }

    if (!retorno) {
      log("[ERRO] Tempo limite aguardando o resultado da desinstalação.");
      return false;
    }

    if (retorno.toUpperCase() !== "OK") {
      log(`[ERRO] Desinstalação: ${retorno}`);
      return false;
    }

    if (await caminhoExiste(caminhoTasyRemoto(host))) {
      log("[AVISO] O Tasy Native ainda aparece instalado — verifique manualmente.");
      progresso(1, "⚠ Concluído com aviso");
      return true;
    }

    log("[OK] Tasy Native removido com sucesso.");
    progresso(1, "✅ Desinstalação concluída");
    return true;
  } catch (erro) {
    log(`[ERRO] Desinstalação: ${mensagemErro(erro)}`);
    return false;
  } finally {
    await fsp.rm(psRemoto, { force: true }).catch(() => undefined);
    await fsp.rm(resultadoRemoto, { force: true }).catch(() => undefined);
    await desconectarCompartilhamento(host, "c$");
  }
}

/** Equivalente ao reinstalar_tasy: desinstala, aguarda e instala novamente. */
export async function reinstalarTasy(
  hostname: string,
  log: TasyLog,
  progresso: TasyProgresso
): Promise<boolean> {
  const host = hostname.trim();
  if (!host) return false;

  log("[INFO] Iniciando reinstalação do Tasy Native...");
  progresso(0.05, "Removendo versão atual...");

  const removido = await desinstalarTasy(host, log, (fracao, texto) =>
    progresso(fracao * 0.4, texto)
  );

  if (!removido) {
    log("[AVISO] A desinstalação não foi confirmada — a instalação será tentada assim mesmo.");
  }

  log("[INFO] Aguardando 15 segundos antes de reinstalar...");
  await sleep(15000);

  return instalarTasy(host, log, (fracao, texto) => progresso(0.4 + fracao * 0.6, texto));
}

/**
 * Equivalente ao limpeza_cache_tasy_menu: encontra os perfis com Tasy
 * Native na máquina remota e limpa o cache (.heimdall\modules e demais
 * arquivos) de cada um deles.
 */
export async function limparCacheTasy(
  hostname: string,
  log: TasyLog,
  progresso: TasyProgresso
): Promise<TasyResultadoCache> {
  const host = hostname.trim();
  if (!host) {
    return { ok: false, mensagem: "Informe um hostname.", perfis: [] };
  }

  progresso(0.1, "Listando usuários remotos...");

  const usuarios = await carregarUsuariosRemotos(host, log);
  log(`[INFO] Usuários encontrados: ${usuarios.length}`);

  if (!usuarios.length) {
    return { ok: false, mensagem: "Nenhum usuário encontrado.", perfis: [] };
  }

  const conectado = await autenticarCompartilhamento(host, "c$", log);
  if (!conectado) {
    return {
      ok: false,
      mensagem: "Falha ao conectar no C$ da máquina remota.",
      perfis: []
    };
  }

  const psRemoto = `\\\\${host}\\c$\\Windows\\Temp\\tasy_cache.ps1`;
  const resultadoRemoto = `\\\\${host}\\c$\\Windows\\Temp\\tasy_cache_resultado.txt`;

  try {
    const perfis: string[] = [];

    for (const usuario of usuarios) {
      // apenas nomes de perfil seguros para compor o script remoto
      if (!/^[A-Za-z0-9._-]+$/.test(usuario)) continue;
      if (await caminhoExiste(caminhoCacheUsuario(host, usuario))) {
        perfis.push(usuario);
        log(`[INFO] Tasy encontrado em: ${usuario}`);
      }
    }

    if (!perfis.length) {
      return {
        ok: false,
        mensagem: "Nenhuma instalação do Tasy foi encontrada.",
        perfis: []
      };
    }

    log(`[INFO] Limpando cache Tasy de ${perfis.length} usuário(s)`);
    progresso(0.35, "Enviando script de limpeza...");

    await fsp.mkdir(`\\\\${host}\\c$\\Windows\\Temp`, { recursive: true });
    await fsp.writeFile(psRemoto, psCache(perfis), "utf8");

    const iniciou = await executarTarefaRemota(
      host,
      `TasyCache_${host}`,
      "powershell.exe -ExecutionPolicy Bypass -File C:\\Windows\\Temp\\tasy_cache.ps1",
      log
    );

    if (!iniciou) {
      return { ok: false, mensagem: "Falha ao iniciar limpeza.", perfis };
    }

    log("[INFO] Limpeza iniciada — aguardando resultado...");

    let retorno = "";
    for (let i = 0; i < 60; i++) {
      await sleep(1000);
      if (await caminhoExiste(resultadoRemoto)) {
        try {
          retorno = limparBom(await fsp.readFile(resultadoRemoto, "utf8"));
        } catch {
          retorno = "";
        }
        if (retorno) break;
      }
      progresso(0.45 + (i / 60) * 0.5, "Aguardando limpeza...");
    }

    if (!retorno) {
      return { ok: false, mensagem: "Resultado não encontrado.", perfis };
    }

    if (retorno.toUpperCase() !== "OK") {
      log(`[ERRO] ${retorno}`);
      return { ok: false, mensagem: retorno, perfis };
    }

    log("[OK] Cache Tasy removido com sucesso.");
    progresso(1, "✅ Cache removido");
    return {
      ok: true,
      mensagem: `Cache removido com sucesso.\n\nPerfis limpos: ${perfis.length}\n\n${perfis.join("\n")}`,
      perfis
    };
  } catch (erro) {
    const msg = mensagemErro(erro);
    log(`[ERRO] Limpeza de cache: ${msg}`);
    return { ok: false, mensagem: msg, perfis: [] };
  } finally {
    await fsp.rm(psRemoto, { force: true }).catch(() => undefined);
    await fsp.rm(resultadoRemoto, { force: true }).catch(() => undefined);
    await desconectarCompartilhamento(host, "c$");
  }
}
