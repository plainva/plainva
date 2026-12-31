# FAQ e Solução de Problemas

Última revisão: 2026-12-30

Respostas para as perguntas mais comuns — da compatibilidade com o Obsidian a arquivos de conflito e backups.

## Fundamentos

### Onde ficam meus dados?

Exclusivamente com você: um vault é uma pasta comum de arquivos Markdown no seu computador. O Plainva não opera nenhum servidor próprio e não guarda cópias em lugar nenhum. Se você sincroniza, os dados vão direto entre o seu computador e o *seu* armazenamento (seu Nextcloud, seu OneDrive, seu bucket …). As credenciais ficam no chaveiro do sistema operacional.

### Posso usar o Plainva e o Obsidian lado a lado?

Sim — essa é uma promessa central, com uma ressalva sincera. O Plainva grava Markdown puro com frontmatter padrão; tudo o que é específico do Plainva fica agrupado sob chaves `plainva:` (em notas e arquivos `.base`), que o Obsidian simplesmente ignora ao abrir os arquivos. O Obsidian mostra a chave `plainva` como um objeto não editável em suas propriedades — isso é inofensivo. Visualizações exclusivas do Plainva, como Quadro ou Calendário, aparecem no Obsidian como uma tabela simples.

A ressalva: **abrir é sempre seguro, editar nem sempre.** Um vault existente do Obsidian pode ser aberto e editado no Plainva sem riscos — nada é migrado ou reformatado. Mas, quando um vault passa a usar recursos do Plainva (extensões de banco de dados como quadros, relações ou colunas reversas, arquivos `index.md` gerenciados), editar esses arquivos específicos no Obsidian pode quebrar a funcionalidade do Plainva, porque o Obsidian não conhece as extensões `plainva:`. Notas sem extensões do Plainva podem ser editadas em qualquer lugar, a qualquer momento. Na primeira vez que você usa uma dessas extensões, um diálogo de aviso (**Extensão do Plainva**) avisa sobre isso; pode ser desativado em **Configurações → App → Inicialização e comportamento**.

### O Plainva modifica meu vault existente?

Não sem pedir. Arquivos existentes só são alterados quando você inicia explicitamente uma ação (por exemplo, a [conversão OKF](OKF.md) — com pré-visualização e backups). Apenas arquivos recém-criados recebem automaticamente o pequeno cabeçalho de frontmatter do OKF.

## Arquivos e edição

### Excluí algo — desapareceu de vez?

Não, duas vezes não: antes de cada exclusão, o Plainva salva o arquivo como um snapshot — clique com o botão direito no nome do vault → **Restaurar arquivos excluídos…** o traz de volta dentro do aplicativo. Além disso, arquivos e pastas excluídos vão para a lixeira do sistema operacional (para pastas inteiras, a lixeira é o meio principal de recuperação). Detalhes: [Backups & Histórico de Versões](Backups_and_Versioning.md).

### Existem versões mais antigas das minhas notas?

Sim: o Plainva cria automaticamente versões de arquivo enquanto você edita. Clique com o botão direito em um arquivo → **Histórico de versões…** mostra todos os snapshots com uma visualização de comparação e **Restaurar**. Além disso, o Plainva faz backup de todo o vault diariamente como um ZIP fora da pasta do vault. Detalhes: [Backups & Histórico de Versões](Backups_and_Versioning.md).

### Por que meu index.md é somente leitura?

Ele foi gerado pelo Plainva e é mantido atualizado automaticamente (reconhecível pelo aviso "Este index.md é gerenciado pelo Plainva…"). **Editar mesmo assim** o entrega permanentemente aos seus cuidados manuais — ele deixará de ser atualizado automaticamente. Detalhes: [OKF](OKF.md).

### O que acontece quando renomeio uma propriedade em um banco de dados?

O novo nome é gravado no frontmatter de **todas as notas correspondentes** (após confirmação, com um indicador de progresso). O mesmo princípio vale para excluir: a caixa de seleção **Também remover do frontmatter das notas** limpa as notas de origem também. Ambas as ações atuam nos seus arquivos — é exatamente para isso que existem.

### Posso desfazer a conversão OKF?

Antes de qualquer alteração, o assistente faz backup do arquivo em `.plainva/backups/okf-conversion-<timestamp>/`. O relatório final indica a pasta exata; você pode copiar arquivos individuais de volta dali. Use também a **Pré-visualização (sem alterações)** antes de converter.

### Uma nota criada a partir de um modelo está faltando na visão Tarefas

Uma nota que você criou a partir de um modelo até a versão 0.8.5 — inclusive uma nota diária — pode ter herdado uma configuração do modelo dela que oculta suas tarefas. Pesquise no vault por `"tasks: false"` — **com** as aspas, ou você também encontrará notas em que as duas palavras aparecem apenas por coincidência. Nos resultados, a linha fica no frontmatter dentro de um bloco `plainva:`; exclua ali `tasks: false` (e `templateFor:`, se presente) e a nota volta a aparecer. Deixe a linha nos próprios modelos; é lá que ela deve ficar. Notas recém-criadas a partir de um modelo não herdam mais isso. A visão de tarefas agora encontra essas notas para você: um aviso acima das tarefas as lista, e **Remover chaves…** tira as duas chaves das que você marcar.

## Sincronização

### Uma nota sumiu depois de movê-la ou renomeá-la

Com a sincronização por WebDAV ou S3, o Plainva 0.8.3 removia uma nota sincronizada que você movia ou renomeava dentro do aplicativo: o primeiro ciclo de sincronização seguinte interpretava a nota no novo local como excluída no servidor e a removia aqui — um instante antes de enviar a movimentação. Com Google Drive, Dropbox e OneDrive isso acontecia só de vez em quando. No 0.8.3, o ciclo seguinte também excluía a nota no servidor. O Plainva 0.8.4 corrige isso no desktop e no celular.

**Atualize todos os dispositivos que trabalham com o mesmo vault.** Um dispositivo que ainda está no 0.8.3 continua excluindo notas sincronizadas que são movidas ou renomeadas nele e replica exclusões sem perguntar.

Se aconteceu com você, a nota ainda existe em até três lugares:

- **O snapshot dentro do vault.** Antes de remover um arquivo, o Plainva o salva como `.plainva/backups/<pasta>/<nome>.md.<carimbo de data/hora>.bak`, onde `<pasta>` é a pasta *para onde* você moveu a nota. No desktop, clique com o botão direito no nome do vault → **Restaurar arquivos excluídos…**; no celular, **Configurações** → **Backup e versionamento** → **Restaurar arquivos excluídos**. A lista mostra a nota com o novo caminho, e **Restaurar** a coloca de volta lá. O arquivo `.bak` é texto simples, então qualquer gerenciador de arquivos ou editor de texto também consegue abri-lo.
- **A lixeira do sistema** (desktop): o próprio arquivo foi para a lixeira do seu sistema operacional.
- **A lixeira do seu servidor**, se a nota também foi excluída lá (no Nextcloud, por exemplo, nos arquivos excluídos).

Se você moveu ou renomeou outras notas sincronizadas com o 0.8.3, vale a pena procurá-las nesses mesmos lugares.

### O que é um arquivo .CONFLICT?

Se o mesmo arquivo foi alterado aqui e em outro dispositivo ao mesmo tempo, o Plainva primeiro tenta mesclar as duas versões automaticamente. Se isso não for possível, **sua** versão é salva com segurança como um arquivo `.CONFLICT` ao lado do original — nada nunca se perde. Arquivos de conflito são marcados na árvore de arquivos; clique com o botão direito para escolher **Manter esta versão** (a versão de conflito substitui o original) ou **Descartar conflito**.

Para resolver, **Comparar versões** (clique direito no arquivo de conflito, o aviso na nota ou o diálogo de erro de sincronização) mostra as duas versões lado a lado — a nota à esquerda, a cópia à direita — com as saídas **adotar**, **manter ambas**, **descartar cópia** e **depois**; no desktop o lado direito também pode ser mesclado linha a linha. Toda saída que descarta algo pergunta antes.

### Meu login do Google fica expirando

Com a configuração "Bring Your Own", seu projeto do Google permanece no modo de teste; o Google então encerra a sessão após 7 dias. O Plainva renova os tokens automaticamente em segundo plano, mas, uma vez expirado, use **Entrar novamente** na página da conta em **Contas na nuvem**. Detalhes: [Google Drive (BYO)](Google_Drive_BYO_Guide.md).

### Meu vault fica em uma pasta do OneDrive/Dropbox/iCloud e o Plainva se comporta de forma estranha

Defina a pasta do vault como "sempre manter neste dispositivo" / "disponível offline" no cliente de sincronização do provedor. Arquivos de espaço reservado somente online (Files On-Demand, "online-only") interferem na indexação e na sincronização. Detalhes: [Compatibilidade de Sincronização](Sync_Compatibility.md).

### Estou offline — o que acontece com minhas alterações?

Elas são salvas localmente como de costume e reunidas em uma fila; assim que a conexão volta, o Plainva as transfere automaticamente. A barra de status mostra **Online**/**Offline**.

### A barra de status mostra Offline mesmo eu tendo internet

Nesse caso, a própria conexão de sincronização está com problema — geralmente porque o login expirou ou as credenciais mudaram (por exemplo, no Google Drive). Clique em **Offline** na barra de status ou no triângulo de aviso ao lado do nome do vault: o diálogo mostra a mensagem de erro exata, e **Abrir configurações de sincronização** leva você às configurações de sincronização; a página da conta em **Contas na nuvem** mostra o estado dela e oferece **Entrar** ou **Entrar novamente** direto no cabeçalho. Cada clique também dispara imediatamente uma nova tentativa de sincronização.

### Por que o provedor X está faltando (Proton, Tuta, iCloud Drive …)?

O Plainva conecta qualquer provedor que ofereça uma interface aberta (IMAP, CalDAV, WebDAV, S3 ou uma API documentada). Alguns serviços simplesmente não oferecem acesso para outros apps — isso não é uma escolha do Plainva: o **Proton Mail** é criptografado de ponta a ponta e só fala IMAP através do Proton Mail Bridge local pago (existe uma predefinição para isso); o Proton Calendar e o Proton Drive não têm interface utilizável. O **Tuta** deliberadamente não oferece nem IMAP nem CalDAV. O **iCloud Drive** não tem interface para apps de terceiros (o **Mail** e o **Calendário** do iCloud, por outro lado, funcionam através do bloco da Apple). O **Baidu Netdisk/TeraBox** e o **NAVER MYBOX** fecharam ou desativaram suas interfaces para desenvolvedores independentes. Se estiver faltando um provedor com interface aberta, conte para a gente no GitHub.

## App

### O que o F5 faz, e onde está o menu de contexto do navegador?

O Plainva é um aplicativo de desktop, não uma página web. Por isso o `F5` (e o Ctrl+R) não recarrega a janela — isso descartaria suas abas abertas e as edições não salvas. Em vez disso, a tecla **relê o vault**: o Plainva concilia o índice com a pasta e, em vaults on-line, também busca os arquivos da nuvem. O menu de contexto embutido da WebView continua oculto; clicar com o botão direito sobre um texto selecionado ainda oferece **Copiar**, e a árvore de arquivos, as abas e as tabelas mantêm seus próprios menus de contexto.

### Por que não vejo imediatamente arquivos criados externamente?

Normalmente o Plainva percebe sozinho quando outro programa altera algo na pasta do seu vault. Quando isso falha — por exemplo em unidades de rede, em pastas na nuvem, ou quando o arquivo veio de outro computador — use **Reler o vault**:

* `F5`, ou a seta circular no cabeçalho da árvore de arquivos,
* **Reler esta pasta** no menu de contexto de uma pasta (mais rápido em vaults muito grandes),
* o comando **Reler o vault** na paleta de comandos (`Ctrl/Cmd+P`).

O Plainva então mostra um breve relatório: quantos arquivos eram novos, alterados ou removidos — e **quais entradas foram ignoradas**. Uma pasta ignorada é o motivo mais comum de um arquivo nunca "chegar": o Plainva não conseguiu lê-la (permissões ausentes, unidade de rede desconectada) ou ela aponta em círculo para si mesma. Em vaults on-line, o relatório também informa que uma sincronização completa com a nuvem foi solicitada.

Além disso, o Plainva concilia automaticamente sempre que você volta para a janela vindo de outro programa (no máximo a cada 30 segundos; a nuvem no máximo a cada 5 minutos). Se um arquivo continuar invisível mesmo assim, use **Reconstruir o índice do zero** em Configurações → Vault → Manutenção.

### Falta uma parte do meu vault na busca, nas tags ou nos bancos de dados

Ao ler o vault, o Plainva segue links como o sistema faz: um link para uma pasta é lido como essa pasta, um link para um arquivo como esse arquivo — no computador e em uma pasta que você escolheu no iPhone. O que ele não consegue ler, ele deixa de fora e nomeia: um link para um local que não existe neste dispositivo (por exemplo, uma pasta que só existe em outro computador e chegou aqui como link) ou uma pasta sem acesso. Um aviso os nomeia uma vez — **ficou fora do índice de busca** — e o restante do vault é indexado como sempre. Nada que esteja sob uma entrada dessas é tratado como excluído, nem pelo índice nem pela sincronização de um espaço de trabalho criptografado.

Se o índice não puder ser atualizado de forma alguma, o aviso diz por quê (**Não foi possível atualizar o índice de busca: …**); o vault continua aberto com o que o índice já contém e, na próxima vez que o vault for lido, o Plainva tenta de novo. No celular, um índice de busca que não pode ser aberto também é nomeado: a busca, as tags, os bancos de dados, a sincronização e o calendário ficam então desativados até que o Plainva consiga abri-lo. Enquanto isso, você pode ler, escrever e criar notas, e elas chegam à sincronização na próxima inicialização que abrir o índice; em um vault que sincroniza, excluir, renomear, mover e criar pastas ficam indisponíveis até lá, e a faixa no topo avisa.

Se o próprio banco de dados do índice estiver danificado, o vault não abre; a tela inicial avisa e oferece **Reconstruir índice** (no telefone, na faixa no topo). O Plainva pergunta primeiro, depois deixa o arquivo danificado de lado e cria o índice de novo. Nenhuma nota é excluída, mas o Plainva esquece em que ponto a sincronização estava: onde uma nota difere entre este dispositivo e o servidor, a versão do servidor fica na nota e a sua ao lado, como cópia de conflito. Notas excluídas podem voltar, inclusive as que você excluiu em outro dispositivo, enquanto ainda estiverem aqui; uma nota renomeada pode aparecer em dobro. O Plainva restaura as contas de calendário e de tarefas pela sincronização das configurações; as contas que faltarem lá precisam ser conectadas de novo. Tarefas que você tinha decidido não trazer podem voltar a aparecer como notas depois. O arquivo danificado fica ao lado do novo, com `.broken-` e a data no nome: na pasta de dados do app do Plainva ou, quando o índice fica na pasta `.plainva` do vault, ali. O Plainva guarda os dois mais recentes, nunca mais os abre e os remove quando você esquece o vault neste dispositivo. Se só o índice de texto completo estiver danificado, o vault abre mesmo assim: a busca diz isso em uma frase, e o Plainva reconstrói só esse índice na próxima abertura do vault; depois da passagem seguinte, a busca volta a encontrar tudo. Se isso também falhar, a busca oferece **Reconstruir índice**, exceto em um espaço de trabalho criptografado. Até o índice ser reconstruído, as alterações nas notas não chegam a ele: links, tags, bancos de dados e tarefas ficam como estavam. Em um workspace criptografado, o Plainva não reconstrói o banco de dados, porque ele contém alterações que ainda não chegaram aos seus outros dispositivos; o mesmo vale quando não é possível saber se o vault é um. Um banco de dados apenas bloqueado por outro programa, um disco cheio ou a falta de permissões são informados em palavras, junto com o que fazer.

Remova ou conserte a entrada que o aviso nomeia e depois use **Reler o vault** (no celular: puxe uma lista para baixo).

### Movi um arquivo para fora do Plainva

O Plainva o acompanha. A árvore de arquivos mostra o arquivo no novo lugar, mesmo que você o tenha movido no Finder, no Explorador ou em outro programa. Se a nota estiver aberta — ou se você a abrir no lugar antigo, por exemplo a partir de um favorito —, o Plainva a procura: quando exatamente um arquivo em outro lugar tem o mesmo conteúdo e a mesma data de modificação, a aba o acompanha, uma mensagem curta indica a nova pasta, e favoritos, lugares no mural e comentários da nota mudam junto. As alterações não salvas vão junto para o novo lugar. Se não for inequívoco, por exemplo porque o mesmo conteúdo existe em vários lugares, **Movido?** pergunta qual é, e você escolhe o arquivo certo. Se o Plainva não encontrar nenhum, a aba continua em **Este arquivo não existe mais**, e o Plainva remove sozinho a entrada desatualizada do índice. Se você tinha alterações não salvas, elas ficam guardadas, e **Salvar aqui de novo** recria o arquivo no lugar antigo, desde que nesse meio-tempo nenhum outro arquivo esteja lá. O Plainva nunca grava ali por conta própria. Se nesse meio-tempo outro arquivo ficou com o nome, o cartão diz **Outro arquivo agora tem este nome**, e **Abrir o outro arquivo** o abre; antes, o Plainva guarda suas alterações como rascunho. Se o arquivo foi excluído no próprio Plainva, em outra janela, por exemplo, ele diz **Este arquivo foi excluído**. Enquanto a busca ainda percorre o vault inteiro, **Ainda procurando em outros lugares do vault…** avisa.

O mesmo vale para uma aba aberta com um banco de dados (`.base`) ou uma imagem, e no telefone para as telas de banco de dados e de imagem: elas acompanham o arquivo movido, perguntam **Movido?** ou mostram **Este arquivo não existe mais**. Uma alteração em um banco de dados cujo arquivo faltava naquele momento vai junto para o novo lugar; se o Plainva não encontrar o arquivo, a alteração fica guardada até você escolher **Salvar aqui de novo**. Edições inacabadas de uma imagem vão junto para a aba no novo lugar e só são gravadas quando você escolhe **Salvar**. PDFs e outros arquivos que o Plainva entrega ao aplicativo do sistema não têm aba.

No celular, nada observa a pasta enquanto você trabalha. Em vez disso, o Plainva lê o vault de novo sempre que você **volta ao app** (no máximo uma vez por minuto) e sempre que você **puxa uma lista para baixo** — para todo vault, inclusive o que fica dentro do app e que o app Arquivos mostra no iOS. Ali uma nota movida acompanha o arquivo da mesma forma, inclusive uma aberta; se o Plainva não a encontrar, aparece **Esta nota não foi encontrada.**

O Plainva ignora arquivos do sistema: `.DS_Store`, `Thumbs.db`, `desktop.ini`, `Icon` (ícones de pasta), `.Spotlight-V100`, `.Trashes`, `.fseventsd`, `$RECYCLE.BIN`, `System Volume Information` (ambos na raiz de uma unidade no Windows) e os arquivos AppleDouble que o macOS coloca ao lado de cada arquivo em unidades de rede e pendrives (`._Nota.md`). Eles não aparecem na árvore de arquivos e não são enviados nem baixados. Uma cópia que uma versão anterior já enviou continua intacta na nuvem. Uma nota sua cujo nome apenas começa com `._` continua visível — o Plainva reconhece arquivos AppleDouble pelo conteúdo, não pelo nome.

### Por que não vejo nenhuma animação?

O Plainva respeita a configuração "reduzir movimento" do seu sistema. Se as transições e os efeitos estiverem ausentes (botões, menus e destaques não se movem), as animações estão desativadas no seu sistema operacional. No **Windows**: Configurações → Acessibilidade → Efeitos visuais → ative **Efeitos de animação**. No **macOS**: Ajustes do Sistema → Acessibilidade → Tela → desative **Reduzir Movimento**. Para vê-las no Plainva mesmo assim, coloque **Animações** em **Ativadas** em **Configurações → App → Aparência** (no telefone **Configurações → Aparência**); **Desativadas** faz o contrário e as remove só no Plainva.

### Como mudo o idioma?

**Configurações → App → Aparência → Idioma**; no celular, **Configurações → Aparência → Idioma**. O Plainva fala dez idiomas: inglês, alemão, espanhol, francês, italiano, japonês, holandês, polonês, português (Brasil) e chinês simplificado.

### Por que o Plainva mostra 2:05 PM em vez de 14:05 (ou o contrário)?

Os horários seguem o seu dispositivo: se o computador ou celular usa o relógio de 24 horas, o Plainva mostra 14:05 em todos os idiomas; com 12 horas, 2:05 PM. Os nomes de dias e meses e a ordem de uma data seguem o idioma do app. Mude o relógio nos ajustes de data e hora do seu sistema; o Plainva o adota assim que você voltar ao app; no Linux, segue a região do seu formato de hora (`LC_TIME`) e vê uma mudança depois do seu próximo login — o seletor de 24 horas do relógio do painel da área de trabalho não é lido. O que é gravado nas suas notas (`HH:mm` em entradas do diário e prazos) continua no formato de 24 horas.

### "Verificar atualizações" não encontra nada

Enquanto ainda não houver versões públicas (releases), a verificação de atualização informa: "Ainda não há atualizações públicas (releases) disponíveis." Isso não é um erro.

### "O Plainva recusou a atualização"

Antes de instalar qualquer coisa, o Plainva verifica se o download está assinado com a chave do projeto Plainva e exatamente para a versão oferecida. Se a verificação falhar, a atualização é recusada: nada é instalado e sua versão continua funcionando como está. Se a recusa se repetir, o download foi alterado no caminho; informe isso em uma issue.

### "Não foi possível ler o chaveiro."

O Plainva não conseguiu ler seus acessos salvos do chaveiro do sistema operacional. Nessa situação, o Plainva não grava nada nos seus **Acessos salvos** nem apaga nada deles: tudo fica onde está. Suas notas continuam legíveis e editáveis. A sincronização, o calendário e o e-mail ficam parados até o chaveiro responder, e um workspace criptografado cuja chave está no chaveiro não abre. Desbloqueie o chaveiro ou inicie o serviço dele (status: **Configurações → App → Sobre e diagnóstico → Chaveiro do sistema**); assim que ele responder, o Plainva continua sem reiniciar. Um dispositivo que até agora guardava seus acessos no chaveiro continua precisando dele: se o chaveiro deixar de responder por completo, por exemplo porque o serviço dele não está presente nesta sessão, por enquanto não há como continuar sem o chaveiro. Um dispositivo que funcionou sem chaveiro desde o início não é afetado.

### Existem recursos ocultos?

A Frota Estelar não comenta rumores. Mas dizem que o logotipo na barra de título reage a batidas persistentes — e quem então souber as palavras certas verá o Plainva sob uma luz totalmente nova depois disso. Alguns dizem: em quatro delas.

### Uma parte da janela diz “Não foi possível mostrar esta área”

Uma área não pôde ser desenhada: uma aba, uma seção da barra lateral, uma visualização de banco de dados, um e-mail, uma página de configurações, uma caixa de diálogo ou, no celular, uma tela ou uma folha. Só essa área é substituída; todo o resto continua funcionando, e uma nota aberta mantém seu texto. **Recarregar esta área** desenha a área de novo. Se falhar uma segunda vez, a mensagem diz isso e fica: feche a aba (**Fechar aba**) ou, no celular, toque em **Voltar**, e reinicie o Plainva se acontecer de novo. O erro fica registrado em **Sobre e diagnóstico**; a exportação de diagnóstico de lá não contém o conteúdo das notas e ajuda num relato de bug.

### Por que fechar um vault às vezes leva um momento?

Ao fechar, trocar, recarregar ou remover um vault, o Plainva espera até as notas serem salvas e uma etapa de sincronização em andamento terminar – com um único prazo para todo o fechamento. Se levar mais de 5 segundos, um aviso diz o que o Plainva está esperando. Depois de 30 segundos o Plainva continua, e nada se perde: um salvamento que ainda não terminou termina em segundo plano, e o texto também fica no rascunho; uma etapa de sincronização que não terminou é interrompida, e a próxima sincronização recupera o que falta. Um vault que ainda está abrindo quando você o remove é fechado e removido assim que responder. Se você abrir o mesmo vault de novo enquanto ele ainda está fechando, o Plainva avisa e o abre assim que estiver fechado e nenhuma solicitação dele ainda estiver em andamento no provedor – nunca duas vezes ao mesmo tempo. Se outro vault usa a mesma pasta de sincronização, a sincronização dele só começa quando este vault estiver fechado. Etapas que param a sincronização – por exemplo ao configurar um workspace criptografado ou trocar uma senha – também esperam no máximo 30 segundos; depois o Plainva abre o vault de novo e conclui a etapa lá. Se o vault for fechado ou reaberto nesse meio-tempo, ou não puder ser aberto de novo, uma etapa no workspace criptografado ou na pasta de sincronização avisa quando não chegou a ser executada ou não terminou; uma senha nova ou um novo login não é impedido por isso. Se uma sincronização ficar travada por 15 minutos, a linha de status mostra isso; o Plainva a reinicia assim que a etapa em andamento terminar, e reiniciar o app a encerra na hora.

## Veja também

- [Configurar Sincronização](Sync_Setup.md) e [Compatibilidade de Sincronização](Sync_Compatibility.md)
- [OKF](OKF.md) — conversão, index.md, campos de sistema
