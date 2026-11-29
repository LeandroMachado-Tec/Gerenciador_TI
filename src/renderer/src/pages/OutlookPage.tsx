import { useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  AppInfo,
  ConfigSmtp,
  GraphDispositivo,
  GraphStatus,
  ListaContatos,
  OutlookStatus,
  PadraoMensagem
} from "../api";
import { useUI } from "../components/ui";
import { ContatoCombo } from "../components/ContatoCombo";
import {
  IconCheck,
  IconClock,
  IconEraser,
  IconKey,
  IconMail,
  IconPaperclip,
  IconPlus,
  IconSave,
  IconTemplate,
  IconX
} from "../components/Icons";

interface LinhaConsole {
  id: number;
  texto: string;
}

interface EdicaoPendente {
  nome: string;
  assunto: string;
  corpo: string;
  arquivo: string | null;
}

let contadorLinhas = 0;

function placeholders(texto: string, hostname: string, usuario: string): string {
  const agora = new Date();
  const data = agora.toLocaleDateString("pt-BR");
  const hora = agora.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return texto
    .replace(/\{data\}/gi, data)
    .replace(/\{hora\}/gi, hora)
    .replace(/\{usuario\}/gi, usuario)
    .replace(/\{hostname\}/gi, hostname);
}

export function OutlookPage() {
  const ui = useUI();

  const [para, setPara] = useState("");
  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");
  const [assunto, setAssunto] = useState("");
  const [corpo, setCorpo] = useState("");
  const [anexos, setAnexos] = useState<string[]>([]);
  const [metodo, setMetodo] = useState<"outlook" | "smtp" | "mailto" | "graph">("outlook");

  const [outlook, setOutlook] = useState<OutlookStatus | null>(null);
  const [graph, setGraph] = useState<GraphStatus>({
    clientId: "",
    conectado: false,
    conta: "",
    nomeConta: ""
  });
  const [clientId, setClientId] = useState("");
  const [dispositivo, setDispositivo] = useState<GraphDispositivo | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [padroes, setPadroes] = useState<PadraoMensagem[]>([]);
  const [contatos, setContatos] = useState<ListaContatos>({ para: [], cc: [] });
  const [pasta, setPasta] = useState("");
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [edicao, setEdicao] = useState<EdicaoPendente | null>(null);
  const [smtp, setSmtp] = useState<ConfigSmtp>({
    host: "",
    porta: 587,
    usuario: "",
    senha: "",
    ssl: true,
    remetente: ""
  });

  const [consoleLinhas, setConsoleLinhas] = useState<LinhaConsole[]>([]);
  const [status, setStatus] = useState("Pronto para enviar.");
  const [emExecucao, setEmExecucao] = useState(false);
  const [relogio, setRelogio] = useState(() =>
    new Date().toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    })
  );

  const registrar = useCallback((texto: string) => {
    setConsoleLinhas((l) => [...l.slice(-199), { id: ++contadorLinhas, texto }]);
  }, []);

  const carregarPadroes = useCallback(async () => {
    const lista = await api.outlookPadroesListar();
    setPadroes(lista);
    setSelecionado((atual) =>
      atual && lista.some((p) => p.arquivo === atual) ? atual : null
    );
  }, []);

  const carregarContatos = useCallback(async () => {
    const lista = await api.outlookContatosObter();
    setContatos(lista);
  }, []);

  useEffect(() => {
    void api.outlookDetectar().then((status) => {
      setOutlook(status);
      if (!status.instalado) {
        setMetodo("mailto");
        registrar("[INFO] Outlook não encontrado — usando o cliente de e-mail padrão.");
      } else {
        registrar(
          `[OK] Outlook detectado${status.versao ? ` (${status.versao})` : ""}${
            status.perfis.length ? ` — perfil: ${status.perfis[0]}` : ""
          }.`
        );
      }
    });
    void api.outlookPastaPadroes().then(setPasta);
    void api.outlookSmtpObter().then(setSmtp);
    void api.info().then(setInfo);
    void carregarPadroes();
    void carregarContatos();
    void api.outlookGraphStatus().then((status) => {
      setGraph(status);
      setClientId(status.clientId);
    });
  }, [carregarContatos, carregarPadroes, registrar]);

  useEffect(() => {
    const off = api.onOutlookLinha((e) => registrar(e.texto));
    return off;
  }, [registrar]);

  useEffect(() => {
    if (!dispositivo) return;
    const intervalo = setInterval(async () => {
      const status = await api.outlookGraphStatus();
      setGraph(status);
      if (status.conectado) {
        setDispositivo(null);
        registrar(`[OK] Microsoft 365 conectado: ${status.conta || status.nomeConta}`);
        setStatus(`Conta Microsoft 365 conectada: ${status.conta || status.nomeConta}`);
      }
    }, 3000);
    return () => clearInterval(intervalo);
  }, [dispositivo, registrar]);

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

  const padraoAtual = useMemo(
    () => padroes.find((p) => p.arquivo === selecionado) || null,
    [padroes, selecionado]
  );

  const usarPadrao = () => {
    if (!padraoAtual) return;
    const usuario = info?.usuario || "";
    setAssunto(placeholders(padraoAtual.assunto, info?.hostname || "", usuario));
    setCorpo(placeholders(padraoAtual.corpo, info?.hostname || "", usuario));
    registrar(`[INFO] Padrão aplicado: ${padraoAtual.nome}`);
    setStatus(`Padrão "${padraoAtual.nome}" aplicado à mensagem.`);
  };

  const editarPadrao = () => {
    if (!padraoAtual) return;
    setEdicao({
      nome: padraoAtual.nome,
      assunto: padraoAtual.assunto,
      corpo: padraoAtual.corpo,
      arquivo: padraoAtual.arquivo
    });
  };

  const excluirPadrao = async () => {
    if (!padraoAtual) return;
    const confirmar = await ui.mostrarDialog({
      tipo: "confirm",
      titulo: "Padrão de Mensagem",
      mensagem: `Remover o padrão "${padraoAtual.nome}"?\n\nO arquivo será apagado da pasta de padrões.`
    });
    if (!confirmar) return;
    await api.outlookPadroesRemover(padraoAtual.arquivo);
    await carregarPadroes();
    registrar(`[OK] Padrão removido: ${padraoAtual.nome}`);
    setStatus(`Padrão "${padraoAtual.nome}" removido.`);
  };

  const salvarEdicao = async () => {
    if (!edicao) return;
    if (!edicao.nome.trim()) {
      await ui.mostrarMensagem("warning", "Padrão de Mensagem", "Informe o nome do padrão.");
      return;
    }
    const salvo = await api.outlookPadroesSalvar({
      nome: edicao.nome,
      assunto: edicao.assunto,
      corpo: edicao.corpo,
      arquivo: edicao.arquivo
    });
    setEdicao(null);
    await carregarPadroes();
    setSelecionado(salvo.arquivo);
    registrar(`[OK] Padrão salvo: ${salvo.nome}`);
    setStatus(`Padrão "${salvo.nome}" salvo em ${pasta}`);
  };

  const anexarArquivos = async () => {
    const arquivos = await api.outlookSelecionarAnexos();
    if (!arquivos.length) return;
    setAnexos((atuais) => [...new Set([...atuais, ...arquivos])]);
  };

  const apagarContato = async (tipo: "para" | "cc", email: string) => {
    const lista = await api.outlookContatosRemover(tipo, email);
    setContatos(lista);
    registrar(`[OK] E-mail apagado da lista de usados: ${email}`);
    setStatus(`E-mail apagado: ${email}`);
  };

  const salvarClientId = async () => {
    const status = await api.outlookGraphConfigSalvar(clientId.trim());
    setGraph(status);
    registrar("[OK] Client ID do Microsoft 365 salvo.");
    setStatus("Client ID salvo.");
  };

  const conectarGraph = async () => {
    try {
      const info = await api.outlookGraphConectar(clientId.trim());
      setDispositivo(info);
      registrar(`[INFO] Código de acesso: ${info.userCode}`);
      setStatus("Aguardando o login no Microsoft 365...");
    } catch (erro) {
      const msg = erro instanceof Error ? erro.message : String(erro);
      registrar(`[ERRO] ${msg}`);
      setStatus(`⚠ ${msg}`);
      await ui.mostrarMensagem("warning", "Microsoft 365", msg);
    }
  };

  const desconectarGraph = async () => {
    const status = await api.outlookGraphDesconectar();
    setGraph(status);
    registrar("[OK] Conta Microsoft 365 desconectada.");
    setStatus("Conta Microsoft 365 desconectada.");
  };

  const salvarSmtp = async () => {
    const ok = await api.outlookSmtpSalvar(smtp);
    if (ok) {
      registrar("[OK] Configuração SMTP salva.");
      setStatus("Configuração do SMTP salva com segurança.");
    } else {
      await ui.mostrarMensagem("warning", "Outlook", "Não foi possível salvar a configuração SMTP.");
    }
  };

  const enviar = async () => {
    if (emExecucao) return;

    if (!para.trim()) {
      await ui.mostrarMensagem("warning", "Outlook", "Informe ao menos um destinatário.");
      return;
    }

    let metodoEnvio = metodo;

    if (metodo === "mailto" && anexos.length > 0) {
      if (outlook?.instalado) {
        const ok = await ui.mostrarDialog({
          tipo: "confirm",
          titulo: "Anexos não suportados",
          mensagem:
            "O cliente de e-mail padrão não transporta anexos pelo link mailto.\n\nDeseja enviar pelo Outlook instalado (com os anexos)?\n\nPara manter o cliente padrão, use um servidor SMTP configurado."
        });
        if (!ok) {
          registrar("[AVISO] Envio cancelado — mailto não transporta anexos.");
          setStatus("Envio cancelado: o cliente padrão não transporta anexos.");
          return;
        }
        metodoEnvio = "outlook";
        registrar("[INFO] Enviando pelo Outlook instalado para incluir os anexos.");
      } else {
        await ui.mostrarMensagem(
          "warning",
          "Anexos não suportados",
          "O cliente de e-mail padrão não transporta anexos.\n\nConfigure um servidor SMTP para enviar a mensagem com anexos."
        );
        return;
      }
    }

    setEmExecucao(true);
    setStatus("Enviando mensagem...");
    registrar(`[INFO] Destinatários: ${para.trim()}`);

    try {
      const resultado = await api.outlookEnviar({
        para,
        cc,
        bcc,
        assunto,
        corpo,
        anexos,
        metodo: metodoEnvio,
        smtp
      });

      if (resultado.ok) {
        setStatus(`✅ ${resultado.mensagem}`);
        await ui.mostrarMensagem("success", "Outlook", resultado.mensagem);
        await carregarContatos();
        if (metodoEnvio !== "mailto") {
          setPara("");
          setCc("");
          setBcc("");
          setAssunto("");
          setCorpo("");
          setAnexos([]);
        }
      } else {
        setStatus(`⚠ ${resultado.mensagem}`);
        registrar(`[ERRO] ${resultado.mensagem}`);
        await ui.mostrarMensagem("warning", "Outlook", resultado.mensagem);
      }
    } catch (erro) {
      const msg = erro instanceof Error ? erro.message : String(erro);
      setStatus("⚠ Falha ao enviar a mensagem.");
      registrar(`[ERRO] ${msg}`);
    } finally {
      setEmExecucao(false);
    }
  };

  const rotuloMetodo =
    metodo === "outlook"
      ? "Outlook clássico (envio direto)"
      : metodo === "smtp"
        ? "Servidor SMTP"
        : metodo === "graph"
          ? "Microsoft 365 / Outlook Web"
          : "Abrir no cliente de e-mail padrão";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, minHeight: "100%" }}>
      {/* Cabeçalho */}
      <div className="page-header">
        <div className="page-icon" style={{ background: "linear-gradient(135deg,#0369a1,#075985)" }}>
          <IconMail size={26} />
        </div>
        <div>
          <h1>Outlook</h1>
          <p>Envie e-mails e reutilize padrões de mensagem</p>
        </div>
        <div className="page-tag">E-MAIL • PADRÕES • RÁPIDO</div>
      </div>

      <div className="outlook-grid">
        {/* Composer */}
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="card-title" style={{ margin: 0 }}>
            <IconMail size={16} /> Nova Mensagem
          </div>

          <div className="grid" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
            <div className="field">
              <label>Para</label>
              <ContatoCombo
                valor={para}
                itens={contatos.para}
                placeholder="fulano@empresa.com; Beltrano@empresa.com"
                desabilitado={emExecucao}
                aoMudar={setPara}
                aoRemoverItem={(email) => apagarContato("para", email)}
              />
            </div>
            <div className="field">
              <label>Cc</label>
              <ContatoCombo
                valor={cc}
                itens={contatos.cc}
                placeholder="opcional"
                desabilitado={emExecucao}
                aoMudar={setCc}
                aoRemoverItem={(email) => apagarContato("cc", email)}
              />
            </div>
            <div className="field">
              <label>Bcc</label>
              <input
                className="input"
                value={bcc}
                onChange={(e) => setBcc(e.target.value)}
                placeholder="opcional"
                disabled={emExecucao}
              />
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 11.5,
              color: "var(--faint)"
            }}
          >
            <IconSave size={13} />
            <span>
              E-mails usados em Para/Cc ficam salvos em{" "}
              {pasta ? `${pasta}\\PARA-CC\\para-cc.txt` : "..."}
            </span>
          </div>

          <div className="field">
            <label>Assunto</label>
            <input
              className="input"
              value={assunto}
              onChange={(e) => setAssunto(e.target.value)}
              placeholder="Ex: Passagem de Plantão"
              disabled={emExecucao}
            />
          </div>

          <div className="field" style={{ flex: 1, minHeight: 180 }}>
            <label>Mensagem</label>
            <textarea
              className="input"
              style={{ height: "100%", minHeight: 170, padding: "12px", resize: "vertical" }}
              value={corpo}
              onChange={(e) => setCorpo(e.target.value)}
              placeholder="Escreva a mensagem..."
              disabled={emExecucao}
            />
          </div>

          {anexos.length > 0 && (
            <div className="anexos-lista">
              {anexos.map((arquivo) => (
                <div key={arquivo} className="anexo-item" title={arquivo}>
                  <IconPaperclip size={13} />
                  <span>{arquivo.split(/[\\/]/).pop()}</span>
                  <button
                    className="anexo-remover"
                    title="Remover anexo"
                    onClick={() => setAnexos((a) => a.filter((x) => x !== arquivo))}
                    disabled={emExecucao}
                  >
                    <IconX size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="grid" style={{ gridTemplateColumns: "1fr 1fr", alignItems: "end" }}>
            <div className="field">
              <label>Enviar via</label>
              <select
                className="select"
                value={metodo}
                onChange={(e) =>
                  setMetodo(e.target.value as "outlook" | "smtp" | "mailto" | "graph")
                }
                disabled={emExecucao}
              >
                <option value="outlook" disabled={!outlook?.instalado}>
                  Outlook clássico (envio direto)
                </option>
                <option value="smtp">Servidor SMTP</option>
                <option value="graph">Microsoft 365 / Outlook Web (Graph)</option>
                <option value="mailto">Abrir no cliente de e-mail padrão</option>
              </select>
            </div>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn secondary" onClick={anexarArquivos} disabled={emExecucao}>
                <IconPaperclip size={15} /> Anexar
              </button>
              <button className="btn success" onClick={enviar} disabled={emExecucao}>
                <IconMail size={15} /> {emExecucao ? "Enviando..." : "Enviar E-mail"}
              </button>
            </div>
          </div>

          {metodo === "smtp" && (
            <div className="smtp-box">
              <div className="grid" style={{ gridTemplateColumns: "1fr 110px 1fr" }}>
                <div className="field">
                  <label>Servidor SMTP</label>
                  <input
                    className="input"
                    value={smtp.host}
                    onChange={(e) => setSmtp({ ...smtp, host: e.target.value })}
                    placeholder="smtp.empresa.com"
                    disabled={emExecucao}
                  />
                </div>
                <div className="field">
                  <label>Porta</label>
                  <input
                    className="input"
                    value={smtp.porta}
                    onChange={(e) => setSmtp({ ...smtp, porta: Number(e.target.value) || 587 })}
                    disabled={emExecucao}
                  />
                </div>
                <div className="field">
                  <label>Usuário</label>
                  <input
                    className="input"
                    value={smtp.usuario}
                    onChange={(e) => setSmtp({ ...smtp, usuario: e.target.value })}
                    placeholder="email@empresa.com"
                    disabled={emExecucao}
                  />
                </div>
              </div>
              <div className="grid" style={{ gridTemplateColumns: "1fr 1fr auto", alignItems: "end" }}>
                <div className="field">
                  <label>Senha</label>
                  <input
                    className="input"
                    type="password"
                    value={smtp.senha}
                    onChange={(e) => setSmtp({ ...smtp, senha: e.target.value })}
                    placeholder="senha / senha de aplicativo"
                    disabled={emExecucao}
                  />
                </div>
                <div className="field">
                  <label>Remetente (From)</label>
                  <input
                    className="input"
                    value={smtp.remetente}
                    onChange={(e) => setSmtp({ ...smtp, remetente: e.target.value })}
                    placeholder={smtp.usuario || "email@empresa.com"}
                    disabled={emExecucao}
                  />
                </div>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <label className="check-inline">
                    <input
                      type="checkbox"
                      checked={smtp.ssl}
                      onChange={(e) => setSmtp({ ...smtp, ssl: e.target.checked })}
                      disabled={emExecucao}
                    />
                    SSL/TLS
                  </label>
                  <button className="btn secondary" onClick={salvarSmtp} disabled={emExecucao}>
                    <IconSave size={15} /> Salvar
                  </button>
                </div>
              </div>
            </div>
          )}

          {metodo === "graph" && (
            <div className="smtp-box">
              <div className="grid" style={{ gridTemplateColumns: "1fr auto auto", alignItems: "end" }}>
                <div className="field">
                  <label>Client ID (aplicativo do Entra ID)</label>
                  <input
                    className="input"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    disabled={emExecucao}
                  />
                </div>
                <button className="btn secondary" onClick={salvarClientId} disabled={emExecucao}>
                  <IconSave size={15} /> Salvar
                </button>
                {graph.conectado ? (
                  <button className="btn danger" onClick={desconectarGraph} disabled={emExecucao}>
                    <IconX size={15} /> Desconectar
                  </button>
                ) : (
                  <button
                    className="btn"
                    onClick={conectarGraph}
                    disabled={emExecucao || !clientId.trim()}
                  >
                    <IconKey size={15} /> Conectar conta
                  </button>
                )}
              </div>

              <div className="info-item">
                <IconKey size={16} />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 12.5 }}>
                    {graph.conectado
                      ? `Conectado como ${graph.conta || graph.nomeConta}`
                      : "Nenhuma conta Microsoft 365 conectada"}
                  </div>
                  <div style={{ color: "var(--muted)", fontSize: 11.5 }}>
                    {graph.conectado
                      ? "As mensagens são enviadas pela Graph API, com anexos, direto desta conta."
                      : "Gratuito: envie pela Graph API usando a mesma conta do Outlook Web."}
                  </div>
                </div>
              </div>

              <div style={{ fontSize: 11.5, color: "var(--faint)", lineHeight: 1.5 }}>
                Para criar o aplicativo (uma única vez, gratuito): em portal.azure.com abra{" "}
                <b>Microsoft Entra ID › App registrations › New registration</b> — marque{" "}
                <b>Accounts in any organizational directory and personal Microsoft accounts</b>, em{" "}
                <b>Authentication</b> ative <b>Allow public client flows</b> e nas permissões
                delegadas adicione <b>Mail.Send</b> e <b>User.Read</b>. Depois copie o{" "}
                <b>Application (client) ID</b> e cole no campo acima.
              </div>
            </div>
          )}

          <div className="console-box" style={{ maxHeight: 130, overflow: "auto" }}>
            {consoleLinhas.map((l) => (
              <div key={l.id} className="log-line">
                {l.texto}
              </div>
            ))}
          </div>
        </div>

        {/* Padrões */}
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="card-title" style={{ margin: 0 }}>
            <IconTemplate size={16} /> Padrões de Mensagem
            <button
              className="btn secondary"
              style={{ marginLeft: "auto", height: 30, fontSize: 12 }}
              onClick={() =>
                setEdicao({ nome: "", assunto: "", corpo: "", arquivo: null })
              }
            >
              <IconPlus size={14} /> Novo
            </button>
          </div>

          <div className="padroes-lista">
            {padroes.length === 0 ? (
              <div className="padroes-vazio">
                <IconTemplate size={26} />
                <div>
                  Nenhum padrão criado ainda.
                  <br />
                  Crie um padrão para reutilizar assunto e mensagem.
                </div>
              </div>
            ) : (
              padroes.map((p) => (
                <div
                  key={p.arquivo}
                  className={`padrao-item ${selecionado === p.arquivo ? "selecionado" : ""}`}
                  onClick={() => setSelecionado(p.arquivo)}
                >
                  <div className="padrao-nome">{p.nome}</div>
                  <div className="padrao-assunto">
                    {p.assunto || "(sem assunto)"}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="padroes-acoes">
            <button
              className="btn success"
              onClick={usarPadrao}
              disabled={!padraoAtual || emExecucao}
            >
              <IconCheck size={15} /> Usar
            </button>
            <button
              className="btn secondary"
              onClick={editarPadrao}
              disabled={!padraoAtual || emExecucao}
            >
              <IconTemplate size={15} /> Editar
            </button>
            <button
              className="btn danger"
              onClick={excluirPadrao}
              disabled={!padraoAtual || emExecucao}
            >
              <IconEraser size={15} /> Remover
            </button>
          </div>

          <div className="info-item" style={{ marginTop: "auto" }}>
            <IconTemplate size={16} />
            <div>
              <div style={{ fontWeight: 700, fontSize: 12.5 }}>Arquivos dos padrões</div>
              <div style={{ color: "var(--muted)", fontSize: 11.5, wordBreak: "break-all" }}>
                {pasta || "..."}
              </div>
            </div>
          </div>

          <div className="outlook-status">
            <div className="stat-icon" style={{ background: "var(--tint-accent-bg)", color: "var(--tint-accent-fg)" }}>
              <IconMail size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="stat-value" style={{ fontSize: 14 }}>
                {outlook?.instalado
                  ? "Outlook clássico instalado"
                  : outlook?.novoInstalado
                    ? "Novo Outlook instalado"
                    : "Sem Outlook local"}
              </div>
              <div className="stat-label">
                {outlook?.instalado
                  ? `Versão ${outlook.versao || "?"} • Envio: ${rotuloMetodo}`
                  : "O envio usará o Microsoft 365 ou o seu programa de e-mail padrão"}
              </div>
              {outlook?.novoInstalado && (
                <div className="stat-label" style={{ marginTop: 4, color: "var(--faint)" }}>
                  Novo Outlook {outlook.versaoNovo ? `(${outlook.versaoNovo})` : ""} detectado — ele
                  não permite automação. Envie por "Microsoft 365 / Outlook Web" ou defina-o como
                  programa de e-mail padrão do Windows.
                  <div style={{ marginTop: 6 }}>
                    <button
                      className="btn secondary"
                      style={{ height: 26, fontSize: 11.5 }}
                      onClick={() => api.outlookAbrirExterno("ms-settings:defaultapps")}
                    >
                      Definir como programa de e-mail padrão
                    </button>
                  </div>
                </div>
              )}
              {outlook?.instalado && (
                <div className="stat-label" style={{ marginTop: 4, color: "var(--faint)" }}>
                  Na primeira vez o Outlook pode abrir a janela de configuração — conclua-a para enviar.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Rodapé */}
      <div className="page-footer">
        <div className="status-text" style={{ flex: 1 }}>
          {status}
        </div>
        <div className="clock">
          <IconClock size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
          {relogio}
        </div>
      </div>

      {dispositivo && (
        <div className="modal-overlay">
          <div className="modal" style={{ width: 460 }}>
            <div className="modal-head">
              <div className="modal-icon info">
                <IconKey size={20} />
              </div>
              <h2>Conectar conta Microsoft 365</h2>
            </div>
            <div className="modal-body" style={{ whiteSpace: "normal" }}>
              <div style={{ fontSize: 13 }}>
                Abra <b>{dispositivo.verificationUri}</b> e informe o código abaixo:
              </div>
              <div
                style={{
                  fontSize: 30,
                  fontWeight: 800,
                  letterSpacing: 5,
                  textAlign: "center",
                  margin: "14px 0 10px",
                  color: "var(--accent)"
                }}
              >
                {dispositivo.userCode}
              </div>
              <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                Entre com qualquer conta Microsoft (gratuita). A janela abaixo permanece aberta até
                você concluir o login.
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn secondary" onClick={() => setDispositivo(null)}>
                Fechar
              </button>
              <button
                className="btn"
                onClick={() => api.outlookAbrirExterno(dispositivo.verificationUri)}
              >
                Abrir página de login
              </button>
            </div>
          </div>
        </div>
      )}

      {edicao && (
        <div className="modal-overlay">
          <div className="modal" style={{ width: 620 }}>
            <div className="modal-head">
              <div className="modal-icon info">
                <IconTemplate size={20} />
              </div>
              <h2>{edicao.arquivo ? "Editar Padrão" : "Novo Padrão de Mensagem"}</h2>
            </div>
            <div className="modal-body" style={{ whiteSpace: "normal" }}>
              <div className="field">
                <label>Nome do padrão</label>
                <input
                  className="input"
                  value={edicao.nome}
                  onChange={(e) => setEdicao({ ...edicao, nome: e.target.value })}
                  placeholder="Ex: Passagem de Plantão"
                  autoFocus
                />
              </div>
              <div className="field" style={{ marginTop: 12 }}>
                <label>Assunto</label>
                <input
                  className="input"
                  value={edicao.assunto}
                  onChange={(e) => setEdicao({ ...edicao, assunto: e.target.value })}
                  placeholder="Ex: Passagem de Plantão — {data}"
                />
              </div>
              <div className="field" style={{ marginTop: 12 }}>
                <label>Mensagem</label>
                <textarea
                  className="input"
                  style={{ height: 190, padding: 12, resize: "vertical" }}
                  value={edicao.corpo}
                  onChange={(e) => setEdicao({ ...edicao, corpo: e.target.value })}
                  placeholder="Texto que será preenchido no corpo do e-mail..."
                />
              </div>
              <div style={{ marginTop: 10, fontSize: 11.5, color: "var(--muted)" }}>
                Use {"{data}"}, {"{hora}"}, {"{usuario}"} ou {"{hostname}"} para valores automáticos.
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn secondary" onClick={() => setEdicao(null)}>
                Cancelar
              </button>
              <button className="btn" onClick={salvarEdicao}>
                <IconSave size={15} /> Salvar Padrão
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
