# Operação e atualizações

## Ligação com o Android

O APK instalado guarda o endereço da API escolhido quando foi gerado. Salvar links, ordem de cards, Conselho, notícias manuais e configurações no painel altera dados que o aplicativo lê pela API; isso não exige um APK novo. Mudar o **endereço da API** ou o **código Android** exige distribuir uma atualização compatível do aplicativo.

Para mudar a hospedagem sem interromper os celulares existentes:

1. Instale painel, API e PostgreSQL no novo endereço HTTPS e importe os dados editoriais.
2. Teste o endereço novo em um Android real, incluindo notícias, fotos, PDFs, links e atualização de dados pelo painel.
3. Prepare uma atualização Android apontando para a nova API. Mantenha a API antiga atendendo os aparelhos que ainda não receberam essa atualização. Um encaminhamento entre endereços também pode ser usado, mas precisa ser implantado e testado antes de qualquer corte.
4. Só desative a API antiga depois de confirmar a migração dos aparelhos. Instalar apenas o painel na VM **não** redireciona o APK existente.

## Dados e PostgreSQL

`scripts/db-migrate.mjs` aplica `db/001_initial.sql`. Ele cria as tabelas necessárias dentro do banco previamente criado; não apaga registros existentes. Antes de importar dados, faça backup. A configuração editorial pode ser exportada na origem com `node scripts/config-transfer.mjs export CAMINHO` e importada na VM com `node scripts/config-transfer.mjs import CAMINHO --apply`, sempre com as credenciais corretas no ambiente privado de cada lado. O arquivo contém conteúdo institucional e deve ficar fora do Git, com acesso restrito, até o descarte seguro. Senhas, sessões e contadores não são transferidos.

Faça backup periódico de todo o banco PostgreSQL, retenha uma cópia fora da VM e ensaie a restauração em ambiente separado. Monitore espaço em disco, certificado, serviço, logs e atualizações de segurança do Debian e do Node.

## Recuperação de acesso

- **Nome de usuário esquecido:** com o e-mail ligado, o titular pede um lembrete em **Esqueci meu usuário**. A resposta é a mesma para qualquer e-mail, sem revelar se a conta existe.
- **Senha esquecida:** o titular pede o link em **Esqueci minha senha** (com o e-mail ligado), ou um administrador usa **Gerar link seguro** e entrega o link depois de confirmar a identidade. Se a conta tem autenticador, o link pede também o código do aplicativo ou um código de recuperação; quem só tem acesso ao e-mail não troca a senha. O link é individual, de uso único e vale 1 hora. Depois da troca, o titular recebe um aviso por e-mail.
- **Autenticador perdido, com código de recuperação:** após a senha, use um dos três códigos. Ele permite cadastrar outro autenticador e gera novos códigos.
- **Autenticador e todos os códigos perdidos, com a senha:** um administrador abre **Configurações → Usuários e permissões** e escolhe **Link para trocar autenticador** na conta do titular. O link é enviado ao e-mail cadastrado (com o e-mail ligado) e também aparece na tela. Vale 24 horas e só funciona com a senha do próprio titular: ao abri-lo, ele confirma a senha, o autenticador antigo e os códigos de recuperação são revogados, as sessões abertas são encerradas e ele cadastra outro QR code. Gerar outro link cancela o anterior.
- **Senha e autenticador perdidos juntos:** o administrador confere a identidade do titular pessoalmente (documento com foto) e usa **Redefinir acesso completo** no editor do usuário. A senha e o autenticador são apagados, as sessões são encerradas e aparece um link de 48 horas que o administrador entrega em mãos. O link não é enviado por e-mail; o titular recebe só um aviso.
- **Troca de e-mail:** em conta ativa, o e-mail novo só vale depois que o dono dele confirma pelo link enviado ao endereço novo (48 horas). O e-mail antigo é avisado e continua recebendo avisos e recuperação até a confirmação. Com o e-mail desligado, o link aparece para o administrador entregar.
- **Trocar a própria senha** em **Minha conta** pede a senha atual e o código do autenticador.
- Todos esses eventos ficam no registro de atividades.
- **Único administrador sem acesso:** o operador autorizado da VM confirma a identidade por procedimento institucional e usa `scripts/provision-mfa.mjs --legacy-admin --replace` ou `--user=UUID --replace`, com ambiente privado carregado. A saída contém chave e códigos que devem ser entregues somente ao titular, sem salvar em Git, logs ou chamados. Este é um procedimento excepcional da operação, não uma rota pública.

## Atualização de código na VM

Execute primeiro em homologação. Registre o commit em uso, faça backup e confira as mudanças. Na VM:

```bash
cd /opt/ccn-digital/current
git fetch origin
git checkout main
git pull --ff-only origin main
npm ci
npm run check
sudo systemctl start ccn-digital-migrate.service
sudo systemctl restart ccn-digital.service
sudo systemctl status ccn-digital.service
```

Confira `/api/admin/health`, login, segundo fator, edição e leitura de um item e acesso no Android. Se falhar, volte ao commit anterior e restaure o backup correspondente. Nunca coloque arquivo de ambiente, exportação do banco ou códigos de recuperação no repositório.
