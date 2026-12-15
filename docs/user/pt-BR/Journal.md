# Diário

Última revisão: 2026-12-16

O diário é o jeito rápido de anotar algo sem abrir uma nota: um pensamento, um telefonema, uma linha sobre o dia. Cada entrada é uma linha de lista comum com uma hora — `- 14:05 O roteador fica no porão` — sob um título da **nota diária de hoje**. Não há um novo formato de arquivo nem um banco de dados: as entradas vivem nas suas notas diárias, legíveis em qualquer editor e compatíveis com os plugins de diário do Obsidian (Thino, Knomo).

## Escrevendo uma entrada

Um campo, um **Enter**. O Plainva carimba a hora; você só digita o texto. Tags, links e uma segunda linha são simplesmente digitados — o texto é Markdown comum. Depois de `[[` o campo sugere notas e depois de `#` tags, como o editor: `Enter` ou `Tab` aceita a sugestão destacada, `Esc` fecha a lista.

- **No desktop:** `Ctrl+Shift+J` abre o campo **Entrada de diário** de qualquer lugar no Plainva. O mesmo campo está no menu **＋** da barra lateral, na paleta de comandos e no menu da área de notificação (**Entrada de diário**). `Enter` salva, `Shift+Enter` começa uma nova linha, `Esc` fecha; se você já escreveu algo, o Plainva pergunta primeiro **Descartar o que foi inserido?** — como **Cancelar** e qualquer outra caixa de diálogo em que você digita.
- **No telefone:** o botão **＋** oferece **Entrada de diário**; a tela do diário tem seu próprio botão de caneta. Um toque longo no ícone do aplicativo também oferece **Entrada de diário** — como atalho do aplicativo no Android, como ação rápida no iOS. Ali, `Enter` continua sendo uma quebra de linha; **Salvar entrada** salva.
- **Pela folha de compartilhamento (telefone):** escolha o Plainva e marque **Para o diário** — o texto e o link viram a entrada, arquivos compartilhados vão para a pasta de anexos e são incorporados.
- **Pela Siri e pelos Atalhos (iPhone, iPad):** diga “Adicione uma entrada do diário no Plainva” ou use a ação **Adicionar entrada do diário**. O Plainva anota a entrada na próxima vez que for aberto, com o minuto em que você a disse — veja [O app mobile](Mobile_App.md).
- **Com uma imagem:** o campo do telefone tem **Adicionar foto**; no desktop você cola uma imagem da área de transferência no campo. A imagem vai para onde os anexos ficam e é incorporada na entrada.

Se a nota diária de hoje ainda não existir, ela é criada no caminho — a partir do seu modelo de nota diária, sem fazer as perguntas dele. Depois de salvar, um aviso diz **Entrada salva** e oferece **Desfazer**.

O campo faz uma coisa só: uma entrada de diário. Abaixo dele, **Criar uma tarefa em vez disso** entrega o que você digitou à [visão de tarefas](Tasks.md), onde a tarefa nasce como sempre, e fecha o campo. O chip **Como tarefa** é outra coisa: deixa a entrada no diário e lhe dá uma caixa (`- [ ] 14:05 pedir a peça`), de modo que ela também aparece na visão de tarefas em **De notas**. A caixa do chip fica vazia até você escolhê-lo.

## A visualização do diário

**Abrir diário** (barra de ações no desktop, **Seções** no telefone, ou a paleta de comandos) mostra todos os dias como um único fluxo: o dia mais novo no topo, e dentro de um dia, a entrada mais nova primeiro. Os links abrem, as tags são pílulas, uma imagem incorporada aparece como prévia, e uma entrada longa fica recolhida — **Mais** a abre.

- **Fluxo ou cartões:** o seletor no cabeçalho da visão — **Fluxo** e **Cartões** — mostra as mesmas entradas em duas formas. O fluxo lê um dia para baixo, o mural de cartões deixa abarcar uma semana; cada dia mantém o seu próprio mural com uma linha acima. Os cartões fazem o que as linhas fazem: tocar abre o ponto na nota, o clique direito ou um toque longo abre as mesmas ações, e as caixas de tarefa marcam. A escolha é lembrada pelo **aparelho**.
- **Buscar e filtrar:** o campo de busca procura nos dias carregados; os chips **Todas**, **Somente tarefas** e as tags mais frequentes restringem o fluxo. Um clique em uma tag de uma entrada filtra por ela.
- **Dias mais antigos:** o Plainva carrega os últimos 14 dias que têm entradas. **Carregar anteriores** busca o próximo trecho; **Ir para um dia** abre o seletor de data, no qual os dias com entradas são marcados, e carrega até tão longe quanto o dia escolhido.
- **Abrir nota** no título de um dia abre aquela nota diária; um clique em uma entrada abre a nota naquela linha.
- **Caixas de seleção** de entradas de tarefa podem ser marcadas direto no fluxo. Elas se comportam como na visualização de tarefas, incluindo a data de conclusão e a próxima ocorrência de uma tarefa recorrente.

Cada entrada tem um menu (clique com o botão direito ou **⋯** no desktop; **⋯**, um toque longo ou um deslize no telefone): **Editar** muda o texto no lugar e mantém a hora, **Copiar** copia o texto, **Transformar em tarefa** adiciona a caixa de seleção e **Transformar de volta em entrada** a remove, **Mostrar na nota** pula para a linha, **Excluir** remove a entrada — com **Desfazer** no aviso que aparece em seguida. Se ao **Editar** você mudou o texto ou **Como tarefa** e depois muda de área, volta ou fecha a visualização, o Plainva pergunta antes, no desktop e no telefone; espaços nas pontas não contam.

As entradas de um único dia também aparecem onde você olha esse dia: como seção **Diário** na barra lateral direita do desktop (para o dia da nota diária aberta, senão hoje) e em **Hoje**, no computador e no celular: ali elas ficam no fluxo do dia entre compromissos e tarefas, no seu horário. Na barra lateral é uma seção como qualquer outra: recolhe, lembra disso, pode ser ocultada e começa fechada. Suas linhas têm uma linha só: ali não se opera nada, toda linha começa na mesma borda e uma tarefa leva uma marca discreta à direita em vez de uma caixa (marque no fluxo ou na nota). O lápis no cabeçalho abre o campo habitual **Entrada de diário** para exatamente esse dia, e **Todos os dias** leva ao fluxo.

## Hoje no computador

**Hoje** mostra um dia em uma única superfície — no computador como aba, no telefone como tela própria ([App móvel](Mobile_App.md#hoje)). Você o abre pela barra de ações à esquerda (o sol) ou pela paleta de comandos (**Abrir Hoje**). O cabeçalho nomeia o dia em destaque, com **Hoje**, **Ontem** ou **Amanhã** acima quando é um deles. Ao lado fica a semana do dia: um clique escolhe um dia, um ponto marca os dias com nota diária. As setas vão para o dia anterior e o seguinte, **Data …** abre a escolha de data (dias com nota diária são marcados, **Hoje** traz você de volta), **Novo evento** (o calendário com um mais) abre, com uma conta de calendário, o calendário com um novo compromisso nesse dia às 09:00, e **Entrada** põe o cursor na linha de entrada do diário. Sem um dia escolhido, a visualização passa para o novo dia do diário (à meia-noite ou no limite do dia que você ajustou); um dia escolhido permanece.

À esquerda, o dia fica como um fluxo: compromissos, tarefas com horário e entradas do diário na ordem em que acontecem — os compromissos de dia inteiro no topo e, no mesmo horário, o compromisso antes da tarefa e a tarefa antes da entrada. Uma entrada que você escreve depois da meia-noite, antes do limite do dia, fica no fim do seu dia. O que já passou fica em segundo plano; um compromisso ainda em andamento, não. Hoje, um ponto vermelho com o horário marca o lugar de agora, e ali fica a linha de entrada; em qualquer outro dia ela fica abaixo da última linha. Enter salva a entrada, **Como tarefa** a transforma em tarefa, **Criar uma tarefa em vez disso** passa o texto para a visualização de tarefas. Com Enter o campo se esvazia na hora; até a entrada ser salva, ela aparece esmaecida logo acima da linha de entrada, com **Salvando...** embaixo. Se não puder ser salva, ela some dali e o texto volta para o campo. Em repouso, a linha de entrada é só um campo; assim que tem o cursor ou contém algo, aparecem o horário, o destino, **Como tarefa**, a nota de voz e **Criar uma tarefa em vez disso**. Ela vai para a nota diária do dia para o qual você começou a escrevê-la, mesmo que você tenha passado para outro dia ou o dia do diário tenha mudado; a linha abaixo do campo nomeia a nota diária, destacada quando não é o dia mostrado. Se você sair de **Hoje** com texto na linha ou com uma entrada alterada, o Plainva pergunta antes — uma vez só, como a janela de entrada. As entradas que ainda estão sendo salvas vão para a nota diária assim que são salvas: o Plainva espera por elas ao fechar e não pergunta sobre elas. Em um dia longo, hoje, o passado se recolhe; **Mostrar n entradas anteriores** mostra essas linhas de novo, compromissos e tarefas incluídos. À direita fica o que não tem horário: em **Sem horário**, hoje, primeiro o que está atrasado, com **desde** e a data na cor de aviso, depois as tarefas do dia sem horário; abaixo, a **Nota diária** com suas primeiras palavras e **Abrir** ou **Criar**, e as notas **Editadas neste dia**. Em um painel estreito esta coluna fica abaixo do fluxo. Uma seção sem conteúdo para o dia diz isso em vez de desaparecer.

A caixa na frente de uma tarefa a marca como concluída; um clique na tarefa a abre, uma caixa de seleção na sua linha. Clique direito — ou Shift+F10 em uma linha — abre o menu da linha: em uma tarefa **Abrir**, **Concluídas**, **Alterar vencimento**, **Definir prioridade** e, em uma caixa de seleção, **Definir estado** (mover para o banco de dados, a repetição e bloquear tempo ficam na visualização de tarefas); em uma nota editada **Abrir**, **Abrir em nova aba**, **Abrir na divisão (direita)** e **Excluir**; em uma entrada de diário o mesmo menu do diário. Um compromisso abre o calendário no seu dia com a sua prévia. **Novo evento** no cabeçalho abre o calendário com um novo compromisso nesse dia às 09:00, que você salva lá.

## Como uma entrada é armazenada

```markdown
## Journal

- 09:12 Liguei para a oficina #cliente
- [ ] 10:30 Pedir a peça de reposição
- 14:05 O roteador fica no porão
  A chave está com a Sra. Berger.
```

- As entradas são anexadas ao final da seção, de modo que o arquivo se lê cronologicamente; a visualização mostra a mais nova no topo.
- O título é **Journal** por padrão e pode ser alterado por vault em **Configurações → Vault → Notas diárias e diário** (**Título do diário**; no telefone em **Configurações → Notas diárias e diário**). O nível dele não importa. Se o título estiver faltando, o Plainva adiciona `## Journal` ao final da nota. Alterar a configuração não renomeia títulos existentes.
- **O dia termina às** (mesmo lugar nas configurações) empurra o limite do dia para mais tarde: com **04:00**, tudo o que você escrever entre meia-noite e as quatro ainda pertence ao dia anterior — a entrada vai para a nota diária de ontem e mantém o seu horário real (`- 01:30 …`). O cabeçalho do dia no diário diz então **até 04:00**. O limite vale para a nota diária e para o diário, **não** para o calendário nem para o vencimento das tarefas: um compromisso à 01:30 de quarta continua na quarta. O padrão é **Meia-noite**; a configuração pertence ao cofre e vale em todos os dispositivos.
- **Humor:** se a configuração **Humor: propriedade da nota diária** (mesmo lugar) tiver um nome — `humor`, por exemplo —, o cabeçalho do dia no diário mostra cinco pontos e você avalia o dia com um toque. A nota diária passa a guardar `humor: 4`; pressionar o valor atual o apaga. A mesma propriedade pode ser uma coluna do tipo **Avaliação** num banco e ser ordenada ali. Deixe vazio e este cofre não avalia dias.
- **Nota de voz**: o ícone do microfone no campo de captura grava. Enquanto corre você vê o tempo decorrido e tem duas saídas: **Descartar** joga a gravação fora, **Anexar** a escreve na pasta de anexos e a adiciona à entrada. O nome do arquivo leva a data e a hora (`Nota de voz 2026-09-22 1430.m4a`). O Plainva pede acesso ao microfone no **primeiro** toque, nunca ao iniciar, e não grava nada enquanto você não começar; a gravação fica no seu cofre e não vai a lugar nenhum. A gravação é um arquivo `.m4a` (AAC) sempre que o dispositivo consegue gravá-lo — o formato que apps de transcrição e mensageiros leem; onde o sistema não oferece gravação em AAC, é um arquivo `.webm`, que o Plainva e o Obsidian reproduzem do mesmo jeito.
- **Lugar:** desativado por padrão. Ative **Permitir adicionar um lugar às entradas do diário** (**Configurações → Editor e notas → Diário**) e o campo de captura ganha um segundo botão; um toque adiciona suas coordenadas à entrada em uma linha própria: `📍 52.5200, 13.4050`. Quatro casas decimais são cerca de onze metros — bastam para o prédio, não para a sala. O nome do lugar você mesmo pode escrever, ou apagar a linha; o Plainva não pergunta a nenhum serviço on-line. **Nada é registrado em silêncio**: sem histórico, sem mapa, sem rastreamento em segundo plano — apenas aquela posição no momento em que você toca. O sistema pede permissão no primeiro toque. No telefone o botão está sempre lá; num computador, só onde o sistema operacional dá uma posição ao aplicativo.
- O Plainva também lê `- 14:05:30 Text` (com segundos) e entradas com caixa de seleção, e continua a lista da forma como sua nota já escreve (`-`, `*` ou `+`, com ou sem linhas em branco entre as entradas). Linhas existentes nunca são reformatadas.
- Uma alteração que não pode ser posicionada com segurança — por exemplo, porque um bloco de código na seção nunca foi fechado — é recusada com uma mensagem, e o campo mantém o seu texto.
- Em uma nota diária muito grande, há casos raros em que o Plainva não consegue encontrar com certeza a seção do diário. Ele então não escreve nada e avisa, e **Hoje** e o diário mostram o motivo em vez de exibir o dia vazio.

O formato exato está na [Referência do Formato de Arquivo](File_Format_Reference.md).

## Dois dispositivos ao mesmo tempo

Se dois dispositivos adicionarem entradas à mesma nota diária antes de terem sincronizado, isso **não é um conflito**: o Plainva mescla as entradas por horário, e cada linha dos dois dispositivos é mantida. Isso também vale quando os dois dispositivos criaram a nota do dia de forma independente. Qualquer outra alteração simultânea na nota é tratada com o mesmo cuidado de sempre (veja [Compatibilidade de Sincronização](Sync_Compatibility.md)).

## Captura rápida global (desktop, opcional)

Em **Configurações → Inicialização e comportamento → Captura rápida global** você pode ativar **Capturar de qualquer lugar com um atalho de todo o sistema**. O atalho — `Ctrl+Alt+J` por padrão (`Cmd+Option+J` no macOS) — então abre uma pequena janela com o campo de entrada mesmo enquanto outro aplicativo está em primeiro plano, contanto que o Plainva esteja em execução (também na área de notificação). `Enter` escreve a entrada na nota diária de hoje do vault que está aberto no Plainva e fecha a janela; `Esc` descarta.

- **Alterar** grava um novo atalho: pressione a combinação que você quiser, com `Ctrl`, `Alt` ou a tecla Windows/Command. **Restaurar o padrão** traz o padrão de volta.
- Se outro aplicativo já usa o atalho, ou o sistema não o aceita, o Plainva avisa isso abaixo do interruptor, em vez de deixar um atalho que não faz nada.
- Sob o **Wayland** (Linux), o sistema não dá aos aplicativos nenhum atalho de todo o sistema; o Plainva avisa isso e não registra nada. O item da área de notificação e `Ctrl+Shift+J` levam ao mesmo campo.
- O atalho pertence ao dispositivo e não faz parte do perfil de configurações.
