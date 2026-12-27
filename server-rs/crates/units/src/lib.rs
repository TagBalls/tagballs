use proc_macro::{Delimiter, Group, Ident, Punct, Spacing, Span, TokenStream, TokenTree};

#[proc_macro_attribute]
pub fn units(attr: TokenStream, item: TokenStream) -> TokenStream {
    if !attr.is_empty() {
        return err("tb_units::units takes no arguments");
    }
    let mut toks: Vec<TokenTree> = item.into_iter().collect();
    let body = match toks.last() {
        Some(TokenTree::Group(g)) if g.delimiter() == Delimiter::Brace => g.clone(),
        _ => return err("tb_units::units goes on an impl block"),
    };
    if !toks.iter().any(|t| matches!(t, TokenTree::Ident(i) if i.to_string() == "impl")) {
        return err("tb_units::units goes on an impl block");
    }
    let mut unit: Option<String> = None;
    let mut g = Group::new(Delimiter::Brace, wrap_items(body.stream(), &mut unit));
    g.set_span(body.span());
    *toks.last_mut().unwrap() = TokenTree::Group(g);
    let mut out: TokenStream = toks.into_iter().collect();
    // the block's unit: a module of its own after the block, named after its first wrapped method. (`run` never
    // inlined: inlined into a caller in room.rs, it would bring the body's closure into room.rs's unit)
    if let Some(m) = unit {
        let t = format!("#[doc(hidden)] #[allow(non_snake_case, dead_code)] mod {m} {{ #[allow(dead_code)] #[inline(never)] pub(super) fn run<R, F: FnOnce() -> R>(f: F) -> R {{ f() }} }}");
        out.extend(t.parse::<TokenStream>().unwrap());
    }
    out
}

fn err(msg: &str) -> TokenStream {
    format!("compile_error!({msg:?});").parse().unwrap()
}

fn is_ident(t: &TokenTree, s: &str) -> bool {
    matches!(t, TokenTree::Ident(i) if i.to_string() == s)
}

fn is_punct(t: &TokenTree, c: char) -> bool {
    matches!(t, TokenTree::Punct(p) if p.as_char() == c)
}

/// the impl block's items, each method wrapped; `unit` gets the unit module's name
fn wrap_items(ts: TokenStream, unit: &mut Option<String>) -> TokenStream {
    let toks: Vec<TokenTree> = ts.into_iter().collect();
    let mut out: Vec<TokenTree> = Vec::new();
    let mut cur: Vec<TokenTree> = Vec::new();
    for t in toks {
        let ends = match &t {
            TokenTree::Punct(p) => p.as_char() == ';',
            // (a fn's body, or a macro call's braces; a const's `= { .. }` runs on to its `;`)
            TokenTree::Group(g) if g.delimiter() == Delimiter::Brace => {
                cur.iter().any(|x| is_ident(x, "fn")) || cur.last().is_some_and(|x| is_punct(x, '!'))
            }
            _ => false,
        };
        cur.push(t);
        if ends {
            let item = std::mem::take(&mut cur);
            match wrappable(&item) {
                Some(name) => {
                    let u = unit.get_or_insert_with(|| format!("__tb_unit_{name}"));
                    wrap(&mut out, item, u);
                }
                None => out.extend(item),
            }
        }
    }
    out.extend(cur);
    out.into_iter().collect()
}

/// a method this wraps: its name. Left as written: no body, `const`, `async`, `unsafe` or `extern`, `#[inline..]` or
/// `#[track_caller]`
fn wrappable(item: &[TokenTree]) -> Option<String> {
    let at_fn = item.iter().position(|t| is_ident(t, "fn"))?;
    match item.last() {
        Some(TokenTree::Group(b)) if b.delimiter() == Delimiter::Brace => {}
        _ => return None,
    }
    let head = &item[..at_fn];
    for (i, t) in head.iter().enumerate() {
        match t {
            TokenTree::Ident(id) if ["const", "async", "unsafe", "extern"].contains(&id.to_string().as_str()) => return None,
            TokenTree::Group(g) if g.delimiter() == Delimiter::Bracket && i > 0 && is_punct(&head[i - 1], '#') => {
                if let Some(TokenTree::Ident(a)) = g.stream().into_iter().next() {
                    if ["inline", "track_caller"].contains(&a.to_string().as_str()) {
                        return None;
                    }
                }
            }
            _ => {}
        }
    }
    match item.get(at_fn + 1) {
        Some(TokenTree::Ident(n)) => Some(n.to_string().trim_start_matches("r#").to_string()),
        _ => None,
    }
}

/// the method with its signature as written and the body `{ <unit>::run::<Ret, _>(move || { body }) }`
fn wrap(out: &mut Vec<TokenTree>, item: Vec<TokenTree>, unit: &str) {
    let at_fn = item.iter().position(|t| is_ident(t, "fn")).unwrap();
    let n = item.len() - 1;
    let TokenTree::Group(body) = &item[n] else { unreachable!() };
    // (the signature at the attribute's span too: its spans are in the wrapper's MIR (the parameters'), so a line
    // added above it would otherwise compile room.rs's unit again; the body keeps its own spans)
    let sig = respan(item[..n].iter().cloned().collect());
    // the return type, when written and nameable: the tokens after `->` up to `where` or the body
    let params = (at_fn..n).find(|&i| matches!(&item[i], TokenTree::Group(g) if g.delimiter() == Delimiter::Parenthesis));
    let arrow = params.is_some_and(|p| has_arrow(&item, p, n));
    let ret: Option<Vec<TokenTree>> = match params {
        Some(p) if arrow => Some(sig[p + 3..n].iter().take_while(|t| !is_ident(t, "where")).cloned().collect()),
        _ => None,
    };
    out.extend(sig.clone());
    let cs = Span::call_site();
    let mut inner: Vec<TokenTree> = Vec::new();
    inner.extend(format!("{unit}::run").parse::<TokenStream>().unwrap());
    let mut turbo: Vec<TokenTree> = vec![TokenTree::Punct(Punct::new(':', Spacing::Joint)), TokenTree::Punct(Punct::new(':', Spacing::Alone)), TokenTree::Punct(Punct::new('<', Spacing::Alone))];
    match ret {
        // (`impl Trait` can't be named in a turbofish: the closure's return type is then inferred from the method's)
        Some(r) if !r.iter().any(|t| is_ident(t, "impl")) => turbo.extend(r),
        Some(_) => turbo.push(TokenTree::Ident(Ident::new("_", cs))),
        None => turbo.push(TokenTree::Group(Group::new(Delimiter::Parenthesis, TokenStream::new()))),
    }
    turbo.push(TokenTree::Punct(Punct::new(',', Spacing::Alone)));
    turbo.push(TokenTree::Ident(Ident::new("_", cs)));
    turbo.push(TokenTree::Punct(Punct::new('>', Spacing::Alone)));
    inner.extend(turbo);
    let mut call: Vec<TokenTree> = vec![TokenTree::Ident(Ident::new("move", cs)), TokenTree::Punct(Punct::new('|', Spacing::Joint)), TokenTree::Punct(Punct::new('|', Spacing::Alone))];
    // (every span of the wrapper is the attribute's: a span over the body would change length with any edit inside it,
    // and incremental compares the wrapper's MIR with its spans, so room.rs's unit would be compiled again)
    call.push(TokenTree::Group(Group::new(Delimiter::Brace, body.stream())));
    inner.push(TokenTree::Group(Group::new(Delimiter::Parenthesis, call.into_iter().collect())));
    out.push(TokenTree::Group(Group::new(Delimiter::Brace, inner.into_iter().collect())));
}

fn has_arrow(item: &[TokenTree], p: usize, n: usize) -> bool {
    p + 2 < n && is_punct(&item[p + 1], '-') && is_punct(&item[p + 2], '>')
}

/// the tokens with every span the call site's (groups too, all the way down)
fn respan(ts: Vec<TokenTree>) -> Vec<TokenTree> {
    let cs = Span::call_site();
    ts.into_iter()
        .map(|t| match t {
            TokenTree::Group(g) => {
                let mut n = Group::new(g.delimiter(), respan(g.stream().into_iter().collect()).into_iter().collect());
                n.set_span(cs);
                TokenTree::Group(n)
            }
            mut t => {
                t.set_span(cs);
                t
            }
        })
        .collect()
}
