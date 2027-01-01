# Referência do Formato de Arquivo

Última revisão: 2026-12-31

Esta página é o contrato exato, tal como gravado em disco, para **todo arquivo em um vault do Plainva**. Ela é escrita para que uma ferramenta — outro programa, script ou assistente de IA — possa ler e editar arquivos do vault diretamente, com segurança, sem passar pela interface do Plainva. Se você só usa o app, nunca precisa desta página; as [demais páginas do guia](README.md) cobrem o uso normal.

Tudo aqui é texto UTF-8 puro. Notas são Markdown com frontmatter YAML; bancos de dados são YAML. Nada é proprietário e nada é oculto.

## Regras de ouro (leia primeiro)

1. **A nota é a fonte da verdade. Uma `.base` é apenas uma visualização.** Os *valores* das propriedades vivem no frontmatter das notas individuais — nunca dentro da `.base`. Para alterar um valor, edite a nota.
2. **Notas continuam nativas do Obsidian.** No frontmatter de uma nota, escreva sempre escalares e listas simples (string, número, booleano, data ISO, lista YAML). Nunca escreva um objeto aninhado ou uma flag "ativo/selecionado" em uma nota.
3. **Uma `.base` usa apenas as cinco chaves de nível superior do Obsidian** (`filters`, `formulas`, `properties`, `summaries`, `views`). O Obsidian não entende nenhuma outra chave de nível superior. É por isso que tudo o que é específico do Plainva vive sob subchaves aninhadas `plainva:`.
4. **Preserve o que você não entende.** Chaves desconhecidas devem sobreviver a um ciclo de leitura/escrita sem alterações. Não "limpe" chaves que você não reconhece.
5. **Escreva UTF-8. Um arquivo novo recebe quebras de linha LF e nenhum BOM; um arquivo que já existe mantém as que tem.** O Plainva faz o mesmo: o que ele cria começa com LF e sem BOM, e o que ele encontra mantém suas quebras de linha e seu BOM — ao editar uma nota, só mudam as linhas que você alterou. Um arquivo que mistura os dois tipos de quebra de linha passa, na primeira edição, ao tipo que a maioria das suas linhas tem. Um retorno de carro sozinho como quebra de linha — o que os arquivos antigos de Mac têm — é lido, mas não é mantido: na primeira vez que um arquivo assim é alterado, o Plainva o salva com LF (com CRLF, se a maioria das outras quebras de linha for CRLF) e avisa você.

## O vault em um relance

Um vault é uma pasta comum. Os tipos de arquivo que você vai encontrar:

| Arquivo | O que é | Editável como texto |
|---|---|---|
| `*.md` | Uma nota: frontmatter YAML + corpo em Markdown | Sim |
| `*.base` | Uma visualização de banco de dados sobre notas (YAML) | Sim |
| `index.md` | O sumário gerenciado de uma pasta (nome reservado) | Sim, com cuidado — veja [index.md](#indexmd-sumário-de-uma-pasta) |
| `log.md` | Nome reservado, atualmente sem uso | Deixe intocado |
| imagens, PDFs, … | Anexos | Não (binário) |
| `.plainva/` | Pasta interna do Plainva (backups, estado) | **Não — nunca toque** |

Os nomes reservados `index.md` e `log.md` nunca são notas comuns; não crie conteúdo comum sob esses nomes.

Arquivos e pastas cujo nome começa com ponto — como `.notas.md` ou `.attachments/` — fazem parte do cofre: o Plainva os mantém no índice e os sincroniza como qualquer outro arquivo, mas não os mostra, assim como o Obsidian. Eles não aparecem em nenhuma busca, lista de arquivos, grafo, sugestão, lista de backlinks, lista de tags ou de tarefas, nem em banco de dados. Um link que aponta para um deles continua abrindo-o. A pasta própria do Plainva `.plainva/` e a `.obsidian/` do Obsidian mantêm suas próprias regras.

---

## Notas (`.md`)

Uma nota é um arquivo Markdown. Um bloco opcional de frontmatter YAML (entre duas linhas `---`) bem no topo guarda suas propriedades; o corpo em Markdown vem em seguida.

```markdown
---
type: Note
tags: [project, active]
status: In progress
due: 2026-07-20
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# My Project

A **bold** thought that links to [[Another Note]].

- [ ] First task
```

Um bloco pode estar vazio: `---` seguido diretamente de `---` é um bloco sem propriedades, não dois divisores — o texto da nota começa na linha seguinte. O Plainva não deixa nenhum bloco vazio para trás: quando a última propriedade é removida, as duas linhas `---` somem junto. Elas só permanecem quando o próprio texto começa com uma linha `---`, que de outra forma seria lida como o início de um bloco. Um bloco que só contém um comentário permanece, com o comentário.

Um bloco que o Plainva não consegue ler como propriedades é deixado exatamente como está: texto entre as duas linhas `---` que não é YAML, ou YAML que é uma lista em vez de linhas `chave: valor`. Uma única linha de texto, um número ou um conjunto (`!!set`) entre as duas linhas também é um bloco assim: a busca, os links e os bancos de dados também não leem dele nenhuma propriedade. **Propriedades** avisa isso em vez de não mostrar nenhuma propriedade, e alterar uma propriedade de uma nota assim — ali, em um banco de dados, em um mural, na lista de tarefas, ou o ícone e a cor dela — não muda nada, e o Plainva avisa: **Não foi possível salvar a propriedade**, seguido do motivo. Corrija o bloco no texto da nota e a alteração será aplicada. Um único valor em um formato inesperado não torna um bloco ilegível: o Plainva o lê como está escrito — um `tags:` vazio é uma nota sem tags, um número entre as tags (`- 2024`) é a tag `2024`, um número como `title` é esse título, e um `timestamp` que é uma data é uma propriedade como qualquer outra. `tag` e `alias` no singular são propriedades comuns — como no Obsidian desde a 1.9 —, então uma tag é só o que está em `tags`.

### Campos de frontmatter do OKF

O Plainva segue o OKF (Open Knowledge Format), uma convenção mínima — atualmente na **versão 0.2**. Um campo de nível superior é obrigatório, todo o resto é opcional:

| Campo | Tipo | Significado |
|---|---|---|
| `type` | string | Que tipo de documento é este (`Note`, `Daily Note`, `Project`, …). O único campo que o OKF realmente exige. |
| `generated`, `verified`, `sources`, `stale_after`, `status` | veja abaixo | Os campos de confiança e ciclo de vida do OKF 0.2 — todos opcionais; veja "Confiança e ciclo de vida" logo após esta seção. |
| `okf_version` | string | **Somente no `index.md` raiz**: a versão da convenção que todo o vault segue, por exemplo `"0.2"` (entre aspas para o YAML mantê-la como string). Até o OKF 0.1, o Plainva escrevia esse campo em cada nota individual; desde a 0.2, não faz mais isso. Entradas existentes não são um erro — a atualização do bundle pode removê-las, se solicitado. |

Um arquivo **sem** `type` ainda abre normalmente; ele simplesmente "não é conformante com o OKF". Um `okf_version` ausente de uma nota — ou ainda presente nela — não é uma violação. Ao criar uma nova nota, adicionar `type` é uma boa prática — nada mais é necessário. Veja [OKF](OKF.md) para a justificativa completa.

### Confiança e ciclo de vida (OKF 0.2)

O OKF 0.2 acrescenta cinco campos de nível superior **opcionais** com os quais uma nota diz de onde veio, se alguém a revisou e se ela ainda vale. O Plainva lê todos eles; ele os escreve sob regras fixas (veja abaixo).

| Campo | Formato | Significado |
|---|---|---|
| `generated` | objeto `{ by, at }` | Quem produziu a nota e quando. `at` é um instante ISO 8601 em UTC (`2026-08-21T10:11:12Z`). |
| `verified` | lista de `{ by, at }` | Quem revisou a nota. Uma lista, porque cada revisão é acrescentada — o histórico de revisões permanece; a entrada mais recente é a que vale. |
| `sources` | lista de `{ resource, id?, title?, … }` | Do que a nota foi feita. `resource` é um identificador (uma URL, `mid:<Message-ID>` de um e-mail, um caminho de arquivo); outras chaves são permitidas. |
| `stale_after` | data (`2026-12-31`) ou instante | A partir de quando o conteúdo conta como desatualizado. Informação pura — o Plainva mostra um aviso e não altera nada. |
| `status` | `draft` \| `stable` \| `deprecated` | O estado do ciclo de vida. Exatamente esses três valores; `draft` e `deprecated` aparecem como um selo, `stable` permanece silencioso. |

**Autores** (`by` em `generated` e `verified`) seguem uma convenção: uma pessoa é `human:<nome>`, um programa é `<produtor>/<versão>`. O Plainva escreve `plainva-import/<version>`, `plainva-mail-capture/<version>`, `plainva-task-sync/<version>` e, para a IA, `plainva-ai/<modelo>` — e, para uma revisão, `human:<seu nome>`. Quando outro autor cria a nota, ela traz o identificador dele neste dispositivo: `mcp:<cliente>` para um programa pelo servidor MCP do Plainva, `acp:<agente>` para um agente externo, `script:<nome>` para um script.

Exemplo de uma nota importada e depois revisada:

```markdown
---
type: Note
generated:
  by: plainva-import/0.6.7
  at: 2026-08-21T10:11:12Z
sources:
  - resource: https://example.org/article
    title: Article
verified:
  - by: human:Marco
    at: 2026-08-22T08:00:00Z
status: stable
stale_after: 2027-08-21
---
```

**Regras de escrita — quem define o quê:**

- `generated` e `sources` são escritos apenas pelos caminhos de escrita **automáticos** do Plainva: o importador (um instante por execução; o relatório de importação também o traz), a captura de e-mail (com `sources: [{ resource: "mid:<Message-ID>" }]` quando a mensagem tem um Message-ID estável), a sincronização de tarefas (somente quando ela cria uma nota — uma sincronização posterior deixa o selo intacto), **Manter como nota** numa resposta da IA (com as páginas, notas e imagens lidas como `sources`) e cada nota e entrada de banco de dados que a IA, um programa pelo servidor MCP ou um script cria como rascunho — seja você quem cria o rascunho, seja ele criado na hora com **Aplicar diretamente** (com `sources` onde o rascunho os indica). Uma nota criada por um agente externo traz apenas `generated`. Uma alteração numa nota existente nunca sela.
- `verified` é escrito apenas por **Marcar como revisada** (desktop: a seção **Confiança e origem** do painel de propriedades; celular: o painel de contexto da nota) — e ele é acrescentado em vez de sobrescrito.
- O editor nunca toca nesses campos por conta própria, e **notas existentes nunca são seladas retroativamente**. Um campo ausente significa apenas: nenhuma declaração.
- `status` e `stale_after` são seus para definir (como propriedade ou diretamente no frontmatter). Um valor fora de `draft`/`stable`/`deprecated` — digamos, a coluna `status: Open` de um banco de tarefas — **não** é um estado de ciclo de vida, mas uma propriedade comum; o Plainva não mostra nenhum selo para ela.
- Ferramentas e scripts que criam notas devem definir `generated` com seu próprio autor (`<sua-ferramenta>/<versão>`) e preservar sem alteração os campos de confiança que não conhecem.

### Serialização dos valores de propriedade

Cada chave de frontmatter é uma propriedade. Escreva o valor na forma YAML nativa do seu tipo:

| Tipo de propriedade | Forma YAML | Exemplo |
|---|---|---|
| Texto | string escalar | `title: Hello` |
| Número | número | `priority: 3` |
| Caixa de seleção | booleano | `done: true` |
| Data | string de data ISO | `due: 2026-07-20` |
| Data e hora | string de data e hora ISO | `at: 2026-07-20T14:30:00` |
| Lista | lista YAML de strings | `authors: [Ada, Alan]` |
| Tags | lista YAML de strings | `tags: [project, active]` |
| Seleção / Status | string escalar única | `status: Done` |
| Seleção múltipla | lista YAML de strings | `labels: [urgent, later]` |
| URL / E-mail / Telefone | string escalar | `site: https://example.org` |
| Relação (única) | **string** de link wiki | `project: "[[Project Alpha]]"` |
| Relação (múltipla) | lista YAML de strings de link wiki | `related: ["[[A]]", "[[B]]"]` |

O valor "ativo" de uma propriedade de Seleção/Status é apenas esse escalar simples. A *paleta de opções permitidas* e suas cores **não** vivem na nota — elas vivem na `.base` que a governa (veja [Opções e cores](#opções-e-cores)). Isso mantém a nota 100% nativa do Obsidian.

> Coloque valores de link wiki entre aspas (`"[[X]]"`). Um `[[X]]` sem aspas é uma sequência de fluxo YAML e não será interpretado como você pretende.

### O namespace `plainva:` em notas

Extras específicos do Plainva para notas são agrupados sob uma única chave `plainva:` para que outros editores possam ignorá-los:

| Chave | Valor | Significado |
|---|---|---|
| `icon` | grafema de emoji, ou `lucide:<nome-kebab>` | Ícone do documento (estilo Notion) |
| `icon_color` | cor hex (`#rgb` / `#rrggbb` / `#rrggbbaa`) | Tonalidade para um ícone `lucide:` (emojis a ignoram) |
| `header_color` | cor hex | Faixa de cabeçalho em largura total |
| `tasks` | `false` | Exclui as caixas de seleção desta nota da [visualização de Tarefas](Tasks.md) |
| `templateFor` | lista de links wiki para arquivos `.base` | Atribui um **modelo** aos bancos de dados listados (só faz sentido para notas dentro da pasta de modelos) |
| `pim` | mapeamento (veja abaixo) | Âncora que vincula a nota a um evento de calendário, tarefa ou e-mail externo |
| `events` | lista de mapeamentos (veja abaixo) | Vincula um item de banco de dados ao compromisso como o qual ele foi colocado no calendário |
| `ai` | mapa `{cloud, web}`, cada um `allow` ou `deny` | Regra de privacidade de IA desta nota (veja abaixo) |

Todos são opcionais. Se você não escrever nenhum deles, omita a chave `plainva:` inteiramente. Valores inválidos são ignorados na leitura, nunca tratados como erro.

`pim` é a âncora das integrações de PIM (veja [Calendário & tarefas externas](Calendar_and_Tasks.md) e [Captura de e-mail](Email_Capture.md)). É um pequeno mapeamento gravado pelo Plainva quando uma nota espelha um objeto externo: `uid` mais a origem, e, dependendo do tipo, `calendar` (notas de reunião), `kind: task` + `list` (tarefas sincronizadas) ou `kind: email` + `mailbox` (e-mails capturados). Ferramentas devem preservá-lo inalterado; excluir a âncora apenas desvincula a nota do seu objeto remoto (nada é excluído remotamente com isso). Exemplo:

```yaml
plainva:
  pim:
    kind: task
    uid: MTIzNDU2
    list: MDEyMzQ1
    provider: caldav
    identity: https://cloud.example.com:alice
    account: 3f9c21ab
```

**O que descreve a origem.** Para uma tarefa, o que conta é `uid` e `list` — um `uid` é único em UM provedor, não entre dois. `provider` (`google`, `microsoft`, `caldav`) e `identity` (a identidade verificada da conta, quando o provedor oferece uma) restringem ainda mais, e ambos sobrevivem a uma reconexão. `account` é o id LOCAL da conta: o Plainva ainda o grava para que versões mais antigas consigam ler a âncora, mas não o compara mais — ele é gerado novamente a cada conexão, e é exatamente por isso que uma conta reconectada costumava importar suas tarefas uma segunda vez. Se você mesmo escrever âncoras, defina `uid` e `list`; `provider`/`identity` são recomendados, `account` não é necessário. O Plainva acrescenta `recurring: true` a uma âncora de tarefa assim que vê o provedor trazer a tarefa de volta (concluída e depois reaberta com o mesmo `uid` e uma data posterior — ou, quando o próprio provedor indica que a tarefa se repete, como faz um lembrete no iPhone, simplesmente aberta com o mesmo `uid` e uma data posterior). A chave é puramente informativa, nunca é comparada e pode ser removida.

**O nome do arquivo não faz parte da identidade.** Uma tarefa espelhada tem o nome do seu título (`<título>.md`, com o mesmo título `<título> 2.md` e assim por diante); a associação é feita apenas pela âncora. Ferramentas podem renomear e mover o arquivo desde que a âncora permaneça. Nomes no formato `<título> — <16 ou 64 dígitos hexadecimais>.md` vêm das versões do Plainva de 12 a 24 de setembro de 2026: os dígitos são o início de um SHA-256 sobre provedor, identidade, lista e `uid`. A visualização de tarefas oferece uma vez renomeá-los pelo título — só quando os dígitos correspondem à âncora no mesmo arquivo.

`events` é escrito por **Adicionar ao calendário** (veja [Calendário & tarefas externas](Calendar_and_Tasks.md)): um mapeamento por compromisso como o qual o item foi colocado no calendário. Exemplo:

```yaml
plainva:
  events:
    - uid: 7f3c9a2e-5b1d-4e8a-9c0f-2d6b8e4a1c37
      account: 3f9c21ab
      calendar: personal
      dateField: due
      start: 2027-03-11 20:00
      at: 2027-03-11T19:00:00Z
```

`uid` é o id do compromisso no provedor, `account` o id local da conta e `calendar` o calendário em que ele foi criado. `dateField` nomeia a propriedade que guarda a data do item: quando o compromisso é movido, o Plainva escreve a nova data ali. `start` é a data (`YYYY-MM-DD`) ou a data e hora (`YYYY-MM-DD HH:MM`) escritas ali por último, no horário local do dispositivo que as escreveu. `at` é o início do compromisso como instante em UTC, ao minuto, exatamente no formato `YYYY-MM-DDTHH:MM:00Z`. O Plainva só o escreve para um compromisso com horário cujo início é um instante fixo, e nunca para um compromisso de dia inteiro ou sem fuso horário próprio. Uma mudança é julgada por `at`, então o mesmo compromisso lido em outro fuso horário não é uma mudança. O Plainva tira `at` apenas do próprio compromisso, nunca de `start`.

Ferramentas devem deixar `at` inalterado. Um item sem `at` foi escrito antes de `at` existir: o Plainva compara `start` com o horário do compromisso e, onde coincidem, preenche `at` a partir do compromisso. Um valor que não esteja exatamente nesse formato conta como ausente. Um valor nesse formato, mas alterado para outro instante, não se distingue de um real: a próxima sincronização o toma por uma mudança e escreve a data real do compromisso, `start` e `at`. O valor alterado nunca vira a data. Alterar à mão a propriedade de data ou `start` não escreve nada no compromisso. Se o item traz `at`, a próxima sincronização deixa os dois até que o próprio compromisso se mova. Sem `at` (um compromisso de dia inteiro, um sem fuso horário próprio, um item mais antigo), o Plainva compara `start` com o horário do compromisso e, onde diferem, escreve de volta a data do compromisso. Um item sem `uid` ou `dateField` válidos é ignorado. Remover um item de `events` apenas desvincula a nota do seu compromisso; nada é excluído no provedor.

`templateFor` é o contrato de campo da atribuição de modelo (veja [Bancos de Dados (.base)](Databases_Base.md)): em uma nota dentro da pasta de modelos, ele lista os bancos de dados cujo menu **Entrada** mostra o modelo por padrão. Os valores são links wiki completos, incluindo a extensão `.base` — sem qualificação (`"[[Tasks.base]]"` corresponde ao arquivo desse nome em qualquer pasta, portanto continua funcionando mesmo que o arquivo apenas mude de pasta) ou qualificados por caminho (`"[[Projekte/Tasks.base]]"` corresponde exatamente a esse caminho). O Plainva grava links sem qualificação e só os qualifica por caminho quando existem dois arquivos `.base` com o mesmo nome. Um escalar em vez de uma lista é tolerado. Ao criar um item a partir do modelo, `templateFor` — diferente das demais chaves `plainva:` — **não** é copiado para a nova nota.

### Regra de privacidade de IA (`plainva.ai` e `.agent/`)

`plainva: { ai: … }` diz para onde o conteúdo da nota pode ir quando há IA envolvida:

- `cloud: deny` — nunca para um destinatário de IA na nuvem: nem o texto, nem o título, o nome do arquivo, o texto de link ou um resumo. Modelos locais no dispositivo continuam permitidos.
- `web: deny` — nunca numa tarefa que também use a web.

```yaml
plainva:
  ai:
    cloud: deny
```

As regras para pastas inteiras ficam em `.agent/policy.yml`. O valor da própria nota vence; senão, a regra de pasta mais próxima:

```yaml
folders:
  Private/: { cloud: deny }
  Research/: { web: deny }
```

Além de `cloud` e `web`, uma pasta pode ter `write: direct` — **Alterar sem perguntar**: o assistente de IA pode alterar e criar notas ali diretamente. `write: ask` retira isso para uma subpasta; sem a chave, toda pasta pergunta. Não é uma regra de privacidade e não aparece em nenhuma nota.

`true`/`false` valem como `allow`/`deny`; qualquer outro valor é ignorado e nunca libera nada. O restante da pasta oculta `.agent/` — skills (`skills/<name>/SKILL.md`), memória e notas de conversa — pertence ao assistente do Plainva. O Plainva só segue um arquivo novo ou alterado ali depois que o usuário o aprova naquele dispositivo; por isso, uma ferramenta só deve escrever em `.agent/` se o usuário pedir exatamente isso.

### A memória do assistente (`.agent/active_memory.md`, `.agent/MEMORY.md`)

Dois arquivos Markdown guardam o que o assistente deve saber sobre o usuário: `.agent/active_memory.md` entra em toda nova conversa, `.agent/MEMORY.md` é consultado quando uma pergunta precisa. Uma entrada é um item de lista de nível superior (`-`, `*` ou `+`); linhas recuadas continuam a entrada, os títulos agrupam as entradas, e um bloco YAML no topo do arquivo e os blocos de código são ignorados. O que o Plainva sabe sobre uma entrada fica em um único comentário HTML depois dela:

```markdown
- I bill per day, not per hour. <!-- plainva: added=2026-10-09; by=assistant; source=Offer for Harbour Studio; deny=cloud,web -->
```

- `added` — o dia em que a entrada foi adicionada (`YYYY-MM-DD`).
- `by` — `user`, ou `assistant` quando o usuário aceitou um rascunho.
- `source` — o título da conversa de onde veio um rascunho.
- `deny` — `cloud`, `web` ou ambos: os destinatários que não podem receber a entrada, como em uma nota.

Uma ferramenta que escreve uma entrada a mantém em uma linha de no máximo 500 caracteres e deixa os comentários das outras entradas como estão. Um comentário danificado — não fechado, presente duas vezes ou que nomeia uma regra que o Plainva não conhece — mantém a entrada longe de todos os modelos. Uma entrada sem comentário não tem regra própria, por isso uma ferramenta nunca deve apagar o comentário de uma entrada que reescreve. O que o assistente deve fazer não se escreve aqui: regras são linhas do `AGENTS.md`.

### O registro de aprendizado (`.agent/logs/learning.md`)

Uma linha para tudo o que foi aceito a partir de uma sugestão do assistente — uma nova habilidade, outras instruções para uma habilidade, uma regra em `AGENTS.md` — e para cada retorno a uma versão anterior de uma habilidade: a data e a hora até o minuto, o que mudou e o título da conversa de onde veio. O Plainva acrescenta linhas e não lê nenhuma delas de volta.

```markdown
- 2026-10-09 10:14 · skill `offer-check`: other instructions, from an accepted suggestion — from the conversation "Offer for Harbour Studio"
```

O arquivo é uma lista sob um título e pode ser encurtado ou excluído. Ele não contém nenhuma palavra do modelo que fez a sugestão e nunca o nome dele. Ao passar de 100.000 caracteres, o Plainva descarta as linhas mais antigas da lista.

### Links

- **Link wiki:** `[[Nome da nota]]` — resolvido pelo nome da nota em todo o vault. Com âncora de título: `[[Nota#Seção]]` — um clique abre a nota **naquele título**; `[[#Seção]]` salta dentro da nota atual, e um slug no estilo do GitHub (`[[Nota#cool-header]]`) também é resolvido. Com referência de bloco: `[[Nota#^id]]` para uma linha que termina em `^id`. Com texto de exibição: `[[Nota|texto exibido]]`.
- **Como o destino de um link wiki é resolvido** — do mesmo jeito para um clique, uma incorporação, uma relação, o grafo e os backlinks, no desktop e no celular. Nesta ordem: (1) um caminho explícito — `/Pasta/Nota` a partir da raiz do vault, `./Nota` ou `../Pasta/Nota` a partir da pasta da nota que contém o link — e nada mais para um destino assim; (2) o caminho no vault como está escrito — um arquivo escrito exatamente assim —, depois a nota nesse caminho (`.md`); (3) o final do caminho de uma nota: o nome do arquivo sozinho ou com pastas na frente (`Clientes/Carta` encontra `Projetos/Clientes/Carta.md`); (4) um arquivo que não é uma nota (`plan.pdf`, `Tasks.base`, `LICENSE`), pelo caminho ou pelo final do caminho — depois das notas, de modo que um destino sem extensão é uma nota sempre que houver uma; (5) o `title` das propriedades de uma nota. Os nomes são comparados sem diferenciar maiúsculas de minúsculas, e a forma composta e a decomposta de uma letra contam como o mesmo nome. Se vários arquivos correspondem: primeiro a grafia como está escrita, depois o caminho lido a partir da pasta da nota que contém o link (para um nome simples, a nota ao lado), depois o caminho mais curto, depois a ordem alfabética. Os passos 1 a 4 também são a forma como o Obsidian encontra um arquivo, embora ele possa escolher outro quando vários têm o mesmo nome; um link pelo `title` (passo 5) só funciona no Plainva — por isso os seletores do Plainva escrevem o nome do arquivo.
- **Link Markdown:** `[texto](destino)`. O destino é lido primeiro a partir da pasta da nota que contém o link — o arquivo escrito exatamente assim, depois a nota nesse caminho (`.md`); se não houver nada ali, ele é resolvido como o destino de um link wiki (passos 2 a 5 acima: o caminho a partir da raiz do vault, o final de um caminho, um arquivo que não é uma nota, o `title`). Um caminho explícito — `/Pasta/Arquivo`, `./Arquivo`, `../Pasta/Arquivo` — indica um lugar, e nada mais é tentado para ele. Um destino que termina em `/` indica uma pasta e leva ao `index.md` dela. A codificação percentual é decodificada (`Minha%20carta.md`), colchetes angulares e um título são lidos como no CommonMark (`[x](<Minha carta.md> "Título")`), e o primeiro `#` escrito começa um fragmento: com `[texto](#cool-header)` ou `[texto](outra.md#cool-header)` o clique cai no título; um `#` que faz parte do nome de um arquivo se escreve `%23`. Links em qualquer um dos três formatos do Obsidian — caminho mais curto, caminho relativo, caminho absoluto no vault — são resolvidos assim; quando um arquivo está no caminho a partir da pasta da nota que contém o link e outro no mesmo caminho a partir da raiz do vault, o Plainva fica com o primeiro, como faz um leitor de Markdown fora do app. O próprio Plainva escreve links Markdown relativos e com codificação percentual (visões gerais de pasta, visões gerais preparadas). A resposta é a mesma para um clique, o grafo e os backlinks, no desktop e no celular.
- **Backlinks** são derivados automaticamente, inclusive a partir de links wiki no frontmatter (é isso que faz relações aparecerem como backlinks).

---

### Dependências (`blockedBy`)

Uma propriedade de nota comum — fora do namespace `plainva:` — seguindo a **RFC 9253**, o vocabulário que o plugin TaskNotes também escreve:

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"   # link wiki para o predecessor
    reltype: FINISHTOSTART        # vocabulário da RFC 9253
    gap: P1D                      # defasagem opcional, ISO 8601
```

- Armazene **apenas uma direção** (o sucessor nomeia seus predecessores). A inversa é derivada; um par armazenado são dois fatos que podem se contradizer.
- `reltype` pode ser `FINISHTOSTART`, `FINISHTOFINISH`, `STARTTOSTART` ou `STARTTOFINISH`. O Plainva **avalia e desenha apenas `FINISHTOSTART`**; os demais permanecem intactos.
- `gap` é uma duração ISO-8601 e é opcional.
- Não escreva um ciclo. O Plainva o recusa e nomeia o caminho que ele fecharia.

## Bancos de dados (`.base`)

Um arquivo `.base` é YAML. Ele armazena uma *visualização* sobre notas — quais notas (fontes), como exibi-las (visualizações), como filtrar e ordenar, e o esquema de colunas. Ele **não** armazena valores de nota. O formato é compatível com o plugin Bases do Obsidian.

### Regras rígidas — violar uma delas faz o Obsidian rejeitar o arquivo inteiro

- **Apenas estas chaves de nível superior:** `filters`, `formulas`, `properties`, `summaries`, `views`. Nunca adicione outra chave de nível superior. (Historicamente, uma chave `columns:` de nível superior quebrava todo arquivo — não reintroduza esse padrão.)
- **Toda visualização precisa de um `name` em string não vazia.**
- **Um objeto `filters` carrega exatamente um entre `and` / `or` / `not` em cada nível** — nunca dois lado a lado.

O próprio Plainva corrige arquivos mais antigos que violam as duas últimas regras na próxima vez que os salva, mas uma ferramenta que escreve diretamente precisa acertá-las de antemão.

### Identificadores de propriedade: quando usar o prefixo `note.`

Isso costuma confundir as pessoas, por isso fica explícito:

| Onde | Forma | Exemplo |
|---|---|---|
| Chaves do mapa `properties:` | com prefixo | `note.status`, `file.name` |
| Lista `order:` de uma visualização | com prefixo | `[file.name, note.status]` |
| `sort[].property` de uma visualização | com prefixo | `note.due` |
| Dentro de expressões de **filtro** | **sem prefixo** | `status == "Done"` |
| Dentro de subchaves `plainva` (`groupBy`, `dateField`, `endField`, `subItemsProperty`) | **sem prefixo** | `groupBy: status` |

Regra geral: os campos estruturais *voltados para o Obsidian* usam `note.<key>` (e `file.<x>` para embutidos como `file.name`, `file.folder`, `file.mtime`); tudo dentro de uma **fórmula de filtro** ou de um **bloco `plainva`** usa a chave de frontmatter sem prefixo.

### Chaves de nível superior

- **`filters`** — quais notas pertencem a este banco de dados. No Plainva, isso contém apenas as **fontes** (pasta/tag); as condições de filtro de propriedade são armazenadas por visualização em `views[i].filters`. Veja [Filtros](#filtros).
- **`properties`** — o esquema de colunas, indexado pelo id da propriedade. Subchaves nativas do Obsidian como `displayName` (rótulo do cabeçalho da coluna) são permitidas e preservadas; toda a riqueza do Plainva vive sob `properties[id].plainva`.
- **`views`** — uma lista ordenada de visualizações. Cada uma precisa de `name` e `type`.
- **`formulas`** — um recurso do Obsidian. O Plainva não cria essas entradas, mas as preserva intocadas.

### O mapa de subchaves `plainva:`

Tudo o que é específico do Plainva tem namespace. Três locais:

**`properties[<note.key>].plainva`** — por coluna:

| Chave | Valor | Significado |
|---|---|---|
| `input` | um dos tipos de entrada abaixo | O tipo de campo da coluna |
| `options` | lista de objetos de opção | Valores selecionados para seleção/status/seleção múltipla |
| `relationBase` | caminho `.base` vault-relativo | Banco de dados de destino da relação (veja [Relações](#relações-o-contrato-de-duas-vias)) |
| `relationLimit` | `one` | Cardinalidade: link único. Omita para ilimitado. |
| `reverseOf` | `{ base, property }` | Marca uma coluna de **relação reversa calculada** (sem `input`) |
| `rollup` | `{ through, of, fn, where }` | Marca uma coluna de **agregação calculada** (sem `input`) — veja abaixo |
| `previousKeys` | lista de chaves simples anteriores (máx. 8) | Rastro de renomeação: um comentário ancorado a esta coluna volta a encontrá-la após uma renomeação. Preserve; nunca invente entradas. |

**`views[i].plainva`** — por visualização:

| Chave | Valor | Significado |
|---|---|---|
| `render` | `board` / `calendar` / `timeline` / `graph` / `pinboard` | Tipo de visualização exclusivo do Plainva (veja abaixo) |
| `groupBy` | chave de propriedade sem prefixo | Coluna de agrupamento do quadro |
| `dateField` | chave de propriedade sem prefixo | Data de início do calendário/linha do tempo |
| `endField` | chave de propriedade sem prefixo | Data de término da linha do tempo |
| `coverImage` | chave de propriedade sem prefixo | Propriedade de imagem de capa da galeria |
| `subItemsProperty` | chave de propriedade sem prefixo | Coluna pai de autorrelação para o aninhamento de subitens |
| `widths` | mapa de id → px | Larguras de coluna |
| `dateFormat` | string | Formato de data por visualização (`default` é implícito — omita) |
| `boardColorMode` | `column` | Quadro: tinge a coluna inteira com a cor do seu grupo (`chip` — apenas o chip do cabeçalho — é implícito; omita) |
| `boardLaneBy` | chave de propriedade sem prefixo | Raias do quadro: o segundo eixo de agrupamento |
| `boardWipLimits` | mapa de valor do grupo → número | Quadro: limite de trabalho em andamento por coluna |
| `colorBy` | chave de propriedade sem prefixo | As barras da linha do tempo e os cartões do quadro assumem a cor da opção desta propriedade (no quadro, a cor própria da nota vence) |
| `pinboardOrder` | lista de caminhos vault-relativos | Ordem manual dos cartões do mural NÃO fixados |
| `pinboardPinned` | lista de caminhos vault-relativos | Cartões fixados; a ordem da lista é a ordem da seção |
| `pinboardFilterBy` | `tags` ou uma chave de seleção múltipla sem prefixo | Origem dos marcadores da barra de chips do mural (`tags` é implícito — omita) |

Além do bloco `plainva`, uma visualização pode carregar um objeto nativo **`views[i].filters`** — os **filtros de propriedade por visualização** (a mesma gramática de raiz única `and`/`or`/`not` do `filters` no nível do arquivo). O Plainva armazena aqui as regras de filtro de propriedade, um conjunto por visualização, de modo que cada visualização filtra de forma independente; o `filters` no nível do arquivo então mantém apenas as fontes. O Obsidian aplica `views[i].filters` nativamente, por visualização.

**`views[0].plainva`** — chaves válidas para o arquivo inteiro, permitidas **somente na primeira visualização**:

| Chave | Valor | Significado |
|---|---|---|
| `fileIconColor` | cor hex | Tonalidade do ícone do banco de dados (árvore/abas/cabeçalho) |
| `newItemFolder` | pasta vault-relativa | Onde o botão "Novo" armazena novos itens |
| `newItemTemplate` | caminho `.md` vault-relativo | Modelo padrão para novos itens |
| `contextFilters` | lista de chaves de propriedade simples | Filtros de autorreferência ("Esta nota") — veja abaixo |
| `taskList` | `"<id da conta> <id da lista>"` | Lista de tarefas do provedor onde as tarefas novas também são criadas — veja abaixo |

`contextFilters` é o equivalente do Plainva ao filtro "this page" do Notion. Cada entrada é uma chave de propriedade; quando o banco de dados está incorporado em uma nota, suas linhas ficam filtradas para essa nota hospedeira através dessa propriedade (resolvido através do índice de links — uma propriedade de relação própria ou de link wiki simples corresponde a linhas que apontam para o hospedeiro, uma coluna reversa calculada corresponde ao que o hospedeiro aponta). Ele deliberadamente **não** é gravado nos `filters` nativos, então o Obsidian o ignora e mostra todas as linhas; se aberto de forma autônoma no Plainva, ele também é descartado (sem hospedeiro) e mostra todas as linhas. Várias entradas se combinam com E.

`taskList` indica a lista de tarefas do provedor onde uma tarefa **criada no Plainva** também é criada (Google Tasks, lembretes do iCloud, Microsoft). O valor é o id da conta e o id da lista separados pelo **primeiro** espaço — um id de lista do CalDAV pode conter espaços por si só. Sem a chave, uma tarefa nova continua sendo apenas uma nota. Se o valor deixar de se resolver (conta removida, lista excluída), o Plainva se comporta como se a chave estivesse ausente, em vez de adivinhar outra lista. O Obsidian a ignora.

### Tipos de entrada

`plainva.input` é um dos seguintes:

```
text  number  rating  checkbox  date  datetime
select  status  multiselect
list  tags  url  email  phone
relation
```

Uma coluna calculada de **relação reversa** **não tem** `input` — ela é identificada apenas por `reverseOf`.
Uma coluna **`rating`** guarda no arquivo um **número** simples — `humor: 4` — e é desenhada como pontos. Duas subchaves opcionais controlam isso:

```yaml
    note.humor:
      plainva:
        input: rating
        ratingMax: 5        # 1 a 10, padrão 5
        ratingGlyph: "★"      # um caractere, padrão um ponto
```

A ordenação e o filtro funcionam como em `number`. O Obsidian não conhece `rating` e mostra a coluna como um número — que é o que ela é.

**`file.day`** é um campo virtual: o dia que o **nome de arquivo** de uma nota diária representa, conforme a pasta e o formato do cofre. Não está em **nenhuma** nota, é calculado na consulta e é somente leitura; o único lugar em que serve é o `dateField` de uma visão de calendário ou linha do tempo. O Obsidian não o conhece — uma visão que o use fica vazia lá.

### Agregação

Uma coluna de **agregação** também **não tem** `input`. Ela calcula um valor a partir das notas apontadas por uma coluna de link DESTE banco de dados:

```yaml
properties:
  note.offen:
    displayName: Open
    plainva:
      rollup:
        through: aufgaben      # uma coluna de relação OU reversa deste banco de dados
        of: status             # uma propriedade das notas vinculadas
        fn: countWhere
        where:
          op: "!="             # ==  !=  contains  notContains  >  <  >=  <=
          value: Erledigt
```

- `fn` é um dos seguintes: `count`, `countWhere`, `percentWhere`, `sum`, `average`, `median`, `min`, `max`, `earliest`, `latest`, `checked`, `unchecked`, `empty`, `filled`, `unique`.
- `of` só é omitido para `count`. `where` só é permitido para `countWhere` e `percentWhere`, onde é obrigatório.
- Um operando vazio (`value: ""`) é o operador está-vazio, exatamente como nos filtros.
- **O valor não vive em nenhum arquivo.** Nunca o grave no frontmatter — ele é recalculado a cada consulta, e um valor gravado estaria errado a partir da primeira alteração.
- Uma agregação incompleta ou desconhecida é **descartada** na leitura, em vez de ser tratada como um erro: a coluna fica vazia, o arquivo abre normalmente.
- O Obsidian não conhece a chave e mostra a coluna vazia. O arquivo continua válido.

### Opções e cores

Colunas de Seleção/Status/Seleção múltipla podem carregar uma lista de opções selecionadas. Cada opção:

```yaml
options:
  - value: Open          # required
    color: amber         # optional palette name (see below)
    group: Active        # optional; STATUS only — orders options into stages
  - value: Done
    color: green
    group: Closed
```

`color` é um **nome de paleta**, não uma cor CSS. Nomes válidos: `gray`, `teal`, `blue`, `green`, `amber`, `coral`, `purple`, `pink`. Uma cor desconhecida recorre a uma cor derivada do valor.

### Tipos de visualização

`views[i].type` em disco é um tipo nativo do Obsidian. Renderizações exclusivas do Plainva são escritas como `type: table` mais uma dica `plainva.render`, para que o Obsidian as degrade a uma tabela simples:

| Você quer | `type` em disco | `plainva.render` |
|---|---|---|
| Tabela | `table` | — |
| Lista | `list` | — |
| Galeria | `cards` | — |
| Quadro | `table` | `board` |
| Calendário | `table` | `calendar` |
| Linha do tempo | `table` | `timeline` |

### Filtros

`filters` seleciona quais notas estão no banco de dados e as restringe.

**Condições de fonte** decidem a associação:

- Pasta: `file.folder == "Path/To/Folder"` (vault-relativa; a pasta raiz é `""`).
- Tag: `file.hasTag("project")` (sem `#` à frente).

Múltiplas fontes são simplesmente múltiplas entradas. Nenhum `filters` = toda nota no vault.

**Onde vivem as condições de propriedade:** no nível do arquivo, `filters` se aplica a todas as visualizações. O Plainva, em vez disso, armazena as regras de filtro de propriedade **por visualização** em `views[i].filters` (mesma estrutura de raiz única) e mantém apenas as fontes no nível do arquivo, de modo que cada visualização possa filtrar de forma independente. Ambos são válidos para o Obsidian; uma ferramenta pode escrever qualquer um dos dois. Um arquivo legado com condições de propriedade no nível do arquivo continua funcionando — o Plainva as distribui para cada visualização no próximo salvamento.

**Condições de propriedade** usam nomes de propriedade sem prefixo e estes operadores:

| Operador | Expressão |
|---|---|
| igual a | `status == "Done"` |
| diferente de | `status != "Done"` |
| contém | `contains(labels, "urgent")` |
| não contém | `!contains(labels, "urgent")` |
| maior / menor | `priority > "2"`, `priority < "5"` |
| no mínimo / no máximo | `priority >= "2"`, `priority <= "5"` |
| está vazio | `status == ""` |
| não está vazio | `status != ""` |

**Estrutura (com raiz única!):** um entre `and` / `or` / `not`, cujas entradas são strings de condição — ou um nível de objetos de grupo aninhados `{and:[...]}` / `{or:[...]}` (grupos ao estilo Notion). Exemplo combinando uma fonte, uma condição e um grupo OU:

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
    - 'status != "Done"'
    - or:
        - 'priority == "1"'
        - 'priority == "2"'
```

### Uma `.base` completa e comentada

```yaml
filters:
  and:
    - 'file.folder == "Projects"'          # source: notes in the Projects folder
properties:
  note.status:                             # column id is note.-prefixed
    displayName: Status                    # optional Obsidian column label
    plainva:
      input: status
      options:
        - value: Open
          color: amber
          group: Active
        - value: Done
          color: green
          group: Closed
views:
  - type: table                            # first view: also carries file-wide keys
    name: All projects                     # every view needs a name
    order: [file.name, note.status]        # order uses note.-prefixed ids
    plainva:
      fileIconColor: "#2f6f6f"
      newItemFolder: Projects
  - type: table                            # a board is a native table + render hint
    name: Board
    plainva:
      render: board
      groupBy: status                      # groupBy uses the BARE key
```

---

## Relações (o contrato de duas vias)

Uma relação vincula notas entre si. Isto é o que mais gera erros ao escrever à mão, porque se estende por **três** lugares. Mantenha os três consistentes.

1. **O valor vive no frontmatter da nota de origem**, como um link wiki (ou uma lista deles):

   ```markdown
   ---
   type: Task
   project: "[[Project Alpha]]"
   ---
   ```

2. **A `.base` de origem declara a coluna de relação** (`relationBase` = o banco de dados de destino; `relationLimit: one` para um único link):

   ```yaml
   properties:
     note.project:
       plainva:
         input: relation
         relationBase: Projects.base
         relationLimit: one
   ```

3. **A `.base` de destino pode mostrar o inverso** com uma coluna **calculada**. Seus valores **não** são armazenados em lugar nenhum — são derivados dos links das notas de origem:

   ```yaml
   properties:
     note.tasks:
       plainva:
         reverseOf:
           base: Tasks.base       # the source .base (vault-relative path)
           property: project      # the BARE source property key
   ```

### Exemplo prático: Tarefas ↔ Projetos

**`Tasks.base`**

```yaml
filters:
  and:
    - 'file.folder == "Tasks"'
properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Open
          color: amber
        - value: Done
          color: green
  note.project:
    plainva:
      input: relation
      relationBase: Projects.base
      relationLimit: one
views:
  - type: table
    name: All tasks
    order: [file.name, note.status, note.project]
```

**`Projects.base`**

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
properties:
  note.tasks:
    plainva:
      reverseOf:
        base: Tasks.base
        property: project
views:
  - type: table
    name: All projects
    order: [file.name, note.tasks]
```

**`Tasks/Write proposal.md`**

```markdown
---
type: Task
status: Open
project: "[[Project Alpha]]"
---
# Write proposal
```

**`Projects/Project Alpha.md`**

```markdown
---
type: Project
---
# Project Alpha
```

Resultado: em `Projects.base`, a coluna calculada `tasks` de **Project Alpha** lista "Write proposal", porque o `project` dessa tarefa aponta de volta para ela. Note que `Project Alpha.md` **não tem** chave `tasks:` — o lado reverso é calculado, nunca armazenado.

### O que NÃO fazer com relações

- **Não escreva valores reversos em notas.** Uma coluna `reverseOf` é calculada. Escrever uma chave `tasks:` em `Project Alpha.md` está errado e não sobrevive a um ciclo de ida e volta.
- **Garanta que os destinos do link resolvam.** `"[[Project Alpha]]"` precisa corresponder a um nome de nota existente, ou o link aparece como quebrado.
- **Mantenha os caminhos vault-relativos**, com barras normais e sem `./` à frente (`Projects.base`, `DB/Projects.base`).
- **`reverseOf.property` é a chave de origem sem prefixo** (`project`), não `note.project`.

### Autorrelações e subitens

Para uma relação cujo destino é o mesmo banco de dados, aponte `relationBase` para essa mesma `.base`. Para aninhar filhos sob pais em uma visualização de tabela, defina `views[i].plainva.subItemsProperty` como a chave de relação pai sem prefixo. Ciclos são tratados; com subitens desativados, as linhas permanecem planas e os valores são mantidos.

---

## `index.md` (sumário de uma pasta)

`index.md` é um nome reservado para o sumário de uma pasta.

- **Somente o `index.md` da raiz pode carregar frontmatter**, e apenas `okf_version` — a versão da convenção que o vault segue (atualmente `"0.2"`; ele marca o vault como ativo no OKF). Um vault que ainda declara `"0.1"` é atualizado em **Configurações → Vault → Manutenção → Formato OKF → Versão do bundle → Atualizar…**; o campo legado `okf_version` pode ser removido das notas na mesma etapa. Um `index.md` fora da raiz precisa ser **livre de frontmatter** — frontmatter ali é uma violação de nome reservado.
- Um `index.md` **gerenciado** pelo Plainva termina com o marcador `<!-- plainva:index generated -->` (um comentário HTML, invisível no modo de leitura). Sua presença significa que o Plainva mantém o arquivo atualizado automaticamente. Se você editar esse arquivo à mão, preserve o marcador (e mantenha a forma gerada) ou remova-o deliberadamente para assumir o arquivo permanentemente.
- Listagens geradas são seções de links no formato `* [Título](url/relativa) - descrição`.

Se você estiver gerando uma visão geral de pasta à mão, a escolha segura é **não** adicionar o marcador — assim o Plainva nunca a sobrescreverá.

---

### Visualizações de grafo (`plainva.render: "graph"`)

Uma visualização de grafo é armazenada como qualquer visualização não nativa: `type: table` mais a dica de renderização. Suas opções vivem no MESMO namespace `views[i].plainva`:

```yaml
views:
  - type: table
    name: Net
    plainva:
      render: graph
      graphEdges: [projekt]        # relation property keys drawn as edges
      graphColorBy: status         # select/status property -> node color
      graphSizeBy: prio            # number property -> node size
      graphShowExternal: true      # include relation targets outside the view
      graphShowIncoming: true      # relações de OUTROS bancos de dados que apontam para cá (por exemplo, as tarefas de um projeto)
```

Todas as chaves de opção do grafo são opcionais; omita-as inteiramente quando não definidas. O Obsidian renderiza o mesmo arquivo como uma tabela simples e não deve gerar erro.

Uma visualização de **Quadro** (`plainva.render: "board"`) também pode carregar `views[i].plainva.boardColumnOrder` — uma lista de chaves de coluna de grupo (`__UNGROUPED__` marca a coluna sem valor) que lembra uma ordem manual de colunas. Quadros de Seleção/Status, em vez disso, reordenam as `options` da propriedade. Omita a chave quando não definida.

### A visualização de mural (`plainva.render: "pinboard"`)

Um mural é armazenado como qualquer visualização não nativa: `type: table` mais a dica de renderização. Suas chaves vivem no mesmo namespace `views[i].plainva`:

```yaml
views:
  - type: table
    name: Pinboard
    plainva:
      render: pinboard
      pinboardOrder:                  # ordem manual dos cartões não fixados
        - "Notes/Groceries.md"
      pinboardPinned:                 # fixados; a ordem da lista = a ordem da seção
        - "Notes/Idea.md"
      pinboardFilterBy: note.labels   # origem dos marcadores da barra de chips; omitir = tags
```

Regras: caminhos fixados não são repetidos em `pinboardOrder`. Cartões que não estão em nenhuma das duas listas são renderizados no topo, do mais recente para o mais antigo (data de criação). Itens cujo arquivo não existe mais ou saiu do conjunto de fontes são ignorados e removidos no próximo salvamento. Quando uma nota é renomeada ou movida, o Plainva reajusta os caminhos em ambas as listas automaticamente; ferramentas externas precisam fazer o mesmo. O Obsidian ignora as chaves e mostra a visualização como uma tabela.

## O que não tocar e segurança

- **`.plainva/`** guarda backups e estado interno. Nunca leia lógica de programa dali nem escreva ali.
- **`.agent/`** guarda as regras de IA, os skills e a memória do Plainva. Altere só se o usuário pedir exatamente isso, e respeite `cloud: deny` e `web: deny` (veja a regra de privacidade de IA acima).
- **Chaves desconhecidas são sagradas.** Ao reescrever uma `.base` ou uma nota, carregue adiante toda chave que você não pretendia alterar. O próprio Plainva preserva chaves desconhecidas de `.base` por meio de uma cópia bruta interna; um escritor de terceiros deve fazer o mesmo (analisar → alterar apenas o que você pretende → serializar).
- **Os valores mudam na nota, não na `.base`.** Para definir uma célula, edite o frontmatter da nota. A `.base` só decide quais notas e colunas são exibidas.
- **Não adicione chaves de nível superior em `.base`** além de `filters` / `formulas` / `properties` / `summaries` / `views`.
- **Codificação:** UTF-8. Arquivos novos: quebras de linha LF, sem BOM. Uma nota ou um arquivo de texto que já tem quebras de linha CRLF ou um BOM os mantém — o Plainva não os altera, e uma ferramenta também não deveria. A única exceção é um `.base`: o Plainva o escreve de novo, com LF e sem BOM, sempre que sua configuração muda. Um retorno de carro sozinho como quebra de linha (arquivos antigos de Mac) é lido, mas não é mantido: o Plainva salva um arquivo assim com LF na primeira vez que o altera.

## Veja também

- [Notas & Markdown](Notes_and_Markdown.md) — o mesmo material sob o ângulo de escrever à mão no app
- [Bancos de Dados (.base)](Databases_Base.md) — bancos de dados explicados para o uso do dia a dia
- [OKF](OKF.md) — `type`, a versão do bundle, os campos de confiança do OKF 0.2, index.md e a conversão do vault

## Faixa de cor / Ícone / Tags · nota inteira

Filtre por faixa de cor, ícone, tags da nota inteira ou propriedade de rótulos escolhida para o mural. Tags coincidem exatamente: #work não encontra #workshop nem #work/child. Texto e frontmatter são combinados. Valores ficam disponíveis de toda a fonte mesmo sem resultados; nomes de ícones desconhecidos são preservados.

```yaml
filters:
  and:
    - file.folder == "Notes"
views:
  - type: table
    name: Example
    filters:
      and:
        - 'note.plainva.header_color == "#2a7f7b"'
        - 'note.plainva.icon == "lucide:pin"'
        - 'file.tags.contains("#work")'
```

- `não contém`: `!file.tags.contains("#work")`
- `está vazio`: `file.tags.isEmpty()`
- `não está vazio`: `!file.tags.isEmpty()`

<!-- planner-capture-2026-09-20 -->
## Propriedades da tarefa: horário, prioridade, lembrete, estados

- **Horário de vencimento.** A propriedade de vencimento de uma tarefa — a coluna de data do banco, `vencimento` em um vault em português — pode ter um horário: `vencimento: 2026-09-21T14:00`. O Plainva lê o horário seja qual for o tipo da coluna; um dia puro (`2026-09-21`) e a meia-noite (`T00:00`) significam ambos “sem horário”. Um banco de tarefas criado pelo Plainva tipa a coluna como data e hora; um mais antigo mantém sua coluna de data simples até você aceitar a oferta única de mudar. Para Google, Microsoft e CalDAV, uma tarefa ainda viaja só com o seu dia.
- **Prioridade.** Uma coluna de seleção cujo nome significa “prioridade” em um dos dez idiomas do Plainva (`priority`, `priorität`, `prioridad`, `priorité`, `priorità`, `優先度`, `prioriteit`, `priorytet`, `prioridade`, `优先级`). O nível é dado pela posição da opção: a primeira = alta, a segunda = média, a terceira = baixa; vazia = nenhuma. O texto das opções é você quem decide.
- **Exceção de lembrete.** `remind: off` silencia o lembrete de uma tarefa; `remind: 30` avisa 30 minutos antes do seu horário (só faz sentido para uma tarefa com horário). Sem a propriedade, valem as configurações.
- **Estados da caixa de seleção.** `- [ ]` aberta, `- [x]` concluída, `- [/]` em andamento, `- [-]` cancelada. Em andamento conta como aberta, cancelada como fechada; uma subtarefa cancelada sai da contagem `file.tasks`. O Plainva só escreve `[/]` e `[-]` quando você escolhe **Definir estado**.
- **Marcas de prioridade em uma caixa de seleção.** Lidas: 🔺 ⏫ (alta), 🔼 (média), 🔽 ⏬ (baixa). Escritas: ⏫, 🔼 ou 🔽, colocadas na frente do primeiro campo com data.

<!-- journal-2026-09-20 -->
## Entradas do diário

- **Onde.** Sob um título da nota diária cujo texto é o título do diário do vault (configuração **Título do diário**, padrão `Journal`); o nível do título (`#` a `######`) não importa. A seção termina no próximo título de nível superior da nota. Linhas dentro de blocos de código e comentários HTML não são entradas.
- **Forma escrita.** `- HH:mm Text` — hora local do dispositivo em formato 24 horas, um espaço, depois o texto. Outras linhas da mesma entrada são linhas de continuação, recuadas até o texto. Uma entrada de tarefa traz a caixa de seleção na frente da hora: `- [ ] HH:mm Text`.
- **Também lido.** `HH:mm:ss`, uma hora com um único dígito (`9:05`), os marcadores `*` e `+`, todo estado de caixa de seleção (`[ ]`, `[x]`, `[/]`, `[-]`) e listas com linhas em branco entre as entradas. Uma linha de lista sem horário não é uma entrada e permanece intocada.
- **Ordem.** Novas entradas são anexadas ao final da seção, antes de linhas em branco finais; a lista mantém o marcador e o espaçamento que a nota já usa. Um título ausente é adicionado com o texto configurado como `## Journal` ao final da nota, com uma linha em branco de distância. Nenhuma linha existente é reformatada; as quebras de linha (LF ou CRLF) e o frontmatter permanecem como estão.
- **Mesclagem.** Quando dois dispositivos anexam à mesma seção, a sincronização une as entradas por horário — entradas inteiras, nunca linhas isoladas; linhas idênticas uma única vez, a local primeiro quando os horários coincidem. Isso também vale quando os dois dispositivos criaram a nota. Toda outra diferença é um conflito como antes.
- **Configuração.** `journalHeading` faz parte do perfil de configurações do vault, ao lado da pasta e do formato da nota diária, para que todo dispositivo leia o mesmo título.
