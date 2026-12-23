# Lume · AI Studio

Estúdio de IA minimalista com OpenAI, Gemini, Claude, Groq, OpenRouter e DeepSeek. Use suas próprias chaves, configure modelos e acompanhe o contexto de cada conversa.

## Aplicativos

[Baixar para Windows e Android](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest) · [Guia de instalação, Google Drive e compilação](app/README.md). O login Google é opcional e requer OAuth. No Drive, a pasta Lume reúne os chats em Markdown. A partir da versão 1.1, o Android prepara atualizações em redes sem franquia e o Windows avisa quando há uma nova versão. Desde a versão 1.3.0, a sincronização também está disponível no site oficial para contas de teste.

## Entrar com Google

Clique em **Entrar com Google** no canto superior direito. Em telas pequenas, procure o ícone do Google com **Entrar**. Escolha se deseja incluir os chats já concluídos, clique em **Continuar com Google** e autorize o Drive na janela do Google. O projeto está em teste. Só os usuários de teste cadastrados no Google Cloud conseguem entrar.

O Lume sincroniza o histórico da conta entre o site publicado, o Android e o Windows. O app Windows pede o arquivo de configuração OAuth do computador na primeira conexão. No site, o [Google Identity Services](https://developers.google.com/identity/oauth2/web/guides/use-token-model) é carregado ao abrir o painel de conta. Se a sessão expirar, clique em **Minha conta → Reconectar com Google** e escolha a mesma conta. O token e a senha extra, quando usada, ficam no cofre do perfil. O login é opcional. Para detalhes sobre armazenamento, permissões, saída e cópias em Markdown, consulte o [guia de privacidade](app/README.md#privacidade).

## Acessar pelo GitHub Pages

[Abrir o Lume online](https://cjoaovictor955.github.io/lume-ai-studio/). O site é gratuito. Os provedores podem cobrar pelas chamadas. Clique no modelo no topo, pesquise **GPT-5.6 Sol** e use a estrela para torná-lo padrão. Ao abrir uma empresa no seletor, o Lume consulta todas as páginas do catálogo disponível para a chave daquela empresa. A busca inicial usa a lista local. Para pesquisar todos os IDs da conta, entre na empresa e pesquise ali. Sem chave ou se a consulta falhar, aparece a lista local.

Modelos reconhecidos como incompatíveis aparecem com **Fora do chat**. A listagem não garante suporte ao envio de mensagens. Modelos sem perfil predefinido usam ajustes automáticos, sem ferramentas opcionais. O Lume conserva os limites conhecidos ao salvar o modelo padrão e as conversas. Quando os limites não estão disponíveis, a janela estimada é de 32.768 tokens. Abra a empresa novamente para atualizar.

O cronômetro acompanha a atualização da tela e mede o tempo desde o envio até a conclusão no aparelho. Em respostas longas, o relógio acompanha o texto. Se subir para reler uma mensagem, use a seta **Ir para o fim** para voltar a acompanhar a geração.

Na barra lateral, **Índice** (Nesta conversa) filtra perguntas do chat atual por texto, favoritos, raciocínio disponível, web ou código. Selecione uma pergunta para ir até ela, inclusive em páginas anteriores. Para copiar apenas um bloco de código, use o ícone no canto do bloco.

No fim da resposta, clique no horário para ver a duração, o tempo até o primeiro texto, a mediana e o pico de tokens por segundo. O cálculo agrupa o texto recebido em intervalos de um segundo a partir do primeiro bloco, incluindo pausas e o último intervalo incompleto. A aproximação usa 3,5 caracteres por token. O agrupamento da rede pode alterar os resultados. Respostas em um único instante não exibem velocidade. Os totais de uso enviados pelo provedor aparecem separados. Versões editadas mostram a data da edição e os registros antigos conservam apenas os dados disponíveis.

Na edição web, o navegador chama o provedor diretamente. Com **Lembrar neste navegador** ativado por padrão, **Salvar chave** grava uma cópia por provedor no IndexedDB do perfil. A página verifica apenas quais provedores estão salvos ao abrir. A chave é descriptografada ao abrir o catálogo da empresa ou enviar uma mensagem. A proteção usa AES-GCM com uma chave não exportável do Web Crypto no mesmo banco. Quem tiver acesso ao perfil e scripts ou extensões com acesso à origem podem usar a credencial. Outros projetos no mesmo domínio do GitHub Pages compartilham a origem. Desative a opção antes de inserir uma chave em dispositivos compartilhados. **Usar nesta aba** substitui a cópia salva por uma temporária. Para apagar, use **Chaves de API → Remover chave**. Limpar os dados do site também apaga as conversas. Use apenas em ambiente de confiança. Para chaves sensíveis, prefira a versão local com servidor, conforme a [orientação da OpenAI](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety). O histórico é separado por origem e não sincroniza com a versão local.

## Começar localmente

Instale [Node.js 24](https://nodejs.org/) com npm. Na pasta do projeto, execute os comandos abaixo.

```sh
npm ci
npm run build
npm start
```

Abra [127.0.0.1:4317](http://127.0.0.1:4317). Mantenha o processo ativo enquanto usa o site. Depois da primeira compilação, basta rodar `npm start`. Para encerrar, use Ctrl+C no terminal. Se precisar trocar de porta, defina `PORT` antes de iniciar.

1. Clique em **Configurar chave de API**. Escolha [OpenAI](https://platform.openai.com/api-keys), [Gemini](https://aistudio.google.com/apikey), [Groq](https://console.groq.com/keys), [Anthropic](https://platform.claude.com/settings/keys), [OpenRouter](https://openrouter.ai/settings/keys) ou [DeepSeek](https://platform.deepseek.com/api_keys). Cole a chave apenas nesse campo. Ela será validada no primeiro pedido.
2. Escolha o modelo no topo. Clique na estrela para marcar o padrão de novas conversas. A seleção inicial é GPT-5.4 mini e o tema inicial é preto.
3. Abra **Prompt do sistema** para definir as instruções da conversa. O editor não impõe limite de caracteres. Em **Configurações**, você pode salvar instruções, ferramentas e parâmetros como padrão neste navegador.
4. Envie com Enter e quebre a linha com Shift+Enter. Se desativar o envio com Enter, use Ctrl+Enter. Para buscar conversas, use Ctrl+K.

## Oficina e personalização

Abra **VCS e extensões** na barra lateral. No celular use **Abrir menu**. Em **Criar VCS**, escolha o modelo, configure o raciocínio, os limites de saída e as ferramentas, depois use **Salvar VCS → Usar neste chat**. Para uma conversa com mensagens, o Lume cria um ramo com o histórico e os favoritos. Cada chat recebe uma cópia dos parâmetros. Reaplique o VCS após editar. A trava mantém modelo e esforço enquanto estiver ativa.

O texto de sistema do VCS começa vazio e é enviado literalmente no campo de instruções do adaptador de chat. Sem texto, o campo é omitido. A compactação pode incluir trechos no pedido do usuário e pesquisas nas respostas anteriores. Os provedores podem aplicar regras próprias, ignorar parâmetros ou recusar um valor. Temperatura e Top-P aparecem conforme a integração. A penalidade de repetição está disponível para o OpenRouter. Para modelos locais, adicione a conexão de chat antes de criar o VCS.

- **Documentos** aceita seleção múltipla e arrastar arquivos. Com a conta conectada, os originais são sincronizados pelo Drive e mantidos no IndexedDB para uso local. Para documentos antigos, sincronize primeiro o aparelho original. Se criou o VCS sem login, importe os dados locais ao conectar. A biblioteca depende das cotas do aparelho e da conta.
- **Consulta ao enviar** começa em Automática nos novos VCS. Para os anteriores, edite o VCS, selecione Automática e reaplique no chat. A cada envio, o Lume consulta os documentos e pode transmitir trechos, imagens e páginas renderizadas ao provedor. A consulta automática é temporária. Em **Revisar antes de enviar**, você pode remover fontes e os anexos aprovados integram a conversa. Use **Desligada** para anexar manualmente.
- Para texto e PDF com texto selecionável, a busca local classifica até quatro trechos por arquivo. O leitor local acessa textos em fluxo e solicita intervalos de bytes do PDF conforme a página. Uma busca geral pode percorrer todas as páginas. Na leitura local de PDFs digitalizados, um modelo com visão recebe até três páginas como imagem. Peça uma página específica, como “página 7”. PNG, JPEG e WebP também precisam de visão. Os originais ficam na biblioteca. A seleção inicial usa até 40% dos tokens restantes e respeita o espaço de transporte da conversa. Imagens grandes ganham uma prévia reduzida. O tamanho do original não determina o tamanho enviado. A memória do aparelho, o formato do PDF, as cotas de armazenamento e os limites do provedor ainda se aplicam. Confira os envios e avisos na seção **Oficina** da resposta.
- **Skills** importa instruções Markdown e permite encaixar o texto do editor com `{{rascunho}}`. **Plugins** aceita transformações locais em JSON, por exemplo `{"name":"Linhas únicas","steps":["trim","unique","sort"]}`. Há também `uppercase`, `lowercase` e `{"template":"Revise {{rascunho}}"}`. Revise o resultado e aplique no editor. Nenhum script externo é executado.
- **MCP** conecta a um servidor [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) por HTTPS ou HTTP local permitido. Requer CORS, acesso sem autenticação, JSON ou SSE. O servidor deve expor o cabeçalho de sessão se o utilizar. A primeira página de ferramentas aparece após conectar. Na execução manual, confira o destino e os argumentos antes de confirmar. O limite de resposta é 4 MiB. O endereço e as permissões ficam no aparelho por perfil e VCS.
- **Ações → Uso automático** disponibiliza as Skills e os plugins selecionados a modelos com chamadas de função. Para MCP, selecione o VCS na aba **MCP**, conecte e permita explicitamente cada ferramenta de leitura. Essa autorização é independente de Skills e plugins. O servidor declara se a ação é de leitura. Confie apenas em servidores verificados, pois os argumentos podem conter dados do chat ou dos documentos e o provedor recebe o resultado. Revogue na mesma aba.
- O modelo escolhe quando pedir uma ação. O Lume espera o fim da transmissão, verifica permissões e entrega o resultado como anexo temporário na rodada seguinte. Em **Ações**, defina de 0 a 100 ações e de 0 a 50 rodadas extras por pergunta. Em branco, os padrões são 6 e 3. Zero em qualquer campo suspende as ações automáticas, mantendo a seleção inicial de referências. Cada rodada pode ter custo. Cada Skill ou plugin roda uma vez. Consultas MCP e à biblioteca aceitam novos argumentos. O resultado textual de cada ferramenta externa pode ter até 32 mil caracteres. Com Gemini, desative Código para usar ações. O campo de sistema permanece intacto.
- **Artefatos** abre respostas ou blocos de código para edição, download em texto ou reutilização no rascunho. A edição é temporária até baixar ou inserir. O Lume não executa os blocos.
- **Personalizar** permite alterar cores, fontes, largura, espaçamento, cantos, saudação, atalhos, movimento, ações e métricas. Se a paleta dificultar a leitura, use **Padrão → Salvar visual**. **Baixar Lume** no site abre as opções Android e Windows.

Para permitir consultas sucessivas, escolha **Documentos → Automática → Aprofundar consulta**, salve e aplique ao chat. O modelo pode solicitar novas buscas, uma página de PDF ou blocos numerados de texto de 8 KiB. O provedor precisa aceitar chamadas de função. Os resultados antigos das ferramentas saem da janela quando falta espaço. As atividades mostram o que foi consultado. Para sair do editor sem perder alterações, escolha **Continuar editando**.

## Idioma

Em **Configurações → Idioma**, escolha Português (Brasil), English ou Español. A primeira abertura segue o primeiro idioma compatível do navegador ou aparelho, com português como alternativa. A troca é imediata e vale para este navegador ou aplicativo, mesmo ao trocar de conta. Se o armazenamento estiver bloqueado, a escolha dura até recarregar. O idioma da interface não acrescenta instruções ao modelo. Conversas, prompts salvos e arquivos permanecem no idioma original. Mensagens de serviços e do sistema podem seguir outro idioma.

## Modo Teste

Abra pela barra lateral ou pelo menu **Ferramentas**. Escolha uma tarefa, ajuste o enunciado e confira o modelo, as repetições e o número de envios antes de executar. O laboratório cria pedidos independentes do chat, sem instruções do VCS ou histórico. Cada modelo recebe a mesma amostra na comparação. Na comparação às cegas, a ordem de A e B é aleatória. Vote e depois revele os nomes. Os resultados, votos e métricas ficam na sessão. A exportação em texto inclui modelos, respostas e gabaritos, sem os arquivos originais.

- **Texto** tem tarefas de memória, cálculo, ordenação, instruções concorrentes, JSON, inversão, rastreamento e leitura crítica. Os testes gerados usam gabarito local por igualdade exata, ignorando espaços externos. Se editar o exercício, confira o gabarito.
- **Imagem** permite gerar padrões, contar formas, ler códigos, testar filtros ou recortar uma imagem própria. Marque a região com o mouse ou o dedo. O serviço recebe o recorte em JPEG.
- **Áudio** usa clipes curtos de até 32 MiB e trechos de até 30 segundos. Gemini recebe WAV mono se habilitado. O modo de energia envia uma série de medidas a cada 100 ms para comparar ritmo e pausas, sem som ou transcrição. Os formatos aceitos dependem do aparelho.
- **Vídeo** usa um arquivo local. Arraste sobre o vídeo para enquadrar a boca ou outro detalhe. As linhas representam diferenças de pixels e podem incluir movimento de câmera. A IA visual recebe uma imagem com 3 a 18 quadros em ordem temporal, sem áudio, por sequência completa. A reprodução normalmente pausa enquanto aguarda a resposta. Com **Acompanhar reprodução**, o vídeo continua e podem ocorrer intervalos sem análise. A leitura labial é experimental e pode ser inconclusiva. Não use as hipóteses como transcrição confiável.

Use apenas mídia que você tenha permissão de compartilhar com os provedores selecionados. O botão **Parar** cancela o trabalho pendente, mas as solicitações já recebidas pelo provedor podem ser cobradas.

## Escrever e reutilizar

- **Prompts** abre pela tela inicial, pelo menu **Ferramentas** ou com **Ctrl + /** (**⌘ + /** no Mac). **Novo** começa com o texto do editor. Você pode editar, pesquisar e excluir seus prompts. Eles ficam no perfil ativo. Com login, os prompts salvos explicitamente também vão para o Drive, inclusive os criados em conversa temporária. Não inclua chaves ou senhas.
- Escreva, por exemplo, `Revise o texto a seguir sem alterar meu tom. {{rascunho}}`. Ao selecionar o prompt, o Lume coloca o conteúdo do editor no lugar de `{{rascunho}}`. Sem o campo, acrescenta o prompt ao final. Você pode revisar tudo antes de enviar.
- Selecione um trecho de uma resposta ou pergunta e use **Citar trecho**. Para citar tudo, use **Citar resposta** nas ações da mensagem. O texto aparece no rascunho como citação Markdown. A pergunta também tem seu próprio botão de cópia.
- Toque em uma imagem anexada ou gerada para ampliar e baixar. **Ajustar** volta à visão completa e **Esc** fecha a visualização. O clipe ao lado da mensagem continua disponível para anexar arquivos.

## Continuar de onde parou

A barra lateral mostra até 40 conversas recentes e identifica rascunhos. No celular, toque no menu para abrir a lista. No computador, você pode recolher a barra e o Lume lembra a preferência. A estrela do seletor deixa o modelo favorito no topo e define o padrão de novas conversas. Ele também aparece primeiro na lista da empresa, mesmo se a consulta ao catálogo não o devolver. O acesso ao modelo depende do provedor. Ao reabrir um chat, ele mantém o próprio modelo.

Cada aba lembra a conversa selecionada. Uma nova aba usa a última seleção. O rascunho, os anexos e os ajustes ficam no IndexedDB deste navegador. O aviso **Rascunho salvo neste dispositivo** indica que a gravação terminou. Se duas abas editarem a mesma conversa, use **Salvar cópia** para preservar as duas versões. Ao atualizar de uma versão anterior, pode ser preciso fechar as abas antigas do Lume para liberar a migração do histórico.

Enquanto o modelo responde, você pode escrever o texto da próxima mensagem. Ele permanece no editor e o envio é manual. Durante a geração, Enter insere uma nova linha. Para anexar outro arquivo, aguarde a conclusão.

Se um envio for interrompido, o Lume recupera a pergunta e o texto digitado durante a geração no mesmo rascunho, separados por uma linha em branco, sem fazer uma nova chamada. Durante a geração, salva trechos do texto recebido com intervalo mínimo de 1,5 segundo. Os últimos trechos podem se perder. Uma **Resposta parcial** fica fora do contexto e da exportação até você decidir como usar o texto. Você pode descartá-la ou trazê-la para o rascunho.

Conversas, rascunhos e anexos são dados locais sem criptografia adicional. Sem login, cada aparelho usa seu próprio histórico. A conversa temporária fica fora do salvamento e da busca. Os rascunhos de cada ramo temporário ficam separados em memória até sair do modo temporário ou recarregar. Limpar os dados do site apaga o histórico. Exporte o que quiser conservar antes disso.

## Histórico, versões e comparação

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
- **Janela de contexto** fica recolhida no topo. Clique ou toque no contador para ver a entrada do último turno e os totais de entrada, saída e raciocínio da conversa atual. Um turno pode ter várias chamadas do VCS. A janela considera a última chamada, os totais somam todas as contagens recebidas. **Entrada (cache)** mostra a parcela da entrada reutilizada pelo provedor, já incluída no total. O traço indica dados ausentes. A saída pode incluir raciocínio, conforme o provedor. Ao editar a conversa, o sinal ≈ indica uma estimativa local. Ela considera histórico, prompt e anexos e pode variar bastante, especialmente para imagens e PDFs. O indicador não é um total de gastos.
- Passe o mouse ou use Tab para ver as dicas dos botões. Esc fecha a dica.
- **Anexos** podem ser arrastados, colados ou selecionados no clipe. São aceitos PNG, JPEG, WebP, PDF e texto em UTF-8, incluindo Markdown, CSV e código. Até 16 MiB por seleção. O servidor aceita até 32 MiB por pedido JSON completo, incluindo histórico e anexos em base64. O limite de contexto do modelo e os limites de cada provedor continuam valendo.
- **Pesquisa** mostra as fontes citadas como links. A integração do Claude permite até cinco buscas por pedido. A pesquisa do Gemini fica desativada por causa dos [requisitos de apresentação de sugestões do Google](https://aistudio.google.com/docs/terms#grounding-with-google-search).
- **Histórico** permite reabrir ou excluir conversas. **Exportar conversa** abre uma prévia em TXT ou Markdown. Por padrão, só as perguntas e respostas entram no arquivo. Cada uma pode ser desmarcada. É possível incluir separadamente consultas, fontes, resumos públicos do raciocínio, código executado, saídas, nomes dos anexos e prompt do sistema. A prévia mostra o começo do arquivo e uma estimativa para o total. Revise os dados antes de compartilhar. Links, código e formatação escritos na mensagem continuam no texto. Você pode anexar o TXT em outro chat se couber na janela. Baixe as imagens geradas pelo botão junto à imagem.

## Privacidade e execução

Na versão local, o servidor Node escuta somente em `127.0.0.1`. Cada chave fica na memória do processo, associada a uma sessão por cookie HttpOnly. A sessão expira após quatro horas sem uso. Para apagar uma chave, use **Chaves de API → Remover chave** ou pare o servidor. Essa sessão em memória se aplica aos provedores integrados. As conexões pessoais em **Meus modelos** usam o cofre local do navegador, conforme descrito acima.

O histórico normal, incluindo instruções e anexos, fica no IndexedDB do navegador. As preferências e os padrões escolhidos ficam no armazenamento local e, ao entrar, também no perfil privado do Drive. Confira os dados incluídos no [guia de sincronização](app/README.md#privacidade). Em um computador compartilhado, use **Conversa temporária** e evite salvar instruções sensíveis como padrão. A conversa temporária dispensa o histórico local. As políticas de retenção do provedor ainda se aplicam.

Cada envio inclui o prompt, as mensagens selecionadas e os anexos correspondentes. Trocar de provedor nessa conversa repassa esse contexto no próximo envio. Para começar com contexto vazio, abra uma nova conversa e confira as instruções padrão.

### Projetos longos

O chat exibe páginas de 12 interações. Use **Anteriores** para consultar mensagens antigas e o alfinete para fixar uma pergunta, seus anexos e a resposta no contexto. A paginação não controla o envio. Clique no contador de tokens e em **Gerenciar contexto** para mudar de estratégia. Por padrão, o Lume pergunta antes de reduzir o histórico. É possível mudar o padrão em Configurações.

A margem de entrada é estimada em 85% da janela ou menos se for preciso reservar mais tokens para a saída. O aplicativo também verifica o volume dos anexos. Se o provedor recusar o tamanho, o Lume preserva o rascunho e reduz a meta para 75% da estimativa recusada nessa conversa e modelo durante a sessão. Não há reenvio automático.

- **Compactar** mira 32 mil tokens. O Lume seleciona pares de mensagens por relevância, prioriza o começo e as últimas interações e inclui pequenos trechos de outros turnos quando há espaço. Essa seleção é local e pode perder detalhes.
- **Rolagem infinita** mantém os pares mais recentes que cabem em sequência. As interações antigas continuam no histórico local. As duas estratégias preservam os fixados. Se os itens obrigatórios ultrapassarem a janela, reduza o pedido ou desafixe mensagens.
- **Exportar conversa** permite selecionar os campos sem modificar a conversa. O Lume já exclui o resumo de raciocínio dos envios normais. Retirá-lo de um arquivo não garante que a conversa inteira caiba.

**Reutilizar pesquisas** vem ligado em Configurações. O Lume inclui até cerca de 4.800 caracteres de consultas, títulos e links do mesmo provedor entre as interações selecionadas, priorizando as recentes e fontes citadas, sem repetir endereços. Não baixa as páginas nem executa novas buscas. Desligar a busca na web impede novas pesquisas pelo modelo. Para excluir as referências adicionais dos próximos pedidos, desligue também a reutilização.

Em **Configurações → Executar código**, ajuste a [memória do sandbox da OpenAI](https://developers.openai.com/api/docs/guides/tools-code-interpreter) e o limite conjunto de chamadas das ferramentas. Mais memória pode aumentar os custos. A opção **Reutilizar código e saída** inclui os últimos 6.000 caracteres de código e 3.000 da saída da execução mais recente do mesmo provedor presente no contexto. A opção começa desligada. Ela não recupera variáveis nem arquivos de um contêiner encerrado.

A edição local em `dist` depende do Node. A edição estática em `docs` usa os mesmos adaptadores no navegador. Para atualizá-la, execute `npm run build:pages`, revise a pasta gerada e versione suas alterações. O GitHub Pages serve a pasta `/docs` da branch `main`. Mantenha as chaves fora dos arquivos do projeto.

## Desenvolvimento

- `npm run dev` inicia o site e a API em [127.0.0.1:5173](http://127.0.0.1:5173).
- `npm run check` verifica TypeScript. `npm test` executa os testes em Node com respostas simuladas e servidor HTTP local, sem chaves reais.
- `src/` contém a interface React e a persistência local. `shared/models.ts` reúne modelos, limites e recursos. `server/` valida as solicitações e adapta os eventos de cada provedor ao fluxo NDJSON. `tests/` verifica esses contratos.
- [Módulos nativos](native/README.md) reúne a busca com Tantivy e a ordenação de contexto em Rust, além do cálculo de mediana e pico em C++. Os artefatos WebAssembly já estão versionados. Consulte também os [avisos das dependências da busca](native/THIRD_PARTY.txt).
- Depois de atualizar o código, execute `npm ci` e `npm run build` de novo.

## Licença

[MIT](LICENSE) · Copyright © 2026 cjoaovictor955. A fonte [Inter](https://rsms.me/inter/), os ícones [Lucide](https://lucide.dev/) e [Lobe Icons](https://github.com/lobehub/lobe-icons) e as demais dependências mantêm suas próprias licenças.
