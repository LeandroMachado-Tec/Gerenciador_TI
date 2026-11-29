import { execFile, ChildProcess } from "child_process";
import iconv from "iconv-lite";
import { credObter } from "./credentials";

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  erro: string;
}

/**
 * Remove segredos das mensagens de erro do SO (o execFile ecoa a linha de
 * comando completa, incluindo "/P <senha>").
 */
function mascararMensagem(mensagem: string, args: string[]): string {
  let saida = String(mensagem || "");

  const segredos: string[] = [];

  try {
    const { senha } = credObter();
    if (senha) segredos.push(senha);
  } catch {
    /* ignora */
  }

  for (let i = 0; i < args.length - 1; i++) {
    if (/^\/?(p|pwd|password|senha)$/i.test(args[i]) && args[i + 1]) {
      segredos.push(args[i + 1]);
    }
  }

  for (const segredo of segredos) {
    if (segredo && segredo.length >= 3) {
      saida = saida.split(segredo).join("******");
    }
  }

  return saida;
}

/**
 * Processos filhos em execução, agrupados por "grupo de trabalho".
 * Permite encerrar de forma imediata (matar o processo) as operações
 * demoradas — por exemplo, a varredura do IP Scanner.
 */
const processosPorGrupo = new Map<string, Set<ChildProcess>>();

function registrarProcesso(grupo: string, filho: ChildProcess): ChildProcess {
  let conjunto = processosPorGrupo.get(grupo);
  if (!conjunto) {
    conjunto = new Set<ChildProcess>();
    processosPorGrupo.set(grupo, conjunto);
  }
  conjunto.add(filho);
  filho.once("close", () => {
    conjunto?.delete(filho);
  });
  return filho;
}

/**
 * Encerra imediatamente todos os processos do grupo (e os filhos deles).
 * Retorna a quantidade de processos mortos.
 */
export function matarProcessosGrupo(grupo: string): number {
  const conjunto = processosPorGrupo.get(grupo);
  if (!conjunto || conjunto.size === 0) return 0;

  const lista = [...conjunto];
  processosPorGrupo.delete(grupo);

  for (const filho of lista) {
    try {
      filho.kill("SIGKILL");
    } catch {
      /* processo já encerrado */
    }
    if (filho.pid) {
      try {
        execFile("taskkill", ["/pid", String(filho.pid), "/T", "/F"], { windowsHide: true }, () => {
          /* ignora */
        });
      } catch {
        /* ignora */
      }
    }
  }

  return lista.length;
}

/**
 * Executa um comando de forma oculta (sem janela de console),
 * equivalente ao executar_oculto/system_oculto do Python
 * (STARTF_USESHOWWINDOW + CREATE_NO_WINDOW).
 */
export function runCmd(
  comando: string,
  timeoutMs = 30000,
  grupo = "geral"
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const filho = registrarProcesso(
      grupo,
      execFile(
        "cmd.exe",
        ["/d", "/s", "/c", comando],
        {
          windowsHide: true,
          timeout: timeoutMs,
          encoding: "buffer",
          maxBuffer: 10 * 1024 * 1024
        },
        (erro, stdout, stderr) => {
          const code =
            erro && typeof (erro as NodeJS.ErrnoException & { code?: unknown }).code === "number"
              ? ((erro as unknown as { code: number }).code)
              : erro
                ? 1
                : 0;
          resolve({
            code,
            stdout: iconv.decode(stdout as Buffer, "cp850"),
            stderr: iconv.decode(stderr as Buffer, "cp850"),
            erro: erro instanceof Error ? mascararMensagem(erro.message, [comando]) : erro ? String(erro) : ""
          });
        }
      )
    );
    void filho;
  });
}

/** Executa um executável com argumentos em array (sem shell), oculto. */
export function runExe(
  exe: string,
  args: string[],
  timeoutMs = 30000,
  envExtra?: Record<string, string>,
  grupo = "geral"
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const filho = registrarProcesso(
      grupo,
      execFile(
        exe,
        args,
        {
          windowsHide: true,
          timeout: timeoutMs,
          encoding: "buffer",
          maxBuffer: 10 * 1024 * 1024,
          env: envExtra ? { ...process.env, ...envExtra } : undefined
        },
        (erro, stdout, stderr) => {
          const code =
            erro && typeof (erro as NodeJS.ErrnoException & { code?: unknown }).code === "number"
              ? ((erro as unknown as { code: number }).code)
              : erro
                ? 1
                : 0;
          resolve({
            code,
            stdout: iconv.decode(stdout as Buffer, "cp850"),
            stderr: iconv.decode(stderr as Buffer, "cp850"),
            erro: erro instanceof Error ? mascararMensagem(erro.message, args) : erro ? String(erro) : ""
          });
        }
      )
    );
    void filho;
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
