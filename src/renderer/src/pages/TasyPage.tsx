import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useUI } from "../components/ui";
import { useCredencial } from "../App";
import { nivelLinha } from "../components/LogBox";
import {
  IconCheck,
  IconClock,
  IconDownload,
  IconEraser,
  IconLaptop,
  IconPackage,
  IconRefresh,
  IconSearch,
  IconTrash
} from "../components/Icons";

interface LinhaConsole {
  id: number;
  texto: string;
}

interface InfoTasy {
  instalado: boolean;
  caminho: string | null;
  versao: string;
}

let contadorLinhas = 0;

/** Segmentos numéricos da versão (5.7.0 -> [5, 7, 0]). */
function segmentosVersao(versao: string): number[] {
  const m = String(versao || "").match(/(\d+(?:\.\d+){0,2})/);
  if (!m) return [0];
  const partes = m[1].split(".").map((n) => parseInt(n, 10));
  while (partes.length < 3) partes.push(0);
  return partes.slice(0, 3);
}

/** -1 quando a primeira versão é menor, 0 igual, 1 maior. */
function compararVersoes(a: string, b: string): number {
  const pa = segmentosVersao(a);
  const pb = segmentosVersao(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function TasyPage() {
  const ui = useUI();
  const { validarCredencial } = useCredencial();

  const [hostname, setHostname] = useState("");
  const [consoleLinhas, setConsoleLinhas] = useState<LinhaConsole[]>([]);
  const [status, setStatus] = useState("Pronto para executar.");
  const [info, setInfo] = useState<InfoTasy | null>(null);
  const [versaoRepositorio, setVersaoRepositorio] = useState<string>("");
  const [emExecucao, setEmExecucao] = useState(false);
  const [progresso, setProgresso] = useState(0);
  const [relogio, setRelogio] = useState(() =>
    new Date().toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    })
  );

  const hostnameRef = useRef(hostname);
  hostnameRef.current = hostname;
  const emExecucaoRef = useRef(emExecucao);
  emExecucaoRef.current = emExecucao;

  useEffect(() => {
    const intervalo = setInterval(
      () =>
        setRelogio(
          new Date().toLocaleString("pt-BR", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
          })
        ),
      30000
    );
    return () => clearInterval(intervalo);
  }, []);

  useEffect(() => {
    const off = api.onTasyLinha((e) => {
      setConsoleLinhas((l) => [...l.slice(-1999), { id: ++contadorLinhas, texto: e.texto }]);
    });
    const offProgresso = api.onTasyProgresso((e) => {
      setProgresso(Math.max(0, Math.min(1, e.fracao)));
      if (e.texto) setStatus(e.texto);
    });
    return () => {
      off();
      offProgresso();
    };
  }, []);

  useEffect(() => {
    setConsoleLinhas([
      {
        id: ++contadorLinhas,
        texto:
          "[INFO] Console pronto. As operações remotas utilizam as credenciais armazenadas (🔑 clique na conta exibida no topo da tela)."
      }
    ]);
  }, []);

  // Versão do Tasy Native disponível na rede (usada nos rótulos dos botões).
  useEffect(() => {
    void api
      .tasyVersaoRepositorio()
      .then((versao) => setVersaoRepositorio(versao || ""))
      .catch(() => setVersaoRepositorio(""));
  }, []);

  const limparConsole = useCallback(() => setConsoleLinhas([]), []);

  const registrar = useCallback((texto: string) => {
    setConsoleLinhas((l) => [...l.slice(-1999), { id: ++contadorLinhas, texto }]);
  }, []);

  const obterHostname = (): string => hostnameRef.current.trim();

  const verificar = async () => {
    const host = obterHostname();
    if (!host) {
      await ui.mostrarMensagem("warning", "Tasy Manager", "Informe um hostname ou IP.");
      return;
    }

    if (emExecucaoRef.current) return;

    setEmExecucao(true);
    setProgresso(0.2);
    setStatus("Verificando...");
    registrar(`[INFO] Verificando ${host}`);

    try {
      const resultado = await api.tasyVerificar(host);
      setInfo(resultado);

      if (resultado.instalado) {
        setStatus(`✅ Tasy Native encontrado — versão ${resultado.versao}`);
        registrar(`[OK] Tasy encontrado. Versão ${resultado.versao}`);
      } else {
        setStatus("Tasy Native não está instalado na máquina remota.");
        registrar("[INFO] Tasy não encontrado.");
      }
    } catch (erro) {
      setStatus("⚠ Falha ao verificar o Tasy Native.");
      registrar(`[ERRO] ${erro instanceof Error ? erro.message : String(erro)}`);
    } finally {
      setEmExecucao(false);
      setProgresso(0);
    }
  };

  const executar = async (acao: "instalar" | "reinstalar" | "desinstalar" | "limparCache") => {
    if (emExecucaoRef.current) return;

    const host = obterHostname();
    if (!host) {
      await ui.mostrarMensagem("warning", "Tasy Manager", "Informe um hostname ou IP.");
      return;
    }

    const rotulos: Record<string, string> = {
      instalar: "Instalar",
      reinstalar: "Reinstalar",
      desinstalar: "Desinstalar",
      limparCache: "Limpar Cache"
    };
    const rotulo = rotulos[acao];

    // Confirmações de segurança (como no ADM Local)
    if (acao === "desinstalar") {
      const confirmar = await ui.mostrarDialog({
        tipo: "confirm",
        titulo: "Tasy Manager",
        mensagem: `Tem certeza que deseja DESINSTALAR o Tasy Native em:\n\n${host}?\n\nO aplicativo será removido da máquina remota.`
      });
      if (!confirmar) return;
    }

    if (acao === "limparCache") {
      const confirmar = await ui.mostrarDialog({
        tipo: "confirm",
        titulo: "Tasy Manager",
        mensagem: `Deseja limpar o cache Tasy de:\n\n${host}?\n\nOs arquivos de cache dos perfis serão removidos.`
      });
      if (!confirmar) return;
    }

    if (!(await validarCredencial())) return;

    setEmExecucao(true);
    setProgresso(0.05);
    setStatus(`${rotulo} em andamento...`);
    registrar(`[INFO] Iniciando operação: ${rotulo} em ${host}`);

    try {
      if (acao === "instalar") {
        const ok = await api.tasyInstalar(host);
        if (ok) {
          setStatus("✅ Tasy Native instalado com sucesso.");
          registrar("[OK] Instalação concluída.");
        } else {
          setStatus("⚠ Falha na instalação do Tasy Native.");
        }
      } else if (acao === "reinstalar") {
        const ok = await api.tasyReinstalar(host);
        if (ok) {
          setStatus("✅ Tasy Native reinstalado com sucesso.");
          registrar("[OK] Reinstalação concluída.");
        } else {
          setStatus("⚠ Falha na reinstalação do Tasy Native.");
        }
      } else if (acao === "desinstalar") {
        const ok = await api.tasyDesinstalar(host);
        if (ok) {
          setStatus("✅ Tasy Native removido com sucesso.");
          registrar("[OK] Desinstalação concluída.");
        } else {
          setStatus("⚠ Falha na desinstalação do Tasy Native.");
        }
      } else {
        const resultado = await api.tasyLimparCache(host);
        if (resultado.ok) {
          setStatus(`✅ Cache removido (${resultado.perfis.length} perfil(is)).`);
          registrar(`[OK] Cache Tasy removido — perfis: ${resultado.perfis.join(", ")}`);
          await ui.mostrarMensagem("success", "Tasy Manager", resultado.mensagem);
        } else {
          setStatus("⚠ Não foi possível limpar o cache.");
          registrar(`[ERRO] ${resultado.mensagem}`);
          await ui.mostrarMensagem("warning", "Tasy Manager", resultado.mensagem);
        }
      }

      // Atualiza as informações da máquina após a operação
      const verificacao = await api.tasyVerificar(host);
      setInfo(verificacao);
    } catch (erro) {
      setStatus("⚠ Operação finalizada com erros. Verifique o console.");
      registrar(`[ERRO] ${erro instanceof Error ? erro.message : String(erro)}`);
    } finally {
      setEmExecucao(false);
      setProgresso(0);
    }
  };

  const statusTexto = !info
    ? "Não verificado"
    : info.instalado
      ? "Instalado"
      : "Não instalado";

  const statusCor = !info ? "var(--muted)" : info.instalado ? "var(--tint-ok-fg)" : "var(--tint-warn-fg)";

  /**
   * Rótulo do botão de instalação: Instalar (não instalado ou mesma versão),
   * Atualizar (a versão da rede é maior) ou Desatualizar (a máquina está à frente).
   */
  const rotuloInstalar = !info || !info.instalado
    ? "Instalar"
    : !versaoRepositorio
      ? "Instalar"
      : compararVersoes(info.versao, versaoRepositorio) < 0
        ? "Atualizar"
        : compararVersoes(info.versao, versaoRepositorio) === 0
          ? "Instalar"
          : "Desatualizar";

  const classeInstalar =
    rotuloInstalar === "Atualizar" ? "success" : rotuloInstalar === "Desatualizar" ? "warning" : "";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, minHeight: "100%" }}>
      {/* Cabeçalho */}
      <div className="page-header">
        <div className="page-icon" style={{ background: "linear-gradient(135deg,#0f766e,#115e59)" }}>
          <IconPackage size={26} />
        </div>
        <div>
          <h1>Tasy Manager</h1>
          <p>Instale, remova e gerencie o Tasy Native em máquinas remotas</p>
        </div>
        <div className="page-tag">TASY NATIVE • REMOTO • AUTOMATIZADO</div>
      </div>

      {/* Alvo */}
      <div className="card tasy-alvo-card">
        <div className="card-title" style={{ margin: 0 }}>
          <IconSearch size={16} /> Máquina de Destino
        </div>
        <div className="tasy-alvo">
          <label className="tasy-alvo-rotulo">Hostname ou IP</label>
          <input
            className="input"
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
            placeholder="Ex: HBD2-TISSSTI09 ou 10.149.1.5"
            disabled={emExecucao}
            onKeyDown={(e) => {
              if (e.key === "Enter") void verificar();
            }}
          />
          <button className="btn" onClick={verificar} disabled={emExecucao}>
            <IconSearch size={16} /> Verificar
          </button>
        </div>
      </div>

      {/* Informações */}
      <div className="tasy-stats">
        <div className="stat-card">
          <div
            className="stat-icon"
            style={{ background: "var(--tint-neutral-bg)", color: "var(--tint-neutral-fg)" }}
          >
            <IconLaptop size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="stat-value" style={{ fontSize: 15 }}>
              {hostname.trim() || "—"}
            </div>
            <div className="stat-label">HOSTNAME</div>
          </div>
        </div>

        <div className="stat-card">
          <div
            className="stat-icon"
            style={{
              background: info?.instalado ? "var(--tint-ok-bg)" : "var(--tint-neutral-bg)",
              color: info?.instalado ? "var(--tint-ok-fg)" : "var(--tint-neutral-fg)"
            }}
          >
            <IconPackage size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="stat-value" style={{ fontSize: 15, color: statusCor }}>
              {statusTexto}
            </div>
            <div className="stat-label">STATUS DO TASY NATIVE</div>
          </div>
        </div>

        <div className="stat-card">
          <div
            className="stat-icon"
            style={{ background: "var(--tint-accent-bg)", color: "var(--tint-accent-fg)" }}
          >
            <IconRefresh size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="stat-value" style={{ fontSize: 15 }}>
              {info?.versao && info.versao !== "-" ? info.versao : "—"}
            </div>
            <div className="stat-label">VERSÃO INSTALADA</div>
          </div>
        </div>

        <div className="stat-card">
          <div
            className="stat-icon"
            style={{ background: "var(--tint-neutral-bg)", color: "var(--tint-neutral-fg)" }}
          >
            <IconDownload size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="stat-value" style={{ fontSize: 15 }}>
              {versaoRepositorio || "—"}
            </div>
            <div className="stat-label">VERSÃO NA REDE</div>
          </div>
        </div>

        <div className="stat-card">
          <div
            className="stat-icon"
            style={{ background: "var(--tint-warn-bg)", color: "var(--tint-warn-fg)" }}
          >
            <IconCheck size={18} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              className="stat-value"
              style={{ fontSize: 12, fontWeight: 600, wordBreak: "break-all" }}
            >
              {info?.caminho || "—"}
            </div>
            <div className="stat-label">CAMINHO DO EXECUTÁVEL</div>
          </div>
        </div>
      </div>

      {/* Operações */}
      <div className="card">
        <div className="card-title">
          <IconDownload size={16} /> Operações
        </div>
        <div className="tasy-actions">
          <button
            className={`btn lg ${classeInstalar}`}
            onClick={() => executar("instalar")}
            disabled={emExecucao}
          >
            <IconDownload size={16} /> {rotuloInstalar}
          </button>
          <button className="btn lg" onClick={() => executar("reinstalar")} disabled={emExecucao}>
            <IconRefresh size={16} /> Reinstalar
          </button>
          <button className="btn lg danger" onClick={() => executar("desinstalar")} disabled={emExecucao}>
            <IconTrash size={16} /> Desinstalar
          </button>
          <button className="btn lg secondary" onClick={() => executar("limparCache")} disabled={emExecucao}>
            <IconEraser size={16} /> Limpar Cache
          </button>
        </div>
      </div>

      {/* Console */}
      <div className="card" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <div
          className="card-title"
          style={{ display: "flex", alignItems: "center", marginBottom: 10 }}
        >
          <IconPackage size={16} /> Console de Operação
          <button
            className="btn secondary"
            style={{ marginLeft: "auto", height: 32, fontSize: 12.5 }}
            onClick={limparConsole}
          >
            <IconTrash size={14} /> Limpar
          </button>
        </div>
        <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
          <div className="console-box" style={{ flex: 1 }}>
            {consoleLinhas.map((l) => (
              <div key={l.id} className={`log-line lvl-${nivelLinha(l.texto)}`}>
                {l.texto}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Rodapé */}
      <div className="page-footer">
        <div className="status-text" style={{ flex: 1 }}>
          {status}
        </div>
        <div className="progress" style={{ width: 260 }}>
          <div style={{ width: `${Math.round(progresso * 100)}%` }} />
        </div>
        <div className="clock">
          <IconClock size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
          {relogio}
        </div>
      </div>
    </div>
  );
}
