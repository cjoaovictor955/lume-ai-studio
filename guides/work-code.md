# Trabalhar com agentes no Work e no Code

[Início](../README.md) · [Uso do Lume](README.md) · [Projetos e habilidades](recursos.md#projetos-e-habilidades)

Na barra lateral do Chat, escolha **Work** para organizar tarefas e comparar propostas ou **Code** para examinar arquivos e pedir uma mudança de código. Os dois modos permitem montar equipes, consultar arquivos e usar Skills. Cada modo tem seu próprio pedido, equipe e histórico, mesmo dentro do mesmo projeto.

## Escolher o modo

- **Work** abre a lista de tarefas. Marque as concluídas e use **Incluir pendências** para acrescentar ao pedido os itens em aberto. Escolha **Plano de ação**, **Resumo executivo** ou **Comparar opções** para inserir instruções editáveis. Em **Fontes**, cole um texto e escolha **Incluir fonte**. Em **Entregas**, abra uma execução e clique em **Usar como fonte** numa resposta concluída. Confira as fontes no pedido e remova as que não quiser compartilhar. Elas são temporárias até que você confirme **Salvar trecho**.
- **Code** abre o explorador. Escolha arquivos ou arraste um conjunto de arquivos de texto para o painel. Para uma pasta inteira, use **Abrir pasta** onde disponível. Com o pedido vazio, escolha **Corrigir um bug**, **Revisar código** ou **Criar testes** para preparar instruções editáveis.
- Em ambos, **Como usar** leva aos painéis relevantes. O botão de pontos no alto alterna a visibilidade das alças. Preparar o pedido não inicia chamadas. A execução exige confirmação.

## Primeira execução

1. Escolha um **Projeto ativo**, crie um em **Novo projeto** ou use **Sem projeto**. Um projeto pode fornecer notas e um assistente configurado na Oficina VCS.
2. Escreva no campo **Pedido** o resultado esperado e como avaliá-lo. Em **Tarefas**, clique no texto de um item para acrescentá-lo ao pedido. A caixa de seleção serve para acompanhar o que já foi feito.
3. Abra o cartão do agente. Confira o modelo, a conexão, a função e as permissões. Para experimentar com uma chamada, comece com um agente, uma rodada e teto de uma chamada, sem ações automáticas.
4. Se precisar, inclua trechos em **Arquivos** e marque **Incluir notas do projeto**. Expanda os trechos junto ao pedido e confira o conteúdo.
5. Clique em **Executar**. Antes de confirmar, revise os destinos, os VCS, a quantidade de trechos e o teto de chamadas. **Todos os agentes recebem o pedido, os trechos incluídos e as notas marcadas.** Uma resposta pode levar informações de um provedor a outro.

**Exemplo no Work.** Inclua os trechos de duas propostas e peça “Compare o prazo e as entregas das duas opções. Para cada diferença, indique o arquivo de origem. Liste as informações que faltam para decidir”. Com um só agente, **Montar equipe de análise** adiciona pesquisa e contraponto. O primeiro agente recebe as duas análises e prepara a síntese.

**Exemplo no Code.** Inclua uma função e o teste correspondente. Peça “Explique por que a lista vazia falha. Proponha um patch mínimo e um teste de regressão”. **Montar trio de desenvolvimento** organiza planejamento, implementação e revisão em sequência. O resultado é uma proposta para você conferir e testar no projeto. O explorador do Lume apenas lê os arquivos selecionados. **Código do provedor** executa código no ambiente do serviço, sem acesso direto à pasta aberta.

## Escolher arquivos e linhas

Em **Arquivos**, use **Abrir pasta** ou selecione arquivos individuais. Se o navegador não oferecer seleção de pastas, use os arquivos individuais. A busca local procura no caminho e no conteúdo, ignora maiúsculas e minúsculas e aponta a primeira linha encontrada por arquivo.

Por padrão, o intervalo inclui **o arquivo inteiro**. Para diminuir o envio, clique no número da primeira linha e depois em outra com **Shift** pressionado, ou preencha **Linha inicial** e **Linha final**. Clique em **Incluir trecho no contexto**. O trecho leva o nome ou caminho relativo, a linguagem e as linhas escolhidas.

- O explorador aceita texto UTF-8 em formatos reconhecidos, como código, Markdown, TXT e JSON. Os limites são 512 arquivos, 1 MiB por arquivo e 12 MiB de texto no conjunto.
- Arquivos ocultos, algumas pastas de dependências, saídas de compilação e possíveis credenciais podem ser ignorados. Revise os trechos manualmente, inclusive caminhos e comentários. Os filtros podem deixar passar dados privados.
- Os trechos são cópias. Abrir outra pasta ou fechar o explorador mantém os trechos já anexados ao pedido. Use **Remover trecho** junto ao pedido para excluí-los. Se o arquivo mudar no disco, abra-o novamente e substitua o trecho antigo.

## Configurar a equipe e as permissões

Em **Agentes**, escolha o agente ativo, defina sua função e use as setas para mudar a ordem. É possível usar de **1 a 8 agentes**, inclusive com modelos ou provedores diferentes. Cada VCS pode ser vinculado a um único agente da equipe. Vários agentes podem trabalhar sem VCS.

Com VCS, edite o prompt do sistema, documentos, ações e permissões na [Oficina](recursos.md#oficina-e-personalização). Para usar **Pesquisa web** ou **Código do provedor** com um VCS, o modelo precisa oferecer o recurso e tanto o VCS quanto o agente precisam habilitá-lo. Um VCS com consulta automática pode acrescentar documentos próprios ao pedido daquele agente. Ações autorizadas podem consultar Skills, plugins ou serviços MCP e exigir novas chamadas ao modelo. Se o VCS ou o modelo ficar indisponível, revise o vínculo e a conexão antes de executar.

Em **Skills**, confira o **Agente ativo**. O catálogo em português reúne 24 Skills com procedimentos completos e 24 Habilidades para ações pontuais. Pesquise por nome, tema ou instrução. Abra o título para ler o texto ou baixar o arquivo `SKILL.md`.

1. **Instalar** salva o item na biblioteca da Oficina VCS do perfil.
2. **Selecionar** inclui suas instruções no pedido daquele agente. Remova a seleção pelo **×** para manter o item instalado sem incluí-lo diretamente no próximo pedido.
3. Consulte **Instaladas** e **Personalizadas** para reutilizar itens da Oficina. Se o VCS também oferece uma Skill como ação automática, controle essa permissão na Oficina.

## Planejar rodadas e custos

Abra o resumo de etapas abaixo do pedido para ajustar o **Fluxo**. A ordem dos cartões determina quem recebe cada resposta.

| Fluxo | O que o próximo agente recebe |
| --- | --- |
| **Em paralelo** | Na primeira rodada, cada agente trabalha de forma independente. Nas seguintes, todos recebem as respostas da rodada anterior. |
| **Em sequência** | Cada agente recebe a resposta imediatamente anterior. Na rodada seguinte, o primeiro recebe a resposta do último. |
| **Com síntese** | Os demais agentes respondem primeiro. O primeiro cartão consolida as respostas. Na rodada seguinte, os demais recebem a síntese anterior. |

Escolha de **1 a 4 rodadas**. **Em simultâneo** limita a quantidade de agentes ativos a **1–4** nos fluxos que permitem paralelismo. Reduzir esse valor diminui a concorrência, mas preserva a quantidade de etapas planejadas.

**Etapas = agentes × rodadas.** Três agentes em duas rodadas geram seis etapas. Com **Teto de chamadas** igual a oito, sobram duas chamadas para continuações de ferramentas se cada etapa usar uma chamada inicial. O orçamento é compartilhado e pode acabar antes da última etapa. O teto precisa cobrir pelo menos as etapas planejadas e pode chegar a 96.

O teto limita chamadas ao modelo. O custo também depende dos tokens, do modelo e dos serviços utilizados. Uma chamada interrompida pode gerar cobrança. **Parar** cancela o trabalho em andamento e impede novas etapas. Mantenha a janela aberta até a conclusão.

A **Janela de contexto** inclui entrada e saída. Com janela de 8.000 tokens e **Saída máxima** de 2.000, restam até 6.000 para instruções, pedido, anexos, respostas anteriores e ferramentas. O Lume estima o tamanho e verifica novamente antes do envio. Uma rodada posterior pode exceder a janela mesmo que a primeira caiba. Nesse caso, reduza os trechos, as rodadas ou a reserva de saída, ou aumente a janela dentro do limite do modelo.

### Cache de prompt

O cache do provedor pode reaproveitar o início repetido de pedidos. Configure-o por agente em **Cache de prompt** quando o modelo oferecer essa opção. A duração escolhida não garante reaproveitamento. Gravações e armazenamento podem ter custos próprios.

- **OpenAI.** As opções exibidas pelo Lume variam por modelo. A chave de cache opcional é um identificador estável. Evite credenciais e dados pessoais. Consulte as [diferenças entre modelos da OpenAI](https://developers.openai.com/api/docs/guides/prompt-caching#summary-of-model-differences).
- **Anthropic.** O seletor oferece modo automático ou explícito, com 5 minutos ou 1 hora. Consulte o [guia de cache do Claude](https://platform.claude.com/docs/en/build-with-claude/prompt-caching).
- **Gemini.** Quando houver campo para um cache existente, use somente um identificador confiável do mesmo projeto e modelo. O conteúdo remoto pode incluir arquivos e instruções. O Lume remove essa referência ao usar VCS, prompt do sistema ou código do provedor. Consulte o [guia de cache do Gemini](https://aistudio.google.com/docs/caching?generate-content=true).

No modo explícito da OpenAI ou Anthropic, o Lume marca o fim das instruções do sistema. Sem elas, marca a primeira mensagem, incluindo anexos. Confira os dados antes de optar por esse modo.

## Ler, salvar e recuperar resultados

Em **Execução**, confira cada etapa e abra **Atividade** para ver consultas, avisos e falhas. **Dependência incompleta** indica que faltou uma resposta concluída para continuar. Quando o provedor informa uso, o cartão mostra entrada, cache e saída. O símbolo **≈** indica que faltaram medições de chamadas. Confira também avisos de uso parcial.

Use **Copiar** para uma resposta ou **Novo chat** para levá-la ao rascunho de outra conversa. O botão **.md** baixa um relatório com pedido, respostas, etapas e atividades. Revise o conteúdo antes de compartilhar. Esse arquivo não restaura a configuração da equipe.

## Drive e versões

Ao conectar a conta Google, o Lume sincroniza os espaços daquela conta nos dispositivos. Se já trabalhava sem login, marque **Incluir dados deste aparelho** ao conectar para levar seus projetos locais. As alterações são gravadas localmente primeiro. Abra o botão de nuvem **Drive e versões** para ver o estado ou pedir uma sincronização. Se o Chat estiver temporário, volte à conversa normal para retomar.

| Dados | Onde ficam |
| --- | --- |
| Pedidos, lista de tarefas, equipe, parâmetros portáteis, referências a VCS e Skills, opção de notas e últimos 20 relatórios por projeto e modo | No dispositivo e no arquivo privado de Work e Code do perfil conectado. A senha extra, quando configurada, também se aplica a esse arquivo. |
| Trechos escolhidos em Arquivos | Por padrão, na memória da tela. Use **Salvar trecho** para manter a seleção no projeto e sincronizá-la. Revise o conteúdo. Há espaço para até 250 mil caracteres combinados por projeto e modo. |
| Arquivos inteiros, índice de busca, pasta de trabalho autorizada e resultados de comandos | Apenas locais. Textos que você inserir, trechos salvos ou reproduzidos nas respostas podem conter informações do projeto. |
| Chaves de API, permissões de ferramentas e referências a caches privados do Gemini | Não entram no arquivo de Work e Code. Configure conexões e autorizações no outro dispositivo. |

O arquivo privado `lume-desks-1.enc` é independente dos chats. O limite por arquivo é de 48 MiB antes da compactação e 16 MiB compactado. Em caso de erro confira o aviso antes de limpar dados ou sair da conta. Mantenha cópias externas dos relatórios importantes.

Se houver edições concorrentes, abra o projeto no modo correto, entre em **Drive e versões** e consulte **Versões preservadas**. Antes de restaurar uma cópia, confira o pedido e a equipe. A versão substituída fica na lista. Uma tela ocupada pode aguardar o próximo ciclo. Em conflito de escrita entre abas, copie as alterações pendentes antes de recarregar.

## Revisar propostas nas três plataformas

Em **Work** ou **Code**, ative **Propor alterações e comandos**. Confira os arquivos e as diferenças sugeridas antes de escolher **Copiar alteração** ou **Copiar comando**. A proposta não altera o projeto nem executa comandos. No navegador, o título da aba indica o progresso da equipe enquanto ela trabalha.

## Ações locais no Windows

Para passar da revisão para a execução, desmarque **Propor alterações e comandos**. O acesso à pasta vale apenas para a sessão atual.

1. Em **Work** ou **Code**, clique em **Propor ações no PC** e escolha uma pasta de projeto confiável. Essa escolha identifica a raiz local para a sessão. Ela não envia os arquivos à IA.
2. Em **Arquivos**, escolha as linhas que a equipe precisa ler. Descreva a mudança e execute a tarefa. Os agentes podem propor criação de arquivos, substituição exata de trechos ou uma das operações abaixo.
3. Revise cada proposta e use **Revisar no Windows**. Confira a pasta, a ação e os detalhes exibidos pelo sistema. Somente a confirmação final autoriza aquela operação. Propostas antigas ou sincronizadas não dão acesso ao computador.
4. Para usar o resultado de um comando no próximo pedido, revise e anexe a saída manualmente. Desconecte a pasta ao terminar.

Os comandos disponíveis são `cargo check --frozen`, `cargo test --frozen`, `node --test`, `npm test --offline`, `npm run build --offline` e a consulta de estado do Git com opções restritas. O Lume usa as ferramentas das instalações padrão, aguarda até 120 segundos e limita a saída capturada a 24 KiB. O projeto precisa da configuração correspondente. Os testes e scripts podem alterar outros arquivos, acessar seus dados e fazer conexões de rede com as permissões da sua conta. **Só autorize projetos e alterações em que confia.** Não há isolamento completo.

As edições usam arquivos locais UTF-8 de até 1 MiB, com extensão permitida e diretórios já existentes. A proposta pode ter até 1.800 unidades UTF-16 e 28 linhas somando os trechos. Uma substituição exige correspondência única, verifica novamente a versão e deixa ao lado uma cópia `.lume-….bak` do original. Confira o nome exibido e mantenha essas cópias privadas. Arquivos existentes não são sobrescritos pela criação. Ações em modo administrador, diretórios vinculados e caminhos externos não são aceitos.
