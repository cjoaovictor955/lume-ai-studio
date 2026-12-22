# Lume · AI Studio

Estúdio de IA minimalista com OpenAI, Gemini e Claude. Use suas próprias chaves, configure modelos e acompanhe o contexto de cada conversa.

## Começar

Instale [Node.js 24](https://nodejs.org/) com npm. Na pasta do projeto, execute os comandos abaixo.

```sh
npm ci
npm run build
npm start
```

Abra [127.0.0.1:4317](http://127.0.0.1:4317). Mantenha o processo ativo enquanto usa o site. Depois da primeira compilação, basta rodar `npm start`. Para encerrar, use Ctrl+C no terminal. Se precisar trocar de porta, defina `PORT` antes de iniciar.

1. Clique em **Configurar chave de API**. Escolha [OpenAI](https://platform.openai.com/api-keys), [Gemini](https://aistudio.google.com/apikey) ou [Anthropic](https://platform.claude.com/settings/keys). Cole a chave apenas nesse campo. Ela será validada no primeiro pedido.
2. Escolha o modelo no topo. Clique na estrela para marcar o padrão de novas conversas. A seleção inicial é GPT-5.4 mini e o tema inicial é preto.
3. Abra **Prompt do sistema** para definir as instruções da conversa. O editor não impõe limite de caracteres. Em **Ajustes do modelo**, você pode salvar instruções, ferramentas e parâmetros como padrão neste navegador.
4. Envie com Enter e quebre a linha com Shift+Enter. Se desativar o envio com Enter, use Ctrl+Enter. Para buscar conversas, use Ctrl+K.

## Ferramentas

| Integração | Raciocínio | Pesquisa web | Código hospedado | Gerar imagem |
| --- | --- | --- | --- | --- |
| [OpenAI Responses](https://developers.openai.com/api/docs/quickstart) | Sim | Sim | Sim | Sim |
| [Gemini](https://aistudio.google.com/api-reference/generate-content/stream-generate-content) | Sim | Desativada | Sim | Não |
| [Claude Messages](https://platform.claude.com/docs/en/models/overview) | Sim | Sim | Sim | Não |

O provedor define os modelos e as ferramentas disponíveis para cada conta. Habilitar uma ferramenta permite ao modelo usá-la. A execução de código acontece no ambiente do provedor. O uso da API e das ferramentas pode gerar cobranças. O Lume não repete pedidos automaticamente.

- **Atividade** aparece recolhida. Clique na linha acima de cada resposta para ver os resumos, as consultas, os links e o código disponibilizados pelo provedor. O tempo de raciocínio é uma aproximação entre eventos recebidos. Na ausência desses eventos, o Lume mostra a duração total. Os tokens de raciocínio vêm da API. Na OpenAI, um nível explícito de esforço solicita [resumos de raciocínio](https://developers.openai.com/api/docs/guides/reasoning#reasoning-summaries), que podem exigir verificação da organização. O aplicativo não tem acesso ao raciocínio privado do modelo.
- **Janela de contexto** mostra a entrada e a saída da última resposta quando a API informa esses números. Ao editar a conversa, o sinal ≈ indica uma estimativa local. Ela considera histórico, prompt e anexos e pode variar bastante, especialmente para imagens e PDFs. O indicador não é um total de gastos.
- **Anexos** podem ser arrastados, colados ou selecionados no clipe. São aceitos PNG, JPEG, WebP, PDF e texto em UTF-8, incluindo Markdown, CSV e código. Até 16 MiB por seleção. O servidor aceita até 32 MiB por pedido JSON completo, incluindo histórico e anexos em base64. O limite de contexto do modelo e os limites de cada provedor continuam valendo.
- **Pesquisa** mostra as fontes citadas como links. A integração do Claude permite até cinco buscas por pedido. A pesquisa do Gemini fica desativada por causa dos [requisitos de apresentação de sugestões do Google](https://aistudio.google.com/docs/terms#grounding-with-google-search).
- **Histórico** permite reabrir ou excluir conversas. A exportação Markdown inclui texto, nomes dos anexos e referências. Baixe as imagens geradas pelo botão junto à imagem.

## Privacidade e execução

O servidor Node escuta somente em `127.0.0.1`. Cada chave fica na memória do processo, associada a uma sessão por cookie HttpOnly. A sessão expira após quatro horas sem uso. Para apagar uma chave, use **Chaves de API → Remover chave** ou pare o servidor. O aplicativo não grava chaves no armazenamento do navegador nem nos arquivos do projeto.

O histórico normal, incluindo instruções e anexos, fica no IndexedDB do navegador. As preferências e os padrões escolhidos ficam no armazenamento local. Em um computador compartilhado, use **Conversa temporária** e evite salvar instruções sensíveis como padrão. A conversa temporária dispensa o histórico local. As políticas de retenção do provedor ainda se aplicam.

Cada envio inclui o prompt, as mensagens e os anexos da conversa atual. Trocar de provedor nessa conversa repassa esse contexto no próximo envio. Para começar com contexto vazio, abra uma nova conversa e confira as instruções padrão.

Este repositório contém o código de uma aplicação local. O diretório `dist` depende das rotas `/api/keys` e `/api/chat` do servidor Node. Hospedagem estática isolada, como GitHub Pages, não executa essas rotas. Evite expor o servidor na rede ou colocá-lo atrás de um proxy sem implementar autenticação, HTTPS e isolamento para múltiplos usuários.

## Desenvolvimento

- `npm run dev` inicia o site e a API em [127.0.0.1:5173](http://127.0.0.1:5173).
- `npm run check` verifica TypeScript. `npm test` executa os testes em Node com respostas simuladas e servidor HTTP local, sem chaves reais.
- `src/` contém a interface React e a persistência local. `shared/models.ts` reúne modelos, limites e recursos. `server/` valida as solicitações e adapta os eventos de cada provedor ao fluxo NDJSON. `tests/` verifica esses contratos.
- Depois de atualizar o código, execute `npm ci` e `npm run build` de novo.

## Licença

[MIT](LICENSE) · Copyright © 2026 cjoaovictor955. A fonte [Inter](https://rsms.me/inter/), os ícones [Lucide](https://lucide.dev/) e [Lobe Icons](https://github.com/lobehub/lobe-icons) e as demais dependências mantêm suas próprias licenças.
