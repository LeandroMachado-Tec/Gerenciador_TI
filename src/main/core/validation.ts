import { credObter } from "./credentials";
import { runExe } from "./exec";
import { emitir } from "./events";
import { verificarPermissaoAd } from "./adGroups";

export interface CredencialValidacao {
  valido: boolean;
  motivo: string;
  usuario: string | null;
}

const DOMINIO = "REDEDOR";

const SCRIPT_LOGON = [
  "$src = @'",
  "using System;",
  "using System.Runtime.InteropServices;",
  "public static class WinLogon {",
  '  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)]',
  "  public static extern bool LogonUser(string user, string domain, string pass, int type, int provider, out IntPtr token);",
  '  [DllImport("kernel32.dll", SetLastError=true)]',
  "  public static extern bool CloseHandle(IntPtr h);",
  "}",
  "'@",
  "Add-Type -TypeDefinition $src",
  "$tok = [IntPtr]::Zero",
  "$ok = [WinLogon]::LogonUser($env:GTI_USER, $env:GTI_DOM, $env:GTI_PASS, 3, 0, [ref]$tok)",
  'if (-not $ok) { Write-Output ("LOGON_FAIL " + [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()); exit }',
  'Write-Output "LOGON_OK"',
  "[void][WinLogon]::CloseHandle($tok)"
].join("\n");

function codificarScript(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

function mapearErroLogon(codigo: string): string {
  const codigosInvalida = ["1326", "1327", "1328", "1329", "1330", "1331"];
  if (codigosInvalida.includes(codigo)) return "Senha expirada ou credencial inválida";
  if (codigo === "1311") return "Servidor de validação indisponível";
  return "Falha ao validar credencial";
}

/**
 * Equivalente ao validar_credencial_adm do gui.py:
 * valida formato do usuário (sem ADM local, domínio REDEDOR), faz um
 * logon de rede LSA com as credenciais — exatamente como
 * win32security.LogonUser(usuario, "REDEDOR", senha, LOGON_NETWORK) —
 * e, em seguida, verifica se o usuário é integrante de algum dos
 * grupos declarados em \\rdfscl01\tax$\M\ArquivosAtualizados\members.csv
 * (consulta ao Active Directory com grupos aninhados — ver adGroups.ts).
 *
 * A senha é passada por variável de ambiente (não aparece na linha
 * de comando nem nos logs) e os scripts são enviados codificados
 * (-EncodedCommand), imunes a caracteres especiais.
 */
export async function validarCredencialAdm(): Promise<CredencialValidacao> {
  const { usuario, senha } = credObter();

  if (!usuario || !senha) {
    return { valido: false, motivo: "Nenhuma credencial cadastrada", usuario };
  }

  const usuarioLower = usuario.toLowerCase();
  const nomePc = (process.env.COMPUTERNAME || "").toLowerCase();

  if (usuarioLower.startsWith(".\\") || usuarioLower.startsWith("localhost\\")) {
    return { valido: false, motivo: "Administrador local não permitido", usuario };
  }

  if (nomePc && usuarioLower.startsWith(`${nomePc}\\`)) {
    return { valido: false, motivo: "Administrador local não permitido", usuario };
  }

  if (usuario.includes("\\")) {
    const dominio = usuario.split("\\")[0];
    if (dominio.toUpperCase() !== DOMINIO) {
      return { valido: false, motivo: `Domínio não permitido: ${dominio}`, usuario };
    }
  }

  // Mesmo comportamento do Python: usuario_limpo + domínio fixo REDEDOR
  const usuarioLimpo = usuario.includes("\\") ? usuario.split("\\")[1] : usuario;

  try {
    const r = await runExe(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", codificarScript(SCRIPT_LOGON)],
      30000,
      { GTI_USER: usuarioLimpo, GTI_DOM: DOMINIO, GTI_PASS: senha }
    );

    const saida = (r.stdout || "").trim();

    if (saida.includes("LOGON_FAIL")) {
      const codigo = saida.split("LOGON_FAIL")[1]?.trim().split(/\s+/)[0] || "0";
      const motivo = mapearErroLogon(codigo);
      emitir("evt:log", {
        escopo: "app",
        texto: `[ERRO] ${motivo} (código ${codigo}) — usuário: ${usuarioLimpo}`,
        ts: Date.now()
      });
      return { valido: false, motivo, usuario };
    }

    if (!saida.includes("LOGON_OK")) {
      const detalhe = (r.stdout + " " + r.stderr).trim();
      emitir("evt:log", {
        escopo: "app",
        texto: `[ERRO] Falha ao validar credencial${detalhe ? ` — ${detalhe}` : ""}`,
        ts: Date.now()
      });
      return { valido: false, motivo: "Falha ao validar credencial", usuario };
    }

    // ------------------------------------------------------------------
    // Permissão administrativa: usuário deve constar em um dos grupos
    // listados em \\rdfscl01\tax$\M\ArquivosAtualizados\members.csv
    // (consulta no Active Directory, com grupos aninhados).
    // ------------------------------------------------------------------
    const permissao = await verificarPermissaoAd(usuario);

    if (permissao.resultado === "encontrado") {
      return { valido: true, motivo: "Credencial válida", usuario };
    }

    if (permissao.resultado === "inconclusivo") {
      // Falha técnica: não reportar "sem permissão administrativa"
      return {
        valido: false,
        motivo: "Servidor de validação indisponível — validação de permissões inconclusiva",
        usuario
      };
    }

    return { valido: false, motivo: "Usuário sem permissões administrativas", usuario };
  } catch (erro) {
    emitir("evt:log", {
      escopo: "app",
      texto: `[ERRO] Falha ao validar credencial — ${erro instanceof Error ? erro.message : String(erro)}`,
      ts: Date.now()
    });
    return { valido: false, motivo: "Falha ao validar credencial", usuario };
  }
}
