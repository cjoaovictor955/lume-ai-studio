use crate::{obj, versions::search::unicode_fold};
use js_sys::{Array, JsString};
use wasm_bindgen::prelude::*;

// The first line doubles as the title when a downloaded file is imported in the Workshop.
struct Entry {
    kind: &'static str,
    category: &'static str,
    name: &'static str,
    body: &'static str,
}

const fn skill(category: &'static str, name: &'static str, body: &'static str) -> Entry {
    Entry {
        kind: "skill",
        category,
        name,
        body,
    }
}

const fn ability(category: &'static str, name: &'static str, body: &'static str) -> Entry {
    Entry {
        kind: "ability",
        category,
        name,
        body,
    }
}

const ENTRIES: &[Entry] = &[
    skill("Projetos", "Plano de entrega",
        "Parta do resultado que alguém precisa conseguir verificar. Divida o caminho em entregas pequenas, com dependências, critério de aceite e uma evidência esperada para cada uma. Destaque a primeira entrega que reduz o risco principal e os prazos que ainda exigem estimativa."),
    skill("Código", "Teste de regressão",
        "Isole a menor entrada que reproduz o defeito no ponto de uso público. Escreva o teste na convenção local e indique a expectativa que falha antes da correção. Cubra também uma entrada vizinha válida. Separe os resultados observados das execuções ainda pendentes."),
    skill("Comunicação", "Memorando de decisão",
        "Abra com a decisão solicitada e o prazo conhecido. Compare opções, inclusive manter a situação atual, pelos mesmos critérios. Relacione cada custo à sua fonte e destaque o dado que faria a recomendação mudar. Feche com uma ação de baixo risco."),
    skill("Dados", "Auditoria de planilha",
        "Identifique o que cada linha representa, as unidades e a chave esperada. Procure totais misturados com detalhes, duplicatas e fórmulas que mudam no meio de uma coluna. Mostre as células afetadas, reconcilie os totais e proponha correções sem alterar o original."),
    skill("Produto", "Entrevista de descoberta",
        "Converta a hipótese do produto em perguntas sobre um episódio recente. Organize o roteiro em contexto, ação, alternativa usada e consequência. Evite sugerir respostas. Inclua uma pergunta que possa contrariar a hipótese e uma grade de observações para preencher depois."),
    skill("Código", "Revisão de alterações",
        "Siga a mudança desde o chamador até o efeito persistente. Para cada possível regressão indique arquivo, condição de entrada, comportamento anterior e impacto. Ordene pelas consequências e proponha o menor teste que distingue o defeito de uma mudança intencional."),
    skill("Pesquisa", "Síntese de evidências",
        "Divida a pergunta em afirmações verificáveis. Associe cada uma aos trechos disponíveis, com autoria, data e escopo. Agrupe fontes que dependem do mesmo estudo. Explique as divergências por método ou população quando houver base e mantenha as demais em aberto."),
    skill("Comunicação", "Roteiro de apresentação",
        "Identifique o público e a decisão que deve conseguir tomar. Construa uma sequência curta com uma conclusão por slide, o dado que a sustenta e uma sugestão visual. Transfira detalhes para as notas do apresentador e confira se os títulos contam a história sozinhos."),
    skill("Dados", "Ficha de indicador",
        "Defina a pergunta de negócio, unidade de análise, numerador, denominador e janela temporal. Especifique exclusões, fuso e tratamento de denominador zero. Demonstre o cálculo com um exemplo identificado como ilustrativo e indique como reconciliá-lo com a fonte."),
    skill("Projetos", "Retrospectiva de equipe",
        "Reconstrua os fatos do ciclo com base nos registros. Agrupe atritos recorrentes e destaque uma prática a preservar. Para cada melhoria prioritária proponha um experimento pequeno, um sinal observável de sucesso e um momento de revisão. Evite atribuir intenções."),
    skill("Produto", "Critérios de aceite",
        "Converta a necessidade em cenários de contexto, ação e resultado visível. Inclua o caminho principal, um limite, uma falha recuperável e permissões quando pertinentes. Sinalize regras de negócio indefinidas em vez de escolher valores arbitrários."),
    skill("Operações", "Procedimento operacional",
        "Identifique o gatilho, quem pode executar e o estado inicial exigido. Numere os passos com uma verificação observável após cada mudança. Defina em que condição interromper, como recuperar o estado anterior e quais evidências conservar sem dados sensíveis."),
    skill("Código", "Contrato HTTP",
        "Cruze rotas, tipos e clientes disponíveis. Para cada operação documente autenticação esperada, campos obrigatórios, distinção entre ausência e nulo e códigos de resposta. Mostre exemplos sintéticos de sucesso e erro e aponte mudanças incompatíveis para clientes antigos."),
    skill("Dados", "Diagnóstico de SQL",
        "Estabeleça a granularidade esperada do resultado. Para cada junção indique cardinalidade e risco de multiplicar ou perder linhas. Revise filtros sobre valores nulos e agregações. Proponha consultas de leitura para comparar contagens e totais antes e depois de cada etapa."),
    skill("Código", "Migração compatível",
        "Liste produtores e consumidores do formato atual. Planeje uma transição em fases com leitura compatível, preenchimento verificável e mudança gradual da escrita. Para cada fase descreva como detectar divergência e voltar atrás. Isole a remoção destrutiva como decisão futura."),
    skill("Código", "Diagnóstico de desempenho",
        "Escolha uma operação representativa e defina carga, ambiente e métrica antes da medição. Divida o caminho em etapas e indique onde medir para testar a hipótese principal. Compare amostras equivalentes incluindo variação. Sem medições, entregue apenas o plano e as hipóteses."),
    skill("Código", "Concorrência e cancelamento",
        "Trace a ordem de leitura, espera e escrita no fluxo assíncrono. Construa uma sequência em que a resposta antiga termina depois da nova. Verifique quem possui o recurso, como cancelar e qual resultado pode atualizar o estado. Descreva um teste com ordem controlada."),
    skill("Interface", "Auditoria por teclado",
        "Percorra a tarefa somente por teclado quando houver interface disponível. Registre ordem do foco, nome acessível, ativação, saída dos diálogos e retorno ao acionador. Associe cada bloqueio a um passo de reprodução e a uma verificação após o ajuste. Diferencie inspeção de teste executado."),
    skill("Interface", "Estados de uma tela",
        "Mapeie entrada, carregamento, vazio, sucesso parcial, erro e recuperação da tela. Para cada estado detalhe o que continua visível, a ação principal e os dados que devem sobreviver à transição. Inclua uma alternativa para largura reduzida e texto ampliado."),
    skill("Operações", "Relatório de incidente",
        "Monte a linha do tempo com horário e fuso a partir dos registros. Separe impacto conhecido, mecanismo de falha, mitigação e recuperação verificada. Marque lacunas e proponha uma ação preventiva e outra de detecção com verificações objetivas."),
    skill("Pesquisa", "Leitura de estudo",
        "Identifique pergunta, desenho, seleção da amostra, comparação e desfecho. Extraia o efeito nas unidades originais com a incerteza informada. Explique uma limitação que afete a aplicação ao caso do usuário e distinga associação de causalidade."),
    skill("Produto", "Plano de experimento",
        "Registre a mudança e a hipótese refutável. Defina unidade de alocação, grupo de comparação, evento principal e indicador de dano. Descreva possíveis vieses e critérios de encerramento. Liste os parâmetros ausentes antes de estimar tamanho de amostra ou duração."),
    skill("Comunicação", "Guia de primeiros passos",
        "Escolha a menor tarefa útil para um iniciante. Liste pré-requisitos e conduza até um resultado reconhecível com exemplos seguros. Inclua um erro comum, o sintoma e como retomar. Confira se cada termo novo aparece explicado antes de ser usado."),
    skill("Código", "Decisão de arquitetura",
        "Descreva a restrição que exige uma decisão. Compare alternativas em compatibilidade, operação, reversibilidade e custo de manutenção. Recomende uma com base nas evidências existentes. Documente a consequência mais difícil de reverter e um gatilho para rever a escolha."),

    ability("Comunicação", "Resumo em três linhas",
        "Resuma em três linhas independentes. Informe primeiro o que mudou, depois o efeito concreto e por fim a ação esperada de quem lê. Preserve condicionais e prazos."),
    ability("Projetos", "Extrair compromissos",
        "Liste cada compromisso explícito em uma linha com ação, responsável, prazo e trecho de origem. Marque campos ausentes como pendentes e deixe propostas fora da lista de acordos."),
    ability("Dados", "Conferir percentuais",
        "Recalcule variações com a base original e mostre o denominador. Distinga pontos percentuais de variação relativa e sinalize bases nulas ou períodos incomparáveis."),
    ability("Código", "Casos de fronteira",
        "Para cada limite declarado, proponha uma entrada imediatamente abaixo, uma no limite e outra acima. Informe o resultado esperado ou a lacuna do contrato em cada caso."),
    ability("Comunicação", "Revisar tom",
        "Ajuste o texto ao destinatário informado, preservando nomes, números e grau de certeza. Troque acusações por fatos observáveis e encerre com um pedido concreto."),
    ability("Dados", "Dicionário de colunas",
        "Monte uma tabela com nome original, significado, tipo observado, unidade e exemplo anonimizado de cada campo. Assinale inferências e ambiguidades que dependem do produtor dos dados."),
    ability("Projetos", "Ordenar dependências",
        "Ordene as atividades pelos pré-requisitos declarados. Agrupe as que podem avançar em paralelo e exponha qualquer ciclo com a sequência mínima de etapas envolvidas."),
    ability("Pesquisa", "Localizar contradições",
        "Coloque lado a lado passagens incompatíveis com localização e data. Confira se tratam da mesma população, unidade e período antes de classificá-las como contradição."),
    ability("Produto", "Agrupar feedback",
        "Agrupe relatos pela tarefa frustrada e inclua uma evidência curta por grupo. Conte usuários distintos apenas quando identificáveis e separe gravidade de frequência."),
    ability("Interface", "Texto de erro",
        "Redija uma mensagem curta que informe o que falhou, quais dados continuam salvos quando isso for conhecido e uma ação viável de recuperação. Inclua um rótulo específico para o botão."),
    ability("Código", "Exemplo mínimo",
        "Reduza o caso a uma entrada, uma chamada e uma saída observável. Retire dependências não essenciais, preserve versões relevantes e mostre lado a lado resultado esperado e observado."),
    ability("Operações", "Passagem de turno",
        "Resuma o estado atual, a última ação confirmada e a próxima verificação de cada frente aberta. Destaque bloqueios e horários com fuso. Omita credenciais e dados pessoais."),
    ability("Comunicação", "Glossário bilíngue",
        "Extraia termos recorrentes e proponha uma tradução consistente no idioma solicitado. Inclua o contexto de uso e preserve nomes de produto e identificadores literais."),
    ability("Código", "Notas de versão",
        "Converta as mudanças confirmadas em efeitos para o usuário. Separe novidades, correções e mudanças que exigem adaptação. Vincule cada item à referência disponível e exclua trabalho planejado."),
    ability("Código", "Simplificar condição",
        "Monte a tabela verdade da condição original e da proposta. Confira também curto-circuito, valores ausentes e efeitos de chamadas antes de afirmar equivalência."),
    ability("Interface", "Texto alternativo",
        "Descreva a informação que a imagem acrescenta no contexto da página. Para gráficos, inclua a tendência e valores legíveis relevantes. Identifique elementos puramente decorativos."),
    ability("Dados", "Detectar duplicatas",
        "Separe repetições exatas de possíveis duplicatas por chave normalizada. Mostre os campos divergentes e uma regra de revisão. Preserve os registros até a confirmação."),
    ability("Código", "Mensagem de commit",
        "Escreva um título curto conforme o histórico local e um corpo que explique o motivo, o comportamento alterado e os testes efetivamente realizados. Considere só as mudanças no escopo."),
    ability("Projetos", "Perguntas de desbloqueio",
        "Converta cada bloqueio em uma pergunta que alguém consiga responder. Indique a decisão afetada, opções viáveis e o que ainda pode avançar enquanto a resposta não chega."),
    ability("Operações", "Triagem de chamados",
        "Classifique cada chamado por impacto, alcance e alternativa temporária. Mostre o relato que sustenta a prioridade e peça somente o dado ausente que poderia mudá-la."),
    ability("Pesquisa", "Rastrear citações",
        "Associe as afirmações centrais às páginas ou seções fornecidas. Separe citação literal de interpretação e liste afirmações sem suporte sem inventar referências."),
    ability("Código", "Limpar logs de exemplo",
        "Substitua tokens, endereços pessoais e identificadores privados por marcadores consistentes. Preserve a ordem, os intervalos e os códigos de erro úteis para reproduzir o diagnóstico."),
    ability("Dados", "Normalizar datas",
        "Proponha datas em formato ISO mantendo ao lado o valor original. Identifique ambiguidades entre dia e mês e não converta horários para outro fuso sem conhecer a origem."),
    ability("Código", "Mapa de chamadas",
        "A partir do evento de entrada liste funções e arquivos até o efeito final. Marque fronteiras assíncronas, mutações de estado e o primeiro ponto que trata cada erro relevante."),
];

#[wasm_bindgen]
pub fn skill_catalog(query: &JsString, kind: &str) -> Array {
    let normalized = String::from(unicode_fold(query));
    let terms: Vec<_> = normalized.split_whitespace().collect();
    let rows = Array::new();
    for entry in ENTRIES {
        if !kind.is_empty() && kind != entry.kind {
            continue;
        }
        let text = format!("{}\n\n{}", entry.name, entry.body);
        if !terms.is_empty() {
            let index = unicode_fold(&JsString::from(format!("{} {text}", entry.category)));
            if !terms.iter().all(|term| index.includes(term, 0)) {
                continue;
            }
        }
        rows.push(&obj(&[
            ("kind", entry.kind.into()),
            ("category", entry.category.into()),
            ("name", entry.name.into()),
            ("text", text.into()),
        ]));
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn each_kind_has_distinct_installable_instructions() {
        let mut names = HashSet::new();
        let mut bodies = HashSet::new();
        for entry in ENTRIES {
            assert!(names.insert(entry.name));
            assert!(bodies.insert(entry.body));
            assert!(!entry.name.contains('\n') && !entry.category.is_empty());
            assert!(entry.body.len() >= 100, "{}", entry.name);
        }
        for kind in ["skill", "ability"] {
            assert!(ENTRIES.iter().filter(|entry| entry.kind == kind).count() >= 20);
        }
    }
}
