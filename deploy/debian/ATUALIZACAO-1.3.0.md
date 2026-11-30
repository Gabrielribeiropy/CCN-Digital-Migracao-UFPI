# Atualização 1.3.0 na VPS — usuários, autenticador e Configurações

Vem depois da [1.2.1](ATUALIZACAO-1.2.1.md). Não mexe no banco, no `.env` nem no APK.

## O que muda

- **Desativar ou editar usuário voltou a salvar.** O painel mostrava "Não foi possível concluir" ao salvar um usuário. Agora ele salva por `POST`, que passa pelo proxy da UFPI. O salvamento do conteúdo e a troca de senha também usam `POST`. Se algum erro sem explicação aparecer, a mensagem traz o código (ex.: "código 403") para facilitar o diagnóstico.
- **Excluir usuário.** No editor do usuário há o botão "Excluir usuário", que pede confirmação. Ninguém exclui a própria conta, e o painel mantém pelo menos um administrador ativo.
- **Trocar autenticador por link.** O administrador não digita mais a própria senha nem o próprio código para isso. Em **Configurações → Usuários e permissões**, ele clica em "Link para trocar autenticador". O link é enviado por e-mail (se o SMTP estiver configurado) e também aparece na tela para copiar. A pessoa abre o link, confirma **a própria senha** e cadastra o novo autenticador. Sem a senha dela, o link não funciona. Vale 24 horas, e gerar outro link cancela o anterior.
- **Configurações reorganizadas** em três abas:
  - **Minha conta**: trocar senha, autenticador e tutorial do painel.
  - **Usuários e permissões**: o que antes era uma área própria do menu (só administradores).
  - **Aplicativo**: contatos da página Sobre, um por linha, e atualização Android.
- **Menu lateral** na ordem: Visão geral, Notícias, Início do app, Páginas e busca, Conselho Departamental, Serviços, Acesso restrito, Configurações. O bloco "Administrador" e o menu suspenso do ícone de pessoa saíram; o ícone de pessoa agora abre **Configurações → Minha conta**.
- **Atividades recentes** ficam recolhidas, mostrando só a última. Ao clicar, abre a lista com rolagem.
- **Favicon do CCN** na aba do navegador.

## 1. Atualizar

```bash
cd /opt/ccn-digital/current
git pull --ff-only
sudo systemctl restart ccn-digital.service
sudo systemctl status ccn-digital.service
```

Não é preciso rodar `npm ci` nem migração: as dependências e o banco não mudaram.

## 2. Conferir

Em `https://ccndigital.ufpi.br/admin`, aperte **Ctrl+F5** uma vez e confira:

- [ ] A aba do navegador mostra o ícone do CCN.
- [ ] O menu lateral está na ordem acima e termina em **Configurações**, com as abas Minha conta, Usuários e permissões e Aplicativo.
- [ ] Em **Usuários e permissões → Editar**, mude a Situação de um usuário de teste para "Desativado" e clique em **Salvar usuário**. Deve aparecer "Usuário atualizado.".
- [ ] No mesmo editor, **Excluir usuário** pede confirmação e remove a conta da lista.
- [ ] **Link para trocar autenticador** em outro usuário mostra o link. Aberto numa janela anônima, ele pede a senha da pessoa e, em seguida, mostra o QR Code novo.
- [ ] Em **Aplicativo**, altere um contato da página Sobre e salve. O app deve mostrar o contato novo.

Para confirmar que a VPS está na versão nova:

```bash
curl -s https://ccndigital.ufpi.br/admin/ | grep -o 'admin.css?v=[0-9.]*'
```

Deve mostrar `admin.css?v=1.3.0`.

## Se algo der errado

- Logs: `journalctl -u ccn-digital.service -n 100 --no-pager`.
- Se salvar um usuário ainda mostrar erro com código, anote o código e a hora e envie ao suporte junto com as últimas linhas do log.
- Voltar à 1.2.1: `git checkout <commit anterior> && sudo systemctl restart ccn-digital.service`. O commit anterior aparece em `git log --oneline -2`.
