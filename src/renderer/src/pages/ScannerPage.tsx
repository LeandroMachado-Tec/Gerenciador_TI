import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, AppInfo } from "../api";
import { useUI } from "../components/ui";
import { useCredencial } from "../App";
import {
  estiloBadge,
  SCANNER_COLUNAS,
  SCANNER_COLUNAS_OBRIGATORIAS,
  SCANNER_ESTATISTICAS,
  Dispositivo
} from "@shared";
import {
  IconActivity,
  IconAlert,
  IconCheck,
  IconClock,
  IconGlobe,
  IconLaptop,
  IconMonitor,
  IconPlay,
  IconRefresh,
  IconScan,
  IconSearch,
  IconSettings,
  IconSquare,
  IconTag,
  IconUsers,
  IconX
} from "../components/Icons";

const COLUNAS_MAP = new Map(SCANNER_COLUNAS.map((c) => [c.id, c]));

const ICONES_STATS: Record<string, React.ReactNode> = {
  total: <IconMonitor size={18} />,
  online: <IconActivity size={18} />,
  offline: <IconSquare size={18} />,
  rustdesk: <IconLaptop size={18} />,
  configurados: <IconSettings size={18} />,
  atualizacao: <IconRefresh size={18} />,
  usuarios: <IconUsers size={18} />
};

function ipChave(ip: string): number {
  const partes = ip.split(".").map((p) => parseInt(p, 10));
  if (partes.length !== 4 || partes.some((p) => Number.isNaN(p))) return -1;
  return ((partes[0] << 24) >>> 0) + (partes[1] << 16) + (partes[2] << 8) + partes[3];
}

function validarDigitacaoIp(texto: string): boolean {
  if (!texto) return true;
  const partes = texto.split(".");
  if (partes.length > 4) return false;
  for (const parte of partes) {
    if (!parte) continue;
    if (!/^\d{1,3}$/.test(parte) || parseInt(parte, 10) > 255) return false;
  }
  return true;
}

/** Colunas ordenadas por valor numérico (e não por texto). */
const COLUNAS_NUMERICAS = new Set(["tempo", "usuarios"]);

/** Remove separadores para comparar textos como MAC/IP sem ":" "." "-" e espaços. */
function normalizarTexto(valor: string): string {
  return valor.toLowerCase().replace(/[\s:.-]/g, "");
}

/** Compara dois dispositivos pelos valores de uma coluna. */
function compararDispositivos(a: Dispositivo, b: Dispositivo, coluna: string): number {
  const va = String((a as unknown as Record<string, unknown>)[coluna] ?? "");
  const vb = String((b as unknown as Record<string, unknown>)[coluna] ?? "");

  if (coluna === "ip") {
    const ia = ipChave(va);
    const ib = ipChave(vb);
    if (ia !== -1 && ib !== -1) return ia - ib;
  }

  if (COLUNAS_NUMERICAS.has(coluna)) {
    const na = parseFloat(va.replace(",", "."));
    const nb = parseFloat(vb.replace(",", "."));
    if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  }

  return va.localeCompare(vb, "pt-BR", { numeric: true, sensitivity: "base" });
}

export function ScannerPage() {
  const ui = useUI();
  const { validarCredencial } = useCredencial();

  const [info, setInfo] = useState<AppInfo | null>(null);
  const [modo, setModo] = useState<"faixa" | "cidr">("faixa");
  const [ipBase, setIpBase] = useState("");
  const [cidr, setCidr] = useState(24);
  const [inicio, setInicio] = useState("");
  const [fim, setFim] = useState("");
  const [colunas, setColunas] = useState<string[]>([...SCANNER_COLUNAS_OBRIGATORIAS]);
  const [modalColunas, setModalColunas] = useState(false);
  const [avisoVarredura, setAvisoVarredura] = useState<"todas" | "nenhuma" | null>(null);
  const [dispositivos, setDispositivos] = useState<Map<string, Dispositivo>>(new Map());
  const [progresso, setProgresso] = useState(0);
  const [textoProgresso, setTextoProgresso] = useState("Preparando varredura...");
  const [emExecucao, setEmExecucao] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [relogio, setRelogio] = useState(() => new Date().toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }));

  // Filtros e ordenação da tabela (disponíveis após a varredura)
  const [busca, setBusca] = useState("");
  const [ordem, setOrdem] = useState<{ coluna: string; direcao: "asc" | "desc" } | null>(null);

  const colunasRef = useRef(colunas);
  colunasRef.current = colunas;

  useEffect(() => {
    void api.info().then((i) => {
      setInfo(i);
      const prefixo = (i.ipLocal || "").split(".").slice(0, 3).join(".");
      if (prefixo) {
        setIpBase(`${prefixo}.0`);
        setInicio(`${prefixo}.1`);
        setFim(`${prefixo}.254`);
      }
    });
    void api.scannerColunasObter().then(setColunas);
  }, []);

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

  const limparTabela = useCallback(() => {
    setDispositivos(new Map());
  }, []);

  useEffect(() => {
    const offDisp = api.onScannerDispositivo((e) => {
      setDispositivos((mapa) => {
        const novo = new Map(mapa);
        novo.set(e.dispositivo.ip, e.dispositivo);
        return novo;
      });
    });

    const offUpd = api.onScannerAtualizar((e) => {
      setDispositivos((mapa) => {
        const atual = mapa.get(e.ip);
        if (!atual) return mapa;
        const novo = new Map(mapa);
        novo.set(e.ip, { ...atual, ...e.info });
        return novo;
      });
    });

    const offProg = api.onScannerProgresso((e) => {
      setProgresso(Math.max(0, Math.min(1, e.fracao)));
      setTextoProgresso(e.texto);
    });

    const offLimpar = api.onScannerLimpar(() => limparTabela());

    const offFinal = api.onScannerFinalizado((e) => {
      setEmExecucao(false);
      setCancelando(false);
      if (e.cancelado) {
        limparTabela();
        setProgresso(0);
        setTextoProgresso("⛔ Varredura cancelada pelo usuário.");
      }
    });

    const offEstado = api.onScannerEstado((e) => setEmExecucao(e.emExecucao));

    const offErro = api.onScannerErro((e) => {
      void ui.mostrarMensagem("warning", "IP Scanner", e.erro);
    });

    return () => {
      offDisp();
      offUpd();
      offProg();
      offLimpar();
      offFinal();
      offEstado();
      offErro();
    };
  }, [limparTabela, ui]);

  const colunasVisiveis = useMemo(
    () => SCANNER_COLUNAS.filter((c) => colunas.includes(c.id)),
    [colunas]
  );

  /** Opções opcionais marcadas (fora as obrigatórias IP e Hostname). */
  const opcoesMarcadas = useMemo(
    () => colunas.filter((c) => !SCANNER_COLUNAS_OBRIGATORIAS.includes(c)),
    [colunas]
  );

  const totalOpcoes = SCANNER_COLUNAS.length - SCANNER_COLUNAS_OBRIGATORIAS.length;
  const todasMarcadas = opcoesMarcadas.length === totalOpcoes && totalOpcoes > 0;
  const nenhumaMarcada = opcoesMarcadas.length === 0;

  const lista = useMemo(() => {
    return [...dispositivos.values()].sort((a, b) => {
      const ia = ipChave(a.ip);
      const ib = ipChave(b.ip);
      if (ia === -1 || ib === -1) return a.ip.localeCompare(b.ip);
      return ia - ib;
    });
  }, [dispositivos]);

  /**
   * Lista exibida na tabela: busca textual (em qualquer coluna ativa) +
   * ordenação crescente/decrescente pela coluna escolhida.
   */
  const listaFiltrada = useMemo(() => {
    const termo = busca.trim();
    const termoNorm = normalizarTexto(termo);

    let resultado = lista;

    if (termo) {
      resultado = resultado.filter((d) =>
        colunasVisiveis.some((c) => {
          const valor = String((d as unknown as Record<string, unknown>)[c.id] ?? "");
          return (
            valor.toLowerCase().includes(termo.toLowerCase()) ||
            normalizarTexto(valor).includes(termoNorm)
          );
        })
      );
    }

    if (ordem) {
      const direcao = ordem.direcao === "asc" ? 1 : -1;
      resultado = [...resultado].sort(
        (a, b) => compararDispositivos(a, b, ordem.coluna) * direcao
      );
    }

    return resultado;
  }, [lista, busca, ordem, colunasVisiveis]);

  /** Os filtros aparecem quando a varredura termina (100%) e há resultados. */
  const mostrarFiltros = !emExecucao && dispositivos.size > 0;

  const alternarOrdem = (coluna: string) => {
    setOrdem((atual) => {
      if (!atual || atual.coluna !== coluna) return { coluna, direcao: "asc" };
      if (atual.direcao === "asc") return { coluna, direcao: "desc" };
      return null;
    });
  };

  const limparFiltros = () => {
    setBusca("");
    setOrdem(null);
  };

  const estatisticas = useMemo(() => {
    const valores = {
      total: dispositivos.size,
      online: 0,
      offline: 0,
      rustdesk: 0,
      configurados: 0,
      atualizacao: 0,
      usuarios: 0
    };
    for (const d of dispositivos.values()) {
      if (d.status === "Online") valores.online++;
      if (d.rustdesk === "Sim") valores.rustdesk++;
      if (d.configurado === "Sim") valores.configurados++;
      if (String(d.atualizacao).startsWith("Sim")) valores.atualizacao++;
      const u = parseInt(d.usuarios, 10);
      if (!Number.isNaN(u)) valores.usuarios += u;
    }
    valores.offline = valores.total - valores.online;
    return valores;
  }, [dispositivos]);

  const iniciar = async (confirmado = false) => {
    if (emExecucao) return;

    // Validação local dos campos
    const camposOk =
      modo === "faixa"
        ? validarDigitacaoIp(inicio) && validarDigitacaoIp(fim) && inicio && fim
        : validarDigitacaoIp(ipBase) && ipBase;
    if (!camposOk) {
      await ui.mostrarMensagem(
        "warning",
        "IP Scanner",
        "Preencha os campos com IPs válidos no formato x.x.x.x."
      );
      return;
    }

    // Confirmações antes de iniciar (todas as opções / nenhuma opção marcada)
    if (!confirmado) {
      if (todasMarcadas) {
        setAvisoVarredura("todas");
        return;
      }
      if (nenhumaMarcada) {
        setAvisoVarredura("nenhuma");
        return;
      }
    }

    if (!(await validarCredencial())) return;

    const ok = await api.scannerIniciar({
      modo,
      ipBase: modo === "cidr" ? ipBase.trim() : undefined,
      cidr: modo === "cidr" ? cidr : undefined,
      inicio: modo === "faixa" ? inicio.trim() : undefined,
      fim: modo === "faixa" ? fim.trim() : undefined,
      colunas: colunasRef.current
    });

    if (ok) {
      setEmExecucao(true);
      setCancelando(false);
    }
  };

  const cancelar = () => {
    setCancelando(true);
    void api.scannerCancelar();
  };

  const alternar = () => {
    if (emExecucao) {
      if (cancelando) return;
      cancelar();
    } else {
      void iniciar();
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, minHeight: "100%" }}>
      {/* Cabeçalho */}
      <div className="page-header">
        <div className="page-icon">
          <IconScan size={26} />
        </div>
        <div>
          <h1>IP Scanner</h1>
          <p>Escaneie sua rede e descubra informações dos dispositivos</p>
        </div>
        <div className="page-tag">SIMPLES • RÁPIDO • COMPLETO</div>
      </div>

      {/* Faixa de IP */}
      <div className="card">
        <div className="card-title">
          <IconGlobe size={16} /> Rede / Faixa de IP
        </div>
        <div
          className="grid"
          style={{ gridTemplateColumns: "170px 1fr auto", alignItems: "end" }}
        >
          <div className="field">
            <label>Modo</label>
            <select
              className="select"
              value={modo}
              onChange={(e) => setModo(e.target.value as "faixa" | "cidr")}
              disabled={emExecucao}
            >
              <option value="faixa">Faixa de IP</option>
              <option value="cidr">CIDR</option>
            </select>
          </div>

          {modo === "faixa" ? (
            <>
              <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <div className="field">
                  <label>IP Inicial</label>
                  <input
                    className="input"
                    value={inicio}
                    onChange={(e) => {
                      if (validarDigitacaoIp(e.target.value)) setInicio(e.target.value);
                    }}
                    placeholder="Ex: 10.149.1.1"
                    disabled={emExecucao}
                  />
                </div>
                <div className="field">
                  <label>IP Final</label>
                  <input
                    className="input"
                    value={fim}
                    onChange={(e) => {
                      if (validarDigitacaoIp(e.target.value)) setFim(e.target.value);
                    }}
                    placeholder="Ex: 10.149.1.254"
                    disabled={emExecucao}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void iniciar();
                    }}
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="grid" style={{ gridTemplateColumns: "1fr 140px" }}>
              <div className="field">
                <label>IP que será usado</label>
                <input
                  className="input"
                  value={ipBase}
                  onChange={(e) => {
                    if (validarDigitacaoIp(e.target.value)) setIpBase(e.target.value);
                  }}
                  placeholder="Ex: 10.149.1.0"
                  disabled={emExecucao}
                />
              </div>
              <div className="field">
                <label>CIDR</label>
                <select
                  className="select"
                  value={cidr}
                  onChange={(e) => setCidr(parseInt(e.target.value, 10))}
                  disabled={emExecucao}
                >
                  {Array.from({ length: 33 }, (_, i) => (
                    <option key={i} value={i}>
                      /{i}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div style={{ display: "flex", gap: 10 }}>
            <button
              className="btn secondary lg"
              onClick={() => setModalColunas(true)}
              disabled={emExecucao}
            >
              <IconSettings size={16} /> Configurações
            </button>
            <button
              className={`btn lg scanner-scan-btn ${emExecucao ? "danger" : ""}`}
              onClick={alternar}
              disabled={cancelando}
            >
              <span className="scanner-scan-btn-icone">
                {emExecucao ? <IconSquare size={15} /> : <IconPlay size={15} />}
              </span>
              <span className="scanner-scan-btn-texto">
                {emExecucao ? (cancelando ? "Cancelando..." : "Cancelar") : "Iniciar Varredura"}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Tabela */}
      <div className="table-wrap">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            padding: "12px 16px 8px",
            gap: 10
          }}
        >
          <IconScan size={16} />
          <strong style={{ fontSize: 14.5 }}>Dispositivos Encontrados</strong>
          <span style={{ marginLeft: "auto", color: "var(--muted)", fontSize: 12.5 }}>
            Total: {dispositivos.size} dispositivos
          </span>
        </div>

        {mostrarFiltros && (
          <div className="scanner-filtros">
            <div className="scanner-filtros-busca">
              <IconSearch size={14} style={{ color: "var(--faint)" }} />
              <input
                className="input"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Filtrar nas colunas ativas (ex.: endereço MAC, hostname, modelo, série)..."
              />
              {busca && (
                <button
                  className="scanner-filtros-x"
                  onClick={() => setBusca("")}
                  title="Limpar busca"
                >
                  <IconX size={12} />
                </button>
              )}
            </div>

            <div className="scanner-filtros-info">
              Exibindo <b>{listaFiltrada.length}</b> de {dispositivos.size} dispositivos
              {ordem && (
                <>
                  {" "}
                  • ordenado por <b>{COLUNAS_MAP.get(ordem.coluna)?.titulo || ordem.coluna}</b> (
                  {ordem.direcao === "asc" ? "crescente" : "decrescente"})
                </>
              )}
            </div>

            {(busca || ordem) && (
              <button className="btn secondary" onClick={limparFiltros} title="Limpar filtros">
                <IconX size={13} /> Limpar filtros
              </button>
            )}
          </div>
        )}

        <div className="table-scroll">
          {lista.length === 0 ? (
            <div className="empty-state">
              <IconScan size={28} />
              <div>
                Nenhum dispositivo encontrado.
                <br />
                Inicie uma varredura para listar os dispositivos da rede.
              </div>
            </div>
          ) : listaFiltrada.length === 0 ? (
            <div className="empty-state">
              <IconSearch size={28} />
              <div>
                Nenhum dispositivo corresponde ao filtro <b>"{busca}"</b>.
                <br />
                Ajuste a busca ou clique em "Limpar filtros".
              </div>
            </div>
          ) : (
            <table className="devices">
              <thead>
                <tr>
                  <th style={{ width: 46 }}>#</th>
                  {colunasVisiveis.map((c) => {
                    const ativa = ordem?.coluna === c.id;
                    return (
                      <th key={c.id} style={{ minWidth: c.larguraMin }}>
                        <button
                          className={`th-ordenar ${ativa ? "ativa" : ""}`}
                          onClick={() => alternarOrdem(c.id)}
                          title={
                            ativa
                              ? ordem?.direcao === "asc"
                                ? "Ordenação crescente — clique para inverter"
                                : "Ordenação decrescente — clique para remover"
                              : `Ordenar por ${c.titulo}`
                          }
                        >
                          <span className="th-ordenar-titulo">{c.titulo}</span>
                          <span className="th-ordenar-seta">
                            {ativa ? (ordem?.direcao === "asc" ? "▲" : "▼") : "↕"}
                          </span>
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {listaFiltrada.map((d, indice) => (
                  <tr key={d.ip}>
                    <td style={{ color: "var(--muted)" }}>{indice + 1}</td>
                    {colunasVisiveis.map((c) => {
                      const valor = String((d as unknown as Record<string, unknown>)[c.id] ?? "-");
                      if (c.tipo === "badge") {
                        const { texto, cor } = estiloBadge(c.id, valor);
                        return (
                          <td key={c.id}>
                            {cor ? (
                              <span className="badge" style={{ background: cor }}>
                                {texto}
                              </span>
                            ) : (
                              <span style={{ color: "var(--faint)" }}>{texto}</span>
                            )}
                          </td>
                        );
                      }
                      return (
                        <td key={c.id} className={valor === "-" || valor === "N/A" ? "dim" : ""}>
                          {valor}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Estatísticas */}
      <div className="stats">
        {SCANNER_ESTATISTICAS.map((s) => (
          <div key={s.chave} className="stat-card">
            <div
              className="stat-icon"
              style={{ background: `${s.cor}22`, color: s.cor }}
            >
              {ICONES_STATS[s.chave]}
            </div>
            <div>
              <div className="stat-value">
                {estatisticas[s.chave as keyof typeof estatisticas]}
              </div>
              <div className="stat-label">{s.legenda}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Rodapé */}
      <div className="page-footer">
        <div className="status-text" style={{ minWidth: 260, flex: 1 }}>
          {textoProgresso}
        </div>
        <div className="progress" style={{ width: 340 }}>
          <div style={{ width: `${Math.round(progresso * 100)}%` }} />
        </div>
        <div className="percent">{Math.round(progresso * 100)}%</div>
        <div className="clock">
          <IconClock size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
          {relogio}
        </div>
      </div>

      {modalColunas && (
        <ModalColunas
          colunas={colunas}
          aoSalvar={(novas) => {
            setColunas(novas);
            void api.scannerColunasSalvar(novas);
            setModalColunas(false);
          }}
          aoFechar={() => setModalColunas(false)}
        />
      )}

      {avisoVarredura && (
        <ModalAvisoVarredura
          tipo={avisoVarredura}
          totalOpcoes={totalOpcoes}
          aoIniciar={() => {
            setAvisoVarredura(null);
            void iniciar(true);
          }}
          aoConfigurar={() => {
            setAvisoVarredura(null);
            setModalColunas(true);
          }}
          aoFechar={() => setAvisoVarredura(null)}
        />
      )}
    </div>
  );
}

/**
 * Confirmação antes de iniciar a varredura:
 * - "todas": todas as opções marcadas podem deixar a varredura muito lenta;
 * - "nenhuma": nenhuma opção opcional marcada (apenas IP e Hostname).
 */
function ModalAvisoVarredura({
  tipo,
  totalOpcoes,
  aoIniciar,
  aoConfigurar,
  aoFechar
}: {
  tipo: "todas" | "nenhuma";
  totalOpcoes: number;
  aoIniciar: () => void;
  aoConfigurar: () => void;
  aoFechar: () => void;
}) {
  const todas = tipo === "todas";

  return (
    <div className="modal-overlay">
      <div className="modal" style={{ width: 520 }}>
        <div className="modal-head">
          <div className={`modal-icon ${todas ? "warning" : "info"}`}>
            <IconAlert size={20} />
          </div>
          <h2>{todas ? "Todas as opções estão marcadas" : "Nenhuma opção está marcada"}</h2>
        </div>
        <div className="modal-body" style={{ whiteSpace: "pre-line" }}>
          {todas
            ? `Todas as ${totalOpcoes} opções de coleta estão habilitadas.\n\n` +
              "Coletar todas as informações de todos os equipamentos pode deixar a varredura muito lenta " +
              "e até travar a máquina (muitas consultas em paralelo).\n\n" +
              "Deseja iniciar mesmo assim ou prefere revisar as configurações?"
            : "Apenas as colunas obrigatórias (IP e Hostname) estão selecionadas.\n\n" +
              "A varredura será bem mais rápida, mas sem informações adicionais dos equipamentos " +
              "(MAC, modelo, RustDesk, Tasy, usuários etc.).\n\n" +
              "Deseja iniciar mesmo assim ou prefere revisar as configurações?"}
        </div>
        <div className="modal-foot">
          <button className="btn secondary" onClick={aoFechar}>
            Cancelar
          </button>
          <div style={{ flex: 1 }} />
          <button className="btn secondary" onClick={aoConfigurar}>
            <IconSettings size={16} /> Configurações
          </button>
          <button className="btn" onClick={aoIniciar}>
            <IconPlay size={16} /> Iniciar Varredura
          </button>
        </div>
      </div>
    </div>
  );
}

function ModalColunas({
  colunas,
  aoSalvar,
  aoFechar
}: {
  colunas: string[];
  aoSalvar: (colunas: string[]) => void;
  aoFechar: () => void;
}) {
  const [selecionadas, setSelecionadas] = useState<Set<string>>(new Set(colunas));

  const alternar = (id: string) => {
    if (SCANNER_COLUNAS_OBRIGATORIAS.includes(id)) return;
    setSelecionadas((s) => {
      const novo = new Set(s);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
  };

  return (
    <div className="modal-overlay">
      <div className="modal" style={{ width: 500 }}>
        <div className="modal-head">
          <div className="modal-icon info">
            <IconCheck size={20} />
          </div>
          <h2>Colunas da Tabela</h2>
        </div>
        <div className="modal-body" style={{ whiteSpace: "normal" }}>
          <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
            Escolha quais colunas aparecerão na varredura.
            <br />
            IP e Hostname são obrigatórios.
          </div>
          <div
            style={{
              maxHeight: 320,
              overflow: "auto",
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: 6
            }}
          >
            <div className="columns-grid">
              {SCANNER_COLUNAS.map((c) => {
                const obrigatoria = SCANNER_COLUNAS_OBRIGATORIAS.includes(c.id);
                const marcada = obrigatoria || selecionadas.has(c.id);
                return (
                  <label
                    key={c.id}
                    className={`check-row ${obrigatoria ? "disabled" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={marcada}
                      disabled={obrigatoria}
                      onChange={() => alternar(c.id)}
                    />
                    <span>
                      {c.titulo}
                      {obrigatoria ? " (obrigatória)" : ""}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn secondary" onClick={aoFechar}>
            Cancelar
          </button>
          <button className="btn" onClick={() => aoSalvar([...selecionadas])}>
            Salvar
          </button>
        </div>
      </div>
    </div>
  );
}
