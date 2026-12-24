# Recursos do Lume

[Início](../README.md) · [Uso](README.md) · [Recursos](recursos.md) · [Desenvolvimento](desenvolvimento.md)

## Áudio, voz e imagem

Abra **Ferramentas → Áudio e voz**, use **Comandos** ou escolha um modelo de áudio no seletor OpenAI. Use uma chave própria da OpenAI com acesso ao modelo. A disponibilidade depende da conta, do navegador e da rede.

- **Ao vivo** usa o chat atual. Com a caixa vazia, o botão de voz ao lado de Ferramentas abre o mesmo painel. Confira o modelo e toque em **Iniciar conversa**. O Lume envia à OpenAI o texto deste ramo, os anexos de texto que cabem, as instruções do chat ou VCS e as instruções opcionais de voz. O histórico é enviado mesmo se o chat de texto usar outro provedor. No VCS com referências automáticas, o Lume busca trechos de texto nos documentos com base na conversa e nas instruções da sessão. Documentos para revisão manual, imagens, ferramentas MCP e ações externas do VCS ficam de fora. O microfone é liberado após iniciar a sessão. Ao sair, a captação termina.
- As transcrições recebidas entram no histórico como perguntas e respostas. Use **Parar** para aguardar os últimos eventos antes de fechar. O áudio bruto não é salvo. Conversas temporárias continuam temporárias. O histórico de voz respeita a janela do modelo, priorizando mensagens fixadas e recentes. [GPT-Live](https://developers.openai.com/api/docs/guides/live-conversations) recebe até 128 mensagens iniciais e 8.192 tokens. O Lume reserva margem e mostra quantos turnos ficaram de fora.
- Para ditar sem resposta falada, selecione **gpt-live-transcribe**. Pressione **Parar** para concluir o ditado e revise o texto antes de inserir no rascunho. O Realtime mostra a legenda da resposta. GPT-Live também identifica as falas do usuário quando o serviço envia os eventos.
- **Transcrever** permite gravar ou abrir um arquivo de até 25 MB. Também é possível anexar um áudio no chat para abrir o painel. Confira o arquivo antes de enviá-lo. A transcrição só entra na conversa quando você a inserir e enviar.
- **Analisar** envia uma pergunta e o áudio selecionado. O GPT-6.3 Astra aceita WAV, MP3, M4A, WebM e OGG de até 20 minutos nesta tela. Os modelos GPT Audio recebem WAV e MP3. O Modo Teste aceita recortes WAV no Astra e Gemini.
- **Gerar fala** converte texto em MP3 com voz e velocidade selecionáveis. A OpenAI [prevê retirar estes modelos de síntese em 6 de janeiro de 2027](https://developers.openai.com/api/docs/guides/text-to-speech). Para conversar por voz, prefira **Ao vivo**.

Em **Tokens → Custo e saldo**, a estimativa inclui áudio, transcrição, fala, geração de imagens e embeddings quando há dados de uso. Realtime separa tokens de áudio, texto, imagem e cache. A transcrição de entrada é cobrada à parte. O GPT-Live usa o último total de segundos comunicado. O Lume estima a saída de imagem pela resolução e qualidade quando conhece a combinação e o provedor omite a medição. Uma duração estimada ou um subtotal incompleto recebe a marca **\***. Valores antigos sem medição não são reconstruídos. Consulte as [tarifas da OpenAI](https://developers.openai.com/api/docs/pricing) e o [guia de custos de imagem](https://developers.openai.com/api/docs/guides/image-generation#calculating-costs). Baixe o MP3 ou leve o ditado ao rascunho antes de fechar.

## Organização e ferramentas

- No histórico lateral, **⋯** permite renomear, favoritar ou excluir com confirmação. Os favoritos aparecem primeiro. Os títulos automáticos são locais e respeitam nomes manuais. No histórico completo também é possível mover conversas entre pastas.
- Em blocos de código, use **Ampliar código** para ler, quebrar linhas e baixar o texto. Até 160 mil caracteres há numeração, realce e busca com Enter. Blocos maiores usam texto simples para manter a interface responsiva.
- No seletor OpenAI escolha **omni-moderation** para avaliar texto ou uma imagem, **text-embedding** para obter o vetor do primeiro texto e comparar com outro, ou **tts** para narrar. O painel de moderação e o de embeddings só enviam os campos que você preencher. A disponibilidade depende do modelo e da conta.

Em **Criar ou editar imagem**, o GPT Image 2.6 oferece dimensões rápidas, orientação invertida, complexidade, qualidade e até quatro variantes por pedido. A compressão está disponível para JPEG e WebP. Cada imagem pode ser cobrada. O provedor pode limitar as combinações disponíveis.

O contador superior abre a capacidade exata quando o catálogo ou a documentação do modelo informa o valor. O traço indica capacidade desconhecida. Nesse caso o Lume usa um orçamento local conservador. A estimativa do próximo envio, o limite máximo de saída e o uso informado pela API são medidas separadas.

## Projetos e habilidades

1. Abra **Projetos** na barra lateral. Dê um nome, escolha um VCS existente ou crie um no projeto.
2. No editor, adicione vários arquivos em **Documentos**. Em **Ações**, selecione Skills e plugins e ative o uso automático se quiser. O modelo precisa aceitar chamadas de função. As permissões MCP são locais.
3. Use **Explorar arquivos** para conferir trechos localmente. Abra um resultado e escolha **Novo chat com este trecho** para levá-lo ao rascunho. **Novo chat no projeto** copia as instruções e os parâmetros atuais. Outros chats ficam fora da solicitação. Os arquivos e as ações do VCS são compartilhados entre os chats e projetos vinculados a ele.
4. Salve decisões nas **Notas do projeto**. **Novo chat com as notas** coloca o texto no rascunho para revisão. Ao converter em pasta, as notas são descartadas e os chats e o VCS são preservados.
5. A pasta aparece no histórico. Mover uma conversa para ela mantém as instruções e o VCS originais. Com o Drive configurado, o projeto usa a sincronização de pastas, VCS e documentos.

Na **Oficina**, escolha um modelo de Skill ou plugin e teste com o rascunho antes de adicionar à biblioteca. Adaptar uma cópia mantém o item original. Os plugins locais aceitam também `compact` para aparar linhas e remover as vazias e `number` para numerá-las.

Em **Ferramentas**, **Ajustes** ou **VCS → Modelo**, ative **Pro** nos modelos OpenAI compatíveis. O [modo Pro](https://developers.openai.com/api/docs/guides/reasoning) pode aumentar o tempo e o consumo de tokens. É independente do esforço de raciocínio e desliga ao trocar de modelo.

O **Modo Teste** inclui **Cruzar tabelas** e **Extrair pedido** com cinco dificuldades. Para respostas JSON, escolha **Estrutura JSON** na avaliação da sessão. A correção local ignora a ordem das chaves, preserva tipos e ordem das listas e exige JSON válido.

## Atalhos e revisão

- Abra **Comandos** na lateral ou pressione **Ctrl + .** (no Mac, **⌘ + .**). Digite uma ação ou o título de um prompt salvo, escolha com as setas e confirme com Enter. A busca aceita termos sem acentos. Procure por “saldo” para abrir os custos ou “MCP” para abrir a oficina.
- Em **Ampliar mensagem**, Enter insere uma linha. **Voltar ao chat** mantém o mesmo rascunho e a citação, sem enviar. O botão também aparece no campo quando o texto passa de 120 caracteres ou contém uma quebra de linha.
- Nos blocos de código, use o nome da linguagem para recolher o trecho. Os botões permitem alternar a quebra de linha e copiar o código original.
- No VCS, amplie as instruções para editar e ver a estimativa de tokens. Em **Documentos**, faça uma busca local antes de salvar, inclusive em anexos novos. A busca mostra um trecho por fonte, até oito fontes, e pode ser interrompida. Funciona em texto e PDFs com texto extraível. A prévia não faz OCR nem envia arquivos ao modelo.
- No **Modo Teste**, compare as respostas já obtidas com critérios diferentes, sem repetir a chamada à API. É possível ignorar diferenças de caixa e espaços, ou comparar linhas em qualquer ordem, preservando as repetições. O critério acompanha a exportação.

## Conversa e prompt do sistema

Cada conversa nova começa sem prompt do sistema e sem VCS, mesmo com padrões de versões anteriores. **Usar como padrão em novos chats** salva o modelo, as ferramentas e os parâmetros. Para reutilizar as instruções, aplique um VCS. O Lume mantém o prompt próprio de cada conversa existente. Antes do primeiro envio, um prompt aplicado fica como rascunho local, exceto em conversas temporárias.

- Durante a resposta, o Lume atualiza o Markdown em intervalos curtos. Tabelas, links e outros elementos podem mudar de forma até a sintaxe ficar completa. O indicador acompanha a etapa informada pelo provedor. Em **Personalizar → Animações neste dispositivo**, escolha **Seguir o sistema**, **Sempre animar** ou **Desativar** e salve o visual. A escolha vale neste navegador ou aplicativo e não altera o sistema nem outros aparelhos.

- A caixa de mensagem começa em uma linha. No celular, **Enter** sempre insere uma linha e a seta envia. Ao escrever, os controles descem, o texto ganha a largura inteira e o botão de ampliar fica disponível. No computador, **Shift + Enter** insere uma linha e **Enviar com Enter** segue o ajuste escolhido.
- Abra **Prompt do sistema** no topo e clique em **Aplicar** ou use **Ctrl + Enter** (**⌘ + Enter** no Mac). Um ponto indica que há instruções ativas. Para removê-las, use **Limpar → Aplicar**. As alterações valem para os próximos envios desta conversa.
- O editor mostra o campo usado pelo modelo de chat. O Lume envia as instruções em cada chamada e mantém o texto intacto mesmo ao reduzir o histórico. Em chats comuns, se houver espaço, o aviso de histórico parcial acompanha a pergunta como informação de contexto. Ele não altera a mensagem salva. Os modelos de imagem dedicados recebem as instruções no início do pedido. O provedor e o modelo determinam como seguem as instruções.

## Oficina e personalização

Abra **VCS e extensões** na barra lateral. No celular use **Abrir menu**. Em **Criar VCS**, escolha o modelo, configure o raciocínio, os limites de saída e as ferramentas, depois use **Salvar VCS → Usar neste chat**. Para uma conversa com mensagens, o Lume cria um ramo com o histórico e os favoritos. Cada chat recebe uma cópia dos parâmetros. Reaplique o VCS após editar. A trava mantém modelo e esforço enquanto estiver ativa.

O texto de sistema do VCS começa vazio e é enviado literalmente no campo de instruções do adaptador de chat. Sem texto, o campo é omitido. A compactação pode incluir trechos no pedido do usuário e pesquisas nas respostas anteriores. Os provedores podem aplicar regras próprias, ignorar parâmetros ou recusar um valor. Temperatura e Top-P aparecem conforme a integração. A penalidade de repetição está disponível para o OpenRouter. Para modelos locais, adicione a conexão de chat antes de criar o VCS.

- **Perfil → Guia de instruções** organiza papel, tarefa, contexto e formato. Só o texto que você inserir no campo de sistema passa a fazer parte do VCS. Em **Iniciadores de conversa**, coloque uma sugestão por linha. Por exemplo, `Revise {{rascunho}}` aproveita o que você já escreveu. Ao clicar, revise o resultado no editor antes de enviar. As sugestões acompanham o VCS no Drive e aparecem em conversas vazias com os atalhos iniciais ativos.
- **Testar** envia uma pergunta e as instruções ao modelo indicado quando você clica em **Testar instruções**. Pode gerar cobrança. A prévia isola o histórico, os documentos e as ferramentas. Confira o texto enviado, compare as duas últimas respostas e use um gabarito opcional que fica no aparelho.
- **Histórico de instruções** guarda até dez versões anteriores por conta e VCS neste aparelho. Restaurar altera o rascunho. Salve e reaplique quando quiser. Excluir um VCS limpa esse histórico no aparelho da exclusão. **Duplicar** conserva referências aos documentos, sem herdar automações nem permissões MCP.
- **Compartilhar** prepara uma cópia JSON com nome, descrição, instruções, iniciadores e uma sugestão de modelo quando disponível. Revise os textos livres e remova dados privados antes de copiar ou baixar. O arquivo exclui documentos, conexões, permissões e histórico. **Importar VCS** abre uma prévia e cria um novo rascunho, sem executar comandos. O limite de importação e exportação é de 16 MiB e 4.096 iniciadores por arquivo.
- **Revisar antes de enviar** mostra o custo estimado da seleção e permite desmarcar e remarcar referências. Se mudar a consulta automática para revisão ou desativá-la, reaplique o VCS na conversa. As permissões para consulta e ações são verificadas durante o uso.

- **Documentos** aceita seleção múltipla e arrastar arquivos. Com a conta conectada, os originais são sincronizados pelo Drive e mantidos no IndexedDB para uso local. Para documentos antigos, sincronize primeiro o aparelho original. Se criou o VCS sem login, importe os dados locais ao conectar. A biblioteca depende das cotas do aparelho e da conta.
- **Consulta ao enviar** começa em Automática nos novos VCS. Para os anteriores, edite o VCS, selecione Automática e reaplique no chat. A cada envio, o Lume consulta os documentos e pode transmitir trechos, imagens e páginas renderizadas ao provedor. A consulta automática é temporária. Em **Revisar antes de enviar**, você pode remover fontes e os anexos aprovados integram a conversa. Use **Desligada** para anexar manualmente.
- Para texto e PDF com texto selecionável, a busca local classifica até quatro trechos por arquivo. O leitor local acessa textos em fluxo e solicita intervalos de bytes do PDF conforme a página. Uma busca geral pode percorrer todas as páginas. Na leitura local de PDFs digitalizados, um modelo com visão recebe até três páginas como imagem. Peça uma página específica, como “página 7”. PNG, JPEG e WebP também precisam de visão. Os originais ficam na biblioteca. A seleção inicial usa até 40% dos tokens restantes e respeita o espaço de transporte da conversa. Imagens grandes ganham uma prévia reduzida. O tamanho do original não determina o tamanho enviado. A memória do aparelho, o formato do PDF, as cotas de armazenamento e os limites do provedor ainda se aplicam. Confira os envios e avisos na seção **Oficina** da resposta.
- **Skills** importa instruções Markdown e permite encaixar o texto do editor com `{{rascunho}}`. **Plugins** aceita transformações locais em JSON, por exemplo `{"name":"Linhas únicas","steps":["trim","unique","sort"]}`. Há também `uppercase`, `lowercase` e `{"template":"Revise {{rascunho}}"}`. Revise o resultado e aplique no editor. Nenhum script externo é executado.
- **MCP** conecta a um servidor [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) por HTTPS ou HTTP local permitido. Requer CORS, acesso sem autenticação, JSON ou SSE. O servidor deve expor o cabeçalho de sessão se o utilizar. A primeira página de ferramentas aparece após conectar. Na execução manual, confira o destino e os argumentos antes de confirmar. O limite de resposta é 4 MiB. O endereço e as permissões ficam no aparelho por perfil e VCS.
- **Ações → Uso automático** disponibiliza as Skills e os plugins selecionados a modelos com chamadas de função. Para MCP, selecione o VCS na aba **MCP**, conecte e permita explicitamente cada ferramenta de leitura. Essa autorização é independente de Skills e plugins. O servidor declara se a ação é de leitura. Confie apenas em servidores verificados, pois os argumentos podem conter dados do chat ou dos documentos e o provedor recebe o resultado. Revogue na mesma aba.
- O modelo escolhe quando pedir uma ação. O Lume espera o fim da transmissão, verifica permissões e entrega o resultado como anexo temporário na rodada seguinte. Em **Ações**, defina de 0 a 100 ações e de 0 a 50 rodadas extras por pergunta. Em branco, os padrões são 6 e 3. Zero em qualquer campo suspende as ações automáticas, mantendo a seleção inicial de referências. Cada rodada pode ter custo. Cada Skill ou plugin roda uma vez. Consultas MCP e à biblioteca aceitam novos argumentos. O resultado textual de cada ferramenta externa pode ter até 32 mil caracteres. Com Gemini, desative Código para usar ações. O campo de sistema permanece intacto.
- **Artefatos** abre respostas ou blocos de código para edição, download em texto ou reutilização no rascunho. A edição é temporária até baixar ou inserir. O Lume não executa os blocos.
- **Personalizar** permite alterar cores, fontes, largura, espaçamento, cantos, saudação, atalhos, movimento, ações e métricas. Por padrão, o chat ocupa a largura disponível. Para limitar a largura em pixels, abra **Tipografia e espaço**, desligue **Usar a largura disponível** e ajuste **Largura**. Se a paleta dificultar a leitura, use **Padrão → Salvar visual**. **Baixar Lume** no site abre as opções Android e Windows.

Para permitir consultas sucessivas, escolha **Documentos → Automática → Aprofundar consulta**, salve e aplique ao chat. O modelo pode solicitar novas buscas, uma página de PDF ou blocos numerados de texto de 8 KiB. O provedor precisa aceitar chamadas de função. Os resultados antigos das ferramentas saem da janela quando falta espaço. As atividades mostram o que foi consultado. Para sair do editor sem perder alterações, escolha **Continuar editando**.

## Modo Teste

O Lume verifica os dois modelos antes de iniciar uma comparação. Ao cancelar, as rodadas concluídas continuam disponíveis. Abra **Por modelo** para comparar acertos e tempo médio. Nas comparações às cegas, essa tabela só aparece depois de revelar as identidades.

Abra pela barra lateral ou pelo menu **Ferramentas**. Escolha uma tarefa, ajuste o enunciado e confira o modelo, as repetições e o número de envios antes de executar. O laboratório cria pedidos independentes do chat, sem instruções do VCS ou histórico. Cada modelo recebe a mesma amostra na comparação. Na comparação às cegas, a ordem de A e B é aleatória. Vote e depois revele os nomes. Os resultados, votos e métricas ficam na sessão. A exportação em texto inclui modelos, respostas e gabaritos, sem os arquivos originais.

- **Texto** tem tarefas de memória, cálculo, ordenação, instruções concorrentes, JSON, inversão, rastreamento e leitura crítica. Os testes gerados usam gabarito local por igualdade exata, ignorando espaços externos. Se editar o exercício, confira o gabarito.
- **Imagem** permite gerar padrões, contar formas, ler códigos, testar filtros ou recortar uma imagem própria. Marque a região com o mouse ou o dedo. O serviço recebe o recorte em JPEG.
- **Áudio** usa clipes curtos de até 32 MiB e trechos de até 30 segundos. Gemini recebe WAV mono se habilitado. O modo de energia envia uma série de medidas a cada 100 ms para comparar ritmo e pausas, sem som ou transcrição. Os formatos aceitos dependem do aparelho.
- **Vídeo** usa um arquivo local. Arraste sobre o vídeo para enquadrar a boca ou outro detalhe. As linhas representam diferenças de pixels e podem incluir movimento de câmera. A IA visual recebe uma imagem com 3 a 18 quadros em ordem temporal, sem áudio, por sequência completa. A reprodução normalmente pausa enquanto aguarda a resposta. Com **Acompanhar reprodução**, o vídeo continua e podem ocorrer intervalos sem análise. A leitura labial é experimental e pode ser inconclusiva. Não use as hipóteses como transcrição confiável.

Use apenas mídia que você tenha permissão de compartilhar com os provedores selecionados. O botão **Parar** cancela o trabalho pendente, mas as solicitações já recebidas pelo provedor podem ser cobradas.

## Escrever e reutilizar

- **Prompts** abre pela tela inicial, pelo menu **Ferramentas** ou com **Ctrl + /** (**⌘ + /** no Mac). **Novo** começa com o texto do editor. Você pode editar, pesquisar e excluir seus prompts. Eles ficam no perfil ativo. Com login, os prompts salvos explicitamente também vão para o Drive, inclusive os criados em conversa temporária. Não inclua chaves ou senhas.
- Escreva, por exemplo, `Revise o texto a seguir sem alterar meu tom. {{rascunho}}`. Ao selecionar o prompt, o Lume coloca o conteúdo do editor no lugar de `{{rascunho}}`. Sem o campo, acrescenta o prompt ao final. Você pode revisar tudo antes de enviar.
- Selecione um trecho de uma resposta ou pergunta e use **Citar trecho**. Para citar tudo, use **Citar resposta** nas ações da mensagem. A referência fica acima do editor, separada do seu texto. Clique para expandir ou use o × para removê-la. Uma nova citação substitui a anterior. O rascunho guarda ambas as partes. Ao enviar, o provedor recebe o trecho em formato de citação seguido da sua mensagem. A pergunta também tem seu próprio botão de cópia.
- Toque em uma imagem anexada ou gerada para ampliar e baixar. **Ajustar** volta à visão completa e **Esc** fecha a visualização. O clipe ao lado da mensagem continua disponível para anexar arquivos.

## Histórico, versões e comparação

Depois de editar uma pergunta ou de regenerar ou editar uma resposta, use as **setas ao lado de 1 / 2** na própria mensagem. Cada lado tem sua contagem. As setas abrem o caminho salvo com as mensagens seguintes e o rascunho daquele caminho, sem gastar tokens. Também é possível focar uma seta e usar ← e → no teclado.

### Gestos e tamanhos

- Deslize para a esquerda sobre uma mensagem para abrir a edição ou para a direita sobre uma resposta para citá-la. Se o texto já tiver versões, os gestos passam à próxima ou voltam à anterior. Na primeira e na última, deslizar além do limite não faz nada.
- Na tela inicial, deslize à esquerda para buscar conversas. No celular, deslize à direita na tela inicial ou a partir da margem esquerda da conversa para abrir o menu. Deslize à esquerda no menu para fechá-lo. Em **Personalizar → Elementos e movimento**, desative **Gestos de deslizar** se preferir usar os botões. Desativar as animações deixa a onda parada. **Animação inicial** oculta ou exibe a onda.
- Arraste o traço na borda da barra lateral para redimensioná-la. Na caixa de mensagem, o traço de cima ajusta a altura e o da direita ajusta a largura do chat. Ao comparar conversas, arraste a divisória entre elas. O Lume guarda as medidas no aparelho por perfil e faixa de tela.
- Use dois cliques, dois toques ou **Enter** na alça para restaurar a medida. Com a alça em foco, use as setas para mover 10 pixels, **Shift** e as setas para mover um pixel ou **Home** e **End** para ir aos extremos. **Esc** cancela o arraste.

### Continuar em outro aparelho

Entre na mesma conta Google em ambos os dispositivos. O Lume procura alterações ao voltar ao app e a cada 15 segundos com a tela ativa. Se você criou conversas antes do login, importe-as uma vez no aparelho original em **Minha conta → Trazer chats anteriores ao login**. Confira os [dados sincronizados e limites do Drive](../app/README.md#privacidade). Rascunhos, conversas temporárias e chaves de API ficam fora da sincronização.

Em **Minha conta**, compare o código do histórico e a quantidade de conversas e versões após sincronizar os dois aparelhos. Códigos diferentes indicam arquivos diferentes. Confira o login e o projeto OAuth. Se houver um ponto âmbar no avatar, abra a conta para ver o aviso de sincronização. Os chats recebidos ficam disponíveis antes da transferência de documentos, preferências e cópias em Markdown.

### Receber uma resposta enquanto uso outro aplicativo

O [aplicativo instalado](../app/README.md#respostas-em-segundo-plano) pode continuar recebendo a resposta. No site, mantenha a aba aberta. Se a geração for interrompida, a pergunta volta ao rascunho. Se houver texto recuperável, abra **Ferramentas → Recuperar texto interrompido** para ler, descartar ou acrescentar ao rascunho. O texto parcial fica fora do contexto até você decidir aproveitá-lo. Não há reenvio automático.

### Organização do histórico

**Conversas** mostra os chats originais e os ramos criados com **Ramificar daqui**. Edições, regenerações e trocas de VCS com histórico ficam em **Histórico → Versões automáticas**. O filtro aparece quando há versões na pasta ou em suas subpastas. A busca e os favoritos respeitam a seção selecionada. **Ramificações** continua mostrando a árvore completa. Cada ramo recebe uma cópia independente das instruções ao ser criado.

- Use **Ctrl + K** (ou **⌘ + K**) para pesquisar títulos e o texto das perguntas e respostas. A busca ignora acentos e maiúsculas e abre a mensagem encontrada, inclusive nas páginas antigas. Dentro de uma pasta, a busca inclui as subpastas. Use **…** para mover ou renomear uma conversa.
- A busca local usa **Rust e Tantivy** no navegador. O índice em memória começa a ser montado ao abrir o histórico e é liberado ao fechar. Digite, por exemplo, `revis relator` para encontrar “revisão do relatório”. Cada termo precisa aparecer no mesmo título ou mensagem. Termos exatos recebem peso adicional. Em conversas sem envio, a busca cobre o título do rascunho. O conteúdo de anexos e os registros de ferramentas ficam fora do índice.
- A busca básica por texto fica disponível durante a preparação, caso o WebAssembly falhe ou para consultas só com símbolos, com mais de 64 termos ou com algum termo de 256 bytes ou mais. A busca no histórico não chama APIs de IA.
- A estrela marca cada pergunta ou resposta separadamente. Use **Favoritos** para filtrá-las. O alfinete continua reservando espaço no contexto do modelo.
- Clique no lápis para editar. O reenvio e a geração de outra resposta criam uma versão com o histórico anterior à pergunta. Marque **Enviar sem as mensagens anteriores** para começar só com a nova pergunta e seus anexos. O modelo e o prompt do sistema continuam valendo.
- Na resposta, edite o texto manualmente ou selecione um trecho e peça uma alteração. Revise a proposta, aplique o trecho e salve a versão. **Enviar como pergunta** usa o texto da resposta como uma nova pergunta sem histórico. As mensagens posteriores permanecem no original.
- **Ramificar daqui** cria uma cópia até aquela resposta. Abra **Ramos** (Ramificações) para navegar entre versões. Use o ícone de duas colunas na árvore ou no histórico para comparar. A referência é somente leitura e fica acima do chat em telas pequenas. Troque os lados ou traga uma resposta para o rascunho antes de decidir o que enviar.

A busca, as edições manuais e a criação de ramos são locais. Cada ramo salvo ocupa espaço no navegador, incluindo os anexos copiados. Versões temporárias ficam em memória até sair da conversa temporária ou recarregar. Reenvios e regenerações usam a API selecionada e podem gerar cobrança. A regeneração de trecho envia a pergunta com seus anexos, o texto completo da resposta com a seleção indicada, a orientação e o contexto anterior que couber. As ferramentas de busca, código e geração de imagens ficam desligadas nessa operação.

Em **Ferramentas** e **Configurações**, arraste o seletor de raciocínio ou use as setas do teclado nos modelos compatíveis.

## Criar e editar imagens

Abra **Ferramentas → Criar ou editar imagem**, selecione o modelo e clique em **Usar no chat**. Descreva a cena ou anexe referências em PNG, JPEG ou WebP. Uma resposta pode ser baixada ou usada novamente em **Editar imagem**. O modo dedicado envia apenas o prompt do sistema, o pedido atual e seus anexos. Para incluir uma imagem anterior, anexe-a explicitamente.

- Deixe a proporção e a qualidade em automático ou escolha os controles disponíveis para o modelo. Em modelos compatíveis, escolha **Resolução → Personalizada** e informe a largura e a altura em pixels. O tamanho aceito e o resultado dependem da API. Os ajustes avançados incluem formato, transparência e complexidade conforme a integração. No Gemini, selecione o tamanho em K.
- Para edição localizada, use **Marcar área** no anexo. Passe o mouse para prever o diâmetro, pinte a região em azul com o mouse ou o dedo e clique em **Aplicar seleção**. Há borracha, desfazer, refazer, inversão, zoom e arraste. Com **Preservar fora da seleção** ligado, o Lume recompõe a imagem no aparelho, no tamanho original e em PNG, inclusive nas regiões transparentes. A resolução solicitada ao modelo pode ser diferente do tamanho desse arquivo final.
- Use uma única imagem com máscara em [GPT Image](https://developers.openai.com/api/docs/guides/image-generation/), API de edição compatível ou WebUI. [Gemini](https://ai.google.dev/gemini-api/docs/image-generation) e [OpenRouter](https://openrouter.ai/docs/guides/overview/multimodal/image-generation) usam referências inteiras nesta versão. A disponibilidade varia por conta e modelo. É possível digitar outro ID de imagem.
- O Lume não aplica cota diária de imagens. Há limites de memória, de anexos (16 MB por seleção), de dimensões e do serviço escolhido. Provedores podem cobrar por geração e edição.

## Modelos locais e APIs personalizadas

No seletor de modelos, abra **Modelos locais e APIs → Adicionar modelo**. Inicie o servidor de sua escolha, confira a URL, use **Buscar modelos** ou digite o ID e salve. A chave Bearer é opcional. O Lume funciona como cliente. Ele não instala pesos nem executa um modelo embutido.

| Preset | URL base usual | Função |
| --- | --- | --- |
| [Ollama](https://docs.ollama.com/api/openai-compatibility) | `http://127.0.0.1:11434/v1` | Chat, inclusive visão quando disponível |
| [LM Studio](https://lmstudio.ai/docs/developer/openai-compat) | `http://127.0.0.1:1234/v1` | Chat com descoberta de modelos |
| [Stable Diffusion WebUI](https://github.com/AUTOMATIC1111/stable-diffusion-webui/wiki/API) | `http://127.0.0.1:7860` | Inicie com `--api`. Geração e edição com checkpoint, semente, passos, intensidade e prompt negativo |
| API compatível | URL base fornecida pelo serviço, geralmente até `/v1` | Chat via `/chat/completions` com ou sem streaming, ou imagem via `/images/generations` e `/images/edits` com resposta base64 |

A conexão é direta, inclusive na edição local com Node. Permita no servidor apenas as origens que você usa, como `https://cjoaovictor955.github.io` para a edição web, `https://lume.invalid` nos apps e `http://127.0.0.1:5173` em desenvolvimento. Pode ser preciso autorizar acesso à rede local no navegador. HTTP fica restrito ao próprio dispositivo. No telefone, use uma URL HTTPS confiável e autenticada para um servidor no PC. Evite expor servidores sem autenticação à internet.

Conexões pessoais e suas chaves são salvas no cofre do IndexedDB neste perfil e abertas ao iniciar o Lume. A mesma ressalva sobre scripts na origem vale para elas. Confira o endereço antes de buscar modelos ou enviar. Remova pelo ícone de lixeira em **Meus modelos**. Os dados da conexão não acompanham o histórico sincronizado. Configure o modelo em cada aparelho.

## Consumo e tarifas

Clique no contador de tokens e abra **Custo e saldo**. O cartão do provedor ativo abre o painel oficial. **Consultar saldo** usa a chave configurada apenas ao clicar, sem enviar mensagens. A DeepSeek informa valores por moeda. Na OpenRouter, se a conta negar acesso, o Lume tenta mostrar o limite restante da chave separadamente. Na Groq, as cotas exibidas são as da resposta mais recente do modelo nesta sessão, quando os cabeçalhos estão disponíveis.

Em chats permanentes, **Estimar por saldo informado** salva o saldo atual em USD e o custo acumulado como referência neste aparelho. Só a diferença de gastos deste provedor no ramo atual será descontada. O valor pode divergir da conta se houver uso em outros chats, recargas, alterações de preço ou custos incompletos. Use **Limpar** para remover a referência.

O total em USD cobre os turnos salvos no ramo atual, inclusive os turnos antigos que já saíram da janela do modelo. Selecione um modelo para conferir as parcelas. Em conversas com várias perguntas, **Por turno deste modelo** mostra os valores em páginas, começando pelas mais recentes. A previsão da próxima entrada considera o modelo ativo, sem desconto de cache, saída ou ferramentas.

- O Lume soma as rodadas do VCS e preserva as medições ao salvar edições e regenerações parciais. Cada ramo inclui sua parte compartilhada com o original. Somar ramos repete esses turnos. Versões antigas, envios interrompidos e edições descartadas podem não ter registro.
- O valor de entrada comum desconta os tokens lidos do cache. A economia é a diferença para a tarifa sem cache. Raciocínio já integra a saída. Uma chamada de busca pode incluir várias consultas. O Lume usa a contagem de chamadas confirmadas, sem cobrar cada termo ou fonte.
- **≈** indica estimativa às tarifas atuais, **—** indica que falta informação e **\*** sinaliza um subtotal incompleto. Sem dados de cache, a estimativa usa entrada comum. Cobranças adicionais como mídia sem medição, gravações de cache, contêineres, impostos e contratos especiais podem alterar a fatura. Consulte o provedor para confirmar. O [OpenRouter](https://openrouter.ai/docs/cookbook/administration/usage-accounting) tem prioridade quando informa o custo, inclusive zero. Uma chave própria pode gerar outra cobrança fora dele.
- **Ver e ajustar tarifas** permite valores fixos por milhão de tokens e por chamada de busca, em USD. Para uma API sem preço cadastrado, use **Definir tarifa**. **Plano gratuito** zera as estimativas e **Restaurar** volta aos padrões. O ajuste é local ao perfil e dispositivo, vale também para o histórico e substitui regras de horário e contexto longo. Ele não muda o plano no provedor.
- O **Modo Teste** mantém custos separados por sessão e por modelo, com exportação por resposta. Em testes cegos os preços e identificadores ficam ocultos até a revelação. A prévia do VCS calcula cada ensaio separadamente. Esses testes não são somados ao chat.

Referências da tabela padrão de 23/12/2026 em [OpenAI](https://developers.openai.com/api/docs/pricing), [GPT-5.6 Sol](https://developers.openai.com/api/docs/models/gpt-5.6-sol), [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini), [Groq](https://console.groq.com/docs/models), [cache da Groq](https://console.groq.com/docs/prompt-caching), [Claude](https://platform.claude.com/docs/en/about-claude/pricing), [busca do Claude](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool), [Gemini](https://ai.google.dev/gemini-api/docs/pricing) e [DeepSeek](https://api-docs.deepseek.com/quick_start/pricing). As faixas de contexto são aplicadas por chamada. Para a DeepSeek, o horário de pico é aproximado pelo fim do turno em UTC, sem calendário de feriados.

## Ferramentas

Clique no botão de controles ao lado do clipe para escolher o raciocínio e ativar busca, código ou imagens conforme o modelo. A mudança vale imediatamente para esta conversa. O menu abre acima do botão e se fecha com Esc ou um clique fora dele. Use **Mais ajustes** para definir limites e padrões. O nome do modelo usado aparece nos detalhes de cada resposta. O Lume recupera o texto dos eventos finais da OpenAI quando os trechos transmitidos estão incompletos. Se o provedor encerrar sem conteúdo, o rascunho volta ao editor sem reenvio automático.

| Integração | Raciocínio | Pesquisa web | Código hospedado | Gerar imagem |
| --- | --- | --- | --- | --- |
| [OpenAI Responses](https://developers.openai.com/api/docs/quickstart) | Sim | Sim | Sim | Sim |
| [Gemini](https://aistudio.google.com/api-reference/generate-content/stream-generate-content) | Sim | Desativada | Sim | Modo dedicado |
| [Claude Messages](https://platform.claude.com/docs/en/models/overview) | Sim | Sim | Sim | Não |
| [Groq Chat Completions](https://console.groq.com/docs/api-reference) | Sim | Não | Não | Não |
| [OpenRouter](https://openrouter.ai/docs/api_reference/models) | Conforme o modelo | Não | Não | Modo dedicado |
| [DeepSeek](https://api-docs.deepseek.com/) | Conforme o modelo | Não | Não | Não |

Para usar a Groq, busque **Groq** no seletor e escolha GPT-OSS 20B, GPT-OSS 120B ou Qwen 3.8 27B. Para receber raciocínio no [Qwen pela Groq](https://console.groq.com/docs/reasoning), escolha Baixo, Médio ou Alto em Ferramentas. Insira uma chave da Groq no painel de chaves. Esses modelos usam a API da Groq e aceitam texto e arquivos de texto. Se o contexto tiver uma imagem ou PDF, o envio é bloqueado antes da chamada. O modo automático usa o padrão do provedor.

Para usar **OpenRouter** ou **DeepSeek**, salve a chave na aba da empresa em **Chaves de API**. Escolha a mesma empresa no seletor e pesquise o nome ou o ID do modelo. No chat, essas integrações aceitam texto e arquivos de texto. Cada empresa usa sua própria chave, inclusive quando duas oferecem o mesmo modelo. Por exemplo, selecionar GPT-OSS no OpenRouter usa somente a chave do OpenRouter. O Lume não tenta outra empresa quando uma chamada falha.

O [catálogo do OpenRouter](https://openrouter.ai/docs/api_reference/models) considera as permissões da chave e as preferências da conta. O serviço encaminha os pedidos para provedores de modelos. Confira preços e privacidade antes de enviar. Na rota [openrouter/free](https://openrouter.ai/openrouter/free), o modelo pode variar. Clique no horário da resposta para ver a rota escolhida e, quando for diferente, o modelo informado pelo serviço. Se o navegador bloquear a conexão de um provedor no Pages, use a edição local.

O provedor define os modelos e as ferramentas disponíveis para cada conta. Habilitar uma ferramenta permite ao modelo usá-la. A execução de código acontece no ambiente do provedor. O uso da API e das ferramentas pode gerar cobranças. O Lume não repete pedidos automaticamente.

- **Raciocínio** mostra o texto que o provedor disponibiliza, separado da resposta. O painel abre quando esse texto chega durante a geração. Clique para recolher ou reabrir. O tempo é uma estimativa entre eventos. Alguns modelos enviam apenas a contagem de tokens ou um resumo ao final. Em **Automático**, o modelo pode pular o raciocínio. Escolha um nível em **Ferramentas** para solicitá-lo. A OpenAI pode exigir verificação da organização para [resumos](https://developers.openai.com/api/docs/guides/reasoning). Conteúdo interno privado não está disponível. **Pesquisas e fontes** e **Código executado** ficam em controles separados.
- **Janela de contexto** abre ao clicar no contador. O topo estima o próximo envio com histórico selecionado, instruções, rascunho e anexos. Durante a geração inclui a resposta em andamento. **Janela livre** mostra a capacidade teórica restante. **Margem de entrada** desconta a reserva de saída e considera o teto de entrada, a compactação e eventuais recusas do provedor. A estimativa local (≈) pode variar, sobretudo com imagens e PDFs. A tabela compara o último turno concluído com a sessão inteira, somando as chamadas do VCS e o histórico reenviado. Cache já faz parte da entrada e raciocínio faz parte da saída. O traço indica dado indisponível, zero indica zero informado e o asterisco marca dados parciais.
- Passe o mouse ou use Tab para ver as dicas dos botões. Esc fecha a dica.
- **Anexos** podem ser arrastados, colados ou selecionados no clipe. São aceitos PNG, JPEG, WebP, PDF e texto em UTF-8, incluindo Markdown, CSV e código. Até 16 MiB por seleção. O servidor aceita até 32 MiB por pedido JSON completo, incluindo histórico e anexos em base64. O limite de contexto do modelo e os limites de cada provedor continuam valendo.
- **Pesquisa** mostra a consulta em andamento. Abra a linha acima da resposta para ver as consultas e os links sem duplicatas, com fontes citadas primeiro. As animações de raciocínio, pesquisa, código e resposta respeitam o movimento reduzido. A integração do Claude permite até cinco buscas por pedido. A pesquisa do Gemini fica desativada por causa dos [requisitos de apresentação de sugestões do Google](https://aistudio.google.com/docs/terms#grounding-with-google-search).
- **Histórico** permite reabrir ou excluir conversas. **Exportar conversa** abre uma prévia em TXT ou Markdown. Por padrão, só as perguntas e respostas entram no arquivo. Cada uma pode ser desmarcada. É possível incluir separadamente consultas, fontes, resumos públicos do raciocínio, código executado, saídas, nomes dos anexos e prompt do sistema. A prévia mostra o começo do arquivo e uma estimativa para o total. Revise os dados antes de compartilhar. Links, código e formatação escritos na mensagem continuam no texto. Você pode anexar o TXT em outro chat se couber na janela. Baixe as imagens geradas pelo botão junto à imagem.
- As alças de tamanho ficam ocultas por padrão. Para usá-las, ative **Personalizar → Elementos e movimento → Ajustar tamanhos por arraste** e salve o visual. Desligar a opção volta às dimensões do tema e preserva as medidas para quando você reativá-la.
