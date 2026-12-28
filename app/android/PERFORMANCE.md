# Lume 1.28.0 em Android físico

Use um aparelho de laboratório já autorizado, com a versão em teste instalada,
sem contas, sem acesso à internet e sem dados pessoais. Não instale sobre o
aplicativo do usuário, não limpe dados e não envie mensagens. Se o ambiente
não estiver isolado, marque o ensaio como pendente.

## Carga local

Use um perfil de teste previamente preparado com uma conversa fictícia de
200 mensagens numeradas alternando os dois papéis. Cada mensagem contém o
número e dez repetições de “Texto de teste para rolagem.”. Use a mesma
cópia local para as duas versões. Sem esse perfil, limite o ensaio à tela
inicial vazia e identifique a rolagem como não medida.

Registre modelo, Android, WebView, versão do Lume, brilho, orientação, Hz,
carga e temperatura iniciais. Mantenha essas condições equivalentes. Compare
com a versão anterior no mesmo aparelho, em três pares de execuções,
alternando a ordem e aguardando o resfriamento entre elas.

1. Aqueça a interface por 60 segundos. Abra a conversa no fim do histórico.
2. Por 30 segundos, arraste o centro da tela de 25% a 75% da altura em um
   segundo e volte em outro segundo. Repita 15 vezes, sem soltar antes do
   fim de cada gesto. Confira a continuidade do texto e a posição final.
3. Volte à tela inicial e aguarde 60 segundos. Registre travamentos,
   recargas inesperadas e perdas de posição.

## Medições independentes

- **Fluidez.** Em uma captura local do Perfetto com FrameTimeline disponível,
  selecione a superfície principal de `studio.lume.app` nos 30 segundos de
  movimento. Conte apresentações distintas de novos quadros da superfície
  por segundo. Registre FPS médio, p50 e p95 dos intervalos entre apresentações
  em ms e percentual de quadros com atraso. Se a superfície não puder ser
  identificada, marque FPS como indisponível.
- **Memória.** Em outra execução, leia `adb shell dumpsys meminfo studio.lume.app`
  após o aquecimento, a cada 5 segundos de rolagem e após o repouso. Anote
  o PSS inicial, máximo amostrado e final em KiB. Informe separadamente se
  o renderizador isolado do WebView ficou fora da medição.
- **Bateria.** Sem carregador, USB ou captura ativa, anote a porcentagem
  inicial e final em 30 minutos com a tela ligada. A cada minuto faça 30
  segundos de rolagem e 30 de leitura. Repita com a mesma tela estática como
  controle. Multiplique a queda em pontos percentuais por dois para estimar
  pontos por hora do aparelho inteiro. Se a diferença estiver dentro da
  resolução do indicador ou da variação entre repetições, declare o resultado
  inconclusivo.

Guarde apenas agregados por execução, sem identificadores ou conteúdo.
Reporte mediana e faixa de cada versão. Só atribua melhora à versão se a
diferença superar a variação observada e a interface continuar funcional.
