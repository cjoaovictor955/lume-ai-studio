# Usar o Lume

[Início](../README.md) · [Uso](README.md) · [Recursos](recursos.md) · [Desenvolvimento](desenvolvimento.md)

[Configurar o cache, montar uma equipe e trabalhar com arquivos em Work e Code](work-code.md)

## Escolher um provedor

O desenvolvimento do Lume prioriza os **modelos da OpenAI**. Incluímos Anthropic, Google, Groq, OpenRouter e DeepSeek para facilitar testes e comparações e dar a você liberdade para usar outro modelo no dia a dia.

Para usar outro provedor, configure a chave dele em **Chaves de API** e escolha o modelo no topo do chat. Você também pode conectar um servidor próprio em **Modelos locais e APIs**. Os recursos disponíveis variam conforme o modelo e o provedor.

## Aplicativos

[Baixar para Windows e Android](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest) · [Guia de instalação, Google Drive e compilação](../app/README.md). O login Google é opcional e requer OAuth. No Drive, a pasta Lume reúne os chats em Markdown. A partir da versão 1.1, o Android prepara atualizações em redes sem franquia e o Windows avisa quando há uma nova versão. Desde a versão 1.3.0, a sincronização também está disponível no site oficial para contas de teste.

## Acessar pelo GitHub Pages

[Abrir o Lume online](https://cjoaovictor955.github.io/lume-ai-studio/). O site é gratuito. Os provedores podem cobrar pelas chamadas. Clique no modelo no topo, pesquise **GPT-5.6 Sol** e use a estrela para torná-lo padrão. Ao abrir uma empresa no seletor, o Lume consulta todas as páginas do catálogo disponível para a chave daquela empresa. A busca inicial usa a lista local. Para pesquisar todos os IDs da conta, entre na empresa e pesquise ali. Sem chave ou se a consulta falhar, aparece a lista local.

Modelos reconhecidos como incompatíveis aparecem com **Fora do chat**. A listagem não garante suporte ao envio de mensagens. Modelos sem perfil predefinido usam ajustes automáticos, sem ferramentas opcionais. O Lume conserva os limites conhecidos ao salvar o modelo padrão e as conversas. Quando os limites não estão disponíveis, a janela estimada é de 32.768 tokens. Abra a empresa novamente para atualizar.

O cronômetro acompanha a atualização da tela e mede o tempo desde o envio até a conclusão no aparelho. Em respostas longas, o relógio acompanha o texto. Se subir para reler uma mensagem, use a seta **Ir para o fim** para voltar a acompanhar a geração.

Na barra lateral, **Índice** (Nesta conversa) filtra perguntas do chat atual por texto, favoritos, raciocínio disponível, web ou código. Selecione uma pergunta para ir até ela, inclusive em páginas anteriores. Para copiar apenas um bloco de código, use o ícone no canto do bloco.

No fim da resposta, clique no horário para ver a duração, o tempo até o primeiro texto, a mediana e o pico de tokens por segundo. O cálculo agrupa o texto recebido em intervalos de um segundo a partir do primeiro bloco, incluindo pausas e o último intervalo incompleto. A aproximação usa 3,5 caracteres por token. O agrupamento da rede pode alterar os resultados. Respostas em um único instante não exibem velocidade. Clique no contador no topo para consultar os totais de uso enviados pelo provedor. Versões editadas mostram a data da edição e os registros antigos conservam apenas os dados disponíveis.

Na edição web, o navegador chama o provedor diretamente. Com **Lembrar neste navegador** ativado por padrão, **Salvar chave** grava uma cópia por provedor no IndexedDB do perfil. A página verifica apenas quais provedores estão salvos ao abrir. A chave é descriptografada ao abrir o catálogo da empresa ou enviar uma mensagem. A proteção usa AES-GCM com uma chave não exportável do Web Crypto no mesmo banco. Quem tiver acesso ao perfil e scripts ou extensões com acesso à origem podem usar a credencial. Outros projetos no mesmo domínio do GitHub Pages compartilham a origem. Desative a opção antes de inserir uma chave em dispositivos compartilhados. **Usar nesta aba** substitui a cópia salva por uma temporária. Para apagar, use **Chaves de API → Remover chave**. Limpar os dados do site também apaga as conversas. Use apenas em ambiente de confiança. Para chaves sensíveis, prefira a versão local com servidor, conforme a [orientação da OpenAI](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety). O histórico é separado por origem e não sincroniza com a versão local.

## Idioma

Em **Configurações → Idioma**, escolha Português (Brasil), English ou Español. A primeira abertura segue o primeiro idioma compatível do navegador ou aparelho, com português como alternativa. A troca é imediata e vale para este navegador ou aplicativo, mesmo ao trocar de conta. Se o armazenamento estiver bloqueado, a escolha dura até recarregar. O idioma da interface não acrescenta instruções ao modelo. Conversas, prompts salvos e arquivos permanecem no idioma original. Mensagens de serviços e do sistema podem seguir outro idioma.

## Entrar com Google

Clique em **Entrar com Google** no canto superior direito. Em telas pequenas, procure o ícone do Google com **Entrar**. Escolha se deseja incluir os chats já concluídos, clique em **Continuar com Google** e autorize o Drive na janela do Google. O projeto está em teste. Só os usuários de teste cadastrados no Google Cloud conseguem entrar.

O Lume sincroniza o histórico da conta entre o site publicado, o Android e o Windows. O app Windows pede o arquivo de configuração OAuth do computador na primeira conexão.

No site, recarregar a página ou trocar de conversa mantém a sessão válida. Se ela expirar, o Lume procura uma autorização mais recente da mesma conta no cofre local. Se precisar de uma nova autorização, a sincronização fica pausada e o ícone da conta mostra um aviso. Seus chats continuam disponíveis neste aparelho. Para retomar, clique em **Minha conta → Reconectar com Google**. O [Google Identity Services](https://developers.google.com/identity/oauth2/web/guides/use-token-model) é carregado ao abrir o painel da conta. A janela do Google só aparece ao clicar para entrar ou reconectar.

O Lume confere o identificador da conta antes de retomar a sincronização. O token e a senha extra, quando usada, ficam no cofre do perfil. O login é opcional. Para detalhes sobre armazenamento, permissões, saída e cópias em Markdown, consulte o [guia de privacidade](../app/README.md#privacidade).

## Buscar conversas e ajustar títulos

Na lateral, abra **Conversas** e escolha **Favoritas**, **Rascunhos** ou **Ramos**. Use o **×** do filtro para voltar à lista completa. Se clicar na conversa atual, a leitura continua no mesmo ponto.

Nas opções de um chat, confira a data e a pasta antes de alterar o título. A estrela e o título pertencem ao conjunto de versões. Uma ramificação manual tem organização própria. No histórico, **Organizar** também permite mudar a pasta. A exclusão exige outra confirmação e, quando há várias versões, afeta apenas a indicada. A exclusão se propaga para os aparelhos sincronizados.

Use **Ctrl + K** ou **Buscar conversas** para pesquisar no aparelho. É possível restringir os resultados a uma pasta e suas subpastas. A busca geral inclui versões anteriores, identificadas na lista. Use **Outras versões** para ver apenas elas.

- Use **Todos**, **Títulos**, **Você** ou **IA** para procurar em partes diferentes do histórico. A estrela filtra mensagens favoritas. Em **Títulos**, filtra conversas favoritas.
- Use aspas duplas, por exemplo `"janela de contexto" Rust`, para exigir a frase e outra palavra no mesmo texto. Acentos e maiúsculas não precisam coincidir. Consultas com aspas, `C++` ou `C#` usam a busca literal. O índice local também encontra prefixos e oferece ordenação por relevância ou data.
- Confira os destaques, use as setas e pressione **Enter** para abrir a mensagem. **Esc** limpa a pesquisa. O botão de limpar mantém o foco no campo.

O Lume busca o primeiro assunto nas cinco primeiras perguntas. O cálculo de nomes é local. Em **Opções da conversa**, clique na sugestão para preencher o campo de título e edite o texto antes de confirmar em **Renomear**. A sugestão aparece quando há um assunto diferente do título atual. Nomes salvos manualmente têm prioridade.

## Continuar de onde parou

A barra lateral mostra até 40 conversas recentes e sinaliza mensagens não enviadas com um lápis. O símbolo aparece ao sair da conversa e desaparece quando você volta, envia ou apaga o rascunho. No celular, toque no menu para abrir a lista. No computador, você pode recolher a barra e o Lume lembra a preferência. A estrela do seletor deixa o modelo favorito no topo e define o padrão de novas conversas. Ele também aparece primeiro na lista da empresa, mesmo se a consulta ao catálogo não o devolver. O acesso ao modelo depende do provedor. Ao reabrir um chat, ele mantém o próprio modelo.

Cada aba lembra a conversa selecionada. Uma nova aba usa a última seleção. O rascunho, os anexos e os ajustes ficam no IndexedDB deste navegador. O aviso **Rascunho salvo neste dispositivo** indica que a gravação terminou. Se duas abas editarem a mesma conversa, use **Salvar cópia** para preservar as duas versões. Ao atualizar de uma versão anterior, pode ser preciso fechar as abas antigas do Lume para liberar a migração do histórico.

Enquanto o modelo responde, você pode escrever o texto da próxima mensagem. Ele permanece no editor e o envio é manual. Durante a geração, Enter insere uma nova linha. Para anexar outro arquivo, aguarde a conclusão.

Se um envio for interrompido, o Lume recupera a pergunta e o texto digitado durante a geração no mesmo rascunho, separados por uma linha em branco, sem fazer uma nova chamada. Durante a geração, salva trechos do texto recebido com intervalo mínimo de 1,5 segundo. Os últimos trechos podem se perder. Uma **Resposta parcial** fica fora do contexto e da exportação até você decidir como usar o texto. Você pode descartá-la ou trazê-la para o rascunho.

Conversas, rascunhos e anexos são dados locais sem criptografia adicional. Sem login, cada aparelho usa seu próprio histórico. A conversa temporária fica fora do salvamento e da busca. Os rascunhos de cada ramo temporário ficam separados em memória até sair do modo temporário ou recarregar. Limpar os dados do site apaga o histórico. Exporte o que quiser conservar antes disso.

## Privacidade e execução

Na versão local, o servidor Node escuta somente em `127.0.0.1`. Cada chave fica na memória do processo, associada a uma sessão por cookie HttpOnly. A sessão expira após quatro horas sem uso. Para apagar uma chave, use **Chaves de API → Remover chave** ou pare o servidor. Essa sessão em memória se aplica aos provedores integrados. As conexões pessoais em **Meus modelos** usam o cofre local do navegador, conforme descrito acima.

O histórico normal, incluindo instruções e anexos, fica no IndexedDB do navegador. As preferências e os padrões escolhidos ficam no armazenamento local e, ao entrar, também no perfil privado do Drive. Confira os dados incluídos no [guia de sincronização](../app/README.md#privacidade). Em um computador compartilhado, use **Conversa temporária** e evite salvar instruções sensíveis na biblioteca de prompts. A conversa temporária dispensa o histórico local. As políticas de retenção do provedor ainda se aplicam.

Cada envio inclui o prompt, as mensagens selecionadas e os anexos correspondentes. Trocar de provedor nessa conversa repassa esse contexto no próximo envio. Para começar com contexto vazio, abra uma nova conversa. O prompt do sistema começa vazio em cada novo chat.

### Projetos longos

Abra **Projetos** e escolha um projeto para ver as conversas dele e das subpastas. O total inclui a lista inteira. **Mostrar mais** traz as próximas 40 conversas. Para localizar um trecho, abra **Buscar conversas** e escolha a pasta desejada.

O chat exibe páginas de 12 interações. Use **Anteriores** para consultar mensagens antigas e o alfinete para fixar uma pergunta, seus anexos e a resposta no contexto. A paginação não controla o envio. Clique no contador de tokens e em **Gerenciar contexto** para mudar de estratégia. Por padrão, o Lume pergunta antes de reduzir o histórico. É possível mudar o padrão em Configurações.

A margem de entrada é estimada em 85% da janela ou menos se for preciso reservar mais tokens para a saída. O aplicativo também verifica o volume dos anexos. Se o provedor recusar o tamanho, o Lume preserva o rascunho e reduz a meta para 75% da estimativa recusada nessa conversa e modelo durante a sessão. Não há reenvio automático.

- **Compactar** mira 32 mil tokens. O Lume seleciona pares de mensagens por relevância, prioriza o começo e as últimas interações e inclui pequenos trechos de outros turnos quando há espaço. Essa seleção é local e pode perder detalhes.
- **Rolagem infinita** mantém os pares mais recentes que cabem em sequência. As interações antigas continuam no histórico local. As duas estratégias preservam os fixados. Se os itens obrigatórios ultrapassarem a janela, reduza o pedido ou desafixe mensagens.
- **Exportar conversa** permite selecionar os campos sem modificar a conversa. O Lume já exclui o resumo de raciocínio dos envios normais. Retirá-lo de um arquivo não garante que a conversa inteira caiba.

**Reutilizar pesquisas** vem ligado em Configurações. O Lume inclui até cerca de 4.800 caracteres de consultas, títulos e links do mesmo provedor entre as interações selecionadas, priorizando as recentes e fontes citadas, sem repetir endereços. Não baixa as páginas nem executa novas buscas. Desligar a busca na web impede novas pesquisas pelo modelo. Para excluir as referências adicionais dos próximos pedidos, desligue também a reutilização.

Em **Configurações → Executar código**, ajuste a [memória do sandbox da OpenAI](https://developers.openai.com/api/docs/guides/tools-code-interpreter) e o limite conjunto de chamadas das ferramentas. Mais memória pode aumentar os custos. A opção **Reutilizar código e saída** inclui os últimos 6.000 caracteres de código e 3.000 da saída da execução mais recente do mesmo provedor presente no contexto. A opção começa desligada. Ela não recupera variáveis nem arquivos de um contêiner encerrado.

A edição local em `dist` depende do Node. A edição estática em `docs` usa os mesmos adaptadores no navegador. Para atualizá-la, execute `npm run build:pages`, revise a pasta gerada e versione suas alterações. O GitHub Pages serve a pasta `/docs` da branch `main`. Mantenha as chaves fora dos arquivos do projeto.
