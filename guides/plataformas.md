# Lume no site, no Windows e no Android

[Início](../README.md) · [Uso](README.md) · [Recursos](recursos.md) · [Instalação](../app/README.md)

Abra o [site oficial](https://cjoaovictor955.github.io/lume-ai-studio/) para começar sem instalar. Se quiser aplicar uma alteração proposta pelo Code diretamente em uma pasta do PC, use o aplicativo Windows.

## O que muda entre as plataformas

| Recurso | GitHub Pages | Windows | Android |
| --- | --- | --- | --- |
| Chat em segundo plano | Mantenha a aba aberta. O navegador pode suspendê-la. | Fechar durante a resposta minimiza a janela até a gravação. | O serviço de transferência acompanha a resposta por até 20 minutos. O sistema pode interrompê-lo. |
| Alternar conversa | Seletor na página | Seletor nativo quando disponível | Seletor no aplicativo |
| Entrar com Google | Autorize no navegador. Se a sessão expirar, use **Reconectar com Google**. | Na primeira conexão, informe a configuração OAuth e autorize no navegador. | Escolha a conta do aparelho pelo Google Play Services. |
| Arquivos no Work e no Code | Selecione arquivos ou uma pasta se o navegador permitir. | Abra arquivos ou uma pasta. A autorização para alterar o projeto é separada. | Selecione um ou mais arquivos no seletor do sistema. |
| Alterações e comandos | Revise e copie a proposta. | Revise e copie sem dar acesso ao disco. Para executar, escolha a pasta e confirme cada operação em **Revisar no Windows**. | Revise e copie a proposta. |
| Exportações | Use os downloads do navegador. | Escolha o destino no Windows. | Salve pelo seletor do sistema. O limite é 24 MiB por arquivo de saída, inclusive áudio, JSON e código. |
| Atualizações | Use **Atualizar site** após salvar. A página inicial ociosa pode recarregar sozinha. | A versão instalada aplica a atualização preparada ao sair. No modo portátil, substitua o EXE com o app fechado. | O download automático usa redes sem franquia. Confirme a instalação se o sistema pedir. |

## Recursos nas três versões

- **Chat e histórico** — Configure **Chaves de API** em cada perfil. Use **Buscar conversas** para pesquisar mensagens e **Alternar conversa** para procurar por título. Com teclado, use **Ctrl + K** e **Ctrl + Shift + K**, respectivamente.
- **Drive** — Sem login, cada perfil tem seu histórico local. Entre com a mesma conta de teste e use **Minha conta → Sincronizar** antes de trocar de aparelho. A área privada inclui projetos, assistentes e documentos de VCS. As cópias Markdown em **Meu Drive → Lume** contêm o texto das conversas, sem anexos. Veja [privacidade e sincronização](../app/README.md#privacidade).
- **VCS** — Abra **VCS e extensões** para configurar instruções, documentos e ações na Oficina. Escolha **Revisar antes de enviar** para conferir quais fontes vão para o provedor.
- **Work e Code** — Monte uma equipe, escolha os trechos em **Arquivos** e revise o pedido antes de executar. Todos os agentes recebem os trechos incluídos. **Código do provedor** roda no serviço da empresa e não dá acesso à pasta do PC. Consulte [ações e permissões](work-code.md).
- **Voz e imagens** — Abra **Ferramentas → Áudio e voz** e permita o microfone para falar. Em **Ferramentas → Criar ou editar imagem**, escolha o modelo e **Usar no chat**. Para editar uma região, anexe a imagem e use **Marcar área** com o mouse ou o dedo. O acesso depende do modelo, da conta e das permissões do dispositivo.
- **Modelos locais e APIs** — Abra o seletor de modelos e escolha **Modelos locais e APIs**. O servidor precisa aceitar a origem do site (`https://cjoaovictor955.github.io`) ou dos aplicativos (`https://lume.invalid`). No celular, `localhost` aponta para o celular. Para acessar o PC, use [HTTPS com autenticação](recursos.md#modelos-locais-e-apis-personalizadas).

## Alças e acessibilidade

Arraste a alça da barra lateral, da conversa, do editor, da comparação ou de uma janela. Com teclado, use **Tab** para chegar à alça e as setas para ajustar. Segure **Shift** para mover um pixel por vez. **Enter** ou dois toques restauram o tamanho. **Esc** cancela um arraste.

Em **Personalizar → Elementos e movimento**, use **Ajustar tamanhos por arraste** para exibir ou ocultar as alças. Para zerar medidas, marque **Restaurar tamanhos neste dispositivo ao salvar** e confirme em **Salvar visual**. A opção restaura os painéis do perfil atual e os campos e janelas compartilhados no dispositivo. As conversas e o tema são mantidos.

Em telas estreitas, Work e Code alternam entre painéis. A alça do pedido continua disponível. Em **Personalizar**, ajuste a fonte, a paleta de cores e **Animações neste dispositivo**. Escolha **Seguir o sistema** para respeitar a preferência de movimento reduzido.
