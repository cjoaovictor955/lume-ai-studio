# WebAssembly no Lume

O build usual do Vite usa `modules.ts` e `search.wasm` versionados. Só exige as
ferramentas JavaScript do projeto. A política de conteúdo do site permite
`'wasm-unsafe-eval'` em `script-src`.

## Máscaras

O módulo C++ de estatísticas também expõe `painted(bytes)` e um buffer RGBA estático de 65.536 bytes. O consumidor copia blocos de pixels em ordem RGBA, quatro bytes por pixel, e chama a função de forma síncrona. O resultado indica se algum alfa é inferior a 255. Comprimentos inválidos devolvem −1. Sem WebAssembly, o mesmo teste roda em TypeScript. A leitura do canvas é feita em faixas antes de codificar o PNG.

## Busca local

`src/search.rs` usa [Tantivy 0.27.0](https://docs.rs/tantivy/0.27.0/tantivy/)
com `RamDirectory` e um gravador de segmento único. A biblioteca de conversas
inicia um Web Worker que carrega `search.wasm` separadamente. O worker normaliza
os textos e envia cada título, pergunta e resposta como um documento. Dentro do
worker, `src/history/tantivy.ts` expõe as funções WASI necessárias sem dar acesso à rede,
ao sistema de arquivos ou a variáveis de ambiente. O índice dura até o
encerramento do worker. Se o módulo não carregar, o Lume usa a busca em TypeScript.

Cada consulta exige todos os termos alfanuméricos no mesmo documento e aceita
prefixos. Por exemplo, `manuscr revis` encontra “manuscrito revisado”. As
correspondências exatas também pontuam por BM25. A busca retorna identificadores
por relevância. A interface aplica os filtros de pasta e favoritos.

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

## Migração incremental do núcleo

O site e os dois aplicativos carregam dez módulos WebAssembly embutidos pelo
Vite. Pelo padrão Strangler Fig, cada chamador continua usando a mesma API do
Lume. `src/platform/wasm.ts` compila cada módulo uma vez, no primeiro uso.
Se a execução estiver bloqueada, o adaptador usa TypeScript e evita novas
tentativas. O código de referência também permite comparar as duas saídas.

As chamadas são síncronas, sem importações do ambiente. As áreas `INPUT` e
`OUTPUT` pertencem ao módulo e podem ser sobrescritas na próxima chamada.
O chamador copia os resultados antes de devolver o controle à interface.
`capacity()` informa o limite por chamada. `run` devolve 1 em caso de sucesso
e 0 para argumentos inválidos.

- `src/speed.cpp` usa `std::nth_element` para selecionar a mediana e procura o pico
  na metade superior. Recebe até 3.601 contagens de caracteres em `Float64`.
  Retorna mediana e pico em tokens estimados por segundo.
- `src/rank.rs` ordena até 65.536 turnos por contagem de pontos (`Uint8`). Empates
  favorecem os índices mais recentes. O chamador copia os índices (`Uint32`)
  antes de reutilizar o módulo. A seleção dos termos continua em `src/chat/context.ts`.
- `src/terms.rs` cria, dentro de `rank`, um filtro de 256 bytes por turno
  para históricos com pelo menos 128 turnos, oito termos novos e trechos
  de pelo menos 256 caracteres. Se os quatro bytes finais do termo estiverem
  ausentes, a busca pode pular o texto. Cada possível acerto exige verificação
  literal. A prévia reutiliza os resultados dos últimos 20 termos. O provedor
  e a permissão de consultar pesquisas anteriores são reavaliados a cada uso.
- `src/context.rs` seleciona os pares quando a janela transborda e a pessoa
  escolheu compactação ou rolagem. O adaptador em `src/chat/selection.ts`
  fornece trios Float64 (tokens, bytes, fixação), limites e a ordem de
  relevância em Uint32. `run(n, compacto)` retorna uma máscara cronológica
  e os totais de tokens, bytes e reserva para trechos. O histórico e o texto
  ficam no aplicativo. Acima de 16.384 turnos o seletor TypeScript processa
  a lista inteira. A prévia e o envio usam o mesmo planejador.
- `src/usage.cpp` soma entrada, saída, cache e raciocínio para sessões de
  pelo menos 32 turnos. `run(n, reiniciar)` recebe blocos de até 1.024
  requisições. A continuação preserva o turno em andamento e os indicadores
  de totais parciais. Uma medição ausente continua distinta de zero.
- `src/cost.cpp` acumula custos por modelo, último turno e sessão a partir de
  32 turnos e despesas somados. O adaptador resolve as tarifas e transfere
  até 1.024 registros de dez valores Float64 por chamada. Para mais de 128
  modelos, o cálculo completo segue pelo caminho TypeScript.
- `src/markdown.rs` identifica limites de blocos durante a resposta. O
  adaptador seleciona trechos densos de 8.192 a 131.072 unidades UTF-16 e
  reaproveita os blocos fechados enquanto o prefixo permanecer igual.
  SSE e NDJSON continuam em TypeScript com decodificação incremental.
- `src/document.rs` cria uma chave de busca com `document_key(n)` para
  comparar termos latinos em texto UTF-8, preservando as fronteiras de
  palavras. Quando a projeção pode perder informação, o adaptador usa a
  normalização Unicode original. A chave nunca substitui o texto exibido.
- `src/passage.rs` reutiliza a memória de `rank.rs`.
  `passage(início, fim, termos, projetado)` recebe até 24 termos distintos,
  seguidos de palavras ignoradas, e o trecho normalizado, em 65.536 bytes no
  total. Devolve quantas palavras inteiras encontrou, mais 0,25 se encontrou a
  frase na ordem certa. O valor −1 solicita a rotina original. A contagem de
  correspondências parciais, a seleção e o texto exibido ficam no VCS.
- `src/text.rs` mede até 16.384 unidades UTF-16 por bloco sem dividir pares
  substitutos. `run(n)` escreve o peso em quartos de unidade e o orçamento em
  bytes. Para o planejamento do contexto, `messageSize` usa a mesma leitura
  do corpo para ambos. A estimativa de tokens mantém a regra anterior.
  `src/chat/textSize.ts` evita a cópia para textos curtos ou quando a amostra
  inicial indica que o caminho TypeScript é mais econômico.
- `src/branches.rs` percorre a árvore sem recursão. Cada par de inteiros
  Uint32 descreve o pai e o ponto de edição. O módulo produz a ordem de
  exibição ou calcula saltos entre ancestrais e o menor ponto de corte para
  as setas de versão. Acima de 65.536 registros a implementação TypeScript
  mantém a árvore inteira. Os vínculos persistidos permanecem intactos.
- `src/syncCodec.cpp` codifica blocos de até 48 KiB em Base64. Em navegadores
  sem `Uint8Array.toBase64`, o adaptador usa C++ em entradas a partir de
  4 KiB e limpa a memória após a conversão. O WebCrypto continua responsável
  pelos hashes e pela criptografia opcional do Drive.
- `src/media.cpp` recebe até 12.288 amostras mono Float32 por chamada.
  `run(n, prefixo)` converte em PCM16 e produz Base64. O primeiro bloco reserva
  44 bytes em `HEADER` para o cabeçalho WAV. Os demais usam prefixo zero.
  A divisão em blocos completos preserva o preenchimento apenas no fim.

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

## Recompilar

Versões usadas com Node 24.18.0 no Windows x64

- [Zig 0.14.1](https://ziglang.org/download/) com Clang 19.1.7 e libc++
  para C++20. O alvo `wasm32-wasi` fornece os cabeçalhos e a ligação final
  dispensa a biblioteca de execução do WASI.
- [Rust e Cargo 1.100.1](https://rustup.rs/) com os alvos `wasm32-wasip1` para
  a busca e `wasm32-unknown-unknown` para ordenação, trechos e texto. Com rustup, use
  `rustup target add wasm32-wasip1 wasm32-unknown-unknown --toolchain 1.100.1`
  e selecione essa versão ao executar os scripts.

Para recompilar apenas a busca, execute na raiz do projeto com `cargo` e `rustc`
no PATH. O script usa o `Cargo.lock` e rejeita novas importações WASI até a
revisão do contrato com o worker. Se atualizar dependências, regenere também
os avisos de terceiros com `node native/notices.mjs` após a compilação.

```sh
node native/build-search.mjs
node native/notices.mjs --check
node --test tests/history/search.test.ts
git diff -- native/search.wasm native/Cargo.lock native/THIRD_PARTY.txt
```

Para recompilar os módulos embutidos, use `zig` e `rustc` no PATH ou indique os
caminhos dos executáveis nas variáveis `ZIG` e `RUSTC`.

```sh
node native/build.mjs
node --test tests/platform/native.test.ts tests/chat/context.test.ts tests/models/catalog.test.ts
node --test tests/vcs/nativeRelevance.test.ts tests/chat/nativeText.test.ts tests/lab/media.test.ts
node --test tests/chat/contextParity.test.ts tests/chat/nativeSelection.test.ts tests/chat/nativeUsage.test.ts
node --test tests/vcs/documentScan.test.ts tests/usage/nativeCost.test.ts tests/chat/streamWire.test.ts tests/chat/streamMarkdown.test.ts
node --test tests/history/*.test.ts tests/account/*.test.ts tests/chat/outlineRows.test.ts
npm run check
git diff -- native/modules.ts
```

Após editar cada fonte, inclua também o artefato regenerado no repositório.

## Medir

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
node native/branches-bench.mjs
node native/sync-bench.mjs
node --expose-gc native/chat-bench.mjs
```

Para comparar histórico, árvore, sincronização e prévia, passe o caminho de
uma cópia de confiança da versão 1.18.0 como último argumento. O catálogo
usa fake-indexeddb. A sincronização mede o processamento local sem a rede.
O teste do chat usa as coletas explícitas apenas nas medições de memória.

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

Exemplo de uma execução local com Node 24.18.0, Windows x64 e Ryzen 5 5600.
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

As medições comparam as duas rotas na mesma execução. Não estimam o tempo
de uma resposta de IA nem o desempenho em outro dispositivo.
