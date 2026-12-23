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
| Windows | [**↓ Lume.exe**](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/Lume.exe) | Windows 10 ou 11 x64 com WebView2. Portátil, sem assinatura Authenticode. |
| Android | [**↓ Lume.apk**](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/Lume.apk) | Android 9 ou superior. Abra o APK com o instalador do sistema. |
| Web | [**Usar agora**](https://cjoaovictor955.github.io/lume-ai-studio/) | Navegador atualizado. Sem instalação. |

[Notas da versão](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest) · [Verificar SHA-256](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/SHA256SUMS.txt) · [Instalação e atualizações](app/README.md)

## Primeiros passos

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
| [src](src/) | Interface React, conversas, personalização e armazenamento local |
| [server](server/) · [shared](shared/) | API local, provedores, catálogo e tipos compartilhados |
| [app](app/) · [native](native/) | Aplicativos para Windows e Android, Rust, C++ e WebAssembly |
| [tests](tests/) | Testes automatizados com dados simulados |
| [public](public/) · [docs](docs/) | Recursos estáticos e saída compilada do GitHub Pages |
| [guides](guides/) | Manuais de uso e desenvolvimento |

[Licença MIT](LICENSE) · [Créditos e dependências](guides/desenvolvimento.md#licença)
