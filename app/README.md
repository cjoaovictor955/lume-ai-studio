# Lume para Windows e Android

[↓ Windows x64 · EXE](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/Lume.exe) · [↓ Android · APK](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/Lume.apk) · [Abrir o site](https://cjoaovictor955.github.io/lume-ai-studio/)

## Atualizar para a 1.36.0

Aguarde o salvamento antes de atualizar. Mantenha o aplicativo instalado para preservar o perfil local. Abra **Conta e histórico → Verificar atualizações** ou use os downloads acima.

- **Windows** — A partir da 1.34.0 instalada, feche a janela normalmente após o download automático. Na versão 1.33.0 instalada, use **Baixar** e **Reiniciar e atualizar** uma vez. Em versões anteriores, abra o novo EXE e escolha **Atualizar ao sair** se a janela estiver aberta ou **Atualizar e abrir** se estiver fechada. Os atalhos e o perfil são mantidos. O executável não possui assinatura Authenticode.
- **Android** — Confirme a instalação pelo Android. A versão 1.36.0 (58) atualiza a 1.35.0 (57) com o mesmo pacote e a mesma assinatura.

[Comparar recursos das três plataformas](../guides/plataformas.md)

## Ajustar tamanhos

O botão de pontos **Alças de redimensionamento** na barra lateral do Chat ou no topo de Work e Code alterna a visibilidade. Arraste as alças com o mouse ou o dedo. No teclado, use as setas e pressione Enter para restaurar. Um toque duplo também restaura o tamanho. Os ajustes ficam neste dispositivo. No celular, Work e Code alternam entre painéis e mantêm a alça do pedido. Use **Personalizar → Ajustar tamanhos por arraste** para mostrar ou ocultar as alças. Para restaurar as medidas, marque **Restaurar tamanhos neste dispositivo ao salvar** em **Elementos e movimento** e salve o visual. No instalador, arraste o canto inferior direito ou as bordas.

## Instalar no Windows

O próprio **Lume.exe** contém o instalador em Rust e C++. Ele instala somente na conta atual, na pasta `%LOCALAPPDATA%\Programs\Lume`. Os atalhos da Área de Trabalho e do menu Iniciar vêm selecionados. Desmarque os que não quiser criar. Atalhos existentes para outros aplicativos são preservados. Após a instalação, abra o Lume pelo atalho e pode remover o download.

**Usar sem instalar** abre o executável portátil. Os dois modos compartilham o perfil local da versão anterior em `%LOCALAPPDATA%\Lume-Studio`. O instalador não acessa as conversas. O chat usa WebView2, o seletor de conversas usa GPUI e o programa não inclui Electron.

Para reparar os atalhos, execute o download novamente ou rode `Lume.exe --setup` na pasta de instalação. Para desinstalar, feche o programa e remova apenas o executável instalado e os atalhos. Mantenha o perfil para preservar os dados.

- `--portable` abre o chat sem exibir o instalador.
- `--install` instala com os dois atalhos sem abrir o chat. O código de saída é 0 para sucesso, 1 em caso de falha e 2 para instalação com algum atalho indisponível.
- `--test-install` verifica a janela, a cópia, a reinstalação e a proteção contra conflitos com arquivos e atalhos em uma pasta temporária isolada.

## Alternar conversa no Windows

Use **Ctrl + Shift + K** ou o botão de alternar conversa na lateral. Digite
parte do título, inclusive sem acentos. **Tab** alterna entre recentes,
favoritos e ramificações. Use as setas e **Enter** para abrir ou **Esc** para
cancelar. **Ctrl + K** mantém a busca de texto completo em todas as mensagens.

O seletor usa Rust e [GPUI 0.3.0](https://docs.rs/gpui/0.3.0/) com DirectX.
Ele recebe por um canal local até 20 mil títulos visíveis e seus indicadores.
A posição escolhida é conferida contra a lista original e o perfil ativo.
Se a janela não puder abrir, o histórico compartilhado continua disponível.
O chat permanece no WebView2 e usa o mesmo perfil local das versões anteriores.
No seletor do Windows, **Buscar no conteúdo** abre a busca completa. No Android e no site, use os botões de filtro e as setas de página para percorrer o histórico. No Android, o seletor de arquivos permite selecionar vários arquivos. A exportação aceita até 24 MiB por arquivo.

## Respostas em segundo plano

- No Android, o envio abre um serviço de transferência com notificação discreta. Você pode mudar de aplicativo e retornar pela notificação, quando visível. O serviço mantém a sessão durante o recebimento e a gravação por até 20 minutos. O limite de cada requisição continua valendo. O serviço não reinicia pedidos interrompidos. Forçar a parada, restrições de bateria, falta de memória e perda de rede ainda podem interromper a resposta.
- No Windows, fechar a janela durante a geração minimiza o Lume. Ele encerra após a gravação se você não reabrir a janela. Em caso de erro ou conversa temporária, ele volta à tela. Para cancelar, use **Parar resposta**.
- A gravação local tem prioridade. Se houver conta conectada e rede, o app pode aguardar até mais 45 segundos pela etapa de histórico do Drive. Uma transferência pendente pode terminar na próxima abertura. O site depende de a aba continuar aberta e do navegador não suspender o processamento.

## Começar

- No Windows 10 ou 11 x64, abra **Lume.exe**. Ele pode ser instalado ou usado no modo portátil e não possui assinatura Authenticode. O aplicativo usa o [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Se necessário, instale a edição Evergreen. Não é preciso iniciar um servidor.
- No Android 9 ou mais recente, transfira **Lume.apk** por USB ou outro meio de confiança e abra-o com o instalador do sistema. O aplicativo usa o Android System WebView. Mantenha-o atualizado. O APK contém bibliotecas para arm64-v8a, armeabi-v7a e x86_64.
- A interface e a busca no histórico ficam no aparelho. Para conversar com um modelo, configure a chave da empresa escolhida em **Chaves de API** em cada aparelho. A conta é opcional.
- Os perfis locais são independentes. Entre na mesma conta Google para acessar os chats sincronizados no site oficial, no Windows e no Android.

## Modo Teste

Na barra lateral ou em Ferramentas, abra **Modo Teste**. Escolha texto, imagem, áudio ou vídeo. A seleção usa arquivos do aparelho e os formatos dependem do WebView. As respostas ficam na sessão até você exportar. Consulte o [guia dos experimentos](../guides/recursos.md#modo-teste) antes de enviar mídia para um provedor.

## Imagens e servidores locais

Abra **Ferramentas → Criar ou editar imagem** para configurar a geração. Anexe uma imagem e toque em **Marcar área** para pintar uma seleção. Para usar um servidor pessoal, abra **Modelos locais e APIs** no seletor de modelos. Consulte o [guia de conexões e edição](../guides/recursos.md#criar-e-editar-imagens). No Android, localhost aponta para o próprio aparelho. Use HTTPS para acessar o PC e permita a origem `https://lume.invalid` no servidor.

## Atualizações

Para migrar da versão 1.0, baixe a nova versão uma vez. No Android, instale o APK por cima do existente, sem desinstalar. O pacote e o certificado de assinatura são os mesmos. No Windows, feche o app antes de substituir o EXE portátil.

Desde a 1.9.0 os apps verificam o GitHub Releases ao abrir e aproximadamente a cada cinco minutos em primeiro plano. Ao voltar ao app ou recuperar a conexão, a verificação pode ser antecipada se já passou um minuto. **Conta e histórico → Verificar atualizações** força a consulta. O GitHub recebe a consulta pública sem credenciais de IA ou conversas. Fechar o aviso adia o lembrete em cerca de 30 minutos na sessão atual.

- No site, a consulta lê apenas o arquivo de versão do próprio Lume. Se a tela inicial estiver vazia e sem interação, a página pode carregar a nova versão automaticamente. Durante o uso, escolha **Atualizar site** quando terminar o que está fazendo. Aguarde o salvamento e saia de chats temporários antes de atualizar.

- No Android, o download automático usa redes sem franquia. Em redes tarifadas, toque para baixar. O app confere SHA-256, pacote, versão e certificado. No Android 12 ou superior, com permissão para instalar apps dessa origem, o Lume tenta aplicar a atualização ao ir para segundo plano quando a sessão está livre. Se o sistema exigir confirmação, volte ao app e toque em **Instalar**. O arquivo fica no cache privado.
- A partir da 1.34.0 instalada no Windows, o Lume baixa a versão estável e valida origem, tamanho, SHA-256 e versão do produto. Ao fechar a janela normalmente, o atualizador aguarda a saída do app e substitui o executável sem reabrir o Lume. A próxima abertura limpa a cópia temporária correspondente. Se preferir reiniciar imediatamente, abra **Verificar atualizações**. No modo portátil, use **Instalar no PC** para aderir às atualizações automáticas.

## Conectar os dois aparelhos

É possível usar os aplicativos localmente sem login. A sincronização requer um cliente OAuth por plataforma no **mesmo projeto Google Cloud**. O projeto está em teste. O site usa um identificador público de cliente web. Nenhum segredo OAuth é distribuído. Baixe os [arquivos da versão](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest) e compare a saída de `Get-FileHash Lume.exe,Lume.apk` com SHA256SUMS.txt.

### Configuração do responsável pelo projeto

1. No [Google Cloud](https://console.cloud.google.com/), selecione o projeto do Lume. Ative a [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
2. Na [Google Auth Platform](https://console.cloud.google.com/auth/overview), configure o nome, o contato de suporte e o público. Para uso pessoal em teste, adicione os endereços autorizados à lista de usuários de teste. Em Acesso a dados, selecione `https://www.googleapis.com/auth/drive.appdata` para sincronização e `https://www.googleapis.com/auth/drive.file` para arquivos de conversa criados pelo Lume. O Lume usa a [pasta privada do aplicativo](https://developers.google.com/workspace/drive/api/guides/appdata).
3. Em [Clientes](https://console.cloud.google.com/auth/clients), crie um cliente **Aplicativo para computador**. Baixe o JSON durante a criação e guarde em segurança no PC. Não publique, envie pelo chat ou inclua no projeto. O Lume lê o JSON localmente e usa as credenciais com os endpoints do Google.
4. Crie também um cliente **Android**, pacote `studio.lume.app`. Para este APK, use o SHA-1 do certificado de assinatura `69:1D:12:12:95:ED:C3:48:72:14:43:A8:26:54:69:F3:C8:84:84:98`. Para um projeto independente, crie uma compilação com pacote e assinatura próprios, atualize a classe Java e o símbolo JNI correspondente e cadastre o novo par. Use `apksigner verify --print-certs Lume.apk` para conferir a impressão digital. O Google identifica o APK pelo pacote e certificado.

5. Para a web, crie um cliente **Aplicativo da Web** e cadastre a origem exata. No Lume oficial ela é `https://cjoaovictor955.github.io`. Ao hospedar uma cópia, atualize a origem, a pasta e o ID público em `src/account/googleWeb.ts`. O fluxo usa uma janela do [Google Identity Services](https://developers.google.com/identity/oauth2/web/guides/use-token-model). Não inclua uma chave secreta no site.

### Usar a conta

1. Abra **Entrar com Google** no topo da tela ou **Entrar** ao lado do ícone do Google no celular. No Windows, escolha o JSON de computador. No Android, mantenha o Google Play Services atualizado.
2. Clique em **Continuar com Google**. O Android usa o Play Services e as contas do aparelho. No Windows, o navegador padrão solicita autorização e retorna ao Lume em uma porta temporária de 127.0.0.1 com PKCE. Autorize as permissões do Drive com a mesma conta em todos os dispositivos. No site, o Lume reaproveita a sessão válida e confere a identidade antes de sincronizar. Se a sincronização ficar pausada por falta de autorização, clique em **Minha conta → Reconectar com Google**. O Lume não pede a senha do Gmail.
3. Para incluir conversas locais existentes, marque **Incluir dados deste aparelho** ao conectar. Se já entrou, use **Minha conta → Trazer chats anteriores ao login**. Confirme no aparelho onde as conversas foram criadas. O perfil sem login fica separado e os rascunhos permanecem no aparelho.
4. O Lume sincroniza ao abrir, ao recuperar a conexão e após salvar alterações. Ao voltar ao app e a cada 15 segundos em primeiro plano, consulta as versões do histórico e do perfil no Drive. Se você estiver editando ou aguardando uma resposta, a consulta pendente será retomada quando terminar. Com uma base confirmada e sem mudanças, evita transferir os arquivos completos. Ao ocultar o app, tenta antecipar o envio pendente. Se o sistema suspender o app antes de concluir, abra-o novamente com internet. Use **Minha conta → Sincronizar** para atualizar imediatamente e confira o horário antes de trocar de aparelho. No Windows e no Android, o Lume tenta renovar o acesso. No site ou quando o Google exigir autorização, use **Reconectar com Google**.
5. Na configuração padrão, **Meu Drive → Lume** contém um arquivo Markdown legível por conversa, com perguntas e respostas. Abra a pasta por **Minha conta → Abrir pasta Lume**. Para baixar, use o menu do Drive. A cópia não inclui anexos, registros de ferramentas, raciocínio separado nem prompt do sistema. Qualquer informação escrita no corpo da mensagem faz parte do texto.

Em **Minha conta**, você pode ativar **Cópias JSON no Drive** para salvar as mesmas mensagens de texto em um arquivo JSON por conversa. As opções de JSON e Markdown são independentes por aparelho. Ambas criam arquivos legíveis mesmo com senha extra no histórico privado. Os arquivos gerados são independentes, continuam no Drive após excluir o chat e podem ser recriados enquanto a opção estiver ligada. As edições feitas no Drive não voltam automaticamente ao chat. Para recuperar uma conversa, baixe o JSON da pasta Lume e escolha **Abrir conversa JSON** no painel da conta. Confira o título e o número de interações antes de abrir. O Lume cria uma conversa independente no perfil atual com o texto das mensagens. Confira se confia no conteúdo antes de continuar a conversa. Esse botão não usa o JSON OAuth de configuração do Windows. Se o app detectar um arquivo editado, mantém esse arquivo e cria uma nova cópia. Mantenha a pasta privada. Para personalizar o que será exportado, use a exportação manual do chat.

### Privacidade

O arquivo oculto `lume-v1.enc` contém conversas concluídas, anexos, favoritos, instruções e atividade. O perfil privado separado `lume-profile-1.enc` inclui prompts personalizados, pastas aninhadas e seus vínculos, padrões de conversa, tema, barra lateral, atalho Enter, personalização, Skills, plugins e definições dos VCS com nomes dos documentos. Usa a mesma opção de senha extra do histórico. A sincronização compara alterações por item. Edições simultâneas do mesmo prompt ou VCS podem criar uma cópia. Para preferências simultâneas, prevalece a alteração do aparelho que sincroniza por último. Clientes antigos continuam lendo apenas o histórico.

A partir da versão 1.7, os arquivos originais de VCS são sincronizados na área privada do Drive, em partes de até 6 MiB de dados originais, com verificação SHA-256 e a mesma opção de senha extra. Os dados são restaurados no dispositivo após baixar e verificar todas as partes. Sincronize primeiro o dispositivo que contém os originais. Os documentos do VCS não aparecem como arquivos na pasta de exportação Markdown. Remover um documento ou excluir o VCS retira o vínculo sincronizado, mas as partes já enviadas continuam na área privada e podem ocupar espaço.

O perfil sem login continua separado. Para trazer ajustes anteriores, use **Minha conta → Privacidade e armazenamento → Importar preferências locais**. O Lume mantém as preferências já definidas na conta. As chaves dos provedores de IA, endereços e permissões MCP, conexões personalizadas, chats temporários, respostas parciais e rascunhos ficam no aparelho. Para usar um modelo local em outro dispositivo, configure a conexão e escolha-a no editor do VCS. Conteúdo digitado em mensagens ou anexado integra a conversa. Não inclua segredos. O arquivo de histórico inteiro é transferido a cada atualização, até 48 MiB antes da compactação e 16 MiB no arquivo final. Acima desse limite, o app conserva os dados locais e avisa da falha.

Para novos perfis, o arquivo de sincronização é compactado e a proteção fica a cargo da conta Google. Ative **Privacidade e senha extra → Usar senha extra** na primeira conexão para criptografar também no aparelho. Isso desmarca a criação de arquivos Markdown, que seriam legíveis. Se já usava senha extra na versão anterior, ative a opção e use a mesma senha em cada aparelho. A senha deriva uma chave AES-GCM de 256 bits com PBKDF2-SHA256, 600 mil iterações e sal aleatório. Não há recuperação dessa senha. O acesso à conta e a senha do histórico ficam no cofre Web Crypto do perfil local para permitir sincronização automática. O histórico local usa IndexedDB sem criptografia adicional. Use apenas em dispositivos pessoais. Sair remove o acesso salvo no Lume e preserva o perfil local da conta e as chaves de IA do aparelho. Para retirar a autorização também no Google, abra [Conexões da conta](https://myaccount.google.com/connections).

Se a rede cair, o histórico local permanece disponível. Edições divergentes detectadas geram uma cópia. Exclusões são propagadas se não houver alterações pendentes. O Lume confere a versão antes de gravar e envia If-Match quando o Drive expõe um ETag. Isso não garante exclusão mútua entre dispositivos. Evite iniciar a primeira sincronização ou editar o mesmo chat simultaneamente. Se houver conflito, sincronize novamente. Preserve exportações independentes dos chats importantes.

## Como compilar

Os fontes de cada plataforma ficam em [windows](windows/) e [android](android/). Os comandos de compilação e a integração compartilhada ficam em `app/`. O empacotador prepara os recursos em `.cache/app/web` e os instaladores ficam em `output/`. A compilação Android e a verificação dos pacotes removem seus diretórios temporários ao terminar.

A interface React é empacotada localmente. O código Rust em `app/assets.rs` gera uma tabela ordenada de recursos somente para leitura com busca binária dentro do executável ou da biblioteca compartilhada. A chamada C `lume_asset(nome, tamanho, saída)` recebe um nome ASCII de até 160 bytes, sem terminador obrigatório. O chamador fornece um ponteiro válido para o tamanho de saída. A função devolve dados estáticos imutáveis que não devem ser liberados. Para nomes ausentes devolve nulo e tamanho zero. A função é reentrante, sem alocação ou callbacks. O C++ serve os bytes ao WebView2 no Windows e usa JNI para devolvê-los à Activity no Android. O índice Tantivy e a classificação de contexto em Rust e a medição em C++ usam os módulos WebAssembly descritos em [native/README.md](../native/README.md).

No Android, `assetView` cria via JNI uma visão direta de leitura dos dados
estáticos do Rust. Cada requisição do WebView recebe um `AssetStream` com
cursor próprio. Apenas os blocos solicitados são copiados para o consumidor.
O código Java continua responsável pela Activity, pelas permissões e pelos
serviços do sistema. O nome e a assinatura JNI devem ser atualizados junto
com `Main.java`, `android.cpp` e a verificação em `app/check.mjs`.

Ferramentas usadas no Windows x64

- PowerShell 7, Node 24 e Rust 1.100.1 MSVC, com os alvos `x86_64-pc-windows-msvc`, `aarch64-linux-android`, `armv7-linux-androideabi` e `x86_64-linux-android`.
- Cargo no PATH ou em `CARGO`. O executável usa o arquivo de versões fixadas
  `windows/Cargo.lock`. O SDK do Windows deve fornecer `fxc.exe` para os
  shaders do GPUI. Se necessário, indique o compilador em `GPUI_FXC_PATH`.
  A primeira compilação baixa e compila as dependências do seletor.
- Visual Studio 2022 com MSVC x64 e Windows SDK. Aponte `VS_INSTALL` para a instalação e `WEBVIEW2` para o pacote NuGet [Microsoft.Web.WebView2 1.0.4402.50](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50) extraído.
- Gradle 8.13 com `GRADLE` apontando para gradle.bat, Android Gradle Plugin 8.9.1 e Play Services Auth 21.4.0.
- JDK 21 em `JAVA_HOME` e Android SDK em `ANDROID_HOME` com plataforma 35 e Build Tools 35.0.0. `ZIG` e `RUSTC` apontam para os executáveis Zig 0.14.1 e rustc MSVC. O código JNI é independente da libc e ligado com LLD, sem depender do runtime de C++ do aparelho.

Na raiz do projeto, com as variáveis acima configuradas, execute

```powershell
npm ci
npm run check
npm test
node app/pack.mjs
node app/android/test-assets.mjs
New-Item -ItemType Directory -Force output
$env:LUME_ASSET_INDEX = (Resolve-Path .cache/app/index.rs).Path
./app/windows.cmd
node app/windows/notices.mjs --check
cargo test --locked --release --manifest-path app/windows/Cargo.toml
./app/android.ps1
node app/check.mjs
$test = Start-Process -FilePath (Resolve-Path output/Lume.exe) -ArgumentList '--self-test' -WindowStyle Hidden -Wait -PassThru
$test.ExitCode
```

O autoteste do Windows abre o seletor GPUI oculto com títulos sintéticos,
aciona filtros, busca e seleção pelo teclado e verifica o retorno ao WebView2.
O teste de recursos de Android compila a ponte JNI no Windows x64 e usa
`-Xcheck:jni` no JDK 21. Ele compara cada arquivo empacotado byte a byte e
verifica leituras concorrentes, limites, retorno à marca e caminhos inválidos.
Para validar o comportamento do WebView e o uso de memória no Android,
execute o aplicativo também em aparelho ou emulador.

O teste integrado do Windows usa um perfil separado e verifica a conta, o rascunho e a busca local sem chamar modelos. O código zero indica sucesso. O APK é assinado em cada compilação usando uma identidade local criada na primeira execução, em `%LOCALAPPDATA%\LumeBuild`. A senha do arquivo PKCS12 fica protegida por DPAPI. Preserve a identidade fora do repositório e faça backup protegido para futuras versões. A proteção DPAPI depende do perfil do Windows. Para distribuir atualizações Android, mantenha a assinatura e aumente o versionCode e o versionName em `app/build.gradle`, atualize a versão em `src/platform/updates.ts` e publique a versão estável com a tag vX.Y.Z e os arquivos Lume.exe e Lume.apk.

A licença do projeto é MIT. Consulte também os avisos em **Conta e histórico → Lume 1.36.0 · Licenças**.
