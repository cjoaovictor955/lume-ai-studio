use crate::history::{Filter, History};
use gpui::{
    App, Bounds, Context, FocusHandle, KeyDownEvent, ScrollStrategy, TitlebarOptions,
    UniformListScrollHandle, Window, WindowBounds, WindowOptions, div, prelude::*, px, rgb, size,
    uniform_list,
};
use std::{cell::Cell, rc::Rc};

const INK: u32 = 0xf3f4f6;
const MUTED: u32 = 0x989da7;
const ACCENT: u32 = 0xabc8ff;

struct Switcher {
    list: History,
    focus: FocusHandle,
    scroll: UniformListScrollHandle,
    result: Rc<Cell<i32>>,
}

impl Switcher {
    fn search_messages(&self, cx: &mut Context<Self>) {
        // The parent opens the shared full-text search. Only titles belong here.
        self.result.set(crate::SEARCH_MESSAGES);
        cx.quit();
    }

    fn choose(&self, at: usize, cx: &mut Context<Self>) {
        if let Some(index) = self.list.visible.get(at) {
            self.result.set(crate::PICKED + *index as i32);
            cx.quit();
        }
    }

    fn navigate(&mut self, cx: &mut Context<Self>) {
        if !self.list.visible.is_empty() {
            self.scroll
                .scroll_to_item(self.list.selected, ScrollStrategy::Nearest);
        }
        cx.notify();
    }

    fn on_key(&mut self, event: &KeyDownEvent, _: &mut Window, cx: &mut Context<Self>) {
        let key = &event.keystroke;
        match key.key.as_str() {
            "k" if key.modifiers.control
                && !key.modifiers.shift
                && !key.modifiers.alt
                && !key.modifiers.platform =>
            {
                self.search_messages(cx);
                return;
            }
            "escape" => {
                cx.quit();
                return;
            }
            "enter" => {
                self.choose(self.list.selected, cx);
                return;
            }
            "up" => self.list.step(-1),
            "down" => self.list.step(1),
            "home" => self.list.selected = 0,
            "end" => self.list.selected = self.list.visible.len().saturating_sub(1),
            "tab" => {
                let tab = self.list.filter as usize;
                self.list
                    .refresh(Filter::ALL[(tab + if key.modifiers.shift { 2 } else { 1 }) % 3]);
            }
            "backspace" => {
                if key.modifiers.control {
                    self.list.query.clear()
                } else {
                    self.list.query.pop();
                }
                self.list.refresh(self.list.filter);
            }
            _ => {
                let Some(ch) = key.key_char.as_deref() else {
                    return;
                };
                if ch.chars().any(char::is_control) || self.list.query.len() + ch.len() > 300 {
                    return;
                }
                self.list.query.push_str(ch);
                self.list.refresh(self.list.filter);
            }
        }
        self.navigate(cx)
    }
}

impl Render for Switcher {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let list = &self.list;
        let prompt = list.t(["Buscar por título", "Find by title", "Buscar por título"]);
        let search = list.t([
            "Buscar no conteúdo  ·  Ctrl + K",
            "Search message text  ·  Ctrl + K",
            "Buscar en el contenido  ·  Ctrl + K",
        ]);
        let empty = list.t([
            "Nenhuma conversa encontrada",
            "No matches",
            "Sin resultados",
        ]);
        let labels = [
            list.t(["Recentes", "Recent", "Recientes"]),
            list.t(["Favoritos", "Starred", "Favoritos"]),
            list.t(["Ramificações", "Branches", "Ramas"]),
        ];
        let hint = list.t([
            "↑ ↓   Navegar      Tab   Filtro      Enter   Abrir      Esc   Sair",
            "↑ ↓   Navigate      Tab   Filter      Enter   Open      Esc   Close",
            "↑ ↓   Navegar      Tab   Filtro      Enter   Abrir      Esc   Salir",
        ]);
        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(rgb(0x0b0c0e))
            .text_color(rgb(INK))
            .text_size(px(14.))
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::on_key))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_3()
                    .px_5()
                    .py_4()
                    .child(div().text_color(rgb(ACCENT)).child("⌕"))
                    .child(
                        div()
                            .flex_1()
                            .truncate()
                            .text_size(px(17.))
                            .when(list.query.is_empty(), |d| d.text_color(rgb(MUTED)))
                            .child(if list.query.is_empty() {
                                prompt.to_owned()
                            } else {
                                list.query.clone()
                            }),
                    )
                    .child(
                        div()
                            .text_color(rgb(MUTED))
                            .child(list.visible.len().to_string()),
                    ),
            )
            .child(div().flex().gap_2().px_4().pb_3().children(
                Filter::ALL.into_iter().enumerate().map(|(i, filter)| {
                    div()
                        .id(("tab", i))
                        .rounded_full()
                        .cursor_pointer()
                        .px_3()
                        .py_1()
                        .text_size(px(13.))
                        .text_color(rgb(MUTED))
                        .when(list.filter == filter, |d| {
                            d.bg(rgb(0x23314a)).text_color(rgb(ACCENT))
                        })
                        .hover(|d| d.bg(rgb(0x2b3040)).text_color(rgb(INK)))
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.list.refresh(filter);
                            this.navigate(cx);
                        }))
                        .child(labels[i])
                }),
            ))
            .child(div().h(px(1.)).bg(rgb(0x292b30)))
            .when(list.visible.is_empty(), |d| {
                d.child(
                    div()
                        .flex_1()
                        .flex()
                        .items_center()
                        .justify_center()
                        .text_color(rgb(MUTED))
                        .child(empty),
                )
            })
            .when(!list.visible.is_empty(), |d| {
                d.child(
                    uniform_list(
                        "history",
                        list.visible.len(),
                        cx.processor(|this, range: std::ops::Range<usize>, _, cx| {
                            let state = &this.list;
                            let draft = state.t(["Rascunho", "Draft", "Borrador"]);
                            let active = state.t(["Atual", "Current", "Actual"]);
                            range
                                .map(|at| {
                                    let row = &state.rows[state.visible[at]];
                                    let title = row.title.replace(['\n', '\r', '\t'], " ");
                                    div()
                                        .id(("chat", at))
                                        .h(px(44.))
                                        .px_3()
                                        .flex()
                                        .items_center()
                                        .rounded_lg()
                                        .cursor_pointer()
                                        .gap_3()
                                        .when(at == state.selected, |d| d.bg(rgb(0x1e232d)))
                                        .hover(|d| d.bg(rgb(0x292d35)))
                                        .child(
                                            div()
                                                .w(px(32.))
                                                .text_color(rgb(if row.starred {
                                                    0xe9c37a
                                                } else {
                                                    MUTED
                                                }))
                                                .child(if row.starred && row.branch {
                                                    "★ ↳"
                                                } else if row.starred {
                                                    "★"
                                                } else if row.branch {
                                                    "↳"
                                                } else {
                                                    "·"
                                                }),
                                        )
                                        .child(div().flex_1().truncate().child(title))
                                        .when(row.draft, |d| {
                                            d.child(
                                                div()
                                                    .text_size(px(12.))
                                                    .text_color(rgb(MUTED))
                                                    .child(draft),
                                            )
                                        })
                                        .when(row.active, |d| {
                                            d.child(
                                                div()
                                                    .text_size(px(12.))
                                                    .text_color(rgb(ACCENT))
                                                    .child(active),
                                            )
                                        })
                                        .on_click(
                                            cx.listener(move |this, _, _, cx| this.choose(at, cx)),
                                        )
                                })
                                .collect()
                        }),
                    )
                    .track_scroll(&self.scroll)
                    .flex_1()
                    .mx_2()
                    .my_2(),
                )
            })
            .child(
                div()
                    .id("search-messages")
                    .cursor_pointer()
                    .px_5()
                    .py_2()
                    .text_color(rgb(ACCENT))
                    .hover(|d| d.bg(rgb(0x292d35)))
                    .on_click(cx.listener(|this, _, _, cx| this.search_messages(cx)))
                    .child(search),
            )
            .child(
                div()
                    .border_t_1()
                    .border_color(rgb(0x292b30))
                    .px_5()
                    .py_3()
                    .text_color(rgb(MUTED))
                    .text_size(px(12.))
                    .truncate()
                    .child(hint),
            )
    }
}

pub fn run(list: History, test: bool) -> i32 {
    let result = Rc::new(Cell::new(1));
    let status = result.clone();
    gpui_platform::application().run(move |cx: &mut App| {
        cx.on_window_closed(|cx, _| cx.quit()).detach();
        let bounds = Bounds::centered(None, size(px(590.), px(538.)), cx);
        let caption = list.t([
            "Lume   ·   Conversas",
            "Lume   ·   Chats",
            "Lume   ·   Conversaciones",
        ]);
        let opened = cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                window_min_size: Some(size(px(380.), px(300.))),
                titlebar: Some(TitlebarOptions {
                    title: Some(caption.into()),
                    ..Default::default()
                }),
                focus: !test,
                show: !test,
                ..Default::default()
            },
            move |window, cx| {
                cx.new(|cx| {
                    let focus = cx.focus_handle();
                    focus.focus(window, cx);
                    let scroll = UniformListScrollHandle::new();
                    scroll.scroll_to_item(list.selected, ScrollStrategy::Center);
                    if !test {
                        cx.observe_window_activation(window, |_, win, cx| {
                            if !win.is_window_active() {
                                cx.quit()
                            }
                        })
                        .detach();
                    }
                    Switcher {
                        list,
                        focus,
                        scroll,
                        result: status,
                    }
                })
            },
        );
        cx.spawn(async move |cx| {
            let outcome = opened.await;
            cx.update(move |cx| {
                if let Ok(handle) = outcome {
                    if test {
                        // Exercise focus, list updates and keyboard handlers through
                        // GPUI itself, without presenting a window or sending OS keys.
                        let _ = cx.update_window(handle.into(), |_, window, cx| {
                            for name in ["tab", "tab", "r", "e", "v", "enter"] {
                                if let Ok(key) = gpui::Keystroke::parse(name) {
                                    window.dispatch_keystroke(key, cx);
                                }
                            }
                        });
                        cx.quit();
                    } else {
                        let _ = handle.update(cx, |v, _, _| v.result.set(0));
                        cx.activate(true);
                    }
                } else {
                    cx.quit()
                }
            });
        })
        .detach();
    });
    result.get()
}
