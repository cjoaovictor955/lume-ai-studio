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

## Cálculos numéricos

O navegador recebe os dois módulos numéricos dentro do JavaScript gerado pelo
Vite. Cada módulo é compilado no primeiro uso e reutiliza a própria memória.
Se a compilação estiver bloqueada ou a entrada exceder a capacidade,
`src/platform/native.ts` calcula o resultado em TypeScript.

- `src/speed.cpp` usa `std::nth_element` para selecionar a mediana e procura o pico
  na metade superior. Recebe até 3.601 contagens de caracteres em `Float64`.
  Retorna mediana e pico em tokens estimados por segundo.
- `src/rank.rs` ordena até 65.536 turnos por contagem de pontos (`Uint8`). Empates
  favorecem os índices mais recentes. O chamador copia os índices (`Uint32`)
  antes de reutilizar o módulo. A seleção dos termos continua em `src/chat/context.ts`.

Os módulos numéricos recebem apenas números e não importam funções do ambiente. Os dois
expõem os endereços `INPUT` e `OUTPUT`, o limite `capacity()` e `run(n)`, que devolve
1 em caso de sucesso e 0 se rejeitar a entrada. As chamadas são síncronas.

## Recompilar

Versões usadas com Node 24.18.0 no Windows x64

- [Zig 0.14.1](https://ziglang.org/download/) com Clang 19.1.7 e libc++
  para C++20. O alvo `wasm32-wasi` fornece os cabeçalhos e a ligação final
  dispensa a biblioteca de execução do WASI.
- [Rust e Cargo 1.100.1](https://rustup.rs/) com os alvos `wasm32-wasip1` para
  a busca e `wasm32-unknown-unknown` para a ordenação. Com rustup, use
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

Para recompilar os cálculos numéricos, use `zig` e `rustc` no PATH ou indique os
caminhos dos executáveis nas variáveis `ZIG` e `RUSTC`.

```sh
node native/build.mjs
node --test tests/platform/native.test.ts tests/chat/context.test.ts tests/models/catalog.test.ts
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
