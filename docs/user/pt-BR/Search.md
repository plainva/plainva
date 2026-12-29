# Busca

Última revisão: 2026-12-28

O Plainva oferece três formas de buscar: busca de texto completo em todo o vault, o alternador rápido para abrir arquivos, e localizar e substituir dentro de uma nota.

## Busca de texto completo no vault

O campo no topo da barra lateral pesquisa títulos e conteúdo em todo o vault. Um índice local de texto completo (SQLite FTS5) é criado ao abrir o vault e atualizado quando os arquivos mudam. A pesquisa funciona offline.

A busca reage enquanto você digita: prefixos de palavra já encontram resultados ("Proj" encontra "Projeto plano") — sem precisar de Enter. O **X** à direita do campo limpa a busca atual (ou pressione `Esc`); a barra lateral volta então a mostrar a árvore de arquivos normal.

Em chinês, japonês, tailandês e outras escritas sem espaços entre as palavras, a busca encontra um termo em qualquer ponto do texto: `議事録` encontra "今日は会議の議事録を書いた", `搜索` encontra "全文搜索". Palavras latinas no meio desse texto também são encontradas ("Plainva" em "…でPlainvaを使った").

A pesquisa lista cada ocorrência com um trecho, o caminho dos títulos e o número da linha. Abrir uma linha seleciona exatamente essa ocorrência; várias correspondências na mesma nota aparecem separadas. A contagem inclui apenas os resultados já carregados. Você pode carregar mais ocorrências. As setas mudam a seleção e Enter a abre. Carregamento, resultados vazios e erros são indicados; uma nova consulta descarta respostas antigas. Se uma edição impedir a identificação inequívoca da ocorrência, uma mensagem explica isso. As mesmas ocorrências estão disponíveis no alternador rápido e na pesquisa móvel. Ao voltar à pesquisa no celular, a consulta, os resultados carregados e a posição da lista são restaurados. Os resultados vêm por **Relevância**, a menos que você escolha **Última alteração**, **Título** ou **Caminho** com o botão de ordenação ao lado do campo de busca (no telefone: na barra da tela de busca); carregar mais mantém a ordem escolhida. No telefone, a folha de ordenação fica aberta até você tocar em **Concluído**: tocar de novo na ordem escolhida inverte a direção.

O campo de busca também se aplica às outras visualizações da barra lateral: em **Tags** ele filtra a lista de tags, em **Favoritos** filtra os favoritos.

### Operadores de busca

- `"frase exata"` — aspas correspondem exatamente à sequência de palavras. Isso também funciona como busca por palavra inteira para um único termo: `"plano"` encontra "plano" mas não "planejamento". Nas escritas sem espaços, as aspas não mudam nada: esse texto não tem limites de palavra.
- `-termo` — exclui notas que contenham o termo (também funciona com frases: `-"versão antiga"`).
- `path:pasta` — apenas arquivos cujo caminho contenha o texto (ex.: `path:Projetos`; com espaços: `path:"Minha Pasta"`).
- `tag:nome` — apenas notas com essa tag, incluindo tags aninhadas: `tag:projeto` também encontra `#projeto/interno`. `tag:#projeto` também funciona.
- Os operadores podem ser negados (`-path:Arquivo`, `-tag:concluido`) e combinados livremente com termos de busca: `plano tag:projeto -rascunho`.
- Vários termos são combinados com E. Caracteres especiais como `- ( ) : *` dentro dos termos são inofensivos — o Plainva trata a entrada literalmente.

## Pesquisa por significado

Com um modelo local, a pesquisa também encontra notas pelo que elas significam — não só pelas palavras, e entre idiomas: uma pergunta em português encontra uma nota em inglês que diz o mesmo. O modelo calcula neste dispositivo; suas notas e os dados de pesquisa calculados a partir delas nunca saem dele.

Ative em **Configurações → IA**, no cartão **Sem modelo neste dispositivo** (a IA precisa estar ativada): a linha **Pesquisa por significado** mostra com o que ele calcula, e **Alterar…** abre a escolha do modelo e a medição. Escolha um modelo — o recomendado é **Granite Embedding Multilingual R2 (97M)** — e o Plainva mostra o tamanho, a fonte, a licença e uma duração estimada antes de baixar qualquer coisa. Cada arquivo vem de uma versão fixa no huggingface.co e é verificado pelo SHA-256; não é preciso fazer login. Antes de processar a primeira nota, o Plainva verifica se o modelo calcula corretamente neste dispositivo.

Em vez de um pacote você pode escolher **Provedor próprio**: então o modelo do perfil **Modelo de pesquisa** calcula os dados de pesquisa — qualquer modelo de embeddings que o seu provedor ofereça, por exemplo `text-embedding-3-small` na OpenAI, `gemini-embedding-001` no Gemini ou `nomic-embed-text` no Ollama. Com Ollama ou LM Studio nada sai do seu computador. Com uma nuvem, o resumo mostra uma vez o que vai para lá — cada nota que as suas regras de privacidade deixam passar, agora e a cada mudança, e as suas perguntas de pesquisa — e **Aprovar de forma permanente** inicia; **Retirar aprovação** nas configurações interrompe. Notas que as suas regras mantêm longe da nuvem ficam de fora, e em um workspace criptografado só calcula um pacote ou um servidor neste computador. Se outro modelo responder com o mesmo nome — um novo `ollama pull`, um servidor que mudou —, o Plainva percebe antes da próxima nota e calcula os dados de pesquisa de novo em vez de misturar dois modelos. Se o provedor não puder ser alcançado, a pesquisa responde pelas palavras e avisa. **Sem uso neste dispositivo** lista pacotes e dados de pesquisa de modelos que você não usa mais; **Remover** os apaga.

**Medir este dispositivo** (ao lado de **Pausar** enquanto um modelo calcula) confere este dispositivo com os orçamentos que o Plainva segue: a primeira passagem por 5.000 seções, uma nota alterada encontrada de novo, uma pesquisa em 20.000 seções, a memória do app no pico e o download. A medição usa texto de exemplo, nunca suas notas, e o processamento espera enquanto isso; **Copiar resultados** coloca os números na área de transferência — por exemplo, para o seu retorno sobre a beta.

Enquanto um modelo está ativo, o cabeçalho dos resultados oferece **Palavras**, **Significado** e **Ambos**:

- **Palavras** é a pesquisa de texto completo descrita acima.
- **Significado** lista as notas cujas seções mais se aproximam da sua pergunta; abrir um resultado leva a essa seção.
- **Ambos** (padrão) ordena juntos os resultados de palavras e significado.

Em **Significado** e **Ambos** cada nota aparece uma vez, e um pequeno rótulo diz o que a encontrou: **Palavras**, **Significado** ou **Palavras e significado**. Os operadores de pesquisa (`path:`, `tag:`, `-termo`) também limitam os resultados por significado. A escolha vale para este dispositivo.

O Plainva processa as notas em segundo plano, as alteradas mais recentemente primeiro; uma nota que você está editando entra alguns segundos depois que você para de digitar. Até lá, ela só é encontrada pelas palavras — um resultado por significado nunca vem do texto antigo de uma nota. Uma linha abaixo dos resultados mostra o progresso e oferece **Pausar**. No celular, o processamento só acontece enquanto o Plainva está aberto. **Remover (com os dados de pesquisa)** nas configurações apaga o modelo e tudo o que ele calculou.

### Notas relacionadas

Ao lado da nota aberta, o Plainva mostra até três notas próximas a ela em significado, mas ainda sem link com ela — no computador, na seção **Relacionadas** da barra lateral direita, depois de **Backlinks**; no telefone, na aba **Relacionadas** da folha da nota. Elas vêm dos dados de pesquisa que a pesquisa por significado já guarda neste dispositivo: nada é enviado, nem mesmo a um provedor próprio. Uma sugestão só aparece quando uma nota se destaca claramente do resto do vault; cópias e texto comum de um modelo não contam. Por isso a maioria das notas não tem sugestão, e então a seção desaparece.

Cada sugestão indica as duas seções mais próximas — por exemplo “Produção ↔ Dias de filmagem › Divisão” — e as notas para as quais ambas têm link. **Por que esta sugestão?** mostra o início das duas seções (um clique leva até lá); **Não ajudou** oculta exatamente esse par neste dispositivo e não muda a pesquisa. **Pausar para esta nota** e **Pausar neste vault** ficam no menu da seção; no telefone, abaixo da lista. **Mostrar notas relacionadas** em **Configurações → IA**, no cartão **Sem modelo neste dispositivo** (junto com os avisos), desativa as sugestões neste dispositivo; ali você também retoma um vault ou notas pausadas e traz de volta as sugestões ocultas.

## Alternador rápido

`Ctrl+O` ou `Ctrl+K` abre o alternador rápido: digite, navegue com as setas, abra com `Enter`. Sem digitação, ele mostra a lista de **Arquivos recentes** — a forma mais rápida de pular entre suas notas atuais. Os resultados também podem ser abertos diretamente em uma nova aba (o rodapé do diálogo mostra as teclas correspondentes).

A correspondência é aproximada (fuzzy): `prjplan` também encontra "Project Plan" — as letras só precisam aparecer na ordem certa, e o início das palavras conta mais. E quando a nota ainda não existe, a lista mostra **Criar '…'**: `Enter` a cria imediatamente (na raiz do vault) e a abre — digite um nome, pressione Enter e comece a escrever.

Abaixo dos resultados por nome, o alternador também mostra um grupo **Conteúdo**: notas cujo texto corresponde à sua entrada, com um trecho destacado da correspondência. Abrir um resultado desses pula direto para a correspondência dentro da nota — assim como na busca da barra lateral.

## Localizar e substituir dentro de uma nota

`Ctrl+F` abre a barra de busca do editor (na Visualização ao vivo e no modo de código-fonte):

- **Localizar** com `Enter`/**próximo** e **anterior** pelos resultados; **todos** destaca todas as ocorrências.
- Opções: **diferenciar maiúsculas**, **palavra inteira**, **regex**.
- **Substituir**: substituir resultados individuais (**substituir**) ou **substituir todos**.

### Em todo o vault

`Ctrl/Cmd+Shift+F` (ou **Localizar e substituir no vault** na paleta de comandos) busca em todas as notas de uma vez. Digite um termo, pressione **Localizar**, e as correspondências aparecem agrupadas por nota, cada uma com uma linha de contexto. Digite uma substituição, desmarque qualquer nota que você queira deixar de fora, e **Substituir em N notas** reescreve o restante — cada nota é gravada de volta com segurança (escrita atômica + um snapshot de versão), então uma pré-visualização desatualizada nunca pode sobrescrever conteúdo mais recente. Diferenciar maiúsculas, palavra inteira e regex também funcionam aqui; no modo regex, as referências retroativas `$1`/`$2` ficam disponíveis na substituição.

Cada ocorrência mostra duas linhas: **antes** com o trecho encontrado e **depois** com o resultado — com expressão regular, as referências `$1` são resolvidas, para conferir a mudança antes de gravar qualquer coisa. Uma expressão inválida é apontada no próprio campo em vez de uma lista vazia; se nada for encontrado, o estado vazio diz o que conferir. Durante a substituição você vê o progresso e pode **Cancelar** — notas já gravadas continuam gravadas e são nomeadas. No celular cada ocorrência mostra as mesmas duas linhas.

**No telefone** o mesmo está em a lupa no cabeçalho e então `>` e **Localizar e substituir no vault**: as ocorrências ficam agrupadas por nota e recolhidas, para que um termo com quarenta ocorrências não soterre a ação; toque numa nota para ver por dentro, desmarque as que quiser deixar de fora, e o botão anuncia o próprio alcance (**Substituir em 2 notas**). Ao sair do app, uma substituição em andamento para na próxima nota — as notas já gravadas permanecem gravadas e são nomeadas.

## Tags

A visualização da barra lateral **Tags** lista todas as `#tags` do vault com uma contagem de ocorrências; um clique mostra os **Arquivos com #tag**. As tags funcionam no texto (`#projeto`) e no frontmatter (`tags: [projeto]`). O campo de busca da barra lateral também filtra a lista de tags.

Na nota, uma tag é desenhada como uma pequena pílula — enquanto você escreve e enquanto lê; o texto em si continua sendo `#projeto/site`. Um clique na pílula (no telefone: um toque no modo de leitura) abre as notas que carregam a tag. O que conta como tag é igual em todo lugar — na lista de tags, em uma tarefa e ao renomear: um `#` no início da linha ou depois de um espaço, seguido de letras, dígitos, `_`, `-` ou `/`. Apenas dígitos não são uma tag (`#42` continua sendo um número), nem o que está dentro de código ou de um link. **Colorir tags** em **Configurações → App → Aparência** dá a cada tag uma cor que decorre do nome; tags aninhadas compartilham a cor da tag de nível superior. A configuração pertence a este dispositivo e não salva nada nas suas notas.

**Renomear uma tag** em todo o vault: clique com o botão direito em uma tag na visualização **Tags** e digite um novo nome. O Plainva reescreve a tag em todos os lugares — no corpo das notas (`#tag` e suas subtags `#tag/child`) e no frontmatter (`tags:`) — gravando de volta cada nota afetada pelo mesmo caminho seguro. Tags não relacionadas que apenas contêm o nome (por exemplo, `#area/tag`) permanecem intocadas. Se a tag aparece no texto de uma nota, o novo nome precisa ser um que o Plainva leia ali como tag: letras, dígitos, `_`, `-` e `/`, e não só dígitos. Uma tag que aparece só nas propriedades aceita qualquer nome sem espaços que as propriedades leiam como essa única tag. Com qualquer outro nome, o Plainva avisa e não renomeia nada.

## Navegando dentro de uma nota

A **Estrutura** na barra lateral direita lista todos os títulos da nota ativa — um clique pula até o ponto. Para pular entre notas, os **Backlinks** (quem faz link para cá) e os botões **Voltar**/**Avançar** do editor também ajudam.

## Veja também

- [Atalhos de Teclado](Keyboard_Shortcuts.md)
- [Bancos de Dados (.base)](Databases_Base.md) — consultas estruturadas sobre propriedades em vez de texto completo
