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
- `src/` contém a interface React e a persistência local. `shared/models.ts` reúne modelos, limites e recursos. `server/` valida as solicitações e adapta os eventos de cada provedor ao fluxo NDJSON. `tests/` verifica esses contratos.
- [Módulos nativos](../native/README.md) reúne a busca com Tantivy e a ordenação de contexto em Rust, além do cálculo de mediana e pico em C++. Os artefatos WebAssembly já estão versionados. Consulte também os [avisos das dependências da busca](../native/THIRD_PARTY.txt).
- Depois de atualizar o código, execute `npm ci` e `npm run build` de novo.

## Licença

[MIT](../LICENSE) · Copyright © 2026 cjoaovictor955. A fonte [Inter](https://rsms.me/inter/), os ícones [Lucide](https://lucide.dev/) e [Lobe Icons](https://github.com/lobehub/lobe-icons) e as demais dependências mantêm suas próprias licenças.
