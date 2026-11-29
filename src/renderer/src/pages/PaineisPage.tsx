import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ConfigPaineis, Painel, ProgressoInfosPaineis } from "../api";
import { useUI } from "../components/ui";
import { ContatoCombo } from "../components/ContatoCombo";
import {
  IconActivity,
  IconAlert,
  IconArrowLeft,
  IconClock,
  IconEraser,
  IconFolder,
  IconMonitor,
  IconPower,
  IconPlus,
  IconRefresh,
  IconSave,
  IconSearch,
  IconServer,
  IconTag
} from "../components/Icons";

interface LinhaLog {
  id: number;
  texto: string;
}

let contador = 0;

function tempoLigado(dias: number, horas: number): string {
  if (dias >= 1) return `${Math.floor(dias)} dia(s)`;
  if (horas >= 1) return `${Math.floor(horas)} hora(s)`;
  const minutos = Math.round(horas * 60);
  if (minutos > 0) return `${minutos} minuto(s)`;
  if (dias > 0) return `${Math.max(1, Math.round(dias * 24 * 60))} minuto(s)`;
  return "-";
}

function ehIp(valor: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(String(valor || "").trim());
}

export function PaineisPage({ resetKey }: { resetKey?: number }) {
  const ui = useUI();

  const [config, setConfig] = useState<ConfigPaineis>({
    modo: "rede",
    pastaRede: "",
    diretorioLocal: ""
  });
  const [pastaAtiva, setPastaAtiva] = useState("");
  const [locais, setLocais] = useState<string[]>([]);
  const [paineis, setPaineis] = useState<Painel[]>([]);
  const [setoresRede, setSetoresRede] = useState<string[]>([]);

  const [host, setHost] = useState("");
  const [nome, setNome] = useState("");
  const [local, setLocal] = useState("");
  const [setor, setSetor] = useState("");

  const [locaisSelecionados, setLocaisSelecionados] = useState<string[]>([]);
  const [filtroLocal, setFiltroLocal] = useState("");
  const [filtroPainel, setFiltroPainel] = useState("");

  const [editandoId, setEditandoId] = useState("");
  const [selecionado, setSelecionado] = useState<Painel | null>(null);
  const [detalhe, setDetalhe] = useState<Painel | null>(null);
  const [identificacao, setIdentificacao] = useState<{ hostname: string; ip: string } | null>(null);

  const [ocupado, setOcupado] = useState(false);
  const [status, setStatus] = useState("Pronto para gerenciar os painéis.");
  const [logs, setLogs] = useState<LinhaLog[]>([]);

  const [progressoInfos, setProgressoInfos] = useState<ProgressoInfosPaineis | null>(null);
  const [atualizandoInfos, setAtualizandoInfos] = useState(false);
  const [confirmarReinicio, setConfirmarReinicio] = useState(false);
  const [reiniciando, setReiniciando] = useState(false);

  const registrar = useCallback((texto: string) => {
    setLogs((l) => [...l.slice(-99), { id: ++contador, texto }]);
  }, []);

  const recarregar = useCallback(async () => {
    try {
      const [listaLocais, listaPaineis, pasta, listaSetores] = await Promise.all([
        api.paineisLocaisListar(),
        api.paineisListar(),
        api.paineisPastaAtiva(),
        api.paineisSetores().catch(() => [] as string[])
      ]);
      setLocais(listaLocais);
      setPaineis(listaPaineis);
      setPastaAtiva(pasta);
      setSetoresRede(listaSetores);
      if (listaSetores.length) {
        registrar(`[OK] ${listaSetores.length} setor(es) carregado(s) do CSV da rede.`);
      } else {
        registrar(
          "[AVISO] Não foi possível carregar setores.csv da rede — usando os setores já cadastrados."
        );
      }
    } catch (erro) {
      const msg = erro instanceof Error ? erro.message : String(erro);
      registrar(`[ERRO] ${msg}`);
      setStatus(`⚠ ${msg}`);
    }
  }, [registrar]);

  useEffect(() => {
    void api.paineisConfigObter().then(async (cfg) => {
      setConfig(cfg);
      await recarregar();
    });
  }, [recarregar]);

  useEffect(() => {
    if (resetKey === undefined) return;
    setDetalhe(null);
  }, [resetKey]);

  // Progresso da atualização em lote das informações dos painéis (roda em segundo plano)
  useEffect(() => {
    return api.onPaineisProgressoInfos((p) => {
      setProgressoInfos(p);
      if (p.total > 0) setAtualizandoInfos(true);
    });
  }, []);

  useEffect(() => {
    return api.onPaineisProgressoInfosFim(async (r) => {
      setAtualizandoInfos(false);
      setProgressoInfos(null);
      if (r.erro) {
        registrar(`[ERRO] ${r.erro}`);
        setStatus(`⚠ ${r.erro}`);
        await ui.mostrarMensagem("warning", "Gerenciador de Painéis", r.erro);
        return;
      }
      registrar(
        `[OK] Informações atualizadas: ${r.atualizados} painel(is) atualizado(s)` +
          `${r.falhas ? `, ${r.falhas} falha(s)` : ""}.`
      );
      setStatus(
        r.cancelado
          ? `⛔ Atualização cancelada — ${r.atualizados} painel(is) atualizado(s).`
          : `✅ ${r.atualizados} painel(is) com informações atualizadas.`
      );
      await recarregar();
    });
  }, [registrar, recarregar, ui]);

  const trocarModo = async (modo: "rede" | "local") => {
    const nova = await api.paineisConfigSalvar({ modo });
    setConfig(nova);
    setLocaisSelecionados([]);
    registrar(
      `[INFO] Origem dos painéis: ${modo === "rede" ? "Pasta Compartilhada" : "Diretório Local"}`
    );
    await recarregar();
  };

  const escolherDiretorio = async () => {
    const escolhido = await api.paineisEscolherDiretorio();
    if (!escolhido) return;
    const nova = await api.paineisConfigSalvar({ diretorioLocal: escolhido });
    setConfig(nova);
    registrar(`[OK] Diretório local definido: ${escolhido}`);
    await recarregar();
  };

  const setores = useMemo(() => {
    const vistos = new Set<string>();
    const lista: string[] = [];
    // Prioridade: setores do CSV da rede; depois os setores já usados nos painéis.
    for (const valor of [...setoresRede, ...paineis.map((p) => p.setor)]) {
      const nome = String(valor || "").trim();
      if (!nome) continue;
      const chave = nome.toLowerCase();
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      lista.push(nome);
    }
    return lista.sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [setoresRede, paineis]);

  const locaisFiltrados = useMemo(() => {
    const termo = filtroLocal.trim().toLowerCase();
    if (!termo) return locais;
    return locais.filter((l) => l.toLowerCase().includes(termo));
  }, [locais, filtroLocal]);

  const paineisDoLocal = useMemo(() => {
    const termo = filtroPainel.trim().toLowerCase();
    const selecionados = locaisSelecionados.map((l) => l.toLowerCase());
    return paineis.filter((p) => {
      if (selecionados.length && !selecionados.includes(p.local.toLowerCase())) return false;
      if (!termo) return true;
      return [p.host, p.nome, p.local, p.setor, p.serial, p.modelo]
        .join(" ")
        .toLowerCase()
        .includes(termo);
    });
  }, [paineis, locaisSelecionados, filtroPainel]);

  const avisar = async (mensagem: string) => {
    setStatus(`⚠ ${mensagem}`);
    registrar(`[AVISO] ${mensagem}`);
    await ui.mostrarMensagem("warning", "Gerenciador de Painéis", mensagem);
  };

  const adicionar = async () => {
    if (ocupado) return;
    const alvo = host.trim();
    if (!alvo) {
      await avisar("Informe o Hostname/IP do painel.");
      return;
    }
    if (!local.trim()) {
      await avisar("Informe o Local do painel.");
      return;
    }

    setOcupado(true);
    setStatus(editandoId ? "Salvando alterações..." : "Adicionando painel...");

    try {
      registrar(`[INFO] Verificando duplicidade de ${alvo}...`);
      const identificacao = await api.paineisResolver(alvo);
      const checagem = await api.paineisVerificarDuplicidade({
        host: alvo,
        hostname: identificacao.hostname,
        ip: identificacao.ip,
        ignorarId: editandoId
      });

      if (checagem.duplicado) {
        registrar(`[ERRO] ${checagem.motivo}`);
        setStatus(`⚠ ${checagem.motivo}`);
        await ui.mostrarMensagem("warning", "Gerenciador de Painéis", checagem.motivo);
        return;
      }

      registrar(`[INFO] Coletando informações de ${alvo} (pode levar alguns segundos)...`);
      const infos = await api.paineisColetarInfos(alvo);

      if (!infos.serial && !infos.modelo && !infos.diasLigado && !infos.horasLigado) {
        registrar(
          "[AVISO] Não foi possível coletar os dados do equipamento (credenciais não configuradas ou máquina inacessível)."
        );
      } else {
        registrar(
          `[OK] Dados coletados: série ${infos.serial || "-"}, modelo ${infos.modelo || "-"}, ligado ${tempoLigado(infos.diasLigado, infos.horasLigado)}.`
        );
      }

      const salvo = await api.paineisSalvar({
        id: editandoId,
        host: alvo,
        nome: nome.trim(),
        local: local.trim(),
        setor: setor.trim(),
        serial: infos.serial,
        modelo: infos.modelo,
        mac: infos.mac,
        diasLigado: infos.diasLigado,
        horasLigado: infos.horasLigado,
        atualizado: "",
        hostname: identificacao.hostname,
        ip: identificacao.ip
      });

      registrar(
        `[OK] Painel ${salvo.nome || salvo.host} ${editandoId ? "atualizado" : "adicionado"} no local ${salvo.local}.`
      );
      setStatus(`Painel ${salvo.nome || salvo.host} ${editandoId ? "atualizado" : "adicionado"}.`);
      setHost("");
      setNome("");
      setLocal("");
      setSetor("");
      setEditandoId("");
      setSelecionado(salvo);
      await recarregar();
    } catch (erro) {
      const msg = erro instanceof Error ? erro.message : String(erro);
      registrar(`[ERRO] ${msg}`);
      setStatus(`⚠ ${msg}`);
      await ui.mostrarMensagem("warning", "Gerenciador de Painéis", msg);
    } finally {
      setOcupado(false);
    }
  };

  const editar = async () => {
    if (!selecionado) {
      await avisar("Selecione um painel na lista para editar (clique uma vez no card).");
      return;
    }
    setEditandoId(selecionado.id);
    setHost(selecionado.host);
    setNome(selecionado.nome || "");
    setLocal(selecionado.local);
    setSetor(selecionado.setor);
    setDetalhe(null);
    registrar(`[INFO] Editando o painel ${selecionado.nome || selecionado.host}.`);
    setStatus(
      `Editando o painel ${selecionado.nome || selecionado.host} — clique em Salvar alterações.`
    );
  };

  const excluir = async () => {
    if (!selecionado) {
      await avisar("Selecione um painel na lista para excluir.");
      return;
    }
    const confirmar = await ui.mostrarDialog({
      tipo: "confirm",
      titulo: "Gerenciador de Painéis",
      mensagem: `Excluir o painel "${selecionado.nome || selecionado.host}"?\n\nO registro será removido do arquivo de painéis.`
    });
    if (!confirmar) return;

    setOcupado(true);
    try {
      await api.paineisRemover(selecionado.id);
      registrar(`[OK] Painel ${selecionado.nome || selecionado.host} excluído.`);
      setStatus(`Painel ${selecionado.nome || selecionado.host} excluído.`);
      setSelecionado(null);
      setDetalhe(null);
      setEditandoId("");
      await recarregar();
    } catch (erro) {
      const msg = erro instanceof Error ? erro.message : String(erro);
      registrar(`[ERRO] ${msg}`);
      await ui.mostrarMensagem("warning", "Gerenciador de Painéis", msg);
    } finally {
      setOcupado(false);
    }
  };

  /** Um clique: apenas seleciona o painel (para editar ou remover). */
  const selecionarPainel = (painel: Painel) => {
    setSelecionado(painel);
    setStatus(
      `Painel ${painel.nome || painel.host} selecionado — duplo clique para abrir os detalhes.`
    );
  };

  /** Duplo clique: abre a tela de informações do painel. */
  const abrirPainel = (painel: Painel) => {
    setSelecionado(painel);
    setDetalhe(painel);
    setIdentificacao(null);
    setStatus(`Painel ${painel.nome || painel.host} (${painel.local}).`);
    void resolverComplemento(painel);
  };

  /** Descobre o hostname/IP que falta no cadastro (DNS e, se preciso, CIM/DCOM). */
  const resolverComplemento = async (painel: Painel) => {
    try {
      const dados = await api.paineisResolver(painel.host);
      if (!dados.hostname && !dados.ip) return;
      setIdentificacao(dados);
      const partes: string[] = [];
      if (dados.hostname) partes.push(`hostname ${dados.hostname}`);
      if (dados.ip) partes.push(`IP ${dados.ip}`);
      if (partes.length) registrar(`[OK] ${painel.host}: ${partes.join(" • ")}.`);
    } catch {
      /* silencioso — é apenas informação complementar */
    }
  };

  const atualizarInfos = async () => {
    if (!detalhe || ocupado) return;
    setOcupado(true);
    setStatus(`Consultando o equipamento ${detalhe.host} — pode levar alguns segundos...`);
    try {
      registrar(`[INFO] Recoletando informações de ${detalhe.host}...`);
      const identificacao = await api.paineisResolver(detalhe.host);
      const infos = await api.paineisColetarInfos(detalhe.host);
      const semDados = !infos.serial && !infos.modelo && !infos.diasLigado && !infos.horasLigado;
      if (semDados) {
        registrar(
          "[AVISO] Não foi possível coletar os dados do equipamento (credenciais não configuradas ou máquina inacessível) — os dados anteriores foram mantidos."
        );
        setStatus("⚠ Não foi possível coletar os dados — os valores anteriores foram mantidos.");
        return;
      }
      const salvo = await api.paineisSalvar({
        ...detalhe,
        serial: infos.serial,
        modelo: infos.modelo,
        mac: infos.mac || detalhe.mac,
        diasLigado: infos.diasLigado,
        horasLigado: infos.horasLigado,
        hostname: identificacao.hostname || detalhe.hostname,
        ip: identificacao.ip || detalhe.ip
      });
      setDetalhe(salvo);
      setSelecionado(salvo);
      registrar(
        `[OK] Dados atualizados: ligado ${tempoLigado(infos.diasLigado, infos.horasLigado)}.`
      );
      setStatus(`Dados do painel ${salvo.host} atualizados.`);
      await recarregar();
      void resolverComplemento(salvo);
    } catch (erro) {
      const msg = erro instanceof Error ? erro.message : String(erro);
      registrar(`[ERRO] ${msg}`);
      await ui.mostrarMensagem("warning", "Gerenciador de Painéis", msg);
    } finally {
      setOcupado(false);
    }
  };

  /**
   * Atualiza as informações capturadas (serial, modelo, MAC e tempo ligado)
   * dos painéis que estão visíveis no filtro atual. A execução acontece em
   * segundo plano — o app continua funcionando durante a coleta.
   */
  const atualizarInfosTodos = async () => {
    if (ocupado || atualizandoInfos) return;
    if (!paineisDoLocal.length) {
      await ui.mostrarMensagem(
        "info",
        "Gerenciador de Painéis",
        "Não há painéis visíveis no filtro atual para atualizar."
      );
      return;
    }

    const alvo = paineisDoLocal;
    const ids = alvo.map((p) => p.id);

    setAtualizandoInfos(true);
    setProgressoInfos({ indice: 0, total: alvo.length, host: "", nome: "", ok: true });
    setStatus(
      `Atualizando informações de ${alvo.length} painel(is) em segundo plano — pode continuar usando o app.`
    );
    registrar(
      `[INFO] Atualização em lote iniciada: ${alvo.length} painel(is) visível(is) no filtro atual.`
    );

    try {
      const resposta = await api.paineisAtualizarInfos(ids);
      if (!resposta.iniciado) {
        setAtualizandoInfos(false);
        setProgressoInfos(null);
        registrar(`[AVISO] ${resposta.motivo}`);
        setStatus(`⚠ ${resposta.motivo}`);
      }
    } catch (erro) {
      setAtualizandoInfos(false);
      setProgressoInfos(null);
      const msg = erro instanceof Error ? erro.message : String(erro);
      registrar(`[ERRO] ${msg}`);
      setStatus(`⚠ ${msg}`);
      await ui.mostrarMensagem("warning", "Gerenciador de Painéis", msg);
    }
  };

  const cancelarAtualizacaoInfos = () => {
    void api.paineisAtualizarInfosCancelar();
    setStatus("⛔ Cancelando a atualização das informações...");
  };

  /** Reinicia o equipamento do painel exibido. */
  const reiniciarEquipamento = async () => {
    if (!detalhe || ocupado || reiniciando) return;
    setConfirmarReinicio(false);
    setReiniciando(true);
    setOcupado(true);
    setStatus(`Reiniciando o equipamento ${detalhe.host}...`);
    try {
      const resultado = await api.paineisReiniciar(detalhe.host);
      registrar(resultado.ok ? `[OK] ${resultado.mensagem}` : `[ERRO] ${resultado.mensagem}`);
      setStatus(resultado.ok ? `✅ ${resultado.mensagem}` : `⚠ ${resultado.mensagem}`);
      await ui.mostrarMensagem(
        resultado.ok ? "success" : "warning",
        "Reiniciar Equipamento",
        resultado.mensagem
      );
    } catch (erro) {
      const msg = erro instanceof Error ? erro.message : String(erro);
      registrar(`[ERRO] ${msg}`);
      await ui.mostrarMensagem("warning", "Reiniciar Equipamento", msg);
    } finally {
      setReiniciando(false);
      setOcupado(false);
    }
  };

  const acessar = async () => {
    if (!detalhe || ocupado) return;
    setOcupado(true);
    setStatus(`Abrindo o painel ${detalhe.host}...`);
    try {
      const resultado = await api.paineisAcessar(detalhe);
      registrar(resultado.ok ? `[OK] ${resultado.mensagem}` : `[ERRO] ${resultado.mensagem}`);
      setStatus(resultado.ok ? `✅ ${resultado.mensagem}` : `⚠ ${resultado.mensagem}`);
      if (!resultado.ok) {
        await ui.mostrarMensagem("warning", "Gerenciador de Painéis", resultado.mensagem);
      }
    } catch (erro) {
      const msg = erro instanceof Error ? erro.message : String(erro);
      registrar(`[ERRO] ${msg}`);
      await ui.mostrarMensagem("warning", "Gerenciador de Painéis", msg);
    } finally {
      setOcupado(false);
    }
  };

  // ---------------------------------------------------------------- //
  // Tela de detalhes do painel
  // ---------------------------------------------------------------- //
  if (detalhe) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 14, minHeight: "100%" }}>
        <div className="page-header">
          <div
            className="page-icon"
            style={{ background: "linear-gradient(135deg,#0369a1,#075985)" }}
          >
            <IconMonitor size={26} />
          </div>
          <div>
            <h1>{detalhe.nome || detalhe.host}</h1>
            <p>
              {identificacao?.hostname && identificacao.hostname !== detalhe.host
                ? `${identificacao.hostname} • `
                : ""}
              {identificacao?.ip && identificacao.ip !== detalhe.host
                ? `${identificacao.ip} • `
                : ""}
              {detalhe.local}
              {detalhe.setor ? ` — ${detalhe.setor}` : ""}
            </p>
          </div>
          <div className="page-tag">PAINEL</div>
        </div>

        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="card-title" style={{ margin: 0 }}>
            <IconServer size={16} /> Informações do Equipamento
            <button
              className="btn secondary"
              style={{ marginLeft: "auto", height: 30, fontSize: 12 }}
              onClick={() => setDetalhe(null)}
            >
              <IconArrowLeft size={14} /> Voltar
            </button>
          </div>

          <div className="paineis-infos">
            <div className="painel-info">
              <IconTag size={16} />
              <div>
                <div className="painel-info-label">Número de Série</div>
                <div className="painel-info-valor">{detalhe.serial || "-"}</div>
              </div>
            </div>
            <div className="painel-info">
              <IconMonitor size={16} />
              <div>
                <div className="painel-info-label">Modelo do Equipamento</div>
                <div className="painel-info-valor">{detalhe.modelo || "-"}</div>
              </div>
            </div>
            <div className="painel-info">
              <IconClock size={16} />
              <div>
                <div className="painel-info-label">Quantos dias está ligado</div>
                <div className="painel-info-valor">
                  {tempoLigado(detalhe.diasLigado, detalhe.horasLigado)}
                </div>
              </div>
            </div>
            <div className="painel-info">
              <IconActivity size={16} />
              <div>
                <div className="painel-info-label">Endereço MAC</div>
                <div className="painel-info-valor">{detalhe.mac || "-"}</div>
              </div>
            </div>
          </div>

          <div
            className="grid"
            style={{ gridTemplateColumns: "1fr 1fr 1fr 1.2fr auto auto auto", alignItems: "end" }}
          >
            <div className="field">
              <label>Nome do Painel</label>
              <input
                className="input"
                value={detalhe.nome || ""}
                readOnly
                placeholder="Não informado"
              />
            </div>
            <div className="field">
              <label>Hostname</label>
              <input
                className="input"
                value={identificacao?.hostname || (ehIp(detalhe.host) ? "" : detalhe.host)}
                readOnly
                placeholder={identificacao ? "-" : "Resolvendo..."}
              />
            </div>
            <div className="field">
              <label>IP</label>
              <input
                className="input"
                value={identificacao?.ip || (ehIp(detalhe.host) ? detalhe.host : "")}
                readOnly
                placeholder={identificacao ? "-" : "Resolvendo..."}
              />
            </div>
            <div className="field">
              <label>Local / Setor</label>
              <input
                className="input"
                value={`${detalhe.local}${detalhe.setor ? ` / ${detalhe.setor}` : ""}`}
                readOnly
              />
            </div>
            <button className="btn secondary lg" onClick={atualizarInfos} disabled={ocupado}>
              <IconRefresh size={16} /> Atualizar dados
            </button>
            <button
              className="btn danger lg"
              onClick={() => setConfirmarReinicio(true)}
              disabled={ocupado || reiniciando}
              title="Reiniciar este equipamento remotamente"
            >
              <IconPower size={16} /> {reiniciando ? "Reiniciando..." : "Reiniciar Equipamento"}
            </button>
            <button className="btn success lg" onClick={acessar} disabled={ocupado}>
              <IconMonitor size={16} /> {ocupado ? "Abrindo..." : "Acessar com 1 clique"}
            </button>
          </div>
        </div>

        <div className="page-footer">
          <div className="status-text" style={{ flex: 1 }}>
            {status}
          </div>
          <button className="btn secondary" onClick={() => setDetalhe(null)}>
            <IconArrowLeft size={14} /> Voltar para a lista
          </button>
        </div>

        {confirmarReinicio && (
          <ModalConfirmarReinicio
            host={detalhe.host}
            nome={detalhe.nome || detalhe.host}
            aoConfirmar={() => void reiniciarEquipamento()}
            aoFechar={() => setConfirmarReinicio(false)}
          />
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------- //
  // Tela principal
  // ---------------------------------------------------------------- //
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, minHeight: "100%" }}>
      <div className="page-header">
        <div
          className="page-icon"
          style={{ background: "linear-gradient(135deg,#0f766e,#134e4a)" }}
        >
          <IconMonitor size={26} />
        </div>
        <div>
          <h1>Gerenciador de Painéis</h1>
          <p>Cadastro, consulta e acesso com 1 clique aos painéis de atendimento</p>
        </div>
        <div className="page-tag">PAINÉIS • LOCAIS • ACESSO</div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="paineis-topo">
        {/* Origem dos painéis */}
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="card-title" style={{ margin: 0 }}>
            <IconFolder size={16} /> Local de Painéis
          </div>

          <div className="grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="field">
              <label>Local de Painéis</label>
              <select
                className="select"
                value={config.modo}
                onChange={(e) => void trocarModo(e.target.value as "rede" | "local")}
                disabled={ocupado}
              >
                <option value="local">Diretório Local</option>
                <option value="rede">Pasta Compartilhada</option>
              </select>
            </div>

            {config.modo === "local" && (
              <div className="field">
                <label>Diretório Local</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    className="input"
                    value={config.diretorioLocal}
                    readOnly
                    placeholder="Escolha a pasta dos painéis..."
                  />
                  <button className="btn secondary" onClick={escolherDiretorio} disabled={ocupado}>
                    <IconFolder size={15} /> Escolher
                  </button>
                </div>
              </div>
            )}
          </div>

          {config.modo === "local" && (
            <div className="info-item">
              <IconServer size={16} />
              <div>
                <div style={{ fontWeight: 700, fontSize: 12.5 }}>Arquivos em uso</div>
                <div style={{ color: "var(--muted)", fontSize: 11.5, wordBreak: "break-all" }}>
                  {pastaAtiva || "..."}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Cadastro */}
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="card-title" style={{ margin: 0 }}>
            <IconPlus size={16} /> {editandoId ? "Editando Painel" : "Novo Painel"}
          </div>

          <div className="grid" style={{ gridTemplateColumns: "1fr 1fr 1fr 1fr" }}>
            <div className="field">
              <label>Hostname/IP:</label>
              <input
                className="input"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="Ex: HBD2-TISSSTI09 ou 10.149.1.5"
                disabled={ocupado}
              />
            </div>
            <div className="field">
              <label>Nome do Painel:</label>
              <input
                className="input"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                placeholder="Ex: Painel Diretoria 01"
                disabled={ocupado}
              />
            </div>
            <div className="field">
              <label>Local:</label>
              <ContatoCombo
                valor={local}
                itens={locais}
                placeholder="Ex: Unidade Central"
                desabilitado={ocupado}
                aoMudar={setLocal}
                textoFiltro="Filtrar locais..."
                textoVazio="Nenhum local encontrado."
                tituloToggle="Locais cadastrados"
                selecaoUnica
                aoRemoverItem={async (nome) => {
                  const lista = await api.paineisLocaisRemover(nome);
                  setLocais(lista);
                  registrar(`[OK] Local "${nome}" removido da lista.`);
                  setStatus(`Local "${nome}" removido da lista.`);
                }}
              />
            </div>
            <div className="field">
              <label>Setor:</label>
              <ContatoCombo
                valor={setor}
                itens={setores}
                placeholder="Ex: Atendimento"
                desabilitado={ocupado}
                aoMudar={setSetor}
                textoFiltro="Filtrar setores..."
                textoVazio="Nenhum setor encontrado."
                tituloToggle="Setores disponíveis"
                ocultarRemover
                selecaoUnica
                aoRemoverItem={() => undefined}
              />
            </div>
          </div>

          <div className="grid" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
            <button className="btn lg" onClick={adicionar} disabled={ocupado}>
              <IconPlus size={16} /> {editandoId ? "Salvar Alterações" : "Adicionar"}
            </button>
            <button className="btn secondary lg" onClick={editar} disabled={ocupado || !selecionado}>
              <IconSave size={16} /> Editar
            </button>
            <button className="btn danger lg" onClick={excluir} disabled={ocupado || !selecionado}>
              <IconEraser size={16} /> Excluir
            </button>
          </div>

          <div className="console-box" style={{ maxHeight: 110, overflow: "auto" }}>
            {logs.map((l) => (
              <div key={l.id} className="log-line">
                {l.texto}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>

      {/* Locais e painéis */}
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="card-title" style={{ margin: 0 }}>
          <IconMonitor size={16} style={{ color: "var(--accent)" }} /> Locais e Painéis
          <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
            <button
              className={`btn secondary ${atualizandoInfos ? "atualizando" : ""}`}
              style={{ height: 30, fontSize: 12 }}
              onClick={() => void atualizarInfosTodos()}
              disabled={ocupado || atualizandoInfos}
              title={
                paineisDoLocal.length
                  ? `Coleta serial, modelo, MAC e tempo ligado dos ${paineisDoLocal.length} painel(is) visível(is) no filtro`
                  : "Coleta serial, modelo, MAC e tempo ligado dos painéis visíveis no filtro"
              }
            >
              {atualizandoInfos ? (
                <>
                  <IconRefresh size={14} className="girando" />
                  {progressoInfos && progressoInfos.total > 0
                    ? `Atualizando ${progressoInfos.indice}/${progressoInfos.total}...`
                    : "Atualizando informações..."}
                </>
              ) : (
                <>
                  <IconRefresh size={14} />
                  Atualizar Informações dos Painéis
                </>
              )}
            </button>
            {atualizandoInfos && (
              <button
                className="btn link"
                style={{ height: 30, fontSize: 12 }}
                onClick={cancelarAtualizacaoInfos}
                title="Interrompe a atualização — os painéis já coletados são mantidos"
              >
                Cancelar
              </button>
            )}
            <button
              className="btn secondary"
              style={{ height: 30, fontSize: 12 }}
              onClick={() => void recarregar()}
              disabled={ocupado}
              title="Recarrega a lista de painéis cadastrados"
            >
              <IconRefresh size={14} /> Atualizar Lista de Painéis
            </button>
          </div>
        </div>

        <div className="field">
          <label>Filtrar local</label>
          <div style={{ position: "relative" }}>
            <IconSearch
              size={14}
              style={{ position: "absolute", left: 10, top: 14, color: "var(--faint)" }}
            />
            <input
              className="input"
              style={{ paddingLeft: 30 }}
              value={filtroLocal}
              onChange={(e) => setFiltroLocal(e.target.value)}
              placeholder="Digite para achar o local..."
            />
          </div>
        </div>

        <div className="paineis-locais">
          {locaisFiltrados.length === 0 ? (
            <div className="padroes-vazio" style={{ padding: "16px 12px" }}>
              <IconServer size={22} />
              <div>Nenhum local cadastrado. Adicione um painel para criar o primeiro local.</div>
            </div>
          ) : (
            locaisFiltrados.map((nome) => {
              const total = paineis.filter((p) => p.local.toLowerCase() === nome.toLowerCase()).length;
              const ativo = locaisSelecionados.includes(nome);
              return (
                <button
                  key={nome}
                  className={`painel-local-btn ${ativo ? "ativo" : ""}`}
                  onClick={() =>
                    setLocaisSelecionados((atuais) =>
                      atuais.includes(nome) ? atuais.filter((l) => l !== nome) : [...atuais, nome]
                    )
                  }
                  title={
                    ativo
                      ? "Clique para remover este local do filtro"
                      : "Clique para atualizar apenas os painéis deste local"
                  }
                >
                  <IconServer size={14} /> {nome}
                  <span className="painel-local-total">{total}</span>
                </button>
              );
            })
          )}
        </div>

        <div className="paineis-divider" />

        <div className="field">
          <label>Filtrar painel</label>
          <div style={{ position: "relative" }}>
            <IconSearch
              size={14}
              style={{ position: "absolute", left: 10, top: 14, color: "var(--faint)" }}
            />
            <input
              className="input"
              style={{ paddingLeft: 30 }}
              value={filtroPainel}
              onChange={(e) => setFiltroPainel(e.target.value)}
              placeholder="Digite nome, hostname, setor ou serial..."
            />
          </div>
        </div>

        {locaisSelecionados.length > 0 && (
          <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
            Mostrando os painéis de{" "}
            <b>
              {locaisSelecionados.length === 1
                ? locaisSelecionados[0]
                : `${locaisSelecionados.length} locais selecionados`}
            </b>{" "}
            ({paineisDoLocal.length} painel(is)) —{" "}
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                setLocaisSelecionados([]);
              }}
              style={{ color: "var(--accent)" }}
            >
              ver todos
            </a>
          </div>
        )}

        <div className="paineis-grid">
          {paineisDoLocal.length === 0 ? (
            <div className="padroes-vazio" style={{ padding: "22px 12px" }}>
              <IconMonitor size={24} />
              <div>Nenhum painel encontrado neste local.</div>
            </div>
          ) : (
            paineisDoLocal.map((p) => (
              <button
                key={p.id}
                className={`painel-card ${selecionado?.id === p.id ? "selecionado" : ""}`}
                title="Clique para selecionar • duplo clique para abrir os detalhes"
                onClick={() => selecionarPainel(p)}
                onDoubleClick={() => abrirPainel(p)}
              >
                <div className="painel-card-titulo" title={p.nome || p.host}>
                  {p.nome || p.host}
                </div>
                {p.nome ? (
                  <div className="painel-card-sub" title={p.host}>
                    {p.host}
                  </div>
                ) : null}
                <div
                  className="painel-card-sub"
                  title={`${p.local}${p.setor ? ` • ${p.setor}` : ""}`}
                >
                  {p.local}
                  {p.setor ? ` • ${p.setor}` : ""}
                </div>
                <div className="painel-card-linha">
                  <IconTag size={12} /> <span title={p.serial}>{p.serial || "sem série"}</span>
                </div>
                <div className="painel-card-linha">
                  <IconMonitor size={12} /> <span title={p.modelo}>{p.modelo || "sem modelo"}</span>
                </div>
                <div className="painel-card-linha">
                  <IconClock size={12} />{" "}
                  <span>{tempoLigado(p.diasLigado, p.horasLigado)}</span>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      <div className="page-footer">
        <div className="status-text" style={{ flex: 1 }}>
          {status}
        </div>
        <div className="clock">
          <IconClock size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
          {paineisDoLocal.length} de {paineis.length} painel(is) • {locais.length} local(is)
        </div>
      </div>
    </div>
  );
}

/** Confirmação antes de reiniciar o equipamento do painel. */
function ModalConfirmarReinicio({
  host,
  nome,
  aoConfirmar,
  aoFechar
}: {
  host: string;
  nome: string;
  aoConfirmar: () => void;
  aoFechar: () => void;
}) {
  return (
    <div className="modal-overlay">
      <div className="modal" style={{ width: 480 }}>
        <div className="modal-head">
          <div className="modal-icon error">
            <IconAlert size={20} />
          </div>
          <h2>Reiniciar Equipamento</h2>
        </div>
        <div className="modal-body" style={{ whiteSpace: "pre-line" }}>
          {`Deseja realmente reiniciar o equipamento "${nome}" (${host})?\n\n` +
            "O equipamento será desligado e ligado novamente imediatamente.\n" +
            "Usuários conectados perderão a sessão e o painel ficará indisponível por alguns instantes."}
        </div>
        <div className="modal-foot">
          <button className="btn secondary" onClick={aoFechar}>
            Cancelar
          </button>
          <div style={{ flex: 1 }} />
          <button className="btn danger" onClick={aoConfirmar}>
            <IconPower size={16} /> Sim, reiniciar agora
          </button>
        </div>
      </div>
    </div>
  );
}
