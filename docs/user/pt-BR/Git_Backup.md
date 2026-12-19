# Fazer backup do vault com Git

Última revisão: 2026-12-19

O Plainva não tem Git embutido. Mesmo assim, você pode fazer o backup do seu vault com Git no seu computador: um vault pode ser um repositório Git, e o Plainva não mexe na pasta `.git`. Ela não aparece na árvore de arquivos nem na busca, o Plainva não a sincroniza, o backup ZIP a deixa de fora e o assistente não a vê. Assim, o Git complementa o **Backup e versionamento** do Plainva (veja [Backups & Histórico de Versões](Backups_and_Versioning.md)), mas não o substitui.

## Pré-requisitos

O Git está instalado no computador (`git --version` em um terminal mostra uma versão), e você sabe o caminho da pasta do seu vault.

## Em cinco passos

1. **Criar o repositório:** em um terminal, vá até a pasta do vault e configure o Git:

   ```bash
   cd "/caminho/para/seu/vault"
   git init
   ```

2. **Criar um `.gitignore`:** um arquivo `.gitignore` na pasta do vault com este conteúdo (o porquê está mais abaixo):

   ```gitignore
   # Plainva: índice, histórico de versões, estado da sincronização e contas deste dispositivo
   .plainva/
   .plainva-tmp-*
   # Obsidian, se você também abre o vault nele: a lixeira e o layout por dispositivo
   .trash/
   .obsidian/workspace.json
   .obsidian/workspace-mobile.json
   # sistema operacional
   .DS_Store
   Thumbs.db
   desktop.ini
   ```

3. **Primeiro backup:**

   ```bash
   git add -A
   git commit -m "Primeiro backup"
   ```

4. **Opcional: enviar a um serviço:** crie um repositório **privado** em um serviço Git e conecte-o:

   ```bash
   git branch -M main
   git remote add origin <endereço do seu repositório>
   git push -u origin main
   ```

5. **Backups regulares:** `git add -A`, `git commit -m "Backup"` e, se estiver conectado, `git push`. À mão ou como tarefa agendada do sistema (cron, launchd, Agendador de Tarefas).

Para recuperar um estado antigo: `git log -- "Pasta/Nota.md"` mostra os backups de uma nota, e `git restore --source <commit> -- "Pasta/Nota.md"` grava de volta o estado de um deles.

## Bom saber

- **Git é backup, não sincronização.** O Plainva não sincroniza pelo Git e não faz commits por conta própria. No celular, o Plainva não tem Git. Se você usa a sincronização do Plainva, as alterações do celular chegam ao computador e entram no próximo backup.
- **Um repositório, um computador.** A sincronização do Plainva deixa `.git` de fora, então os outros dispositivos recebem as notas sem o repositório. Não traga alterações de um segundo computador para um vault que o Plainva sincroniza (`git pull`, `git merge`). Um conflito de merge escreve marcações como `<<<<<<<` na nota, e a sincronização leva a nota assim mesmo para todos os dispositivos. Resolva um conflito antes que o Plainva veja o arquivo.
- **Restaurar é uma alteração como qualquer outra.** O Plainva assume o que o Git escreve no vault e o sincroniza. O estado anterior ele não guarda no **Histórico de versões**, que só contém o que o próprio Plainva escreveu. Por isso, faça um commit antes. Se uma nota estiver aberta com alterações não salvas quando o Git a alterar, o seu texto fica ao lado como cópia de conflito (`.CONFLICT`) onde não puder ser mesclado.
- **Nenhum segundo programa de sincronização em `.git`.** Se outro programa sincronizar a mesma pasta incluindo `.git` (por exemplo, o cliente Drive, OneDrive ou Dropbox do sistema, ou o Syncthing), ele pode danificar o repositório. Exclua `.git` ali, ou não coloque o repositório numa pasta assim.
- **O Git não esquece nada.** Uma nota excluída continua no histórico, assim como cada anexo, e anexos grandes deixam o repositório grande para sempre. O que você envia a um serviço fica lá. As regras de privacidade do assistente (`cloud: deny`) não valem para o Git.
- **`.agent/` fica dentro.** As regras, as habilidades e a memória do assistente fazem parte do vault, e a sincronização do Plainva também as leva. Um arquivo novo ou alterado ali, o Plainva só segue em um dispositivo depois que você o aprovar nesse dispositivo. Se as lembranças não devem ir para um serviço, acrescente `.agent/` ao `.gitignore`; aí as regras também não viajam.
- **Comentários sem espaço de trabalho** ficam em `.plainva/sync/` e não entram no backup com o `.gitignore` acima. Para incluí-los, substitua a linha `.plainva/` por estas quatro:

  ```gitignore
  .plainva/*
  !.plainva/sync/
  .plainva/sync/*
  !.plainva/sync/comments.*
  ```

  Não inclua o resto de `.plainva/sync/`: ali também ficam suas contas e, criptografadas, senhas.
