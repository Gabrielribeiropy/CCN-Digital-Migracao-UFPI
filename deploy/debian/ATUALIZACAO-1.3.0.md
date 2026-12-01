# Atualização 1.3.0 na VPS — usuários, segurança da conta, e-mails e Configurações

Vem depois da [1.2.1](ATUALIZACAO-1.2.1.md). Não mexe no banco, no `.env` nem no APK.

## O que muda

### Usuários e Configurações

- **Desativar ou editar usuário voltou a salvar.** Antes, o painel mostrava "Não foi possível concluir" ao salvar um usuário. Agora ele salva por `POST`, que passa pelo proxy da UFPI. O salvamento do conteúdo e a troca de senha também usam `POST`. Se aparecer um erro sem explicação, a mensagem traz o código (ex.: "código 403") para facilitar o diagnóstico.
- **Excluir usuário.** O editor do usuário tem o botão "Excluir usuário", que pede confirmação. Ninguém exclui a própria conta, e o painel mantém pelo menos um administrador ativo.
- **Configurações em quatro abas**:
  - **Minha conta**: trocar senha, autenticador e tutorial do painel.
  - **Usuários e permissões**: o que antes era uma área própria do menu (só administradores).
  - **E-mails**: envio automático pela conta Gmail do CCN e avisos do Conselho (só administradores).
  - **Aplicativo**: contatos da página Sobre, um por linha, e atualização Android.
- **Menu lateral** na ordem: Visão geral, Notícias, Início do app, Páginas e busca, Conselho Departamental, Serviços, Acesso restrito, Configurações. O bloco "Administrador" e o menu suspenso do ícone de pessoa saíram. O ícone de pessoa agora abre **Configurações → Minha conta**.
- **Atividades recentes** ficam recolhidas e mostram só a última. Ao clicar, abre a lista com rolagem.
- **Favicon do CCN** na aba do navegador.

### Segurança da conta: o painel confere se é o dono

- **Link de nova senha pede também o código do autenticador.** Isso vale tanto para o link do "Esqueci minha senha" quanto para o "Gerar link seguro" do administrador. Quem só tem acesso ao e-mail da pessoa não consegue mais trocar a senha dela. Serve o código do aplicativo ou um código de recuperação. Convites de primeiro acesso não pedem código, porque a conta ainda não tem autenticador.
- **Trocar a própria senha** em Minha conta pede a senha atual **e** o código do autenticador.
- **Trocar autenticador por link.** Em **Usuários e permissões**, o administrador clica em "Link para trocar autenticador". O link sai por e-mail (se o envio estiver ligado) e também aparece na tela para copiar. A pessoa abre o link, confirma **a própria senha** e cadastra o autenticador novo. Sem a senha dela, o link não funciona. Vale 24 horas, e gerar outro link cancela o anterior.
- **Perdeu senha e autenticador juntos.** No editor do usuário há **Redefinir acesso completo**, para usar só depois de conferir a identidade da pessoa pessoalmente. A senha e o autenticador antigos deixam de valer e as sessões abertas são encerradas. Aparece um link (48 horas) que o administrador entrega em mãos; ele **não** é enviado por e-mail. A pessoa recebe só um aviso de que o acesso foi redefinido.
- **Troca de e-mail de um usuário só vale depois de confirmada.** Quando o administrador muda o e-mail de uma conta ativa, o painel manda um link de confirmação para o **e-mail novo** e avisa o antigo. Até a confirmação, avisos e recuperação continuam indo para o e-mail antigo. Isso impede que alguém troque o e-mail para receber a recuperação de senha no lugar do dono. Com o envio de e-mail desligado, o link aparece na tela para entregar à pessoa. Em convites ainda não aceitos, o e-mail muda na hora.
- **Aviso por e-mail** sempre que uma senha é redefinida por link, quando o acesso é redefinido e quando o e-mail da conta muda.

### E-mails automáticos pelo painel

- **O e-mail se liga pelo próprio painel**, no mesmo modelo do CCN Materiais. Em **Configurações → E-mails**, um administrador informa o e-mail do CCN e uma **senha de app do Google** e clica em **Ligar e testar**. O tutorial de 4 passos aparece ao lado do formulário. A senha fica guardada criptografada com a chave que a VPS já tem (`CCN_MFA_ENCRYPTION_KEY`), e ninguém precisa editar o `.env`.
- Com o e-mail ligado, saem por e-mail: convites e links de acesso, recuperação de senha e do autenticador, confirmações de troca de e-mail, avisos de alteração na conta e os avisos do Conselho.
- **Avisos de fim de mandato do Conselho**, só para o **e-mail oficial do CCN** informado na mesma tela. O servidor confere os mandatos de hora em hora e envia um resumo quando faltam 30 dias e outro quando faltam 7. Cada aviso sai uma vez por etapa, e o sino do painel continua igual. Pode ser desligado na mesma tela.
- As variáveis `CCN_SMTP_*` continuam funcionando como alternativa e só valem quando nenhuma conta estiver ligada no painel.

## 1. Atualizar

```bash
cd /opt/ccn-digital/current
git pull --ff-only
sudo systemctl restart ccn-digital.service
sudo systemctl status ccn-digital.service
```

Não é preciso rodar `npm ci` nem migração: as dependências e o banco não mudaram.

## 2. Ligar o e-mail

O administrador faz isto no próprio painel, sem acesso à VPS:

1. Entra na conta Google do CCN e ativa a verificação em duas etapas.
2. Cria uma senha de app em `myaccount.google.com/apppasswords` com o nome "CCN Digital".
3. No painel, em **Configurações → E-mails**, preenche o e-mail e a senha de app e clica em **Ligar e testar**.
4. Em **Avisos do Conselho por e-mail**, informa o **e-mail oficial do CCN** e clica em **Salvar avisos**.

Deve aparecer "E-mails ligados. A conexão com o Gmail foi confirmada." e o selo **Ligado**.

## 3. Conferir

Em `https://ccndigital.ufpi.br/admin`, aperte **Ctrl+F5** uma vez e confira:

- [ ] A aba do navegador mostra o ícone do CCN.
- [ ] O menu lateral está na ordem acima e termina em **Configurações**, com as abas Minha conta, Usuários e permissões, E-mails e Aplicativo.
- [ ] Em **Usuários e permissões → Editar**, mude a Situação de um usuário de teste para "Desativado" e clique em **Salvar usuário**. Deve aparecer "Usuário atualizado.".
- [ ] No mesmo editor, **Excluir usuário** pede confirmação e remove a conta da lista.
- [ ] **Link para trocar autenticador** em outro usuário mostra o link. Aberto numa janela anônima, ele pede a senha da pessoa e depois mostra o QR Code novo.
- [ ] **Gerar link seguro** num usuário ativo: aberto numa janela anônima, o link pede a nova senha **e** o código do autenticador.
- [ ] Mude o e-mail de um usuário de teste: a mensagem diz que o e-mail novo só vale depois de confirmado. Abra o link recebido (ou o que aparece na tela) e confira que aparece "E-mail confirmado".
- [ ] Em **Minha conta → Trocar senha**, o campo "Código do autenticador" aparece.
- [ ] Em **E-mails**, **Ligar e testar** confirma a conexão, e "Reenviar convite" ou um usuário novo com "Enviar por e-mail" faz o e-mail chegar.
- [ ] Com um mandato terminando em até 30 dias, **Enviar avisos pendentes agora** informa que o aviso saiu, e o e-mail chega ao endereço oficial do CCN. Clicar de novo deve dizer "Nenhum aviso novo para enviar".
- [ ] Em **Aplicativo**, altere um contato da página Sobre e salve. O app deve mostrar o contato novo.

Para confirmar que a VPS está na versão nova:

```bash
curl -s https://ccndigital.ufpi.br/admin/ | grep -o 'admin.css?v=[0-9.]*'
```

Deve mostrar `admin.css?v=1.3.0`.

## Se algo der errado

- Logs: `journalctl -u ccn-digital.service -n 100 --no-pager`. Os envios automáticos do Conselho aparecem com `council-mail`.
- **"O servidor não conseguiu falar com o Gmail"**: a rede da VPS está bloqueando a saída para `smtp.gmail.com`, porta 465. Teste com `openssl s_client -connect smtp.gmail.com:465 -quiet </dev/null` e peça à TI para liberar a saída.
- **"O Google recusou o acesso"**: a senha de app está errada ou a verificação em duas etapas está desligada. Gere outra senha de app.
- **Alguém perdeu o celular e os códigos de recuperação**: confira a identidade da pessoa pessoalmente e use **Redefinir acesso completo** no editor do usuário.
- Se salvar um usuário ainda mostrar erro com código, anote o código e a hora e envie ao suporte junto com as últimas linhas do log.
- Voltar à 1.2.1: `git checkout <commit anterior> && sudo systemctl restart ccn-digital.service`. O commit da 1.2.1 aparece em `git log --oneline`.
