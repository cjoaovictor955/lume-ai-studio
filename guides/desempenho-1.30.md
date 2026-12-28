# Desempenho do Lume 1.30.0

Comparação local com a [1.29.0](https://github.com/cjoaovictor955/lume-ai-studio/tree/v1.29.0) no Windows x64, Ryzen 5 5600, Node 24.18 e Chrome 159. Dados sintéticos. Os tempos são medianas em milissegundos. Diferenças pequenas podem variar entre execuções.

## Abrir um projeto

A medição começa no clique no projeto com a lista de projetos já aberta e termina no segundo quadro de animação. Duas compilações de produção, em perfis isolados, alternaram a ordem em 17 pares após três aquecimentos. O histórico tinha 3.000 conversas de um turno distribuídas entre 400 pastas, todas sob o mesmo projeto. O teste verificou o total nas duas versões.

| Tela | 1.29.0 | 1.30.0 |
| --- | ---: | ---: |
| Chrome 1360 × 860 | 1.325,5 | 13,5 |
| Chrome emulado 390 × 810 | 3.146,6 | 13,4 |

A 1.29.0 montava 3.000 botões. A 1.30.0 monta 40 por vez e mantém o total. A busca inclui as conversas ainda fora da tela. O tempo mede a abertura inicial, incluindo esse trabalho adiado. Em outra verificação, o navegador avançou até a página da conversa 81, abriu o chat e localizou o mesmo título pela busca.

## Troca entre duas conversas recentes

Em `tests/browser/switch-bench.mjs`, cada versão teve quatro aquecimentos e 16 medições por tamanho de conversa. A última resposta correta ficou visível em todas as trocas. Estes tempos incluem o segundo quadro após a troca no DOM. O navegador reutilizou os chats em memória.

| Tela e turnos por conversa | 1.29.0 | 1.30.0 |
| --- | ---: | ---: |
| Desktop, 12 | 17,7 | 17,8 |
| Desktop, 5.000 | 18,3 | 17,9 |
| Celular emulado, 12 | 19,3 | 19,3 |
| Celular emulado, 5.000 | 19,2 | 19,2 |

A troca de chat ficou praticamente estável. O benefício da paginação se concentra na abertura de projetos com muitas conversas.

## Operações isoladas

| Cenário | Anterior | Atual |
| --- | ---: | ---: |
| Filtrar uma subárvore de 400 pastas e 3.000 chats em Projetos | 167,212 | 0,132 |
| Mesmo filtro na biblioteca | 22,381 | 0,132 |
| Alternar o rascunho na primeira linha isolada entre 20 mil chats | 9,755 | 0,178 |
| Favoritar a primeira linha entre 20 mil chats | 11,641 | 0,215 |
| Compactar contexto de 5 mil turnos com o histórico aquecido | 1,097 | 0,410 |
| Nova consulta de contexto em 5 mil turnos | 2,217 | 0,851 |
| Primeira palavra em português, 5 mil turnos | 20,029 | 23,317 |
| Compactar contexto de 200 mil turnos | 3,755 | 2,278 |
| Lista de 160 itens em 10 atualizações | 17,572 | 7,764 |
| 100 citações em 10 atualizações | 100,957 | 6,797 |
| Markdown misto em 10 atualizações | 2,583 | 2,602 |
| Leitura UTF-8 de 16 MiB com termos dispersos | 115,42 | 84,49 |
| Leitura UTF-8 de 16 MiB com ocorrência tardia | 85,33 | 85,83 |
| 400 páginas de PDF, ocorrências dispersas | 13,41 | 9,19 |
| 400 páginas de PDF, ocorrências densas | 11,45 | 11,68 |
| Decodificar 6 MiB do Drive em Node | 423,242 | 10,576 |
| Prévia de áudio estéreo de 30 segundos | 1,7744 | 1,0065 |
| Energia do áudio de 30 segundos | 0,3356 | 0,2249 |
| Comparar duas grades RGB de 48 × 24 | 0,00520 | 0,00211 |

O filtro inclui a construção do índice. Os testes de Markdown usam React no Node, com o ambiente padrão de desenvolvimento e com a mesma marcação de saída. O PDF parte do texto já extraído. Mídia compara o cálculo de referência em TypeScript com Rust/Wasm, incluindo cópias. A decodificação mede apenas a transformação local de Base64 em bytes. Um laço JavaScript com alocação direta levou 11,369 ms, o que explica grande parte da diferença para o leitor antigo. Quando disponível, o navegador usa a operação nativa.

O índice auxiliar de contexto usa até 8 MiB extras por histórico elegível. A primeira consulta ainda pode ficar mais lenta. O percentil 95 para uma consulta nova com 5 mil turnos foi de 4,086 para 4,157 ms. O módulo principal de lógica passou de 505.993 para 516.401 bytes sem compressão.

Consulte os [comandos de medição](../native/README.md#medir). Cada cenário mede uma parte diferente do trabalho. Os tempos de rede, de geração do provedor e de um celular físico ficam fora destes resultados.
