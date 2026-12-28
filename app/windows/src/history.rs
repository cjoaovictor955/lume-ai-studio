use serde::Deserialize;
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

pub const MAX_ROWS: usize = 20_000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Row {
    pub title: String,
    pub active: bool,
    pub starred: bool,
    pub branch: bool,
    pub draft: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub language: String,
    pub rows: Vec<Row>,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Filter {
    All,
    Stars,
    Branches,
}

impl Filter {
    pub const ALL: [Self; 3] = [Self::All, Self::Stars, Self::Branches];
}

pub struct History {
    pub rows: Vec<Row>,
    keys: Vec<String>,
    pub visible: Vec<usize>,
    pub selected: usize,
    pub query: String,
    previous_query: String,
    pub filter: Filter,
    pub lang: usize,
}

fn fold(text: &str) -> String {
    text.to_lowercase()
        .nfd()
        .filter(|c| !is_combining_mark(*c))
        .collect()
}

impl History {
    pub fn new(request: Request) -> Option<Self> {
        let mut rows = request.rows;
        if rows.is_empty()
            || rows.len() > MAX_ROWS
            || rows.iter().any(|r| r.title.encode_utf16().count() > 160)
        {
            return None;
        }
        let lang = match request.language.as_str() {
            "en" => 1,
            "es" => 2,
            _ => 0,
        };
        // Draft text and filenames are deliberately omitted by the WebView.
        // Index the same placeholder QuickSwitch displays on the other clients.
        for row in &mut rows {
            if row.title.trim().is_empty() {
                row.title = ["Nova conversa", "New chat", "Nueva conversación"][lang].into();
            }
        }
        let selected = rows.iter().position(|r| r.active).unwrap_or(0);
        let keys = rows.iter().map(|r| fold(&r.title)).collect();
        Some(Self {
            visible: (0..rows.len()).collect(),
            rows,
            keys,
            selected,
            query: String::new(),
            previous_query: String::new(),
            filter: Filter::All,
            lang,
        })
    }

    pub fn refresh(&mut self, filter: Filter) {
        self.selected = 0;
        let query = fold(&self.query);
        // Narrowing a folded query cannot introduce matches. Backspace, a
        // broader filter or changing the search term must restore all rows.
        let refine = (self.filter == Filter::All || self.filter == filter)
            && query.starts_with(&self.previous_query);
        let words: Vec<_> = query.split_whitespace().collect();
        let matches = |&i: &usize| {
            let row = &self.rows[i];
            (filter != Filter::Stars || row.starred)
                && (filter != Filter::Branches || row.branch)
                && words.iter().all(|word| self.keys[i].contains(word))
        };
        if refine {
            self.visible.retain(matches);
        } else {
            self.visible.clear();
            self.visible.extend((0..self.rows.len()).filter(matches));
        }
        self.filter = filter;
        self.previous_query = query;
    }

    pub fn step(&mut self, delta: isize) {
        self.selected = self
            .selected
            .saturating_add_signed(delta)
            .min(self.visible.len().saturating_sub(1));
    }

    pub fn t(&self, labels: [&'static str; 3]) -> &'static str {
        labels[self.lang]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_titles_match_the_localized_new_chat_label() {
        for (language, label, query) in [
            ("pt", "Nova conversa", "conversa nova"),
            ("en", "New chat", "new chat"),
            ("es", "Nueva conversación", "conversacion"),
        ] {
            let mut list = History::new(Request {
                language: language.into(),
                rows: vec![Row {
                    title: String::new(),
                    active: true,
                    draft: true,
                    starred: false,
                    branch: false,
                }],
            })
            .unwrap();
            list.query = query.into();
            list.refresh(Filter::All);
            assert_eq!(list.visible, [0], "{language}");
            assert_eq!(list.rows[0].title, label);
        }
    }

    #[test]
    fn large_history_preserves_original_positions() {
        let rows = (0..MAX_ROWS)
            .map(|i| Row {
                title: format!("Reunião da equipe {i}"),
                active: i == 5000,
                starred: i % 2 == 1,
                branch: i == 87,
                draft: false,
            })
            .collect();
        let mut list = History::new(Request {
            language: "pt".into(),
            rows,
        })
        .unwrap();
        assert_eq!(list.selected, 5000);
        list.query = "19999 REUNIAO".into();
        list.refresh(Filter::Stars);
        assert_eq!(list.visible, [19999]);
        list.refresh(Filter::Branches);
        assert!(list.visible.is_empty());
        list.query.clear();
        list.refresh(Filter::Branches);
        list.step(500);
        assert_eq!(list.visible[list.selected], 87);
        list.refresh(Filter::All);
        list.step(-100);
        assert_eq!(list.selected, 0);
    }
    #[test]
    fn typing_backspacing_and_changing_filters_match_a_fresh_search() {
        let new_list = || {
            let rows = ["Ação geral", "Reunião", "Ação de março", "Ação", "東京"]
                .iter()
                .enumerate()
                .map(|(i, title)| Row {
                    title: title.to_string(),
                    starred: i == 2,
                    branch: i == 0,
                    draft: false,
                    active: false,
                })
                .collect();
            History::new(Request {
                language: "pt".into(),
                rows,
            })
            .unwrap()
        };
        let mut list = new_list();
        for (term, filter) in [
            ("ac", Filter::All),
            ("ação", Filter::Stars),
            ("acao g", Filter::Branches),
            ("ação", Filter::All),
            ("ação z", Filter::All),
            ("ação", Filter::Stars),
            ("東", Filter::All),
            ("", Filter::All),
        ] {
            let mut reference = new_list();
            reference.query = term.into();
            reference.refresh(filter);
            list.query = term.into();
            list.refresh(filter);
            assert_eq!(list.visible, reference.visible);
        }
    }
    #[test]
    fn rejects_content_outside_the_switcher_contract() {
        assert!(
            serde_json::from_str::<Request>(r#"{"language":"pt","rows":[],"turns":[]}"#).is_err()
        );
        assert!(
            History::new(Request {
                language: "pt".into(),
                rows: vec![]
            })
            .is_none()
        );
        let row = Row {
            title: "🪴".repeat(81),
            active: false,
            starred: false,
            branch: false,
            draft: false,
        };
        assert!(
            History::new(Request {
                language: "pt".into(),
                rows: vec![row]
            })
            .is_none()
        );
    }
}
