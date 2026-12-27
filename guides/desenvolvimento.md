# Desenvolver o Lume

[Início](../README.md) · [Uso](README.md) · [Recursos](recursos.md) · [Desenvolvimento](desenvolvimento.md)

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
3. Abra **Prompt do sistema** para definir as instruções desta conversa. O editor não impõe limite de caracteres. Em **Configurações**, você pode salvar modelo, ferramentas e parâmetros como padrão. Novas conversas começam com o prompt vazio.
4. Envie com Enter e quebre a linha com Shift+Enter. Se desativar o envio com Enter, use Ctrl+Enter. Para buscar conversas, use Ctrl+K.

## Desenvolvimento

- `npm run dev` inicia o site e a API em [127.0.0.1:5173](http://127.0.0.1:5173).
- `npm run check` verifica TypeScript. `npm test` executa os testes em Node com respostas simuladas e servidor HTTP local, sem chaves reais.
- Depois de `npm run build`, execute `npm run test:browser` com o Chrome instalado. O Playwright abre perfis temporários, bloqueia solicitações externas e usa conversas de teste. O comando verifica a recuperação do histórico, a busca, a seleção, o foco, a leitura de código e o Enter no celular. Para testar outra compilação local, defina `LUME_TEST_DIST` com o diretório correspondente.
- [Mapa do projeto](../README.md#mapa-do-projeto) indica onde fica cada recurso. A interface começa em [src/main.tsx](../src/main.tsx). Os estilos específicos ficam junto do recurso e os gerais em [src/styles](../src/styles/).
- [shared/models.ts](../shared/models.ts) reúne modelos, limites e recursos. O servidor valida as solicitações em [server/api.ts](../server/api.ts) e usa os [adaptadores de provedor](../server/providers/) para produzir o fluxo NDJSON.
- Para testar apenas uma área, execute por exemplo `node --test "tests/history/*.test.ts"`. O comando `npm test` também inclui arquivos em subpastas.
- [Módulos nativos](../native/README.md) reúne o núcleo Rust de histórico, catálogo e sincronização, a busca com Tantivy e os cálculos em Rust. Os artefatos WebAssembly já estão versionados. Consulte também os [avisos das dependências Rust](../native/THIRD_PARTY.txt).
- Depois de atualizar o código, execute `npm ci` e `npm run build` de novo.

## Publicação e arquivos gerados

| Caminho | Uso |
| --- | --- |
| `public/` | Recursos estáticos usados como entrada do Vite |
| `dist/` | Compilação local de `npm run build`, fora do Git |
| `docs/` | Site publicado pelo GitHub Pages, versionado |
| `.cache/` | Área de trabalho local para compilações e verificações |
| `output/` | Instaladores e resultados locais, fora do Git |

Execute `npm run build:pages` para preparar uma publicação a partir dos fontes. O script [pages.ts](../scripts/pages.ts) compila em uma pasta temporária. As versões estáveis `X.Y.Z` usam `docs/`. Para versões `X.Y.Z-rc.N`, a saída fica em `.cache/preview-pages/`, sem alterar o site publicado. Os novos recursos recebem nomes com hash em `assets/`. A versão anterior mantém os caminhos originais para abas que ainda estão abertas.

Antes de publicar, confira [os módulos nativos](../native/README.md) com `node native/build-logic.mjs --check`, `node native/build-search.mjs --check` e `node native/build.mjs --check`. Execute a [auditoria do índice Git](../README.md#linguagens) após preparar os arquivos. Em uma prévia, verifique também `git diff --exit-code main -- docs`.

O inventário `docs/assets.json` é gerado automaticamente. Uma recompilação idêntica preserva a geração anterior. Apenas arquivos que constam no inventário e saíram das duas últimas gerações podem ser removidos. Revise `git diff --stat` e `git status --short` antes de publicar. Para atualizar o site, inclua todo o conjunto de mudanças em `docs/` no mesmo commit.

## Licença

[MIT](../LICENSE) · Copyright © 2026 cjoaovictor955. A fonte [Inter](https://rsms.me/inter/), os ícones [Lucide](https://lucide.dev/) e [Lobe Icons](https://github.com/lobehub/lobe-icons) e as demais dependências mantêm suas próprias licenças.
