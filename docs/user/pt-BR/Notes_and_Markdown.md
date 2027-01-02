# Notas & Markdown

Última revisão: 2027-01-02

Toda nota no Plainva é um arquivo Markdown (`.md`) comum. Esta página explica como escrever com conforto e o que realmente acaba indo para o arquivo — porque é exatamente isso que torna suas notas portáteis: qualquer editor de texto, o Obsidian ou um diff do git conseguem lê-las.

## O princípio central: tudo é texto

Tudo o que você vê no Plainva — texto formatado, tabelas, propriedades, ícones — é armazenado como texto aberto:

```markdown
---
type: Note
tags: [projeto]
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# Meu Projeto

Um pensamento em **negrito** com um link para [[Outra Nota]].

- [ ] Primeira tarefa
```

O bloco entre as linhas `---` é o **frontmatter** (YAML): é ali que ficam as propriedades da nota. Abaixo dele vem o texto Markdown normal. A apresentação específica do Plainva (ícone, cor do cabeçalho) fica agrupada sob a única chave `plainva:` — outros programas simplesmente a ignoram.

## Escrevendo na Visualização ao Vivo

A **Visualização ao vivo** é o modo padrão: o Markdown é renderizado enquanto você digita, mas continua editável o tempo todo.

### O menu de barra

Digite `/` para abrir o menu de inserção: no início de uma linha, depois de um espaço, um parêntese, um sinal de pontuação ou um emoji; uma `/` logo depois de uma letra ou um dígito, como em `e/ou`, continua sendo uma barra. O botão ＋ no celular e Ctrl+Espaço abrem o menu em qualquer lugar. Ele é agrupado em seções:

- **Blocos básicos** — Texto, Título 1–6, Lista com marcadores, Lista numerada, Lista de tarefas, Citação, Bloco de código, Tabela, Divisor, **Data**, **Hora**, **Data e hora**, **Fórmula (LaTeX)**, **Diagrama Mermaid**
- **Formatação** — Negrito, Itálico, Tachado, Código inline, Destaque, **Emoji**
- **Links e mídia** — Link, Link interno, Imagem (web), Imagem interna, Incorporar, Incorporar banco de dados, Criar banco de dados embutido
- **Documento** — Ícone do documento, Cor do cabeçalho, Inserir modelo
- **Callouts** — 13 variantes (Nota, Info, Tarefa, Resumo, Dica, Sucesso, Pergunta, Aviso, Falha, Perigo, Bug, Exemplo, Citação)

### Mais ajudas de escrita

- **Barra de formatação da seleção** — selecione um trecho de texto e uma pequena barra oferece **Negrito**, **Itálico**, **Tachado**, **Código inline**, **Destaque** e **Link**.
- **Menções com `@`** — digite `@` em qualquer lugar do texto para inserir uma **Data** (Hoje, Amanhã, Ontem ou **Escolher data…**, armazenada como data ISO), um link para uma **Nota**, ou uma incorporação de **Banco de dados**.
- **Data e hora** — os comandos de barra **Data**, **Hora** e **Data e hora** (`/data`, `/hora`, `/datetime`) escrevem a data de hoje como `YYYY-MM-DD` e a hora atual como `HH:mm`, a data como `@` **Hoje**, a hora como o diário. É texto simples: fica como foi escrito e não avança com o relógio.
- **Emoji** — o comando de barra **Emoji** (`/emoji`) abre um seletor de emojis no cursor; ou digite `:name` (por exemplo, `:rocket`) para sugestões em linha. De qualquer forma, o Plainva insere o **caractere** real do emoji (Unicode portátil), nunca um `:shortcode:` — assim a nota continua legível no Obsidian, no GitHub e em qualquer outro lugar. (Isso é diferente do **Ícone do documento** da nota, que é armazenado no frontmatter.)
- **Alças de bloco** — uma alça aparece à esquerda de cada parágrafo ao passar o mouse: arraste-a para mover o bloco, clique nela para abrir **Ações do bloco** (**Transformar em** Texto/Título/Lista/Tarefa/Citação/Bloco de código, **Duplicar**, **Mover para cima**/**Mover para baixo**, **Excluir bloco**). Se você arrastar uma lista para o lado de outra lista do mesmo tipo, o Plainva insere uma linha separadora invisível `<!-- -->` para que as duas listas continuem separadas — em Markdown, listas do mesmo estilo normalmente se fundiriam apesar da linha em branco (também no Obsidian).
- **Tabelas** — renderizadas como um widget com edição por clique em cada célula. A exibição da célula renderiza formatação (**negrito**, *itálico*, `código`, destaque), links clicáveis (`[[Link Interno]]`, endereços da web) e `<br>` como quebra de linha; ao editar, você vê o texto bruto. O menu da tabela oferece inserir/excluir linhas e colunas, além do alinhamento (**Alinhar à esquerda**/**Centralizar**/**Alinhar à direita**). A célula abre em um campo que cresce e quebra junto com o texto: **Enter** salva, **Shift+Enter** adiciona uma quebra de linha (escrita como `<br>`), **Esc** descarta. Uma tabela também pode ficar em uma citação, um callout ou um item de lista; a **Visualização ao vivo** a desenha ali como tabela, e o que você altera em uma célula ou pelo menu da tabela o Plainva grava no lugar dela, sem tocar nas outras linhas. Deixe uma linha em branco abaixo da tabela (em uma citação ou um callout, uma linha só com `>`): uma linha logo abaixo dela vira mais uma linha da tabela, mesmo sem `|`, como em Markdown.
- **Listas continuam sozinhas** (Enter insere o próximo marcador de lista), blocos de código recebem destaque de sintaxe conforme a linguagem (também no modo de leitura), o conteúdo colado é convertido para Markdown (colagem inteligente), e os títulos podem ser recolhidos. O que você copia ou recorta no Plainva e cola de volta no Plainva mantém seu Markdown: títulos, links, tarefas e listas recuadas; o mesmo vale para um trecho que você arrasta dentro de uma nota.
- **Dobrar listas** — um clique no marcador de um item com subitens os dobra; o marcador fica na cor de destaque e um “…” marca o lugar, um segundo clique desdobra. O arquivo nunca muda. Os marcadores alternam por nível (• ◦ ▪) e as linhas de continuação ficam exatamente sob o texto do item — também no celular, onde o marcador é o único controle de dobra.
- **Dobrar seções** — na **Visualização ao vivo**, depois de cada título que tem algo abaixo dele há uma pequena seta; um clique (no celular, um toque) dobra a seção até o próximo título do mesmo nível ou de um nível acima, a seta fica na cor de destaque e aponta para o lado, e um segundo clique a desdobra. No teclado, `Ctrl+Shift+[` e `Ctrl+Shift+]` (macOS: `⌘⌥[` e `⌘⌥]`) fazem o mesmo, também em **Código Markdown**. Em uma nota muito grande recém-aberta, a seção é dobrada assim que o Plainva terminar de ler até o fim dela. O arquivo nunca muda e, ao fechar a nota, tudo volta a ficar desdobrado. O que você digita no fim de uma linha dobrada fica nessa linha; Enter começa uma nova linha abaixo da seção dobrada; depois de um item de lista, uma citação ou um callout dobrados, Enter continua ali a lista ou a citação, como no fim da última linha oculta. Se Enter fosse alterar essa própria linha, por exemplo encerrar um item de lista vazio, ele começa em vez disso uma linha simples, ou a seção apenas se desdobra. Delete e os atalhos de apagar não levam nada oculto a partir dali: a seção se desdobra primeiro, e o próximo toque apaga o que você vê. O mesmo vale para mover linhas (`Alt+↑`, `Alt+↓`) e trocar dois caracteres (`Ctrl+T` no macOS): em uma linha dobrada, a seção se desdobra primeiro, e o próximo toque move o que você vê. Se a seção inteira estiver selecionada, ela se move dobrada. Backspace apaga, como de costume, o último caractere visível. Quando o sumário, um link ou a busca levam você a um ponto dentro de uma seção dobrada, ela se desdobra sozinha. Títulos dentro de citações, callouts e listas não têm seta própria; eles dobram junto com o seu bloco.
- **Posição de rolagem** — cada nota abre onde você a deixou; lembrada por dispositivo, não sincronizada.
- **Localizar e substituir** dentro da nota atual: `Ctrl+F` (veja [Busca](Search.md)).
- **Verificação ortográfica** — desativada por padrão. Ative-a em **Configurações → App → Editor e notas** e as palavras escritas incorretamente são sublinhadas em notas, células de tabela, e-mails, comentários, entradas do diário e tarefas; código, endereços da web, chaves e senhas nunca são verificados. O Plainva usa o corretor ortográfico do seu sistema e os idiomas dele e não traz dicionários próprios. Enquanto estiver ativada, um clique com o botão direito nesse texto abre o menu do sistema com as sugestões, em vez do menu do Plainva; uma célula de tabela mantém o menu da tabela. A configuração pertence a este dispositivo. No Linux, os dicionários vêm do sistema, nos idiomas configurados nele: se nada for sublinhado, instale o dicionário Hunspell do seu idioma (por exemplo o pacote `hunspell-pt-br`) e reinicie o Plainva.

## Links e backlinks

- **Links internos**: `[[Nome da nota]]` (link wiki) — pelo menu de barra ou por `@` com busca de notas embutida. Links clássicos do Markdown `[texto](caminho.md)` também funcionam, inclusive para uma pasta, uma imagem ou qualquer outro arquivo do vault. A aparência dos links você escolhe em **Configurações → App → Aparência**: **Links para notas** — links wiki e links Markdown dentro do vault — **Sublinhado**, **Com fundo**, **Só cor** ou **Discreto**; **Links para a web** **Sublinhado** ou **Só cor**. Por padrão, os dois são sublinhados; um link para uma nota que ainda não existe continua esmaecido e tracejado em qualquer aparência.
- **Como um link encontra sua nota**: um link wiki indica uma nota pelo **nome do arquivo** — em qualquer lugar do vault, sem diferenciar maiúsculas de minúsculas — ou pelo caminho, ou só pelo final dele (`[[Clientes/Carta]]`). Se as propriedades de uma nota trazem um `title`, esse título também leva à nota; um arquivo que *se chama* como o link sempre vem primeiro. Quando duas notas têm o mesmo nome, ganha a que está na mesma pasta da nota que contém o link, depois a de caminho mais curto — e uma nota com esse nome no nível superior do vault vem antes das duas. Para indicar exatamente um lugar, escreva um caminho: `/Pasta/Nota` a partir do nível superior do vault, `./Nota` ou `../Pasta/Nota` a partir da pasta da nota atual. A resposta é a mesma no desktop e no celular, no grafo, nos backlinks e nos bancos de dados. Ao escolher uma nota depois de `[[` ou `@`, o Plainva escreve o nome do arquivo e mantém como texto do link um título que se lê diferente (`[[Carta|Carta de proposta]]`); se duas notas têm esse nome, ele escreve o caminho.
- **Como um link Markdown encontra seu arquivo**: um link Markdown `[texto](destino)` é lido primeiro a partir da pasta da nota atual — `[Carta](Documentos/Carta.md)` em `Projetos/Plano.md` é `Projetos/Documentos/Carta.md`, como qualquer leitor de Markdown o lê. Se não houver nada ali, ele leva aonde leva o link wiki com o mesmo texto: ao caminho a partir do nível superior do vault, depois ao nome do arquivo ou ao final do seu caminho em qualquer lugar do vault e, por último, ao `title` de uma nota. Assim, `[Carta](Carta.md)` e `[Carta](Carta)` encontram a nota em qualquer pasta. O `.md` pode ser omitido, maiúsculas e minúsculas não importam, e um espaço se escreve `%20` — ou o destino vai entre colchetes angulares: `[x](<Minha carta.md>)`. `/Pasta/Arquivo`, `./Arquivo` e `../Pasta/Arquivo` indicam exatamente um lugar. Um destino que termina em barra indica uma **pasta** (`[Documentos](Documentos/)`): o link abre o `index.md` da pasta ou, se ela não tiver um, mostra a pasta. A resposta é a mesma no desktop e no celular — no editor e no modo de leitura, nas células de tabela, no Diário e nos comentários —, no grafo e nos backlinks.
- **Links para uma seção**: `[[Nota#Título]]` abre a nota naquele título, `[[#Título]]` salta dentro da nota atual, e `[texto](#título)` no estilo do GitHub faz o mesmo — tanto o texto literal do título quanto o slug (`cool-header`) são resolvidos; `[[Nota#^id]]` alcança uma linha que termina em `^id`. Ao digitar `[[Nota#` os títulos da nota são oferecidos. Um título que não existe mais avisa com uma mensagem em vez de não fazer nada.
- **Destinos que ainda não existem**: um link wiki para uma nota que ainda não foi criada aparece **esmaecido, com sublinhado tracejado** (tanto na Visualização ao vivo quanto no modo de leitura). **Clicar nele cria a nota** e a abre — colocada na pasta da nota atual (ou no caminho indicado, se o link contiver um, por exemplo `[[Folder/New note]]`). Para ser perguntado antes, ative **Configurações → App → Editor e notas → Perguntar antes de criar links vazios**. Um link Markdown faz o mesmo quando o destino é só um nome de nota (`[x](New note)`, `[x](New note.md)`). Um link Markdown que indica um caminho, uma pasta ou outro tipo de arquivo e não leva a lugar nenhum avisa que o destino não foi encontrado e não cria nada.
- **Links para fora**: o Plainva abre apenas links da web (`http://`, `https://`), endereços de e-mail (`mailto:`) e números de telefone (`tel:`) — de uma nota, uma célula de tabela, uma propriedade do tipo URL, e-mail ou telefone, do diário ou de um e-mail. Qualquer outro esquema (`javascript:`, `file:`, links para outros apps como `obsidian://`) não abre, e uma mensagem avisa; no computador e no celular da mesma forma.
- **Backlinks**: a seção **Backlinks** na barra lateral direita mostra quais notas fazem link para a ativa — agrupadas por arquivo de origem, com um contador para ocorrências múltiplas. Abaixo de cada arquivo, cada ocorrência aparece com os títulos e itens de lista acima dela e a própria linha; um clique leva exatamente até lá. No celular, a folha de contexto da nota mostra os mesmos lugares. As linhas são ordenadas por **Título**; o botão de ordenação acima delas muda para **Última alteração** ou **Número de links**, escolher a mesma chave de novo inverte a direção, e a escolha é lembrada neste dispositivo. Cada ocorrência mostra sua linha junto com a linha anterior e a seguinte, desde que pertençam ao mesmo trecho; o próprio link aparece na cor dos links, e uma linha longa é encurtada em torno do link (no celular também).
- **Renomear com cuidado dos links**: ao renomear um arquivo na árvore de arquivos, o Plainva atualiza todo link para ele em todo o vault (âncoras como `#Seção` são preservadas) e reporta: "N link(s) em M arquivo(s) foram atualizados para o novo nome." Um link que chega à nota pelo `title` das propriedades dela fica como está — esse título não muda com o nome do arquivo.
- **Tags**: `#projeto` — ou aninhada, `#projeto/site` — em qualquer lugar do texto é uma tag. Ela é desenhada como uma pequena pílula enquanto você escreve e enquanto lê, e um clique nela abre as notas que a carregam (no telefone: um toque no modo de leitura). O que conta como tag e como as tags recebem cor: [Busca](Search.md).

## Links para uma nota de fora

Toda nota tem um endereço que a abre de qualquer lugar: um evento do calendário, uma tarefa na lista do seu provedor, um e-mail, um favorito, um chat ou outro app:

`plainva://open?vault=Work&path=Projects%2FPlan.md`

- **Copiar link** coloca esse endereço na área de transferência: no desktop, no menu ⋮ da nota, no menu da aba e no menu de contexto da árvore de arquivos; no celular, no menu da nota e na folha de um arquivo.
- **Em um título ou uma linha**: o menu do bloco (a alça à esquerda de um bloco; no celular, a folha do bloco) e, no desktop, o menu do clique direito do editor oferecem **Copiar link** — o endereço exatamente desse título ou bloco — e **Copiar link do bloco** — um link para suas notas como `[[Plano#Metas]]` ou `[[Plano#^k3x9qa]]`. Um bloco sem identificador recebe um: o Plainva escreve ` ^k3x9qa` (seis letras e dígitos) no fim do parágrafo ou do item de lista; numa tabela, em uma linha própria abaixo dela — como se você tivesse digitado, então desfazer remove. Frontmatter, blocos de código, fórmulas e linhas vazias não recebem identificador. No editor, um identificador aparece esmaecido no fim da sua linha, e como está escrito enquanto o cursor está nessa linha; o modo de leitura o oculta.
- **Sugestões**: ao digitar `[[Nota#^`, aparecem os identificadores de bloco que a nota já tem, com o começo do texto.
- **Em um evento**: **Vincular uma nota** no editor de eventos adiciona `[Título](plainva://open?…)` à descrição. A prévia do evento o mostra como um chip com o nome da nota; um clique a abre.
- **Clicado no Plainva**: um link `plainva://` em uma nota, um e-mail, um evento ou uma tarefa abre a nota no Plainva, no desktop e no celular. Ele nunca é entregue ao sistema.

O que um link pode fazer e o que não pode:

- Ele só **abre**. Nunca cria uma nota, não escreve, não executa nada nem muda configurações; parâmetros que o Plainva não conhece são ignorados.
- `vault` é o **nome** do vault como o Plainva o mostra — nunca a pasta no disco. Em outro dispositivo o link funciona se o vault tiver o mesmo nome lá. Se o nome pertencer a outro vault deste dispositivo, o Plainva pergunta antes de trocar; se nenhum vault — ou mais de um — deste dispositivo tiver esse nome, ele avisa. Renomear um vault quebra os links com o nome antigo. Se o vault não estiver neste dispositivo, mas a nota estiver no vault aberto, o Plainva pergunta se deve abri-la lá.
- `path` é o caminho da nota no vault. Se a nota foi movida, ou renomeada enquanto o nome antigo ainda é o `title` das propriedades, o Plainva a encontra pela regra dos links wiki. Caso contrário, avisa que a nota não está lá.
- `heading=` ou `block=` (um dos dois) salta para um título ou um bloco.
- Um link abre notas, bancos de dados, imagens e arquivos de texto — nunca um programa nem outro arquivo que o sistema abriria. Arquivos e pastas cujo nome começa com um ponto — arquivos ocultos, as pastas do próprio Plainva — nunca são abertos por um link. Um link que esperava por um vault é descartado após um minuto.
- Os links sempre começam com `plainva://`. As versões de desenvolvimento e Labs respondem a `plainva-dev://` e `plainva-labs://`, então nunca tomam os links do app instalado.
- O sistema aprende o endereço quando o Plainva é instalado (instalador do Windows, app do macOS, pacote deb ou rpm, Android, iOS). Um AppImage sem integração com a área de trabalho não fica registrado; links clicados dentro do Plainva funcionam mesmo assim.

## Propriedades (frontmatter)

A seção **Propriedades** na barra lateral direita mostra o frontmatter da nota como um formulário. Cada propriedade é uma linha: ícone do tipo, nome, valor e, na borda direita, o que a linha permite — um cadeado nos campos protegidos e, ao passar o mouse, **Excluir propriedade** e o balão de comentário. Os valores são editados no lugar e quebram a linha em vez de serem cortados. **Adicionar propriedade** cria novas; cada propriedade tem um **Tipo de campo**:

| Grupo | Tipos |
|---|---|
| **Básico** | Texto, Número, Caixa de seleção, Data, Data e hora |
| **Escolha** | Seleção, Status, Seleção múltipla |
| **Listas e relações** | Lista, Tags, Relação |
| **Web e contato** | URL, E-mail, Telefone |

Os tipos de escolha podem ter opções fixas com uma **Cor** e (para **Status**) um **Grupo**/etapa — essas listas de opções são gerenciadas nos bancos de dados (`.base`), veja [Bancos de Dados (.base)](Databases_Base.md).

**Renomear:** o nome de uma propriedade é alterado na sua linha — só nesta nota. Valor, comentário e ordem permanecem, e um nome que a nota já tem (em qualquer combinação de maiúsculas) é recusado com uma mensagem. No celular, um toque na propriedade em **Detalhes da nota** → **Propriedades** abre a folha dela, com **Renomear** no rodapé (também com um toque longo). Já uma coluna de um banco de dados é renomeada em todas as suas notas, veja [Bancos de dados (.base)](Databases_Base.md).

São protegidos os **campos de sistema do OKF** que o Plainva gerencia: `type` (o valor é selecionável em uma lista suspensa de tipos conhecidos, nome/tipo de campo/exclusão ficam travados) e — onde notas mais antigas ainda o carregam — `okf_version` (apenas exibição; desde o OKF 0.2 o campo pertence somente ao `index.md` raiz). Contexto: [OKF](OKF.md).

### Status, aviso de desatualização e marca de revisão (OKF 0.2)

Cinco propriedades opcionais do OKF 0.2 permitem que uma nota diga de onde veio e se ainda vale — o Plainva as mostra sem qualquer configuração:

- **Selo de status:** se uma nota carrega `status: draft` ou `status: deprecated`, o cabeçalho do documento mostra o selo **Rascunho** ou **Descontinuada**. `stable` permanece silencioso. Uma coluna `status` própria, com outros valores (digamos, `Open`), não é afetada — é uma propriedade comum e não recebe nenhum selo.
- **Aviso de desatualização:** depois que `stale_after` passa, **Marcada como desatualizada (desde …)** aparece acima da nota com **Abrir propriedades**. O aviso não altera nada na nota; ele só lembra.
- **Confiança e origem:** uma seção própria no painel de propriedades resume `generated` (Gerada), `verified` (Verificada), `sources` (Fontes, clicável), `status` e `stale_after` (Desatualizada após) e deriva um nível a partir deles — **Não verificada**, **Confirmada pela máquina** ou **Revisada por uma pessoa**. Ela aparece enquanto a IA está ligada neste dispositivo, ou quando a nota traz esses campos.
- **Marcar como revisada:** o botão dessa seção acrescenta seu nome com o instante atual à lista verified (`human:<nome>`); o Plainva pergunta o nome uma vez por vault e o mantém apenas neste dispositivo (pode ser alterado em **Configurações → Vault → Notas e organização → Anotações → Seu nome (anotações e revisões)**). No celular, a mesma ação fica no painel de contexto da nota.

O Plainva define `generated` e `sources` somente onde ele mesmo cria notas — no importador, na captura de e-mail, na sincronização de tarefas, quando você mantém uma resposta da IA com **Manter como nota**, e quando a IA cria uma nota ou uma entrada de banco de dados (como rascunho que você cria, ou na hora com **Aplicar diretamente**); uma nota criada por um agente externo também leva `generated`. O editor nunca sela, e notas existentes não são seladas retroativamente. O contrato dos campos está na [Referência do Formato de Arquivo](File_Format_Reference.md), o contexto em [OKF](OKF.md).

## Ícone do documento e cor do cabeçalho

Toda nota pode ter um ícone (ao estilo do Notion, acima do título, visível também nas abas e na árvore de arquivos) e uma faixa de cor em largura total:

- Na Visualização ao vivo, passe o mouse acima do título: **Adicionar ícone** / **Adicionar cor de cabeçalho** (depois: **Alterar ícone** / **Alterar cor do cabeçalho**) — ou use os comandos de barra **Ícone do documento** e **Cor do cabeçalho**.
- O seletor de ícones tem dois modos — **Emoji** e **Ícones** — que funcionam do mesmo jeito: uma única área superior, uma única busca, **categorias** (abas) nos dois modos e uma seção **Usados recentemente** que sobrevive a um reinício.
- O conjunto tem cerca de **400 ícones selecionados** em dez categorias (Conhecimento e arquivos, Trabalho e tarefas, Tecnologia, Pessoas e contato, Criação e mídia, Dia a dia e casa, Natureza e clima, Viagens e lugares, Dinheiro e números, Símbolos e estados). A busca considera nomes e palavras-chave.
- No modo de ícones você escolhe uma **cor** no topo — a mesma paleta da faixa do cabeçalho, **A** para a cor padrão e o disco com o anel de tons (**Cor personalizada …**) para um valor livre; ela vale para o ícone que você tocar em seguida. A mesma grade aparece em todo lugar em que o Plainva pede uma cor, também no telefone.
- Ambos são armazenados no frontmatter sob `plainva:` (`icon`, `icon_color`, `header_color`) — pura apresentação, que não afeta outros programas.

## Modelos

Defina uma **Pasta de modelos** em **Configurações → Vault → Notas e organização** (**Escolher pasta…** ao lado do campo permite escolher a pasta diretamente no vault). Depois insira modelos com `Ctrl+Alt+T` ou o comando de barra **Inserir modelo**. Os modelos definem por completo o conteúdo dos novos arquivos — inclusive o frontmatter: se um modelo traz seu próprio `type`, o modelo prevalece. Ao inserir em uma nota existente, o frontmatter do modelo é omitido — apenas o conteúdo é inserido.

**Placeholders**: os modelos preenchem placeholders nomeados — sem scripts, sem expressões; nada disso executa código.

| Placeholder | O que insere |
| --- | --- |
| `{{title}}` | O título da nota |
| `{{date}}`, `{{time}}` | Data e hora; com seu próprio formato: `{{date:DD.MM.YYYY}}` |
| `{{date+7}}`, `{{date-1}}` | Uma data deslocada, combinável com um formato |
| `{{yesterday}}`, `{{tomorrow}}` | O dia anterior, o dia seguinte |
| `{{weekday:monday}}`, `{{weekday:next friday}}` | Aquele dia da semana, desta semana ou da próxima; um formato segue os segundos dois-pontos: `{{weekday:monday:DD.MM.}}`. O dia em que a semana começa depende da sua configuração de calendário |
| `{{daily}}`, `{{daily+1}}`, `{{daily-1}}` | Um link para a nota diária de hoje, de amanhã ou de ontem; com seu próprio rótulo: `{{daily+1:Amanhã}}` — "hoje" é o dia em curso segundo **O dia termina às**; numa nota diária ou de reunião, o dia dessa nota |
| `{{folder}}`, `{{vault}}` | A pasta da nota, o nome do vault como o Plainva o mostra (o nome que você deu a ele; se não houver, no desktop, a pasta dele) |
| `{{cursor}}` | Nenhum texto — marca onde o cursor fica posicionado depois |
| `{{prompt:Label}}`, `{{prompt:Label\|Default}}` | Pergunta por um texto (exibido como *Label*) |
| `{{select:Label\|A,B,C}}` | Pergunta com uma lista de opções |
| `{{date_prompt:Label}}` | Pergunta por uma data |
| `{{selection}}` | O texto selecionado — ao inserir um modelo |
| `{{clipboard}}` | A área de transferência — ela chega como uma **pergunta pré-preenchida**, nunca sem que você perceba na nota |
| `\{{date}}` | O próprio placeholder, sem resolver |

**Idioma das datas**: os nomes de dias e meses (`dddd`, `MMMM`) seguem o idioma do aplicativo — em uma interface alemã, `{{date:dddd, D. MMMM YYYY}}` escreve *Mittwoch, 29. Juli 2026*. O **nome do arquivo** de uma nota diária permanece deliberadamente em inglês: ele precisa corresponder ao formato que o criou, caso contrário o Plainva deixa de encontrar as notas diárias existentes.

**Inserir em uma nota diária**: um modelo que você insere em uma nota diária preenche `{{date}}`, `{{date+1}}` e `{{daily-1}}` com o dia dessa nota, não com hoje — como ao criar a nota diária a partir do modelo dela. `{{time}}` continua sendo a hora atual; em qualquer outra nota, `{{date}}` é hoje.

Quando um modelo pergunta algo, o Plainva faz **todas** as perguntas em um único diálogo antes de a nota ser escrita — seja ao inserir, seja ao criar; cancelar não cria nada. Só nas notas criadas em segundo plano (na sincronização de tarefas, por exemplo) nada é perguntado: ali as respostas ficam vazias. Um placeholder que o Plainva não conhece permanece visível — assim, um erro de digitação parece um erro de digitação.

**No celular** o mesmo mecanismo funciona: os placeholders são preenchidos, as perguntas de um modelo chegam juntas em uma única folha (cancelar não cria nada), e as regras pasta → modelo e tipo de nota → modelo também se aplicam ali — então uma nota em `Projekte/` começa da mesma forma em ambos os dispositivos. As regras também podem ser definidas no celular (**Configurações → Notas e organização**), e `{{weekday:…}}` segue ali a configuração **Início da semana** em **Configurações → Aparência**; a configuração pertence ao vault aberto e vai com ele para seus outros dispositivos, então o mesmo modelo dá a mesma data em ambos.

**Configurações próprias do modelo**: um modelo pode carregar configurações válidas só para ele — que suas tarefas fiquem fora da visão **Tarefas**, ou a quais bancos de dados ele pertence. Uma nota criada a partir dele não as herda. Notas que você criou a partir de um modelo até a versão 0.8.5 ainda podem carregá-las; a [FAQ](FAQ.md) explica como encontrá-las.

**Modelos por pasta**: em **Configurações → Vault → Notas e organização → Modelos** você associa uma pasta a um modelo — toda nova nota criada ali parte então dele, sem que você escolha nada. A associação também cobre subpastas; quando várias correspondem, vence o caminho mais longo (`Projects/Clients` vence `Projects`). Você associa um modelo a um **tipo de nota** da mesma forma; aplica-se quando nenhuma regra de pasta cobre a nota — a pasta vence o tipo. **Nova nota a partir de modelo …** (clique com o botão direito na árvore de arquivos, a paleta de comandos ou o alternador rápido) permite escolher um explicitamente — isso vence qualquer associação. As associações vivem nas configurações, não nas notas, e viajam para seus outros dispositivos através da sincronização das configurações.

Criar modelos funciona de qualquer lugar: a paleta de comandos (`Ctrl+P`) oferece **Criar novo modelo** (um modelo novo abre para edição) e **Salvar a nota atual como modelo** (copia a nota aberta para a pasta de modelos). Modelos são arquivos Markdown comuns — edite, renomeie ou exclua-os diretamente na árvore de arquivos. No telefone, os dois também estão na paleta de comandos (`>` no campo de busca); para o segundo, abra-a pelo menu **⋮** da nota → **Comandos**.

## Notas diárias

**Nota diária** (barra lateral) ou um clique no **Calendário** cria a nota de hoje usando o **Formato das notas diárias** na **Pasta das notas diárias** configurada, opcionalmente a partir de um modelo.

Uma nota diária também pode conter um **diário**: entradas curtas com hora (`- 14:05 Text`) sob o título **Journal**, escritas com `Ctrl+Shift+J` ou **Entrada de diário** e lidas ao longo de todos os dias na visualização do diário. São linhas de lista comuns — veja [Diário](Journal.md).

## Tarefas, fórmulas, diagramas e notas de rodapé

- **Caixas de seleção de tarefas**: `- [ ] tarefa` é renderizada como uma caixa de seleção em todos os lugares — e no **modo de leitura** você pode clicar nela: o Plainva grava `[x]` ou `[ ]` de volta no arquivo. Uma tarefa concluída aparece esmaecida e riscada — na nota, assim como na visualização de tarefas.
- **Callouts**: uma citação que começa com `> [!tip] Título` (ou qualquer uma das 13 variantes do menu de barra) é desenhada como um único cartão — uma linha fina na cor do callout, um tom suave e o título nessa cor; sem título, o cartão mostra o nome da variante. A aparência é a mesma na visualização ao vivo, no modo de leitura e no telefone; uma citação comum mantém a sua barra.
- **Listas aninhadas**: a partir do segundo nível, uma linha fina sob cada marcador superior mostra quais itens pertencem ao mesmo grupo — na visualização ao vivo e no modo de leitura.
- **Matemática (LaTeX)**: `$E = mc^2$` inline e `$$…$$` como bloco são renderizados como fórmulas no modo de leitura E na visualização ao vivo (KaTeX). Com o cursor dentro de uma fórmula, você vê a sintaxe; clicar em uma fórmula renderizada a abre para edição. Só o modo de código-fonte sempre mostra a sintaxe bruta. Você não precisa decorar o bloco `$$…$$` — o comando de barra **Fórmula (LaTeX)** (`/katex`) o insere e posiciona o cursor dentro dele. Um link wiki `[[…]]` continua sendo um link também entre cifrões: se ele estiver dentro de uma fórmula, o modo de leitura e a visualização ao vivo mostram esse trecho como texto com o link, e não como fórmula (por exemplo `$A[[1,2]]$`).
- **Diagramas Mermaid**: um bloco de código com a linguagem `mermaid` (mais rápido pelo comando de barra **Diagrama Mermaid**, `/mermaid`) é desenhado como um diagrama no modo de leitura e na visualização ao vivo — clicar no diagrama mostra o código para edição:

  ````markdown
  ```mermaid
  graph TD
    Idea --> Note --> Knowledge
  ```
  ````

- **Notas de rodapé**: `Texto[^1]` mais `[^1]: A nota de rodapé.` no final — o modo de leitura renderiza a referência e o aparato de notas de rodapé com marcas de salto. O jeito mais rápido é o comando de barra **Nota de rodapé** (`/footnote`) — ele insere a próxima referência livre e pula direto para a definição no final da nota.
- **Consultas do Tasks**: um bloco de código `tasks` escrito para o Obsidian é desenhado como lista de tarefas na visualização ao vivo e no modo de leitura — você pode marcar as tarefas ali mesmo. A consulta em si fica intacta na nota; veja [Consultas Tasks do Obsidian](Tasks.md#consultas-tasks-do-obsidian).

## Texto da direita para a esquerda

Árabe, hebraico, persa e as demais escritas da direita para a esquerda são compostos automaticamente da direita para a esquerda — parágrafo por parágrafo, sem nenhuma configuração para ligar. Cada parágrafo, título, item de lista, linha de citação e célula de tabela segue a primeira letra depois da sintaxe Markdown: um parágrafo que começa com uma palavra árabe corre a partir da direita, um que começa com uma palavra latina a partir da esquerda, e uma mesma nota pode misturar os dois. Marcadores, caixas de seleção, a barra de citação e o recuo vão para a direita junto com o texto; o `x` de `- [x]` não conta como palavra, então uma tarefa concluída continua à direita. Uma linha sem letras (um número, um item de lista novo e vazio) mantém a direção da linha de cima.

- A mesma regra vale na **Visualização ao vivo**, no **Código Markdown** e no **Modo de leitura**, no computador e no celular, e nos cartões do **Mural** e do **Diário**.
- Blocos de código, fórmulas e as propriedades no topo de uma nota ficam sempre da esquerda para a direita.
- A interface mantém seu idioma e seu layout: nomes na árvore de arquivos, nos resultados de busca e nas listas ficam no lugar e apenas mostram seus caracteres na ordem certa.
- Um parágrafo que começa com uma palavra latina (o nome de um produto, por exemplo) corre da esquerda para a direita. Comece-o com uma palavra do seu idioma e ele vira.

## Imprimir e salvar como PDF

O menu **⋮** do editor e a paleta de comandos (`Ctrl+P`) têm **Imprimir / Salvar como PDF…**: a impressão sempre usa a visualização de leitura (a partir do modo ao vivo/código-fonte, o Plainva muda para ela primeiro). No diálogo do sistema, você pode escolher "Salvar como PDF" em vez de uma impressora.

## Exportando uma nota

- **Exportar como Markdown…** (menu **⋮** do editor ou paleta de comandos): salva uma cópia da nota em qualquer lugar pelo diálogo do sistema — por exemplo, para entregá-la a outro programa. Anexos vinculados (imagens) não são copiados junto; se a nota fizer referência a algum, o Plainva mostra um aviso curto. Se a nota tiver anotações abertas, o Plainva pergunta antes **Incluir as anotações?** — **Como lista no final (legível em qualquer lugar)** ou **Marcadas no texto (CriticMarkup)**; as marcações de âncora invisíveis são removidas em todos os casos.
- **PDF**: use **Imprimir / Salvar como PDF…** (acima) e escolha "Salvar como PDF" no diálogo do sistema.

## Abrindo uma nota em outro editor

Suas notas são arquivos `.md` comuns, então qualquer editor Markdown consegue abri-las. O menu **⋮** do editor tem **Abrir no aplicativo padrão**, que entrega a nota atual ao aplicativo que o seu sistema usa para arquivos Markdown (Byword, MacDown, VS Code e assim por diante). O Plainva continua observando o arquivo, então as edições feitas lá aparecem aqui automaticamente.

## Imagens e anexos

- **Inserir**: comandos de barra **Imagem interna** (buscar e incorporar do vault) ou **Imagem (web)** (por URL). Também: basta **colar** um arquivo da área de transferência (Ctrl+V) — uma imagem tanto quanto um PDF ou uma planilha. E você pode **arrastar arquivos do explorador de arquivos para o editor**: imagens são incorporadas (`![[…]]`), outros arquivos são copiados e vinculados (`[[…]]`). Onde esses arquivos ficam é uma configuração: **Configurações → Seu cofre → Notas e organização → Pasta de anexos** (padrão `Attachments`, com navegador de pastas). Deixe vazio para mantê-los ao lado da nota, como o Plainva fazia antes desta configuração. A pasta viaja com a sincronização de configurações, então computador e telefone arquivam anexos no mesmo lugar.
- **Anexar arquivo…**: o comando de barra **Anexar arquivo…** e a mesma entrada no menu **⋮** da nota abrem a caixa de diálogo de arquivos do seu sistema; no telefone ela fica na folha **＋** como **Arquivo do dispositivo…**. O arquivo é copiado para a pasta de anexos — imagens são incorporadas (`![[…]]`), todo o resto é vinculado (`[[…]]`).
- **O som toca**: um arquivo de áudio incorporado (`.m4a`, `.mp3`, `.wav`, `.ogg`, `.opus`, `.webm`, `.flac`, `.aac`) mostra um reprodutor em vez do seu nome — no editor, no modo de leitura, nos cartões do mural e nas linhas do diário. Por isso o áudio anexado é incorporado como uma imagem (`![[…]]`) e não apenas vinculado. O Plainva não reproduz vídeo; um `.mp4` incorporado aparece como cartão de arquivo (próximo item).
- **Outros arquivos como cartão**: um arquivo incorporado que não é imagem, som nem nota — `![[Contrato.pdf]]`, uma planilha, um arquivo compactado, um vídeo — aparece como um cartão com nome, tamanho e pasta, no editor e no modo de leitura, no computador e no telefone. **Abrir** o entrega ao sistema: no computador, abre o programa definido para esse tipo; no telefone, o menu de compartilhamento oferece os apps que conseguem abri-lo. O Plainva não mostra PDF dentro da nota. Um acréscimo como o `#height=600` do Obsidian depois do nome fica no arquivo e não muda nada. Se o arquivo não estiver no vault, o cartão diz que ele não foi encontrado.
- **Incorporações dentro de HTML** — uma incorporação entre tags HTML (`<p align="center">`, `<details>`) fica como texto no editor, como no modo de leitura e no Obsidian, que não exibe Markdown dentro de HTML. Deixe uma linha em branco dentro do elemento e a imagem aparece.
- **Vincular**: digite `[[` e o Plainva sugere primeiro as notas e, abaixo, em **Anexos**, os arquivos do seu cofre.
- **Visualizar**: arquivos de imagem (PNG, JPG, GIF, WebP, SVG, BMP, AVIF) abrem no visualizador de imagens integrado com **Ampliar**/**Reduzir**, **Ajustar** e **Tamanho real (1:1)**.
- **Editar**: o botão **Editar** abre o editor de imagens com **Cortar**, girar/inverter, **Redimensionar**, ferramentas de desenho (**Caneta**, **Seta**, **Retângulo**, **Texto**) e **Desfazer**/**Refazer**. Salve no local ou **Salvar como cópia…**. Os formatos editáveis são PNG, JPG e WebP; outros formatos abrem somente para visualização.
- **Arquivos de texto** abrem dentro do Plainva: `.txt`, `.csv`, `.json`, `.yaml`, código-fonte e afins. Se o seu cofre precisar de mais, adicione as extensões em **Configurações → Seu cofre → Notas e organização → Mais arquivos de texto** — a lista só pode acrescentar, nunca remover. Se o início do arquivo mostrar que ele não é texto, o Plainva não o exibe e oferece o programa padrão: exibi-lo e salvá-lo o danificaria. O mesmo vale para um arquivo — também uma nota — escrito em outra codificação que não UTF-8, como Windows-1252: o Plainva mostra **Este arquivo não é texto** e não grava nada por cima dele. Um arquivo aberto assim mantém suas quebras de linha e seu BOM ao ser salvo, como uma nota — ele é seu, não do Plainva. A única exceção é um arquivo com as quebras de linha antigas do Mac (um retorno de carro sozinho): o Plainva o salva com LF na primeira alteração e avisa você. Ao editar, o Plainva colore o texto de acordo com a extensão do arquivo — o mesmo destaque de sintaxe que um bloco de código dentro de uma nota recebe. As ferramentas de nota permanecem desativadas: sem Visualização ao vivo, sem cabeçalho de propriedades, sem `[[links]]`, sem menu "/". Localizar e substituir permanece, porque é um recurso de texto e não um recurso de nota. No celular, **Mais arquivos de texto** fica no mesmo lugar.
- Outros anexos abrem no programa padrão do sistema com um clique — na árvore de arquivos assim como por um `[[link]]`, um favorito ou a busca.

## E o Obsidian?

Tudo permanece Markdown padrão com frontmatter padrão. O Obsidian abre os arquivos por completo; ele mostra a chave agrupada `plainva:` como um objeto não editável no painel de propriedades — isso é intencional e inofensivo.

## Veja também

- [Bancos de Dados (.base)](Databases_Base.md) — notas como tabela, quadro ou calendário
- [OKF](OKF.md) — o que `type`, a versão do bundle e os campos do OKF 0.2 significam
- [Busca](Search.md) e [Atalhos de Teclado](Keyboard_Shortcuts.md)

## Formatar uma seleção

Quando uma seleção abrange várias linhas, **negrito**, *itálico*, tachado, destaque e código em linha são aplicados separadamente a cada linha não vazia. Prefixos de lista, citação, título e tarefa ficam fora dos marcadores. Links continuam em uma linha porque um rótulo multilinha não é Markdown portátil.

Um título ATX e uma tarefa GFM são tipos de bloco alternativos. O Plainva não grava uma combinação inválida. A formatação em linha funciona nos dois; use `- [ ] **Tarefa importante**` para destacar o título.

## Incorporar seções e blocos

`![[Nota#Título]]` exibe a seção e seus subtítulos até o próximo título do mesmo nível ou superior. `![[Nota#^block-id]]` exibe o parágrafo, item de lista ou bloco anterior a um ID em uma linha separada. Um link comum `[[Nota#^block-id]]` também salta até esse ponto no modo de leitura.

Para títulos repetidos, use uma hierarquia única (`#Projeto#Resultado`) ou uma âncora numerada (`#resultado-1`). Destinos ausentes ou ambíguos mostram uma mensagem, e a origem continua acessível. O aninhamento é limitado; exemplos de código não executam incorporações. No telefone, seções e blocos não são cortados nas quatro linhas da prévia geral de notas. Os arquivos existentes permanecem inalterados.

## Usar listas

Um item de lista só é recolhido após concluir um toque ou clique no marcador. Arrastar, rolar, cancelar o contato ou usar vários dedos não o recolhe. O recuo permanece estável ao trocar a fonte ou usar janelas estreitas; o texto-fonte, as tabulações e a posição do cursor são preservados.

## Barras de seleção visíveis

No desktop, a barra de formatação acompanha a seleção durante a rolagem e mantém uma margem das bordas; quando falta espaço, muda para o outro lado da seleção ou distribui os botões em mais linhas. No celular nada flutua sobre uma seleção, porque ali aparece o menu do próprio sistema: ao escrever, **Código inline**, **Destaque** e **Link** entram na barra de edição enquanto houver texto selecionado; ao ler, **Copiar**, **Selecionar tudo** e as ações disponíveis de edição, comentários e IA ficam em uma barra na borda inferior da tela, cada uma como seu símbolo com uma palavra curta embaixo.

## Completar propriedades

Ao adicionar uma propriedade, nomes conhecidos aparecem com tipo e frequência. Nomes existentes e reservados são excluídos. O tipo da base correspondente tem prioridade, seguido pelo tipo indexado e pelo registro local. Sugestões de texto e listas vêm da pasta da nota; “Pesquisar em todo o cofre” amplia o escopo. As listas oferecem valores individuais. Opções definidas pela base permanecem exclusivas, mesmo quando a lista está vazia. A entrada livre continua disponível; apenas uma edição confirmada altera a nota. Textos e listas mantêm seu tipo nas propriedades e células de bases, no desktop e no celular.

### Abrir imagem

**Abrir imagem** está disponível para imagens locais na leitura, prévia e menu de contexto. No visualizador móvel, use dois dedos, toque duplo ou botões; **Redefinir zoom** mostra a imagem inteira. Voltar retorna à nota. Pressionar a imagem incorporada mantém as ações do sistema e a seleção de regiões para comentários.

## Notas muito grandes

Uma nota pode crescer tanto que um dispositivo não consegue mais lê-la formatada: uma tabela com milhares de linhas, uma lista com dezenas de milhares de itens, megabytes de texto em um parágrafo. Para que ela ainda assim abra em qualquer dispositivo, o Plainva lê as partes mais pesadas como texto simples. Num computador esse limite fica cerca de quatro vezes mais alto que num celular, que tem menos memória. Acima da nota aparece **Esta nota é muito grande. Uma parte é exibida como texto.**; o ⓘ ao lado explica o que isso significa, e **Ir até lá** leva você no editor ao primeiro lugar assim.

Nessas partes falta apenas a formatação: tabelas, listas, links e ênfases aparecem como texto-fonte. No mais, o texto conta como qualquer outro: a busca o encontra, seus links aparecem nos backlinks e no grafo, suas tags e tarefas são encontradas, e ao renomear uma nota o Plainva também reescreve seus links. Se a sequência `]:` aparecer em qualquer lugar de uma nota assim — numa nota de rodapé (`[^1]: …`), numa referência (`[1]: https://…`), mas também em código —, o Plainva às vezes não lê links e tags nos parágrafos com colchetes: o que uma nota de rodapé ou uma referência em outro lugar da nota faz com esses colchetes, o Plainva não tem como saber ali. Ao renomear uma nota, o Plainva avisa se deixar links ali. Títulos e propriedades são mantidos pelo maior tempo possível; um título com uma referência como `[texto][1]` pode aparecer no sumário, na busca e como destino de link como está escrito, se o próprio título ou a definição estiver numa parte exibida como texto. Divida a nota em várias e tudo volta a ser formatado.

Algumas partes o Plainva não lê nem mesmo em pedaços; então aparece **Uma parte desta nota é exibida como texto, e os links dela não são lidos.** acima da nota. Isso acontece com um único parágrafo grande demais até para isso (a partir de cerca de um quarto de megabyte sem linha em branco, também dentro de uma citação; numa citação cuja profundidade muda de uma linha para outra, já a partir de uns 100 kilobytes; num computador esses limites são pelo menos uma vez e meia mais altos) e com um bloco que não pode ser dividido nos itens de uma lista, como uma lista longa sob um único item, e com o restante da nota depois de uma única linha de mais de uns 50 megabytes (num computador, uns 200). Raramente, o Plainva não consegue determinar com certeza como uma nota está estruturada; então tudo abaixo das propriedades dela é uma dessas partes. Os links dessa parte ficam então de fora dos backlinks e do grafo, e renomear uma nota os deixa como estão; se essa parte nomear a nota renomeada, o Plainva avisa que referências ao nome antigo podem permanecer. A busca a encontra mesmo assim, e suas tarefas são encontradas; suas tags o Plainva não encontra em toda parte assim, para que nenhuma tag errada seja acrescentada. **Ir até lá** leva você até essa parte. Divida a nota em notas menores e ela volta a ser lida — um parágrafo longo também se você o dividir com linhas em branco, uma citação longa se você a dividir em várias citações (com uma linha totalmente vazia, sem `>`), e uma lista longa sob um item também se você subir os itens dela um nível.

Enquanto você escreve numa nota assim, uma parte exibida como texto continua sendo texto até que a nota fique claramente menor: um único caractere não a faz alternar entre texto e formatação.

A primeira leitura de uma nota muito grande pode demorar mais do que antes, por exemplo quando muitos títulos e tarefas se seguem sem linha em branco, ou com uma citação longa sem linha em branco, que o Plainva lê como texto.

**Medir memória** em **Sobre e diagnóstico** descobre que tamanho de nota o seu dispositivo consegue ler: o Plainva lê notas geradas de tamanho crescente e guarda a maior que o dispositivo conseguiu ler. O resultado vai para a exportação de diagnóstico, sem o conteúdo de nenhuma nota; a medição leva até um minuto. Se o dispositivo encerrar o app durante a medição, o Plainva mostra depois em que tamanho ele foi encerrado.
