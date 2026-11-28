# Nimbo Downloader para PS5

[English](README.md) · **Português (Brasil)**

App nativo para PS5 desbloqueado que baixa da sua nuvem (**TorBox, Real-Debrid, AllDebrid e Premiumize**) direto para o SSD interno, USB ou armazenamento estendido. Ele extrai os arquivos, organiza o que foi baixado e mostra o que está ocupando espaço. Você usa pelo controle, na TV, ou pelo celular.

![Painel](docs/screens/pt-BR/home.jpg)

## O que ele faz

| | |
|---|---|
| **Nuvem** | Junta TorBox, Real-Debrid, AllDebrid e Premiumize numa lista só, com busca (inclusive pelo nome dos arquivos), filtros com a contagem de itens e ordenação. Cada linha mostra o título limpo, o tipo, o tamanho, o número de arquivos e uma situação (Pronto, Na fila, Baixado ou quanto o serviço já baixou). Um painel à direita acompanha o cursor com a capa grande, o nome original da release e o que cada botão faz. Baixa só os arquivos marcados e pode apagar da nuvem depois. A lista carrega mais itens sozinha ao chegar no fim. |
| **Login por QR code** | TorBox, Real-Debrid e AllDebrid conectam apontando o celular para a TV. Premiumize usa a chave da API, digitada no PS5 ou colada pelo celular. |
| **Downloads** | Várias conexões por arquivo, retomada, fila salva, limite de velocidade, painel com as etapas (baixar › extrair › pronto) e a atual em destaque e "baixar quando ficar pronto" na nuvem. Cancelar apaga o pedaço baixado e a pasta que ficou vazia. O Painel destaca o próximo item pronto na nuvem (um aperto em Baixar e começa), numera a fila, avisa falhas e quando a fila não cabe no disco. As capas mostram o título limpo da release, o tipo (jogo, série, filme, compactado, música) e etiquetas como ID do jogo, versão, temporada e resolução. |
| **Extração** | ZIP (com senha), 7z, RAR e RAR5, inclusive em várias partes. Por padrão baixa no SSD interno e extrai no HD externo (o primeiro disco estendido ou USB, numa pasta `Nimbo`; sem nenhum conectado, extrai junto do download). Compactado dentro de compactado (releases de cena que trazem outro conjunto `.rar` + `.r00`) também é extraído, até duas camadas. Dá para escolher outra pasta, apagar o compactado (a pasta vazia que o download criou vai junto) e escolher como os arquivos ficam: como vieram, sem subpastas ou **só os PKGs** (deixa só os `.pkg` soltos na pasta e apaga o resto do que foi extraído; o que já estava na pasta nunca é tocado). Senhas de arquivos salvas podem ser adicionadas, editadas e apagadas. |
| **Instalar PKG** | Instala `.pkg` (PS4 e PS5, inclusive os formatos mais novos de pacote do PS5 e fake PKG quando o kernel aceita) sem sair do app: Triângulo num `.pkg` em Arquivos › Instalar, ou marque vários com Quadrado e instale todos de uma vez (o filtro **Só .pkg** em Arquivos lista todos os pacotes da pasta e das subpastas), ou ligue "Instalar ao terminar" na janela de download para baixar, extrair e instalar de uma vez. A instalação segue em segundo plano com o Nimbo fechado: a lista inteira vai de uma vez para o instalador, e reabrir o app retoma o acompanhamento em vez de instalar de novo. Vários pacotes são instalados na ordem certa: primeiro o jogo, depois as atualizações e por último os DLCs (atualização ou DLC sem o jogo desiste depois de 60 segundos em vez de travar a fila). O andamento aparece em Downloads; se falhar, o motivo e o código de erro do console aparecem ao lado. Precisa de um carregador de payloads na porta 9021 (etaHEN, ou o elfldr que o onionHEN usa). |
| **Arquivos** | Um trilho à esquerda lista SSD, USB e estendido com o espaço livre, mais atalhos para as pastas de download e de extração. Linhas de largura total com nome, nome do jogo (para arquivos como `PPSA07784.ffpfsc`), data e tamanho, filtros sempre à vista (Só .pkg com subpastas, pastas, compactados, vídeos, pacotes) e um painel à direita com o arquivo em foco e o que cada botão faz. Quadrado marca vários arquivos e pastas; o Triângulo abre as ações (instalar, extrair, mover, copiar, apagar, renomear, tirar arquivos das pastas). |
| **Armazenamento** | Uso por tipo, maiores pastas e arquivos (com nome do jogo e data), sugestões de limpeza e, para cada jogo instalado, versão, data de instalação e tamanho do jogo, da atualização e das DLCs. Apagar roda em segundo plano, sem travar a tela. |
| **Celular** | Página na mesma rede, sem senha (dá para ligar um PIN em Ajustes), para ver a fila, colar links (magnet, hoster, direto) em qualquer serviço conectado e baixar da nuvem. Abas embaixo, no alcance do polegar, e o download ativo em destaque. |
| **Registro** | O app guarda um registro de downloads, extrações, instalações e erros (`/data/nimbo-settings/nimbo.log`, na hora local do console), que também dá para ler de um computador na mesma rede com `tools/nimbolog.sh <IP do PS5>`, para ajudar a achar problemas. |
| **Idiomas** | Português (Brasil), English, Español, Français, Deutsch e Italiano, inclusive na página do celular. Segue o idioma do PS5 na primeira vez. |
| **Atualizações** | Procura novas Releases deste repositório a cada 6 h e avisa quando há versão nova (faixa no topo e notificação do PS5); você atualiza em **Sobre** quando quiser. Ligue **Atualizar sozinho** para instalar sozinho quando não há downloads rodando. Mostra o andamento enquanto instala e mostra as novidades de cada versão em **Sobre › O que há de novo**. |
| **Cópia de segurança dos ajustes** | Logins, ajustes e fila também ficam em `/data/nimbo-settings`, e voltam se você excluir o app pelo menu do PS5 e instalar de novo. |
| **Luz do controle** | Mostra o estado da fila: âmbar baixando, roxo extraindo ou copiando, verde quando termina e vermelho se algo falhar. |
| **Clima** | Música lo-fi (CC0) e sons da interface, com volume e opção de desligar. Painéis translúcidos sobre um céu com nuvens, e fundo próprio na tela inicial do PS5. |

<p>
<img src="docs/screens/pt-BR/cloud.jpg" width="49%"> <img src="docs/screens/pt-BR/files.jpg" width="49%">
<img src="docs/screens/pt-BR/storage.jpg" width="49%"> <img src="docs/screens/pt-BR/about.jpg" width="49%">
</p>

## Requisitos

- PS5 desbloqueado com **etaHEN** e **ShadowMount+**. Testado no firmware 12.40.
- Para instalar PKG pelo app: um carregador de payloads na porta 9021 (o etaHEN tem; com onionHEN, o elfldr que ele já exige) e, para fake PKG, um kernel que aceite (kstuff).
- Conta em pelo menos um serviço (TorBox, Real-Debrid, AllDebrid ou Premiumize), só para a aba Nuvem. Arquivos, Armazenamento e links diretos funcionam sem conta.

## Instalar

1. Baixe o `NimboDownloader-PS5-vX.Y.Z.zip` em [Releases](../../releases).
2. Copie a pasta `PPSA48921` inteira para `/data/homebrew/` no PS5. O jeito mais fácil é pelo FTP do etaHEN (porta 1337), com FileZilla ou um app de FTP no celular.
3. Espere o ShadowMount+ registrar o app: o ícone aparece na tela inicial. Se não aparecer, reinicie o PS5 e rode o etaHEN de novo.
4. Abra o Nimbo e conecte seu serviço em **Ajustes › Serviços de nuvem**.

**Atualizar:** o app avisa quando há versão nova; vá em **Sobre › Atualizar**. Na 2.3.3, uma pasta de download fora do SSD interno volta uma vez para `/data/Nimbo` (escolha outra em Ajustes se quiser). Para instalar sozinho, ligue **Sobre › Atualizar sozinho** (desligado por padrão desde a 2.3.1). Depois, feche e abra o app. Para atualizar à mão, substitua a pasta `PPSA48921` pelo FTP; não precisa excluir o app pelo menu do PS5.

> **Atualizando da 2.2.6 ou anterior?** Se aparecer "no such file or directory", feche e abra o app e atualize de novo. Acontecia quando a atualização automática e o botão Atualizar rodavam juntos; corrigido na 2.2.7.

> **Vindo da 2.2.2 ou anterior?** Instale a 2.2.3 à mão uma vez: as versões antigas procuram atualização no endereço antigo do repositório. Da 2.2.3 em diante, a atualização automática funciona.

## Controles

| Botão | Ação |
|---|---|
| ✕ | Selecionar |
| ○ | Voltar / fechar · pasta acima (Arquivos) |
| △ | Atualizar a nuvem · filtrar ou abrir ações da seleção (Arquivos) · ação principal da janela aberta (Baixar, Usar esta pasta, Adicionar senha) |
| □ | Buscar (Nuvem) · selecionar vários (Arquivos) · ação secundária da janela (Nova pasta, Marcar todos) |
| L1 / R1 | Trocar de aba |

O touchpad fica desligado, para não mover o cursor sem querer.

## Estrutura

```
nimbo/            app V2 (PS5 React): index.jsx, src/, assets/, sce_sys/
  src/engine.js   fila de downloads, extração e cópias
  src/torbox.js   API do TorBox
  src/debrid/     Real-Debrid, AllDebrid, Premiumize e a interface comum dos serviços
  src/i18n.js     idiomas (traduções em src/i18n/strings.js, geradas de tools/i18n.tsv)
  src/music.jsx   música de fundo (assets/music: a faixa CC0 em trechos WAV)
  src/update.js   atualização pelo GitHub
  src/phone.js    servidor e página do celular
tools/            geradores de arte (make_art, make_keyart, make_dds) e i18n.py (traduções)
src/, web/        V1 (payload ELF + interface no navegador)
docs/             LEIA-ME e prints
```

## Compilar

O app é feito com **[PS5 React](https://github.com/JVK3R/ps5-react)** (React sobre QuickJS, renderização nativa em 1080p). No Windows, use o WSL 2 com Ubuntu e clone o SDK dentro do Linux (`~/`), não em `/mnt/c`.

```bash
# dentro do PS5 React
CC=clang CXX=clang++ python3 tools/cli.py preview --app-dir /caminho/nimbo-ps5/nimbo   # prévia no PC
CC=clang CXX=clang++ python3 tools/cli.py build   --app-dir /caminho/nimbo-ps5/nimbo   # gera dist/PPSA48921
```

A arte é gerada pelos scripts em `tools/`. A tela inicial do PS5 usa `sce_sys/pic0.dds` (3840×2160, BC7), criado por `tools/make_dds.py`.

**Traduções:** edite `tools/i18n.tsv` (o texto em português é a chave) e rode `python3 tools/i18n.py build`, que gera `nimbo/src/i18n/strings.js` e avisa o que faltar.

**Publicar uma versão:** troque `APP_VERSION` em `nimbo/src/update.js` e `version` em `nimbo/app.json`, compile e crie uma Release com a tag `vX.Y.Z` e o zip anexado. O nome do zip precisa conter "PS5" e a pasta `PPSA48921` dentro dele, porque é isso que o app procura para se atualizar.

## Versão 1 (legado)

A primeira versão era um payload ELF (`nimbo-ps5.elf`), rodado pelo PS5 Payload Manager, com a interface aberta no navegador do PS5. O código continua em `src/` e `web/`. Para compilar: `./scripts/build-deps-ps5.sh && make ps5 && ./scripts/package.sh` (SDK em `/opt/ps5-payload-sdk`).

## Aviso legal

O Nimbo Downloader é um **gerenciador de downloads e de arquivos**. Ele não fornece, hospeda, indexa nem indica nenhum conteúdo. Ele só transfere arquivos que o próprio usuário guardou na conta dele em um serviço de terceiros, ou links que o próprio usuário informou.

- O app **não foi criado para pirataria** nem para contornar proteção de direitos autorais, e o autor não apoia esse uso. A finalidade é baixar e organizar conteúdo que você tem o direito de usar: seus backups, homebrew, software livre, mídia de domínio público ou conteúdo adquirido legalmente.
- **A responsabilidade pelo que é baixado é exclusivamente do usuário.** Cabe a ele cumprir as leis do seu país e os termos de uso dos serviços que usa (TorBox, Real-Debrid, AllDebrid, Premiumize e outros).
- Desbloquear o console pode violar os termos de uso do fabricante, anular a garantia e trazer riscos ao aparelho. Faça isso por sua conta e risco.
- Projeto pessoal e independente, **sem vínculo** com Sony Interactive Entertainment, PlayStation, TorBox, Real-Debrid, AllDebrid, Premiumize ou qualquer serviço citado. Marcas citadas pertencem aos seus donos.
- O software é fornecido **"como está", sem garantias**, nos termos da licença GPLv3. O autor não responde por perda de dados, danos ao console ou mau uso.

## Créditos e licenças

O Nimbo é GPLv3. Tudo o que vem de terceiros tem licença que permite usar e redistribuir, e está listado em **[CREDITS.md](CREDITS.md)**:

- **Música:** “Chill lofi inspired”, de omfgdude ([OpenGameArt](https://opengameart.org/content/chill-lofi-inspired)), **CC0** (domínio público: uso livre, inclusive comercial, sem exigir crédito).
- **Sons da interface:** Google Material Design sound resources, **CC BY 4.0** (crédito no app e no CREDITS.md).
- **Fonte:** Nunito, **SIL OFL 1.1**.
- **Framework:** PS5 React, de half144 e colaboradores (hoje continuado em https://github.com/JVK3R/ps5-react), GPLv3.
- **qrcode-generator** (MIT). A V1 usa cJSON, curl, mbedTLS, libarchive, zlib e xz.

Os créditos também aparecem no app, na aba **Sobre**.
