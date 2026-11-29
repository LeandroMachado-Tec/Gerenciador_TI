import fs from "fs";
import https from "https";
import path from "path";
import { app, safeStorage } from "electron";

const ARQUIVO_GRAF = "graph.bin";
const LOGIN_BASE = "https://login.microsoftonline.com/common/oauth2/v2.0";
const GRAF_BASE = "https://graph.microsoft.com/v1.0";
const ESCOPOS = "offline_access User.Read Mail.Send";
const TAMANHO_MAX_ANEXOS = 3 * 1024 * 1024;

export interface GraphStatus {
  clientId: string;
  conectado: boolean;
  conta: string;
  nomeConta: string;
}

export interface DadosGraphEmail {
  para: string;
  cc: string;
  bcc: string;
  assunto: string;
  corpo: string;
  anexos: string[];
}

export interface ResultadoGraph {
  ok: boolean;
  mensagem: string;
}

interface TokenSalvo {
  clientId: string;
  refreshToken: string;
  conta: string;
  nomeConta: string;
}

interface TokenMemoria {
  accessToken: string;
  expiraEm: number;
}

let tokenMemoria: TokenMemoria | null = null;
let conectando = false;

// ------------------------------------------------------------------ //
// HTTP
// ------------------------------------------------------------------ //

interface RespostaHttp {
  status: number;
  corpo: string;
}

function http(
  url: string,
  metodo: "GET" | "POST",
  headers: Record<string, string>,
  corpo?: string
): Promise<RespostaHttp> {
  return new Promise((resolve, reject) => {
    const alvo = new URL(url);
    const dados = corpo ? Buffer.from(corpo, "utf8") : undefined;

    const req = https.request(
      {
        hostname: alvo.hostname,
        path: `${alvo.pathname}${alvo.search}`,
        method: metodo,
        headers: {
          Accept: "application/json",
          ...headers,
          ...(dados ? { "Content-Length": dados.length } : {})
        },
        timeout: 30000
      },
      (res) => {
        let bruto = "";
        res.setEncoding("utf8");
        res.on("data", (parte) => (bruto += parte));
        res.on("end", () => resolve({ status: res.statusCode || 0, corpo: bruto }));
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Tempo limite na comunicação com o Microsoft 365."));
    });
    req.on("error", reject);
    if (dados) req.write(dados);
    req.end();
  });
}

async function httpJson(
  url: string,
  metodo: "GET" | "POST",
  headers: Record<string, string>,
  corpo?: string
): Promise<any> {
  const resposta = await http(url, metodo, headers, corpo);
  let dados: any = null;
  try {
    dados = resposta.corpo ? JSON.parse(resposta.corpo) : null;
  } catch {
    dados = null;
  }
  if (resposta.status < 200 || resposta.status >= 300) {
    const descricao =
      dados?.error_description || dados?.error?.message || `HTTP ${resposta.status}`;
    throw new Error(descricao);
  }
  return dados;
}

function urlEncode(dados: Record<string, string>): string {
  return Object.entries(dados)
    .map(([chave, valor]) => `${encodeURIComponent(chave)}=${encodeURIComponent(valor)}`)
    .join("&");
}

// ------------------------------------------------------------------ //
// Armazenamento do token (criptografado com DPAPI)
// ------------------------------------------------------------------ //

function arquivoGraph(): string {
  return path.join(app.getPath("userData"), ARQUIVO_GRAF);
}

function carregarToken(): TokenSalvo | null {
  try {
    const buf = fs.readFileSync(arquivoGraph());
    let json: string;
    if (buf.subarray(0, 6).toString("latin1") === "PLAIN:") {
      json = buf.subarray(6).toString("utf8");
    } else if (safeStorage.isEncryptionAvailable()) {
      json = safeStorage.decryptString(buf);
    } else {
      return null;
    }
    const obj = JSON.parse(json);
    if (!obj?.clientId) return null;
    return obj as TokenSalvo;
  } catch {
    return null;
  }
}

function salvarToken(token: TokenSalvo): void {
  const json = JSON.stringify(token);
  const payload = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(json)
    : Buffer.concat([Buffer.from("PLAIN:"), Buffer.from(json, "utf8")]);
  fs.writeFileSync(arquivoGraph(), payload);
}

function apagarToken(): void {
  tokenMemoria = null;
  try {
    fs.rmSync(arquivoGraph(), { force: true });
  } catch {
    /* ignora */
  }
}

/** Situação atual da integração com o Microsoft 365. */
export function graphStatus(): GraphStatus {
  const token = carregarToken();
  return {
    clientId: token?.clientId || "",
    conectado: !!token?.refreshToken,
    conta: token?.conta || "",
    nomeConta: token?.nomeConta || ""
  };
}

/** Salva o Client ID do aplicativo do Entra ID. */
export function graphConfigSalvar(clientId: string): GraphStatus {
  const id = String(clientId || "").trim();
  if (!id) return graphStatus();

  const token = carregarToken();
  if (token) {
    salvarToken({ ...token, clientId: id });
  } else {
    salvarToken({ clientId: id, refreshToken: "", conta: "", nomeConta: "" });
  }
  return graphStatus();
}

/** Remove a conta conectada. */
export function graphDesconectar(): GraphStatus {
  apagarToken();
  return graphStatus();
}

// ------------------------------------------------------------------ //
// Login por código de dispositivo (device code flow)
// ------------------------------------------------------------------ //

export interface DispositivoConectando {
  userCode: string;
  verificationUri: string;
  mensagem: string;
  expiraEmSegundos: number;
}

async function buscarConta(accessToken: string): Promise<{ email: string; nome: string }> {
  const dados = await httpJson(`${GRAF_BASE}/me`, "GET", {
    Authorization: `Bearer ${accessToken}`
  }).catch(() => null);
  const email = dados?.mail || dados?.userPrincipalName || "";
  const nome = dados?.displayName || email;
  return { email, nome };
}

/**
 * Inicia o login por código de dispositivo. O código e o endereço são devolvidos
 * imediatamente; a troca pelo token acontece em segundo plano.
 */
export async function graphConectar(
  clientId: string,
  log?: (texto: string) => void
): Promise<DispositivoConectando> {
  const id = String(clientId || "").trim();
  if (!id) throw new Error("Informe o Client ID do aplicativo do Entra ID.");
  if (conectando) throw new Error("Já existe uma conexão em andamento.");

  const dados = await httpJson(
    `${LOGIN_BASE}/devicecode`,
    "POST",
    { "Content-Type": "application/x-www-form-urlencoded" },
    urlEncode({ client_id: id, scope: ESCOPOS })
  );

  if (!dados?.device_code || !dados?.user_code) {
    throw new Error("Não foi possível iniciar o login no Microsoft 365.");
  }

  conectando = true;
  const intervalo = Math.max(5, Number(dados.interval) || 5);
  const limite = Date.now() + (Number(dados.expires_in) || 900) * 1000;

  log?.("[INFO] Aguardando a confirmação do login no Microsoft 365...");

  void (async () => {
    try {
      while (Date.now() < limite) {
        await new Promise((r) => setTimeout(r, intervalo * 1000));
        try {
          const r = await httpJson(
            `${LOGIN_BASE}/token`,
            "POST",
            { "Content-Type": "application/x-www-form-urlencoded" },
            urlEncode({
              client_id: id,
              device_code: dados.device_code,
              grant_type: "urn:ietf:params:oauth:grant-type:device_code"
            })
          );

          if (r?.access_token) {
            const conta = await buscarConta(r.access_token);
            salvarToken({
              clientId: id,
              refreshToken: r.refresh_token || "",
              conta: conta.email,
              nomeConta: conta.nome
            });
            tokenMemoria = {
              accessToken: r.access_token,
              expiraEm: Date.now() + (Number(r.expires_in) || 3600) * 1000
            };
            log?.(`[OK] Microsoft 365 conectado: ${conta.email || conta.nome}`);
            return;
          }
        } catch (erro) {
          const mensagem = erro instanceof Error ? erro.message : String(erro);
          if (/authorization_pending/i.test(mensagem)) continue;
          if (/slow_down/i.test(mensagem)) {
            await new Promise((r) => setTimeout(r, 5000));
            continue;
          }
          if (/expired_token/i.test(mensagem)) throw new Error("O código de login expirou.");
          if (/authorization_declined/i.test(mensagem)) {
            throw new Error("A autorização foi recusada.");
          }
          throw new Error(mensagem);
        }
      }
      throw new Error("O tempo do código de login expirou.");
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      log?.(`[ERRO] ${mensagem}`);
    } finally {
      conectando = false;
    }
  })();

  return {
    userCode: dados.user_code,
    verificationUri: dados.verification_uri || "",
    mensagem: dados.message || `Acesse ${dados.verification_uri} e informe o código ${dados.user_code}`,
    expiraEmSegundos: Math.round((limite - Date.now()) / 1000)
  };
}

// ------------------------------------------------------------------ //
// Envio de e-mail
// ------------------------------------------------------------------ //

async function accessToken(): Promise<string> {
  if (tokenMemoria && tokenMemoria.expiraEm > Date.now() + 60000) {
    return tokenMemoria.accessToken;
  }

  const token = carregarToken();
  if (!token?.refreshToken) {
    throw new Error("Conecte uma conta Microsoft 365 antes de enviar.");
  }

  const r = await httpJson(
    `${LOGIN_BASE}/token`,
    "POST",
    { "Content-Type": "application/x-www-form-urlencoded" },
    urlEncode({
      client_id: token.clientId,
      refresh_token: token.refreshToken,
      grant_type: "refresh_token",
      scope: ESCOPOS
    })
  );

  if (!r?.access_token) throw new Error("Não foi possível renovar o acesso ao Microsoft 365.");

  tokenMemoria = {
    accessToken: r.access_token,
    expiraEm: Date.now() + (Number(r.expires_in) || 3600) * 1000
  };

  if (r.refresh_token && r.refresh_token !== token.refreshToken) {
    salvarToken({ ...token, refreshToken: r.refresh_token });
  }

  return tokenMemoria.accessToken;
}

function separarEmails(valor: string): string[] {
  return (valor || "")
    .split(/[;,\n]/)
    .map((v) => v.trim())
    .filter((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
}

function destinatarios(lista: string[]): Array<{ emailAddress: { address: string } }> {
  return lista.map((endereco) => ({ emailAddress: { address: endereco } }));
}

function textoParaHtml(texto: string): string {
  const amp = String.fromCharCode(38);
  const escapado = (texto || "")
    .replace(/&/g, amp + "amp;")
    .replace(/</g, amp + "lt;")
    .replace(/>/g, amp + "gt;");
  return escapado
    .split(/\r?\n/)
    .map((linha) => (linha.trim() === "" ? "<br/>" : linha))
    .join("<br/>");
}

/** Envia a mensagem pela Graph API (Microsoft 365 / Outlook Web). */
export async function enviarPorGraph(
  dados: DadosGraphEmail,
  log?: (texto: string) => void
): Promise<ResultadoGraph> {
  try {
    const token = await accessToken();

    const para = separarEmails(dados.para);
    const cc = separarEmails(dados.cc);
    const bcc = separarEmails(dados.bcc);

    if (!para.length) {
      return { ok: false, mensagem: "Informe ao menos um destinatário." };
    }

    const anexos: Array<Record<string, string>> = [];
    let total = 0;

    for (const arquivo of dados.anexos || []) {
      if (!arquivo || !fs.existsSync(arquivo)) continue;
      const buffer = fs.readFileSync(arquivo);
      total += buffer.length;
      if (total > TAMANHO_MAX_ANEXOS) {
        return {
          ok: false,
          mensagem: "Os anexos ultrapassam o limite de 3 MB aceito pelo Microsoft 365."
        };
      }
      anexos.push({
        "@odata.type": "#microsoft.graph.fileAttachment",
        name: path.basename(arquivo),
        contentType: "application/octet-stream",
        contentBytes: buffer.toString("base64")
      });
    }

    const mensagem: Record<string, unknown> = {
      subject: dados.assunto || "",
      body: {
        contentType: "HTML",
        content: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:13px">${textoParaHtml(dados.corpo)}</div>`
      },
      toRecipients: destinatarios(para)
    };

    if (cc.length) mensagem.ccRecipients = destinatarios(cc);
    if (bcc.length) mensagem.bccRecipients = destinatarios(bcc);
    if (anexos.length) mensagem.attachments = anexos;

    log?.(`[INFO] Enviando via Microsoft 365 (Graph API) para ${para.length} destinatário(s)...`);

    await httpJson(`${GRAF_BASE}/me/sendMail`, "POST", {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    }, JSON.stringify({ message: mensagem, saveToSentItems: true }));

    log?.("[OK] E-mail enviado com sucesso pelo Microsoft 365.");
    return {
      ok: true,
      mensagem: "E-mail enviado com sucesso pelo Microsoft 365 (Outlook Web)."
    };
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    log?.(`[ERRO] ${mensagem}`);
    return { ok: false, mensagem };
  }
}
