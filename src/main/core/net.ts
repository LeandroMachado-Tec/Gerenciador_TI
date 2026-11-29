import * as dns from "dns";
import * as fs from "fs";
import fsp from "fs/promises";
import iconv from "iconv-lite";
import { credObter } from "./credentials";
import { runCmd, runExe } from "./exec";

export interface PingResultado {
  online: boolean;
  tempo: number | null;
}

/** Equivalente ao scanner_ping: 1 pacote ICMP com 1,2s de timeout. */
export async function pingHost(host: string, grupo?: string): Promise<PingResultado> {
  try {
    const r = await runExe("ping", ["-n", "1", "-w", "1200", host], 10000, undefined, grupo);
    if (r.code !== 0) return { online: false, tempo: null };
    const m = r.stdout.match(/(?:tempo|time)[=<]\s*(\d+)\s*ms/i);
    return { online: true, tempo: m ? parseInt(m[1], 10) : null };
  } catch {
    return { online: false, tempo: null };
  }
}

/** Equivalente a ping de verificação simples (apenas online/offline). */
export async function pingSimples(host: string): Promise<boolean> {
  try {
    const r = await runExe("ping", ["-n", "1", host], 10000);
    return r.code === 0;
  } catch {
    return false;
  }
}

/** Equivalente ao obter_mac_arp. */
export async function obterMacArp(ip: string, grupo?: string): Promise<string | null> {
  try {
    const r = await runCmd(`arp -a ${ip}`, 30000, grupo);
    const m = r.stdout.match(/([0-9A-Fa-f]{2}-){5}[0-9A-Fa-f]{2}/);
    return m ? m[0].toUpperCase() : null;
  } catch {
    return null;
  }
}

/** Estabelece a sessão IPC$ com as credenciais armazenadas (mantém ativa). */
export async function conectarIpc(hostname: string, grupo?: string): Promise<boolean> {
  const { usuario, senha } = credObter();
  if (!usuario || !senha) return false;
  const r = await runExe(
    "net",
    [
      "use",
      `\\\\${hostname}\\ipc$`,
      senha,
      `/user:${normalizarUsuarioDominio(usuario)}`,
      "/persistent:no"
    ],
    45000,
    undefined,
    grupo
  );
  return r.code === 0;
}

/** Encerra a sessão IPC$ do host. */
export async function desconectarIpc(hostname: string, grupo?: string): Promise<void> {
  await runExe("net", ["use", `\\\\${hostname}\\ipc$`, "/delete", "/y"], 15000, undefined, grupo);
}

/** Equivalente ao obter_hostname_nbt (nbtstat). */
export async function obterHostnameNbt(ip: string, grupo?: string): Promise<string | null> {
  try {
    const r = await runCmd(`nbtstat -A ${ip}`, 30000, grupo);
    for (const linhaBruta of r.stdout.split("\n")) {
      const linha = linhaBruta.trim();
      if (linha.includes("<00>") && linha.toUpperCase().includes("UNIQUE")) {
        const partes = linha.split(/\s+/);
        if (partes.length && partes[0]) return partes[0].toUpperCase();
      }
    }
  } catch {
    /* ignora */
  }
  return null;
}

/** Equivalente ao obter_hostname_e_ip (resolve hostname <-> IP). */
export async function resolveHost(valor: string): Promise<{ hostname: string; ip: string }> {
  try {
    const partes = valor.split(".");
    const ehIp = partes.length === 4 && partes.every((p) => /^\d+$/.test(p));
    if (ehIp) {
      const nomes = await dns.promises.reverse(valor);
      return { hostname: nomes[0] || valor, ip: valor };
    }
    const res = await dns.promises.lookup(valor);
    return { hostname: valor, ip: res.address };
  } catch {
    return { hostname: valor, ip: "-" };
  }
}

/** Identificação completa de um equipamento: nome e IP. */
export interface IdentificacaoRemota {
  hostname: string;
  ip: string;
}

const SCRIPT_IDENTIFICACAO = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$p = ConvertTo-SecureString $env:GTI_SENHA -AsPlainText -Force",
  "$c = New-Object System.Management.Automation.PSCredential($env:GTI_USER, $p)",
  "$h = $env:GTI_HOST",
  "$opt = New-CimSessionOption -Protocol DCOM",
  "$s = New-CimSession -ComputerName $h -Credential $c -SessionOption $opt",
  "$cs = Get-CimInstance -CimSession $s -ClassName Win32_ComputerSystem",
  'Write-Output ("NOME=" + $cs.Name)',
  "$cfg = Get-CimInstance -CimSession $s -ClassName Win32_NetworkAdapterConfiguration -Filter \"IPEnabled=True\"",
  "$ipv4 = @($cfg | ForEach-Object { $_.IPAddress } | Where-Object { $_ -match '^\\d{1,3}(\\.\\d{1,3}){3}$' -and $_ -notlike '169.254.*' })",
  'Write-Output ("IPV4=" + ($ipv4 -join ","))',
  "Remove-CimSession $s"
].join("\n");

/**
 * Descobre o nome e o IP de um equipamento via CIM/DCOM (usa as credenciais
 * salvas). É o complemento do resolveHost (que só usa DNS).
 */
export async function identificarRemoto(host: string): Promise<IdentificacaoRemota> {
  const { usuario, senha } = credObter();
  if (!usuario || !senha || !host) return { hostname: "", ip: "" };

  const encoded = Buffer.from(SCRIPT_IDENTIFICACAO, "utf16le").toString("base64");

  try {
    const r = await runExe(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      45000,
      {
        GTI_USER: normalizarUsuarioDominio(usuario),
        GTI_SENHA: senha,
        GTI_HOST: host
      }
    );

    const linha = (prefixo: string): string => {
      const m = r.stdout.match(new RegExp(`${prefixo}=(.*)`, "i"));
      return m ? m[1].trim() : "";
    };

    const nome = linha("NOME").split("\\")[0].trim();
    const ip = linha("IPV4").split(",")[0].trim();

    return { hostname: nome, ip };
  } catch {
    return { hostname: "", ip: "" };
  }
}

/** Normaliza o nome do equipamento: sem domínio e em maiúsculas (padrão dos cadastros). */
function nomeCurto(valor: string): string {
  return String(valor || "")
    .trim()
    .replace(/\.$/, "")
    .split(".")[0]
    .toUpperCase();
}

/**
 * Resolução só por DNS (rápida, sem CIM/DCOM) — usada para comparar
 * muitos registros sem travar a interface.
 */
export async function resolverRapido(host: string): Promise<{ hostname: string; ip: string }> {
  const alvo = String(host || "").trim();
  if (!alvo) return { hostname: "", ip: "" };

  const ehIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(alvo);

  try {
    if (ehIp) {
      const nomes = await dns.promises.reverse(alvo);
      return { hostname: nomeCurto(nomes[0] || ""), ip: alvo };
    }
    const res = await dns.promises.lookup(alvo, { family: 4 });
    return { hostname: nomeCurto(alvo), ip: res.address };
  } catch {
    return { hostname: "", ip: "" };
  }
}

/**
 * Descobre o dado que falta no cadastro do painel:
 * - cadastrado com IP    -> devolve o hostname;
 * - cadastrado com nome  -> devolve o IP.
 * Usa DNS primeiro (rápido) e CIM/DCOM como reserva (funciona mesmo
 * sem registro PTR ou com o DNS indisponível).
 */
export async function resolverComplemento(host: string): Promise<IdentificacaoRemota> {
  const alvo = String(host || "").trim();
  if (!alvo) return { hostname: "", ip: "" };

  const ehIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(alvo);

  let hostname = "";
  let ip = "";

  try {
    if (ehIp) {
      ip = alvo;
      const nomes = await dns.promises.reverse(alvo);
      hostname = nomeCurto(nomes[0] || "");
    } else {
      hostname = nomeCurto(alvo);
      const res = await dns.promises.lookup(alvo, { family: 4 });
      ip = res.address;
    }
  } catch {
    /* sem resposta de DNS — tenta o CIM */
  }

  if (ehIp && !hostname) {
    const remota = await identificarRemoto(alvo);
    hostname = nomeCurto(remota.hostname);
    if (!ip) ip = remota.ip;
  } else if (!ehIp && !ip) {
    const remota = await identificarRemoto(alvo);
    ip = remota.ip;
    if (!hostname) hostname = nomeCurto(remota.hostname);
  }

  return { hostname, ip };
}

const USUARIOS_IGNORADOS = new Set([
  "public",
  "default",
  "default user",
  "all users",
  "todos os usuários",
  "desktop.ini",
  "usuário padrão",
  "defaultuser0"
]);

/**
 * Garante o formato DOMINIO\usuario — o Python sempre validava/listava
 * com o domínio REDEDOR (LogonUser / normalizar_credencial), então aqui
 * a normalização é obrigatória para o comportamento ficar idêntico.
 */
export function normalizarUsuarioDominio(usuario: string): string {
  if (!usuario) return usuario;
  if (!usuario.includes("\\")) return `REDEDOR\\${usuario}`;
  return usuario;
}

/** Equivalente ao carregar_usuarios_remotos: lista perfis em \\host\c$\Users. */
export async function carregarUsuariosRemotos(
  hostname: string,
  log?: (t: string) => void,
  grupo?: string
): Promise<string[]> {
  const usuarios: string[] = [];
  const { usuario, senha } = credObter();

  if (!usuario || !senha) {
    if (log) log("[ERRO] Credenciais administrativas não configuradas.");
    return usuarios;
  }

  const credUsuario = normalizarUsuarioDominio(usuario);
  const alvo = `\\\\${hostname}\\ipc$`;

  try {
    // Autenticação explícita (sem shell -> imune a caracteres especiais da senha)
    const autenticacao = await runExe(
      "net",
      ["use", alvo, senha, `/user:${credUsuario}`, "/persistent:no"],
      45000,
      undefined,
      grupo
    );

    if (autenticacao.code !== 0) {
      const detalhe = (autenticacao.stdout + " " + autenticacao.stderr).trim();
      if (log) {
        log(
          `[ERRO] Falha na autenticação em ${hostname} (código ${autenticacao.code}). ` +
            `${detalhe || "Sem detalhes do sistema."}`
        );
      }
      return usuarios;
    }

    const pasta = `\\\\${hostname}\\c$\\Users`;

    let nomes: string[] = [];
    try {
      nomes = await fsp.readdir(pasta);
    } catch (erro) {
      if (log) {
        log(`[ERRO] Não foi possível listar ${pasta}: ${erro instanceof Error ? erro.message : String(erro)}`);
      }
      return usuarios;
    }

    for (const nome of nomes) {
      if (USUARIOS_IGNORADOS.has(nome.toLowerCase())) continue;
      try {
        const info = await fsp.stat(`${pasta}\\${nome}`);
        if (info.isDirectory()) usuarios.push(nome);
      } catch {
        /* ignora entradas inacessíveis */
      }
    }
  } finally {
    await runExe("net", ["use", alvo, "/delete", "/y"], 15000, undefined, grupo);
  }

  return usuarios;
}

const SCRIPT_INVENTARIO = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$p = ConvertTo-SecureString $env:GTI_SENHA -AsPlainText -Force",
  "$c = New-Object System.Management.Automation.PSCredential($env:GTI_USER, $p)",
  "$h = $env:GTI_HOST",
  "$opt = New-CimSessionOption -Protocol DCOM",
  "$s = New-CimSession -ComputerName $h -Credential $c -SessionOption $opt",
  "$bios = Get-CimInstance -CimSession $s -ClassName Win32_BIOS",
  "$cs = Get-CimInstance -CimSession $s -ClassName Win32_ComputerSystem",
  'Write-Output ("SERIAL=" + $bios.SerialNumber)',
  'Write-Output ("MODELO=" + $cs.Model)',
  "Remove-CimSession $s"
].join("\n");

/**
 * Consulta remota de Número de Série (Win32_BIOS) e Modelo
 * (Win32_ComputerSystem) via CIM/DCOM — equivalente ao
 * Get-WmiObject -Class Win32_BIOS -ComputerName sugerido,
 * mas com credenciais explícitas e sem depender do WinRM.
 *
 * A senha é passada por variável de ambiente e o script por
 * -EncodedCommand (imune a caracteres especiais).
 */
export async function obterInventarioRemoto(
  host: string,
  grupo?: string
): Promise<{ serial: string; modelo: string }> {
  const { usuario, senha } = credObter();
  if (!usuario || !senha || !host) return { serial: "-", modelo: "-" };

  const encoded = Buffer.from(SCRIPT_INVENTARIO, "utf16le").toString("base64");

  const r = await runExe(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    45000,
    {
      GTI_USER: normalizarUsuarioDominio(usuario),
      GTI_SENHA: senha,
      GTI_HOST: host
    },
    grupo
  );

  const linha = (prefixo: string): string => {
    const m = r.stdout.match(new RegExp(`${prefixo}=(.*)`, "i"));
    return m ? m[1].trim() : "";
  };

  let serial = linha("SERIAL");
  let modelo = linha("MODELO");

  // Sanidade: saída nunca deve conter o próprio comando
  if (serial.includes("New-Object") || serial.includes("CimSession")) serial = "";
  if (modelo.includes("New-Object") || modelo.includes("CimSession")) modelo = "";

  return {
    serial: serial || "-",
    modelo: modelo || "-"
  };
}

/** Equivalente ao verificar_servico_rustdesk: sc \\host query rustdesk. */
export async function servicoRustdeskExiste(hostname: string): Promise<boolean> {
  const r = await runCmd(`sc \\\\${hostname} query rustdesk > nul 2>&1`);
  return r.code === 0;
}

const SCRIPT_DADOS_PAINEL = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$p = ConvertTo-SecureString $env:GTI_SENHA -AsPlainText -Force",
  "$c = New-Object System.Management.Automation.PSCredential($env:GTI_USER, $p)",
  "$h = $env:GTI_HOST",
  "$opt = New-CimSessionOption -Protocol DCOM",
  "$s = New-CimSession -ComputerName $h -Credential $c -SessionOption $opt",
  "$bios = Get-CimInstance -CimSession $s -ClassName Win32_BIOS",
  "$cs = Get-CimInstance -CimSession $s -ClassName Win32_ComputerSystem",
  "$os = Get-CimInstance -CimSession $s -ClassName Win32_OperatingSystem",
  'Write-Output ("SERIAL=" + $bios.SerialNumber)',
  'Write-Output ("MODELO=" + $cs.Model)',
  "$cfg = Get-CimInstance -CimSession $s -ClassName Win32_NetworkAdapterConfiguration -Filter \"IPEnabled=True\"",
  "$mac = @($cfg | Where-Object { $_.MACAddress } | ForEach-Object { $_.MACAddress } | Where-Object { $_ })[0]",
  'Write-Output ("MAC=" + $mac)',
  "$dias = 0",
  "$horas = 0",
  "if ($os -and $os.LastBootUpTime) {",
  "  $dif = (Get-Date) - $os.LastBootUpTime",
  "  $dias = [math]::Round($dif.TotalDays, 2)",
  "  $horas = [math]::Round($dif.TotalHours, 2)",
  "}",
  'Write-Output ("DIAS=" + [string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0.00}", $dias))',
  'Write-Output ("HORAS=" + [string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0.00}", $horas))',
  "Remove-CimSession $s"
].join("\n");

/**
 * Coleta os dados exibidos no Gerenciador de Painéis: número de série
 * (Win32_BIOS), modelo (Win32_ComputerSystem), endereço MAC
 * (Win32_NetworkAdapterConfiguration) e há quantos dias o equipamento
 * está ligado (LastBootUpTime do Win32_OperatingSystem).
 */
export async function obterDadosPainel(
  host: string
): Promise<{ serial: string; modelo: string; mac: string; diasLigado: number; horasLigado: number }> {
  const { usuario, senha } = credObter();
  if (!usuario || !senha || !host) {
    return { serial: "", modelo: "", mac: "", diasLigado: 0, horasLigado: 0 };
  }

  const encoded = Buffer.from(SCRIPT_DADOS_PAINEL, "utf16le").toString("base64");

  const r = await runExe(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    45000,
    {
      GTI_USER: normalizarUsuarioDominio(usuario),
      GTI_SENHA: senha,
      GTI_HOST: host
    }
  );

  const linha = (prefixo: string): string => {
    const m = r.stdout.match(new RegExp(`${prefixo}=(.*)`, "i"));
    return m ? m[1].trim() : "";
  };

  let serial = linha("SERIAL");
  let modelo = linha("MODELO");
  let mac = linha("MAC");

  if (serial.includes("New-Object") || serial.includes("CimSession")) serial = "";
  if (modelo.includes("New-Object") || modelo.includes("CimSession")) modelo = "";
  if (mac.includes("New-Object") || mac.includes("CimSession")) mac = "";

  return {
    serial: serial || "",
    modelo: modelo || "",
    mac: mac ? mac.toUpperCase() : "",
    diasLigado: Math.round((Number(String(linha("DIAS")).replace(",", ".")) || 0) * 100) / 100,
    horasLigado: Math.round((Number(String(linha("HORAS")).replace(",", ".")) || 0) * 100) / 100
  };
}

const SCRIPT_REINICIAR = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$ProgressPreference = 'SilentlyContinue'",
  "$p = ConvertTo-SecureString $env:GTI_SENHA -AsPlainText -Force",
  "$c = New-Object System.Management.Automation.PSCredential($env:GTI_USER, $p)",
  "$h = $env:GTI_HOST",
  "$opt = New-CimSessionOption -Protocol DCOM",
  "$s = New-CimSession -ComputerName $h -Credential $c -SessionOption $opt",
  "$ok = $false",
  "Write-Output 'REBOOT_ENVIADO'",
  "try {",
  "  $os = Get-CimInstance -CimSession $s -ClassName Win32_OperatingSystem",
  "  if ($os) {",
  "    $r = Invoke-CimMethod -InputObject $os -MethodName Reboot",
  "    if ($r -and $r.ReturnValue -eq 0) { $ok = $true }",
  "  }",
  "} catch { }",
  "if (-not $ok) {",
  "  try {",
  "    $r2 = Invoke-CimMethod -CimSession $s -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine='shutdown.exe /r /t 0 /f'}",
  "    if ($r2 -and $r2.ReturnValue -eq 0) { $ok = $true }",
  "  } catch { }",
  "}",
  "Remove-CimSession $s",
  "if ($ok) { Write-Output 'REBOOT_OK' } else { Write-Output 'REBOOT_FALHOU' }"
].join("\n");

/** Remove blocos CLIXML (serialização XML do PowerShell) da saída. */
function limparClixml(texto: string): string {
  return String(texto || "")
    .replace(/#[<] CLIXML[\s\S]*?#[>]/gi, " ")
    .replace(/<Objs[\s\S]*?<\/Objs>/gi, " ")
    .trim();
}

/** Reinicia o equipamento remoto via CIM/DCOM (usa as credenciais salvas). */
export async function reiniciarRemoto(
  host: string
): Promise<{ ok: boolean; mensagem: string }> {
  const alvo = String(host || "").trim();
  const { usuario, senha } = credObter();

  if (!alvo) return { ok: false, mensagem: "Informe o equipamento." };
  if (!usuario || !senha) {
    return { ok: false, mensagem: "Credenciais administrativas não configuradas." };
  }

  const encoded = Buffer.from(SCRIPT_REINICIAR, "utf16le").toString("base64");

  try {
    const r = await runExe(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      45000,
      {
        GTI_USER: normalizarUsuarioDominio(usuario),
        GTI_SENHA: senha,
        GTI_HOST: alvo
      }
    );

    const saida = limparClixml(`${r.stdout}\n${r.stderr}`);

    // Falha explícita do script tem prioridade
    if (/REBOOT_FALHOU/.test(saida)) {
      const detalhe = extrairErroReinicio(saida);
      return {
        ok: false,
        mensagem:
          `Não foi possível reiniciar o equipamento ${alvo}.` +
          (detalhe ? ` ${detalhe}` : "")
      };
    }

    if (/REBOOT_OK/.test(saida)) {
      return {
        ok: true,
        mensagem: `O comando de reinício foi enviado para ${alvo}. O equipamento irá reiniciar em instantes.`
      };
    }

    // O comando é enviado antes do reinício: se a máquina cair no meio,
    // o pedido já foi disparado e o reinício está em andamento.
    if (/REBOOT_ENVIADO/.test(saida)) {
      return {
        ok: true,
        mensagem: `O comando de reinício foi enviado para ${alvo}. O equipamento irá reiniciar em instantes.`
      };
    }

    const erro = extrairErroReinicio(saida);
    return {
      ok: false,
      mensagem: erro || `Não foi possível reiniciar o equipamento ${alvo}.`
    };
  } catch (erro) {
    return {
      ok: false,
      mensagem: erro instanceof Error ? erro.message : String(erro)
    };
  }
}

/** Extrai a mensagem de erro mais relevante da saída do PowerShell. */
function extrairErroReinicio(saida: string): string {
  const linhas = String(saida || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(REBOOT_\w+)$/.test(l));

  const relevante = linhas.filter(
    (l) =>
      /exception|erro|error|acesso|access|negad|denied|inválid|invalid|não|nao|failed|falha/i.test(
        l
      )
  );

  const escolhido = (relevante.length ? relevante : linhas).slice(-1)[0] || "";
  return escolhido.replace(/\s+/g, " ").slice(0, 300);
}

/** Autentica um compartilhamento UNC com as credenciais armazenadas. */
export async function autenticarCompartilhamento(
  computador: string,
  compartilhamento: string,
  log?: (t: string) => void
): Promise<boolean> {
  const { usuario, senha } = credObter();
  if (!usuario || !senha) {
    if (log) log("[ERRO] Credenciais administrativas não configuradas.");
    return false;
  }
  const credUsuario = normalizarUsuarioDominio(usuario);
  const alvo = `\\\\${computador}\\${compartilhamento}`;

  await runExe("net", ["use", alvo, "/delete", "/y"], 15000);

  const r = await runExe(
    "net",
    ["use", alvo, senha, `/user:${credUsuario}`, "/persistent:no"],
    45000
  );

  if (r.code !== 0) {
    if (log) {
      const saida = (r.stdout + " " + r.stderr).trim();
      log(`[ERRO] Falha na autenticação com as credenciais armazenadas. ${saida}`);
    }
    return false;
  }
  return true;
}

export async function desconectarCompartilhamento(computador: string, compartilhamento: string): Promise<void> {
  await runExe("net", ["use", `\\\\${computador}\\${compartilhamento}`, "/delete", "/y"], 15000);
}

/** Verifica existência de caminho (UNC incluído). */
export async function caminhoExiste(caminhoUnc: string): Promise<boolean> {
  try {
    await fsp.access(caminhoUnc);
    return true;
  } catch {
    return false;
  }
}

const SCRIPT_VERSAO = [
  "$caminho = $env:GTI_CAMINHO",
  "if (Test-Path -LiteralPath $caminho) {",
  "  $vi = (Get-Item -LiteralPath $caminho).VersionInfo",
  "  $v = $vi.FileVersion",
  "  if (-not $v) { $v = $vi.ProductVersion }",
  '  Write-Output ("VERSAO=" + $v)',
  "} else {",
  '  Write-Output "VERSAO="',
  "}"
].join("\n");

/**
 * Equivalente ao obter_versao_arquivo (win32api GetFileVersionInfo):
 * lê FileVersion (fallback ProductVersion) do rustdesk.exe remoto.
 * Usa -EncodedCommand + variável de ambiente (imune a espaços e
 * caracteres especiais do caminho UNC).
 */
export async function obterVersaoArquivo(caminhoUnc: string, grupo?: string): Promise<string> {
  if (!caminhoUnc) return "-";
  try {
    const encoded = Buffer.from(SCRIPT_VERSAO, "utf16le").toString("base64");
    const r = await runExe(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      20000,
      { GTI_CAMINHO: caminhoUnc },
      grupo
    );
    const m = r.stdout.match(/VERSAO=(.*)/i);
    const versao = m ? m[1].trim() : "";
    // Sanidade: a saída nunca deve conter o próprio comando
    if (versao && !versao.includes("Get-Item") && !versao.includes("Test-Path")) {
      return versao;
    }
    return "-";
  } catch {
    return "-";
  }
}

/** Lê um arquivo remoto decodificando cp850 (logs .bat). */
export function lerArquivoCp850(caminhoUnc: string): string | null {
  try {
    const buf = fs.readFileSync(caminhoUnc);
    return iconv.decode(buf, "cp850");
  } catch {
    return null;
  }
}
