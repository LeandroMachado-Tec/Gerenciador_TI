import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, AppInfo, EstadoAtualizacao, ProgressoAtualizacao, UpdateEvento } from "./api";
import { Modal, UIProvider, useUI } from "./components/ui";
import { TemaProvider, useTema } from "./components/theme";
import {
  IconCheck,
  IconDownload,
  IconInfo,
  IconKey,
  IconMail,
  IconMonitor,
  IconMoon,
  IconPackage,
  IconRefresh,
  IconScan,
  IconSettings,
  IconSun,
  IconSyncRotate,
  IconUserCog,
  IconUsers
} from "./components/Icons";
import { RustDeskPage } from "./pages/RustDeskPage";
import { ScannerPage } from "./pages/ScannerPage";
import { AdmLocalPage } from "./pages/AdmLocalPage";
import { TasyPage } from "./pages/TasyPage";
import { OutlookPage } from "./pages/OutlookPage";
import { PaineisPage } from "./pages/PaineisPage";

export type Pagina = "rustdesk" | "paineis" | "scanner" | "adm" | "tasy" | "outlook";

export type EstadoCredencial =
  | "validando"
  | "valida"
  | "expirada"
  | "adm-local"
  | "dominio"
  | "sem-conexao"
  | "sem-permissao"
  | "falha"
  | "ausente";

interface EstadoCred {
  usuario: string | null;
  estado: EstadoCredencial;
}

export interface CredencialApi {
  cred: EstadoCred;
  validarCredencial: (silencioso?: boolean) => Promise<boolean>;
  abrirCredenciais: (bloqueiaFechamento?: boolean) => void;
  revalidar: () => void;
}

export const PaginasConfig: Record<Pagina, { titulo: string; subtitulo: string; tag: string }> = {
  rustdesk: {
    titulo: "Gerenciador de Rustdesk",
    subtitulo: "Instale, configure e gerencie o RustDesk em máquinas remotas",
    tag: "REMOTO • AUTOMATIZADO • AUDITADO"
  },
  paineis: {
    titulo: "Gerenciador de Painéis",
    subtitulo: "Cadastre, consulte e acesse os painéis de atendimento com 1 clique",
    tag: "PAINÉIS • LOCAIS • ACESSO"
  },
  scanner: {
    titulo: "IP Scanner",
    subtitulo: "Escaneie sua rede e descubra informações dos dispositivos",
    tag: "SIMPLES • RÁPIDO • COMPLETO"
  },
  adm: {
    titulo: "Gerenciador ADM Local",
    subtitulo: "Crie, altere ou remova administradores locais em máquinas remotas",
    tag: "REMOTO • CREDENCIAIS • AUTOMATIZADO"
  },
  tasy: {
    titulo: "Tasy Manager",
    subtitulo: "Instale, remova e gerencie o Tasy Native em máquinas remotas",
    tag: "TASY NATIVE • REMOTO • AUTOMATIZADO"
  },
  outlook: {
    titulo: "Outlook",
    subtitulo: "Envie e-mails e reutilize padrões de mensagem",
    tag: "E-MAIL • PADRÕES • RÁPIDO"
  }
};

function rotuloCredencial(cred: EstadoCred): { texto: string; classe: string } {
  switch (cred.estado) {
    case "valida":
      return { texto: `🔑 ${cred.usuario || ""} | ✅ Válida`, classe: "ok" };
    case "validando":
      return { texto: "🔑 Validando...", classe: "warn" };
    case "expirada":
      return { texto: `🔑 ${cred.usuario || ""} | ❌ Expirada`, classe: "err" };
    case "adm-local":
      return { texto: `🔑 ${cred.usuario || ""} | ⛔ ADM Local Bloqueado`, classe: "err" };
    case "dominio":
      return { texto: `🔑 ${cred.usuario || ""} | ⛔ Domínio Inválido`, classe: "err" };
    case "sem-conexao":
      return { texto: `🔑 ${cred.usuario || ""} | 🌐 Sem Conexão`, classe: "warn" };
    case "sem-permissao":
      return { texto: `🔑 ${cred.usuario || ""} | 🌐 Sem permissões administrativas`, classe: "warn" };
    case "ausente":
      return { texto: "🔑 Credencial: Não Configurada", classe: "warn" };
    default:
      return { texto: `🔑 ${cred.usuario || ""} | ⚠ Falha de Verificação`, classe: "warn" };
  }
}

function estadoPorMotivo(motivo: string): EstadoCredencial {
  const m = motivo.toLowerCase();
  if (m.includes("senha expirada") || m.includes("credencial inválida")) return "expirada";
  if (m.includes("administrador local não permitido")) return "adm-local";
  if (m.includes("usuário deve ser do domínio") || m.includes("domínio não permitido")) return "dominio";
  if (m.includes("servidor de validação indisponível")) return "sem-conexao";
  if (m.includes("usuário sem permissões administrativas")) return "sem-permissao";
  if (m.includes("nenhuma credencial cadastrada")) return "ausente";
  return "falha";
}

function AppInterno() {
  const ui = useUI();
  const [pagina, setPagina] = useState<Pagina>("rustdesk");
  const [paineisReset, setPaineisReset] = useState(0);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [cred, setCred] = useState<EstadoCred>({ usuario: null, estado: "validando" });
  const [modalCredenciais, setModalCredenciais] = useState<{ bloqueia: boolean } | null>(null);
  const [modalConfig, setModalConfig] = useState(false);
  const [modalSobre, setModalSobre] = useState(false);
  const [update, setUpdate] = useState<UpdateEvento | null>(null);
  const alertaSenhaRef = useRef(false);

  useEffect(() => {
    void api.info().then(setInfo);
    const offUpdate = api.onUpdate(setUpdate);
    // Confirmações solicitadas pelo processo principal (instalação etc.)
    const offConfirmar = api.onConfirmar(async (e) => {
      const resposta = await ui.mostrarDialog({
        tipo: "confirm",
        titulo: e.titulo,
        mensagem: e.mensagem
      });
      await api.confirmarResposta(resposta);
    });
    return () => {
      offUpdate();
      offConfirmar();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Validação unificada — usada no início, após salvar credenciais,
  // a cada 30 min e antes das operações (equivale a validar_credencial_inicio
  // e validar_credencial_para_operacao do Python).
  const validarEAtualizar = useCallback(
    async (modo: "inicio" | "operacao" | "silencioso"): Promise<boolean> => {
      setCred((c) => ({ ...c, estado: "validando" }));
      const resultado = await api.credValidar();

      if (resultado.valido) {
        alertaSenhaRef.current = false;
        setCred({ usuario: resultado.usuario, estado: "valida" });
        return true;
      }

      const estado = estadoPorMotivo(resultado.motivo);
      setCred({ usuario: resultado.usuario, estado });

      if (modo === "silencioso") return false;

      const m = resultado.motivo.toLowerCase();

      // Em ambos os modos: senha expirada -> aviso + editor; ausente -> editor
      if (m.includes("senha expirada") || m.includes("credencial inválida")) {
        if (!alertaSenhaRef.current) {
          alertaSenhaRef.current = true;
          await ui.mostrarMensagem(
            "warning",
            "Senha Expirada",
            `A senha do usuário:\n\n${resultado.usuario || ""}\n\nparece estar expirada ou inválida.\n\nGere uma nova senha no portal e atualize as credenciais.`
          );
          setModalCredenciais({ bloqueia: true });
        }
        return false;
      }

      if (m.includes("nenhuma credencial cadastrada")) {
        setModalCredenciais({ bloqueia: true });
        return false;
      }

      // Os diálogos seguintes apenas no modo operação (como no Python)
      if (modo === "operacao") {
        if (m.includes("usuário sem permissões administrativas")) {
          const editar = await ui.mostrarDialog({
            tipo: "confirm",
            titulo: "Permissão Administrativa",
            mensagem:
              "A credencial atual não possui permissões administrativas.\n\nVocê deseja editar sua credencial para utilizar funções ADM?"
          });
          if (editar) setModalCredenciais({ bloqueia: false });
        } else if (m.includes("administrador local não permitido")) {
          const editar = await ui.mostrarDialog({
            tipo: "confirm",
            titulo: "Administrador Local Bloqueado",
            mensagem:
              "A credencial configurada é um administrador local.\n\nAdministradores locais não possuem permissões administrativas!\n\nDeseja editar a credencial agora?"
          });
          if (editar) setModalCredenciais({ bloqueia: false });
        } else {
          await ui.mostrarMensagem("warning", "Validação", resultado.motivo);
        }
      }

      return false;
    },
    [ui]
  );

  // Revalida imediatamente (chamado após salvar/remover credenciais)
  const revalidar = useCallback(() => {
    alertaSenhaRef.current = false;
    void validarEAtualizar("inicio");
  }, [validarEAtualizar]);

  const revalidarUsuario = useCallback(async () => {
    const ok = await validarEAtualizar("inicio");
    if (ok) {
      ui.toast("✅ Usuário revalidado com sucesso.");
    }
  }, [validarEAtualizar, ui]);

  // Validação inicial + periódica (30 min, como no Python)
  useEffect(() => {
    void api.credObter().then((c) => {
      if (c.usuario && c.senha) {
        void validarEAtualizar("inicio");
      } else {
        setCred({ usuario: null, estado: "ausente" });
        setModalCredenciais({ bloqueia: true });
      }
    });

    const intervalo = setInterval(() => {
      void validarEAtualizar("silencioso");
    }, 30 * 60 * 1000);

    return () => clearInterval(intervalo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Equivalente ao validar_credencial_para_operacao
  const validarCredencial = useCallback(
    async (_silencioso = false): Promise<boolean> => validarEAtualizar("operacao"),
    [validarEAtualizar]
  );

  const abrirCredenciais = useCallback((bloqueiaFechamento = false) => {
    setModalCredenciais({ bloqueia: bloqueiaFechamento });
  }, []);

  // ------------------------------------------------------------------ //
  // Atualização via pasta na rede — verificação ao abrir + manual
  // ------------------------------------------------------------------ //
  const [modalUpdate, setModalUpdate] = useState<EstadoAtualizacao | null>(null);
  const [instalandoUpdate, setInstalandoUpdate] = useState(false);
  const [progressoUpdate, setProgressoUpdate] = useState<ProgressoAtualizacao | null>(null);
  const updatePerguntadoRef = useRef(false);
  const erroUpdateRef = useRef(false);

  // Progresso da instalação (barra de progresso do modal de atualização)
  useEffect(() => {
    return api.onUpdateProgresso((p) => {
      setProgressoUpdate(p);
      if (p.etapa === "erro") {
        erroUpdateRef.current = true;
        setUpdate({ estado: "erro", mensagem: p.mensagem });
      }
    });
  }, []);

  const checarAtualizacao = useCallback(
    async (viaBotao: boolean): Promise<void> => {
      try {
        const estado = await api.verificarAtualizacao();

        if (estado.disponivel) {
          // Marca no rodapé da barra lateral
          setUpdate({ estado: "disponivel", versao: estado.versaoNova || undefined });

          // No modo automático, pergunta apenas uma vez por sessão
          if (!viaBotao && updatePerguntadoRef.current) return;
          updatePerguntadoRef.current = true;
          setModalUpdate(estado);
          return;
        }

        setUpdate(null);
        if (viaBotao) {
          await ui.mostrarMensagem(
            "info",
            "Atualização",
            estado.mensagem
              ? `Repositório de atualizações:\n${estado.mensagem}`
              : `Você já está na versão mais recente (v${estado.versaoLocal}).`
          );
        }
      } catch {
        if (viaBotao) {
          await ui.mostrarMensagem(
            "warning",
            "Atualização",
            "Não foi possível verificar atualizações agora."
          );
        }
      }
    },
    [ui]
  );

  const instalarAtualizacaoAgora = useCallback(async () => {
    setInstalandoUpdate(true);
    erroUpdateRef.current = false;
    setProgressoUpdate({
      etapa: "preparando",
      percentual: 0,
      bytes: 0,
      total: 0,
      velocidade: 0,
      mensagem: "Preparando a atualização..."
    });

    const ok = await api.instalarAtualizacao();

    if (!ok && !erroUpdateRef.current) {
      setInstalandoUpdate(false);
      await ui.mostrarMensagem(
        "error",
        "Atualização",
        "Não foi possível iniciar o instalador.\n\nVerifique o acesso à pasta de atualizações na rede."
      );
    }
  }, [ui]);

  // Verificação automática 30s após abrir o app
  useEffect(() => {
    const t = setTimeout(() => void checarAtualizacao(false), 30000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const credencialApi: CredencialApi = { cred, validarCredencial, abrirCredenciais, revalidar };

  const chip = rotuloCredencial(cred);

  const rotuloUpdate = () => {
    if (!update) return `v${info?.versao || "?"}`;
    switch (update.estado) {
      case "baixando":
        return `⬇ Baixando atualização (${update.percentual ?? 0}%)`;
      case "baixado":
        return `⬆ Atualização ${update.versao} pronta (reinicie para instalar)`;
      case "disponivel":
        return `⬆ Atualização ${update.versao} disponível`;
      case "erro":
        return `v${info?.versao || "?"}`;
      default:
        return `v${info?.versao || "?"}`;
    }
  };

  // O status de atualização só aparece no rodapé quando há novidade
  // (as informações fixas foram movidas para o popup "Sobre").
  const mostrarStatusUpdate =
    !!update && (update.estado === "baixando" || update.estado === "baixado" || update.estado === "disponivel");

  return (
    <CredencialContext.Provider value={credencialApi}>
      <div className="app">
        <aside className="sidebar">
          <div className="logo">
            <div className="logo-mark">
              <img src="icon.ico" alt="Gerenciador TI" width={40} height={40} />
            </div>
            <div>
              <div className="logo-text">Gerenciador TI</div>
              <div className="logo-sub">by Machado_Scripts</div>
            </div>
          </div>

          <button
            className={`nav-item ${pagina === "rustdesk" ? "active" : ""}`}
            onClick={() => setPagina("rustdesk")}
          >
            <IconUsers size={18} />
            Gerenciador RustDesk
          </button>
          <button
            className={`nav-item ${pagina === "paineis" ? "active" : ""}`}
            onClick={() => {
              setPagina("paineis");
              setPaineisReset((n) => n + 1);
            }}
          >
            <IconMonitor size={18} />
            Gerenciador de Painéis
          </button>
          <button
            className={`nav-item ${pagina === "scanner" ? "active" : ""}`}
            onClick={() => setPagina("scanner")}
          >
            <IconScan size={18} />
            IP Scanner
          </button>
          <button
            className={`nav-item ${pagina === "adm" ? "active" : ""}`}
            onClick={() => setPagina("adm")}
          >
            <IconUserCog size={18} />
            ADM Local
          </button>
          <button
            className={`nav-item ${pagina === "tasy" ? "active" : ""}`}
            onClick={() => setPagina("tasy")}
          >
            <IconPackage size={18} />
            Tasy Manager
          </button>
          <button
            className={`nav-item ${pagina === "outlook" ? "active" : ""}`}
            onClick={() => setPagina("outlook")}
          >
            <IconMail size={18} />
            Outlook
          </button>

          <div className="sidebar-footer">
            <div className="footer-update">
              <button
                className="footer-update-btn"
                title="Verificar se há atualizações"
                onClick={() => void checarAtualizacao(true)}
              >
                <IconSyncRotate size={13} /> Verificar se há atualizações
              </button>
            </div>
            {mostrarStatusUpdate && <div>{rotuloUpdate()}</div>}
            <button
              className="footer-sobre-btn"
              title="Sobre o Gerenciador TI"
              onClick={() => setModalSobre(true)}
            >
              <IconInfo size={13} /> Sobre
            </button>
          </div>
        </aside>

        <div className="content">
          <div className="topbar">
            <div>
              <div className="topbar-title">{PaginasConfig[pagina].titulo}</div>
              <div className="topbar-sub">{PaginasConfig[pagina].subtitulo}</div>
            </div>
            <div className="topbar-spacer" />
            <button
              className={`chip chip-btn ${chip.classe}`}
              title="Editar credenciais"
              onClick={() => setModalCredenciais({ bloqueia: false })}
            >
              {chip.texto}
            </button>
            <button
              className="btn secondary"
              style={{ width: 42, padding: 0 }}
              title="Revalidar usuário"
              onClick={revalidarUsuario}
              disabled={cred.estado === "validando"}
            >
              <IconSyncRotate size={18} />
            </button>
            <button
              className="btn secondary"
              style={{ width: 42, padding: 0 }}
              title="Configurações"
              onClick={() => setModalConfig(true)}
            >
              <IconSettings size={18} />
            </button>
          </div>

          <div className="page-area">
            <div className="page-host">
              <div className={pagina === "rustdesk" ? "" : "page-hidden"} style={{ minHeight: "100%" }}>
                <RustDeskPage />
              </div>
              <div className={pagina === "paineis" ? "" : "page-hidden"} style={{ minHeight: "100%" }}>
                <PaineisPage resetKey={paineisReset} />
              </div>
              <div className={pagina === "scanner" ? "" : "page-hidden"} style={{ minHeight: "100%" }}>
                <ScannerPage />
              </div>
              <div className={pagina === "adm" ? "" : "page-hidden"} style={{ minHeight: "100%" }}>
                <AdmLocalPage />
              </div>
              <div className={pagina === "tasy" ? "" : "page-hidden"} style={{ minHeight: "100%" }}>
                <TasyPage />
              </div>
              <div className={pagina === "outlook" ? "" : "page-hidden"} style={{ minHeight: "100%" }}>
                <OutlookPage />
              </div>
            </div>
          </div>
        </div>
      </div>

      {modalCredenciais && (
        <ModalCredenciais
          bloqueia={modalCredenciais.bloqueia}
          aoFechar={() => setModalCredenciais(null)}
        />
      )}

      {modalConfig && (
        <ModalConfiguracoes aoFechar={() => setModalConfig(false)} />
      )}

      {modalSobre && (
        <ModalSobre aoFechar={() => setModalSobre(false)} info={info} />
      )}

      {modalUpdate && (
        <Modal
          titulo={instalandoUpdate ? "Atualizando o Gerenciador TI" : "Atualização Disponível"}
          icone={
            <div className={`modal-icon ${progressoUpdate?.etapa === "erro" ? "error" : "info"}`}>
              {instalandoUpdate ? <IconRefresh size={20} /> : <IconDownload size={20} />}
            </div>
          }
          largura={instalandoUpdate ? 560 : 480}
          prioridade
          rodape={
            instalandoUpdate ? (
              progressoUpdate?.etapa === "erro" ? (
                <button
                  className="btn"
                  onClick={() => {
                    setModalUpdate(null);
                    setInstalandoUpdate(false);
                    setProgressoUpdate(null);
                  }}
                >
                  Fechar
                </button>
              ) : (
                <button className="btn" disabled>
                  <IconRefresh size={16} />
                  {progressoUpdate?.etapa === "instalando" ? "Instalando..." : "Atualizando..."}
                </button>
              )
            ) : (
              <>
                <button
                  className="btn secondary"
                  onClick={() => setModalUpdate(null)}
                  disabled={instalandoUpdate}
                >
                  Agora não
                </button>
                <button className="btn" onClick={instalarAtualizacaoAgora} disabled={instalandoUpdate}>
                  <IconDownload size={16} />
                  {instalandoUpdate ? "Iniciando..." : "Sim, atualizar"}
                </button>
              </>
            )
          }
        >
          {instalandoUpdate ? (
            <PainelProgressoAtualizacao progresso={progressoUpdate} />
          ) : (
            "Nova versão disponível no repositório.\n\n" +
              `Versão atual: v${modalUpdate.versaoLocal}\n` +
              `Nova versão: v${modalUpdate.versaoNova}\n\n` +
              "O aplicativo será fechado para instalar.\n" +
              "Ao concluir, abra-o novamente pelo atalho."
          )}
        </Modal>
      )}
    </CredencialContext.Provider>
  );
}

// ------------------------------------------------------------------ //
// Contexto de credenciais (acessível às páginas)
// ------------------------------------------------------------------ //

export const CredencialContext = createContext<CredencialApi>(null as unknown as CredencialApi);

// ------------------------------------------------------------------ //
// Painel de progresso da atualização do programa
// ------------------------------------------------------------------ //

function numeroPtBr(valor: number, casas = 1): string {
  return valor.toFixed(casas).replace(".", ",");
}

function formatarBytes(bytes: number): string {
  if (!bytes || bytes < 0) return "0 MB";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${numeroPtBr(bytes / (1024 * 1024))} MB`;
}

function formatarVelocidade(bytesPorSegundo: number): string {
  if (!bytesPorSegundo || bytesPorSegundo <= 0) return "—";
  if (bytesPorSegundo < 1024 * 1024) return `${Math.round(bytesPorSegundo / 1024)} KB/s`;
  return `${numeroPtBr(bytesPorSegundo / (1024 * 1024))} MB/s`;
}

function formatarTempoRestante(segundos: number): string {
  if (!isFinite(segundos) || segundos <= 0) return "—";
  if (segundos < 60) return `${Math.ceil(segundos)} s`;
  const min = Math.floor(segundos / 60);
  const seg = Math.ceil(segundos % 60);
  if (min < 60) return `${min} min ${seg} s`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

const ETAPAS_ATUALIZACAO: { id: ProgressoAtualizacao["etapa"]; rotulo: string }[] = [
  { id: "preparando", rotulo: "Preparando" },
  { id: "copiando", rotulo: "Baixando instalador" },
  { id: "instalando", rotulo: "Instalando" },
  { id: "concluido", rotulo: "Concluído" }
];

function PainelProgressoAtualizacao({ progresso }: { progresso: ProgressoAtualizacao | null }) {
  const etapa = progresso?.etapa ?? "preparando";
  const percentual = Math.max(0, Math.min(100, Math.round(progresso?.percentual ?? 0)));
  const indiceAtual = ETAPAS_ATUALIZACAO.findIndex((e) => e.id === etapa);
  const velocidade = progresso?.velocidade ?? 0;
  const restante =
    progresso && progresso.total > 0 && velocidade > 0
      ? (progresso.total - progresso.bytes) / velocidade
      : 0;

  const mensagem =
    etapa === "erro"
      ? progresso?.mensagem || "Falha durante a atualização."
      : progresso?.mensagem || "Preparando a atualização...";

  return (
    <div className="update-progress">
      <div className="update-progress-topo">
        <div className={`update-progress-valor ${etapa === "erro" ? "erro" : ""}`}>
          {etapa === "erro" ? "!" : `${percentual}%`}
        </div>
        <div className="update-progress-info">
          <div className="update-progress-fase">{mensagem}</div>
          <div className="update-progress-detalhe">
            {etapa === "copiando"
              ? `${formatarBytes(progresso?.bytes ?? 0)} de ${formatarBytes(
                  progresso?.total ?? 0
                )} • ${formatarVelocidade(velocidade)} • faltam ${formatarTempoRestante(restante)}`
              : etapa === "instalando"
                ? "O instalador foi iniciado — o aplicativo será fechado em instantes."
                : etapa === "concluido"
                  ? "Atualização concluída. Reabra o aplicativo pelo atalho."
                  : etapa === "erro"
                    ? "Nenhum dado foi alterado."
                    : "Verificando o instalador publicado na rede..."}
          </div>
        </div>
      </div>

      <div className={`update-progress-trilha ${etapa === "erro" ? "erro" : ""}`}>
        <div className="update-progress-barra">
          <div
            className={`update-progress-preenchimento ${etapa === "instalando" ? "indeterminado" : ""}`}
            style={{ width: etapa === "instalando" ? "100%" : `${percentual}%` }}
          />
        </div>
      </div>

      <div className="update-progress-etapas">
        {ETAPAS_ATUALIZACAO.map((e, i) => {
          const feito = etapa === "erro" ? false : i < indiceAtual;
          const atual = e.id === etapa;
          return (
            <div
              key={e.id}
              className={`update-progress-etapa ${feito ? "feita" : ""} ${atual ? "atual" : ""}`}
            >
              <span className="update-progress-marcador">
                {feito ? <IconCheck size={11} /> : i + 1}
              </span>
              <span>{e.rotulo}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function useCredencial(): CredencialApi {
  return useContext(CredencialContext);
}

// ------------------------------------------------------------------ //
// Modal: Editar Credenciais
// ------------------------------------------------------------------ //

function ModalCredenciais({ bloqueia, aoFechar }: { bloqueia: boolean; aoFechar: () => void }) {
  const ui = useUI();
  const { revalidar } = useCredencial();
  const [usuario, setUsuario] = useState("");
  const [senha, setSenha] = useState("");
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    void api.credObter().then((c) => {
      setUsuario(c.usuario || "");
      setSenha(c.senha || "");
      setCarregando(false);
    });
  }, []);

  const tentarFechar = async () => {
    if (bloqueia) {
      const atual = await api.credObter();
      if (!(atual.usuario && atual.senha)) {
        await ui.mostrarMensagem(
          "warning",
          "Credenciais",
          "É necessário configurar as credenciais administrativas antes de utilizar o sistema."
        );
        return;
      }
    }
    aoFechar();
  };

  const salvar = async () => {
    if (!usuario.trim()) {
      await ui.mostrarMensagem("warning", "Credenciais", "Informe o usuário.");
      return;
    }
    if (!senha) {
      await ui.mostrarMensagem("warning", "Credenciais", "Informe a senha.");
      return;
    }

    await api.credSalvar(usuario.trim(), senha);
    revalidar();
    await ui.mostrarMensagem("success", "Credenciais", "Credenciais atualizadas.\n\nValidando...");
    aoFechar();
  };

  const remover = async () => {
    await api.credRemover();
    setUsuario("");
    setSenha("");
    revalidar();
    await ui.mostrarMensagem("info", "Credenciais", "Credenciais removidas.");
  };

  return (
    <Modal
      titulo="Atualizar Credenciais"
      icone={
        <div className="modal-icon confirm">
          <IconKey size={20} />
        </div>
      }
      largura={460}
      rodape={
        <>
          <button className="btn secondary" onClick={remover}>
            Remover
          </button>
          <div style={{ flex: 1 }} />
          {!bloqueia && (
            <button className="btn secondary" onClick={() => aoFechar()}>
              Cancelar
            </button>
          )}
          <button className="btn" onClick={salvar} disabled={carregando}>
            <IconCheck size={16} /> Salvar
          </button>
        </>
      }
    >
      <div className="field">
        <label>Usuário</label>
        <input
          className="input"
          value={usuario}
          onChange={(e) => setUsuario(e.target.value)}
          placeholder="Usuario"
          disabled={carregando}
        />
      </div>
      <div className="field">
        <label>Senha</label>
        <input
          className="input"
          type="password"
          value={senha}
          onChange={(e) => setSenha(e.target.value)}
          disabled={carregando}
        />
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)" }}>
        As credenciais são armazenadas criptografadas (DPAPI) no perfil do usuário.
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ //
// Modal: Configurações
// ------------------------------------------------------------------ //

function ModalConfiguracoes({ aoFechar }: { aoFechar: () => void }) {
  const ui = useUI();
  const { tema, setTema } = useTema();
  const [atualizando, setAtualizando] = useState(false);

  const atualizarRepositorio = async () => {
    setAtualizando(true);
    try {
      await api.rustdeskAtualizarRepositorio();
      await ui.mostrarMensagem(
        "success",
        "Repositório",
        "Processo de atualização do repositório finalizado.\n\nConsulte os logs na aba Gerenciador RustDesk."
      );
    } finally {
      setAtualizando(false);
    }
  };

  return (
    <Modal
      titulo="Configurações"
      icone={
        <div className="modal-icon info">
          <IconSettings size={20} />
        </div>
      }
      largura={440}
      rodape={
        <button className="btn danger" onClick={aoFechar}>
          Fechar
        </button>
      }
    >
      <div className="config-secao">
        <div className="config-secao-titulo">Tema</div>
        <div className="tema-opcoes">
          <button
            className={`tema-opcao ${tema === "escuro" ? "ativo" : ""}`}
            onClick={() => setTema("escuro")}
          >
            <IconMoon size={16} />
            Escuro
          </button>
          <button
            className={`tema-opcao ${tema === "claro" ? "ativo" : ""}`}
            onClick={() => setTema("claro")}
          >
            <IconSun size={16} />
            Claro
          </button>
        </div>
      </div>

      <div className="config-secao">
        <div className="config-secao-titulo">RustDesk</div>
        <button
          className="btn secondary block lg"
          onClick={atualizarRepositorio}
          disabled={atualizando}
        >
          <IconRefresh size={16} />
          {atualizando ? "Atualizando repositório..." : "Atualizar Versão do Rustdesk do Repositório"}
        </button>
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
          Baixa a última release oficial (EXE e MSI) para a pasta da versão em
          {" \\rdfscl01\\tax$\\M\\Programas\\Rustdesk\\<versão>\\"} e mantém as versões
          anteriores para instalação em máquinas antigas.
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ //
// Modal: Sobre
// ------------------------------------------------------------------ //

function ModalSobre({ aoFechar, info }: { aoFechar: () => void; info: AppInfo | null }) {
  const ano = new Date().getFullYear();

  return (
    <Modal
      titulo="Sobre"
      icone={
        <div className="modal-icon info">
          <IconInfo size={20} />
        </div>
      }
      largura={440}
      rodape={
        <button className="btn danger" onClick={aoFechar}>
          Fechar
        </button>
      }
    >
      <div className="sobre-lista">
        <div className="sobre-item">
          <span className="sobre-label">Aplicativo</span>
          <span className="sobre-valor">Gerenciador TI</span>
        </div>
        <div className="sobre-item">
          <span className="sobre-label">Versão</span>
          <span className="sobre-valor">v{info?.versao || "?"}</span>
        </div>
        <div className="sobre-item">
          <span className="sobre-label">Computador</span>
          <span className="sobre-valor">{info?.hostname || "-"}</span>
        </div>
        <div className="sobre-item">
          <span className="sobre-label">Usuário</span>
          <span className="sobre-valor">{info?.usuario || "-"}</span>
        </div>
        <div className="sobre-item">
          <span className="sobre-label">Autor</span>
          <span className="sobre-valor">Machado_Scripts</span>
        </div>
        <div className="sobre-item">
          <span className="sobre-label">Copyright</span>
          <span className="sobre-valor">© {ano}</span>
        </div>
      </div>
    </Modal>
  );
}

export default function App() {
  return (
    <UIProvider>
      <TemaProvider>
        <AppInterno />
      </TemaProvider>
    </UIProvider>
  );
}
