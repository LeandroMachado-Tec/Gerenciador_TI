import fsp from "fs/promises";
import { runExe } from "./exec";
import { emitir } from "./events";

/** Arquivo (UNC) com os grupos do Active Directory — um grupo por linha. */
const PASTA_MEMBERS_CSV = "\\\\rdfscl01\\tax$\\M\\ArquivosAtualizados\\members.csv";

/** Cache curto: 5 minutos (não mantém permissões antigas indefinidamente). */
const TTL_CACHE_MS = 5 * 60 * 1000;

/** Cabeçalho reconhecido na primeira linha do CSV (ex.: "members"). */
const CABECALHO = /^(grupo|grupos|group|groups|name|nome|members|member|descricao|descrição)\s*$/i;

export type ResultadoPermissaoAd = "encontrado" | "nao-encontrado" | "inconclusivo";

export interface ResultadoAd {
  resultado: ResultadoPermissaoAd;
  grupoEncontrado?: string;
}

interface CacheAd {
  expira: number;
  grupos: string[] | null;
  membros: Map<string, string[] | null>; // null = grupo falhou na consulta (tentar de novo)
}

const cacheAd: CacheAd = { expira: 0, grupos: null, membros: new Map() };

function log(texto: string): void {
  emitir("evt:log", { escopo: "app", texto, ts: Date.now() });
}

/**
 * Normaliza o login para comparação:
 * "usuario", "DOMINIO\\usuario" e "usuario@dominio" -> "usuario"
 */
export function normalizarLogin(login: string): string {
  let valor = (login || "").trim();
  if (valor.includes("\\")) valor = valor.split("\\").pop() || "";
  if (valor.includes("@")) valor = valor.split("@")[0];
  return valor.toLowerCase();
}

/**
 * Lê e interpreta o members.csv.
 * Estrutura real confirmada: 1ª linha é o cabeçalho ("members") e as
 * demais linhas contêm um nome de grupo por linha. Caso o arquivo
 * use vírgulas, a primeira coluna é considerada.
 */
async function carregarGruposCSV(): Promise<{ grupos: string[]; erro: string | null }> {
  try {
    const conteudo = await fsp.readFile(PASTA_MEMBERS_CSV, "utf8");
    log("[MEMBERS CSV] Arquivo carregado com sucesso");

    const grupos: string[] = [];
    const linhas = conteudo.split(/\r?\n/);
    for (let indice = 0; indice < linhas.length; indice++) {
      const valor = linhas[indice].split(",")[0].trim();
      if (!valor) continue; // ignora linhas vazias
      if (indice === 0 && CABECALHO.test(valor)) continue; // ignora cabeçalho
      if (!grupos.includes(valor)) grupos.push(valor);
    }

    log(`[MEMBERS CSV] Quantidade de grupos encontrados: ${grupos.length}`);

    if (!grupos.length) {
      return { grupos: [], erro: "CSV vazio ou sem grupos válidos." };
    }
    return { grupos, erro: null };
  } catch (erro) {
    const enoent =
      erro instanceof Error && (erro as NodeJS.ErrnoException).code === "ENOENT";
    const msg = enoent
      ? `[MEMBERS CSV] Arquivo não encontrado: ${PASTA_MEMBERS_CSV}`
      : `[MEMBERS CSV] Pasta de rede indisponível: ${
          erro instanceof Error ? erro.message : String(erro)
        }`;
    log(msg);
    return { grupos: [], erro: msg.replace("[MEMBERS CSV] ", "") };
  }
}

/**
 * Consulta os grupos no Active Directory via PowerShell.
 * - Usa Get-ADGroupMember -Recursive quando o módulo ActiveDirectory
 *   está disponível (considera grupos aninhados);
 * - Sem o módulo, faz a mesma verificação por LDAP (memberOf transitivo).
 * - Interrompe na primeira correspondência.
 * - Recebe login e grupos por variáveis de ambiente (nada é concatenado
 *   no comando; a senha nunca é enviada nem registrada).
 */
const SCRIPT_GRUPOS = [
  "$ErrorActionPreference = 'Continue'",
  "function Esc-Ldap([string]$s) {",
  "  $s = $s -replace '\\\\', '\\5c'",
  "  $s = $s -replace '\\(', '\\28'",
  "  $s = $s -replace '\\)', '\\29'",
  "  $s = $s -replace '\\*', '\\2a'",
  "  return $s",
  "}",
  "$grupos = $env:GTI_GRUPOS -split \"`n\" | ForEach-Object { $_.Trim() } | Where-Object { $_ }",
  "$alvo = $env:GTI_LOGIN",
  "if ($alvo -match '\\\\') { $alvo = $alvo.Split('\\')[-1] }",
  "if ($alvo -match '@') { $alvo = $alvo.Split('@')[0] }",
  "$alvo = $alvo.ToLowerInvariant()",
  "$moduloOk = $null -ne (Get-Module -ListAvailable ActiveDirectory)",
  "if ($moduloOk) {",
  "  $consultados = 0",
  "  $falhados = 0",
  "  foreach ($g in $grupos) {",
  '    Write-Output "[GRUPO AD] Consultando grupo: $g"',
  "    try {",
  "      $membros = @(Get-ADGroupMember -Identity $g -Recursive -ErrorAction Stop | Where-Object { $_.objectClass -eq 'user' } | ForEach-Object { $_.SamAccountName })",
  "      $consultados++",
  '      Write-Output "[GRUPO AD] Consulta concluída: $g"',
  '      Write-Output ("MEMBROS_GRUPO=" + $g + "|" + ($membros -join ","))',
  "      $achou = $membros | Where-Object { $_.ToLowerInvariant() -eq $alvo }",
  "      if ($achou) {",
  '        Write-Output ("ENCONTRADO_EM=" + $g)',
  "        exit 0",
  "      }",
  "    } catch {",
  "      $falhados++",
  '      Write-Output "[ERRO GRUPO AD] Grupo $g não pôde ser consultado: $($_.Exception.Message)"',
  "    }",
  "  }",
  '  Write-Output ("CONSULTADOS=" + $consultados)',
  '  Write-Output ("FALHADOS=" + $falhados)',
  '  Write-Output "NAO_ENCONTRADO"',
  "  exit 0",
  "}",
  'Write-Output "[INFO] Módulo ActiveDirectory indisponível — usando consulta LDAP"',
  "try {",
  "  $root = New-Object System.DirectoryServices.DirectoryEntry",
  "  if (-not $root.distinguishedName) { throw \"Falha ao conectar no controlador de domínio\" }",
  "  $buscador = New-Object System.DirectoryServices.DirectorySearcher($root)",
  '  $buscador.Filter = "(&(objectCategory=person)(objectClass=user)(sAMAccountName=" + (Esc-Ldap $alvo) + "))"',
  '  $buscador.PropertiesToLoad.AddRange(@("distinguishedName", "memberOf"))',
  "  $achado = $buscador.FindOne()",
  '  if (-not $achado) { Write-Output "LDAP_FALHOU=Usuário não localizado no Active Directory"; exit 0 }',
  "  $fila = New-Object System.Collections.Queue",
  '  foreach ($m in $achado.Properties["memberof"]) { $fila.Enqueue([string]$m) }',
  "  $alvos = @{}",
  "  foreach ($g in $grupos) { $alvos[$g.ToLowerInvariant()] = $g }",
  "  $vistos = @{}",
  "  while ($fila.Count -gt 0) {",
  "    $dn = [string]$fila.Dequeue()",
  "    $chaveDn = $dn.ToLowerInvariant()",
  "    if ($vistos.ContainsKey($chaveDn)) { continue }",
  "    $vistos[$chaveDn] = $true",
  '    $cn = ""',
  "    if ($dn -match '^CN=([^,]+)') { $cn = $Matches[1] }",
  "    $cnChave = $cn.ToLowerInvariant()",
  "    if ($alvos.ContainsKey($cnChave)) {",
  '      Write-Output ("ENCONTRADO_EM=" + $alvos[$cnChave])',
  "      exit 0",
  "    }",
  "    $buscadorGrupo = New-Object System.DirectoryServices.DirectorySearcher($root)",
  '    $buscadorGrupo.Filter = "(distinguishedName=" + (Esc-Ldap $dn) + ")"',
  '    $buscadorGrupo.PropertiesToLoad.AddRange(@("memberOf"))',
  "    $res = $buscadorGrupo.FindOne()",
  "    if ($res) {",
  '      foreach ($m in $res.Properties["memberof"]) {',
  "        $mdn = [string]$m",
  "        if (-not $vistos.ContainsKey($mdn.ToLowerInvariant())) { $fila.Enqueue($mdn) }",
  "      }",
  "    }",
  "  }",
  '  Write-Output "LDAP_OK"',
  '  Write-Output "NAO_ENCONTRADO"',
  "  exit 0",
  "} catch {",
  '  Write-Output ("LDAP_FALHOU=" + $_.Exception.Message)',
  "  exit 0",
  "}"
].join("\n");

/**
 * Verifica se o usuário é integrante de algum grupo do members.csv.
 * Retorna "encontrado", "nao-encontrado" (conclusivo) ou "inconclusivo"
 * (falha de infraestrutura — não deve ser tratado como "sem permissão").
 */
export async function verificarPermissaoAd(usuario: string): Promise<ResultadoAd> {
  const usuarioLimpo = normalizarLogin(usuario);
  const exibicao = usuario.includes("\\")
    ? usuario
    : `REDEDOR\\${usuario.trim()}`;
  log(`[VALIDAÇÃO AD] Iniciando validação de: ${exibicao}`);

  // Cache expirado -> descarta lista de grupos e membros
  if (Date.now() > cacheAd.expira) {
    cacheAd.expira = Date.now() + TTL_CACHE_MS;
    cacheAd.grupos = null;
    cacheAd.membros.clear();
  }

  // 1) Lista de grupos (com cache curto)
  if (!cacheAd.grupos) {
    const { grupos, erro } = await carregarGruposCSV();
    if (erro || !grupos.length) {
      log("[VALIDAÇÃO INCONCLUSIVA] Nenhum grupo pôde ser consultado");
      if (erro) log(`[VALIDAÇÃO INCONCLUSIVA] Motivo: ${erro}`);
      return { resultado: "inconclusivo" };
    }
    cacheAd.grupos = grupos;
  }
  const grupos = cacheAd.grupos;

  // 2) Cache de membros: resolve sem consultar o AD novamente
  for (const grupo of grupos) {
    const membros = cacheAd.membros.get(grupo);
    if (membros && membros.some((m) => m.toLowerCase() === usuarioLimpo)) {
      log(`[PERMISSÃO ADM] Usuário ${usuarioLimpo} encontrado no grupo ${grupo} (cache)`);
      return { resultado: "encontrado", grupoEncontrado: grupo };
    }
  }

  // 3) Grupos ainda não consultados com sucesso (falhas anteriores são retestadas)
  const pendentes = grupos.filter(
    (g) => !cacheAd.membros.has(g) || cacheAd.membros.get(g) === null
  );

  if (!pendentes.length) {
    log("[PERMISSÃO ADM] Usuário não encontrado nos grupos configurados");
    return { resultado: "nao-encontrado" };
  }

  // 4) Consulta ao Active Directory (para na primeira correspondência)
  const r = await runExe(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand",
      Buffer.from(SCRIPT_GRUPOS, "utf16le").toString("base64")],
    120000,
    { GTI_GRUPOS: pendentes.join("\n"), GTI_LOGIN: usuario }
  );

  let encontrado: string | null = null;
  let consultados = 0;
  let ldapOk = false;
  let ldapFalhou: string | null = null;

  for (const linhaBruta of r.stdout.split(/\r?\n/)) {
    const linha = linhaBruta.trim();
    if (!linha) continue;

    if (linha.startsWith("MEMBROS_GRUPO=")) {
      const conteudo = linha.slice("MEMBROS_GRUPO=".length);
      const separador = conteudo.indexOf("|");
      const grupo = separador >= 0 ? conteudo.slice(0, separador) : conteudo;
      const lista = separador >= 0 ? conteudo.slice(separador + 1) : "";
      cacheAd.membros.set(
        grupo,
        lista ? lista.split(",").map((m) => m.trim()).filter(Boolean) : []
      );
      continue;
    }
    if (linha.startsWith("ENCONTRADO_EM=")) {
      encontrado = linha.slice("ENCONTRADO_EM=".length);
      continue;
    }
    if (linha === "LDAP_OK") {
      ldapOk = true;
      continue;
    }
    if (linha.startsWith("LDAP_FALHOU=")) {
      ldapFalhou = linha.slice("LDAP_FALHOU=".length);
      continue;
    }
    if (linha.startsWith("CONSULTADOS=")) {
      consultados = parseInt(linha.slice("CONSULTADOS=".length), 10) || 0;
      continue;
    }
    if (linha === "NAO_ENCONTRADO" || linha === "FIM") continue;

    // Demais linhas são logs do PowerShell ([GRUPO AD], [ERRO GRUPO AD], ...)
    log(linha);
  }

  if (encontrado) {
    log(`[PERMISSÃO ADM] Usuário ${usuarioLimpo} encontrado no grupo ${encontrado}`);
    return { resultado: "encontrado", grupoEncontrado: encontrado };
  }

  const conclusivo = consultados > 0 || ldapOk;
  if (!conclusivo) {
    if (ldapFalhou) log(`[VALIDAÇÃO INCONCLUSIVA] Motivo: ${ldapFalhou}`);
    log("[VALIDAÇÃO INCONCLUSIVA] Nenhum grupo pôde ser consultado");
    return { resultado: "inconclusivo" };
  }

  log("[PERMISSÃO ADM] Usuário não encontrado nos grupos configurados");
  return { resultado: "nao-encontrado" };
}
