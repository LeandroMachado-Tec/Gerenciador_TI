# Gerenciador TI — TypeScript + Electron + Vite

Recriação do Gerenciador de Rustdesk (Python/CustomTkinter) em **TypeScript**, com interface
moderna (React + Vite) empacotada como aplicativo Windows (Electron).

> **Observação:** o Electron é necessário porque o programa executa comandos do Windows
> (`ping`, `net use`, `schtasks`, `sc`, `arp`, `nbtstat`, `wmic`, PowerShell) que um site
> puro no navegador não consegue executar.

## Funcionalidades (paridade com o original)

| Módulo | Funções |
| --- | --- |
| **Gerenciador RustDesk** | Consultar usuários (C$), Verificar máquina, Configurar (TOML para todos os perfis + LocalService + senha + reinício do serviço), Instalar/Atualizar (repositório de rede), Desinstalar (MSI/x86/WMIC/Registro), Histórico e Logs |
| **Gerenciador de Painéis** | Cadastro de painéis por local/unidade (CSV na rede ou em diretório próprio), número de série, modelo do equipamento, dias ligado e acesso com 1 clique pelo RustDesk |
| **Credenciais** | Armazenamento criptografado (DPAPI/safeStorage), validação de logon de rede + permissão administrativa por grupos do AD (arquivo de rede com a lista de grupos), bloqueio de ADM local/domínio, alerta de senha expirada, revalidação a cada 30 min |
| **IP Scanner** | Varredura por Faixa de IP ou CIDR (60 threads), MAC/fabricante (ARP+OUI), hostname (DNS/NBT), RustDesk instalado/configurado/versão/atualização, Tasy Native instalado/versão/atualização, usuários, serial (WMIC), colunas configuráveis, cancelamento |
| **ADM Local** | Criar usuário ADM, alterar senha, excluir usuário + perfil, consultar status — via C$ + `schtasks` remoto como SYSTEM, console colorido e cancelamento |
| **Tasy Manager** | Verificar instalação/versão do Tasy Native, Instalar, Reinstalar, Desinstalar e Limpar Cache (`.heimdall\modules` + cache dos perfis) — via C$ + `schtasks` remoto como SYSTEM |
| **Outlook** | Envio de e-mail pelo Outlook clássico (COM), por SMTP, pelo Microsoft 365/Outlook Web (Graph API) ou abrindo o cliente padrão; padrões de mensagem (assunto + corpo) salvos em `.md` na pasta `Documentos\PadroesGerenciadorTI`; Para/Cc com histórico de e-mails, filtro e exclusão (`PARA-CC\para-cc.txt`) |
| **Auditoria** | `auditoria.log` e credenciais em `%APPDATA%/gerenciador-ti/` |

## Desenvolvimento

```bash
npm install
npm run dev        # abre o app com hot-reload
npm run typecheck  # verificação de tipos
```

## Gerar o .exe (instalador)

```bash
npm run dist            # instalador NSIS em release/<versao>/
npm run dist:portable   # .exe portátil (sem instalação)
```

- O instalador NSIS permite escolher a pasta, cria atalho na área de trabalho.
- O ícone está em `resources/icon.ico`.

## Atualização automática

**Ordem de consulta: pasta de rede primeiro, releases do GitHub como reserva.**

1. Gere a nova versão: `Gerar_EXE.bat`
2. Publique na rede: `Publicar_Versao.bat` (copia `Setup.exe`, `latest.yml` e `.blockmap`
   para a pasta de versões na rede — o caminho é configurado em
   `src/main/core/updater.ts` e não é exibido na interface)
3. Quem tiver uma versão antiga recebe, ao abrir o app, o aviso
   *"Nova versão disponível. Deseja atualizar agora?"*
   - **Sim, atualizar** → mostra a **barra de progresso da atualização**
     (percentual, MB transferidos, velocidade e tempo restante), baixa o instalador da
     rede em blocos, mostra as etapas *Preparando → Baixando instalador → Instalando →
     Concluído* e fecha o app quando o instalador (NSIS `/S`) assume
   - **Agora não** → continua na versão atual (pergunta de novo na próxima abertura)
   - Também é possível verificar manualmente pelo botão **Verificar se há atualizações**
     no rodapé da barra lateral (ícone de sincronização) ou pelo botão de revalidação
     no topo da tela

### Reserva: releases do GitHub

Quando a pasta de rede **não está acessível** (servidor fora do ar, computador sem
acesso à rede), o app procura a versão mais recente pela API do GitHub
(`LeandroMachado-Tec/Gerenciador_TI`) e baixa o instalador da release.

- A origem encontrada aparece no aviso de atualização (**pasta de rede** ou
  **GitHub (releases)**).
- Anexe o `latest.yml` (gerado junto com o instalador) à release do GitHub: é ele que
  traz o `sha512` do instalador. Com o `sha512` disponível, o instalador é conferido
  **antes** de ser executado — se a assinatura não bater, o arquivo é descartado e a
  atualização é abortada. Sem o `latest.yml`, o instalador é baixado por HTTPS, mas
  **sem** a conferência do hash.
- A mesma reserva vale para a aba **ADMIN** (botão **Forçar Atualização**): o
  instalador é baixado do GitHub para o computador do operador e copiado para a
  máquina de destino.

## Permissão administrativa (grupos do Active Directory)

A credencial é considerada administrativa quando o usuário pertence a **qualquer grupo**
listado no arquivo de rede com os grupos do AD. O caminho é configurado em
`src/main/core/adGroups.ts` e não é exibido na interface.

- O arquivo tem um grupo por linha (a primeira linha é o cabeçalho e é ignorada).
- A consulta ao AD usa `Get-ADGroupMember -Recursive` (grupos aninhados) e para na
  primeira correspondência; se o módulo `ActiveDirectory` não existir na máquina,
  há fallback via LDAP (`memberOf` transitivo).
- Login é comparado sem o domínio (`usuario`, `DOMINIO\usuario` e `usuario@dominio`
  são equivalentes, sem diferença de maiúsculas/minúsculas).
- Falhas de infraestrutura (pasta indisponível, CSV vazio, AD inacessível) retornam
  **validação inconclusiva** — o app nunca afirma "sem permissão" nesses casos.
- Cache curto de 5 minutos (grupos e membros) para não repetir a consulta ao AD.
- Logs: `[VALIDAÇÃO AD]`, `[MEMBERS CSV]`, `[GRUPO AD]`, `[PERMISSÃO ADM]`,
  `[ERRO GRUPO AD]`, `[VALIDAÇÃO INCONCLUSIVA]`.

## Tasy Manager

Aba disponível logo abaixo de **ADM Local**, portada do `TasyManager/main.py` (Python).

| Ação | Comportamento |
| --- | --- |
| **Verificar** | Localiza `\\<host>\c$\Program Files\Philips EMR\TasyNative\TasyNative.exe` e lê a versão (`FileVersion`) |
| **Instalar** | Copia o MSI do Tasy Native da pasta de programas da rede para `\\<host>\c$\Temp` e executa `msiexec /i C:\Temp\TasyNative.msi /qn /norestart` |
| **Reinstalar** | Desinstala, aguarda 15 s e instala novamente |
| **Desinstalar** | Executa rotina de remoção como SYSTEM (`Get-Package` + fallback no registro de desinstalação) e confirma pelo arquivo de retorno |
| **Limpar Cache** | Localiza os perfis com Tasy Native, encerra processos Tasy e remove `.heimdall\modules` e o restante do cache de cada perfil |

- Todas as operações remotas usam as credenciais administrativas armazenadas
  (🔑 clique na conta exibida no topo da tela) e são registradas na auditoria.
- Execução remota via `schtasks` (`/RU SYSTEM`), como no ADM Local.
- Console com logs em tempo real, barra de progresso e confirmações antes de
  desinstalar ou limpar o cache.
- Os cartões de informação mostram **Hostname**, **Status do Tasy Native**,
  **Versão Instalada** e **Caminho do Executável**.

## Outlook

Aba disponível logo abaixo de **Tasy Manager**, para envio de e-mail e reuso de mensagens.

### Como enviar

| Método | Como funciona |
| --- | --- |
| **Outlook clássico** | Usa o Outlook de mesa do usuário (2016/2019/2021/365 desktop, automação COM) — envia usando o perfil e as regras já configurados, sem digitar senha nenhuma |
| **Servidor SMTP** | Envio por servidor SMTP (host, porta, usuário, senha e SSL). A senha fica criptografada com DPAPI no perfil do app |
| **Microsoft 365 / Outlook Web** | Envio pela Graph API, com anexos, direto da mesma conta do Outlook Web — login por código de dispositivo, token criptografado com DPAPI |
| **Cliente de e-mail padrão** | Abre o Outlook (ou outro programa) com a mensagem já preenchida para revisão e envio manual |

- A aba detecta automaticamente se o Outlook está instalado (registro do Windows) e
  mostra versão e perfil encontrados.
- O **novo Outlook** (Microsoft Outlook for Windows) é detectado separadamente: ele não
  oferece automação COM, por isso o app oferece o envio pela Graph API e um atalho para
  defini-lo como programa de e-mail padrão do Windows.
- Destinatários aceitam `;` ou `,` como separador; há campos Para, Cc, Bcc, Assunto,
  corpo e anexos.
- O link do cliente de e-mail padrão é montado com os espaços em `%20` — os espaços e quebras
  de linha chegam corretos na mensagem (sem `+`).
- O cliente padrão **não transporta anexos**: ao enviar com anexos por esse método, o app
  oferece enviar pelo Outlook clássico ou lembra de configurar um servidor SMTP.

### Microsoft 365 / Outlook Web (Graph API)

- Método **gratuito** que envia pela Graph API (`https://graph.microsoft.com/v1.0/me/sendMail`),
  com anexos, usando a mesma conta do Outlook Web.
- Exige um aplicativo próprio do **Microsoft Entra ID** (criação gratuita, uma única vez):
  em `portal.azure.com` › **Microsoft Entra ID › App registrations › New registration**
  - *Supported account types*: **Accounts in any organizational directory and personal Microsoft accounts**
  - **Authentication › Allow public client flows** = Sim
  - Permissões delegadas: **Mail.Send**, **User.Read**, **offline_access**
  - Copie o **Application (client) ID** e cole no campo da aba Outlook.
- O login usa o **fluxo de código de dispositivo**: o app mostra um código, o usuário entra em
  `https://microsoft.com/devicelogin` e confirma — sem digitar senha no Gerenciador.
- Token e refresh token ficam criptografados com DPAPI em `%APPDATA%/gerenciador-ti/graph.bin`.

### Para e Cc com histórico de e-mails

- Os campos **Para** e **Cc** são caixas de combinação editáveis: é possível digitar
  livremente ou escolher um e-mail já usado (o botão com a seta abre a lista).
- A lista mostra **5 itens por vez** com rolagem, aceita **filtro** e cada item tem um
  **X** à direita para apagar aquele e-mail do histórico.
- Os e-mails usados ficam salvos em
  `C:\Users\<usuário>\Documents\PadroesGerenciadorTI\PARA-CC\para-cc.txt`
  (arquivo criado automaticamente, uma linha por e-mail no formato `PARA|email` / `CC|email`).

### Padrões de mensagem

- Ficam salvos em `C:\Users\<usuário>\Documents\PadroesGerenciadorTI` (um arquivo `.md`
  por padrão), **fora da pasta do aplicativo** — continuam existindo mesmo após
  desinstalar ou atualizar o Gerenciador TI.
- Formato do arquivo:

  ```markdown
  ---
  nome: Passagem de Plantão
  assunto: Passagem de Plantão — {data}
  ---

  Olá,

  Segue abaixo a passagem de plantão...
  ```

- Ao clicar no padrão aparecem as ações **Usar**, **Editar** e **Remover**.
- O "Usar" preenche assunto e corpo; no texto aceita `{data}`, `{hora}`, `{usuario}`
  e `{hostname}`, que são trocados pelos valores do momento.

## Gerenciador de Painéis

Aba logo abaixo do **Gerenciador RustDesk** para cadastro, consulta e acesso com 1 clique aos
painéis de atendimento (separados por local/unidade).

### Tela principal

- **Setor**: as opções do campo *Setor* vêm do arquivo de rede com a lista de setores
  (um setor por linha, com o cabeçalho `setor` na primeira). O caminho é configurado em
  `src/main/core/paineis.ts` e não é exibido na interface. Se o arquivo estiver
  indisponível, o app usa os setores já cadastrados nos painéis.
- **Local de Painéis**: `Diretório Local` (pasta escolhida no próprio computador) ou
  `Pasta Compartilhada` (caminho fixo da rede, definido em `src/main/core/paineis.ts`;
  nesta opção o caminho não é exibido nem editável).
- **Hostname/IP**, **Local** e **Setor**: os campos de Local e Setor são caixas de combinação
  com filtro (digitável e com as opções já usadas).
- **Nome do Painel**: nome livre exibido no título do card (quando vazio, mostra o hostname).
- Botões **Adicionar**, **Editar** e **Excluir** para o painel selecionado.
- Ao adicionar um painel o **local vira um botão** na lista de locais — cada local mostra a
  quantidade de painéis cadastrados.
- Filtros independentes: um para achar o **local** e outro para achar o **painel**
  (hostname, nome, setor ou série) dentro do local selecionado.
- O filtro de local aceita **vários locais ao mesmo tempo** (clique para marcar/desmarcar);
  o rodapé mostra quantos painéis estão visíveis no filtro (`X de Y painel(is)`).
- Duplicidade: o app bloqueia o cadastro de um painel cujo IP ou hostname já exista
  (inclusive variações como `10.149.1.145` × `HBD2-GLE0PPN02`).

### Atualização em lote das informações

O botão **Atualizar Informações dos Painéis** (no card *Locais e Painéis*):

- roda **em segundo plano** — o app continua funcionando durante a coleta;
- o **próprio botão** mostra o progresso (`Atualizando 3/13...`) e um link **Cancelar**;
- atualiza **somente os painéis visíveis no filtro atual**: sem filtro, todos os painéis do
  `paineis.csv`; com um ou mais locais marcados, apenas os desses locais (combinados com a
  busca por texto);
- o `paineis.csv` é gravado **uma única vez, no fim**, sempre com a lista completa — os
  painéis não coletados (cancelamento ou falha) mantêm os dados anteriores, nunca são apagados;
- ao final, a lista é recarregada automaticamente.

### Tela do painel

Ao clicar no painel são exibidos **Número de Série**, **Modelo do Equipamento**, **Endereço MAC** e
**Quantos dias está ligado** (dias desde o último boot, coletado por CIM/DCOM com as
credenciais salvas — quando a máquina está ligada há menos de 1 dia, o app mostra as
horas; menos de 1 hora, mostra os minutos), além do botão **Atualizar dados** (recoleta
série, modelo e tempo ligado sem refazer o cadastro) e do botão **Acessar com 1 clique**,
que executa:

Na tela do painel, o app também resolve e mostra o **Hostname** e o **IP** do
equipamento: se o painel foi cadastrado com IP, aparece o hostname (e vice-versa).
A resolução usa o DNS e, se não houver resposta, consulta a máquina via CIM/DCOM.

```powershell
$ip = (Resolve-DnsName -Name "Hostname" -Type A).IPAddress
& "C:\Program Files\RustDesk\rustdesk.exe" --connect $ip --password "@Reded0R"
```

Quando o cadastro usa um **IP**, ele é usado diretamente (sem resolução DNS).

### Reiniciar Equipamento

O botão **Reiniciar Equipamento** (na tela do painel, com confirmação) reinicia o
equipamento remotamente via CIM/DCOM: primeiro `Win32_OperatingSystem.Reboot` e, se o
método não estiver disponível, `Win32_Process.Create` com `shutdown.exe /r /t 0 /f`.
A tela mantém o registro do resultado (`REBOOT_ENVIADO` / `REBOOT_OK` / `REBOOT_FALHOU`).

### Arquivos gerados

Na pasta ativa (rede ou local) são criados dois CSV editáveis pelo Excel:

| Arquivo | Conteúdo |
| --- | --- |
| `locais.csv` | Um local por linha (vira um botão na tela) |
| `paineis.csv` | `Id;Hostname/IP;Local;Setor;Numero de Serie;Modelo do Equipamento;Dias Ligado;Horas Ligado;Atualizado em;Nome do Painel;Hostname;IP;MAC` |

As três últimas colunas (`Nome do Painel`, `Hostname`, `IP`) e a `MAC` foram acrescentadas
ao final, de forma retrocompatível: arquivos antigos (8, 9 ou 12 colunas) continuam
sendo lidos normalmente.

O caminho escolhido fica salvo em `%APPDATA%/gerenciador-ti/paineis.json` (no modo
compartilhado o caminho é fixo no código e não aparece na tela).

## Colunas do IP Scanner

As colunas exibidas na tabela são configuráveis em **IP Scanner > Configurações**.

- As colunas **Endereço IP** e **Hostname** já vêm habilitadas; as demais são desmarcadas
  por padrão e podem ser marcadas a qualquer momento (clicando na caixinha ou no texto).
- Ao iniciar a varredura, se **nenhuma** coluna estiver marcada o app pergunta se deseja
  usar todas; a varredura pode ser **cancelada** a qualquer momento (o processo é encerrado
  e uma nova varredura pode começar em seguida).

### Filtros e ordenação da tabela (v1.0.16)

Quando a varredura termina (100%), a tabela ganha uma barra de filtros:

- **Busca rápida**: um único campo pesquisa em **todas as colunas ativas** ao mesmo tempo
  (ex.: digitar parte de um endereço MAC, hostname, modelo ou número de série). A comparação
  ignora `:` `.` `-` e espaços, então `A8A1` encontra `A8:A1:59:D2:A5:39`.
- **Ordenação por coluna**: clicar no título de qualquer coluna ativa ordena a tabela —
  primeiro **crescente** (▲), depois **decrescente** (▼), e um terceiro clique remove a
  ordenação (↕). IP, tempo de resposta e usuários são ordenados numericamente.
- **Contador**: `Exibindo X de Y dispositivos` e indicação da coluna/direção da ordenação.
- Botão **Limpar filtros** para voltar à tabela completa.

| Coluna | Origem |
| --- | --- |
| Endereço IP, Hostname, MAC, Modelo, Status, Tempo de Resposta | Varredura (ping/ARP/DNS/NBT/WMIC) |
| Rustdesk Instalado, Configurado, Versão Rustdesk, **Atualização Disponível (Rustdesk)** | Leitura do C$ (IPC$) e do repositório de rede |
| **Tasy Instalado**, **Versão Tasy**, **Atualização Disponível (Tasy)** | Leitura de `Program Files\Philips EMR\TasyNative\TasyNative.exe` e do maior `TasyNative-*.msi` da rede |
| Usuários (C:), Número de Série | C$ e WMI |

- As novas colunas do Tasy já vêm habilitadas; podem ser desligadas a qualquer
  momento nas configurações da tela.
- "Atualização Disponível (Tasy)" compara a versão instalada com a versão mais
  recente encontrada na pasta de programas da rede (ex.: `Sim (5.8.0)`).

## Ajustes da versão 1.0.17

| Ajuste | Onde |
| --- | --- |
| Nome do aplicativo | **Gerenciador de TI** passou a **Gerenciador TI** (janela, barra lateral, popup *Sobre*, instalador e atalho) |
| **Verificar Atualizações do Gerenciador** saiu do modal **Configurações** | A verificação continua no botão **Verificar se há atualizações** do rodapé da barra lateral, agora com o novo ícone de sincronização |
| **Editar Credenciais** saiu do modal **Configurações** | O nome da conta exibida no topo da tela virou um botão clicável: clique nele para abrir **Atualizar Credenciais** |
| Botão **Cancelar** do IP Scanner centralizado | O ícone do botão ficou em posição fixa (à esquerda) e o texto **Iniciar Varredura / Cancelar / Cancelando...** permanece sempre centralizado, inclusive durante a varredura |
| Novo ícone de sincronização | Aplicado em **Verificar se há atualizações** (rodapé) e em **Revalidar usuário** (topo da tela) |
| Botão **Sobre** no rodapé da barra lateral | As informações fixas (versão, computador, usuário e copyright) saíram do rodapé e agora ficam no popup **Sobre**, no mesmo estilo do modal de Configurações |
| **Alterar Tema** em Configurações | Alterna entre **Escuro** e **Claro**. A escolha é salva em `preferencias.json` (na pasta de dados do app) e é restaurada ao abrir o programa |
| Ícone da tela do IP Scanner | Passou a ser o mesmo ícone usado na barra lateral (moldura de varredura) |
| Logs e Histórico com altura fixa | As caixas não crescem mais conforme o texto; apenas o conteúdo rola dentro delas |
| Escolha da versão do RustDesk | Caixa de seleção abaixo da senha com todas as versões do repositório de rede (padrão = versão mais recente). O instalador é sempre o **EXE** (`--silent-install`) — não há mais escolha entre EXE e MSI |
| Fallbacks de instalação | Se a tentativa padrão (EXE `--silent-install`) falhar, o app tenta automaticamente: EXE sem opções extras, assinatura Inno Setup (`/VERYSILENT`), NSIS (`/S`) e o **MSI** da mesma versão (`msiexec /qn`), removendo a instalação residual entre as tentativas |
| Painel **Informações da Máquina** | A consulta da versão/configuração volta a ser feita com o compartilhamento administrativo montado (antes a checagem de configuração rodava sem a sessão e sempre retornava "Não Configurado"); quando a coleta remota por script falha, o app procura o `rustdesk.exe` pelo próprio compartilhamento em vez de informar "Não encontrado"; sem credenciais o painel continua preenchendo hostname, IP, status, usuários e série |
| Senha nunca aparece no log | As mensagens de erro do SO (que ecoam a linha de comando com `/P`) passam por máscara: a senha administrativa é trocada por `******` em todos os logs |
| Botão Instalar/Atualizar/Desatualizar | O rótulo do botão muda conforme a versão instalada no destino: **Atualizar** quando a rede tem versão maior, **Instalar** quando é igual ou não há RustDesk, **Desatualizar** quando o destino está com versão maior |
| Botão **Cancelar Operação** | Cancela a instalação/desinstalação remota em andamento |
| Botão do Tasy com rótulo dinâmico | **Instalar / Atualizar / Desatualizar** conforme a versão do Tasy Native na rede |
| Sondagem automática do destino | Ao sair do campo **Hostname ou IP**, o app consulta a versão do RustDesk no destino e mostra o resultado logo abaixo do campo: **RustDesk instalado no destino - versão X**, **RustDesk não está instalado no destino**, **Sem acesso ao compartilhamento administrativo do destino** ou o aviso de **credenciais não informadas** (nenhuma consulta é feita sem usuário e senha) |
| Aba **ADMIN** | Nova aba (visível apenas para ADM 1/ADM 2) com o cadastro das contas liberadas, o nível e o estado de cada conta, os hostnames utilizados e as versões do programa |
| Níveis de conta | O acesso passa a ser definido pelo cadastro `Users.csv`: **ADM 1**, **ADM 2**, **ADM LOCAL**, **USER** e **USER_P** |
| Autor / Colaborador | O popup **Sobre** passou a exibir **Autor: Leandro.silvap** e a nova linha **Colaborador: Gustavos.azevedo e Luig.lourenco**. Todas as menções a "Machado_Scripts" dentro do programa foram trocadas por "Leandro.silvap" |

### Aba ADMIN — contas liberadas

O cadastro fica no arquivo de rede de contas liberadas (`Users.csv`; o caminho é
configurado em `src/main/core/contas.ts` e não é exibido na interface):

```
Usuário,nivel,estado da conta,Hostnames,Versão do Programa
leandro.silvap.adm,ADM 1,Ativa,HBD2-TISSSTI09,1.0.17
```

- Ao abrir o programa, a conta configurada nas **Credenciais** é lida (e cadastrada, se ainda
  não existir) junto com o hostname e a versão em uso — é assim que o ADM acompanha quem usa o
  programa e em qual versão.
- **Nível padrão**: login com `.adm` no nome ou integrante dos grupos do arquivo de rede
  de grupos do AD → `USER_P`; demais logins → `USER`.
  O `ADM 1` é definido no próprio cadastro.
- **Conta Inativa**: o programa avisa ("entre em contato com leandro.silvap@rededor.com.br pelo
  Teams") e é encerrado — a verificação acontece ao abrir, ao salvar as credenciais e a cada
  30 minutos.
- **Visualizar (Hostnames)**: mostra os computadores registrados para a conta.
- **Visualizar (Versão do Programa)**: tabela com hostname, versão e o botão
  **Forçar Atualização**, que fecha o Gerenciador TI no computador remoto e instala a versão
  mais recente publicada na pasta de versões da rede (ou, como reserva, na release do GitHub).

### Permissões por nível de conta

| Recurso | ADM 1 | ADM 2 | USER_P | ADM LOCAL | USER |
| --- | --- | --- | --- | --- | --- |
| Aba ADMIN (ver e gerenciar contas) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Alterar/desativar conta **ADM 1** | ✅ | ❌ | ❌ | ❌ | ❌ |
| Operações remotas (RustDesk, Scanner, Tasy) | ✅ | ✅ | ✅ | ❌ | ✅ |
| Gerenciar ADM Local | ✅ | ✅ | ✅ | ❌ | ❌ |
| Cadastrar/editar/excluir painéis na **Pasta Compartilhada** | ✅ | ✅ | ❌ | ❌ | ❌ |
| Cadastrar/editar/excluir painéis no **Diretório Local** | ✅ | ✅ | ✅ | ✅ | ✅ |
| Atualizar informações dos painéis | ✅ | ✅ | ✅ | ❌ | ✅ |
| Outlook | ✅ | ✅ | ✅ | ✅ | ✅ |

Além disso, foram corrigidos ícones que não apareciam (quadrado, copiar e servidor) por
caminhos SVG inválidos.

### Temas

- **Escuro** (padrão) — tema original.
- **Claro** — cores adaptadas para fundo branco, com contraste ajustado em tabelas,
  logs, selos, modais e cartões de estatísticas.

## Gerenciador RustDesk — instalação e desinstalação (1.0.17)

O módulo `src/main/core/rustdesk.ts` foi reescrito com base na implementação validada
em PowerShell (`TestesRustDesk.ps1`). O que mudou:

| Item | Comportamento |
| --- | --- |
| Leitura de estado | O `net use \\<host>\c$` é feito **antes** de ler o estado (sem isso o app não enxergava a versão instalada e pulava a desinstalação prévia) |
| Canais de execução | `schtasks` (SYSTEM) → **WMI/DCOM** → **WSMan** → `wmic /node:`. Destinos sem suporte a tarefas agendadas remotas são marcados e vão direto para o WMI |
| Log | `stdout`, `stderr` **e a mensagem de exceção** (ex.: *Acesso negado*); argumentos do `schtasks` com a senha mascarada; tarefa remota removida ao final |
| Estado consolidado | `IsInstalled`, `Version`, `ServiceExists`, `ExecutableExists`, `InstallType`, `ExecutablePath`, `InstallLocation`, `UninstallString`, `QuietUninstallString`, `ProductCode`, `MsiProductRegistryPresent`, `ExecutableRegistryPresent` |
| Desinstalação | Ordem obrigatória: **parar serviço** (`sc stop` + `taskkill` via canal alternativo) → **localizar a pasta** (registro → pai do executável → `Program Files\RustDesk`) → **procurar uninstaller** (`unins*.exe`, `uninstall*.exe`, `uninstaller*.exe`, `uninst.exe`, com argumentos Inno/NSIS) → **executar e confirmar** → 2ª etapa `msiexec /x {GUID}` quando o produto MSI continua no registro |
| Sem uninstaller | `UNINSTALLER_NOT_FOUND` + listagem da pasta no log, e cadeia de alternativas verificadas uma a uma: `msiexec /x {GUID}` → `RustDesk.exe --uninstall` (caminho real) → `wmic product ... call uninstall` → consulta ao registro |
| Instalação | Remoção prévia obrigatória (falha aborta com `PRE_UNINSTALL_FAILED`), instalador copiado preservando a extensão (`RustDesk.exe` / `RustDesk.msi`), comando por tipo e versão (`--silent-install`, `printer=0` a partir da 1.4.9; `msiexec /qn`, `INSTALLPRINTER=0` a partir da 1.3.9) |
| Validação final | A versão instalada é comparada com a esperada (tolerando `1.5.1+68`). Se divergir e houver outra versão presente, desinstala e tenta instalar de novo (1 retry) |
| Auto-update | `allow-auto-update = 'N'` gravado na seção `[options]` do `RustDesk2.toml`/`RustDesk.toml` (LocalService, NetworkService, ProgramData e perfis dos usuários), **preservando as demais chaves**, seguido do reinício do serviço |
| Cancelamento | O botão **Cancelar Operação** interrompe os loops de espera; as tarefas remotas são removidas ao final |

### Repositório de instaladores (rede)

Pasta raiz: o repositório de instaladores do RustDesk na pasta de programas da rede
(o caminho é configurado em `src/main/core/rustdesk.ts` e não é exibido na interface):

```
<repositorio-do-rustdesk>\
├── 1.5.3\
│   ├── rustdesk-1.5.3-x86_64.exe
│   └── rustdesk-1.5.3-x86_64.msi
├── 1.4.9\
│   ├── rustdesk-1.4.9-x86_64.exe
│   └── rustdesk-1.4.9-x86_64.msi
└── rustdesk-1.5.3-x86_64.exe   ← layout antigo (continua funcionando)
```

- O nome da subpasta é a **versão** (`1.5.3`); dentro dela, o instalador com o nome
  oficial (`rustdesk-<versão>-x86_64.exe` / `.msi`).
- O botão **Atualizar Versão do Rustdesk do Repositório** (Configurações) baixa a última
  release oficial do GitHub (EXE e MSI) para a pasta da versão e **mantém as versões
  anteriores** — assim é possível instalar versões antigas em máquinas que não podem
  fazer downgrade.
- A caixa de seleção da tela do RustDesk é preenchida com todas as versões encontradas
  e já vem com a **mais recente** selecionada.

## Ajustes da versão 1.0.22

### Liberações e permissões por nível de conta

As permissões de cada nível de conta foram revistas e agora são aplicadas **na
interface e também no processo principal** (as ações são recusadas mesmo se o
usuário tentar chamá-las diretamente).

| Função | ADM 1 | ADM 2 | USER_P | ADM LOCAL | USER |
|---|---|---|---|---|---|
| Aba ADMIN (cadastro de contas) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Aba Gerenciador RustDesk | ✅ | ✅ | ✅ | ❌ | ❌ |
| Aba ADM Local | ✅ | ✅ | ✅ | ❌ | ❌ |
| Aba Tasy Manager | ✅ | ✅ | ✅ | ❌ | ❌ |
| Aba IP Scanner | ✅ | ✅ | ✅ | ✅ | ✅ |
| IP Scanner com todas as colunas | ✅ | ✅ | ✅ | ❌ | ❌ |
| Painéis — consultar informações e atualizar a lista | ✅ | ✅ | ✅ | ✅ | ✅ |
| Painéis — adicionar / editar / remover no Diretório Local | ✅ | ✅ | ✅ | ✅ | ✅ |
| Painéis — adicionar / editar / remover na Pasta Compartilhada | ✅ | ✅ | ❌ | ❌ | ❌ |
| Painéis — "Atualizar dados" e "Atualizar Informações dos Painéis" | ✅ | ✅ | ✅ | ❌ | ❌ |
| Painéis — "Reiniciar Equipamento" | ✅ | ✅ | ✅ | ❌ | ❌ |
| Painéis — "Acessar com 1 clique" | ✅ | ✅ | ✅ | ✅ | ✅ |
| Aba Outlook | ✅ | ✅ | ✅ | ✅ | ✅ |

**USER e ADM LOCAL** ficaram com o mesmo conjunto de permissões: as abas
Gerenciador RustDesk, ADM Local e Tasy Manager são **ocultas** (a aba ADM Local
depende de IP e de acesso remoto, que essas contas não têm). No Gerenciador de
Painéis elas consultam as informações, atualizam a lista de painéis, cadastram /
editam / removem no **Diretório Local** e acessam com 1 clique (inclusive na Pasta
Compartilhada), mas **não** podem usar "Atualizar dados", "Atualizar Informações
dos Painéis" nem "Reiniciar Equipamento". No IP Scanner ficam somente as colunas
**Endereço IP, Hostname, Status, Tempo de Resposta e Endereço MAC** — o botão de
Configurações das colunas é ocultado e a coleta é limitada no processo principal.
O Outlook continua com acesso normal.

**USER_P** mantém praticamente tudo: não vê a aba ADMIN e não cadastra / edita /
remove painéis na Pasta Compartilhada, mas reinicia equipamentos, atualiza os
dados dos painéis e acessa com 1 clique normalmente.

Outras mudanças desta versão:

- A consulta do serviço RustDesk usa CIM/DCOM em vez do `sc \\maquina query rustdesk`
  (21 s → cerca de 2 s).
- O botão **Verificar Máquina** usa o mesmo caminho rápido da sondagem (sem tarefa
  agendada remota), com consultas de usuários e número de série em paralelo.

### Atualização: sempre procurar primeiro na pasta de rede

Corrigido o caminho da pasta de rede usado na verificação de atualizações (o escape
de `\M` tinha sido perdido na compilação, o que fazia o Windows procurar um
compartilhamento inexistente). Com a correção, o programa:

- **consulta sempre a pasta de rede primeiro** (fonte exibida: *pasta de rede*) e só
  usa as releases do GitHub como reserva, quando a pasta não responde;
- encontra a versão em **milésimos de segundo** (antes: ~17 s de espera até cair no
  GitHub);
- passa a limitá-la a 8 s, para não travar a interface quando o servidor de
  arquivos estiver lento ou fora do ar — nesse caso, cai para o GitHub.

## Ajustes da versão 1.0.21

### Verificação da máquina muito mais rápida

O botão **Verificar Máquina** (que preenche o painel *Informações da Máquina*)
passou a usar o mesmo caminho rápido da sondagem automática: em vez de criar uma
tarefa agendada remota e ler o registro do Windows, o app monta o compartilhamento
administrativo uma única vez, localiza o `rustdesk.exe` e lê a versão do arquivo.

O que mudou:

- **A consulta do serviço RustDesk saiu do `sc` para o CIM/DCOM.** O comando
  `sc \\maquina query rustdesk` levava **21 segundos** (medido na rede) e
  travava a interface; a consulta equivalente via `Win32_Service` responde em
  **cerca de 2 segundos**. O mesmo vale para as telas de instalação e
  desinstalação, que também usavam o `sc`.
- **Nada de tarefa agendada na verificação.** A coleta completa (tarefa remota)
  continua existindo, mas só é usada nos fluxos de instalação e desinstalação,
  que precisam do registro do Windows (chave de desinstalação, GUID, etc.).
- **Um único login na rede.** O compartilhamento montado é reaproveitado nas
  consultas seguintes (sessão válida por 5 minutos) e não é derrubado entre a
  verificação do RustDesk e a leitura do arquivo de configuração. Antes eram
  três montagens (`C# Gerenciador TI — TypeScript + Electron + Vite

Recriação do Gerenciador de Rustdesk (Python/CustomTkinter) em **TypeScript**, com interface
moderna (React + Vite) empacotada como aplicativo Windows (Electron).

> **Observação:** o Electron é necessário porque o programa executa comandos do Windows
> (`ping`, `net use`, `schtasks`, `sc`, `arp`, `nbtstat`, `wmic`, PowerShell) que um site
> puro no navegador não consegue executar.

## Funcionalidades (paridade com o original)

| Módulo | Funções |
| --- | --- |
| **Gerenciador RustDesk** | Consultar usuários (C$), Verificar máquina, Configurar (TOML para todos os perfis + LocalService + senha + reinício do serviço), Instalar/Atualizar (repositório de rede), Desinstalar (MSI/x86/WMIC/Registro), Histórico e Logs |
| **Gerenciador de Painéis** | Cadastro de painéis por local/unidade (CSV na rede ou em diretório próprio), número de série, modelo do equipamento, dias ligado e acesso com 1 clique pelo RustDesk |
| **Credenciais** | Armazenamento criptografado (DPAPI/safeStorage), validação de logon de rede + permissão administrativa por grupos do AD (arquivo de rede com a lista de grupos), bloqueio de ADM local/domínio, alerta de senha expirada, revalidação a cada 30 min |
| **IP Scanner** | Varredura por Faixa de IP ou CIDR (60 threads), MAC/fabricante (ARP+OUI), hostname (DNS/NBT), RustDesk instalado/configurado/versão/atualização, Tasy Native instalado/versão/atualização, usuários, serial (WMIC), colunas configuráveis, cancelamento |
| **ADM Local** | Criar usuário ADM, alterar senha, excluir usuário + perfil, consultar status — via C$ + `schtasks` remoto como SYSTEM, console colorido e cancelamento |
| **Tasy Manager** | Verificar instalação/versão do Tasy Native, Instalar, Reinstalar, Desinstalar e Limpar Cache (`.heimdall\modules` + cache dos perfis) — via C$ + `schtasks` remoto como SYSTEM |
| **Outlook** | Envio de e-mail pelo Outlook clássico (COM), por SMTP, pelo Microsoft 365/Outlook Web (Graph API) ou abrindo o cliente padrão; padrões de mensagem (assunto + corpo) salvos em `.md` na pasta `Documentos\PadroesGerenciadorTI`; Para/Cc com histórico de e-mails, filtro e exclusão (`PARA-CC\para-cc.txt`) |
| **Auditoria** | `auditoria.log` e credenciais em `%APPDATA%/gerenciador-ti/` |

## Desenvolvimento

```bash
npm install
npm run dev        # abre o app com hot-reload
npm run typecheck  # verificação de tipos
```

## Gerar o .exe (instalador)

```bash
npm run dist            # instalador NSIS em release/<versao>/
npm run dist:portable   # .exe portátil (sem instalação)
```

- O instalador NSIS permite escolher a pasta, cria atalho na área de trabalho.
- O ícone está em `resources/icon.ico`.

## Atualização automática

**Ordem de consulta: pasta de rede primeiro, releases do GitHub como reserva.**

1. Gere a nova versão: `Gerar_EXE.bat`
2. Publique na rede: `Publicar_Versao.bat` (copia `Setup.exe`, `latest.yml` e `.blockmap`
   para a pasta de versões na rede — o caminho é configurado em
   `src/main/core/updater.ts` e não é exibido na interface)
3. Quem tiver uma versão antiga recebe, ao abrir o app, o aviso
   *"Nova versão disponível. Deseja atualizar agora?"*
   - **Sim, atualizar** → mostra a **barra de progresso da atualização**
     (percentual, MB transferidos, velocidade e tempo restante), baixa o instalador da
     rede em blocos, mostra as etapas *Preparando → Baixando instalador → Instalando →
     Concluído* e fecha o app quando o instalador (NSIS `/S`) assume
   - **Agora não** → continua na versão atual (pergunta de novo na próxima abertura)
   - Também é possível verificar manualmente pelo botão **Verificar se há atualizações**
     no rodapé da barra lateral (ícone de sincronização) ou pelo botão de revalidação
     no topo da tela

### Reserva: releases do GitHub

Quando a pasta de rede **não está acessível** (servidor fora do ar, computador sem
acesso à rede), o app procura a versão mais recente pela API do GitHub
(`LeandroMachado-Tec/Gerenciador_TI`) e baixa o instalador da release.

- A origem encontrada aparece no aviso de atualização (**pasta de rede** ou
  **GitHub (releases)**).
- Anexe o `latest.yml` (gerado junto com o instalador) à release do GitHub: é ele que
  traz o `sha512` do instalador. Com o `sha512` disponível, o instalador é conferido
  **antes** de ser executado — se a assinatura não bater, o arquivo é descartado e a
  atualização é abortada. Sem o `latest.yml`, o instalador é baixado por HTTPS, mas
  **sem** a conferência do hash.
- A mesma reserva vale para a aba **ADMIN** (botão **Forçar Atualização**): o
  instalador é baixado do GitHub para o computador do operador e copiado para a
  máquina de destino.

## Permissão administrativa (grupos do Active Directory)

A credencial é considerada administrativa quando o usuário pertence a **qualquer grupo**
listado no arquivo de rede com os grupos do AD. O caminho é configurado em
`src/main/core/adGroups.ts` e não é exibido na interface.

- O arquivo tem um grupo por linha (a primeira linha é o cabeçalho e é ignorada).
- A consulta ao AD usa `Get-ADGroupMember -Recursive` (grupos aninhados) e para na
  primeira correspondência; se o módulo `ActiveDirectory` não existir na máquina,
  há fallback via LDAP (`memberOf` transitivo).
- Login é comparado sem o domínio (`usuario`, `DOMINIO\usuario` e `usuario@dominio`
  são equivalentes, sem diferença de maiúsculas/minúsculas).
- Falhas de infraestrutura (pasta indisponível, CSV vazio, AD inacessível) retornam
  **validação inconclusiva** — o app nunca afirma "sem permissão" nesses casos.
- Cache curto de 5 minutos (grupos e membros) para não repetir a consulta ao AD.
- Logs: `[VALIDAÇÃO AD]`, `[MEMBERS CSV]`, `[GRUPO AD]`, `[PERMISSÃO ADM]`,
  `[ERRO GRUPO AD]`, `[VALIDAÇÃO INCONCLUSIVA]`.

## Tasy Manager

Aba disponível logo abaixo de **ADM Local**, portada do `TasyManager/main.py` (Python).

| Ação | Comportamento |
| --- | --- |
| **Verificar** | Localiza `\\<host>\c$\Program Files\Philips EMR\TasyNative\TasyNative.exe` e lê a versão (`FileVersion`) |
| **Instalar** | Copia o MSI do Tasy Native da pasta de programas da rede para `\\<host>\c$\Temp` e executa `msiexec /i C:\Temp\TasyNative.msi /qn /norestart` |
| **Reinstalar** | Desinstala, aguarda 15 s e instala novamente |
| **Desinstalar** | Executa rotina de remoção como SYSTEM (`Get-Package` + fallback no registro de desinstalação) e confirma pelo arquivo de retorno |
| **Limpar Cache** | Localiza os perfis com Tasy Native, encerra processos Tasy e remove `.heimdall\modules` e o restante do cache de cada perfil |

- Todas as operações remotas usam as credenciais administrativas armazenadas
  (🔑 clique na conta exibida no topo da tela) e são registradas na auditoria.
- Execução remota via `schtasks` (`/RU SYSTEM`), como no ADM Local.
- Console com logs em tempo real, barra de progresso e confirmações antes de
  desinstalar ou limpar o cache.
- Os cartões de informação mostram **Hostname**, **Status do Tasy Native**,
  **Versão Instalada** e **Caminho do Executável**.

## Outlook

Aba disponível logo abaixo de **Tasy Manager**, para envio de e-mail e reuso de mensagens.

### Como enviar

| Método | Como funciona |
| --- | --- |
| **Outlook clássico** | Usa o Outlook de mesa do usuário (2016/2019/2021/365 desktop, automação COM) — envia usando o perfil e as regras já configurados, sem digitar senha nenhuma |
| **Servidor SMTP** | Envio por servidor SMTP (host, porta, usuário, senha e SSL). A senha fica criptografada com DPAPI no perfil do app |
| **Microsoft 365 / Outlook Web** | Envio pela Graph API, com anexos, direto da mesma conta do Outlook Web — login por código de dispositivo, token criptografado com DPAPI |
| **Cliente de e-mail padrão** | Abre o Outlook (ou outro programa) com a mensagem já preenchida para revisão e envio manual |

- A aba detecta automaticamente se o Outlook está instalado (registro do Windows) e
  mostra versão e perfil encontrados.
- O **novo Outlook** (Microsoft Outlook for Windows) é detectado separadamente: ele não
  oferece automação COM, por isso o app oferece o envio pela Graph API e um atalho para
  defini-lo como programa de e-mail padrão do Windows.
- Destinatários aceitam `;` ou `,` como separador; há campos Para, Cc, Bcc, Assunto,
  corpo e anexos.
- O link do cliente de e-mail padrão é montado com os espaços em `%20` — os espaços e quebras
  de linha chegam corretos na mensagem (sem `+`).
- O cliente padrão **não transporta anexos**: ao enviar com anexos por esse método, o app
  oferece enviar pelo Outlook clássico ou lembra de configurar um servidor SMTP.

### Microsoft 365 / Outlook Web (Graph API)

- Método **gratuito** que envia pela Graph API (`https://graph.microsoft.com/v1.0/me/sendMail`),
  com anexos, usando a mesma conta do Outlook Web.
- Exige um aplicativo próprio do **Microsoft Entra ID** (criação gratuita, uma única vez):
  em `portal.azure.com` › **Microsoft Entra ID › App registrations › New registration**
  - *Supported account types*: **Accounts in any organizational directory and personal Microsoft accounts**
  - **Authentication › Allow public client flows** = Sim
  - Permissões delegadas: **Mail.Send**, **User.Read**, **offline_access**
  - Copie o **Application (client) ID** e cole no campo da aba Outlook.
- O login usa o **fluxo de código de dispositivo**: o app mostra um código, o usuário entra em
  `https://microsoft.com/devicelogin` e confirma — sem digitar senha no Gerenciador.
- Token e refresh token ficam criptografados com DPAPI em `%APPDATA%/gerenciador-ti/graph.bin`.

### Para e Cc com histórico de e-mails

- Os campos **Para** e **Cc** são caixas de combinação editáveis: é possível digitar
  livremente ou escolher um e-mail já usado (o botão com a seta abre a lista).
- A lista mostra **5 itens por vez** com rolagem, aceita **filtro** e cada item tem um
  **X** à direita para apagar aquele e-mail do histórico.
- Os e-mails usados ficam salvos em
  `C:\Users\<usuário>\Documents\PadroesGerenciadorTI\PARA-CC\para-cc.txt`
  (arquivo criado automaticamente, uma linha por e-mail no formato `PARA|email` / `CC|email`).

### Padrões de mensagem

- Ficam salvos em `C:\Users\<usuário>\Documents\PadroesGerenciadorTI` (um arquivo `.md`
  por padrão), **fora da pasta do aplicativo** — continuam existindo mesmo após
  desinstalar ou atualizar o Gerenciador TI.
- Formato do arquivo:

  ```markdown
  ---
  nome: Passagem de Plantão
  assunto: Passagem de Plantão — {data}
  ---

  Olá,

  Segue abaixo a passagem de plantão...
  ```

- Ao clicar no padrão aparecem as ações **Usar**, **Editar** e **Remover**.
- O "Usar" preenche assunto e corpo; no texto aceita `{data}`, `{hora}`, `{usuario}`
  e `{hostname}`, que são trocados pelos valores do momento.

## Gerenciador de Painéis

Aba logo abaixo do **Gerenciador RustDesk** para cadastro, consulta e acesso com 1 clique aos
painéis de atendimento (separados por local/unidade).

### Tela principal

- **Setor**: as opções do campo *Setor* vêm do arquivo de rede com a lista de setores
  (um setor por linha, com o cabeçalho `setor` na primeira). O caminho é configurado em
  `src/main/core/paineis.ts` e não é exibido na interface. Se o arquivo estiver
  indisponível, o app usa os setores já cadastrados nos painéis.
- **Local de Painéis**: `Diretório Local` (pasta escolhida no próprio computador) ou
  `Pasta Compartilhada` (caminho fixo da rede, definido em `src/main/core/paineis.ts`;
  nesta opção o caminho não é exibido nem editável).
- **Hostname/IP**, **Local** e **Setor**: os campos de Local e Setor são caixas de combinação
  com filtro (digitável e com as opções já usadas).
- **Nome do Painel**: nome livre exibido no título do card (quando vazio, mostra o hostname).
- Botões **Adicionar**, **Editar** e **Excluir** para o painel selecionado.
- Ao adicionar um painel o **local vira um botão** na lista de locais — cada local mostra a
  quantidade de painéis cadastrados.
- Filtros independentes: um para achar o **local** e outro para achar o **painel**
  (hostname, nome, setor ou série) dentro do local selecionado.
- O filtro de local aceita **vários locais ao mesmo tempo** (clique para marcar/desmarcar);
  o rodapé mostra quantos painéis estão visíveis no filtro (`X de Y painel(is)`).
- Duplicidade: o app bloqueia o cadastro de um painel cujo IP ou hostname já exista
  (inclusive variações como `10.149.1.145` × `HBD2-GLE0PPN02`).

### Atualização em lote das informações

O botão **Atualizar Informações dos Painéis** (no card *Locais e Painéis*):

- roda **em segundo plano** — o app continua funcionando durante a coleta;
- o **próprio botão** mostra o progresso (`Atualizando 3/13...`) e um link **Cancelar**;
- atualiza **somente os painéis visíveis no filtro atual**: sem filtro, todos os painéis do
  `paineis.csv`; com um ou mais locais marcados, apenas os desses locais (combinados com a
  busca por texto);
- o `paineis.csv` é gravado **uma única vez, no fim**, sempre com a lista completa — os
  painéis não coletados (cancelamento ou falha) mantêm os dados anteriores, nunca são apagados;
- ao final, a lista é recarregada automaticamente.

### Tela do painel

Ao clicar no painel são exibidos **Número de Série**, **Modelo do Equipamento**, **Endereço MAC** e
**Quantos dias está ligado** (dias desde o último boot, coletado por CIM/DCOM com as
credenciais salvas — quando a máquina está ligada há menos de 1 dia, o app mostra as
horas; menos de 1 hora, mostra os minutos), além do botão **Atualizar dados** (recoleta
série, modelo e tempo ligado sem refazer o cadastro) e do botão **Acessar com 1 clique**,
que executa:

Na tela do painel, o app também resolve e mostra o **Hostname** e o **IP** do
equipamento: se o painel foi cadastrado com IP, aparece o hostname (e vice-versa).
A resolução usa o DNS e, se não houver resposta, consulta a máquina via CIM/DCOM.

```powershell
$ip = (Resolve-DnsName -Name "Hostname" -Type A).IPAddress
& "C:\Program Files\RustDesk\rustdesk.exe" --connect $ip --password "@Reded0R"
```

Quando o cadastro usa um **IP**, ele é usado diretamente (sem resolução DNS).

### Reiniciar Equipamento

O botão **Reiniciar Equipamento** (na tela do painel, com confirmação) reinicia o
equipamento remotamente via CIM/DCOM: primeiro `Win32_OperatingSystem.Reboot` e, se o
método não estiver disponível, `Win32_Process.Create` com `shutdown.exe /r /t 0 /f`.
A tela mantém o registro do resultado (`REBOOT_ENVIADO` / `REBOOT_OK` / `REBOOT_FALHOU`).

### Arquivos gerados

Na pasta ativa (rede ou local) são criados dois CSV editáveis pelo Excel:

| Arquivo | Conteúdo |
| --- | --- |
| `locais.csv` | Um local por linha (vira um botão na tela) |
| `paineis.csv` | `Id;Hostname/IP;Local;Setor;Numero de Serie;Modelo do Equipamento;Dias Ligado;Horas Ligado;Atualizado em;Nome do Painel;Hostname;IP;MAC` |

As três últimas colunas (`Nome do Painel`, `Hostname`, `IP`) e a `MAC` foram acrescentadas
ao final, de forma retrocompatível: arquivos antigos (8, 9 ou 12 colunas) continuam
sendo lidos normalmente.

O caminho escolhido fica salvo em `%APPDATA%/gerenciador-ti/paineis.json` (no modo
compartilhado o caminho é fixo no código e não aparece na tela).

## Colunas do IP Scanner

As colunas exibidas na tabela são configuráveis em **IP Scanner > Configurações**.

- As colunas **Endereço IP** e **Hostname** já vêm habilitadas; as demais são desmarcadas
  por padrão e podem ser marcadas a qualquer momento (clicando na caixinha ou no texto).
- Ao iniciar a varredura, se **nenhuma** coluna estiver marcada o app pergunta se deseja
  usar todas; a varredura pode ser **cancelada** a qualquer momento (o processo é encerrado
  e uma nova varredura pode começar em seguida).

### Filtros e ordenação da tabela (v1.0.16)

Quando a varredura termina (100%), a tabela ganha uma barra de filtros:

- **Busca rápida**: um único campo pesquisa em **todas as colunas ativas** ao mesmo tempo
  (ex.: digitar parte de um endereço MAC, hostname, modelo ou número de série). A comparação
  ignora `:` `.` `-` e espaços, então `A8A1` encontra `A8:A1:59:D2:A5:39`.
- **Ordenação por coluna**: clicar no título de qualquer coluna ativa ordena a tabela —
  primeiro **crescente** (▲), depois **decrescente** (▼), e um terceiro clique remove a
  ordenação (↕). IP, tempo de resposta e usuários são ordenados numericamente.
- **Contador**: `Exibindo X de Y dispositivos` e indicação da coluna/direção da ordenação.
- Botão **Limpar filtros** para voltar à tabela completa.

| Coluna | Origem |
| --- | --- |
| Endereço IP, Hostname, MAC, Modelo, Status, Tempo de Resposta | Varredura (ping/ARP/DNS/NBT/WMIC) |
| Rustdesk Instalado, Configurado, Versão Rustdesk, **Atualização Disponível (Rustdesk)** | Leitura do C$ (IPC$) e do repositório de rede |
| **Tasy Instalado**, **Versão Tasy**, **Atualização Disponível (Tasy)** | Leitura de `Program Files\Philips EMR\TasyNative\TasyNative.exe` e do maior `TasyNative-*.msi` da rede |
| Usuários (C:), Número de Série | C$ e WMI |

- As novas colunas do Tasy já vêm habilitadas; podem ser desligadas a qualquer
  momento nas configurações da tela.
- "Atualização Disponível (Tasy)" compara a versão instalada com a versão mais
  recente encontrada na pasta de programas da rede (ex.: `Sim (5.8.0)`).

## Ajustes da versão 1.0.17

| Ajuste | Onde |
| --- | --- |
| Nome do aplicativo | **Gerenciador de TI** passou a **Gerenciador TI** (janela, barra lateral, popup *Sobre*, instalador e atalho) |
| **Verificar Atualizações do Gerenciador** saiu do modal **Configurações** | A verificação continua no botão **Verificar se há atualizações** do rodapé da barra lateral, agora com o novo ícone de sincronização |
| **Editar Credenciais** saiu do modal **Configurações** | O nome da conta exibida no topo da tela virou um botão clicável: clique nele para abrir **Atualizar Credenciais** |
| Botão **Cancelar** do IP Scanner centralizado | O ícone do botão ficou em posição fixa (à esquerda) e o texto **Iniciar Varredura / Cancelar / Cancelando...** permanece sempre centralizado, inclusive durante a varredura |
| Novo ícone de sincronização | Aplicado em **Verificar se há atualizações** (rodapé) e em **Revalidar usuário** (topo da tela) |
| Botão **Sobre** no rodapé da barra lateral | As informações fixas (versão, computador, usuário e copyright) saíram do rodapé e agora ficam no popup **Sobre**, no mesmo estilo do modal de Configurações |
| **Alterar Tema** em Configurações | Alterna entre **Escuro** e **Claro**. A escolha é salva em `preferencias.json` (na pasta de dados do app) e é restaurada ao abrir o programa |
| Ícone da tela do IP Scanner | Passou a ser o mesmo ícone usado na barra lateral (moldura de varredura) |
| Logs e Histórico com altura fixa | As caixas não crescem mais conforme o texto; apenas o conteúdo rola dentro delas |
| Escolha da versão do RustDesk | Caixa de seleção abaixo da senha com todas as versões do repositório de rede (padrão = versão mais recente). O instalador é sempre o **EXE** (`--silent-install`) — não há mais escolha entre EXE e MSI |
| Fallbacks de instalação | Se a tentativa padrão (EXE `--silent-install`) falhar, o app tenta automaticamente: EXE sem opções extras, assinatura Inno Setup (`/VERYSILENT`), NSIS (`/S`) e o **MSI** da mesma versão (`msiexec /qn`), removendo a instalação residual entre as tentativas |
| Painel **Informações da Máquina** | A consulta da versão/configuração volta a ser feita com o compartilhamento administrativo montado (antes a checagem de configuração rodava sem a sessão e sempre retornava "Não Configurado"); quando a coleta remota por script falha, o app procura o `rustdesk.exe` pelo próprio compartilhamento em vez de informar "Não encontrado"; sem credenciais o painel continua preenchendo hostname, IP, status, usuários e série |
| Senha nunca aparece no log | As mensagens de erro do SO (que ecoam a linha de comando com `/P`) passam por máscara: a senha administrativa é trocada por `******` em todos os logs |
| Botão Instalar/Atualizar/Desatualizar | O rótulo do botão muda conforme a versão instalada no destino: **Atualizar** quando a rede tem versão maior, **Instalar** quando é igual ou não há RustDesk, **Desatualizar** quando o destino está com versão maior |
| Botão **Cancelar Operação** | Cancela a instalação/desinstalação remota em andamento |
| Botão do Tasy com rótulo dinâmico | **Instalar / Atualizar / Desatualizar** conforme a versão do Tasy Native na rede |
| Sondagem automática do destino | Ao sair do campo **Hostname ou IP**, o app consulta a versão do RustDesk no destino e mostra o resultado logo abaixo do campo: **RustDesk instalado no destino - versão X**, **RustDesk não está instalado no destino**, **Sem acesso ao compartilhamento administrativo do destino** ou o aviso de **credenciais não informadas** (nenhuma consulta é feita sem usuário e senha) |
| Aba **ADMIN** | Nova aba (visível apenas para ADM 1/ADM 2) com o cadastro das contas liberadas, o nível e o estado de cada conta, os hostnames utilizados e as versões do programa |
| Níveis de conta | O acesso passa a ser definido pelo cadastro `Users.csv`: **ADM 1**, **ADM 2**, **ADM LOCAL**, **USER** e **USER_P** |
| Autor / Colaborador | O popup **Sobre** passou a exibir **Autor: Leandro.silvap** e a nova linha **Colaborador: Gustavos.azevedo e Luig.lourenco**. Todas as menções a "Machado_Scripts" dentro do programa foram trocadas por "Leandro.silvap" |

### Aba ADMIN — contas liberadas

O cadastro fica no arquivo de rede de contas liberadas (`Users.csv`; o caminho é
configurado em `src/main/core/contas.ts` e não é exibido na interface):

```
Usuário,nivel,estado da conta,Hostnames,Versão do Programa
leandro.silvap.adm,ADM 1,Ativa,HBD2-TISSSTI09,1.0.17
```

- Ao abrir o programa, a conta configurada nas **Credenciais** é lida (e cadastrada, se ainda
  não existir) junto com o hostname e a versão em uso — é assim que o ADM acompanha quem usa o
  programa e em qual versão.
- **Nível padrão**: login com `.adm` no nome ou integrante dos grupos do arquivo de rede
  de grupos do AD → `USER_P`; demais logins → `USER`.
  O `ADM 1` é definido no próprio cadastro.
- **Conta Inativa**: o programa avisa ("entre em contato com leandro.silvap@rededor.com.br pelo
  Teams") e é encerrado — a verificação acontece ao abrir, ao salvar as credenciais e a cada
  30 minutos.
- **Visualizar (Hostnames)**: mostra os computadores registrados para a conta.
- **Visualizar (Versão do Programa)**: tabela com hostname, versão e o botão
  **Forçar Atualização**, que fecha o Gerenciador TI no computador remoto e instala a versão
  mais recente publicada na pasta de versões da rede (ou, como reserva, na release do GitHub).

### Permissões por nível de conta

| Recurso | ADM 1 | ADM 2 | USER_P | ADM LOCAL | USER |
| --- | --- | --- | --- | --- | --- |
| Aba ADMIN (ver e gerenciar contas) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Alterar/desativar conta **ADM 1** | ✅ | ❌ | ❌ | ❌ | ❌ |
| Operações remotas (RustDesk, Scanner, Tasy) | ✅ | ✅ | ✅ | ❌ | ✅ |
| Gerenciar ADM Local | ✅ | ✅ | ✅ | ❌ | ❌ |
| Cadastrar/editar/excluir painéis na **Pasta Compartilhada** | ✅ | ✅ | ❌ | ❌ | ❌ |
| Cadastrar/editar/excluir painéis no **Diretório Local** | ✅ | ✅ | ✅ | ✅ | ✅ |
| Atualizar informações dos painéis | ✅ | ✅ | ✅ | ❌ | ✅ |
| Outlook | ✅ | ✅ | ✅ | ✅ | ✅ |

Além disso, foram corrigidos ícones que não apareciam (quadrado, copiar e servidor) por
caminhos SVG inválidos.

### Temas

- **Escuro** (padrão) — tema original.
- **Claro** — cores adaptadas para fundo branco, com contraste ajustado em tabelas,
  logs, selos, modais e cartões de estatísticas.

## Gerenciador RustDesk — instalação e desinstalação (1.0.17)

O módulo `src/main/core/rustdesk.ts` foi reescrito com base na implementação validada
em PowerShell (`TestesRustDesk.ps1`). O que mudou:

| Item | Comportamento |
| --- | --- |
| Leitura de estado | O `net use \\<host>\c$` é feito **antes** de ler o estado (sem isso o app não enxergava a versão instalada e pulava a desinstalação prévia) |
| Canais de execução | `schtasks` (SYSTEM) → **WMI/DCOM** → **WSMan** → `wmic /node:`. Destinos sem suporte a tarefas agendadas remotas são marcados e vão direto para o WMI |
| Log | `stdout`, `stderr` **e a mensagem de exceção** (ex.: *Acesso negado*); argumentos do `schtasks` com a senha mascarada; tarefa remota removida ao final |
| Estado consolidado | `IsInstalled`, `Version`, `ServiceExists`, `ExecutableExists`, `InstallType`, `ExecutablePath`, `InstallLocation`, `UninstallString`, `QuietUninstallString`, `ProductCode`, `MsiProductRegistryPresent`, `ExecutableRegistryPresent` |
| Desinstalação | Ordem obrigatória: **parar serviço** (`sc stop` + `taskkill` via canal alternativo) → **localizar a pasta** (registro → pai do executável → `Program Files\RustDesk`) → **procurar uninstaller** (`unins*.exe`, `uninstall*.exe`, `uninstaller*.exe`, `uninst.exe`, com argumentos Inno/NSIS) → **executar e confirmar** → 2ª etapa `msiexec /x {GUID}` quando o produto MSI continua no registro |
| Sem uninstaller | `UNINSTALLER_NOT_FOUND` + listagem da pasta no log, e cadeia de alternativas verificadas uma a uma: `msiexec /x {GUID}` → `RustDesk.exe --uninstall` (caminho real) → `wmic product ... call uninstall` → consulta ao registro |
| Instalação | Remoção prévia obrigatória (falha aborta com `PRE_UNINSTALL_FAILED`), instalador copiado preservando a extensão (`RustDesk.exe` / `RustDesk.msi`), comando por tipo e versão (`--silent-install`, `printer=0` a partir da 1.4.9; `msiexec /qn`, `INSTALLPRINTER=0` a partir da 1.3.9) |
| Validação final | A versão instalada é comparada com a esperada (tolerando `1.5.1+68`). Se divergir e houver outra versão presente, desinstala e tenta instalar de novo (1 retry) |
| Auto-update | `allow-auto-update = 'N'` gravado na seção `[options]` do `RustDesk2.toml`/`RustDesk.toml` (LocalService, NetworkService, ProgramData e perfis dos usuários), **preservando as demais chaves**, seguido do reinício do serviço |
| Cancelamento | O botão **Cancelar Operação** interrompe os loops de espera; as tarefas remotas são removidas ao final |

### Repositório de instaladores (rede)

Pasta raiz: o repositório de instaladores do RustDesk na pasta de programas da rede
(o caminho é configurado em `src/main/core/rustdesk.ts` e não é exibido na interface):

```
<repositorio-do-rustdesk>\
├── 1.5.3\
│   ├── rustdesk-1.5.3-x86_64.exe
│   └── rustdesk-1.5.3-x86_64.msi
├── 1.4.9\
│   ├── rustdesk-1.4.9-x86_64.exe
│   └── rustdesk-1.4.9-x86_64.msi
└── rustdesk-1.5.3-x86_64.exe   ← layout antigo (continua funcionando)
```

- O nome da subpasta é a **versão** (`1.5.3`); dentro dela, o instalador com o nome
  oficial (`rustdesk-<versão>-x86_64.exe` / `.msi`).
- O botão **Atualizar Versão do Rustdesk do Repositório** (Configurações) baixa a última
  release oficial do GitHub (EXE e MSI) para a pasta da versão e **mantém as versões
  anteriores** — assim é possível instalar versões antigas em máquinas que não podem
  fazer downgrade.
- A caixa de seleção da tela do RustDesk é preenchida com todas as versões encontradas
  e já vem com a **mais recente** selecionada.

 para o RustDesk, `C# Gerenciador TI — TypeScript + Electron + Vite

Recriação do Gerenciador de Rustdesk (Python/CustomTkinter) em **TypeScript**, com interface
moderna (React + Vite) empacotada como aplicativo Windows (Electron).

> **Observação:** o Electron é necessário porque o programa executa comandos do Windows
> (`ping`, `net use`, `schtasks`, `sc`, `arp`, `nbtstat`, `wmic`, PowerShell) que um site
> puro no navegador não consegue executar.

## Funcionalidades (paridade com o original)

| Módulo | Funções |
| --- | --- |
| **Gerenciador RustDesk** | Consultar usuários (C$), Verificar máquina, Configurar (TOML para todos os perfis + LocalService + senha + reinício do serviço), Instalar/Atualizar (repositório de rede), Desinstalar (MSI/x86/WMIC/Registro), Histórico e Logs |
| **Gerenciador de Painéis** | Cadastro de painéis por local/unidade (CSV na rede ou em diretório próprio), número de série, modelo do equipamento, dias ligado e acesso com 1 clique pelo RustDesk |
| **Credenciais** | Armazenamento criptografado (DPAPI/safeStorage), validação de logon de rede + permissão administrativa por grupos do AD (arquivo de rede com a lista de grupos), bloqueio de ADM local/domínio, alerta de senha expirada, revalidação a cada 30 min |
| **IP Scanner** | Varredura por Faixa de IP ou CIDR (60 threads), MAC/fabricante (ARP+OUI), hostname (DNS/NBT), RustDesk instalado/configurado/versão/atualização, Tasy Native instalado/versão/atualização, usuários, serial (WMIC), colunas configuráveis, cancelamento |
| **ADM Local** | Criar usuário ADM, alterar senha, excluir usuário + perfil, consultar status — via C$ + `schtasks` remoto como SYSTEM, console colorido e cancelamento |
| **Tasy Manager** | Verificar instalação/versão do Tasy Native, Instalar, Reinstalar, Desinstalar e Limpar Cache (`.heimdall\modules` + cache dos perfis) — via C$ + `schtasks` remoto como SYSTEM |
| **Outlook** | Envio de e-mail pelo Outlook clássico (COM), por SMTP, pelo Microsoft 365/Outlook Web (Graph API) ou abrindo o cliente padrão; padrões de mensagem (assunto + corpo) salvos em `.md` na pasta `Documentos\PadroesGerenciadorTI`; Para/Cc com histórico de e-mails, filtro e exclusão (`PARA-CC\para-cc.txt`) |
| **Auditoria** | `auditoria.log` e credenciais em `%APPDATA%/gerenciador-ti/` |

## Desenvolvimento

```bash
npm install
npm run dev        # abre o app com hot-reload
npm run typecheck  # verificação de tipos
```

## Gerar o .exe (instalador)

```bash
npm run dist            # instalador NSIS em release/<versao>/
npm run dist:portable   # .exe portátil (sem instalação)
```

- O instalador NSIS permite escolher a pasta, cria atalho na área de trabalho.
- O ícone está em `resources/icon.ico`.

## Atualização automática

**Ordem de consulta: pasta de rede primeiro, releases do GitHub como reserva.**

1. Gere a nova versão: `Gerar_EXE.bat`
2. Publique na rede: `Publicar_Versao.bat` (copia `Setup.exe`, `latest.yml` e `.blockmap`
   para a pasta de versões na rede — o caminho é configurado em
   `src/main/core/updater.ts` e não é exibido na interface)
3. Quem tiver uma versão antiga recebe, ao abrir o app, o aviso
   *"Nova versão disponível. Deseja atualizar agora?"*
   - **Sim, atualizar** → mostra a **barra de progresso da atualização**
     (percentual, MB transferidos, velocidade e tempo restante), baixa o instalador da
     rede em blocos, mostra as etapas *Preparando → Baixando instalador → Instalando →
     Concluído* e fecha o app quando o instalador (NSIS `/S`) assume
   - **Agora não** → continua na versão atual (pergunta de novo na próxima abertura)
   - Também é possível verificar manualmente pelo botão **Verificar se há atualizações**
     no rodapé da barra lateral (ícone de sincronização) ou pelo botão de revalidação
     no topo da tela

### Reserva: releases do GitHub

Quando a pasta de rede **não está acessível** (servidor fora do ar, computador sem
acesso à rede), o app procura a versão mais recente pela API do GitHub
(`LeandroMachado-Tec/Gerenciador_TI`) e baixa o instalador da release.

- A origem encontrada aparece no aviso de atualização (**pasta de rede** ou
  **GitHub (releases)**).
- Anexe o `latest.yml` (gerado junto com o instalador) à release do GitHub: é ele que
  traz o `sha512` do instalador. Com o `sha512` disponível, o instalador é conferido
  **antes** de ser executado — se a assinatura não bater, o arquivo é descartado e a
  atualização é abortada. Sem o `latest.yml`, o instalador é baixado por HTTPS, mas
  **sem** a conferência do hash.
- A mesma reserva vale para a aba **ADMIN** (botão **Forçar Atualização**): o
  instalador é baixado do GitHub para o computador do operador e copiado para a
  máquina de destino.

## Permissão administrativa (grupos do Active Directory)

A credencial é considerada administrativa quando o usuário pertence a **qualquer grupo**
listado no arquivo de rede com os grupos do AD. O caminho é configurado em
`src/main/core/adGroups.ts` e não é exibido na interface.

- O arquivo tem um grupo por linha (a primeira linha é o cabeçalho e é ignorada).
- A consulta ao AD usa `Get-ADGroupMember -Recursive` (grupos aninhados) e para na
  primeira correspondência; se o módulo `ActiveDirectory` não existir na máquina,
  há fallback via LDAP (`memberOf` transitivo).
- Login é comparado sem o domínio (`usuario`, `DOMINIO\usuario` e `usuario@dominio`
  são equivalentes, sem diferença de maiúsculas/minúsculas).
- Falhas de infraestrutura (pasta indisponível, CSV vazio, AD inacessível) retornam
  **validação inconclusiva** — o app nunca afirma "sem permissão" nesses casos.
- Cache curto de 5 minutos (grupos e membros) para não repetir a consulta ao AD.
- Logs: `[VALIDAÇÃO AD]`, `[MEMBERS CSV]`, `[GRUPO AD]`, `[PERMISSÃO ADM]`,
  `[ERRO GRUPO AD]`, `[VALIDAÇÃO INCONCLUSIVA]`.

## Tasy Manager

Aba disponível logo abaixo de **ADM Local**, portada do `TasyManager/main.py` (Python).

| Ação | Comportamento |
| --- | --- |
| **Verificar** | Localiza `\\<host>\c$\Program Files\Philips EMR\TasyNative\TasyNative.exe` e lê a versão (`FileVersion`) |
| **Instalar** | Copia o MSI do Tasy Native da pasta de programas da rede para `\\<host>\c$\Temp` e executa `msiexec /i C:\Temp\TasyNative.msi /qn /norestart` |
| **Reinstalar** | Desinstala, aguarda 15 s e instala novamente |
| **Desinstalar** | Executa rotina de remoção como SYSTEM (`Get-Package` + fallback no registro de desinstalação) e confirma pelo arquivo de retorno |
| **Limpar Cache** | Localiza os perfis com Tasy Native, encerra processos Tasy e remove `.heimdall\modules` e o restante do cache de cada perfil |

- Todas as operações remotas usam as credenciais administrativas armazenadas
  (🔑 clique na conta exibida no topo da tela) e são registradas na auditoria.
- Execução remota via `schtasks` (`/RU SYSTEM`), como no ADM Local.
- Console com logs em tempo real, barra de progresso e confirmações antes de
  desinstalar ou limpar o cache.
- Os cartões de informação mostram **Hostname**, **Status do Tasy Native**,
  **Versão Instalada** e **Caminho do Executável**.

## Outlook

Aba disponível logo abaixo de **Tasy Manager**, para envio de e-mail e reuso de mensagens.

### Como enviar

| Método | Como funciona |
| --- | --- |
| **Outlook clássico** | Usa o Outlook de mesa do usuário (2016/2019/2021/365 desktop, automação COM) — envia usando o perfil e as regras já configurados, sem digitar senha nenhuma |
| **Servidor SMTP** | Envio por servidor SMTP (host, porta, usuário, senha e SSL). A senha fica criptografada com DPAPI no perfil do app |
| **Microsoft 365 / Outlook Web** | Envio pela Graph API, com anexos, direto da mesma conta do Outlook Web — login por código de dispositivo, token criptografado com DPAPI |
| **Cliente de e-mail padrão** | Abre o Outlook (ou outro programa) com a mensagem já preenchida para revisão e envio manual |

- A aba detecta automaticamente se o Outlook está instalado (registro do Windows) e
  mostra versão e perfil encontrados.
- O **novo Outlook** (Microsoft Outlook for Windows) é detectado separadamente: ele não
  oferece automação COM, por isso o app oferece o envio pela Graph API e um atalho para
  defini-lo como programa de e-mail padrão do Windows.
- Destinatários aceitam `;` ou `,` como separador; há campos Para, Cc, Bcc, Assunto,
  corpo e anexos.
- O link do cliente de e-mail padrão é montado com os espaços em `%20` — os espaços e quebras
  de linha chegam corretos na mensagem (sem `+`).
- O cliente padrão **não transporta anexos**: ao enviar com anexos por esse método, o app
  oferece enviar pelo Outlook clássico ou lembra de configurar um servidor SMTP.

### Microsoft 365 / Outlook Web (Graph API)

- Método **gratuito** que envia pela Graph API (`https://graph.microsoft.com/v1.0/me/sendMail`),
  com anexos, usando a mesma conta do Outlook Web.
- Exige um aplicativo próprio do **Microsoft Entra ID** (criação gratuita, uma única vez):
  em `portal.azure.com` › **Microsoft Entra ID › App registrations › New registration**
  - *Supported account types*: **Accounts in any organizational directory and personal Microsoft accounts**
  - **Authentication › Allow public client flows** = Sim
  - Permissões delegadas: **Mail.Send**, **User.Read**, **offline_access**
  - Copie o **Application (client) ID** e cole no campo da aba Outlook.
- O login usa o **fluxo de código de dispositivo**: o app mostra um código, o usuário entra em
  `https://microsoft.com/devicelogin` e confirma — sem digitar senha no Gerenciador.
- Token e refresh token ficam criptografados com DPAPI em `%APPDATA%/gerenciador-ti/graph.bin`.

### Para e Cc com histórico de e-mails

- Os campos **Para** e **Cc** são caixas de combinação editáveis: é possível digitar
  livremente ou escolher um e-mail já usado (o botão com a seta abre a lista).
- A lista mostra **5 itens por vez** com rolagem, aceita **filtro** e cada item tem um
  **X** à direita para apagar aquele e-mail do histórico.
- Os e-mails usados ficam salvos em
  `C:\Users\<usuário>\Documents\PadroesGerenciadorTI\PARA-CC\para-cc.txt`
  (arquivo criado automaticamente, uma linha por e-mail no formato `PARA|email` / `CC|email`).

### Padrões de mensagem

- Ficam salvos em `C:\Users\<usuário>\Documents\PadroesGerenciadorTI` (um arquivo `.md`
  por padrão), **fora da pasta do aplicativo** — continuam existindo mesmo após
  desinstalar ou atualizar o Gerenciador TI.
- Formato do arquivo:

  ```markdown
  ---
  nome: Passagem de Plantão
  assunto: Passagem de Plantão — {data}
  ---

  Olá,

  Segue abaixo a passagem de plantão...
  ```

- Ao clicar no padrão aparecem as ações **Usar**, **Editar** e **Remover**.
- O "Usar" preenche assunto e corpo; no texto aceita `{data}`, `{hora}`, `{usuario}`
  e `{hostname}`, que são trocados pelos valores do momento.

## Gerenciador de Painéis

Aba logo abaixo do **Gerenciador RustDesk** para cadastro, consulta e acesso com 1 clique aos
painéis de atendimento (separados por local/unidade).

### Tela principal

- **Setor**: as opções do campo *Setor* vêm do arquivo de rede com a lista de setores
  (um setor por linha, com o cabeçalho `setor` na primeira). O caminho é configurado em
  `src/main/core/paineis.ts` e não é exibido na interface. Se o arquivo estiver
  indisponível, o app usa os setores já cadastrados nos painéis.
- **Local de Painéis**: `Diretório Local` (pasta escolhida no próprio computador) ou
  `Pasta Compartilhada` (caminho fixo da rede, definido em `src/main/core/paineis.ts`;
  nesta opção o caminho não é exibido nem editável).
- **Hostname/IP**, **Local** e **Setor**: os campos de Local e Setor são caixas de combinação
  com filtro (digitável e com as opções já usadas).
- **Nome do Painel**: nome livre exibido no título do card (quando vazio, mostra o hostname).
- Botões **Adicionar**, **Editar** e **Excluir** para o painel selecionado.
- Ao adicionar um painel o **local vira um botão** na lista de locais — cada local mostra a
  quantidade de painéis cadastrados.
- Filtros independentes: um para achar o **local** e outro para achar o **painel**
  (hostname, nome, setor ou série) dentro do local selecionado.
- O filtro de local aceita **vários locais ao mesmo tempo** (clique para marcar/desmarcar);
  o rodapé mostra quantos painéis estão visíveis no filtro (`X de Y painel(is)`).
- Duplicidade: o app bloqueia o cadastro de um painel cujo IP ou hostname já exista
  (inclusive variações como `10.149.1.145` × `HBD2-GLE0PPN02`).

### Atualização em lote das informações

O botão **Atualizar Informações dos Painéis** (no card *Locais e Painéis*):

- roda **em segundo plano** — o app continua funcionando durante a coleta;
- o **próprio botão** mostra o progresso (`Atualizando 3/13...`) e um link **Cancelar**;
- atualiza **somente os painéis visíveis no filtro atual**: sem filtro, todos os painéis do
  `paineis.csv`; com um ou mais locais marcados, apenas os desses locais (combinados com a
  busca por texto);
- o `paineis.csv` é gravado **uma única vez, no fim**, sempre com a lista completa — os
  painéis não coletados (cancelamento ou falha) mantêm os dados anteriores, nunca são apagados;
- ao final, a lista é recarregada automaticamente.

### Tela do painel

Ao clicar no painel são exibidos **Número de Série**, **Modelo do Equipamento**, **Endereço MAC** e
**Quantos dias está ligado** (dias desde o último boot, coletado por CIM/DCOM com as
credenciais salvas — quando a máquina está ligada há menos de 1 dia, o app mostra as
horas; menos de 1 hora, mostra os minutos), além do botão **Atualizar dados** (recoleta
série, modelo e tempo ligado sem refazer o cadastro) e do botão **Acessar com 1 clique**,
que executa:

Na tela do painel, o app também resolve e mostra o **Hostname** e o **IP** do
equipamento: se o painel foi cadastrado com IP, aparece o hostname (e vice-versa).
A resolução usa o DNS e, se não houver resposta, consulta a máquina via CIM/DCOM.

```powershell
$ip = (Resolve-DnsName -Name "Hostname" -Type A).IPAddress
& "C:\Program Files\RustDesk\rustdesk.exe" --connect $ip --password "@Reded0R"
```

Quando o cadastro usa um **IP**, ele é usado diretamente (sem resolução DNS).

### Reiniciar Equipamento

O botão **Reiniciar Equipamento** (na tela do painel, com confirmação) reinicia o
equipamento remotamente via CIM/DCOM: primeiro `Win32_OperatingSystem.Reboot` e, se o
método não estiver disponível, `Win32_Process.Create` com `shutdown.exe /r /t 0 /f`.
A tela mantém o registro do resultado (`REBOOT_ENVIADO` / `REBOOT_OK` / `REBOOT_FALHOU`).

### Arquivos gerados

Na pasta ativa (rede ou local) são criados dois CSV editáveis pelo Excel:

| Arquivo | Conteúdo |
| --- | --- |
| `locais.csv` | Um local por linha (vira um botão na tela) |
| `paineis.csv` | `Id;Hostname/IP;Local;Setor;Numero de Serie;Modelo do Equipamento;Dias Ligado;Horas Ligado;Atualizado em;Nome do Painel;Hostname;IP;MAC` |

As três últimas colunas (`Nome do Painel`, `Hostname`, `IP`) e a `MAC` foram acrescentadas
ao final, de forma retrocompatível: arquivos antigos (8, 9 ou 12 colunas) continuam
sendo lidos normalmente.

O caminho escolhido fica salvo em `%APPDATA%/gerenciador-ti/paineis.json` (no modo
compartilhado o caminho é fixo no código e não aparece na tela).

## Colunas do IP Scanner

As colunas exibidas na tabela são configuráveis em **IP Scanner > Configurações**.

- As colunas **Endereço IP** e **Hostname** já vêm habilitadas; as demais são desmarcadas
  por padrão e podem ser marcadas a qualquer momento (clicando na caixinha ou no texto).
- Ao iniciar a varredura, se **nenhuma** coluna estiver marcada o app pergunta se deseja
  usar todas; a varredura pode ser **cancelada** a qualquer momento (o processo é encerrado
  e uma nova varredura pode começar em seguida).

### Filtros e ordenação da tabela (v1.0.16)

Quando a varredura termina (100%), a tabela ganha uma barra de filtros:

- **Busca rápida**: um único campo pesquisa em **todas as colunas ativas** ao mesmo tempo
  (ex.: digitar parte de um endereço MAC, hostname, modelo ou número de série). A comparação
  ignora `:` `.` `-` e espaços, então `A8A1` encontra `A8:A1:59:D2:A5:39`.
- **Ordenação por coluna**: clicar no título de qualquer coluna ativa ordena a tabela —
  primeiro **crescente** (▲), depois **decrescente** (▼), e um terceiro clique remove a
  ordenação (↕). IP, tempo de resposta e usuários são ordenados numericamente.
- **Contador**: `Exibindo X de Y dispositivos` e indicação da coluna/direção da ordenação.
- Botão **Limpar filtros** para voltar à tabela completa.

| Coluna | Origem |
| --- | --- |
| Endereço IP, Hostname, MAC, Modelo, Status, Tempo de Resposta | Varredura (ping/ARP/DNS/NBT/WMIC) |
| Rustdesk Instalado, Configurado, Versão Rustdesk, **Atualização Disponível (Rustdesk)** | Leitura do C$ (IPC$) e do repositório de rede |
| **Tasy Instalado**, **Versão Tasy**, **Atualização Disponível (Tasy)** | Leitura de `Program Files\Philips EMR\TasyNative\TasyNative.exe` e do maior `TasyNative-*.msi` da rede |
| Usuários (C:), Número de Série | C$ e WMI |

- As novas colunas do Tasy já vêm habilitadas; podem ser desligadas a qualquer
  momento nas configurações da tela.
- "Atualização Disponível (Tasy)" compara a versão instalada com a versão mais
  recente encontrada na pasta de programas da rede (ex.: `Sim (5.8.0)`).

## Ajustes da versão 1.0.17

| Ajuste | Onde |
| --- | --- |
| Nome do aplicativo | **Gerenciador de TI** passou a **Gerenciador TI** (janela, barra lateral, popup *Sobre*, instalador e atalho) |
| **Verificar Atualizações do Gerenciador** saiu do modal **Configurações** | A verificação continua no botão **Verificar se há atualizações** do rodapé da barra lateral, agora com o novo ícone de sincronização |
| **Editar Credenciais** saiu do modal **Configurações** | O nome da conta exibida no topo da tela virou um botão clicável: clique nele para abrir **Atualizar Credenciais** |
| Botão **Cancelar** do IP Scanner centralizado | O ícone do botão ficou em posição fixa (à esquerda) e o texto **Iniciar Varredura / Cancelar / Cancelando...** permanece sempre centralizado, inclusive durante a varredura |
| Novo ícone de sincronização | Aplicado em **Verificar se há atualizações** (rodapé) e em **Revalidar usuário** (topo da tela) |
| Botão **Sobre** no rodapé da barra lateral | As informações fixas (versão, computador, usuário e copyright) saíram do rodapé e agora ficam no popup **Sobre**, no mesmo estilo do modal de Configurações |
| **Alterar Tema** em Configurações | Alterna entre **Escuro** e **Claro**. A escolha é salva em `preferencias.json` (na pasta de dados do app) e é restaurada ao abrir o programa |
| Ícone da tela do IP Scanner | Passou a ser o mesmo ícone usado na barra lateral (moldura de varredura) |
| Logs e Histórico com altura fixa | As caixas não crescem mais conforme o texto; apenas o conteúdo rola dentro delas |
| Escolha da versão do RustDesk | Caixa de seleção abaixo da senha com todas as versões do repositório de rede (padrão = versão mais recente). O instalador é sempre o **EXE** (`--silent-install`) — não há mais escolha entre EXE e MSI |
| Fallbacks de instalação | Se a tentativa padrão (EXE `--silent-install`) falhar, o app tenta automaticamente: EXE sem opções extras, assinatura Inno Setup (`/VERYSILENT`), NSIS (`/S`) e o **MSI** da mesma versão (`msiexec /qn`), removendo a instalação residual entre as tentativas |
| Painel **Informações da Máquina** | A consulta da versão/configuração volta a ser feita com o compartilhamento administrativo montado (antes a checagem de configuração rodava sem a sessão e sempre retornava "Não Configurado"); quando a coleta remota por script falha, o app procura o `rustdesk.exe` pelo próprio compartilhamento em vez de informar "Não encontrado"; sem credenciais o painel continua preenchendo hostname, IP, status, usuários e série |
| Senha nunca aparece no log | As mensagens de erro do SO (que ecoam a linha de comando com `/P`) passam por máscara: a senha administrativa é trocada por `******` em todos os logs |
| Botão Instalar/Atualizar/Desatualizar | O rótulo do botão muda conforme a versão instalada no destino: **Atualizar** quando a rede tem versão maior, **Instalar** quando é igual ou não há RustDesk, **Desatualizar** quando o destino está com versão maior |
| Botão **Cancelar Operação** | Cancela a instalação/desinstalação remota em andamento |
| Botão do Tasy com rótulo dinâmico | **Instalar / Atualizar / Desatualizar** conforme a versão do Tasy Native na rede |
| Sondagem automática do destino | Ao sair do campo **Hostname ou IP**, o app consulta a versão do RustDesk no destino e mostra o resultado logo abaixo do campo: **RustDesk instalado no destino - versão X**, **RustDesk não está instalado no destino**, **Sem acesso ao compartilhamento administrativo do destino** ou o aviso de **credenciais não informadas** (nenhuma consulta é feita sem usuário e senha) |
| Aba **ADMIN** | Nova aba (visível apenas para ADM 1/ADM 2) com o cadastro das contas liberadas, o nível e o estado de cada conta, os hostnames utilizados e as versões do programa |
| Níveis de conta | O acesso passa a ser definido pelo cadastro `Users.csv`: **ADM 1**, **ADM 2**, **ADM LOCAL**, **USER** e **USER_P** |
| Autor / Colaborador | O popup **Sobre** passou a exibir **Autor: Leandro.silvap** e a nova linha **Colaborador: Gustavos.azevedo e Luig.lourenco**. Todas as menções a "Machado_Scripts" dentro do programa foram trocadas por "Leandro.silvap" |

### Aba ADMIN — contas liberadas

O cadastro fica no arquivo de rede de contas liberadas (`Users.csv`; o caminho é
configurado em `src/main/core/contas.ts` e não é exibido na interface):

```
Usuário,nivel,estado da conta,Hostnames,Versão do Programa
leandro.silvap.adm,ADM 1,Ativa,HBD2-TISSSTI09,1.0.17
```

- Ao abrir o programa, a conta configurada nas **Credenciais** é lida (e cadastrada, se ainda
  não existir) junto com o hostname e a versão em uso — é assim que o ADM acompanha quem usa o
  programa e em qual versão.
- **Nível padrão**: login com `.adm` no nome ou integrante dos grupos do arquivo de rede
  de grupos do AD → `USER_P`; demais logins → `USER`.
  O `ADM 1` é definido no próprio cadastro.
- **Conta Inativa**: o programa avisa ("entre em contato com leandro.silvap@rededor.com.br pelo
  Teams") e é encerrado — a verificação acontece ao abrir, ao salvar as credenciais e a cada
  30 minutos.
- **Visualizar (Hostnames)**: mostra os computadores registrados para a conta.
- **Visualizar (Versão do Programa)**: tabela com hostname, versão e o botão
  **Forçar Atualização**, que fecha o Gerenciador TI no computador remoto e instala a versão
  mais recente publicada na pasta de versões da rede (ou, como reserva, na release do GitHub).

### Permissões por nível de conta

| Recurso | ADM 1 | ADM 2 | USER_P | ADM LOCAL | USER |
| --- | --- | --- | --- | --- | --- |
| Aba ADMIN (ver e gerenciar contas) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Alterar/desativar conta **ADM 1** | ✅ | ❌ | ❌ | ❌ | ❌ |
| Operações remotas (RustDesk, Scanner, Tasy) | ✅ | ✅ | ✅ | ❌ | ✅ |
| Gerenciar ADM Local | ✅ | ✅ | ✅ | ❌ | ❌ |
| Cadastrar/editar/excluir painéis na **Pasta Compartilhada** | ✅ | ✅ | ❌ | ❌ | ❌ |
| Cadastrar/editar/excluir painéis no **Diretório Local** | ✅ | ✅ | ✅ | ✅ | ✅ |
| Atualizar informações dos painéis | ✅ | ✅ | ✅ | ❌ | ✅ |
| Outlook | ✅ | ✅ | ✅ | ✅ | ✅ |

Além disso, foram corrigidos ícones que não apareciam (quadrado, copiar e servidor) por
caminhos SVG inválidos.

### Temas

- **Escuro** (padrão) — tema original.
- **Claro** — cores adaptadas para fundo branco, com contraste ajustado em tabelas,
  logs, selos, modais e cartões de estatísticas.

## Gerenciador RustDesk — instalação e desinstalação (1.0.17)

O módulo `src/main/core/rustdesk.ts` foi reescrito com base na implementação validada
em PowerShell (`TestesRustDesk.ps1`). O que mudou:

| Item | Comportamento |
| --- | --- |
| Leitura de estado | O `net use \\<host>\c$` é feito **antes** de ler o estado (sem isso o app não enxergava a versão instalada e pulava a desinstalação prévia) |
| Canais de execução | `schtasks` (SYSTEM) → **WMI/DCOM** → **WSMan** → `wmic /node:`. Destinos sem suporte a tarefas agendadas remotas são marcados e vão direto para o WMI |
| Log | `stdout`, `stderr` **e a mensagem de exceção** (ex.: *Acesso negado*); argumentos do `schtasks` com a senha mascarada; tarefa remota removida ao final |
| Estado consolidado | `IsInstalled`, `Version`, `ServiceExists`, `ExecutableExists`, `InstallType`, `ExecutablePath`, `InstallLocation`, `UninstallString`, `QuietUninstallString`, `ProductCode`, `MsiProductRegistryPresent`, `ExecutableRegistryPresent` |
| Desinstalação | Ordem obrigatória: **parar serviço** (`sc stop` + `taskkill` via canal alternativo) → **localizar a pasta** (registro → pai do executável → `Program Files\RustDesk`) → **procurar uninstaller** (`unins*.exe`, `uninstall*.exe`, `uninstaller*.exe`, `uninst.exe`, com argumentos Inno/NSIS) → **executar e confirmar** → 2ª etapa `msiexec /x {GUID}` quando o produto MSI continua no registro |
| Sem uninstaller | `UNINSTALLER_NOT_FOUND` + listagem da pasta no log, e cadeia de alternativas verificadas uma a uma: `msiexec /x {GUID}` → `RustDesk.exe --uninstall` (caminho real) → `wmic product ... call uninstall` → consulta ao registro |
| Instalação | Remoção prévia obrigatória (falha aborta com `PRE_UNINSTALL_FAILED`), instalador copiado preservando a extensão (`RustDesk.exe` / `RustDesk.msi`), comando por tipo e versão (`--silent-install`, `printer=0` a partir da 1.4.9; `msiexec /qn`, `INSTALLPRINTER=0` a partir da 1.3.9) |
| Validação final | A versão instalada é comparada com a esperada (tolerando `1.5.1+68`). Se divergir e houver outra versão presente, desinstala e tenta instalar de novo (1 retry) |
| Auto-update | `allow-auto-update = 'N'` gravado na seção `[options]` do `RustDesk2.toml`/`RustDesk.toml` (LocalService, NetworkService, ProgramData e perfis dos usuários), **preservando as demais chaves**, seguido do reinício do serviço |
| Cancelamento | O botão **Cancelar Operação** interrompe os loops de espera; as tarefas remotas são removidas ao final |

### Repositório de instaladores (rede)

Pasta raiz: o repositório de instaladores do RustDesk na pasta de programas da rede
(o caminho é configurado em `src/main/core/rustdesk.ts` e não é exibido na interface):

```
<repositorio-do-rustdesk>\
├── 1.5.3\
│   ├── rustdesk-1.5.3-x86_64.exe
│   └── rustdesk-1.5.3-x86_64.msi
├── 1.4.9\
│   ├── rustdesk-1.4.9-x86_64.exe
│   └── rustdesk-1.4.9-x86_64.msi
└── rustdesk-1.5.3-x86_64.exe   ← layout antigo (continua funcionando)
```

- O nome da subpasta é a **versão** (`1.5.3`); dentro dela, o instalador com o nome
  oficial (`rustdesk-<versão>-x86_64.exe` / `.msi`).
- O botão **Atualizar Versão do Rustdesk do Repositório** (Configurações) baixa a última
  release oficial do GitHub (EXE e MSI) para a pasta da versão e **mantém as versões
  anteriores** — assim é possível instalar versões antigas em máquinas que não podem
  fazer downgrade.
- A caixa de seleção da tela do RustDesk é preenchida com todas as versões encontradas
  e já vem com a **mais recente** selecionada.

 para a configuração e `IPC# Gerenciador TI — TypeScript + Electron + Vite

Recriação do Gerenciador de Rustdesk (Python/CustomTkinter) em **TypeScript**, com interface
moderna (React + Vite) empacotada como aplicativo Windows (Electron).

> **Observação:** o Electron é necessário porque o programa executa comandos do Windows
> (`ping`, `net use`, `schtasks`, `sc`, `arp`, `nbtstat`, `wmic`, PowerShell) que um site
> puro no navegador não consegue executar.

## Funcionalidades (paridade com o original)

| Módulo | Funções |
| --- | --- |
| **Gerenciador RustDesk** | Consultar usuários (C$), Verificar máquina, Configurar (TOML para todos os perfis + LocalService + senha + reinício do serviço), Instalar/Atualizar (repositório de rede), Desinstalar (MSI/x86/WMIC/Registro), Histórico e Logs |
| **Gerenciador de Painéis** | Cadastro de painéis por local/unidade (CSV na rede ou em diretório próprio), número de série, modelo do equipamento, dias ligado e acesso com 1 clique pelo RustDesk |
| **Credenciais** | Armazenamento criptografado (DPAPI/safeStorage), validação de logon de rede + permissão administrativa por grupos do AD (arquivo de rede com a lista de grupos), bloqueio de ADM local/domínio, alerta de senha expirada, revalidação a cada 30 min |
| **IP Scanner** | Varredura por Faixa de IP ou CIDR (60 threads), MAC/fabricante (ARP+OUI), hostname (DNS/NBT), RustDesk instalado/configurado/versão/atualização, Tasy Native instalado/versão/atualização, usuários, serial (WMIC), colunas configuráveis, cancelamento |
| **ADM Local** | Criar usuário ADM, alterar senha, excluir usuário + perfil, consultar status — via C$ + `schtasks` remoto como SYSTEM, console colorido e cancelamento |
| **Tasy Manager** | Verificar instalação/versão do Tasy Native, Instalar, Reinstalar, Desinstalar e Limpar Cache (`.heimdall\modules` + cache dos perfis) — via C$ + `schtasks` remoto como SYSTEM |
| **Outlook** | Envio de e-mail pelo Outlook clássico (COM), por SMTP, pelo Microsoft 365/Outlook Web (Graph API) ou abrindo o cliente padrão; padrões de mensagem (assunto + corpo) salvos em `.md` na pasta `Documentos\PadroesGerenciadorTI`; Para/Cc com histórico de e-mails, filtro e exclusão (`PARA-CC\para-cc.txt`) |
| **Auditoria** | `auditoria.log` e credenciais em `%APPDATA%/gerenciador-ti/` |

## Desenvolvimento

```bash
npm install
npm run dev        # abre o app com hot-reload
npm run typecheck  # verificação de tipos
```

## Gerar o .exe (instalador)

```bash
npm run dist            # instalador NSIS em release/<versao>/
npm run dist:portable   # .exe portátil (sem instalação)
```

- O instalador NSIS permite escolher a pasta, cria atalho na área de trabalho.
- O ícone está em `resources/icon.ico`.

## Atualização automática

**Ordem de consulta: pasta de rede primeiro, releases do GitHub como reserva.**

1. Gere a nova versão: `Gerar_EXE.bat`
2. Publique na rede: `Publicar_Versao.bat` (copia `Setup.exe`, `latest.yml` e `.blockmap`
   para a pasta de versões na rede — o caminho é configurado em
   `src/main/core/updater.ts` e não é exibido na interface)
3. Quem tiver uma versão antiga recebe, ao abrir o app, o aviso
   *"Nova versão disponível. Deseja atualizar agora?"*
   - **Sim, atualizar** → mostra a **barra de progresso da atualização**
     (percentual, MB transferidos, velocidade e tempo restante), baixa o instalador da
     rede em blocos, mostra as etapas *Preparando → Baixando instalador → Instalando →
     Concluído* e fecha o app quando o instalador (NSIS `/S`) assume
   - **Agora não** → continua na versão atual (pergunta de novo na próxima abertura)
   - Também é possível verificar manualmente pelo botão **Verificar se há atualizações**
     no rodapé da barra lateral (ícone de sincronização) ou pelo botão de revalidação
     no topo da tela

### Reserva: releases do GitHub

Quando a pasta de rede **não está acessível** (servidor fora do ar, computador sem
acesso à rede), o app procura a versão mais recente pela API do GitHub
(`LeandroMachado-Tec/Gerenciador_TI`) e baixa o instalador da release.

- A origem encontrada aparece no aviso de atualização (**pasta de rede** ou
  **GitHub (releases)**).
- Anexe o `latest.yml` (gerado junto com o instalador) à release do GitHub: é ele que
  traz o `sha512` do instalador. Com o `sha512` disponível, o instalador é conferido
  **antes** de ser executado — se a assinatura não bater, o arquivo é descartado e a
  atualização é abortada. Sem o `latest.yml`, o instalador é baixado por HTTPS, mas
  **sem** a conferência do hash.
- A mesma reserva vale para a aba **ADMIN** (botão **Forçar Atualização**): o
  instalador é baixado do GitHub para o computador do operador e copiado para a
  máquina de destino.

## Permissão administrativa (grupos do Active Directory)

A credencial é considerada administrativa quando o usuário pertence a **qualquer grupo**
listado no arquivo de rede com os grupos do AD. O caminho é configurado em
`src/main/core/adGroups.ts` e não é exibido na interface.

- O arquivo tem um grupo por linha (a primeira linha é o cabeçalho e é ignorada).
- A consulta ao AD usa `Get-ADGroupMember -Recursive` (grupos aninhados) e para na
  primeira correspondência; se o módulo `ActiveDirectory` não existir na máquina,
  há fallback via LDAP (`memberOf` transitivo).
- Login é comparado sem o domínio (`usuario`, `DOMINIO\usuario` e `usuario@dominio`
  são equivalentes, sem diferença de maiúsculas/minúsculas).
- Falhas de infraestrutura (pasta indisponível, CSV vazio, AD inacessível) retornam
  **validação inconclusiva** — o app nunca afirma "sem permissão" nesses casos.
- Cache curto de 5 minutos (grupos e membros) para não repetir a consulta ao AD.
- Logs: `[VALIDAÇÃO AD]`, `[MEMBERS CSV]`, `[GRUPO AD]`, `[PERMISSÃO ADM]`,
  `[ERRO GRUPO AD]`, `[VALIDAÇÃO INCONCLUSIVA]`.

## Tasy Manager

Aba disponível logo abaixo de **ADM Local**, portada do `TasyManager/main.py` (Python).

| Ação | Comportamento |
| --- | --- |
| **Verificar** | Localiza `\\<host>\c$\Program Files\Philips EMR\TasyNative\TasyNative.exe` e lê a versão (`FileVersion`) |
| **Instalar** | Copia o MSI do Tasy Native da pasta de programas da rede para `\\<host>\c$\Temp` e executa `msiexec /i C:\Temp\TasyNative.msi /qn /norestart` |
| **Reinstalar** | Desinstala, aguarda 15 s e instala novamente |
| **Desinstalar** | Executa rotina de remoção como SYSTEM (`Get-Package` + fallback no registro de desinstalação) e confirma pelo arquivo de retorno |
| **Limpar Cache** | Localiza os perfis com Tasy Native, encerra processos Tasy e remove `.heimdall\modules` e o restante do cache de cada perfil |

- Todas as operações remotas usam as credenciais administrativas armazenadas
  (🔑 clique na conta exibida no topo da tela) e são registradas na auditoria.
- Execução remota via `schtasks` (`/RU SYSTEM`), como no ADM Local.
- Console com logs em tempo real, barra de progresso e confirmações antes de
  desinstalar ou limpar o cache.
- Os cartões de informação mostram **Hostname**, **Status do Tasy Native**,
  **Versão Instalada** e **Caminho do Executável**.

## Outlook

Aba disponível logo abaixo de **Tasy Manager**, para envio de e-mail e reuso de mensagens.

### Como enviar

| Método | Como funciona |
| --- | --- |
| **Outlook clássico** | Usa o Outlook de mesa do usuário (2016/2019/2021/365 desktop, automação COM) — envia usando o perfil e as regras já configurados, sem digitar senha nenhuma |
| **Servidor SMTP** | Envio por servidor SMTP (host, porta, usuário, senha e SSL). A senha fica criptografada com DPAPI no perfil do app |
| **Microsoft 365 / Outlook Web** | Envio pela Graph API, com anexos, direto da mesma conta do Outlook Web — login por código de dispositivo, token criptografado com DPAPI |
| **Cliente de e-mail padrão** | Abre o Outlook (ou outro programa) com a mensagem já preenchida para revisão e envio manual |

- A aba detecta automaticamente se o Outlook está instalado (registro do Windows) e
  mostra versão e perfil encontrados.
- O **novo Outlook** (Microsoft Outlook for Windows) é detectado separadamente: ele não
  oferece automação COM, por isso o app oferece o envio pela Graph API e um atalho para
  defini-lo como programa de e-mail padrão do Windows.
- Destinatários aceitam `;` ou `,` como separador; há campos Para, Cc, Bcc, Assunto,
  corpo e anexos.
- O link do cliente de e-mail padrão é montado com os espaços em `%20` — os espaços e quebras
  de linha chegam corretos na mensagem (sem `+`).
- O cliente padrão **não transporta anexos**: ao enviar com anexos por esse método, o app
  oferece enviar pelo Outlook clássico ou lembra de configurar um servidor SMTP.

### Microsoft 365 / Outlook Web (Graph API)

- Método **gratuito** que envia pela Graph API (`https://graph.microsoft.com/v1.0/me/sendMail`),
  com anexos, usando a mesma conta do Outlook Web.
- Exige um aplicativo próprio do **Microsoft Entra ID** (criação gratuita, uma única vez):
  em `portal.azure.com` › **Microsoft Entra ID › App registrations › New registration**
  - *Supported account types*: **Accounts in any organizational directory and personal Microsoft accounts**
  - **Authentication › Allow public client flows** = Sim
  - Permissões delegadas: **Mail.Send**, **User.Read**, **offline_access**
  - Copie o **Application (client) ID** e cole no campo da aba Outlook.
- O login usa o **fluxo de código de dispositivo**: o app mostra um código, o usuário entra em
  `https://microsoft.com/devicelogin` e confirma — sem digitar senha no Gerenciador.
- Token e refresh token ficam criptografados com DPAPI em `%APPDATA%/gerenciador-ti/graph.bin`.

### Para e Cc com histórico de e-mails

- Os campos **Para** e **Cc** são caixas de combinação editáveis: é possível digitar
  livremente ou escolher um e-mail já usado (o botão com a seta abre a lista).
- A lista mostra **5 itens por vez** com rolagem, aceita **filtro** e cada item tem um
  **X** à direita para apagar aquele e-mail do histórico.
- Os e-mails usados ficam salvos em
  `C:\Users\<usuário>\Documents\PadroesGerenciadorTI\PARA-CC\para-cc.txt`
  (arquivo criado automaticamente, uma linha por e-mail no formato `PARA|email` / `CC|email`).

### Padrões de mensagem

- Ficam salvos em `C:\Users\<usuário>\Documents\PadroesGerenciadorTI` (um arquivo `.md`
  por padrão), **fora da pasta do aplicativo** — continuam existindo mesmo após
  desinstalar ou atualizar o Gerenciador TI.
- Formato do arquivo:

  ```markdown
  ---
  nome: Passagem de Plantão
  assunto: Passagem de Plantão — {data}
  ---

  Olá,

  Segue abaixo a passagem de plantão...
  ```

- Ao clicar no padrão aparecem as ações **Usar**, **Editar** e **Remover**.
- O "Usar" preenche assunto e corpo; no texto aceita `{data}`, `{hora}`, `{usuario}`
  e `{hostname}`, que são trocados pelos valores do momento.

## Gerenciador de Painéis

Aba logo abaixo do **Gerenciador RustDesk** para cadastro, consulta e acesso com 1 clique aos
painéis de atendimento (separados por local/unidade).

### Tela principal

- **Setor**: as opções do campo *Setor* vêm do arquivo de rede com a lista de setores
  (um setor por linha, com o cabeçalho `setor` na primeira). O caminho é configurado em
  `src/main/core/paineis.ts` e não é exibido na interface. Se o arquivo estiver
  indisponível, o app usa os setores já cadastrados nos painéis.
- **Local de Painéis**: `Diretório Local` (pasta escolhida no próprio computador) ou
  `Pasta Compartilhada` (caminho fixo da rede, definido em `src/main/core/paineis.ts`;
  nesta opção o caminho não é exibido nem editável).
- **Hostname/IP**, **Local** e **Setor**: os campos de Local e Setor são caixas de combinação
  com filtro (digitável e com as opções já usadas).
- **Nome do Painel**: nome livre exibido no título do card (quando vazio, mostra o hostname).
- Botões **Adicionar**, **Editar** e **Excluir** para o painel selecionado.
- Ao adicionar um painel o **local vira um botão** na lista de locais — cada local mostra a
  quantidade de painéis cadastrados.
- Filtros independentes: um para achar o **local** e outro para achar o **painel**
  (hostname, nome, setor ou série) dentro do local selecionado.
- O filtro de local aceita **vários locais ao mesmo tempo** (clique para marcar/desmarcar);
  o rodapé mostra quantos painéis estão visíveis no filtro (`X de Y painel(is)`).
- Duplicidade: o app bloqueia o cadastro de um painel cujo IP ou hostname já exista
  (inclusive variações como `10.149.1.145` × `HBD2-GLE0PPN02`).

### Atualização em lote das informações

O botão **Atualizar Informações dos Painéis** (no card *Locais e Painéis*):

- roda **em segundo plano** — o app continua funcionando durante a coleta;
- o **próprio botão** mostra o progresso (`Atualizando 3/13...`) e um link **Cancelar**;
- atualiza **somente os painéis visíveis no filtro atual**: sem filtro, todos os painéis do
  `paineis.csv`; com um ou mais locais marcados, apenas os desses locais (combinados com a
  busca por texto);
- o `paineis.csv` é gravado **uma única vez, no fim**, sempre com a lista completa — os
  painéis não coletados (cancelamento ou falha) mantêm os dados anteriores, nunca são apagados;
- ao final, a lista é recarregada automaticamente.

### Tela do painel

Ao clicar no painel são exibidos **Número de Série**, **Modelo do Equipamento**, **Endereço MAC** e
**Quantos dias está ligado** (dias desde o último boot, coletado por CIM/DCOM com as
credenciais salvas — quando a máquina está ligada há menos de 1 dia, o app mostra as
horas; menos de 1 hora, mostra os minutos), além do botão **Atualizar dados** (recoleta
série, modelo e tempo ligado sem refazer o cadastro) e do botão **Acessar com 1 clique**,
que executa:

Na tela do painel, o app também resolve e mostra o **Hostname** e o **IP** do
equipamento: se o painel foi cadastrado com IP, aparece o hostname (e vice-versa).
A resolução usa o DNS e, se não houver resposta, consulta a máquina via CIM/DCOM.

```powershell
$ip = (Resolve-DnsName -Name "Hostname" -Type A).IPAddress
& "C:\Program Files\RustDesk\rustdesk.exe" --connect $ip --password "@Reded0R"
```

Quando o cadastro usa um **IP**, ele é usado diretamente (sem resolução DNS).

### Reiniciar Equipamento

O botão **Reiniciar Equipamento** (na tela do painel, com confirmação) reinicia o
equipamento remotamente via CIM/DCOM: primeiro `Win32_OperatingSystem.Reboot` e, se o
método não estiver disponível, `Win32_Process.Create` com `shutdown.exe /r /t 0 /f`.
A tela mantém o registro do resultado (`REBOOT_ENVIADO` / `REBOOT_OK` / `REBOOT_FALHOU`).

### Arquivos gerados

Na pasta ativa (rede ou local) são criados dois CSV editáveis pelo Excel:

| Arquivo | Conteúdo |
| --- | --- |
| `locais.csv` | Um local por linha (vira um botão na tela) |
| `paineis.csv` | `Id;Hostname/IP;Local;Setor;Numero de Serie;Modelo do Equipamento;Dias Ligado;Horas Ligado;Atualizado em;Nome do Painel;Hostname;IP;MAC` |

As três últimas colunas (`Nome do Painel`, `Hostname`, `IP`) e a `MAC` foram acrescentadas
ao final, de forma retrocompatível: arquivos antigos (8, 9 ou 12 colunas) continuam
sendo lidos normalmente.

O caminho escolhido fica salvo em `%APPDATA%/gerenciador-ti/paineis.json` (no modo
compartilhado o caminho é fixo no código e não aparece na tela).

## Colunas do IP Scanner

As colunas exibidas na tabela são configuráveis em **IP Scanner > Configurações**.

- As colunas **Endereço IP** e **Hostname** já vêm habilitadas; as demais são desmarcadas
  por padrão e podem ser marcadas a qualquer momento (clicando na caixinha ou no texto).
- Ao iniciar a varredura, se **nenhuma** coluna estiver marcada o app pergunta se deseja
  usar todas; a varredura pode ser **cancelada** a qualquer momento (o processo é encerrado
  e uma nova varredura pode começar em seguida).

### Filtros e ordenação da tabela (v1.0.16)

Quando a varredura termina (100%), a tabela ganha uma barra de filtros:

- **Busca rápida**: um único campo pesquisa em **todas as colunas ativas** ao mesmo tempo
  (ex.: digitar parte de um endereço MAC, hostname, modelo ou número de série). A comparação
  ignora `:` `.` `-` e espaços, então `A8A1` encontra `A8:A1:59:D2:A5:39`.
- **Ordenação por coluna**: clicar no título de qualquer coluna ativa ordena a tabela —
  primeiro **crescente** (▲), depois **decrescente** (▼), e um terceiro clique remove a
  ordenação (↕). IP, tempo de resposta e usuários são ordenados numericamente.
- **Contador**: `Exibindo X de Y dispositivos` e indicação da coluna/direção da ordenação.
- Botão **Limpar filtros** para voltar à tabela completa.

| Coluna | Origem |
| --- | --- |
| Endereço IP, Hostname, MAC, Modelo, Status, Tempo de Resposta | Varredura (ping/ARP/DNS/NBT/WMIC) |
| Rustdesk Instalado, Configurado, Versão Rustdesk, **Atualização Disponível (Rustdesk)** | Leitura do C$ (IPC$) e do repositório de rede |
| **Tasy Instalado**, **Versão Tasy**, **Atualização Disponível (Tasy)** | Leitura de `Program Files\Philips EMR\TasyNative\TasyNative.exe` e do maior `TasyNative-*.msi` da rede |
| Usuários (C:), Número de Série | C$ e WMI |

- As novas colunas do Tasy já vêm habilitadas; podem ser desligadas a qualquer
  momento nas configurações da tela.
- "Atualização Disponível (Tasy)" compara a versão instalada com a versão mais
  recente encontrada na pasta de programas da rede (ex.: `Sim (5.8.0)`).

## Ajustes da versão 1.0.17

| Ajuste | Onde |
| --- | --- |
| Nome do aplicativo | **Gerenciador de TI** passou a **Gerenciador TI** (janela, barra lateral, popup *Sobre*, instalador e atalho) |
| **Verificar Atualizações do Gerenciador** saiu do modal **Configurações** | A verificação continua no botão **Verificar se há atualizações** do rodapé da barra lateral, agora com o novo ícone de sincronização |
| **Editar Credenciais** saiu do modal **Configurações** | O nome da conta exibida no topo da tela virou um botão clicável: clique nele para abrir **Atualizar Credenciais** |
| Botão **Cancelar** do IP Scanner centralizado | O ícone do botão ficou em posição fixa (à esquerda) e o texto **Iniciar Varredura / Cancelar / Cancelando...** permanece sempre centralizado, inclusive durante a varredura |
| Novo ícone de sincronização | Aplicado em **Verificar se há atualizações** (rodapé) e em **Revalidar usuário** (topo da tela) |
| Botão **Sobre** no rodapé da barra lateral | As informações fixas (versão, computador, usuário e copyright) saíram do rodapé e agora ficam no popup **Sobre**, no mesmo estilo do modal de Configurações |
| **Alterar Tema** em Configurações | Alterna entre **Escuro** e **Claro**. A escolha é salva em `preferencias.json` (na pasta de dados do app) e é restaurada ao abrir o programa |
| Ícone da tela do IP Scanner | Passou a ser o mesmo ícone usado na barra lateral (moldura de varredura) |
| Logs e Histórico com altura fixa | As caixas não crescem mais conforme o texto; apenas o conteúdo rola dentro delas |
| Escolha da versão do RustDesk | Caixa de seleção abaixo da senha com todas as versões do repositório de rede (padrão = versão mais recente). O instalador é sempre o **EXE** (`--silent-install`) — não há mais escolha entre EXE e MSI |
| Fallbacks de instalação | Se a tentativa padrão (EXE `--silent-install`) falhar, o app tenta automaticamente: EXE sem opções extras, assinatura Inno Setup (`/VERYSILENT`), NSIS (`/S`) e o **MSI** da mesma versão (`msiexec /qn`), removendo a instalação residual entre as tentativas |
| Painel **Informações da Máquina** | A consulta da versão/configuração volta a ser feita com o compartilhamento administrativo montado (antes a checagem de configuração rodava sem a sessão e sempre retornava "Não Configurado"); quando a coleta remota por script falha, o app procura o `rustdesk.exe` pelo próprio compartilhamento em vez de informar "Não encontrado"; sem credenciais o painel continua preenchendo hostname, IP, status, usuários e série |
| Senha nunca aparece no log | As mensagens de erro do SO (que ecoam a linha de comando com `/P`) passam por máscara: a senha administrativa é trocada por `******` em todos os logs |
| Botão Instalar/Atualizar/Desatualizar | O rótulo do botão muda conforme a versão instalada no destino: **Atualizar** quando a rede tem versão maior, **Instalar** quando é igual ou não há RustDesk, **Desatualizar** quando o destino está com versão maior |
| Botão **Cancelar Operação** | Cancela a instalação/desinstalação remota em andamento |
| Botão do Tasy com rótulo dinâmico | **Instalar / Atualizar / Desatualizar** conforme a versão do Tasy Native na rede |
| Sondagem automática do destino | Ao sair do campo **Hostname ou IP**, o app consulta a versão do RustDesk no destino e mostra o resultado logo abaixo do campo: **RustDesk instalado no destino - versão X**, **RustDesk não está instalado no destino**, **Sem acesso ao compartilhamento administrativo do destino** ou o aviso de **credenciais não informadas** (nenhuma consulta é feita sem usuário e senha) |
| Aba **ADMIN** | Nova aba (visível apenas para ADM 1/ADM 2) com o cadastro das contas liberadas, o nível e o estado de cada conta, os hostnames utilizados e as versões do programa |
| Níveis de conta | O acesso passa a ser definido pelo cadastro `Users.csv`: **ADM 1**, **ADM 2**, **ADM LOCAL**, **USER** e **USER_P** |
| Autor / Colaborador | O popup **Sobre** passou a exibir **Autor: Leandro.silvap** e a nova linha **Colaborador: Gustavos.azevedo e Luig.lourenco**. Todas as menções a "Machado_Scripts" dentro do programa foram trocadas por "Leandro.silvap" |

### Aba ADMIN — contas liberadas

O cadastro fica no arquivo de rede de contas liberadas (`Users.csv`; o caminho é
configurado em `src/main/core/contas.ts` e não é exibido na interface):

```
Usuário,nivel,estado da conta,Hostnames,Versão do Programa
leandro.silvap.adm,ADM 1,Ativa,HBD2-TISSSTI09,1.0.17
```

- Ao abrir o programa, a conta configurada nas **Credenciais** é lida (e cadastrada, se ainda
  não existir) junto com o hostname e a versão em uso — é assim que o ADM acompanha quem usa o
  programa e em qual versão.
- **Nível padrão**: login com `.adm` no nome ou integrante dos grupos do arquivo de rede
  de grupos do AD → `USER_P`; demais logins → `USER`.
  O `ADM 1` é definido no próprio cadastro.
- **Conta Inativa**: o programa avisa ("entre em contato com leandro.silvap@rededor.com.br pelo
  Teams") e é encerrado — a verificação acontece ao abrir, ao salvar as credenciais e a cada
  30 minutos.
- **Visualizar (Hostnames)**: mostra os computadores registrados para a conta.
- **Visualizar (Versão do Programa)**: tabela com hostname, versão e o botão
  **Forçar Atualização**, que fecha o Gerenciador TI no computador remoto e instala a versão
  mais recente publicada na pasta de versões da rede (ou, como reserva, na release do GitHub).

### Permissões por nível de conta

| Recurso | ADM 1 | ADM 2 | USER_P | ADM LOCAL | USER |
| --- | --- | --- | --- | --- | --- |
| Aba ADMIN (ver e gerenciar contas) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Alterar/desativar conta **ADM 1** | ✅ | ❌ | ❌ | ❌ | ❌ |
| Operações remotas (RustDesk, Scanner, Tasy) | ✅ | ✅ | ✅ | ❌ | ✅ |
| Gerenciar ADM Local | ✅ | ✅ | ✅ | ❌ | ❌ |
| Cadastrar/editar/excluir painéis na **Pasta Compartilhada** | ✅ | ✅ | ❌ | ❌ | ❌ |
| Cadastrar/editar/excluir painéis no **Diretório Local** | ✅ | ✅ | ✅ | ✅ | ✅ |
| Atualizar informações dos painéis | ✅ | ✅ | ✅ | ❌ | ✅ |
| Outlook | ✅ | ✅ | ✅ | ✅ | ✅ |

Além disso, foram corrigidos ícones que não apareciam (quadrado, copiar e servidor) por
caminhos SVG inválidos.

### Temas

- **Escuro** (padrão) — tema original.
- **Claro** — cores adaptadas para fundo branco, com contraste ajustado em tabelas,
  logs, selos, modais e cartões de estatísticas.

## Gerenciador RustDesk — instalação e desinstalação (1.0.17)

O módulo `src/main/core/rustdesk.ts` foi reescrito com base na implementação validada
em PowerShell (`TestesRustDesk.ps1`). O que mudou:

| Item | Comportamento |
| --- | --- |
| Leitura de estado | O `net use \\<host>\c$` é feito **antes** de ler o estado (sem isso o app não enxergava a versão instalada e pulava a desinstalação prévia) |
| Canais de execução | `schtasks` (SYSTEM) → **WMI/DCOM** → **WSMan** → `wmic /node:`. Destinos sem suporte a tarefas agendadas remotas são marcados e vão direto para o WMI |
| Log | `stdout`, `stderr` **e a mensagem de exceção** (ex.: *Acesso negado*); argumentos do `schtasks` com a senha mascarada; tarefa remota removida ao final |
| Estado consolidado | `IsInstalled`, `Version`, `ServiceExists`, `ExecutableExists`, `InstallType`, `ExecutablePath`, `InstallLocation`, `UninstallString`, `QuietUninstallString`, `ProductCode`, `MsiProductRegistryPresent`, `ExecutableRegistryPresent` |
| Desinstalação | Ordem obrigatória: **parar serviço** (`sc stop` + `taskkill` via canal alternativo) → **localizar a pasta** (registro → pai do executável → `Program Files\RustDesk`) → **procurar uninstaller** (`unins*.exe`, `uninstall*.exe`, `uninstaller*.exe`, `uninst.exe`, com argumentos Inno/NSIS) → **executar e confirmar** → 2ª etapa `msiexec /x {GUID}` quando o produto MSI continua no registro |
| Sem uninstaller | `UNINSTALLER_NOT_FOUND` + listagem da pasta no log, e cadeia de alternativas verificadas uma a uma: `msiexec /x {GUID}` → `RustDesk.exe --uninstall` (caminho real) → `wmic product ... call uninstall` → consulta ao registro |
| Instalação | Remoção prévia obrigatória (falha aborta com `PRE_UNINSTALL_FAILED`), instalador copiado preservando a extensão (`RustDesk.exe` / `RustDesk.msi`), comando por tipo e versão (`--silent-install`, `printer=0` a partir da 1.4.9; `msiexec /qn`, `INSTALLPRINTER=0` a partir da 1.3.9) |
| Validação final | A versão instalada é comparada com a esperada (tolerando `1.5.1+68`). Se divergir e houver outra versão presente, desinstala e tenta instalar de novo (1 retry) |
| Auto-update | `allow-auto-update = 'N'` gravado na seção `[options]` do `RustDesk2.toml`/`RustDesk.toml` (LocalService, NetworkService, ProgramData e perfis dos usuários), **preservando as demais chaves**, seguido do reinício do serviço |
| Cancelamento | O botão **Cancelar Operação** interrompe os loops de espera; as tarefas remotas são removidas ao final |

### Repositório de instaladores (rede)

Pasta raiz: o repositório de instaladores do RustDesk na pasta de programas da rede
(o caminho é configurado em `src/main/core/rustdesk.ts` e não é exibido na interface):

```
<repositorio-do-rustdesk>\
├── 1.5.3\
│   ├── rustdesk-1.5.3-x86_64.exe
│   └── rustdesk-1.5.3-x86_64.msi
├── 1.4.9\
│   ├── rustdesk-1.4.9-x86_64.exe
│   └── rustdesk-1.4.9-x86_64.msi
└── rustdesk-1.5.3-x86_64.exe   ← layout antigo (continua funcionando)
```

- O nome da subpasta é a **versão** (`1.5.3`); dentro dela, o instalador com o nome
  oficial (`rustdesk-<versão>-x86_64.exe` / `.msi`).
- O botão **Atualizar Versão do Rustdesk do Repositório** (Configurações) baixa a última
  release oficial do GitHub (EXE e MSI) para a pasta da versão e **mantém as versões
  anteriores** — assim é possível instalar versões antigas em máquinas que não podem
  fazer downgrade.
- A caixa de seleção da tela do RustDesk é preenchida com todas as versões encontradas
  e já vem com a **mais recente** selecionada.

 para
  os usuários).
- **Consultas em paralelo.** A listagem de usuários e o número de série rodam ao
  mesmo tempo, em vez de uma depois da outra.
- **Montagens simultâneas são unificadas.** Se a sondagem automática e a
  verificação forem disparadas juntas, as duas aguardam o mesmo login em vez de
  fazer dois logins concorrentes.

Medição real (destino `10.149.1.60`, credenciais administrativas):

| Etapa | Antes | Agora |
|---|---|---|
| Consulta do serviço RustDesk | 21.164 ms (`sc`) | 2.062 ms (CIM/DCOM) |
| Leitura da versão do `rustdesk.exe` | — | 1.248 ms |
| Login no compartilhamento | ~300 ms (x3 montagens) | ~300 ms (1 montagem) |
| Usuários + número de série | sequencial | 1.217 ms (em paralelo) |
| **Botão Verificar Máquina (total)** | **~40 s** | **~3 s** |

O painel *Informações da Máquina* continua mostrando os mesmos dados
(hostname, IP, status, RustDesk, configuração, versão, atualização disponível,
quantidade de usuários e número de série).

## Ajustes da versão 1.0.20

### Atualização com reserva no GitHub

A verificação de atualização passou a consultar **duas fontes**, nessa ordem:

1. **Pasta de rede** (preferencial) — o `latest.yml` publicado continua sendo a
   fonte principal, exatamente como antes.
2. **Releases do GitHub** (reserva) — quando a pasta de rede não responde, o app
   consulta a API do repositório `LeandroMachado-Tec/Gerenciador_TI`, escolhe a
   release mais recente (ignorando rascunhos) e baixa o instalador pela internet.

Detalhes:

- O aviso de atualização mostra a **origem** da versão: *pasta de rede* ou
  *GitHub (releases)*.
- O instalador é conferido pelo **sha512** publicado no `latest.yml` **antes** de ser
  executado. Se a assinatura não bater, o arquivo é descartado e a atualização é
  abortada — isso vale para as duas origens.
- Para a reserva do GitHub ter a conferência de hash, anexe o `latest.yml` à
  release (o mesmo arquivo gerado pelo `Publicar_Versao.bat`). Sem ele, o
  instalador é baixado por HTTPS, mas sem conferência de hash.
- A busca usa a *listagem* de releases (e não a rota `latest`), para continuar
  funcionando quando a release mais recente está marcada como pré-release.
- A aba **ADMIN** (**Forçar Atualização**) também usa a reserva: o instalador é
  baixado do GitHub para o computador do operador e copiado para a máquina de
  destino.

### electron-updater removido

O bloco do `electron-updater` (que apontava para um servidor de exemplo com
`autoDownload` ligado) foi removido do `src/main/index.ts`, junto com o `publish`
de exemplo do `package.json`. A atualização agora passa por um único caminho, com
progresso e verificação de integridade próprios.

### README sem caminhos de rede

Todos os caminhos explícitos de pasta de rede foram removidos deste documento:
agora são citados apenas o arquivo, a finalidade e o módulo do código onde a
configuração fica (o caminho real continua no código e nunca é exibido na
interface).

## Ajustes da versão 1.0.19

### Velocidade da busca de informações da máquina

A sondagem automática do RustDesk (campo **Hostname ou IP**) e o botão
**Verificar Máquina** ficaram bem mais rápidos. Antes, cada consulta subia uma
**tarefa agendada remota** (`schtasks`) no destino, com reserva em WMI/DCOM,
WSMan e `wmic`, e só então lia o resultado: de 4 segundos a mais de um minuto
por máquina.

Agora a consulta segue esta ordem:

1. **Leitura direta do executável** pelo compartilhamento administrativo
   (`\\host\c$\Program Files\RustDesk\RustDesk.exe`): o `FileVersion` do
   arquivo é lido em poucos milissegundos.
2. **Coleta completa** (registro, serviço, instalador) somente quando o
   executável não está nos caminhos padrão, isto é, quando o RustDesk foi
   instalado em uma pasta personalizada.

Outras otimizações:

- A sessão do compartilhamento já montada é **reaproveitada** por até 5 minutos,
  evitando refazer o `net use` a cada consulta.
- O arquivo de resultado da coleta remota é lido **antes** da espera, com
  intervalos de 250 ms (antes havia 1 s de espera fixa antes da primeira leitura).
- A consulta do serviço (`sc \\host query rustdesk`) roda **em paralelo** com a
  leitura do arquivo de estado.

### Tempo ligado não é mais apagado quando a coleta falha

Quando a coleta do equipamento falha parcialmente, os valores anteriores de
**dias ligado** e **horas ligado** são mantidos. O tempo ligado só é
sobrescrito quando o dado foi realmente obtido no destino (`LastBootUpTime`
disponível). Vale tanto na atualização em lote quanto no botão **Atualizar
informações** do painel.

## Estrutura

```
app-ts/
├── electron.vite.config.ts      # Vite (main + preload + renderer)
├── resources/icon.ico
└── src/
    ├── shared/                  # tipos, constantes, geração de .bat (compartilhado)
    ├── main/                    # processo Electron (Node) — toda a lógica Windows
    │   ├── index.ts             # janela + atualização automática
    │   ├── ipc.ts               # canais IPC
    │   └── core/                # exec oculto, credenciais, rede, rustdesk, scanner, adm, tasy, outlook
    └── renderer/                # interface React (dark theme)
        └── src/
            ├── App.tsx          # layout, navegação, credenciais, modais
            └── pages/           # RustDesk, Paineis, IP Scanner, ADM Local, Tasy Manager, Outlook
```
