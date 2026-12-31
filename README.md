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

## Novidades da 1.37.0

- **Histórico** preserva a recuperação de rascunhos por conversa e verifica as páginas do catálogo antes de mostrá-las.
- **Contexto** reaproveita a seleção em conversas longas quando os termos, limites e fixados continuam válidos.
- **Voz e VCS** preservam medições em eventos repetidos e evitam trechos duplicados no fim de páginas de PDF.
- **Modo Teste** retoma os envios pendentes e distingue números grandes em gabaritos JSON.

### Desde a 1.36.0

- **Work** reúne tarefas, fontes e entregas. Inclua as pendências em um pedido, cole referências ou use uma resposta concluída como fonte da próxima entrega.
- **Code** abre nos arquivos. Arraste arquivos de texto, escolha as linhas e comece por uma correção, revisão ou criação de testes.
- **Controles** ganharam alças de pontos, um botão para exibi-las e menus que acompanham o tema em navegadores compatíveis.
- **Rust e WebAssembly** cuidam de mais etapas do cálculo de contexto, da validação de projetos, do processamento de arquivos, das equipes e do Modo Teste.

[Comparar site, Windows e Android](guides/plataformas.md) · [Guia de Work, Code e cache](guides/work-code.md) · [Atualizar o aplicativo](app/README.md#atualizar-para-a-1370) · [Medições e testes](native/README.md#medir)

## Primeiros passos

Use **Ctrl + Shift + K** ou o botão na lateral para alternar entre conversas.
No Windows, o seletor é nativo em Rust e GPUI. **Ctrl + K** busca também no texto das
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
| TypeScript | 1.923.616 | 60,19% |
| Rust | 765.342 | 23,95% |
| JavaScript | 223.885 | 7,01% |
| CSS | 186.788 | 5,84% |
| C++ | 58.197 | 1,82% |
| Java | 31.857 | 1,00% |
| PowerShell | 4.435 | 0,14% |
| Batch | 871 | 0,03% |
| HTML | 613 | 0,02% |
| C | 230 | 0,01% |
| **Total** | **3.195.834** | **100%** |
<!-- languages:end -->

Na raiz do projeto, crie a pasta `.cache` se necessário e compile o contador com `rustc --edition 2021 scripts/languages.rs --out-dir .cache`. Após preparar o código para o commit, use `./.cache/languages --write` para atualizar a tabela ou `./.cache/languages --check` para conferi-la. O comando `./.cache/languages --compare HEAD` compara a última revisão com o índice Git. Para comparar duas revisões, use `./.cache/languages --compare HEAD~1 HEAD`.

Use `./.cache/languages --check-assets` para conferir os atributos do Git, detectar saídas de compilação inesperadas e localizar cópias idênticas dos módulos gerados entre os fontes. Veja também [como recompilar os módulos e comparar os bytes](native/README.md).

[Licença MIT](LICENSE) · [Créditos e dependências](guides/desenvolvimento.md#licença)
