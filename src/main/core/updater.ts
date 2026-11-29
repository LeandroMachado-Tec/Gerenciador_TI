import { app } from "electron";
import { spawn } from "child_process";
import fsp from "fs/promises";
import { createReadStream, createWriteStream } from "fs";
import { pipeline } from "stream/promises";
import path from "path";

/** Pasta na rede onde as versões são publicadas (Publicar_Versao.bat). */
const PASTA_ATUALIZACOES = "\\\\rdfscl01\\tax$\\M\\Programas\\GerenciadorTI";

export interface EstadoAtualizacao {
  disponivel: boolean;
  versaoLocal: string;
  versaoNova: string | null;
  arquivo: string | null;
  mensagem?: string;
}

function compararVersoes(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

function limpar(valor: string | undefined): string | null {
  if (!valor) return null;
  return valor.trim().replace(/^['"]|['"]$/g, "") || null;
}

/**
 * Verifica se há versão nova lendo o latest.yml publicado na pasta da rede.
 * Estrutura esperada (gerada pelo electron-builder + Publicar_Versao.bat):
 *
 *   version: 1.0.5
 *   path: Gerenciador TI Setup 1.0.5.exe
 */
export async function verificarAtualizacao(): Promise<EstadoAtualizacao> {
  const versaoLocal = app.getVersion();

  try {
    const conteudo = await fsp.readFile(
      path.join(PASTA_ATUALIZACOES, "latest.yml"),
      "utf8"
    );

    const mVersao = conteudo.match(/^version:\s*(.+)$/m);
    const mPath = conteudo.match(/^path:\s*(.+)$/m);
    const versaoNova = mVersao ? limpar(mVersao[1]) : null;

    if (!versaoNova) {
      return {
        disponivel: false,
        versaoLocal,
        versaoNova: null,
        arquivo: null,
        mensagem: "latest.yml inválido (sem versão)."
      };
    }

    if (compararVersoes(versaoNova, versaoLocal) > 0) {
      const nomeArquivo = limpar(mPath?.[1]) || `Gerenciador TI Setup ${versaoNova}.exe`;
      return {
        disponivel: true,
        versaoLocal,
        versaoNova,
        arquivo: path.join(PASTA_ATUALIZACOES, nomeArquivo)
      };
    }

    return { disponivel: false, versaoLocal, versaoNova, arquivo: null };
  } catch (erro) {
    return {
      disponivel: false,
      versaoLocal,
      versaoNova: null,
      arquivo: null,
      mensagem:
        erro instanceof Error && "code" in erro && (erro as NodeJS.ErrnoException).code === "ENOENT"
          ? "Nenhuma versão publicada ainda."
          : `Repositório de atualizações indisponível (${PASTA_ATUALIZACOES}).`
    };
  }
}

/** Etapas da atualização do programa. */
export type EtapaAtualizacao = "preparando" | "copiando" | "instalando" | "concluido" | "erro";

/** Progresso detalhado da atualização (barra de progresso do instalador). */
export interface ProgressoAtualizacao {
  etapa: EtapaAtualizacao;
  percentual: number;
  bytes: number;
  total: number;
  velocidade: number;
  mensagem: string;
}

/**
 * Executa o instalador em modo silencioso (NSIS /S):
 * copia para %TEMP% (evita bloqueio de execução direta de UNC
 * e queda de rede durante a instalação), inicia desacoplado
 * e encerra o aplicativo.
 *
 * A cópia é feita em blocos para reportar o progresso real
 * (percentual, bytes transferidos e velocidade) durante o download.
 */
export async function instalarAtualizacao(
  arquivo: string,
  aoProgresso?: (p: ProgressoAtualizacao) => void
): Promise<boolean> {
  const reportar = (p: Partial<ProgressoAtualizacao> & { etapa: EtapaAtualizacao }): void => {
    aoProgresso?.({
      percentual: 0,
      bytes: 0,
      total: 0,
      velocidade: 0,
      mensagem: "",
      ...p
    });
  };

  try {
    await fsp.access(arquivo);
  } catch {
    reportar({
      etapa: "erro",
      mensagem: "Instalador não encontrado na pasta de atualizações da rede."
    });
    return false;
  }

  const m = arquivo.match(/(\d+(?:\.\d+)+)/);
  const destino = path.join(
    app.getPath("temp"),
    `GerenciadorTI-Setup-${m ? m[1] : "nova"}.exe`
  );

  reportar({ etapa: "preparando", mensagem: "Preparando o instalador..." });

  let total = 0;
  try {
    total = (await fsp.stat(arquivo)).size;
  } catch {
    total = 0;
  }

  // Copia em blocos, reportando o progresso real da transferência.
  let transferred = 0;
  let bytesMedida = 0;
  let ultimaMedida = Date.now();
  let velocidade = 0;

  try {
    const origem = createReadStream(arquivo, { highWaterMark: 1024 * 1024 });

    origem.on("data", (chunk: string | Buffer) => {
      transferred += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
      bytesMedida += chunk.length;
      const agora = Date.now();
      const decorrido = agora - ultimaMedida;
      if (decorrido >= 250) {
        velocidade = (bytesMedida / decorrido) * 1000;
        bytesMedida = 0;
        ultimaMedida = agora;
        reportar({
          etapa: "copiando",
          percentual: total ? Math.min(100, (transferred / total) * 100) : 0,
          bytes: transferred,
          total,
          velocidade,
          mensagem: "Baixando o instalador da rede..."
        });
      }
    });

    await pipeline(origem, createWriteStream(destino));
  } catch (erro) {
    reportar({
      etapa: "erro",
      mensagem:
        erro instanceof Error ? erro.message : "Falha ao copiar o instalador da rede."
    });
    return false;
  }

  reportar({
    etapa: "copiando",
    percentual: 100,
    bytes: transferred,
    total: total || transferred,
    velocidade,
    mensagem: "Instalador baixado com sucesso."
  });

  reportar({
    etapa: "instalando",
    percentual: 100,
    bytes: transferred,
    total: total || transferred,
    mensagem: "Iniciando a instalação..."
  });

  try {
    const filho = spawn(destino, ["/S"], {
      detached: true,
      stdio: "ignore",
      windowsHide: false
    });
    filho.unref();
  } catch {
    reportar({ etapa: "erro", mensagem: "Não foi possível iniciar o instalador." });
    return false;
  }

  reportar({
    etapa: "concluido",
    percentual: 100,
    bytes: transferred,
    total: total || transferred,
    mensagem: "Instalador iniciado — o aplicativo será fechado automaticamente."
  });

  // Dá tempo do instalador iniciar e encerra o app
  setTimeout(() => {
    app.quit();
  }, 2500);

  return true;
}
