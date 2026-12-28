<div align="center">

<img src="public/lume.svg" width="62" height="62" alt="">

# Lume · AI Studio

O Lume é um estúdio de IA com **foco nos modelos da OpenAI**.

Também integramos outros provedores para que você possa testar modelos, comparar respostas e usar o que preferir no dia a dia.

**[Abrir no navegador](https://cjoaovictor955.github.io/lume-ai-studio/)**　·　**[Baixar para Windows](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/Lume.exe)**　·　**[Baixar para Android](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/Lume.apk)**

Português (Brasil) · English · Español

</div>

## Download rápido

| Plataforma | Versão estável | Requisitos |
| --- | --- | --- |
| Windows | [**↓ Lume.exe**](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/Lume.exe) | Windows 10 ou 11 x64 com WebView2. Instalável ou portátil, sem assinatura Authenticode. |
| Android | [**↓ Lume.apk**](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/Lume.apk) | Android 9 ou superior. Abra o APK com o instalador do sistema. |
| Web | [**Usar agora**](https://cjoaovictor955.github.io/lume-ai-studio/) | Navegador atualizado com WebAssembly. Sem instalação. |

[Notas da versão](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest) · [Verificar SHA-256](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/SHA256SUMS.txt) · [Instalação e atualizações](app/README.md)

## Novidades da 1.31.0

- **Chat** mantém a conversa, o histórico e os rascunhos ao mudar de modo. Em **Configurações**, ajuste o cache de prompt e a amostragem que o modelo oferece.
- **Work** reúne projetos, tarefas e equipes. Cada agente pode ter um modelo, um VCS e um conjunto de Skills. Configure o fluxo, revise os destinos e limite as chamadas antes de executar.
- **Code** permite pesquisar pastas locais, incluir só as linhas escolhidas e montar um trio para planejar, propor e revisar mudanças. O explorador é somente leitura.
- A biblioteca reúne **24 Skills e 24 Habilidades** para consultar, instalar e baixar. As equipes e seus últimos 20 relatórios ficam no dispositivo, por projeto e modo.

[Guia de Work, Code e cache](guides/work-code.md) · [Atualizar o aplicativo](app/README.md#atualizar-para-a-1310) · [Medições e testes](native/README.md#medir)

## Primeiros passos

No Windows, use **Ctrl + Shift + K** para alternar entre conversas pelo
seletor nativo em Rust e GPUI. **Ctrl + K** busca também no texto das
mensagens. [Atalhos e funcionamento do seletor](app/README.md#alternar-conversa-no-windows).

1. Abra **Chaves de API** e escolha OpenAI, Anthropic, Google, Groq, OpenRouter ou DeepSeek. Para um servidor próprio, use **Modelos locais e APIs**.
2. Selecione o modelo no topo. A estrela define o favorito para novas conversas.
3. Envie uma mensagem. Clique no contador de tokens para ver a entrada, a parcela em cache e os totais da sessão.

O login é opcional. A sincronização pelo Drive está em teste com contas autorizadas. Os provedores podem cobrar pelo uso. Mantenha suas chaves fora do repositório.

## Guias

| Quero… | Onde encontrar |
| --- | --- |
| Configurar o chat e o idioma | [Primeiros passos](guides/README.md) · [Idioma](guides/README.md#idioma) |
| Criar assistentes, usar documentos e conectar MCP | [VCS e personalização](guides/recursos.md#oficina-e-personalização) |
| Comparar modelos ou trabalhar com mídia | [Modo Teste](guides/recursos.md#modo-teste) · [Imagens](guides/recursos.md#criar-e-editar-imagens) |
| Organizar conversas e controlar a janela de contexto | [Histórico e ramos](guides/recursos.md#histórico-versões-e-comparação) · [Projetos longos](guides/README.md#projetos-longos) |
| Conectar um modelo local | [Modelos locais e APIs](guides/recursos.md#modelos-locais-e-apis-personalizadas) |
| Sincronizar dispositivos | [Login Google](guides/README.md#entrar-com-google) · [Privacidade](app/README.md#privacidade) |
| Compilar e testar | [Desenvolvimento](guides/desenvolvimento.md) · [Aplicativos](app/README.md#como-compilar) |

## Mapa do projeto

| Pasta | Conteúdo |
| --- | --- |
| [src/main.tsx](src/main.tsx) · [ui](src/ui/) · [styles](src/styles/) | Entrada da interface, controles e estilos gerais |
| [chat](src/chat/) · [history](src/history/) | Mensagens, contexto, busca, projetos e ramificações |
| [account](src/account/) · [platform](src/platform/) | Login, sincronização, armazenamento de chaves, WebAssembly e atualizações |
| [models](src/models/) · [usage](src/usage/) | Conexões, seleção de modelos, saldo e custos |
| [vcs](src/vcs/) · [lab](src/lab/) | Assistentes, documentos, ferramentas e Modo Teste |
| [voice](src/voice/) · [media](src/media/) | Voz em tempo real e edição de imagens |
| [server](server/) · [providers](server/providers/) · [shared](shared/) | API local, adaptadores, catálogo e tipos compartilhados |
| [Windows](app/windows/) · [Android](app/android/) · [native](native/) | Núcleo Rust, módulos WebAssembly e integração C++ com Windows e Android |
| [tests](tests/) | Testes agrupados por área |
| [public](public/) · [scripts](scripts/) · [docs](docs/) | Recursos estáticos, geração do site e publicação no GitHub Pages |
| [guides](guides/) | Manuais de uso e desenvolvimento |

## Linguagens

Esta contagem local usa os bytes dos arquivos de código no índice Git, agrupados por extensão. Inclui testes e benchmarks. Os recursos publicados em `docs/`, a ponte gerada em `native/generated/`, `native/modules.ts` e os binários WebAssembly ficam fora da contagem. Os percentuais são arredondados e podem diferir do gráfico do GitHub.

<!-- languages:start -->
| Linguagem | Bytes | Participação |
| --- | ---: | ---: |
| TypeScript | 1.765.905 | 69,32% |
| Rust | 385.989 | 15,15% |
| JavaScript | 173.994 | 6,83% |
| CSS | 162.154 | 6,37% |
| C++ | 29.348 | 1,15% |
| Java | 23.873 | 0,94% |
| PowerShell | 4.435 | 0,17% |
| Batch | 871 | 0,03% |
| HTML | 613 | 0,02% |
| C | 230 | 0,01% |
| **Total** | **2.547.412** | **100%** |
<!-- languages:end -->

Na raiz do projeto, crie a pasta `.cache` se necessário e compile o contador com `rustc --edition 2021 scripts/languages.rs --out-dir .cache`. Após preparar o código para o commit, use `./.cache/languages --write` para atualizar a tabela ou `./.cache/languages --check` para conferi-la. O comando `./.cache/languages --compare HEAD` compara a última revisão com o índice Git. Para comparar duas revisões, use `./.cache/languages --compare HEAD~1 HEAD`.

Use `./.cache/languages --check-assets` para conferir os atributos do Git, detectar saídas de compilação inesperadas e localizar cópias idênticas dos módulos gerados entre os fontes. Veja também [como recompilar os módulos e comparar os bytes](native/README.md).

[Licença MIT](LICENSE) · [Créditos e dependências](guides/desenvolvimento.md#licença)
