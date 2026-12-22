# Lume 1.0 para Windows e Android

## Começar

- No Windows 10 ou 11 x64, abra **Lume.exe**. Ele é portátil e não possui assinatura Authenticode. O aplicativo usa o [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Se necessário, instale a edição Evergreen. Não é preciso iniciar um servidor.
- No Android 9 ou mais recente, transfira **Lume.apk** por USB ou outro meio de confiança e abra-o com o instalador do sistema. O aplicativo usa o Android System WebView. Mantenha-o atualizado. O APK contém bibliotecas para arm64-v8a, armeabi-v7a e x86_64.
- A interface e a busca no histórico ficam no aparelho. Para conversar com um modelo, configure a chave da empresa escolhida em **Chaves de API** em cada aparelho. A conta é opcional.
- O site e os aplicativos usam perfis diferentes. Esta edição sincroniza entre os aplicativos instalados no Windows e no Android. O histórico do navegador continua separado.

## Conectar os dois aparelhos

É possível usar os aplicativos localmente sem login. A sincronização depende de dois clientes OAuth no **mesmo projeto Google Cloud**. A distribuição inicial é para teste e não contém credenciais. Baixe os [arquivos da versão](https://github.com/cjoaovictor955/lume-ai-studio/releases/latest) e compare a saída de `Get-FileHash Lume.exe,Lume.apk` com SHA256SUMS.txt.

### Configuração do responsável pelo projeto

1. No [Google Cloud](https://console.cloud.google.com/), selecione o projeto do Lume. Ative a [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
2. Na [Google Auth Platform](https://console.cloud.google.com/auth/overview), configure o nome, o contato de suporte e o público. Para uso pessoal em teste, adicione os endereços autorizados à lista de usuários de teste. Em Acesso a dados, selecione apenas `https://www.googleapis.com/auth/drive.appdata`. O Lume usa a [pasta privada do aplicativo](https://developers.google.com/workspace/drive/api/guides/appdata).
3. Em [Clientes](https://console.cloud.google.com/auth/clients), crie um cliente **Aplicativo para computador**. Baixe o JSON durante a criação e guarde em segurança no PC. Não publique, envie pelo chat ou inclua no projeto. O Lume lê o JSON localmente e usa as credenciais com os endpoints do Google.
4. Crie também um cliente **Android**, pacote `studio.lume.app`. Para este APK, use o SHA-1 do certificado de assinatura `69:1D:12:12:95:ED:C3:48:72:14:43:A8:26:54:69:F3:C8:84:84:98`. Para um projeto independente, crie uma compilação com pacote e assinatura próprios, atualize a classe Java e o símbolo JNI correspondente e cadastre o novo par. Use `apksigner verify --print-certs Lume.apk` para conferir a impressão digital. O Google identifica o APK pelo pacote e certificado.

### Usar a conta

1. Abra **Conectar conta** na lateral. No Windows, escolha o JSON de computador. No Android, mantenha o Google Play Services atualizado.
2. Escolha uma senha exclusiva do histórico com pelo menos 12 caracteres e guarde-a. Nunca digite a senha da conta Google no Lume. Para incluir conversas locais existentes, marque **Copiar para a conta os chats concluídos deste app**.
3. Clique em **Entrar com Google**. No Windows, o navegador padrão solicita autorização e retorna ao Lume em uma porta temporária de 127.0.0.1 com PKCE. No Android, o Play Services gerencia a autorização. Repita no outro aparelho com a mesma conta Google e a mesma senha do histórico.
4. O Lume sincroniza ao abrir, ao recuperar a conexão, ao voltar para o app e após salvar alterações. Use **Minha conta → Sincronizar** para atualizar imediatamente. Confira o horário antes de trocar de aparelho. Em modo de teste o Google pode exigir nova autorização. Saia e reconecte com a mesma senha.

O arquivo oculto `lume-v1.enc` contém conversas concluídas, anexos, favoritos, instruções e atividade. Pastas, chaves dos provedores de IA, chats temporários, respostas parciais e rascunhos ficam no aparelho. Conteúdo digitado em mensagens ou anexado integra a conversa. Não inclua segredos. O arquivo inteiro é transferido a cada atualização, até 48 MiB antes da compactação e 16 MiB criptografados. Acima desse limite, o app conserva os dados locais e avisa da falha.

A senha deriva uma chave AES-GCM de 256 bits com PBKDF2-SHA256, 600 mil iterações e sal aleatório. Não há recuperação dessa senha. O acesso à conta e a senha do histórico ficam no cofre Web Crypto do perfil local para permitir sincronização automática. O histórico local usa IndexedDB sem criptografia adicional. Use apenas em dispositivos pessoais. Sair remove o acesso salvo no Lume e preserva o perfil local da conta e as chaves de IA do aparelho. Para retirar a autorização também no Google, abra [Conexões da conta](https://myaccount.google.com/connections).

Se a rede cair, o histórico local permanece disponível. Edições divergentes detectadas geram uma cópia. Exclusões são propagadas se não houver alterações pendentes. O Lume confere a versão antes de gravar e envia If-Match quando o Drive expõe um ETag. Isso não garante exclusão mútua entre dispositivos. Evite iniciar a primeira sincronização ou editar o mesmo chat simultaneamente. Se houver conflito, sincronize novamente. Preserve exportações independentes dos chats importantes.

## Como compilar

A interface React é empacotada localmente. O código Rust em `app/assets.rs` gera uma tabela de recursos somente para leitura dentro do executável ou da biblioteca compartilhada. A chamada C `lume_asset(nome, tamanho, saída)` recebe um nome ASCII de até 160 bytes, sem terminador obrigatório. O chamador fornece um ponteiro válido para o tamanho de saída. A função devolve dados estáticos imutáveis que não devem ser liberados. Para nomes ausentes devolve nulo e tamanho zero. A função é reentrante, sem alocação ou callbacks. O C++ serve os bytes ao WebView2 no Windows e usa JNI para devolvê-los à Activity no Android. O índice Tantivy e a classificação de contexto em Rust e a medição em C++ usam os módulos WebAssembly descritos em [native/README.md](../native/README.md).

Ferramentas usadas no Windows x64

- PowerShell 7, Node 24 e Rust 1.100.1 MSVC, com os alvos `x86_64-pc-windows-msvc`, `aarch64-linux-android`, `armv7-linux-androideabi` e `x86_64-linux-android`.
- Visual Studio 2022 com MSVC x64 e Windows SDK. Aponte `VS_INSTALL` para a instalação e `WEBVIEW2` para o pacote NuGet [Microsoft.Web.WebView2 1.0.4402.50](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50) extraído.
- Gradle 8.13 com `GRADLE` apontando para gradle.bat, Android Gradle Plugin 8.9.1 e Play Services Auth 21.4.0.
- JDK 21 em `JAVA_HOME` e Android SDK em `ANDROID_HOME` com plataforma 35 e Build Tools 35.0.0. `ZIG` e `RUSTC` apontam para os executáveis Zig 0.14.1 e rustc MSVC. O código JNI é independente da libc e ligado com LLD, sem depender do runtime de C++ do aparelho.

Na raiz do projeto, com as variáveis acima configuradas, execute

```powershell
npm ci
npm run check
npm test
node app/pack.mjs
New-Item -ItemType Directory -Force output
$env:LUME_ASSET_INDEX = (Resolve-Path .cache/app/index.rs).Path
./app/windows.cmd
./app/android.ps1
node app/check.mjs
$test = Start-Process -FilePath (Resolve-Path output/Lume.exe) -ArgumentList '--self-test' -WindowStyle Hidden -Wait -PassThru
$test.ExitCode
```

O teste integrado do Windows usa um perfil separado e verifica a conta, o rascunho e a busca local sem chamar modelos. O código zero indica sucesso. O APK é assinado em cada compilação usando uma identidade local criada na primeira execução, em `%LOCALAPPDATA%\LumeBuild`. A senha do arquivo PKCS12 fica protegida por DPAPI. Preserve a identidade fora do repositório e faça backup protegido para futuras versões. A proteção DPAPI depende do perfil do Windows. Para distribuir atualizações Android, mantenha a assinatura e aumente o versionCode em `app/build.gradle`.

A licença do projeto é MIT. Consulte também os avisos em **Conta e histórico → Lume 1.0 · Licenças**.
