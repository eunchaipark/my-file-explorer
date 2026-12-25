//! HTML과 XML에서 글과 표만 꺼낸다. 확장자만 xls나 doc로 바꾼 파일을 볼 때 쓴다.
//!
//! 태그를 만나는 차례대로 훑기만 한다. 스크립트를 실행하거나 주소를 불러오지 않는다.

use super::sheets::{MOST_COLUMNS, MOST_ROWS};
use std::{borrow::Cow, ops::Range};

/// 표로 읽은 시트 하나. 줄마다 (열, 글)이 왼쪽부터 있다.
#[derive(Debug, Default, PartialEq)]
pub struct Sheet {
    pub name: String,
    pub rows: Vec<Vec<(u32, String)>>,
}

/// 글 사이의 태그 하나와, 그 뒤에 이어지는 글
pub struct Piece<'a> {
    /// 소문자로 바꾼 이름. 닫는 태그이면 `/`로 시작하고, 접두어(`ss:`)는 뺀다
    pub tag: String,
    pub attributes: &'a str,
    pub text: &'a str,
}

/// 소문자로 바꾸어도 자리가 달라지지 않게 영어만 바꾼다.
fn find(text: &str, wanted: &str, from: usize) -> Option<usize> {
    let (text, wanted) = (text.as_bytes(), wanted.as_bytes());
    (from..text.len().checked_sub(wanted.len())? + 1)
        .find(|at| text[*at..at + wanted.len()].eq_ignore_ascii_case(wanted))
}

pub fn pieces(text: &str) -> impl Iterator<Item = Piece<'_>> {
    let mut at = text.find('<').unwrap_or(text.len());
    std::iter::from_fn(move || {
        loop {
            let rest = text.get(at..)?.strip_prefix('<')?;
            if rest.starts_with("!--") {
                at = find(text, "-->", at).map_or(text.len(), |end| end + 3);
                at = text[at..].find('<').map_or(text.len(), |next| at + next);
                continue;
            }
            let end = end_of_tag(rest);
            let inside = rest[..end].trim_end_matches('/');
            let name_end = inside.find(|c: char| c.is_whitespace()).unwrap_or(inside.len());
            let (name, attributes) = inside.split_at(name_end);
            let slash = if name.starts_with('/') { "/" } else { "" };
            let name = name.trim_start_matches('/');
            let tag = format!("{slash}{}", name.rsplit(':').next().unwrap_or(name).to_ascii_lowercase());
            let from = (at + 1 + end + 1).min(text.len());
            // 이 안에는 `<`가 글로 들어 있을 수 있고, 화면에 보이는 글도 아니다.
            let hidden = matches!(tag.as_str(), "script" | "style") && !rest[..end].ends_with('/');
            at = if hidden {
                find(text, &format!("</{tag}"), from)
            } else {
                text[from..].find('<').map(|next| from + next)
            }
            .unwrap_or(text.len());
            return Some(Piece { tag, attributes, text: if hidden { "" } else { &text[from..at] } });
        }
    })
}

/// 따옴표 안의 `>`는 태그의 끝이 아니다. 따옴표가 한참 동안 닫히지 않으면 잘못 적은 것으로 보고 무시한다.
fn end_of_tag(rest: &str) -> usize {
    let mut quote = None;
    let mut before = b' ';
    for (at, byte) in rest.bytes().enumerate().take(1 << 16) {
        match (quote, byte) {
            (None, b'>') => return at,
            (None, b'"' | b'\'') if before == b'=' => quote = Some(byte),
            (Some(open), byte) if open == byte => quote = None,
            _ => {}
        }
        before = byte;
    }
    rest.find('>').unwrap_or(rest.len())
}

pub fn attribute<'a>(attributes: &'a str, name: &str) -> Option<&'a str> {
    let mut from = 0;
    while let Some(at) = find(attributes, name, from) {
        from = at + name.len();
        let before = attributes[..at].chars().next_back();
        let Some(value) = attributes[from..].trim_start().strip_prefix('=') else { continue };
        if before.is_some_and(|c| !c.is_whitespace() && c != ':') {
            continue;
        }
        let value = value.trim_start();
        let quote = value.chars().next().filter(|c| matches!(c, '"' | '\''));
        return Some(match quote {
            Some(quote) => value[1..].split(quote).next().unwrap_or_default(),
            None => value.split(char::is_whitespace).next().unwrap_or_default(),
        });
    }
    None
}

fn number(attributes: &str, name: &str) -> Option<u32> {
    attribute(attributes, name)?.trim().parse().ok()
}

fn letter(name: &str) -> Option<char> {
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        // 줄이면 안 되는 빈칸이지만, 칸을 비워 두려고 적은 것이 대부분이라 보통 빈칸으로 본다.
        "nbsp" => ' ',
        "middot" => '·',
        "hellip" => '…',
        "lsquo" => '‘',
        "rsquo" => '’',
        "ldquo" => '“',
        "rdquo" => '”',
        "ndash" => '–',
        "mdash" => '—',
        "copy" => '©',
        "reg" => '®',
        "times" => '×',
        "deg" => '°',
        "bull" => '•',
        "rarr" => '→',
        "larr" => '←',
        _ => {
            let code = name.strip_prefix('#')?;
            let code = match code.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16),
                None => code.parse(),
            };
            char::from_u32(code.ok()?).filter(|c| *c != '\0')?
        }
    })
}

/// `&amp;`처럼 적은 글자를 되돌린다.
pub fn unescape(text: &str) -> Cow<'_, str> {
    if !text.contains('&') {
        return text.into();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at + 1..];
        let end = rest.bytes().take(12).position(|b| b == b';');
        match end.and_then(|end| letter(&rest[..end]).map(|letter| (letter, end))) {
            Some((letter, end)) => {
                out.push(letter);
                rest = &rest[end + 1..];
            }
            None => out.push('&'),
        }
    }
    out.push_str(rest);
    out.into()
}

/// 이어지는 빈칸을 한 칸으로 줄여 붙인다. HTML에서는 줄을 바꾸어 적어도 줄이 바뀌지 않는다.
fn add_words(out: &mut String, text: &str) {
    for (i, part) in unescape(text).split([' ', '\t', '\r', '\n']).enumerate() {
        if i > 0 && !out.is_empty() && !out.ends_with([' ', '\n', '\t']) {
            out.push(' ');
        }
        out.push_str(part);
    }
}

/// 표가 들어 있는 HTML이나, 엑셀 2003이 적은 XML이면 시트로 읽는다. 둘 다 아니면 `None`
pub fn sheets(text: &str) -> Option<Vec<Sheet>> {
    let start = &text[..floor(text, 4096)];
    if find(start, "urn:schemas-microsoft-com:office:spreadsheet", 0).is_some() && find(start, "<html", 0).is_none() {
        return Some(from_xml(text)).filter(|sheets| !sheets.is_empty());
    }
    find(text, "<table", 0).map(|_| vec![from_html(text)])
}

fn floor(text: &str, at: usize) -> usize {
    (0..=at.min(text.len())).rev().find(|at| text.is_char_boundary(*at)).unwrap_or(0)
}

/// 표가 여럿이면 엑셀처럼 한 시트에 위에서부터 이어 놓는다.
fn from_html(text: &str) -> Sheet {
    let mut sheet = Sheet::default();
    // 위 칸이 아래로 이어져 이 줄에서 비켜야 하는 열과, 앞으로 남은 줄 수
    let mut taken: Vec<(Range<u32>, u32)> = Vec::new();
    let mut column = 0;
    let mut cell: Option<(u32, String)> = None;
    let mut named = false;
    // 닫지 않고 끝난 칸도 담는다.
    let end = Piece { tag: "/table".into(), attributes: "", text: "" };
    for Piece { tag, attributes, text } in pieces(text).chain([end]) {
        let ends = matches!(tag.as_str(), "td" | "th" | "/td" | "/th" | "tr" | "/tr" | "table" | "/table");
        if ends {
            if let (Some((at, words)), Some(row)) = (cell.take(), sheet.rows.last_mut()) {
                let words = words.trim();
                if !words.is_empty() {
                    row.push((at, words.to_string()));
                }
            }
        }
        match tag.as_str() {
            "tr" => {
                if sheet.rows.len() >= MOST_ROWS as usize {
                    break;
                }
                taken.retain_mut(|(_, left)| {
                    *left -= 1;
                    *left > 0
                });
                sheet.rows.push(Vec::new());
                column = 0;
            }
            "td" | "th" => {
                if sheet.rows.is_empty() {
                    sheet.rows.push(Vec::new());
                }
                while let Some((columns, _)) = taken.iter().find(|(columns, _)| columns.contains(&column)) {
                    column = columns.end;
                }
                if column >= MOST_COLUMNS {
                    continue;
                }
                let wide = number(attributes, "colspan").unwrap_or(1).clamp(1, MOST_COLUMNS);
                let high = number(attributes, "rowspan").unwrap_or(1).clamp(1, MOST_ROWS);
                if high > 1 {
                    // 지금 줄을 지나면서 하나 줄어든다.
                    taken.push((column..column + wide, high));
                }
                cell = Some((column, String::new()));
                column += wide;
            }
            "table" => taken.clear(),
            "br" | "/p" | "/div" | "/li" => {
                if let Some((_, words)) = &mut cell {
                    words.push('\n');
                }
            }
            "name" if !named => {
                named = true;
                sheet.name = unescape(text).trim().to_string();
            }
            _ => {}
        }
        if let Some((_, words)) = &mut cell {
            add_words(words, text);
        }
    }
    sheet
}

fn from_xml(text: &str) -> Vec<Sheet> {
    let mut sheets: Vec<Sheet> = Vec::new();
    let (mut column, mut next) = (0, 0);
    let mut words: Option<String> = None;
    let mut in_comment = false;
    let mut is_date = false;
    for Piece { tag, attributes, text } in pieces(text) {
        match tag.as_str() {
            "worksheet" => {
                let name = unescape(attribute(attributes, "name").unwrap_or_default()).into_owned();
                sheets.push(Sheet { name, rows: Vec::new() });
            }
            "row" => {
                let Some(Sheet { rows, .. }) = sheets.last_mut() else { continue };
                // 비어 있는 줄은 적지 않고 다음 줄에 번호를 적는다.
                let at = number(attributes, "index").map_or(rows.len(), |index| (index.max(1) - 1) as usize);
                if at >= MOST_ROWS as usize {
                    break;
                }
                rows.resize_with(at.max(rows.len()) + 1, Vec::new);
                next = 0;
            }
            "cell" => {
                column = number(attributes, "index").map_or(next, |index| (index.max(1) - 1).max(next));
                next = column.saturating_add(number(attributes, "mergeacross").unwrap_or(0)).saturating_add(1);
            }
            "comment" => in_comment = true,
            "/comment" => in_comment = false,
            "data" if !in_comment => {
                is_date = attribute(attributes, "type") == Some("DateTime");
                words = Some(String::new());
            }
            "/data" => {
                let row = sheets.last_mut().and_then(|sheet| sheet.rows.last_mut());
                let (Some(mut words), Some(row)) = (words.take(), row) else { continue };
                if is_date {
                    words =
                        words.replacen('T', " ", 1).trim_end_matches(".000").trim_end_matches(" 00:00:00").to_string();
                }
                if !words.is_empty() && column < MOST_COLUMNS {
                    row.push((column, words));
                }
            }
            _ => {}
        }
        if let Some(words) = &mut words {
            words.push_str(&unescape(text));
        }
    }
    sheets
}

/// 글로 된 파일이 HTML인지
pub fn is_page(text: &str) -> bool {
    let start = &text[..floor(text, 4096)];
    ["<html", "<body", "<!doctype html", "<table", "<p>"].iter().any(|tag| find(start, tag, 0).is_some())
}

/// 화면에 보이는 글을 줄마다. 스크립트와 주석은 빠진다.
pub fn lines(text: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut shown = true;
    for Piece { tag, text, .. } in pieces(text) {
        match tag.as_str() {
            "head" | "xml" => shown = false,
            "/head" | "/xml" | "body" => shown = true,
            "p" | "/p" | "div" | "/div" | "br" | "tr" | "/tr" | "li" | "/li" | "h1" | "h2" | "h3" | "h4" | "h5"
            | "h6" | "/h1" | "/h2" | "/h3" | "/h4" | "/h5" | "/h6" | "table" | "/table" | "hr" => {
                if out.last().is_some_and(|line| !line.trim().is_empty()) {
                    out.push(String::new());
                }
            }
            "/td" | "/th" => out.last_mut().unwrap().push('\t'),
            _ => {}
        }
        if shown {
            add_words(out.last_mut().unwrap(), text);
        }
    }
    out.into_iter().map(|line| line.trim().to_string()).filter(|line| !line.is_empty()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(cells: &[(u32, &str)]) -> Vec<(u32, String)> {
        cells.iter().map(|(column, text)| (*column, text.to_string())).collect()
    }

    #[test]
    fn a_web_page_saved_as_xls_keeps_its_cells_in_place() {
        let page = r#"<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style>td > b { color: red }</style>
            <!--[if gte mso 9]><xml><x:Name>숨은 것</x:Name></xml><![endif]--></head><body>
            <table border=1><tr><th rowspan="2">지점</th><th colspan=2>매출 &amp; 비용</th></tr>
            <TR><TD>1월</TD><td title="a > b">2월
              까지</td></tr>
            <tr><td>서울<br>본점</td><td style='mso-number-format:"\@"'>0012</td><td>&nbsp;</td></tr></table>
            <script>document.write("<table><tr><td>실행하지 않는다</td></tr></table>")</script>
            <table><tr><td></td><td>합계&#58; 3</td></tr></table></body></html>"#;
        let sheets = sheets(page).unwrap();
        assert_eq!(sheets.len(), 1);
        assert_eq!(
            sheets[0].rows,
            [
                row(&[(0, "지점"), (1, "매출 & 비용")]),
                row(&[(1, "1월"), (2, "2월 까지")]),
                row(&[(0, "서울\n본점"), (1, "0012")]),
                row(&[(1, "합계: 3")]),
            ]
        );
    }

    #[test]
    fn a_workbook_written_as_xml_has_all_its_sheets() {
        let book = r#"<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>
            <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
            <Worksheet ss:Name="1월 &lt;서울&gt;"><Table><Row><Cell ss:StyleID="s1"/><Cell><Data ss:Type="String">이름</Data>
              <Comment><ss:Data>메모</ss:Data></Comment></Cell><Cell ss:Index="5"><Data ss:Type="Number">12.5</Data></Cell></Row>
            <Row ss:Index="3"><Cell ss:MergeAcross="2"><ss:Data ss:Type="String"><B>굵은</B><Font> 글</Font>&#10;둘째 줄</ss:Data></Cell>
              <Cell><Data ss:Type="DateTime">2026-03-01T00:00:00.000</Data></Cell></Row></Table></Worksheet>
            <Worksheet ss:Name="빈 시트"/></Workbook>"#;
        let sheets = sheets(book).unwrap();
        assert_eq!(sheets.iter().map(|sheet| sheet.name.as_str()).collect::<Vec<_>>(), ["1월 <서울>", "빈 시트"]);
        assert_eq!(
            sheets[0].rows,
            [row(&[(1, "이름"), (4, "12.5")]), vec![], row(&[(0, "굵은 글\n둘째 줄"), (3, "2026-03-01")])]
        );
        assert!(sheets[1].rows.is_empty());
    }

    #[test]
    fn broken_markup_ends_without_losing_what_was_read() {
        for page in
            ["<table><tr><td>가<td>나", "<table><tr><td class=\"안 닫힘>가</td><td>나</td>", "<table <tr><td>가</td"]
        {
            assert!(sheets(page).is_some(), "{page}");
        }
        assert_eq!(sheets("<table><tr><td>가<td>나").unwrap()[0].rows, [row(&[(0, "가"), (1, "나")])]);
        assert_eq!(sheets("이름\t전화\n"), None);
        assert_eq!(unescape("A&B &amp;lt; &#xAC00;&#0; &nothing; &"), "A&B &lt; 가&#0; &nothing; &");
    }

    #[test]
    fn only_words_on_the_page_become_lines() {
        let page = "<html><head><title>제목</title><style>p{}</style></head><body><p>첫  문단\n이어짐</p><!-- 주석 --><div>둘째<br>셋째</div>\
            <table><tr><td>가</td><td>나</td></tr></table></body></html>";
        assert_eq!(lines(page), ["첫 문단 이어짐", "둘째", "셋째", "가\t나"]);
    }
}
