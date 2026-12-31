# WebAssembly no Lume

Em [Work e Code](../guides/work-code.md), `logic/src/team.rs` organiza as dependências entre agentes, reserva a saída na janela de contexto, monta a mensagem de trabalho e contabiliza chamadas, inclusive após ferramentas. `logic/src/code_project.rs` filtra e indexa os arquivos locais. `logic/src/skill_library.rs` mantém o catálogo inicial. O navegador chama esses módulos via WebAssembly. A ponte em `src/studio` cuida da interface, dos provedores e do armazenamento local. O módulo `desk_merge.rs` decide quais versões preservar na sincronização. No Windows, `app/windows/windows.cpp` recebe o progresso e interliga a janela ao motor de ações locais em `app/windows/src/project.rs`. O módulo `wave.rs` calcula os pontos da animação inicial do Lume.

O build usual do Vite usa `modules.ts`, `generated/logic.wasm` e `search.wasm`
versionados. Só exige as ferramentas JavaScript do projeto. A política de conteúdo do site permite
`'wasm-unsafe-eval'` em `script-src`.

O HTML antecipa o download de `logic.wasm`. O navegador compila o núcleo
uma vez e envia o módulo compilado aos workers da busca, dos documentos e
do histórico. Cada worker cria sua própria instância com memória independente.
Se o navegador recusar a clonagem, o worker tenta carregar o arquivo pelo
mesmo endereço com hash. Quando a entrega ou a carga no worker falha,
a página pode executar a consulta e preparar o histórico localmente.
Erros de validação continuam interrompendo a operação. Se o núcleo não iniciar
na tela principal, o Lume oferece uma nova tentativa antes de abrir o IndexedDB.

## Máscaras

O módulo Rust de estatísticas também expõe `painted(bytes)` e um buffer RGBA estático de 65.536 bytes. O consumidor copia blocos de pixels em ordem RGBA, quatro bytes por pixel, e chama a função de forma síncrona. O resultado indica se algum alfa é inferior a 255. Comprimentos inválidos devolvem −1. Sem WebAssembly, o mesmo teste roda em TypeScript. A leitura do canvas é feita em faixas antes de codificar o PNG.

## Troca de conversas

`Workspace.visit` reserva a reutilização dos turnos imutáveis à navegação. O Rust mantém até três referências fracas por banco. A mesma transação confere a chave e a revisão local, relê o rascunho e restaura os ajustes. Se a revisão mudou, o registro é antigo, o mecanismo não tem `WeakRef` ou o navegador liberou a conversa, o Lume volta à leitura completa. `Workspace.read` continua retornando uma cópia independente.

O índice de versões calcula em Rust a mudança de posição da linha ativa na lateral. Com IDs duplicados ele refaz a lista. A interface reaproveita o índice das setas enquanto os dados e o grupo de edições continuam iguais.

## Busca local

`src/search.rs` usa [Tantivy 0.27.0](https://docs.rs/tantivy/0.27.0/tantivy/)
com `RamDirectory` e um gravador de segmento único. A primeira consulta com palavras
inicia um Web Worker que carrega `search.wasm`. Abrir o histórico ou listar favoritos
antes dessa consulta dispensa o download. O worker normaliza
os textos e envia cada título, pergunta e resposta como um documento. Dentro do
worker, `src/history/tantivy.ts` expõe as funções WASI necessárias sem dar acesso à rede,
ao sistema de arquivos ou a variáveis de ambiente. O índice dura até o
encerramento do worker. Quando o navegador permite, apenas o módulo compilado
é reaproveitado na próxima abertura. O índice e a memória ficam no worker.

Enquanto o índice é preparado, a interface usa a busca literal do núcleo Rust.
Se o download falhar, essa busca continua disponível. Para descartar grupos sem
correspondências, a prévia pode reunir até 128 textos ou 65.536 unidades UTF-16
por bloco. Textos maiores são examinados individualmente, sem truncamento.
O núcleo confere cada ocorrência dentro de uma única mensagem ou título.

Cada consulta exige todos os termos alfanuméricos no mesmo documento e aceita
prefixos. Por exemplo, `manuscr revis` encontra “manuscrito revisado”. As
correspondências exatas também pontuam por BM25. A busca retorna identificadores
por relevância. Quando todos os documentos de um segmento sem exclusões são
solicitados, o Rust ordena os resultados diretamente, com desempate pela ordem
dos documentos. Consultas com limite menor preservam o coletor `TopDocs`.
O Rust testa os prefixos no dicionário antes de abrir as listas de documentos.
Cada prefixo vira um intervalo lexicográfico e a pontuação adicional dos termos
exatos preserva a ordenação BM25. O módulo `logic/src/versions/search.rs`
aplica os filtros de pasta, campo e favoritos a coordenadas numéricas antes
de produzir as prévias. Por data, seleciona apenas os candidatos da página
e ordena por conversa e turno. A interface descarta respostas obsoletas.
A busca por frases entre aspas e por termos com + ou # usa o texto
normalizado, pois o índice não contém posições nem esses sinais.

O módulo aceita até 16 MiB de UTF-8 por entrada e 64 termos por consulta.
O filtro de indexação ignora termos com 256 bytes ou mais. Consultas que
ultrapassam os limites sinalizam erro ao chamador.

### Interface do módulo

1. Depois de instanciar, chame `_initialize()` uma vez e `reset()` para criar o índice.
2. Antes de cada `add(id)` ou `search(limite)`, chame `input(n)` para reservar
   exatamente `n` bytes. Se o endereço for zero, a reserva falhou. Obtenha a
   memória atual após a reserva e copie os bytes UTF-8 para o endereço retornado.
3. Chame `finish()` quando terminar de adicionar os documentos. As operações
   `reset`, `add` e `finish` retornam 1 em caso de sucesso e 0 em caso de falha.
4. `search` retorna a quantidade de resultados ou −1 em caso de erro. Copie essa
   quantidade de IDs `Uint32` a partir de `results()` antes da próxima chamada.

## Histórico, catálogo e Google Drive

Em `logic/src/folders.rs`, cada pasta aponta para seu primeiro filho e para o próximo irmão. O histórico e os projetos percorrem cada descendente uma vez e filtram as conversas na ordem original. Um conjunto de posições visitadas interrompe ciclos de importações antigas. O índice existe apenas em memória.

Em `logic/src/versions.rs`, cada agrupamento guarda as posições das conversas favoritas sob demanda. A troca de versão usa busca binária. Ao atualizar a primeira linha isolada, a lateral reaproveita a ordenação anterior. IDs repetidos e alterações de vínculo exigem nova projeção.

O módulo `logic/src/titles.rs` escolhe o assunto localmente, considerando até 1.800 unidades UTF-16 por pergunta. A preparação de versões separa o nome manual do assunto automático. O índice local pode registrar `named` e `draftVisible` sem mudar o esquema. A restauração distingue um rascunho do texto parcial de uma resposta. A leitura de registros antigos verifica apenas os rascunhos candidatos, sem carregar o conteúdo dos anexos.

O leitor e o editor comparam a revisão no mesmo banco local. Ao limpar o
editor, a revisão passa para a chave `[id, 'revision']` na coleção `drafts`.
Ao remover, fica apenas um marcador de exclusão nessa chave, sem texto
ou anexo. Assim, a ausência de uma entrada na lateral não autoriza outra aba
a recriar um rascunho excluído. A versão 1.22.1 mantém o esquema anterior.
As cópias de recarga em formato 1 só são aceitas para uma revisão existente
sem anexos nem citação. O formato 2 usa índices dos arquivos da revisão que
o navegador confirmou. O Rust verifica esses índices antes de recuperar o
editor. A sessão da aba e os marcadores locais ficam fora do Drive.

Cada gravação em fila registra a revisão esperada da anterior. Dentro da
transação, o editor só omite o histórico e os anexos inalterados quando a
revisão foi confirmada. Se uma gravação falhar, a seguinte salva o estado
completo após verificar se outra aba modificou a conversa.

O site, o Windows e o Android usam o mesmo núcleo Rust compilado para WebAssembly.
O código em `logic/src/` tem quatro partes principais.

- `workspace.rs` e `catalog.rs` decidem o que salvar, quando rejeitar revisões
  antigas, como recompor rascunhos e quais prévias manter. A lista editável
  tem objetos independentes do cache. Não há mudança de versão do IndexedDB.
  Após um salvamento local, o índice pode indicar conversas pequenas.
  Na primeira listagem, Rust agrupa até oito delas por leitura. Sem essa
  indicação ou em conversas grandes, a leitura continua individual.
- `versions.rs` e `versions/` tratam ramos manuais, versões, navegação,
  edições, ordenação e consultas. A árvore usa índices dinâmicos.
- `merge.rs` e `merge/` validam os registros, comparam revisões e planejam
  mudanças no histórico e no perfil. O worker só precisa devolver os registros
  alterados e os metadados dos demais.
- `drive.rs` e `drive/` controlam a leitura e a publicação, o formato privado,
  a verificação de identidade e versão, os documentos em partes de 6 MiB,
  as exportações e o agendamento. O histórico é confirmado antes das operações
  opcionais. Uma falha de exportação mantém a confirmação local.

O TypeScript conecta o núcleo às transações do IndexedDB, ao login, à rede,
ao WebCrypto, aos streams, aos eventos da janela e ao React. Os objetos JS são
passados por referência. A abertura do histórico exige WebAssembly. Se ele
estiver bloqueado, o Lume avisa antes de abrir o banco. Habilite a execução
no navegador e recarregue a página sem limpar os dados do site.

## Interface e integração com os aplicativos

A partir da 1.21, o adaptador reúne IDs, posições e indicadores em vetores
numéricos. O Rust devolve índices para a árvore e a barra lateral. Abrir
outra conversa sem mudar a lista reaproveita a projeção anterior. A seleção
de uma versão diferente recalcula a linha visível do grupo. A busca prepara
os textos para o worker e materializa os resultados só quando forem pedidos.

Na 1.24, o Rust agrupa os vínculos entre edições e devolve apenas os índices
conectados à conversa ativa para montar as setas. A barra lateral mantém
blocos de 20 conversas na ordem de tabulação. O navegador pode pular a
renderização dos blocos fora da tela sem perder a altura das prévias.
Ao mudar apenas o título provisório da primeira linha, `recent_change`
preserva o agrupamento. Sincronização, reordenação e mudanças de versão
reconstroem o índice. O salvamento usa as linhas atuais em ambos os casos.

Na 1.26, `versions/navigation.rs` guarda os destinos de cada grupo uma
única vez. Uma edição aponta para sua posição e para o tamanho do grupo.
Se todos os cortes coincidem e nenhum pai aponta para uma posição anterior,
o índice dispensa a tabela de saltos entre ancestrais. Os outros casos
mantêm a resolução completa, inclusive para ciclos e pais ausentes.
`workspace.rs` limita a leitura da prévia quando pode excluir a presença
de uma chave nos primeiros 80 caracteres UTF-16. Se detectar uma chave,
aplica a máscara no texto inteiro antes de extrair a prévia.

- `logic/src/outline.rs` mantém o índice enquanto o diálogo estiver aberto.
  Ao refinar a busca, testa os resultados anteriores e retoma a leitura dos
  turnos restantes. Apagar texto ou ampliar o filtro permite rever os demais.
  O seletor GPUI de Windows aplica a mesma regra em `app/windows/src/history.rs`.
- `logic/src/layout.rs` calcula limites, ajustes por teclado e deslocamento
  em função do tempo entre quadros. A interface aplica as medidas ao DOM.
  A janela de leitura cresce de 12 até 24 turnos antes de mover 12 para a
  página anterior. A virada preserva o diálogo aberto, o foco ou a seleção.
- `logic/src/code_reader.rs` indexa páginas e linhas com correspondências
  em todo o bloco. O React monta apenas a página escolhida. O realce de
  sintaxe limita o trabalho em linhas minificadas sem cortar o texto.
  `code_match_index` usa uma lista de linhas ou, quando menor, grupos
  de 128 bits com contagens acumuladas. `code_match_at` consulta a linha
  da posição pedida sem copiar o índice de volta ao WebAssembly.
- `logic/src/prose.rs` e `prose/document.rs` geram um plano de elementos
  e offsets UTF-16 para construções Markdown sem ambiguidade. O React
  renderiza os elementos permitidos e mantém os controles de código,
  links e tabelas. Sintaxe complexa usa o mesmo interpretador GFM anterior.
  Durante a resposta, `sampleReply` reaproveita seções validadas antes de
  títulos, parágrafos ou citações quando o prefixo é idêntico. O adaptador
  limita cada chamada a 131.072 unidades UTF-16 e só avança se o Rust
  confirmar um corte seguro. Fragmentos pequenos ganham armazenamento
  próprio para que o React não retenha versões inteiras da resposta.
  Listas simples e citações de uma linha reaproveitam itens completos.
  O adaptador confere todo o prefixo e reprocessa o item aberto. Se o texto
  mudar de estrutura ou ganhar um link, volta ao interpretador GFM.
  Para tabelas isoladas, `prose/stream.rs` processa a linha aberta e as linhas novas.
  O cabeçalho, os alinhamentos e todo o prefixo são conferidos antes do
  reúso. Links interativos continuam na árvore GFM para preservar o foco.
- Na 1.27, ao reabrir respostas com pelo menos cinco fragmentos, o React
  pede `page_plan` para cada fragmento interno. Em `prose/layout.rs`, o Rust
  percorre o plano validado uma vez e acrescenta duas estimativas em décimos
  de linha, para tela larga e estreita. O adaptador remove essas duas
  palavras antes de renderizar os elementos. Zero indica layout imediato.
  O navegador mantém o texto completo e substitui a estimativa pela altura
  real ao exibir cada trecho. A impressão, os navegadores sem os recursos
  de CSS necessários e a geração em andamento usam o fluxo normal.
  O primeiro e o último fragmentos permanecem no fluxo para estabilizar
  a posição da leitura. Não se grava nenhuma medida no histórico.
- `logic/src/updates.rs` valida versão, plataforma, URL, tamanho e formato
  do hash. A verificação dos bytes baixados continua nos aplicativos.
- Na sincronização, o núcleo reaproveita cálculos de registros idênticos
  apenas dentro de uma operação. O navegador executa SHA-256 e gzip.
  Para um histórico entre 131.072 e 8.388.608 unidades UTF-16,
  o Rust pode manter até 16 MiB do JSON validado durante a leitura
  local. Compara o prefixo na ordem recebida, incluindo o delimitador de cada
  conversa. Se a versão local diferir, tenta confirmar a posição seguinte
  com a serialização do próprio registro remoto. Sem correspondência exata,
  libera a referência e serializa os demais registros normalmente.
  A decisão de conflito e o formato do Drive continuam os mesmos.

## Módulos de cálculo

Além do núcleo e da busca, o site e os aplicativos carregam nove módulos Rust
independentes em `native/modules.ts`. O adaptador `src/platform/wasm.ts` carrega
cada módulo no primeiro uso. Mantém as rotas de compatibilidade dos cálculos.

As chamadas são síncronas, sem importações do ambiente. As áreas `INPUT` e
`OUTPUT` pertencem ao módulo e podem ser sobrescritas na próxima chamada.
O chamador copia os resultados antes de devolver o controle à interface.
`capacity()` informa o limite por chamada. `run` devolve 1 em caso de sucesso
e 0 para argumentos inválidos.

- `src/speed.rs` usa `select_nth_unstable_by` para selecionar a mediana e procura o pico
  na metade superior. Recebe até 3.601 contagens de caracteres em `Float64`.
  Retorna mediana e pico em tokens estimados por segundo.
- `src/rank.rs` ordena os turnos por contagem de pontos (`Uint8`) em blocos de
  até 65.536. Para vários blocos, conta as frequências e calcula as posições
  globais numa segunda passagem. Empates favorecem os índices mais recentes.
  O chamador copia os índices (`Uint32`) antes de reutilizar o módulo.
- `src/chat_fold.rs` normaliza letras latinas e preserva aspas curvas,
  travessões e reticências durante a busca de contexto. Quando algum
  caractere não é reconhecido, a rotina Unicode recebe o texto original.
- `src/terms.rs` cria, dentro de `rank`, um filtro de 256 bytes por turno
  para históricos com pelo menos 128 turnos, oito termos novos e trechos
  de pelo menos 256 caracteres. A busca testa os quatro bytes finais do termo
  e, em termos longos, os quatro bytes finais dos primeiros quatro caracteres.
  Cada possível acerto exige verificação literal. A prévia guarda as máscaras
  de até 20 termos da consulta atual. Ao estender uma palavra, só precisa
  rever os turnos que continham o prefixo no texto ou nas pesquisas.
- O filtro inclui os títulos e consultas anteriores. O planejador verifica
  a permissão de reuso e o provedor a cada prévia. Sem pesquisas, pode
  reutilizar a ordem enquanto o conjunto de termos permanecer igual.
  Se pelo menos metade de 128 a 32.768 turnos tiver filtros, a próxima
  busca com termos novos agrupa os filtros por coluna (até 8 MiB extras
  por histórico). Em blocos de até 8.192 turnos, `candidates` em
  `src/context.rs` recebe as duas colunas relevantes em `ORDER` e devolve
  ali os índices a verificar. Turnos sem filtro continuam candidatos.
  Ao editar a conversa, o planejador reaproveita filtros individuais
  dos turnos preservados e recalcula a ordem.
- Para compactar, `src/context.rs` soma os pontos de relevância em blocos
  de até 4.096 turnos. `score(n, termos)` recebe uma linha de bytes por termo
  em `MATCHES` (0 ausente, 1 literal, 2 só na pesquisa). Devolve em `OUTPUT`
  a pontuação literal e em `ORDER` os pares de índice e pontos de pesquisa,
  com os pontos nos oito bits inferiores. O adaptador verifica novamente
  o provedor e a permissão de reuso antes de somar esses pontos. Copia o
  resultado antes que a seleção reutilize os buffers.
- `src/context.rs` seleciona os pares quando a janela transborda e a pessoa
  escolheu compactação ou rolagem. O adaptador em `src/chat/selection.ts`
  fornece trios Float64 (tokens, bytes, fixação), limites e a ordem de
  relevância em Uint32. `run(n, compacto)` retorna uma máscara cronológica
  e os totais de tokens, bytes e reserva para trechos. O histórico e o texto
  ficam no aplicativo. Acima de 16.384 turnos, a rolagem e a compactação
  usam a mesma rotina de `src/window.rs` via `logic/src/selection.rs`.
  A seleção paginada trabalha em blocos de 4.096 linhas. Em rolagem,
  até 4.096 índices de fixados podem ser enviados em ordem para poupar
  uma segunda varredura da tabela. O seletor TypeScript atende os casos
  em que o módulo está indisponível ou em que a máscara e os buffers
  excederiam 8 MiB. A prévia e o envio usam o mesmo planejador. A partir de
  1.024 turnos, Rust extrai os índices ativos da máscara em blocos de até
  16.384 posições. O histórico guarda os pesos por índice e até 32.768
  unidades UTF-16 de linhas da prévia anterior. A cada edição, os limites
  e a ordem de relevância voltam a ser verificados.
- `src/usage.rs` soma entrada, saída, cache e raciocínio para sessões de
  pelo menos 32 turnos. `run(n, reiniciar)` recebe blocos de até 1.024
  requisições. A continuação preserva o turno em andamento e os indicadores
  de totais parciais. Uma medição ausente continua distinta de zero.
- `src/cost.rs` acumula custos por modelo, último turno e sessão a partir de
  32 turnos e despesas somados. O adaptador resolve as tarifas e transfere
  até 1.024 registros de dez valores Float64 por chamada. Para mais de 128
  modelos, o cálculo completo segue pelo caminho TypeScript.
- `src/markdown.rs` identifica limites de blocos durante a resposta. O
  adaptador seleciona trechos densos de 8.192 a 131.072 unidades UTF-16 e
  reaproveita os blocos fechados enquanto o prefixo permanecer igual.
  Em trechos densos, um cursor retém a linha incompleta e a cerca de código
  aberta. Definições tardias de links voltam a considerar o documento inteiro.
  SSE e NDJSON continuam em TypeScript com decodificação incremental.
- `src/document.rs` cria uma chave de busca com `document_key(n)` para
  comparar termos latinos em texto UTF-8, preservando as fronteiras de
  palavras. Quando a projeção pode perder informação, o adaptador usa a
  normalização Unicode original. A chave nunca substitui o texto exibido.
- `src/passage.rs` reutiliza a memória de `rank.rs`.
  `passage(início, fim, termos, projetado)` recebe até 24 termos distintos,
  seguidos de palavras ignoradas, e o trecho normalizado, em 65.536 bytes no
  total. Devolve quantas palavras inteiras encontrou, mais 0,25 se encontrou a
  frase na ordem certa. O valor −1 solicita a rotina original.
  Para arquivos UTF-8, `document_window` reúne normalização, filtro de pares
  de caracteres e pontuação de termos inteiros e parciais. Devolve o avanço
  em bytes equivalente a 2.150 unidades UTF-16 em janelas de 2.400, com
  ajuste nas fronteiras de pares substitutos. Consultas de até quatro termos
  em blocos ASCII usam a busca direta. O VCS mantém os quatro melhores
  trechos no texto original e verifica o arquivo inteiro mesmo após um acerto perfeito.
  Recortes de PDF de 256 a 2.400 unidades UTF-16 com caracteres não ASCII
  usam a mesma operação quando a consulta permite. A pontuação pode parar
  assim que todos os termos possíveis forem encontrados como palavras
  inteiras e o filtro tiver descartado a frase completa.
- `src/text.rs` mede até 16.384 unidades UTF-16 por bloco sem dividir pares
  substitutos. `run(n, mais, calcularChave, chaveAnterior)` escreve o peso em
  quartos de unidade, o orçamento em bytes, o número de unidades consumidas
  e a chave de detecção de alterações das instruções, quando solicitada.
  `src/chat/budget.ts` mede anexos e cabeçalhos em uma passagem e soma os
  corpos de texto antes de arredondar. A estimativa de tokens mantém a regra anterior.
  `src/chat/textSize.ts` evita a cópia para textos curtos ou quando a amostra
  inicial indica que o caminho TypeScript é mais econômico.
- `src/sync_codec.rs` converte blocos de até 48 KiB em 64 KiB de Base64 e
  faz a operação inversa na leitura dos documentos do Drive. A partir de
  4 KiB de entrada, o adaptador pode usar Rust e limpa os dois buffers mesmo se a
  conversão falhar. As operações nativas `Uint8Array.toBase64` e
  `Uint8Array.fromBase64` têm preferência quando disponíveis. Na leitura, `atob` mantém a compatibilidade com espaços,
  preenchimento ausente e erros de formato. O WebCrypto continua responsável
  pelos hashes e pela criptografia opcional do Drive.
- `src/media.rs` recebe até 12.288 amostras mono Float32 por chamada.
  `run(n, prefixo)` converte em PCM16 e produz Base64. O primeiro bloco reserva
  44 bytes em `HEADER` para o cabeçalho WAV. Os demais usam prefixo zero.
  A divisão em blocos completos preserva o preenchimento apenas no fim.
  Para a prévia, `mix` acumula os canais em blocos de 6.144 amostras.
  `energy` calcula até 512 médias quadráticas em f64 e o adaptador
  aplica a raiz e arredonda. `motion` compara o RGB de duas grades
  de 48 × 24 pixels. Os buffers são limpos após o processamento.

Esses limites valem para os buffers internos. Nos VCS, a busca em textos a
partir de 1 MiB roda em um worker descartável quando disponível. O leitor
decodifica UTF-8 em partes sobrepostas e guarda a última consulta por objeto
Blob em memória. PDFs usam o fluxo de texto de cada página. A interface
React, a persistência e o protocolo de sincronização
permanecem compartilhados. O seletor GPUI do Windows é um componente nativo
separado dos módulos WebAssembly. Consulte [aplicativos](../app/README.md).

O catálogo em memória compara a revisão do IndexedDB antes de reaproveitar
o texto de uma conversa. Guarda até 4.096 projeções por área de trabalho com
orçamento aproximado de quatro milhões de unidades UTF-16, incluindo uma
reserva por objeto. O worker de sincronização devolve os corpos alterados e
metadados dos demais. Uma exportação que precisa do texto confere a revisão
local antes de lê-lo. A sincronização preserva o formato anterior e seus
limites de 48 MiB de JSON e 16 MiB por arquivo privado compactado.

## Propostas e dimensões da interface

O módulo `logic/src/proposals.rs` identifica os intervalos UTF-16 das propostas de Work e Code em uma passagem por resposta. A ponte lê apenas os trechos correspondentes no texto original e valida o JSON, as chaves e o orçamento de ações. A revisão no Windows permanece obrigatória para alterações no disco ou comandos.

O módulo `logic/src/layout.rs` calcula também os limites dos campos, das janelas e da barra lateral de Work e Code. O navegador informa o espaço disponível e mantém a medida preferida separada daquela que cabe na tela.

## Contexto, projetos e experimentos na 1.36.0

- `logic/src/context_plan.rs` controla a reserva de saída, o orçamento de bytes e tokens, a calibração e a escolha de compactação. O navegador entrega medidas e recupera trechos do histórico.
- `logic/src/code_project.rs` recebe bytes UTF-8, valida os limites de leitura e gera páginas, intervalos e recortes. O navegador mantém os seletores e lê os arquivos escolhidos.
- `logic/src/desk_codec.rs` valida os registros portáteis de Work e Code e preserva a ordem dos campos usados no cálculo de revisões. O catálogo em TypeScript verifica a compatibilidade do modelo. O formato externo continua na versão 1.
- `logic/src/team.rs` agenda as etapas, limita chamadas, controla os repasses e compõe o relatório. Autorizações, conexões e cancelamentos continuam na aplicação.
- `logic/src/experiment.rs` gera desafios e agrega as avaliações do Modo Teste. O navegador fornece os sorteios e apresenta resultados e custos.

## Migração a partir da 1.36.0

O site e as interfaces de Windows e Android carregam o mesmo núcleo Rust, compilado para WebAssembly. As entradas ficam em `native/logic/src/`. Esta etapa preserva os formatos de conversa, rascunho, exportação e sincronização.

| Área | Módulos Rust | Responsabilidade da aplicação |
| --- | --- | --- |
| Resposta | `delivery.rs`, `stream_blocks.rs` | Enviar os pesos dos trechos e os tempos, desenhar os blocos e liberar o medidor ao encerrar o fluxo. O Rust calcula as velocidades e decide quais blocos podem ser reaproveitados. |
| Contexto e exportação | `context_research.rs`, `chat_export.rs` | Resolver o provedor e aplicar o plano de campos às strings originais. O Rust prioriza as fontes, calcula os recortes e define a paginação. |
| Histórico | `history_summary.rs`, `versions.rs` | Executar as transações no IndexedDB e informar se terminaram ou falharam. O Rust seleciona títulos e indicadores, acompanha revisões e decide quando uma gravação precisa ser integral. |
| Voz e preços | `voice_history.rs`, `pricing.rs` | Projetar as mensagens, consultar o catálogo e formatar preços. O Rust aplica os limites da sessão, associa falas e respostas e calcula as tarifas. |
| VCS | `vcs_preview.rs`, `vcs_automation.rs` | Ler documentos, validar permissões e executar ferramentas. O Rust compara textos, seleciona referências e controla os orçamentos das rodadas. |
| Projetos e Modo Teste | `project_actions.rs`, `lab_reports.rs` | Manter a autorização no aplicativo, enviar requisições e controlar o cancelamento. O Rust valida propostas, organiza rodadas e prepara relatórios. |

A contagem de velocidade separa o primeiro lote da duração medida. O medidor não retém o texto. Depois dos primeiros 3.601 intervalos, ele armazena apenas os segundos com entregas. As pausas continuam valendo zero na mediana e rajadas em segundos distintos têm picos independentes. A calibração pelo provedor depende de uma contagem válida de saída visível.

Em históricos com pelo menos 1.024 turnos, a aplicação pode reutilizar a última máscara de seleção. Ela confere a ordem, os fixados e todos os limites de tokens e bytes. Uma mudança de permissão que altere a classificação invalida o resultado. O código que recebe índices externos de fixados valida a lista contra a coluna original.

Cada conversa mantém sua própria tentativa de recuperar uma gravação interrompida. Referências fracas permitem identificar os anexos sem reter os arquivos. O catálogo só aceita páginas reservadas e completas. Para Work e Code, a união de cópias respeita o mesmo limite da leitura, com até 10.000 espaços por conta e 10.000 versões distintas por espaço. Acima disso a sincronização é interrompida antes do envio, sem truncar o histórico.

O Modo Teste valida apenas os envios pendentes na retomada. Na comparação às cegas, a disponibilidade do botão considera os dois modelos até a revelação. Na avaliação JSON, números sujeitos a arredondamento também são comparados pelos dígitos e pelo expoente, preservando a equivalência entre formas como `1` e `1.0`.

Na compactação, o Rust informa ao cursor quantas unidades cabem no pedido. O cursor percorre a ordem, a seleção e os pesos no navegador e envia apenas candidatos. Para uma linha ainda sem medida exata, o cache guarda um limite inferior. Ampliar a janela permite reavaliar a linha. Essa otimização depende da imutabilidade dos turnos e da lista que os contém. Cada pedido reavalia as permissões de pesquisa e mantém seu próprio conjunto de URLs já usadas.

### Histórico, texto incremental e ferramentas

- `versions.rs` e `history_view.rs` decidem quais revisões herdam o assunto, o nome, a pasta e o favorito em uma passagem pelo índice. A aplicação mantém os objetos originais e só copia os registros que precisam mudar. Um rascunho sem turnos não fornece assunto a outra versão.
- `context_research.rs` extrai os termos e prepara uma busca literal para consultas curtas em históricos grandes. Em caso de dúvida sobre Unicode, arquivos ou pesquisa web, o adaptador usa a normalização completa e as permissões do pedido.
- `prose_stream.rs` calcula os cortes em unidades UTF-16 e revalida o prefixo de tabelas e listas antes de reaproveitar elementos React. O caminho curto de parágrafos exclui contêineres, HTML e cercas de código. A exportação percorre os turnos selecionados sem recriar o histórico inteiro.
- `document_ranking.rs`, `vcs_extensions.rs` e `vcs_automation.rs` classificam passagens, verificam referências e distribuem o orçamento de anexos. A edição de um VCS interrompe a limpeza se uma lista de documentos for inválida.
- `desk_team.rs` valida os perfis da equipe antes da primeira execução. `voice_tools.rs` controla duplicatas e limites. O adaptador de voz verifica o cancelamento também após as notificações e antes de enviar o próximo evento.
- `preferences.rs` prepara as opções de aparência. A apuração de custos usa o mesmo fluxo para o acumulador nativo e a alternativa portátil. O código TypeScript continua responsável pela interface, pelas permissões e pelo acesso ao armazenamento.

Para comparar com outra versão local, passe a pasta de uma cópia confiável, com seu próprio `native/generated/logic.wasm`, a `node native/context-bench.mjs`, `node native/migration-bench.mjs` ou `node native/branches-bench.mjs`. Os testes usam conversas sintéticas.

### Prévia de rascunhos, biblioteca e sessões

- `logic/src/draft_measure.rs` confere o prefixo e mede só o trecho editável de rascunhos a partir de 4.096 unidades UTF-16. Nas edições internas a partir de 32.768 unidades, compara blocos das duas extremidades. Se a maior parte do texto mudou, refaz a medição. O estado pertence à caixa de mensagem ou ao seletor de modelos e é descartado ao trocar de conversa. O envio sempre mede o texto completo.
- `catalog.rs` e `catalog/sizing.rs` verificam a revisão, os limites das projeções e as páginas de leitura. Um acerto completo usa um byte de sinalizadores por item. O adaptador mantém a transação e entrega ao React uma cópia editável. `desk_merge.rs` aplica a separação de contas e organiza os conflitos e as cópias de Work e Code antes da gravação.
- `stream_blocks.rs` reúne referências por URL e preserva títulos informativos quando uma citação posterior traz só o nome do domínio. `document_ranking.rs` junta somente as janelas que atravessam blocos e seleciona páginas de PDF. `vcs_automation.rs` valida o lote antes de executar uma ação.
- `chat_events.rs` distingue medições parciais, valores zero e campos ausentes. `voice_flow.rs` controla o encerramento e a sequência de eventos. No Live, o diário precisa aceitar a medição final para retirar o aviso de consumo parcial.
- `experiment.rs` e `lab_reports.rs` compõem os desafios e preparam comparações do Modo Teste. A validação de ambos os modelos acontece antes da primeira chamada.

## Recompilar

Versões usadas com Node 24.18.0 no Windows x64

- `wasm-bindgen-cli 0.2.131` para os adaptadores do núcleo.
- [Rust e Cargo 1.100.1](https://rustup.rs/) com os alvos `wasm32-wasip1` para
  a busca e `wasm32-unknown-unknown` para ordenação, trechos e texto. Com rustup, use
  `rustup target add wasm32-wasip1 wasm32-unknown-unknown --toolchain 1.100.1`
  e selecione essa versão ao executar os scripts.

Para recompilar a busca, execute na raiz do projeto com `cargo` e `rustc`
no PATH. O script usa o `Cargo.lock` e rejeita novas importações WASI até a
revisão do contrato com o worker. Se atualizar dependências, regenere também
os avisos de terceiros com `node native/notices.mjs` após a compilação.

```sh
node native/build-search.mjs
node native/build-search.mjs --check
node --test tests/history/search.test.ts
git diff -- native/search.wasm native/Cargo.lock native/THIRD_PARTY.txt
```

Para recompilar os módulos, use Rust e Cargo no PATH. As variáveis `RUSTC`,
`CARGO` e `WASM_BINDGEN` permitem indicar executáveis específicos. Os arquivos
em `native/generated/` são gerados. Regenerar e verificar no mesmo ambiente
evita diferenças de compilador. O `wasm-bindgen` produz `logic.js` e `logic.d.ts`
junto de `logic.wasm`. Os comandos com `--check` comparam a recompilação aos
arquivos versionados sem substituir esses arquivos. Os avisos incluem as duas árvores de dependências.

```sh
cargo install wasm-bindgen-cli --version 0.2.131 --locked
cargo test --locked --manifest-path native/logic/Cargo.toml
node native/build-logic.mjs
node native/build-logic.mjs --check
node native/notices.mjs --check
node --test "tests/history/*.test.ts" "tests/account/*.test.ts"
node native/build.mjs
node native/build.mjs --check
node --test tests/platform/native.test.ts tests/chat/context.test.ts tests/models/catalog.test.ts
node --test tests/vcs/nativeRelevance.test.ts tests/chat/nativeText.test.ts tests/lab/media.test.ts
node --test tests/chat/contextParity.test.ts tests/chat/nativeSelection.test.ts tests/chat/nativeUsage.test.ts
node --test tests/vcs/documentScan.test.ts tests/usage/nativeCost.test.ts tests/chat/streamWire.test.ts tests/chat/streamMarkdown.test.ts
node --test tests/history/*.test.ts tests/account/*.test.ts tests/chat/outlineRows.test.ts
node --test tests/chat/prose.test.ts tests/chat/giant.test.ts tests/chat/codeReader.test.ts tests/platform/logic.test.ts
npm run check
git diff -- native/modules.ts native/generated
```

Após editar cada fonte, inclua também o artefato regenerado no repositório.

## Medir

Para comparar com uma cópia local da versão anterior, use o mesmo ambiente e indique a pasta que contém `src` e `native`, com os módulos compilados correspondentes. As medições usam dados sintéticos e incluem verificações dos resultados.

```sh
node native/migration-bench.mjs ../lume-anterior
node native/folder-bench.mjs ../lume-anterior
node native/sidebar-bench.mjs ../lume-anterior
node native/stream-items-bench.mjs ../lume-anterior
node native/pdf-passage-bench.mjs ../lume-anterior
node native/context-bench.mjs ../lume-anterior
node native/media-bench.mjs
```

Para reproduzir a comparação da migração, extraia o código da revisão `bd769ee` em uma pasta separada. Inclua `src`, `shared`, `server`, `native` e `package.json` da mesma revisão. Execute o primeiro comando na raiz atual com Node 24, substituindo o caminho pela pasta extraída. O script alterna as duas implementações, verifica a igualdade dos resultados e imprime p50 e p95 em milissegundos por cenário. São seis rodadas de aquecimento e 21 medições. Rede, renderização e carregamento inicial ficam fora dos tempos.

Após `npm run build`, execute `node tests/browser/switch-bench.mjs dist 12,5000 24` com o Chrome instalado. Defina `LUME_MOBILE=1` para simular toques numa tela de 390 × 810. São quatro trocas de aquecimento antes de cada grupo de 24 medições. O teste confere a última mensagem, o chat selecionado e o editor. A coluna `dom` mede do clique à inserção do texto no documento e `second` inclui mais dois quadros de animação.

Para comparar com uma cópia local confiável, execute `node native/search-bench.mjs <pasta-anterior>` para o índice e `node native/search-page-bench.mjs <pasta-anterior>` para a filtragem de IDs já encontrados. Ambos verificam a igualdade dos resultados em dados sintéticos.

Use `node native/memory-bench.mjs <pasta-anterior>` para comparar heap, memória residente e Wasm após a coleta de lixo em processos isolados. Os valores se sobrepõem e não medem picos transitórios.

Rode `node native/bench.mjs` com WebAssembly habilitado. O script compara os
cálculos originais com as funções atuais, incluindo as cópias de memória.
Separa a primeira chamada e alterna os dois caminhos por cinco rodadas de
aquecimento e quarenta de medição. Os valores p50 e p95 representam as médias
dos lotes em microssegundos por chamada. Os tempos excluem rede, pontuação dos
textos e renderização da interface.

Para os demais caminhos, execute na raiz do projeto

```sh
node native/passage-bench.mjs
node native/text-bench.mjs
node native/media-bench.mjs
node native/context-bench.mjs
node native/usage-bench.mjs
node native/document-bench.mjs
node native/cost-bench.mjs
node native/stream-bench.mjs
node native/markdown-bench.mjs
node native/history-bench.mjs
node native/ui-bench.mjs
node native/branches-bench.mjs
node native/sync-bench.mjs
node native/sync-codec-bench.mjs
node --expose-gc native/chat-bench.mjs
```

Para comparar histórico, árvore, sincronização e prévia, passe o caminho de
uma cópia de confiança da versão 1.18.0 como último argumento. O catálogo
usa fake-indexeddb. A sincronização mede o processamento local sem a rede.
O teste do chat usa as coletas explícitas apenas nas medições de memória.

O teste `sync-codec-bench.mjs` dispensa argumentos. Compara a decodificação
original do Drive, um laço JavaScript com `atob` e o decodificador atual.
Alterna a ordem das três versões, descarta três rodadas de aquecimento e
confere cada byte. A mediana e o percentil 95 de 21 amostras incluem as
cópias entre JavaScript e Wasm. A medição exclui rede, disco e WebCrypto.

### Medições da 1.21

Para reproduzir, passe a `node native/ui-bench.mjs` os diretórios locais de
confiança da 1.19 e da 1.20, nessa ordem. O teste inclui a cópia dos vetores
e confere a igualdade das saídas a cada rodada. Medianas em ms de 21 amostras
alternadas após três de aquecimento, Node 24.18.0, Windows x64, Ryzen 5 5600.
As versões anteriores já usavam Rust em algumas operações.

| Cálculo com dados sintéticos | 1.19 | 1.20 | 1.21 |
| --- | ---: | ---: | ---: |
| Construir a lateral de 5.000 conversas | 1,558 | 13,408 | 0,723 |
| Selecionar outra versão na mesma lista | 2,169 | 16,870 | 0,126 |
| Preparar textos de 10.000 turnos para o worker | 0,658 | 47,164 | 0,563 |
| Exibir a primeira página do índice sem filtro | 0,011 | 0,011 | 0,021 |
| Primeira pesquisa no índice | 3,546 | 7,137 | 3,360 |
| Digitar e refinar uma pesquisa | 2,776 | 2,768 | 0,335 |
| Alternar filtros | 0,466 | 0,464 | 0,165 |

Os tempos excluem renderização, rede e carregamento inicial do WebAssembly.
Para medir a primeira leitura do catálogo use `node native/history-bench.mjs
<diretório-da-versão-anterior> --cold`. Com 1.200 conversas sem anexos,
o banco simulado levou 31,43 ms na 1.19 e 40,25 ms na 1.21. No IndexedDB do
Chrome, em uma medição separada com 15 amostras, a primeira leitura ficou
perto de 102 ms nas três versões. Não há ganho demonstrado nessa abertura.

`document-bench.mjs` e `cost-bench.mjs` aceitam como argumento a raiz de
uma versão anterior de confiança para comparar os resultados. O primeiro
lê um Blob novo de 16 MiB a cada execução em Node, sem o custo de iniciar
um worker no navegador. O teste de transporte usa respostas locais simuladas.
O teste de Markdown mede a separação dos blocos e a geração de HTML.

Os scripts usam dados sintéticos. Para comparar a prévia e validar a igualdade
das saídas, passe a raiz de uma cópia anterior de confiança como argumento
de `context-bench.mjs`. Sem argumento ele mede somente a versão atual.
As comparações alternam a ordem de execução. Trechos e texto usam três rodadas
de aquecimento e 21 de medição, em milissegundos. A prévia usa cinco e 21.
Áudio e uso da sessão usam cinco e 40, em microssegundos. O tempo
inclui as cópias. O teste de trechos inclui a normalização, sem leitura de disco
ou extração de PDF. O de áudio começa depois da decodificação e da mixagem.

Medição histórica anterior à migração da versão 1.20, com Node 24.18.0, Windows x64 e Ryzen 5 5600.
Valores em milissegundos, na ordem mediana / percentil 95.

| Operação | TypeScript | Com WebAssembly |
| --- | ---: | ---: |
| VCS, 488 trechos em português, seis termos | 54,37 / 55,75 | 5,55 / 5,70 |
| Mesmos trechos, consulta sem resultado | 11,44 / 11,69 | 2,93 / 3,01 |
| Texto chinês e japonês, 1.048.576 unidades | 4,91 / 5,08 | 3,67 / 3,76 |
| WAV mono de 5 s a 16 kHz com Base64 | 5,38 / 5,97 | 0,37 / 0,48 |

Na prévia compacta de 5.000 turnos com 20 termos, alterar o último termo
levou 29,45 / 31,24 ms antes e 1,70 / 2,68 ms depois da mudança. Trocando
todos os termos, o resultado foi 29,06 / 30,47 ms e 3,42 / 6,38 ms. A
comparação inclui o reaproveitamento de buscas, o filtro Rust, a seleção
e a montagem de trechos. A versão anterior já usava Rust na ordenação.
Para 1.024 turnos mistos, a mediana dos totais da sessão passou de 104 para
60 µs. O primeiro uso pode ser mais lento devido à compilação WebAssembly.

### Comparação da versão 1.22.0 com a 1.21.0

Resultados locais em milissegundos, com Node 24.18.0 em Windows x64
e Ryzen 5 5600. Cada célula mostra mediana e percentil 95. São 21 pares
por caso de contexto e Markdown. Para repetir, passe a pasta da versão
1.21.0 aos scripts `context-bench.mjs`, `markdown-bench.mjs` e `sync-bench.mjs`.

| Operação local | 1.21.0 | 1.22.0 |
| --- | ---: | ---: |
| Prévia durante a digitação, 5.000 turnos | 3,025 / 4,424 | 0,370 / 0,603 |
| Seleção compacta, 200.000 turnos | 12,817 / 15,000 | 4,870 / 5,391 |
| Seleção por rolagem, 200.000 turnos | 2,566 / 2,806 | 2,536 / 2,794 |
| Separação de tabela, 512 blocos de 256 unidades UTF-16 | 113,129 / 121,199 | 22,313 / 24,091 |
| Separação de código, mesmos blocos | 126,324 / 129,466 | 22,261 / 24,168 |
| Histórico idêntico de 5.000 turnos, comparação com gzip | 64,459 / 68,867 | 54,791 / 61,625 |

O teste de separação inclui a concatenação da resposta. O custo do DOM e o
tempo de rede do Drive ficam fora da medição. O ganho varia com o tipo de
texto e com a operação. A rolagem nesse volume continua no seletor TypeScript.

As medições comparam as duas rotas na mesma execução. Não estimam o tempo
de uma resposta de IA nem o desempenho em outro dispositivo.
