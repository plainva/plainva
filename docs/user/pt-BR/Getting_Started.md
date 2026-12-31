# Primeiros Passos

Última revisão: 2026-12-31

Esta página leva você da instalação ao primeiro trabalho de verdade: abrir ou criar um vault, conhecer a interface e entender os três modos do editor.

**Pacote da comunidade para Arch Linux:** [plainva no AUR](https://aur.archlinux.org/packages/plainva) é mantido de forma independente. Confira o PKGBUILD antes de compilar; o projeto Plainva não verifica essas compilações da comunidade. O aplicativo continua sob a licença AGPL-3.0-only.

## Requisitos do sistema

O Plainva desenha sua janela com o motor web do sistema — é o motor, não o processador, que define o mínimo:

- **Windows** 10 ou mais recente com o runtime WebView2 (o Windows 11 já o inclui; no 10, o instalador o adiciona)
- **macOS 13.3 (Ventura)** ou mais recente, Apple Silicon ou Intel
- **Linux** com WebKitGTK 2.40 ou mais recente (verifique com `pkg-config --modversion webkit2gtk-4.1`)

O limite do motor é o **Safari 16.4**, e no macOS é a versão do sistema que decide isso: um app desenha sua janela com a WebView do sistema, que chega junto com as atualizações do macOS, e não com o Safari. Em um Mac que a Apple não atualiza mais, o Safari pode, portanto, ser muito mais novo do que o motor que qualquer outro app recebe — o Monterey fica travado no Safari 15.6.1, por mais atualizado que esteja o seu Safari. O Ventura alcançou a versão 16.4 na 13.3, e é aí que fica o limite mínimo; instalar um Safari mais recente não o move.

Em um sistema abaixo desse mínimo, o Plainva avisa na inicialização em vez de abrir uma janela em branco.

**Linux: qual arquivo escolher.** No Fedora, no openSUSE e em outras distribuições baseadas em RPM, instale o `.rpm`; no Debian e no Ubuntu, o `.deb` — ambos usam as bibliotecas WebKitGTK, Mesa e Wayland do seu sistema. O `.AppImage` é a alternativa para distribuições sem pacote: ele traz cópias próprias de algumas bibliotecas, e em um sistema muito novo (Mesa 25 ou mais recente) elas podem entrar em conflito com a pilha gráfica do sistema. Os AppImages criados depois da 0.8.0 contornam isso na inicialização; se uma janela ainda assim ficar em branco, inicie-o em um terminal e leia a mensagem — `EGL_BAD_PARAMETER` aponta exatamente para isso, e o `.rpm` ou o `.deb` é a forma de contornar. Uma janela em branco em uma placa NVIDIA é outra questão: tente `WEBKIT_DISABLE_DMABUF_RENDERER=1 ./Plainva*.AppImage` (uma configuração do WebKitGTK; veja as [notas do Tauri sobre gráficos no Linux](https://v2.tauri.app/develop/debug/linux-graphics/)).

## O que é um vault?

Um vault é uma pasta comum no seu computador que guarda suas notas em Markdown. O Plainva adiciona uma subpasta oculta `.plainva/` para o índice de busca e as configurações — suas notas em si continuam sendo arquivos `.md` intocados. Você pode ter vários vaults (por exemplo, "Pessoal" e "Trabalho") e alternar entre eles.

## Abrir ou criar um vault

Na **primeiríssima** inicialização — antes de você ter aberto um vault alguma vez — o Plainva mostra uma única vez **Bem-vindo ao Plainva**. A ação principal é **Experimentar com o tour**: um clique cria o vault do tour do Plainva numa pasta nova dos seus Documentos e o abre; o cartão **Vault do tour** informa antes qual pasta será. Se esse nome já existir, o tour vai para uma pasta ao lado, e uma mensagem a informa. Ao lado, **Abrir uma pasta existente** abre uma pasta que já contém notas, por exemplo um vault do Obsidian. Abaixo, **Novo vault vazio** e **Importar do Notion, Evernote, Obsidian …** levam aos outros dois caminhos. Se o tour não puder ser criado ali – por exemplo, porque o macOS não permite o acesso aos seus Documentos –, as boas-vindas avisam e oferecem **Escolher outro lugar**. Abaixo, plainva.com e o **Guia do usuário** contam mais. **Depois** ou o ✕ fecham as boas-vindas e deixam você na tela de boas-vindas normal; ela não volta, a menos que você a peça de novo em **Configurações → Inicialização e comportamento → Tela de boas-vindas**. Enquanto um vault estiver vazio, a área vazia do editor mostra um único convite: **Escreva sua primeira nota**, com o botão **Nova nota**. Se um vault sincronizado com a nuvem ainda estiver vazio aqui, ela mostra no lugar **Seu vault está carregando** até a primeira sincronização após abri-lo terminar. Se essa sincronização falhar, o vault mostra o que tem e o status da sincronização diz por quê; o aviso não volta até você abrir o vault de novo. Se a criação do tour falhar, o Plainva remove o que gravou e que ainda está como ele gravou; um arquivo alterado nesse meio-tempo fica. Uma nova tentativa cria o tour por inteiro – na mesma pasta, mesmo que nem tudo tenha podido ser removido, e numa pasta ao lado se um arquivo ali foi alterado.

Depois de uma atualização, o mesmo lugar mostra o que mudou: a maior novidade dessa versão com um título próprio, e o restante em uma linha cada. Isso aparece uma vez por versão — você pode chamá-lo novamente a qualquer momento em **Configurações → Inicialização e comportamento → Mostrar destaques da versão novamente**.

Ao iniciar, a tela de boas-vindas recebe você:

- **Abrir vault** — o Plainva primeiro pergunta **"Onde está seu vault?"**: **Pasta local** abre uma pasta existente com arquivos Markdown neste computador (vaults do Obsidian funcionam prontamente); **Vault on-line** sincroniza um vault existente da nuvem para uma pasta local — em todos os provedores pelo mesmo assistente de **Contas na nuvem**: escolher o bloco do provedor com busca, **Login**, escolher a pasta na nuvem (**Escolher pasta…**) e por fim **Escolher pasta local e abrir**; veja [Configurar Sincronização](Sync_Setup.md).
- **Novo vault** — a primeira pergunta é **"Onde seu vault deve ficar?"** (**Neste computador** ou **Em um serviço on-line**), depois você escolhe a estrutura inicial: comece vazio ou a partir de uma estrutura de pastas pronta; ambos são ajustáveis a qualquer momento. O **Vault vazio** contém apenas uma visão geral em `index.md`. Os modelos disponíveis são **Tour do Plainva**, **PARA**, **Zettelkasten**, **ACE (Linking Your Thinking)**, **Johnny.Decimal**, **GTD**, **Journal** e **Projeto** — cada um cria pastas, uma nota de boas-vindas com um guia rápido e visões gerais em `index.md` mantidas automaticamente no [formato OKF](OKF.md) (os nomes de pastas e arquivos seguem o idioma do app). O modelo **Tour do Plainva** é o ponto de partida recomendado: ele preenche dez pastas e sete bancos de dados com exemplos, assim você vê cada visualização em ação uma vez — mural, calendário, galeria, quadro, grafo, linha do tempo, tabela e a visualização em árvore com subitens — além de modelos de nota, regras de pasta e um guia rápido de Markdown. Nada aqui é precioso: exclua o que não precisar e renomeie o resto. O modelo **Journal** também configura as opções de notas diárias do vault. Os modelos **Tour do Plainva**, **PARA**, **GTD**, **Zettelkasten**, **Journal** e **Projeto** também trazem [bancos de dados](Databases_Base.md) já vinculados, com modelos de nota correspondentes — por exemplo, projetos com um quadro de status e um link para a área, ou tarefas que apontam para o seu projeto. O modelo **Projeto** mostra as ferramentas de projeto em ação: quatro bancos de dados conectados, uma coluna que conta as tarefas em aberto de um projeto, um rodapé que soma o esforço planejado, dependências entre tarefas e marcos que aparecem como um losango na linha do tempo. No caminho on-line, segue o mesmo assistente: escolha o provedor, faça o login, escolha a pasta na nuvem ou crie uma nova com **Nova pasta**, escolha a pasta local — a estrutura escolhida é criada na pasta local e enviada para a nuvem pela primeira sincronização.

**Vaults recentes** lista tudo o que você já abriu antes. **Remover da lista** remove uma entrada apenas do Plainva — os arquivos permanecem no disco. Ative **Abrir automaticamente o último vault ao iniciar** para pular a tela de boas-vindas no futuro. Ao remover, o Plainva pergunta se você também quer esquecer todos os dados do aplicativo do vault (índice de busca, configurações, layout da janela, credenciais de sincronização, calendário e caixas de correio; backups ZIP automáticos apenas pela caixa extra) — sua pasta do vault permanece intacta em qualquer caso.

## Plainva Tour · Visão geral

Comece com um exercício pequeno ou abra um banco diretamente. As cinco primeiras etapas mostram o uso diário; o restante é opcional. Reserve cerca de 10–15 minutos para conhecer o espaço e quanto tempo quiser para experimentar. Os exemplos são fictícios e podem ser alterados.

**Abrir:** `Passeio/01 Escrever e conectar.md`

1. Escrever e conectar
2. De nota a tarefa
3. Planejar um projeto
4. Encontrar e organizar
5. Organizar um dia
6. Revisar uma nota
7. Comparar versões
8. Descobrir o que ajuda
9. Contas, dispositivos e importação
10. Compartilhar e automatizar

O pacote fictício contém exatamente duas notas com a tag tour-import e nenhuma apagada. O relatório deve indicar duas notas importadas. Para desfazer, apague somente a nova subpasta.

Espaços criptografados e compartilhamento são experimentais: precisam de identidades, chaves e serviço conectado. Explore papéis, convites e publicações com dados de teste separados. Scripts e automações exigem configuração e permissões conscientes. O modelo não executa scripts, contata serviços nem simula acessos.

Versão dos dados: 2026-09-11. As datas correspondem à criação deste Vault. Atualizações de modelos valem somente para novos Vaults futuros; este nunca é alterado ou complementado por um modelo.

Escolha uma pasta local nova e vazia e, para criar online, uma pasta de nuvem vazia. Vaults existentes abrem sem aplicar modelos. Remover arquivos ou trocar de dispositivo nunca permite aplicar uma atualização de modelo a eles.

## A interface

- **Barra lateral esquerda** — três visualizações: **Arquivos** (a árvore de arquivos), **Tags** (todas as `#tags` do vault) e **Bancos de dados** (cada `.base` do vault, agrupado por pasta — clique para abrir); **Abertos recentemente** e **Favoritos** são seções acima do seletor de visualizações, então permanecem visíveis nas três visualizações. Bem no topo fica o campo de busca, com um **+** ao lado para Nova nota, Nova pasta, Nova base e Nota diária. O texto de exemplo do campo de busca indica o que está sendo buscado, e as abas mostram seus nomes enquanto o painel for largo o suficiente — à medida que ele se estreita, primeiro só a aba ativa mantém o nome, e depois só os ícones permanecem. Embaixo: o seletor de vault, **Nota diária** e **Configurações**. O botão de seta dupla ao lado das três visualizações recolhe ou expande todas as pastas de uma vez, e **Mostrar na árvore de arquivos** no menu ⋮ do editor mostra a nota aberta diretamente na árvore. Na visualização **Arquivos**, um cabeçalho mostra o nome e o ícone do vault atual.
- **Ordenar** — o botão ao lado do campo de busca ordena a árvore de arquivos por **Título**, **Última alteração** ou **Criação**; escolher a mesma opção de novo inverte a direção. Subpastas e o `index.md` de uma pasta ficam sempre na frente; a escolha é lembrada neste dispositivo. Enquanto uma busca está ativa, o mesmo botão ordena os resultados: **Relevância**, **Última alteração**, **Título** ou **Caminho**.
- **Barra de título** — suas abas abertas. As abas podem ser reordenadas arrastando e movidas entre painéis do editor.
- **Área do editor** — onde você lê e escreve. Pelo menu da aba (**Dividir à direita** / **Dividir abaixo**) ou pelos atalhos `Ctrl+Alt+V` / `Ctrl+Alt+S` você divide o editor em dois painéis, por exemplo uma nota ao lado de um banco de dados.
- **Outras janelas** — uma nota em sua própria janela mostra à direita a mesma barra lateral de contexto (estrutura, grafo, bancos de dados, backlinks, propriedades; o calendário fica na janela principal), recolhível pela barra de título. O menu **⋮** do editor faz ali o mesmo que na janela principal: **Histórico de versões…** e a resolução de conflitos abrem na janela da nota, **Mostrar na árvore de arquivos** traz para frente a janela com a árvore de arquivos e seleciona o arquivo, e clicar com o botão direito em uma aba oferece o mesmo menu da aba (sem **Abrir em nova janela** — a aba já está em uma).
- **Barra lateral direita** — sete seções, reordenáveis por arrastar: **Calendário** (notas diárias), **Diário** (as entradas de diário do dia), **Estrutura** (títulos da nota ativa), **Grafo** (a vizinhança da nota), **Bancos de dados** (os bancos de dados aos quais a nota pertence), **Backlinks** (quem faz link para cá) e **Propriedades** (o frontmatter da nota). Em **Configurações → Vault → Barras e áreas** você as mostra, oculta e reordena.
- **Barra de status** — contagem de palavras/caracteres, status de sincronização (Local/Online/Offline) e status de salvamento (**Salvando...** / **Salvo**). Se um salvamento falhar, o status mostra **Não salvo — tentando de novo** e o Plainva tenta de novo sozinho após um segundo, depois em intervalos crescentes de até 30 segundos; digitar ou `Ctrl+S` tenta na hora. Se após cerca de cinco minutos não der certo, ele para, mostra **Falha ao salvar!** e o motivo ao passar o ponteiro; a próxima tentativa vem quando você digitar, salvar ou voltar à janela. Depois de um conflito, ou com um arquivo que sumiu ou não é mais texto, ele mostra **Falha ao salvar!** na hora e espera por você. Seu texto fica no editor o tempo todo. Se você mudar para outra nota ou fechar a aba enquanto o salvamento continua falhando, o Plainva segue tentando em segundo plano pela mesma regra até conseguir, até você abrir a nota de novo ou fechar o vault; o texto fica o tempo todo no diário de rascunhos. O telefone tenta de novo do mesmo jeito, e mais uma vez quando você volta ao app.
- **Listas vazias** — uma lista sem conteúdo diz o que espera e oferece o primeiro passo: a árvore de arquivos, os bancos de dados, o grafo, os e-mails, as tarefas.

## Os três modos do editor

Alterne o modo no canto superior direito do editor:

| Modo | Para que serve |
|---|---|
| **Modo de leitura** | Visualização totalmente renderizada para ler e navegar. Os links abrem direto dentro do Plainva. |
| **Visualização ao vivo** | O padrão para escrever: o Markdown é renderizado enquanto você digita; os caracteres de formatação só aparecem onde você está trabalhando. |
| **Código Markdown** | Todos os caracteres do Markdown continuam visíveis, com números de linha. Títulos, negrito, itálico e links continuam formatados; tabelas, fórmulas, diagramas e tags ficam como foram escritos. Para controle total. |

Qual modo as notas abrem é você quem escolhe: selecione a **Visualização padrão** em **Configurações → App → Editor e notas** (leitura, ao vivo ou código). Alternar o modo no editor vale para aquele arquivo durante a sessão atual. Uma nota recém-criada sempre abre para escrita — com **Modo de leitura** como padrão, ela abre em **Visualização ao vivo**.

Você também pode alternar entre **Largura de leitura** e **Largura total**.

## Fundamentos da árvore de arquivos

- **Criar:** clique com o botão direito em uma pasta → **Nova nota aqui**, **Nova pasta** ou **Novo banco de dados (.base)**. O grande botão **Novo** cria dentro da pasta selecionada no momento (ou na pasta pai de um arquivo selecionado).
- **Selecionar:** clicar seleciona, `Ctrl`+clique adiciona/remove individualmente, `Shift`+clique seleciona um intervalo, clique com o botão do meio abre em uma nova aba.
- **Menu de contexto:** inclui **Renomear** (atualiza os links em todo o vault), **Duplicar**, **Abrir na divisão (direita)** / **Abrir na divisão (abaixo)**, **Adicionar aos favoritos**, **Copiar caminho**, **Mostrar no gerenciador de arquivos**, **Excluir**.
- **Mover para…** no menu de contexto move uma nota, uma pasta ou toda a seleção múltipla para a pasta que você escolher — o mesmo caminho do arrastar e soltar, só que sem arrastar: abas abertas, referências do quadro e o índice acompanham. O texto não salvo de uma nota que está sendo movida ou renomeada é salvo primeiro; se isso falhar, nada é movido, o Plainva diz o motivo e seu texto continua aberto. Se a movimentação em si funcionou, mas uma etapa posterior falhou, a mensagem diz que o item já está no novo local e informa o que deu errado.
- **As mesmas ações nas seções acima da árvore:** clicar com o botão direito em uma entrada de **Abertos recentemente** ou **Favoritos** abre o mesmo menu — sem as entradas de pasta, e com **Remover da lista** adicionado (isso remove apenas o item da lista, nunca o arquivo). Ali, renomear passa por um diálogo em vez de um campo na linha. As visualizações de calendário e tarefas também podem estar em **Abertos recentemente**; podem ser abertas e removidas da lista, mas não renomeadas nem excluídas — são visualizações, não arquivos.
- **Seleção múltipla:** excluir pergunta uma vez para todos os itens, duplicar e mover por arrastar funcionam para toda a seleção. Os itens excluídos vão para a lixeira do sistema operacional.
- Novas notas começam automaticamente com um `# Título` derivado do nome do arquivo.
- O `index.md` próprio de uma pasta (sua visão geral) é ordenado no **topo** dessa pasta na árvore, acima de suas subpastas e arquivos — não em ordem alfabética entre as demais notas.
- **Reler:** a seta circular no cabeçalho da árvore (ou **F5**) relê o vault — o Plainva concilia o índice com a pasta e, em vaults on-line, também busca os arquivos da nuvem. Um breve relatório então mostra o que foi novo, alterado, removido ou ignorado. Para uma única pasta há **Reler esta pasta** no menu de contexto.

## Notas diárias

O botão **Nota diária**, na barra de ações à esquerda, abre ou cria a nota de hoje. Configure a pasta base, o formato de data e um modelo opcional em **Configurações → Vault → Notas diárias e diário** (**Escolher pasta…** ao lado do campo permite escolher a pasta diretamente no vault).

O formato de data usa os mesmos tokens do Obsidian: `YYYY` ano, `MM` mês, `DD` dia, `dddd` nome do dia — `YYYY-MM-DD dddd` resulta em `2026-07-29 Wednesday`. Texto que deve permanecer como está vai entre colchetes: `[Diário] YYYY-MM-DD`. Nomes de meses e dias estão sempre em inglês, assim mudar o idioma do aplicativo nunca torna suas notas diárias existentes impossíveis de encontrar.

O **Calendário** à direita é uma visão geral do dia: **clicar** em uma data abre a [aba do calendário](Calendar_and_Tasks.md) naquele dia — sem uma conta de calendário, a nota diária dele, porque o calendário só poderia dizer que nenhuma está conectada; um **clique com o botão direito** abre um menu que nomeia o dia no topo e oferece **Abrir calendário**, **Nota diária** e os eventos e as tarefas com vencimento daquele dia. Dias com uma nota diária aparecem em negrito com um anel discreto, dias com eventos trazem pontos coloridos por calendário. O botão **Hoje** leva você de volta ao mês atual; clicar no nome do mês abre um seletor rápido de mês/ano. Lá você também pode ativar **Mostrar números da semana** para adicionar uma coluna com a semana ISO — a configuração é lembrada e vale para todos os calendários neste dispositivo (veja [Calendário](Calendar_and_Tasks.md)).

A forma mais rápida de chegar à nota de hoje é o **diário**: `Ctrl+Shift+J` recebe uma linha, carimba a hora e a acrescenta sob o título **Journal** da nota diária de hoje — sem abrir a nota. **Abrir diário** na barra de ações mostra as entradas de todos os dias como um único fluxo. Veja [Diário](Journal.md).

## Configurações

**Configurações** (ícone de engrenagem na parte inferior da barra de ações à extrema esquerda, ou `Ctrl+,`) fecham pelo **X** no canto superior direito, `Esc` ou um clique fora da janela. As alterações são salvas imediatamente e automaticamente — apenas as credenciais na nuvem são aplicadas deliberadamente no assistente da área **Contas na nuvem** (veja [Configurar Sincronização](Sync_Setup.md)). As configurações se dividem em duas partes; cada área na barra lateral esquerda abre sua própria página, onde as configurações ficam em cartões de grupo nomeados:

- **App** — tudo que se aplica ao app inteiro, em quatro áreas, e valem para este dispositivo (um botão de informação na seção diz isso uma vez). **Aparência**, em cinco grupos. **Design**: o seletor de **Tema** como cartões de pré-visualização — além do **Azul-petróleo** (o padrão), você tem **Nord**, **Solarized**, **Gruvbox**, **Catppuccin**, **Papel** (estilo E-Ink, o mais calmo possível), **Sépia** (papel quente), **Floresta**, **Meia-noite** (preto OLED), **Alto contraste** e **Fósforo verde**/**Fósforo âmbar** (terminal retrô com scanlines discretas); além do **Modo** (**Claro**/**Escuro**/**Padrão do sistema**; temas de modo único como **Meia-noite** fixam o modo, e o alternador claro/escuro na barra de título pausa enquanto eles estão ativos). **Fontes**: três campos — **Interface**, **Conteúdo** e **Código** — mais o **Tamanho da fonte do conteúdo**; cada campo oferece **Padrão do tema**, serifada, sem serifa, monoespaçada ou **Personalizada…** (o campo **Código** só monoespaçada), e por trás dessa escolha personalizada há uma lista em que cada fonte se mostra na própria forma e diz se este dispositivo a tem; uma fonte não instalada não pode ser escolhida, e abaixo continua um campo de texto livre para todo o resto. As fontes são mantidas por dispositivo. **Idioma e região**: **Idioma** e **Início da semana** — uma exceção: o início da semana pertence ao vault aberto e vai com ele para seus outros dispositivos (um vault que nunca teve um segue a última escolha deste dispositivo). **Exibição**: **Densidade**, **Zoom da interface** e **Animações**. **Links e tags**: como os links aparecem e **Colorir tags**. **Editor e notas**, em três grupos. **Visualização**: **Visualização padrão** e **Abrir novas notas em uma nova aba** (uma nova nota ganha então uma aba própria em vez de substituir a nota da aba ativa). **Escrita**: **Verificação ortográfica** e **Perguntar antes de criar links vazios**. **Diário**: **Permitir adicionar um lugar às entradas do diário**. **Inicialização e comportamento**, em quatro grupos. **Inicialização**: **Iniciar com o sistema**, **Abrir automaticamente o último vault ao iniciar** e **Restaurar a disposição das janelas**. **Segundo plano**: **Continuar na área de notificação ao fechar**. Depois vêm **Captura rápida global** e **Avisos** (avisos de compatibilidade). A janela principal volta com o tamanho, a posição e o estado de maximizada que tinha quando você a fechou; se essa posição estiver em uma tela que não está mais conectada, ela abre centralizada. **Sobre e diagnóstico**, nos grupos **Aplicativo**, **Atualizações**, **Chaveiro** e **Diagnóstico**: detalhes de versão, o status do **Chaveiro do sistema** com os **Acessos salvos**, **Métricas de desempenho**, **Medir memória** (lê notas geradas de tamanho crescente como o índice as lê e coloca no export de diagnóstico a maior que este dispositivo conseguiu ler), **Exportar diagnóstico…** (sem conteúdo de notas) e **Relatar um problema**. Grupo **Atualizações** (somente no computador): o Plainva verifica silenciosamente novas versões ao iniciar e mostra um aviso quando encontra uma — clique nele para baixar e instalar a atualização na hora (o aviso permanece até o Plainva reiniciar). Desative em **Verificar atualizações ao iniciar**. Se um gerenciador de pacotes instalou o Plainva e o mantém atualizado (como o pacote Nix), o grupo mostra em vez disso **Atualizado via Nix** e o Plainva não procura nem instala atualizações por conta própria. Os atalhos de teclado ficam acessíveis a qualquer momento por `F1` ou **Mostrar atalhos de teclado**, no canto inferior esquerdo.
- **Vault** — o vault selecionado fica como um pequeno cartão na barra lateral (o vault ativo tem um ponto); com vários vaults, **Trocar** abaixo dele abre uma lista de seleção. Abaixo, as áreas por vault: **Contas na nuvem** é o único lugar para todo login na nuvem — **Conectar conta…** escolhe o provedor (Microsoft, Google, Nextcloud, Dropbox, S3, WebDAV ou uma caixa de e-mail) e os serviços (**Arquivos**, **Calendário e tarefas**, **E-mail**) que essa conta deve carregar. As áreas de serviço **Sincronização** (veja [Configurar Sincronização](Sync_Setup.md)), **Calendário** (veja [Calendário & tarefas](Calendar_and_Tasks.md)) e **E-mail** (veja [Captura de e-mail](Email_Capture.md)) só aparecem quando uma conta conectada carrega esse serviço. Sempre presentes: **Notas e organização** (**Pastas**: **Pasta de modelos**, **Pasta de entrada** e **Pasta de anexos**; **Modelos** com as regras **pasta → modelo** e **tipo de nota → modelo**, que também valem no celular; **Novas notas**; **Bancos de dados** com o **Banco de tarefas padrão** e as extensões para `.base`; **Anotações**), **Notas diárias e diário** (**Notas diárias** incluindo seu **modelo**, além do **Diário**), **Backup e versionamento** (incluindo restaurar arquivos excluídos) e **Manutenção** (primeiro as **Estatísticas do vault**, depois **Reconstruir índice** e **Formato OKF** — veja [OKF](OKF.md)).

**Pesquisar.** No alto da barra à esquerda fica o campo **Pesquisar nas configurações**. Ele encontra configurações individuais, não só páginas: cada resultado mostra onde a configuração está (página › grupo), e um clique abre a página, rola até a configuração e a destaca por um instante; `Enter` abre o primeiro resultado. A busca olha o nome, a linha abaixo, o texto por trás do ⓘ e outras palavras comuns — “modo escuro” encontra **Modo**. Se uma configuração pertence a uma página que está faltando no momento porque nenhuma conta carrega o serviço dela, ela aparece com o aviso **Aparece quando uma conta carrega este serviço.**, e um clique abre **Contas na nuvem**. No telefone, o mesmo campo de busca fica acima da lista de áreas das configurações. O campo também aparece no segundo nível de **Segurança e compartilhamento**.

**Detalhes do cofre.** Abaixo do cartão do cofre, **Detalhes do cofre** abre a página dele, como no celular: **Renomear** dá a ele um nome no Plainva (só neste dispositivo; a pasta mantém o seu), **Exportar o vault** grava o cofre como ZIP num arquivo de sua escolha, e em **Ações perigosas** **Excluir cofre** faz o Plainva esquecê-lo — índice de busca, configurações e credenciais somem, e a pasta com suas notas fica onde está.

## Abas

- **Clique com o botão direito em uma aba** para abrir seu menu: **Fixar aba**, **Recarregar**, **Abrir na divisão (direita)**, **Copiar caminho**, **Mostrar no gerenciador de arquivos** e o grupo de fechamento.
- **Fixar aba** mantém uma aba no lugar: ela vai para o início da barra, mostra um alfinete em vez do X de fechar e sobrevive a qualquer **Fechar as outras abas** / **Fechar abas à esquerda** / **Fechar abas à direita** / **Fechar todas as abas**. Para fechá-la, primeiro **Desafixar aba**.
- **Recarregar** descarta a visualização e relê o arquivo do disco — útil quando outro programa o alterou. Se a aba tiver alterações não salvas, o Plainva se recusa a recarregar em vez de sobrescrever seu trabalho.
- **Muitas abas** não rolam mais para o lado: as abas ficam mais estreitas conforme você abre mais, até o ponto em que ainda cabem o ícone, um título encurtado e o botão de fechar. O que não cabe mais espera atrás de um botão que mostra quantas são (**Mais 3 abas**) — um clique lista todas. A aba ativa sempre fica à vista, e o Plainva nunca fecha uma aba por conta própria.

## Várias janelas

O Plainva não precisa ficar em uma única janela. O que você precisa agora pode ficar ao lado do seu trabalho:

- **Clique com o botão direito em uma aba → Abrir em nova janela.** A aba deixa esta janela e passa a viver na nova; nenhuma cópia fica para trás.
- **Clique com o botão direito na barra de ações** em **Grafo**, **Tarefas**, **Calendário** ou **E-mail** para a mesma opção. Clique no item de novo depois e o Plainva traz aquela janela para a frente, em vez de abrir a visualização uma segunda vez.
- **Paleta de comandos → Abrir janela de comunicação** inicia uma janela que já vem dividida: e-mail à esquerda, calendário à direita.
- **Paleta de comandos → Abrir uma segunda janela** abre a interface inteira novamente — barras laterais, barra de ações, abas, barra de status. Essa é a opção para um segundo monitor.
- Ao **redigir uma mensagem**, o ícone de destacar leva a janela de redação para uma janela própria — com tudo o que você já digitou.

Uma janela destacada é um Plainva completo: ela tem **abas**, pode ser **dividida** e salva pela mesma cadeia que a janela principal. O que ela deliberadamente não tem são as barras laterais e a barra de ações — ela foi feita para mostrar uma única coisa.

Uma **segunda janela** tem essas duas — e tem seu **próprio vault**. Ela abre no vault da janela principal; o seletor de vault no canto inferior esquerdo a move para outro sem arrastar a janela principal junto. As configurações, o assistente de importação e **criar** um vault ficam na janela principal — os botões estão lá, e clicar em um deles traz a janela principal para a frente e a abre **ali**. Tudo relacionado ao seu trabalho é igual nas duas: editar, salvar, buscar e o estado de sincronização na barra de status. A largura das barras laterais e o que você recolheu pertencem a cada janela separadamente.

**Um conteúdo está sempre aberto em apenas UMA janela.** Abrir uma nota que já está exibida em outro lugar traz aquela janela para a frente. Isso é intencional: dois editores no mesmo arquivo são o jeito mais certo de perder trabalho. Redigir é a exceção — escrever duas mensagens ao mesmo tempo é normal.

O ícone **Sempre visível** no título da janela mantém uma janela em primeiro plano enquanto você trabalha na outra.

Na próxima inicialização, todo vault que tinha uma janela volta, e suas janelas adicionais voltam para onde estavam. Se você preferir que não voltem: **Configurações → Inicialização e comportamento → Inicialização**. Uma **mensagem não enviada** nunca é restaurada — o que está em uma janela de redação vive na memória, e uma janela que afirmasse tê-la guardado seria pior do que nenhuma janela. O que as janelas mostram é decidido por **Ao iniciar** no mesmo grupo: **Como você deixou** reabre as abas da última vez, **Espaço de trabalho vazio** começa sem abas — o tamanho da janela e as barras laterais continuam. Vale só para a inicialização; um vault que você abrir depois traz suas abas.

## Vários vaults ao mesmo tempo

Dois vaults lado a lado — trabalho e pessoal, projeto e arquivo — precisam de duas janelas: **uma janela mostra exatamente um vault**. Abra uma segunda janela (paleta de comandos → **Abrir uma segunda janela**) e troque o vault dela no canto inferior esquerdo. A partir daí, as duas rodam: sua própria busca, sua própria sincronização, seus próprios lembretes.

- **Cada vault sincroniza por si só.** O estado na barra de status sempre pertence ao vault da janela em que você está.
- **A mesma conta nos dois vaults é permitida.** O Plainva renova o login uma vez e o repassa ao outro vault, em vez de deixar que os dois se invalidem mutuamente.
- **Um vault dentro de outro vault é recusado.** Se a pasta estiver **dentro** de um vault que já está aberto — ou o contrário — o Plainva avisa e diz por quê: os dois monitorariam e sincronizariam os mesmos arquivos.
- **O mesmo vault em duas janelas** é permitido; as janelas o compartilham, e uma nota continua abrindo apenas em uma delas.
- **O último olhar o fecha.** Assim que nenhuma janela mais estiver olhando para um vault, o Plainva o guarda — o que estiver sendo escrito é concluído antes.

## Barras e áreas

A barra de ações na extrema esquerda, as abas da barra lateral esquerda, as seções acima da árvore de arquivos e as seções da barra lateral direita funcionam todas da mesma forma.

A barra de ações oferece **Nova nota**, **Nova pasta** e **Novo banco de dados (.base)**. As três criam o item dentro da **pasta selecionada** na árvore de arquivos; com um arquivo selecionado, na pasta desse arquivo; sem nada selecionado, na raiz. A **Nota diária** não segue essa regra — ela sempre vai para a pasta que você definiu para isso nas configurações. Se você não precisar de uma das três, oculte-a.

**Bem onde estão:** **pressione e segure** um botão ou o título de uma seção e arraste-o até o novo lugar — um clique simples continua apenas acionando-o, e se você rolar a tela enquanto segura, a rolagem acontece normalmente (o arraste é cancelado). `Esc` cancela um arraste em andamento. Um **clique com o botão direito** oferece as mesmas ações sem precisar segurar: **Mover para cima**, **Ocultar** e **Personalizar barras…**.

**Em um só lugar:** em **Configurações → Vault → Barras e áreas**, as cinco barras ficam uma abaixo da outra — inclusive a barra de navegação do telefone, que assim você organiza na tela grande. Cada uma é **uma** lista com uma linha divisória: tudo acima dela está visível, tudo abaixo está oculto. Aqui você move os itens pela alça de arraste — nesta página você está organizando uma lista, que é exatamente para isso que uma alça serve. Arrastar até a borda superior ou inferior rola a página junto, de modo que um item pode ir do fundo até o topo em um único movimento. **Organizar barras …**, o botão com os controles deslizantes no fim do grupo superior da barra de ações, abre esta página diretamente.

Duas coisas propositalmente não podem ser ocultadas: **Ajuda** e **Configurações**, na parte inferior da barra de ações, e a aba **Arquivos** da barra lateral esquerda. Tudo o mais é seu para ocultar; as ações ocultas da barra continuam acessíveis pela **paleta de comandos** (`Ctrl+P`). Seções da barra lateral direita que não têm nada a mostrar para a nota aberta nunca chegam a aparecer.

A organização pertence ao vault e viaja para seus outros dispositivos (veja [Configurar Sincronização](Sync_Setup.md)). Um vault que você não adaptou segue o seu **padrão** — defina-o com **Salvar como padrão**, e **Restaurar o padrão** devolve a ele um vault adaptado.

## Personalizando a interface

- **Alternar as barras laterais** pelos dois botões da barra de título ou por `Ctrl+Alt+B` (esquerda) / `Ctrl+Alt+R` (direita) — ótimo para escrever com foco. O Plainva lembra o estado.
- **Paleta de comandos**: `Ctrl+P` abre **Comandos** — digite e pressione `Enter` para executar (nova nota, nota diária, dividir, barras laterais, **Fazer backup agora** e muito mais).
- **Densidade**: em **Configurações → App → Aparência**, escolha entre **Confortável** e **Compacto** — Compacto aperta listas, menus e linhas de tabela; o conteúdo das notas não é afetado.
- **Colorir tags**: em **Configurações → App → Aparência**, ative **Colorir tags** e cada tag recebe uma cor que decorre do nome — tags aninhadas compartilham a cor da tag de nível superior — em notas, propriedades, bancos de dados e na lista de tags. Desativado por padrão; vale para este dispositivo e não salva nada.
- **Links**: em **Configurações → App → Aparência**, escolha a aparência dos **Links para notas** (**Sublinhado**, **Com fundo**, **Só cor**, **Discreto**) e dos **Links para a web** (**Sublinhado**, **Só cor**); uma frase abaixo mostra a escolha. Por padrão, os dois são sublinhados; vale para este dispositivo.
- **Tema personalizado**: o cartão **Meu tema** em **Configurações → App → Aparência** seleciona o tema e o lápis nele abre a sua página: tom base (claro/escuro), um fundo dentro de uma faixa de luminosidade, qualquer destaque, os cantos (as fontes são escolhidas no cartão **Fontes** da mesma página). O Plainva deriva as cores do texto para que ele nunca desapareça no fundo; um destaque pálido demais é corrigido para pelo menos 3:1, e o editor avisa. No telefone, os mesmos controles ficam na tela **Aparência**. Os ambientes claro e escuro mantêm suas próprias cores; os cantos são compartilhados. O ambiente já salvo é preservado. O outro começa como proposta e só é salvo após você adotá-lo. Com ambos, **Sistema** acompanha o dispositivo. Enquanto a página **Meu tema** estiver aberta, o app inteiro mostra o ambiente escolhido, inclusive uma proposta ainda não adotada; ao sair, volta a valer o que estiver em **Modo**, e a prévia não salva nada. Se o seu design tiver só um ambiente, **Modo** fica fixo — adote o outro em **Meu tema**.
- **Sincronização pessoal do design**: na página do seu tema, ative explicitamente **Sincronizar por este cofre**. Escolha um cofre desbloqueado em cada dispositivo e ative a sincronização de configurações. Um único cofre fornece seu design pessoal; outros membros não são obrigados a usá-lo. Um design já recebido é adotado; caso contrário, o local é compartilhado. Alterações simultâneas mantêm as duas variantes para você escolher. Desativar mantém seu design local. Fontes e a escolha de outro tema não são sincronizadas por esse controle.
- **Fontes**: em **Configurações → App → Aparência**, o cartão **Fontes** define as fontes de **Interface**, **Conteúdo** e **Código** (padrão do tema, serifada, sem serifa, monoespaçada ou o nome de qualquer fonte instalada) e o **Tamanho da fonte do conteúdo** (12–24 px) — o tamanho escala apenas o editor e o modo de leitura; a interface não muda.
- **Lista de fontes**: em **Personalizada…** aparece uma lista com as fontes do seu sistema, cada linha na própria fonte; a que não está instalada avisa e não pode ser escolhida. O campo de nome abaixo aceita qualquer outra fonte instalada.
- **Zoom da interface**: redimensiona TODA a interface entre 80 % e 150 % — em **Configurações → App → Aparência** ou por `Ctrl+Plus`/`Ctrl+Minus` (`Ctrl+0` redefine).
- **Animações**: **Sistema** segue o sistema operacional (“reduzir movimento”), **Ativadas** mostra transições e animações mesmo assim, **Desativadas** as remove — em **Configurações → App → Aparência**, no telefone em **Configurações → Aparência**. A escolha vale para este aparelho. Indicadores de carregamento e barras de progresso continuam se movendo também com **Desativadas**: eles mostram que algo está em andamento.
- **Diálogos e avisos sem janelas nativas**: as confirmações aparecem como diálogos do Plainva no estilo do seu tema (ações destrutivas ganham um botão vermelho), avisos curtos como notificações discretas no canto inferior direito — chega de pop-ups do sistema.

## O grafo

Por **Ctrl/Cmd+Shift+G** (ou a seção **Grafo** na barra lateral direita) você vê seu vault como um mapa: pastas como bolhas, notas como nós, relações como arestas rotuladas — incluindo um modo de limpeza e viagem no tempo. Detalhes: [Grafo](Graph.md).

## Memória da barra lateral direita

Seções sem nada para mostrar na nota aberta — **Estrutura**, **Backlinks**, **Propriedades**, **Bancos de dados** — não aparecem de forma alguma, em vez de ficarem ali acinzentadas. A barra lateral direita inteira lembra uma única preferência global para as notas; visualizações em tela cheia sem contexto de nota a fecham apenas temporariamente.

**Quando você arrasta o painel para deixá-lo estreito**, ele muda em três estágios, para que nada quebre. O que conta é a largura do próprio painel — se o conteúdo rola ou não, não muda nada — e uma janela nova o abre com 300 px:

- **280 px ou mais** — como de costume.
- **232–280 px** — cada linha coloca o nome acima do valor em vez de ao lado (propriedades e campos do banco de dados igualmente), valores longos quebram a linha, as seções ficam mais compactas.
- **abaixo de 232 px** — o calendário mostra **uma semana em vez do mês** (sete dias, número da semana embaixo à direita); uma grade mensal teria células de 14 pixels aqui e deixaria de ser um calendário. O grafo fica mais curto, e os backlinks mostram o nome do arquivo sem a linha do caminho.

A barra lateral direita não pode ficar abaixo de **200 px** — nenhuma seção fica utilizável abaixo disso. A esquerda ainda vai até 150 px, porque os nomes de arquivo simplesmente são truncados.

## Veja também

- [Notas & Markdown](Notes_and_Markdown.md) — tudo sobre a escrita
- [Atalhos de Teclado](Keyboard_Shortcuts.md)
- [FAQ e Solução de Problemas](FAQ.md)

## Devolver uma aba

Em uma janela separada ou em uma segunda janela completa, clique com o botão direito na aba e escolha **Voltar à janela principal**. Texto, seleção, visualização, rolagem, histórico e fixação são mantidos. A aba de origem só fecha após a confirmação. Sem ela, a aba e o rascunho permanecem disponíveis. Se a nota for renomeada ou movida nesse meio-tempo, nesta ou em outra janela, a aba chega com o novo nome; se a devolução falhar, o diálogo informa o motivo. Se a janela principal tivesse de trocar de vault enquanto há nela uma mensagem aberta com dados não salvos, ela não recebe a aba: vem para a frente e avisa, e a aba fica onde está. Renomear, mover ou excluir em uma janela chega a todas as janelas: as abas abertas mostram o novo nome, junto com o texto que ainda não tinha sido salvo; a aba de uma nota excluída fecha, a menos que contenha texto não salvo. Os favoritos são atualizados em todas as janelas.

## Favoritos de pastas

Adicione um favorito pelo menu de contexto de um arquivo ou pasta. Os favoritos de pastas mostram um ícone próprio: no celular abrem a pasta, no desktop a expandem na árvore. Renomear e mover itens no Plainva também atualiza favoritos de subpastas e arquivos. Destinos ausentes continuam sinalizados; remova esses favoritos explicitamente. Para mudar a ordem, arraste um favorito até o lugar dele na barra lateral — ou pressione `Alt+↑` / `Alt+↓` na linha em foco; no celular, o título **Favoritos** abre a lista, onde você arrasta a alça no fim de uma linha.

Ao abrir um cofre, o Plainva adota favoritos de arquivos e pastas do Obsidian, inclusive grupos, cada um uma única vez: um favorito que você remove no Plainva não volta, e um que você adiciona depois no Obsidian ainda chega. Tipo e caminho evitam duplicatas. O arquivo do Obsidian permanece intacto. Perfis de configuração transportam as pastas separadamente; um perfil antigo sem esse campo mantém os favoritos de pastas existentes.

<!-- planner-capture-2026-09-20 -->
## Uma lista de pendências sobre suas notas

A [visão de tarefas](Tasks.md) transforma as caixas de seleção das suas notas e os itens do seu banco de tarefas em uma única lista de pendências: **Hoje** com o que está atrasado no topo, **Em breve**, **Caixa de entrada** e **Concluídas**. Um campo de captura entende uma frase inteira — `Ligar para o dentista amanhã 9h30 !!` — e mostra o que entendeu antes de salvar qualquer coisa.
