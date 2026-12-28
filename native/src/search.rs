use std::cell::RefCell;
use std::ops::Bound::{Excluded, Included};
use tantivy::collector::TopDocs;
use tantivy::directory::RamDirectory;
use tantivy::indexer::SingleSegmentIndexWriter;
use tantivy::query::{BooleanQuery, EnableScoring, InvertedIndexRangeQuery, Query, TermQuery};
use tantivy::schema::{Field, IndexRecordOption, Schema, TextFieldIndexing, TextOptions};
use tantivy::tokenizer::{RemoveLongFilter, SimpleTokenizer, TextAnalyzer, TokenizerManager};
use tantivy::{Index, IndexSettings, ReloadPolicy, Searcher, SegmentReader, Term, doc};

const MAX_WORD_BYTES: usize = 256;
const MAX_QUERY_TERMS: usize = 64;
const MAX_INPUT_BYTES: usize = 16 * 1024 * 1024;

enum Phase {
    Building(Box<SingleSegmentIndexWriter>),
    Ready(Searcher),
}

struct Engine {
    field: Field,
    phase: Phase,
    ids: Vec<u32>,
}

impl Engine {
    fn new() -> tantivy::Result<Self> {
        // Text has already been case-folded and stripped of combining marks by the worker.
        let tokenizers = TokenizerManager::new();
        tokenizers.register(
            "lume",
            TextAnalyzer::builder(SimpleTokenizer::default())
                .filter(RemoveLongFilter::limit(MAX_WORD_BYTES))
                .build(),
        );
        let indexing = TextFieldIndexing::default()
            .set_tokenizer("lume")
            .set_index_option(IndexRecordOption::WithFreqs);
        let mut schema = Schema::builder();
        let field = schema.add_text_field(
            "text",
            TextOptions::default().set_indexing_options(indexing),
        );
        let settings = IndexSettings {
            docstore_compress_dedicated_thread: false,
            ..IndexSettings::default()
        };
        let writer = Index::builder()
            .schema(schema.build())
            .settings(settings)
            .tokenizers(tokenizers)
            .single_segment_index_writer(RamDirectory::create(), 8 * 1024 * 1024)?;
        Ok(Self {
            field,
            phase: Phase::Building(Box::new(writer)),
            ids: Vec::new(),
        })
    }

    fn add(&mut self, id: u32, text: &str) -> bool {
        let Phase::Building(writer) = &mut self.phase else {
            return false;
        };
        if writer.add_document(doc!(self.field => text)).is_err() {
            return false;
        }
        // The one unsorted segment assigns consecutive document ids in insertion order.
        self.ids.push(id);
        true
    }

    fn finish(mut self) -> Option<Self> {
        let Phase::Building(writer) = self.phase else {
            return None;
        };
        let index = writer.finalize().ok()?;
        let reader = index
            .reader_builder()
            .reload_policy(ReloadPolicy::Manual)
            .try_into()
            .ok()?;
        self.phase = Phase::Ready(reader.searcher());
        Some(self)
    }

    fn search(&self, query: &str, limit: usize) -> Option<Vec<u32>> {
        let Phase::Ready(searcher) = &self.phase else {
            return None;
        };
        let limit = limit.min(self.ids.len());
        if limit == 0 {
            return Some(Vec::new());
        }

        let mut words = Vec::new();
        for word in query
            .split(|c: char| !c.is_alphanumeric())
            .filter(|word| !word.is_empty())
        {
            if word.len() >= MAX_WORD_BYTES || words.len() >= MAX_QUERY_TERMS {
                return None;
            }
            words.push(word);
        }
        if words.is_empty() {
            return Some(Vec::new());
        }

        let [segment] = searcher.segment_readers() else {
            return None;
        };
        let index = segment.inverted_index(self.field).ok()?;
        let mut clauses: Vec<Box<dyn Query>> = Vec::with_capacity(words.len());
        let mut has_exact = false;
        let all = limit == self.ids.len() && !segment.has_deletes();
        for &word in &words {
            // Terms are ordered by UTF-8 bytes. When the first key at or after
            // a required prefix misses it, there can be no matching document.
            let mut terms = index.terms().range().ge(word).into_stream().ok()?;
            if !terms.advance() || !terms.key().starts_with(word.as_bytes()) {
                return Some(Vec::new());
            }
            let term = Term::from_field_text(self.field, word);
            // The tokenizer only emits alphanumerics, so U+10FFFF sorts after
            // every possible continuation of the word.
            let end = Term::from_field_text(self.field, &format!("{word}{}", char::MAX));
            let prefix = InvertedIndexRangeQuery::new(Included(term.clone()), Excluded(end));
            if terms.key() == word.as_bytes() {
                has_exact = true;
                let exact = TermQuery::new(term, IndexRecordOption::WithFreqs);
                // A single word with no longer variants needs only one
                // postings scan. Keep the prefix contribution for f32 ties.
                if all
                    && words.len() == 1
                    && (!terms.advance() || !terms.key().starts_with(word.as_bytes()))
                {
                    return self.ranked_matches(searcher, segment, &exact, 1.0);
                }
                clauses.push(Box::new(BooleanQuery::union(vec![
                    Box::new(prefix),
                    Box::new(exact),
                ])));
            } else {
                clauses.push(Box::new(prefix));
            }
        }
        let query = BooleanQuery::intersection(clauses);
        // The history worker needs every hit so it can apply folder and
        // favorite filters afterwards. With one live segment, collect only
        // matches instead of allocating a TopDocs queue for the whole library.
        if all {
            if has_exact {
                return self.ranked_matches(searcher, segment, &query, 0.0);
            }
            // Prefix-only matches all tie. Tantivy already visits them in
            // insertion order, so no score buffer or sorting is needed.
            let mut hits = Vec::new();
            query
                .weight(EnableScoring::disabled_from_searcher(searcher))
                .ok()?
                .for_each_no_score(segment, &mut |ids| {
                    hits.extend(ids.iter().map(|&id| self.ids[id as usize]));
                })
                .ok()?;
            return Some(hits);
        }
        let collector = TopDocs::with_limit(limit).order_by_score();
        searcher
            .search(&query, &collector)
            .ok()?
            .into_iter()
            .map(|(_, address)| self.ids.get(address.doc_id as usize).copied())
            .collect()
    }

    fn ranked_matches(
        &self,
        searcher: &Searcher,
        segment: &SegmentReader,
        query: &dyn Query,
        base_score: f32,
    ) -> Option<Vec<u32>> {
        let mut scores = Vec::new();
        query
            .weight(EnableScoring::enabled_from_searcher(searcher))
            .ok()?
            .for_each(segment, &mut |id, score| {
                scores.push((base_score + score, id))
            })
            .ok()?;
        // TopDocs breaks equal scores by insertion order, not external ID.
        scores.sort_unstable_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
        scores
            .into_iter()
            .map(|(_, id)| self.ids.get(id as usize).copied())
            .collect()
    }
}

#[derive(Default)]
struct State {
    engine: Option<Engine>,
    input: Vec<u8>,
    pending: bool,
    results: Vec<u32>,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::default();
}

#[unsafe(no_mangle)]
pub extern "C" fn reset() -> bool {
    STATE.with_borrow_mut(|state| {
        *state = State::default();
        state.engine = Engine::new().ok();
        state.engine.is_some()
    })
}

/// Reserve a writable window for exactly one add or search. The host must
/// obtain the memory view after this call, since allocation can grow memory.
#[unsafe(no_mangle)]
pub extern "C" fn input(length: usize) -> *mut u8 {
    STATE.with_borrow_mut(|state| {
        state.pending = false;
        state.input.clear();
        if length > MAX_INPUT_BYTES || state.input.try_reserve(length).is_err() {
            return std::ptr::null_mut();
        }
        state.input.resize(length, 0);
        state.pending = true;
        state.input.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn add(id: u32) -> bool {
    STATE.with_borrow_mut(|state| {
        if !std::mem::take(&mut state.pending) {
            return false;
        }
        let Ok(text) = str::from_utf8(&state.input) else {
            return false;
        };
        state
            .engine
            .as_mut()
            .is_some_and(|engine| engine.add(id, text))
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn finish() -> bool {
    STATE.with_borrow_mut(|state| {
        state.input = Vec::new();
        state.pending = false;
        state.engine = state.engine.take().and_then(Engine::finish);
        state.engine.is_some()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn search(limit: usize) -> i32 {
    STATE.with_borrow_mut(|state| {
        state.results.clear();
        if !std::mem::take(&mut state.pending) {
            return -1;
        }
        let Ok(query) = str::from_utf8(&state.input) else {
            return -1;
        };
        let Some(hits) = state
            .engine
            .as_ref()
            .and_then(|engine| engine.search(query, limit))
        else {
            return -1;
        };
        state.results = hits;
        state.results.len() as i32
    })
}

/// Read-only window valid until the next mutable call on this instance.
#[unsafe(no_mangle)]
pub extern "C" fn results() -> *const u32 {
    STATE.with_borrow(|state| state.results.as_ptr())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_matches_preserve_top_docs_order_and_external_ids() {
        let mut engine = Engine::new().unwrap();
        for (id, text) in [
            (81, "banco regional"),
            (2, "bancos regionais"),
            (63, "banco regional"),
            (5, "banco regional"),
            (10, "banco banco"),
            (22, "東京"),
        ] {
            assert!(engine.add(id, text));
        }
        let engine = engine.finish().unwrap();
        assert_eq!(engine.search("banco regional", 6).unwrap(), [81, 63, 5]);
        for query in ["banc", "banco", "banco regi", "regio", "東", "xyz", "!"] {
            let all = engine.search(query, usize::MAX).unwrap();
            for limit in 0..engine.ids.len() {
                assert_eq!(
                    engine.search(query, limit).unwrap(),
                    all[..limit.min(all.len())],
                    "{query} {limit}"
                );
            }
        }
    }

    #[test]
    fn prefix_boundaries_include_exact_and_unicode_continuations() {
        let mut engine = Engine::new().unwrap();
        for (id, text) in [
            (17, "東京 東京駅 東北"),
            (4, "東𠮷"),
            (21, "東"),
            (11, "東0 東京"),
            (2, "東亜"),
            (8, "杲 東西"),
            (33, "杲"),
        ] {
            assert!(engine.add(id, text));
        }
        let engine = engine.finish().unwrap();
        assert_eq!(engine.search("東", 7).unwrap(), [21, 17, 4, 11, 2, 8]);
        assert_eq!(engine.search("東", 3).unwrap(), [21, 17, 4]);
        assert_eq!(engine.search("東 東0", 7).unwrap(), [11]);
        assert_eq!(engine.search("東京 東北", 7).unwrap(), [17]);
        assert!(engine.search("東 南", 7).unwrap().is_empty());
        assert!(
            engine
                .search(&format!("南 {}", "a".repeat(256)), 7)
                .is_none()
        );
    }

    #[test]
    fn full_results_and_top_docs_agree_across_postings_blocks() {
        let mut engine = Engine::new().unwrap();
        for id in (0..1100).rev() {
            let text = match id % 4 {
                0 => "relatorio relatorio anual",
                1 => "relatorio analise",
                2 => "relatorio anual revisado",
                _ => "relatorio mensal com analise",
            };
            assert!(engine.add(id, text));
        }
        let engine = engine.finish().unwrap();
        for query in ["relatorio", "rel an", "relatorio an", "relatorio anual"] {
            let all = engine.search(query, usize::MAX).unwrap();
            assert_eq!(all.len(), if query.ends_with("anual") { 550 } else { 1100 });
            assert_eq!(engine.search(query, 513).unwrap(), all[..513], "{query}");
        }
    }

    #[test]
    fn no_results_before_finishing_and_query_limits_are_preserved() {
        let mut engine = Engine::new().unwrap();
        assert!(engine.add(9, "lume"));
        assert!(engine.search("lume", 1).is_none());
        let engine = engine.finish().unwrap();
        assert_eq!(engine.search("lume", 1).unwrap(), [9]);
        assert!(
            engine
                .search(&"lume ".repeat(MAX_QUERY_TERMS + 1), 1)
                .is_none()
        );
        assert!(engine.search(&"é".repeat(MAX_WORD_BYTES / 2), 1).is_none());
    }
}
