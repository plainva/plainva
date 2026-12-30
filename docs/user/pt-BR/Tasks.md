# Tarefas

Última revisão: 2026-12-30

A visualização de Tarefas reúne todas as caixas de seleção do seu vault em um só lugar: todos os itens de lista `- [ ]` e `- [x]` de todas as suas notas, agrupados pela nota a que pertencem. É a visualização "o que ainda preciso fazer?" sobre Markdown puro — sem plugin, sem arquivo especial.

Uma linha com caixa de seleção dentro do Frontmatter, no topo de uma nota, faz parte das suas **Propriedades** e não é uma tarefa: ela não aparece na lista.

## Por que uma visualização separada (e não um `.base`)

Um [banco de dados (`.base`)](Databases_Base.md) funciona sobre notas inteiras — uma linha por nota. Uma caixa de seleção é uma única *linha* dentro de uma nota, e uma nota pode conter várias delas, então um `.base` não consegue listá-las. A visualização de Tarefas é baseada em linhas: ela lê as linhas de tarefa diretamente, então uma única nota de projeto com dez subtarefas mostra as dez.

## Abrindo a visualização de Tarefas

- Clique no **ícone de lista de verificação** na barra de ações à extrema esquerda, ou
- abra a **paleta de comandos** (`Ctrl/Cmd+P`) e execute **Abrir tarefas**.

Ela abre como uma aba, como qualquer nota.

## No telefone

A visualização de Tarefas também existe no mobile. Você a abre por **Seções** na barra de navegação (ou mantendo a barra pressionada), e pode colocá-la na própria barra de navegação (**Configurações** → **Barra de navegação**).

Ela mostra as mesmas duas seções do desktop: o **Banco de tarefas** no topo, a lista de caixas de seleção em **Das notas** abaixo, com os filtros **Abertas**/**Concluídas**/**Todas** e a busca por texto livre. Marcar como concluída, **Alterar status**, mover uma caixa de seleção **para o banco de dados**, **+ Nova tarefa**, **Bloquear tempo** e **Repetição** funcionam como descrito acima e gravam os mesmos arquivos: a mesma nota com frontmatter, o mesmo `[[wiki link]]` na linha original, a mesma regra em `plainva.repeat`.

Qual banco de dados o seu vault usa como banco de tarefas é definido no telefone em **Configurações** → **Notas e organização**. A configuração viaja pela [sincronização de configurações](Sync_Setup.md), então você só a escolhe uma vez, no dispositivo que preferir.

Os quatro filtros da barra do desktop aparecem no telefone como chips acima da lista: **Pasta**, **Etiqueta**, **Com vencimento** e **Mostrar ocultas**. Chips em vez de menus suspensos, porque uma barra de filtros acima de uma lista já estreita custa mais espaço do que rende — um toque abre a escolha, um segundo a limpa de novo.

## Lendo a lista

As tarefas são agrupadas por nota; o título da nota é um cabeçalho no qual você pode clicar para abrir a nota. Cada tarefa mostra sua caixa de seleção e seu texto, ficando tachada assim que é concluída. Uma **data de vencimento** escrita como `📅 2026-08-01` na linha da tarefa aparece como um pequeno emblema.

Um link no texto de uma tarefa aparece como o seu texto: `[[Alexander Gaas|Alex]]` mostra **Alex**, `[[Pessoas/Anna]]` mostra **Anna**, com a aparência de um link. Clicar ou tocar no link abre essa nota; clicar no resto da linha abre a tarefa. Isso vale para toda lista de tarefas, no desktop e no telefone. Um link para uma nota que ainda não existe aparece como no editor — esmaecido e tracejado — e clicar nele cria a nota.

## Filtragem

A barra no topo restringe a lista:

- **Abertas / Concluídas / Todas** — pelo estado da caixa de seleção (começa em **Abertas**). Esse filtro pertence à lista **Todas**; as listas do planejador **Hoje**, **Em breve**, **Caixa de entrada** e **Concluídas** respondem a essa pergunta por si mesmas.
- **Filtrar tarefas…** — texto livre; corresponde ao texto da tarefa.
- **Todas as pastas** — apenas tarefas na pasta escolhida (e suas subpastas).
- **Todas as tags** — apenas tarefas com uma `#tag` inline escolhida.
- **Com vencimento** — apenas tarefas que têm uma data `📅`.

Tags e datas de vencimento são lidas diretamente da linha da tarefa — por exemplo, `- [ ] Pagar fatura #finance 📅 2026-08-01`.

## Marcando tarefas como concluídas

Clique na **caixa de seleção** de uma tarefa para alternar entre aberta e concluída. A alteração é gravada diretamente de volta na nota (como uma escrita de arquivo normal e segura — apenas o caractere `[ ]`/`[x]` muda), então a nota, o Obsidian e qualquer sincronização permanecem em sintonia. Clique no **texto** da tarefa em vez disso para abrir a nota e pular até aquela linha.

Se uma nota mudou desde que a lista foi construída, uma alternância desatualizada é ignorada e a lista é atualizada — use o botão **Atualizar** no canto superior direito para recarregar a qualquer momento.

## Banco de tarefas padrão

Caixas de seleção são rápidas de anotar, mas às vezes uma linha cresce até virar uma tarefa "de verdade" — com um status, uma data de vencimento e uma nota própria. Para isso, escolha um **Banco de tarefas padrão** em **Configurações → Vault → Notas e organização**: um [banco de dados (`.base`)](Databases_Base.md) onde essas tarefas vivem como notas próprias. **Criar banco de dados…** já cria um pronto para uso (uma pasta de armazenamento e uma `.base` com uma **coluna de caixa de seleção de concluído** (`feito`), uma coluna de status, uma coluna de vencimento, além de uma visualização de tabela, uma de quadro e uma de linha do tempo — a linha do tempo coloca cada tarefa no seu dia de vencimento); você também pode simplesmente escolher um banco de dados já existente. A propriedade da caixa de seleção é a verdade de conclusão da tarefa (ligada/desligada, assim como nos provedores); a coluna de status é mantida consistente quando você a marca como concluída. Um banco de dados sem uma coluna de caixa de seleção recorre à convenção de status: primeira opção = aberta, última = concluída.

Uma vez definido, a visualização de Tarefas mostra duas seções: no topo, as entradas do **Banco de tarefas**, e abaixo, **Das notas** — a familiar lista de caixas de seleção. O status é editável direto na visão geral: a caixa de seleção É a propriedade de caixa de seleção de concluído da nota e a alterna (a coluna de status a acompanha), e clicar no chip de status abre um menu com todas as opções (**Alterar status**). Os filtros **Abertas**/**Concluídas**/**Todas** se aplicam a ambas as seções, e **Abrir como banco de dados** leva à visualização completa do banco de dados, com seu quadro e filtros. **Atualizar** também dispara uma sincronização de verdade com o provedor quando há contas conectadas.

## Transformando uma caixa de seleção em uma tarefa de banco de dados

Toda linha de tarefa traz um ícone de banco de dados: **Mover para o banco de tarefas**. Um clique

- cria uma nova nota na pasta de armazenamento do banco de dados (usando seu modelo padrão, se houver um definido),
- leva a data `📅` para a coluna de vencimento, define a primeira opção de status para tarefas abertas e grava as `#tags` da linha como tags da nota,
- vincula a nova nota de volta à nota de origem por meio de uma propriedade `source`, e
- substitui a linha da caixa de seleção na nota de origem por um link wiki para a nova nota de tarefa — o item continua legível onde foi escrito, e a tarefa agora vive no banco de dados.

**Clique com o botão direito** no ícone para escolher outro banco de dados como destino; sem um banco de tarefas padrão definido, o clique já abre esse seletor imediatamente. Tudo permanece Markdown puro: a nova tarefa é uma nota comum com frontmatter, e o link na nota de origem é um `[[wiki link]]` normal.

**+ Nova tarefa** no cabeçalho da seção coloca o cursor no campo de captura acima das listas (veja *Planejador, captura rápida, prioridade e estados* mais abaixo). A tarefa é criada diretamente no banco de tarefas — mesma pasta de armazenamento, mesmo modelo e os mesmos padrões de uma caixa de seleção promovida — e um aviso oferece **Abrir**. Caixas de seleção escritas em uma nota permanecem nessa nota — só se tornam tarefas do banco quando você as move.

## Bloqueando tempo para uma tarefa

Uma tarefa tem uma data de vencimento e pode ter um **horário do dia** (`2026-09-21T14:00`) — é quando o Plainva te avisa. Um horário é um instante, não um intervalo. Quando você quiser reservar uma janela para uma delas, o Plainva cria um **evento** — esse é o objeto que possui um intervalo de tempo, aparece com sobreposições na grade e sincroniza com sua conta de calendário.

O ícone de calendário em uma linha de tarefa abre **Bloquear tempo**: a data (preenchida com o vencimento), o início e a **Duração** (15 min, 30 min, 1 h, 2 h ou **Personalizada**), além de um seletor de calendário quando mais de um aceita gravação. O evento leva o título da tarefa e cria um link de volta para a nota. Um **clique com o botão direito** na linha mostra as mesmas ações da folha no celular: concluída/aberta, mover para o banco, repetição, bloquear tempo.

Em uma tarefa do banco de dados, a nota também guarda o bloqueio no frontmatter (`plainva.blocks`), de modo que o vínculo fica visível dos dois lados. Uma linha com caixa de seleção não tem nota própria — ali apenas o evento é criado, apontando para a nota em que a linha está. O ícone só aparece quando há uma conta de calendário conectada.

## Repetindo tarefas

Uma tarefa que volta regularmente recebe uma **Repetição** por meio do ícone de repetição na seção **Banco de tarefas**. O Plainva não cria uma **série**: marcar a tarefa como concluída cria a **próxima** como uma nota própria, ao lado da que foi concluída, com o novo vencimento. Assim, sempre há exatamente uma tarefa aberta, a concluída permanece como registro do que foi feito, e não existe uma série invisível da qual você possa excluir tudo sem querer — exclua uma tarefa e a cadeia termina.

O diálogo oferece três coisas:

- **Ritmo** — Diária, Semanal, Mensal ou Anual, mais o intervalo em **A cada** (por exemplo, "A cada 3" + "Diária" = a cada três dias).
- **Contado a partir de: Do vencimento** — uma cadência fixa ("toda segunda-feira"). Marcar uma tarefa atrasada como concluída faz o Plainva pular para o próximo vencimento **no futuro**, em vez de encher a lista com as que você perdeu.
- **Contado a partir de: Da conclusão** — o ritmo começa no dia em que você a marca como concluída ("a cada três dias depois de eu regar as plantas").

**Não repetir** remove a repetição novamente. Tarefas mensais nunca ultrapassam o fim do mês: 31 de janeiro mais um mês é 28 ou 29 de fevereiro, não 3 de março.

No **calendário**, por isso, uma tarefa recorrente aparece só **uma vez**, na sua data de vencimento atual, com um ícone de repetição na linha. Isso não é um defeito, mas o outro lado do gerador: não existe uma série da qual o calendário possa desenhar mais ocorrências, e linhas sem uma nota por trás não poderiam ser abertas. Já definir a repetição no **evento vinculado** (por meio de **Bloquear tempo**) é uma série de eventos de verdade: seu provedor a expande e você vê muitas ocorrências — mas isso não cria **nenhuma tarefa**, só eventos.

A regra vive no frontmatter da nota (`plainva.repeat`) e por isso viaja com sua sincronização — não em uma configuração oculta do app, nem como uma coluna do banco de dados, porque ela pertence a **esta** tarefa, não a cada entrada do banco de dados. Tarefas espelhadas de uma lista de tarefas do seu provedor não oferecem a repetição: elas se repetem lá, e um segundo ritmo por cima empurraria duplicatas de volta para o provedor.

## Ocultando notas da visualização de Tarefas

Algumas notas contêm caixas de seleção que nunca são tarefas "reais" — **modelos**, acima de tudo. Para mantê-las fora da lista, uma nota pode se excluir. A verdade permanece no arquivo: a exclusão é um campo de frontmatter na nota, não uma configuração oculta do app. Ela sincroniza, é visível no Obsidian e pode ser verificada com qualquer editor de texto:

```yaml
---
plainva:
  tasks: false
---
```

Você não precisa escrever esse campo manualmente:

- **Ocultar das tarefas** — um ícone de olho fica à direita da linha de cabeçalho de cada nota; um clique grava o marcador nessa nota e a oculta.
- **Mostrar ocultas** — esta opção na barra de filtros traz de volta as notas ocultas (esmaecidas), cada uma com um ícone para **Mostrar nas tarefas novamente** (que remove o marcador).
- **Ocultar modelos** — se sua pasta de modelos contém notas com caixas de seleção, um botão **Ocultar modelos** aparece no canto superior direito e grava o marcador em todas elas de uma só vez.
- **Notas com chaves de um modelo** — uma nota criada a partir de um modelo até a versão 0.8.5 pode ter herdado as chaves próprias do modelo (`plainva.tasks: false`, `plainva.templateFor`), e então as tarefas dela faltam aqui. Quando existem notas assim fora da pasta de modelos, um aviso as lista, cada uma com uma caixa: **Remover chaves…** tira as duas chaves das marcadas, nada mais muda nelas. Desmarque uma nota que você ocultou de propósito; **Ocultar** guarda o aviso até que outra nota entre na lista.

Modelos recém-criados carregam o marcador automaticamente. Quando você cria uma nota **a partir de** um modelo, ele é removido novamente — a nova nota é conteúdo real e mostra suas tarefas normalmente.

## Lembretes para caixas de seleção

Uma caixa de seleção avisa você quando a data de vencimento traz um horário: escreva o horário logo depois da data, como `HH:MM` no formato de 24 horas (`00:00` conta como sem horário). O seletor de data também escreve para você: ligue **Horário** e escolha.

```markdown
- [ ] Ligar para o Bob 📅 2026-11-02 14:30
```

Ative em **Configurações → Calendário → Lembretes** com **Caixas de seleção com horário** — por vault e neste dispositivo, desligado até você ativar. O lembrete chega nesse horário, menos a antecedência de **Antecedência para tarefas com horário**. No celular ele oferece **Concluir**, **Em 1 hora** e **Amanhã de manhã**, como o lembrete de uma tarefa do banco de tarefas; no desktop o aviso ao lado oferece **Abrir tarefa**. De qualquer forma você chega à nota na linha da tarefa, também depois que a nota foi renomeada ou movida.

Uma caixa que você marca, exclui ou muda de horário é planejada de novo em segundos. Uma caixa com data mas sem horário não avisa, e notas com `plainva.tasks: false` ficam de fora. O Plainva não escreve nada na nota para um lembrete. O Obsidian não conhece horários: ele deixa de ler uma data `📅` seguida de um horário.

## Compatibilidade com o Obsidian

As tarefas são caixas de seleção comuns do GFM (GitHub-Flavored Markdown). O Plainva nunca adiciona uma sintaxe especial: as mesmas linhas `- [ ]` são renderizadas como caixas de seleção no Obsidian e são lidas corretamente em qualquer editor. As convenções `📅 data` e `#tag` são o estilo comum do Obsidian-Tasks, mas são apenas texto na sua nota.

## Consultas Tasks do Obsidian

Uma nota vinda do Obsidian pode conter um bloco de código `tasks` com uma consulta. O Plainva o desenha como uma lista de tarefas — na visualização ao vivo e no modo de leitura, no computador e no telefone, também dentro de uma citação ou de um callout:

````markdown
```tasks
not done
tags include #project
show tree
sort by filename reverse
```
````

A consulta fica na nota exatamente como você a escreveu; o Plainva nunca escreve dentro do bloco. O modo de código-fonte sempre mostra o texto simples.

### Trabalhando com a lista

- Marque a caixa de uma tarefa: o Plainva grava a linha da tarefa na própria nota — com a data de conclusão e a repetição, como na visualização de Tarefas.
- Clique ou toque em uma linha: a nota abre na linha da tarefa.
- Clique com o botão direito em uma linha no computador, ou toque e segure no telefone, para abrir o menu da linha: **Concluídas**/**Abertas**, **Alterar vencimento**, **Definir prioridade**, **Definir estado**.
- Em uma nota incorporada (`![[…]]`) a lista é somente leitura: sem marcar, sem menu.
- Com o cursor dentro do bloco, o editor mostra a consulta como texto. **Editar consulta** coloca o cursor na consulta; no telefone, antes ele passa para a edição.

O rodapé do bloco mostra o número de tarefas (“12 tarefas”), o interruptor **Explicação** e **Editar consulta**. **Explicação** mostra como o Plainva leu cada linha da consulta, com as datas como dias reais. Um resultado grande não é cortado em silêncio: o Plainva mostra as primeiras 100 linhas e depois **Mostrar todas (n)**.

### O que o Plainva entende

O Plainva lê estas linhas da linguagem de consulta do Tasks:

| Assunto | Linhas |
|---|---|
| Estado | `done`, `not done`, `status.type is …` |
| Datas | `due`, `scheduled`, `starts`, `done`, `created`, `cancelled`, `happens`, cada uma com `on`, `before`, `after`, `on or before`, `on or after` ou `in`; como dias: `2026-11-04`, `today`, `tomorrow`, `yesterday`, dias da semana, `3 days ago`, `in 2 weeks`, `last week`, `this month`, `next quarter`, `2026-W44`, `2026-10`, `2026-Q4`, `2026` — as semanas vão de segunda a domingo, como no Tasks |
| Data presente ou não | `has due date`, `no scheduled date`, `due date is invalid` |
| Repetição | `is recurring`, `recurrence includes …` |
| Prioridade | `priority is high`, `priority is above none` — seis níveis, do mais alto ao mais baixo |
| Texto e local | `description`, `path`, `filename`, `folder`, `root` e `heading`, cada um com `includes` ou `does not include` |
| Tags | `tags include #project`, `tags do not include #project`, `has tags`, `no tags` |
| Subitens | `exclude sub-items` |
| Combinação | `AND`, `OR`, `NOT`, `XOR`, com `( )`, `[ ]`, `{ }` ou `" "` em volta das partes |
| Ordenação | `sort by …` com todas as chaves exceto `random`, `status.name` e `id`, se quiser com `reverse`; depois das suas próprias linhas vale a ordem padrão do Obsidian, urgência incluída |
| Agrupamento | `group by …`, até três níveis |
| Exibição e quantidade | `show tree`, `hide backlink`, `hide task count` e semelhantes, `limit 20`, `limit groups 5`, `explain` |
| Comentários e espaços reservados | linhas que começam com `#`; espaços reservados como `{{query.file.path}}`, que se referem à nota em que a consulta está |

### Linhas que o Plainva não consegue seguir

Cada linha de uma consulta cai em um de três casos:

- Uma linha que o Obsidian conhece e o Plainva ainda não — por exemplo código (`filter by function`; o Plainva nunca executa código vindo de notas), expressões regulares (`regex matches`), dependências (`is blocked`), predefinições ou outras expressões de data. Um aviso acima da lista nomeia a linha e o motivo; a linha é deixada de fora, então a lista pode mostrar mais tarefas do que no Obsidian — ou em outra ordem, nas linhas `sort by` e `group by`.
- Uma linha de layout sem equivalente no Plainva (`hide edit button`, `short mode`, …) é aceita em silêncio.
- Uma linha que o Obsidian também rejeita (um erro de digitação, parênteses misturados, uma data impossível) mostra um erro com a linha e o motivo, e nenhuma lista.

### Diferenças em relação ao Obsidian

- “Hoje” é o dia do calendário.
- Notas com `plainva.tasks: false` contam aqui; o Obsidian não conhece essa propriedade.
- Um filtro global e uma consulta global definidos no Obsidian são citados na **Explicação**, mas não são aplicados.
- Caracteres de estado personalizados (`[>]`, `[!]`, …) não são tarefas no Plainva.

Blocos do Dataview continuam sendo texto simples.

## Veja também

- [Notas & Markdown](Notes_and_Markdown.md) — escrevendo listas de tarefas no editor
- [Busca](Search.md) — busca de texto completo em todo o vault
- [Bancos de Dados (.base)](Databases_Base.md) — bancos de dados no nível da nota

## Concluir pela visão geral

Marcar uma tarefa na visão geral grava a caixa na nota de origem e atualiza essa nota no índice antes de consultar a lista novamente. A tarefa sai de **Abertas** imediatamente e não reaparece de um índice antigo.

<!-- accounts-tasks-2026-09-11 -->
## Separar tarefas com o mesmo título

Tarefas do provedor são associadas pela identidade. Ocorrências diferentes recebem arquivos próprios. Falsos conflitos existentes podem ser mantidos como tarefas separadas.

Estes arquivos pertencem a tarefas diferentes. Tarefas recorrentes com o mesmo título podem ser ocorrências distintas. Os dois conteúdos são mantidos como tarefas separadas.

**Manter como tarefas separadas** — Este arquivo permanece inalterado: Arquivo atual  A cópia em conflito é mantida como arquivo separado: cópia de conflito

<!-- task-names-2026-09-24 -->
## Como as tarefas do provedor são nomeadas

Uma tarefa que o Plainva espelha de uma lista de tarefas do seu provedor recebe o nome do seu título: “Ligar para o dentista” vira `Ligar para o dentista.md` na pasta do seu banco de tarefas. Se o nome já estiver ocupado — por uma nota sua ou por uma segunda tarefa com o mesmo título —, a nova tarefa recebe o próximo número livre, como qualquer outra nota: `Compras 2.md`, `Compras 3.md`.

Qual tarefa está em qual arquivo não é dito pelo nome, e sim pela marcação no frontmatter (`plainva.pim`, veja a [Referência do Formato de Arquivo](File_Format_Reference.md)). Por isso o Plainva só reaproveita um nome existente se o arquivo contiver a mesma tarefa, e cria as tarefas novas na mesma ordem em todos os dispositivos — assim dois dispositivos atribuem os mesmos números. Se o título mudar no provedor, o Plainva atualiza o título da nota, mas não renomeia o arquivo: os links para a nota continuam funcionando. Você pode renomear e mover a nota quando quiser; a marcação mantém o vínculo.

**Limpar nomes com identificador.** Entre 12 e 24 de setembro de 2026, o Plainva acrescentava um identificador ao nome das novas notas de tarefa (`Ligar para o dentista — 3f9a1c0b7d2e4a61.md`). Se o seu vault ainda tiver nomes assim, a visualização de tarefas — no desktop e no telefone — mostra uma vez um aviso com a lista antigo → novo e o número de links atualizados junto. **Limpar nomes…** pergunta mais uma vez e depois renomeia as notas pelo título, numerando as de mesmo título como acima; os links para elas são atualizados. **Ocultar** deixa o aviso de lado até surgirem outros nomes assim. O Plainva só reconhece nomes que ele mesmo atribuiu: o identificador precisa corresponder à marcação no mesmo arquivo. Nada é renomeado sozinho. Seus outros dispositivos recebem as renomeações como uma movimentação quando estão na mesma versão; uma versão anterior vê ali, em vez disso, notas excluídas e notas novas, e às vezes pergunta se deve excluí-las, às vezes mantém o nome antigo ao lado do novo — de preferência, atualize esses dispositivos antes. No desktop, o aviso aparece na janela principal.

<!-- task-lists-silent-2026-11-16 -->
## Quando as tarefas do provedor não aparecem

As tarefas de uma lista de tarefas do seu provedor viram notas no seu **Banco de tarefas padrão**. Se nenhum estiver definido, uma linha discreta diz isso uma única vez — acima da visão de tarefas e na página da conta em **Listas de tarefas**, no desktop e no celular — com **Criar banco de dados…**, que cria um e o define; as listas chegam na próxima sincronização. **Ocultar** tira a linha para este vault neste aparelho; ela só volta se um banco de tarefas for definido e depois removido de novo. Enquanto um aparelho faz sua primeira sincronização, nada aparece: o banco ou a configuração talvez apenas ainda não tenham chegado. Um erro de verdade aparece como aviso, com **Tentar novamente**: o banco de tarefas não pode ser lido ou não indica nenhuma pasta para notas novas, não foi possível criar a nota de uma tarefa nova ou, no celular, o índice do vault não está aberto. O aviso some assim que as tarefas chegam.

<!-- tasks-jex-2026-09-14 -->
## Metadados Tasks e repetição

Desktop, celular e visualização ao vivo reconhecem ➕ criação, ✅ conclusão, 📅 vencimento (também 📆 ou 🗓), ⏳ agendamento (também ⌛), 🛫 início, 🆔 ID e 🔁 repetição. Datas: YYYY-MM-DD. Os IDs existentes permanecem ao mover linhas; dados desconhecidos ficam no Markdown. Como o plugin Tasks, o Plainva só considera 📆, 🗓 e ⌛ entre os campos no fim da linha; no meio do texto, eles continuam sendo texto. Se, ao remover um vencimento, uma segunda data de vencimento passasse a ocupar o lugar dele, o Plainva deixa a linha como está e avisa você.

Somente as regras em inglês `every [N] day/week/month/year[s] [when done]` (N: 1–999) são automáticas. Concluir avança um período, mesmo ainda atrasado; `when done` conta da conclusão. Distâncias entre datas são mantidas, limitadas ao fim do mês. Sem data, a próxima continua sem data. Regras complexas, dependências, IDs de bloco ou duplicados, datas inválidas, conteúdo recuado, repetição nativa e tarefas de provedores desativam esse gerador.

Marcar adiciona a data de conclusão às tarefas com metadados. A repetição compatível adiciona um ID se faltar e dá à próxima um ID `pv-…` próprio. É uma única edição Markdown, totalmente reversível por Desfazer. Reabrir e marcar novamente preserva a próxima tarefa e suas alterações.

Tarefas nativas de banco de dados continuam pulando períodos perdidos. Um plano de destino salvo evita duplicatas. Se a próxima tarefa não for confirmada, verifique a pasta; reabrir e marcar pode retomar após falha de gravação. Uma fonte alterada não gera uma cópia diferente: confira as notas e crie a próxima manualmente se necessário. Uma próxima tarefa confirmada e depois excluída não é restaurada.

## Restaurar filtros de tarefas

Status, texto de pesquisa, pasta, tag, filtro de prazo e visibilidade de tarefas ocultas são lembrados por cofre neste dispositivo, inclusive após abrir uma nota ou reiniciar. “Redefinir filtros” volta às tarefas abertas sem outros filtros. Pastas e tags indisponíveis continuam visíveis e podem ser removidas nos respectivos seletores. Esquecer o cofre remove esse estado de visualização. A base de tarefas padrão continua sendo a configuração do cofre; os filtros não são sincronizados.

<!-- planner-capture-2026-09-20 -->
## Planejador, captura rápida, prioridade e estados

A visão de tarefas abre em **Hoje**. As listas — uma barra à esquerda no computador, um segmento acima da lista no telefone — são **Hoje** (o que vence hoje, com **Atrasadas** no topo), **Em breve** (os próximos 14 dias, por dia), **Caixa de entrada** (tarefas abertas sem data), **Todas** (as duas seções descritas acima, com o filtro **Abertas**/**Concluídas**/**Todas**) e **Concluídas**. Cada lista vem das duas fontes, o banco de tarefas e as caixas de seleção das suas notas, ordenadas por prioridade, depois por horário, depois por título. Os demais filtros valem para cada lista, e a lista escolhida é lembrada por vault. No computador, a barra também lista as tags mais frequentes como filtros de um clique; no telefone, a tela **Hoje** leva ao **Hoje** do planejador.

Acima das listas fica o campo de captura; no telefone, **+ Nova tarefa** e o botão **＋** o abrem como uma folha. Digite uma linha — `Enviar oferta amanhã 14h !!! #cliente toda semana` — e pressione Enter: o Plainva cria a tarefa no banco de tarefas. Ele entende hoje, amanhã, depois de amanhã, os dias da semana, “em 3 dias”, “semana que vem”, datas em algarismos, um horário (`14:30`, `14h`), uma recorrência (diária, semanal, mensal, anual, “toda segunda-feira”, “a cada 2 semanas”), `!`, `!!` e `!!!` para prioridade baixa, média e alta, e `#tags` — as palavras no idioma do aplicativo, algarismos e sinais em qualquer idioma. Tudo o que é reconhecido fica marcado dentro do campo e listado abaixo como um bloco removível **antes** de qualquer coisa ser salva; remova um bloco e as palavras dele voltam a contar simplesmente como título. No telefone, botões rápidos escrevem as mesmas palavras por você. Se o banco de tarefas indicar uma lista de um provedor, um chip decide se a tarefa também é criada lá. Sem banco de tarefas, a tarefa vira uma caixa de seleção na nota diária de hoje, como a Siri e os Atalhos a criam — por exemplo `- [ ] 10:15 Enviar oferta 📅 2026-11-06 14:00`, com tags, prioridade e ritmo escritos como as marcas que o Obsidian conhece; o campo diz isso e oferece **Criar banco de tarefas**.

**Definir prioridade** no menu de uma linha (clique com o botão direito no computador, toque e segure no telefone) oferece **alta**, **média**, **baixa** e **nenhuma**; uma bandeira na frente do título a mostra. No banco de tarefas, a prioridade é uma coluna de seleção: um banco criado agora já a tem, um mais antigo a recebe na primeira vez que você define uma prioridade — nunca só por ser aberto. Uma caixa de seleção carrega em sua linha a marca de prioridade conhecida do Obsidian: o Plainva lê 🔺 e ⏫ como alta, 🔼 como média, 🔽 e ⏬ como baixa, e escreve ⏫, 🔼 ou 🔽.

`- [/]` (**Em andamento**) e `- [-]` (**Cancelada**) também são tarefas. Elas ganham uma caixa própria no editor, no modo de leitura e em cada lista; em andamento conta como aberta, cancelada como fechada. Um clique continua alternando só entre aberta e concluída — ele conclui uma tarefa em andamento e reabre uma cancelada. **Definir estado** no menu da linha define os dois estados; o Plainva nunca os escreve por conta própria.

**A data de uma tarefa é o caminho para alterá-la.** Toque na data de uma tarefa (dentro de um dia, no horário dela) e o seletor de data se abre — abaixo da data no desktop, como folha no celular. **Alterar vencimento** no menu da linha abre o mesmo seletor; é assim também que uma tarefa sem data ganha uma. No celular, **Nova tarefa** e a célula de data de um banco de dados escolhem o dia no mesmo calendário, não na roda de datas do sistema. Uma caixa de seleção em uma nota — no editor, na visualização de leitura e no diário — tem no celular um tamanho pensado para o dedo. Uma entrada do banco de dados de tarefas mantém o horário, uma caixa de seleção ganha ou muda a data `📅`. Ao lado do título **Atrasadas**, **Todas para hoje** move de uma vez todas as tarefas atrasadas para hoje. As duas ações são confirmadas por um aviso que oferece **Desfazer**. No campo de captura, `[[` sugere notas e `#` tags, como no editor: `Enter` ou `Tab` aceita a sugestão destacada, `Esc` fecha a lista.

**Escolhas rápidas e um horário.** Acima do calendário o seletor oferece **Hoje**, **Amanhã**, **Este fim de semana**, **Próxima semana** e **Sem data**, cada uma com o dia da semana. Este fim de semana é o próximo sábado — hoje, se for sábado ou domingo; a próxima semana é o primeiro dia da semana seguinte, conforme **Início da semana**. Embaixo, **Horário** tem um interruptor: desligado, a tarefa vence o dia todo; ligado, você escolhe o horário ao lado. Uma escolha rápida ou um dia mantêm um horário já definido; para mudar só o horário, toque em **Concluído**. Um item do banco de tarefas guarda o horário no valor de vencimento (`2026-10-26T10:00`). Uma caixa de seleção numa nota recebe o horário logo depois da data — `📅 2026-11-06 14:30`, a forma descrita em *Lembretes para caixas de seleção*; desligar o interruptor tira o horário de novo, e nada mais muda na linha. O Obsidian lê esse horário como parte da descrição. Se **Caixas de seleção com horário** estiver desligado para o vault, o seletor mostra esse interruptor abaixo do horário — a mesma configuração dos lembretes. Se a coluna de vencimento do banco mostra só dias, o Plainva oferece uma vez **Mudar para data e hora**.

Mais formas de entrada: **Nova tarefa** no menu da bandeja no computador (quando o Plainva continua rodando em segundo plano), no Android o atalho do launcher **Nova tarefa** (toque e segure o ícone do aplicativo), e no telefone **Criar como tarefa** quando você compartilha algo com o Plainva — o texto e os anexos terminam na nota da tarefa. Como uma tarefa com horário te avisa está descrito em [Calendário e tarefas externas](Calendar_and_Tasks.md). No iPhone e no iPad, a Siri e os Atalhos também aceitam uma tarefa (**Adicionar tarefa**); o Plainva a cria na próxima vez que for aberto — veja [O app mobile](Mobile_App.md).

<!-- widgets-2026-09-23 -->
## Marcar a partir de um widget

A caixa do widget **Hoje** registra um pedido: a marca aparece na hora, a nota muda na próxima vez que você abrir o Plainva e é então que acontecem também a recorrência e a sincronização. Até lá a linha diz **será aplicado ao abrir o Plainva**. Uma tarefa concluída, excluída ou movida nesse meio-tempo fica intocada. No iPhone isso exige iOS 17; abaixo disso, um toque na linha abre a tarefa. Detalhes: [O aplicativo móvel](Mobile_App.md).

<!-- task-rows-2026-10-24 -->
## Subtarefas, marcadores e o que foi feito hoje

**Subtarefas.** Uma caixa de seleção recuada sob outra é a sua subtarefa, como `show tree` nos blocos `tasks` do Obsidian. Nas listas **Hoje**, **Em breve**, **Caixa de entrada** e **Concluídas**, uma tarefa traz as suas subtarefas recuadas abaixo dela — abertas e concluídas, estas tachadas — e uma seta no fim da linha as recolhe. Uma subtarefa com data própria aparece também no seu próprio dia; uma sem data é listada sob a sua tarefa e não sozinha na **Caixa de entrada**. A lista **Todas** mantém cada caixa de seleção na ordem da sua nota. Uma tarefa com subtarefas diz quantas das suas subtarefas diretas estão concluídas — **1 de 3 concluídas** —, também com **Subtarefas** desligado. No telefone a lista escolhida mostra seu número, como **Hoje** sempre faz.

**Marcadores.** Itens simples recuados sob uma tarefa — perguntas, anotações — aparecem sob o título dela como uma prévia de até duas linhas; o restante fica na nota.

Ambos ficam ligados até você desligá-los: **Subtarefas** e **Marcadores** ficam junto com os outros filtros (caixas de seleção no desktop, chips no telefone) e são lembrados com eles.

**Concluídas hoje.** Sob **Hoje**, uma linha recolhida **Concluídas (n)** reúne o que foi marcado hoje — uma caixa de seleção pela data de conclusão `✅` (que o Plainva escreve a cada marcação), uma entrada do banco de tarefas pelo dia em que a nota dela mudou pela última vez, porque um banco de dados não tem data de conclusão própria. Uma caixa concluída sem data não conta: nada diz quando foi concluída. A linha fica fechada até você abri-la; o dispositivo lembra a sua escolha. A tela **Hoje** não mostra o que foi concluído: uma tarefa marcada ali sai da lista **Sem horário** e passa a ficar nesta linha.

**A caixa no telefone.** No editor, no modo de leitura, na área Tarefas e sob **Hoje**, o telefone desenha toda caixa de tarefa do mesmo jeito: grande e arredondada, preenchida com um visto quando concluída, meio preenchida em **Em andamento**, tachada em **Cancelada**. O desktop mantém suas caixas menores, feitas para o mouse.
