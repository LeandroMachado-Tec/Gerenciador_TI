import { Dispositivo, ScannerColumn } from "@shared";

export type Tema = "escuro" | "claro";

export interface Credenciais {
  usuario: string | null;
  senha: string | null;
}

export interface CredencialValidacao {
  valido: boolean;
  motivo: string;
  usuario: string | null;
}

export interface AppInfo {
  versao: string;
  userData: string;
  auditoria: string;
  hostname: string;
  usuario?: string;
  ipLocal?: string;
}

export interface RustdeskVerificacao {
  instalado: boolean;
  caminho: string | null;
  versao: string;
  configurado: boolean;
  installType?: string;
  productCode?: string;
  serviceExists?: boolean;
  semCredenciais?: boolean;
}

export type TipoInstaladorRustdesk = "EXE" | "MSI";

export interface ConsultaRustdesk {
  sucesso: boolean;
  semCredenciais: boolean;
  acessoCompartilhamento: boolean;
  instalado: boolean;
  versao: string;
  erro: string | null;
}

export interface VersaoRustdesk {
  versao: string;
  tipos: TipoInstaladorRustdesk[];
}

export interface ResumoConfiguracao {
  hostname: string;
  total: number;
  sucesso: number;
  falha: number;
  senha: string;
  servidor: string;
}

export interface ResultadoConfiguracao {
  erro: "nao-instalado" | "sem-usuarios" | "sem-credenciais" | null;
  resumo: ResumoConfiguracao | null;
}

export interface LogEvento {
  escopo: "rustdesk" | "scanner" | "adm" | "app";
  texto: string;
  ts: number;
}

export interface ProgressoEvento {
  escopo: string;
  fracao: number;
  texto?: string;
}

export interface AdmResultado {
  sucesso: boolean;
  processadas: number;
}

export interface TasyVerificacao {
  instalado: boolean;
  caminho: string | null;
  versao: string;
}

export interface TasyResultadoCache {
  ok: boolean;
  mensagem: string;
  perfis: string[];
}

export interface OutlookStatus {
  instalado: boolean;
  versao: string | null;
  perfis: string[];
  caminho: string | null;
  novoInstalado: boolean;
  versaoNovo: string | null;
}

export interface GraphStatus {
  clientId: string;
  conectado: boolean;
  conta: string;
  nomeConta: string;
}

export interface ConfigPaineis {
  modo: "rede" | "local";
  pastaRede: string;
  diretorioLocal: string;
}

export interface Painel {
  id: string;
  host: string;
  nome: string;
  local: string;
  setor: string;
  serial: string;
  modelo: string;
  diasLigado: number;
  horasLigado: number;
  atualizado: string;
  hostname: string;
  ip: string;
  mac: string;
}

export interface DadosPainelEquipamento {
  serial: string;
  modelo: string;
  mac: string;
  diasLigado: number;
  horasLigado: number;
}

export interface GraphDispositivo {
  userCode: string;
  verificationUri: string;
  mensagem: string;
  expiraEmSegundos: number;
}

export interface PadraoMensagem {
  nome: string;
  assunto: string;
  corpo: string;
  arquivo: string;
  atualizado: string;
}

export interface ConfigSmtp {
  host: string;
  porta: number;
  usuario: string;
  senha: string;
  ssl: boolean;
  remetente: string;
}

export interface ListaContatos {
  para: string[];
  cc: string[];
}

export interface DadosEmail {
  para: string;
  cc: string;
  bcc: string;
  assunto: string;
  corpo: string;
  anexos: string[];
  metodo: "outlook" | "smtp" | "mailto" | "graph";
  smtp: ConfigSmtp;
}

export interface EnvioResultado {
  ok: boolean;
  mensagem: string;
  metodo: string;
}

export const api = {
  info: () => window.api.invoke("app:info") as Promise<AppInfo>,
  copiar: (texto: string) => window.api.invoke("app:copia", texto) as Promise<boolean>,
  confirmarResposta: (valor: boolean) =>
    window.api.invoke("app:confirmar-resposta", valor) as Promise<boolean>,
  preferenciasObter: () =>
    window.api.invoke("app:preferenciasObter") as Promise<{ tema: Tema }>,
  preferenciasSalvar: (tema: Tema) =>
    window.api.invoke("app:preferenciasSalvar", { tema }) as Promise<{ tema: Tema }>,
  verificarAtualizacao: () =>
    window.api.invoke("update:verificar") as Promise<EstadoAtualizacao>,
  instalarAtualizacao: () => window.api.invoke("update:instalar") as Promise<boolean>,

  credObter: () => window.api.invoke("cred:obter") as Promise<Credenciais>,
  credSalvar: (usuario: string, senha: string) =>
    window.api.invoke("cred:salvar", usuario, senha) as Promise<boolean>,
  credRemover: () => window.api.invoke("cred:remover") as Promise<boolean>,
  credValidar: () =>
    window.api.invoke("cred:validar") as Promise<CredencialValidacao>,

  ping: (host: string) =>
    window.api.invoke("net:ping", host) as Promise<{ online: boolean; tempo: number | null }>,
  resolver: (valor: string) =>
    window.api.invoke("net:resolver", valor) as Promise<{ hostname: string; ip: string }>,
  listarUsuarios: (hostname: string) =>
    window.api.invoke("net:usuarios", hostname) as Promise<string[]>,
  inventario: (host: string) =>
    window.api.invoke("net:inventario", host) as Promise<{ serial: string; modelo: string }>,

  rustdeskVerificar: (hostname: string) =>
    window.api.invoke("rustdesk:verificar", hostname) as Promise<RustdeskVerificacao>,
  rustdeskConsultar: (hostname: string) =>
    window.api.invoke("rustdesk:consultar", hostname) as Promise<ConsultaRustdesk>,
  rustdeskConfigurar: (hostname: string, senha: string) =>
    window.api.invoke("rustdesk:configurar", { hostname, senha }) as Promise<ResultadoConfiguracao>,
  rustdeskInstalar: (hostname: string, versao?: string) =>
    window.api.invoke("rustdesk:instalar", { hostname, versao }) as Promise<boolean>,
  rustdeskDesinstalar: (hostname: string) =>
    window.api.invoke("rustdesk:desinstalar", { hostname }) as Promise<boolean>,
  rustdeskCancelar: () => window.api.invoke("rustdesk:cancelar") as Promise<boolean>,
  rustdeskVersaoRepositorio: () =>
    window.api.invoke("rustdesk:versaoRepositorio") as Promise<string | null>,
  rustdeskVersoesRepositorio: () =>
    window.api.invoke("rustdesk:versoesRepositorio") as Promise<VersaoRustdesk[]>,
  rustdeskAtualizarRepositorio: () =>
    window.api.invoke("rustdesk:atualizarRepositorio") as Promise<boolean>,

  scannerIniciar: (opcoes: {
    modo: "cidr" | "faixa";
    ipBase?: string;
    cidr?: number;
    inicio?: string;
    fim?: string;
    colunas: string[];
  }) => window.api.invoke("scanner:iniciar", opcoes) as Promise<boolean>,
  scannerCancelar: () => window.api.invoke("scanner:cancelar") as Promise<boolean>,
  scannerColunasObter: () =>
    window.api.invoke("scanner:colunasObter") as Promise<string[]>,
  scannerColunasSalvar: (colunas: string[]) =>
    window.api.invoke("scanner:colunasSalvar", colunas) as Promise<boolean>,

  admExecutar: (opcoes: {
    acao: string;
    nomeUsuario: string;
    senhaUsuario: string;
    computadores: string[];
  }) => window.api.invoke("adm:executar", opcoes) as Promise<AdmResultado>,
  admCancelar: () => window.api.invoke("adm:cancelar") as Promise<boolean>,

  tasyVerificar: (hostname: string) =>
    window.api.invoke("tasy:verificar", hostname) as Promise<TasyVerificacao>,
  tasyInstalar: (hostname: string) =>
    window.api.invoke("tasy:instalar", hostname) as Promise<boolean>,
  tasyReinstalar: (hostname: string) =>
    window.api.invoke("tasy:reinstalar", hostname) as Promise<boolean>,
  tasyDesinstalar: (hostname: string) =>
    window.api.invoke("tasy:desinstalar", hostname) as Promise<boolean>,
  tasyLimparCache: (hostname: string) =>
    window.api.invoke("tasy:limparCache", hostname) as Promise<TasyResultadoCache>,
  tasyVersaoRepositorio: () =>
    window.api.invoke("tasy:versaoRepositorio") as Promise<string | null>,

  onLog: (cb: (e: LogEvento) => void) => window.api.on("evt:log", cb as (p: unknown) => void),
  onProgresso: (cb: (e: ProgressoEvento) => void) =>
    window.api.on("evt:progresso", cb as (p: unknown) => void),
  onConfirmar: (cb: (e: { titulo: string; mensagem: string }) => void) =>
    window.api.on("evt:confirmar", cb as (p: unknown) => void),

  onScannerDispositivo: (cb: (e: { dispositivo: Dispositivo }) => void) =>
    window.api.on("evt:scanner:dispositivo", cb as (p: unknown) => void),
  onScannerAtualizar: (cb: (e: { ip: string; info: Partial<Dispositivo> }) => void) =>
    window.api.on("evt:scanner:atualizar", cb as (p: unknown) => void),
  onScannerProgresso: (cb: (e: { fracao: number; texto: string }) => void) =>
    window.api.on("evt:scanner:progresso", cb as (p: unknown) => void),
  onScannerLimpar: (cb: () => void) =>
    window.api.on("evt:scanner:limpar", cb as (p: unknown) => void),
  onScannerOrdenar: (cb: () => void) =>
    window.api.on("evt:scanner:ordenar", cb as (p: unknown) => void),
  onScannerFinalizado: (cb: (e: { cancelado: boolean }) => void) =>
    window.api.on("evt:scanner:finalizado", cb as (p: unknown) => void),
  onScannerEstado: (cb: (e: { emExecucao: boolean }) => void) =>
    window.api.on("evt:scanner:estado", cb as (p: unknown) => void),
  onScannerErro: (cb: (e: { erro: string }) => void) =>
    window.api.on("evt:scanner:erro", cb as (p: unknown) => void),

  onAdmLinha: (cb: (e: { texto: string }) => void) =>
    window.api.on("evt:adm:linha", cb as (p: unknown) => void),
  onAdmFinalizado: (cb: (e: AdmResultado) => void) =>
    window.api.on("evt:adm:finalizado", cb as (p: unknown) => void),

  onTasyLinha: (cb: (e: { texto: string }) => void) =>
    window.api.on("evt:tasy:linha", cb as (p: unknown) => void),
  onTasyProgresso: (cb: (e: { fracao: number; texto?: string }) => void) =>
    window.api.on("evt:tasy:progresso", cb as (p: unknown) => void),

  outlookDetectar: () => window.api.invoke("outlook:detectar") as Promise<OutlookStatus>,
  outlookPastaPadroes: () => window.api.invoke("outlook:pastaPadroes") as Promise<string>,
  outlookPadroesListar: () => window.api.invoke("outlook:padroesListar") as Promise<PadraoMensagem[]>,
  outlookPadroesSalvar: (dados: { nome: string; assunto: string; corpo: string; arquivo?: string | null }) =>
    window.api.invoke("outlook:padroesSalvar", dados) as Promise<PadraoMensagem>,
  outlookPadroesRemover: (arquivo: string) =>
    window.api.invoke("outlook:padroesRemover", arquivo) as Promise<boolean>,
  outlookContatosObter: () => window.api.invoke("outlook:contatosObter") as Promise<ListaContatos>,
  outlookContatosRegistrar: (para: string, cc: string) =>
    window.api.invoke("outlook:contatosRegistrar", { para, cc }) as Promise<ListaContatos>,
  outlookContatosRemover: (tipo: "para" | "cc", email: string) =>
    window.api.invoke("outlook:contatosRemover", tipo, email) as Promise<ListaContatos>,
  outlookSmtpObter: () => window.api.invoke("outlook:smtpObter") as Promise<ConfigSmtp>,
  outlookSmtpSalvar: (config: ConfigSmtp) =>
    window.api.invoke("outlook:smtpSalvar", config) as Promise<boolean>,
  outlookSelecionarAnexos: () =>
    window.api.invoke("outlook:anexosSelecionar") as Promise<string[]>,
  outlookEnviar: (dados: DadosEmail) =>
    window.api.invoke("outlook:enviar", dados) as Promise<EnvioResultado>,
  outlookGraphStatus: () => window.api.invoke("outlook:graphStatus") as Promise<GraphStatus>,
  outlookGraphConfigSalvar: (clientId: string) =>
    window.api.invoke("outlook:graphConfigSalvar", clientId) as Promise<GraphStatus>,
  outlookGraphConectar: (clientId: string) =>
    window.api.invoke("outlook:graphConectar", clientId) as Promise<GraphDispositivo>,
  outlookGraphDesconectar: () =>
    window.api.invoke("outlook:graphDesconectar") as Promise<GraphStatus>,
  outlookAbrirExterno: (url: string) =>
    window.api.invoke("outlook:abrirExterno", url) as Promise<boolean>,
  onOutlookLinha: (cb: (e: { texto: string }) => void) =>
    window.api.on("evt:outlook:linha", cb as (p: unknown) => void),

  onUpdate: (cb: (e: UpdateEvento) => void) => window.api.on("evt:update", cb as (p: unknown) => void),
  onUpdateProgresso: (cb: (e: ProgressoAtualizacao) => void) =>
    window.api.on("evt:update:progresso", cb as (p: unknown) => void),

  paineisConfigObter: () => window.api.invoke("paineis:configObter") as Promise<ConfigPaineis>,
  paineisConfigSalvar: (config: { modo?: string; pastaRede?: string; diretorioLocal?: string }) =>
    window.api.invoke("paineis:configSalvar", config) as Promise<ConfigPaineis>,
  paineisPastaAtiva: () => window.api.invoke("paineis:pastaAtiva") as Promise<string>,
  paineisEscolherDiretorio: () =>
    window.api.invoke("paineis:escolherDiretorio") as Promise<string>,
  paineisLocaisListar: () => window.api.invoke("paineis:locaisListar") as Promise<string[]>,
  paineisLocaisRegistrar: (nome: string) =>
    window.api.invoke("paineis:locaisRegistrar", nome) as Promise<string[]>,
  paineisLocaisRemover: (nome: string) =>
    window.api.invoke("paineis:locaisRemover", nome) as Promise<string[]>,
  paineisListar: () => window.api.invoke("paineis:listar") as Promise<Painel[]>,
  paineisSalvar: (painel: Painel) => window.api.invoke("paineis:salvar", painel) as Promise<Painel>,
  paineisRemover: (id: string) => window.api.invoke("paineis:remover", id) as Promise<boolean>,
  paineisColetarInfos: (host: string) =>
    window.api.invoke("paineis:coletarInfos", host) as Promise<DadosPainelEquipamento>,
  paineisSetores: () => window.api.invoke("paineis:setores") as Promise<string[]>,
  paineisResolver: (host: string) =>
    window.api.invoke("paineis:resolver", host) as Promise<{ hostname: string; ip: string }>,
  paineisVerificarDuplicidade: (dados: {
    host: string;
    hostname?: string;
    ip?: string;
    ignorarId?: string;
  }) =>
    window.api.invoke("paineis:verificarDuplicidade", dados) as Promise<{
      duplicado: boolean;
      painel: Painel | null;
      motivo: string;
    }>,
  paineisAcessar: (painel: Painel) =>
    window.api.invoke("paineis:acessar", painel) as Promise<{ ok: boolean; mensagem: string }>,
  paineisAtualizarInfos: (idsAlvo?: string[]) =>
    window.api.invoke("paineis:atualizarInfos", idsAlvo) as Promise<{
      iniciado: boolean;
      motivo: string;
    }>,
  paineisAtualizarInfosCancelar: () =>
    window.api.invoke("paineis:atualizarInfosCancelar") as Promise<boolean>,
  paineisReiniciar: (host: string) =>
    window.api.invoke("paineis:reiniciar", host) as Promise<{ ok: boolean; mensagem: string }>,
  onPaineisProgressoInfos: (cb: (e: ProgressoInfosPaineis) => void) =>
    window.api.on("evt:paineis:progressoInfos", cb as (p: unknown) => void),
  onPaineisProgressoInfosFim: (cb: (e: FimProgressoInfosPaineis) => void) =>
    window.api.on("evt:paineis:progressoInfosFim", cb as (p: unknown) => void)
};

export interface ProgressoInfosPaineis {
  indice: number;
  total: number;
  host: string;
  nome: string;
  ok: boolean;
}

export interface FimProgressoInfosPaineis {
  total: number;
  atualizados: number;
  falhas: number;
  cancelado: boolean;
  erro?: string;
}

export interface UpdateEvento {
  estado: "verificando" | "disponivel" | "atualizado" | "baixando" | "baixado" | "erro";
  versao?: string;
  percentual?: number;
  mensagem?: string;
}

export interface ProgressoAtualizacao {
  etapa: "preparando" | "copiando" | "instalando" | "concluido" | "erro";
  percentual: number;
  bytes: number;
  total: number;
  velocidade: number;
  mensagem: string;
}

export interface EstadoAtualizacao {
  disponivel: boolean;
  versaoLocal: string;
  versaoNova: string | null;
  arquivo: string | null;
  mensagem?: string;
}

export type { Dispositivo, ScannerColumn };
