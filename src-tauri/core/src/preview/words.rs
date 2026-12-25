//! 문서에서 글만 꺼낸다. 화면의 엔진이 모양을 그리지 못한 워드와 파워포인트 문서를 볼 때 쓴다.
//!
//! 글꼴, 그림, 자리는 버리고 문단과 표의 차례만 지킨다. 필드 코드처럼 문서에서 보이지 않는 글은 뺀다.

use super::{markup, text};
use crate::{
    error::{AppError, At, ErrorCode, Result},
    model::WordsPart,
};
use cfb::CompoundFile;
use encoding_rs::{UTF_16LE, WINDOWS_1252};
use std::{
    collections::{BTreeMap, HashMap},
    fs::File,
    io::{BufReader, Read},
    path::Path,
};
use zip::ZipArchive;

/// 압축을 풀었을 때 이보다 큰 부분은 읽지 않는다.
const MOST_BYTES: u64 = 256 << 20;

type Parts = Result<Vec<WordsPart>>;

pub fn read(path: &Path) -> Parts {
    let mut start = Vec::new();
    File::open(path).at(path)?.take(512).read_to_end(&mut start).at(path)?;
    let found = match &start[..] {
        [b'P', b'K', 3, 4, ..] => {
            let zip = ZipArchive::new(BufReader::new(File::open(path).at(path)?));
            zip.ok().and_then(|mut zip| from_zip(&mut zip)).map(Ok)
        }
        [0xD0, 0xCF, 0x11, 0xE0, ..] => {
            let mut file = cfb::open(path).at(path)?;
            if file.exists("EncryptedPackage") {
                Some(Err(locked()))
            } else if file.exists("PowerPoint Document") {
                from_ppt(&mut file)
            } else if file.exists("WordDocument") {
                from_doc(&mut file)
            } else {
                Some(Err(unknown()))
            }
        }
        start if start.starts_with(b"{\\rtf") || start.starts_with(b"MIME-Version") => Some(Err(unknown())),
        _ => {
            let text = text::whole(path)?;
            let page = markup::is_page(&text);
            let lines = if page { markup::lines(&text) } else { text.lines().map(str::to_string).collect() };
            Some(Ok(vec![WordsPart { title: None, lines }]))
        }
    };
    found.unwrap_or_else(|| Err(AppError::other("문서의 글을 읽을 수 없습니다"))).at(path)
}

fn locked() -> AppError {
    AppError::new(ErrorCode::Locked, "암호가 걸린 문서입니다")
}

fn unknown() -> AppError {
    AppError::unsupported("모르는 형식입니다")
}

fn named(title: impl Into<String>, lines: Vec<String>) -> WordsPart {
    WordsPart { title: Some(title.into()), lines }
}

// ── docx와 pptx ───────────────────────────────────────────────

type Zip = ZipArchive<BufReader<File>>;

fn part(zip: &mut Zip, name: &str) -> Option<String> {
    let mut bytes = Vec::new();
    zip.by_name(name).ok()?.take(MOST_BYTES).read_to_end(&mut bytes).ok()?;
    let (text, _, _) = encoding_rs::UTF_8.decode(&bytes);
    Some(text.into_owned())
}

/// 다른 부분을 가리키는 표. (번호, 종류, 자리)
fn related(zip: &mut Zip, of: &str) -> Vec<(String, String, String)> {
    let (folder, name) = of.rsplit_once('/').unwrap_or(("", of));
    let slash = if folder.is_empty() { "" } else { "/" };
    let Some(list) = part(zip, &format!("{folder}{slash}_rels/{name}.rels")) else { return Vec::new() };
    let get =
        |attributes: &str, name| markup::unescape(markup::attribute(attributes, name).unwrap_or_default()).into_owned();
    markup::pieces(&list)
        .filter(|piece| piece.tag == "relationship")
        .map(|piece| {
            let target = get(piece.attributes, "Target");
            let full = target.strip_prefix('/').map(str::to_string).unwrap_or(format!("{folder}{slash}{target}"));
            (get(piece.attributes, "Id"), get(piece.attributes, "Type"), full)
        })
        .collect()
}

fn from_zip(zip: &mut Zip) -> Option<Vec<WordsPart>> {
    let main = related(zip, "").into_iter().find(|(_, kind, _)| kind.ends_with("/officeDocument"));
    let known = ["word/document.xml", "ppt/presentation.xml"];
    let main = match main {
        Some((_, _, main)) if zip.index_for_name(&main).is_some() => main,
        _ => known.into_iter().find(|name| zip.index_for_name(name).is_some())?.to_string(),
    };
    let text = part(zip, &main)?;
    let links = related(zip, &main);
    if !markup::pieces(&text).take(20).any(|piece| piece.tag == "presentation") {
        let mut parts = vec![WordsPart { title: None, lines: paragraphs(&text) }];
        for (kind, title) in [("/footnotes", "각주"), ("/endnotes", "미주")] {
            let notes = links.iter().find(|(_, found, _)| found.ends_with(kind));
            let lines =
                notes.and_then(|(_, _, name)| part(zip, name)).map(|text| paragraphs(&text)).unwrap_or_default();
            if !lines.is_empty() {
                parts.push(named(title, lines));
            }
        }
        return Some(parts);
    }
    let slides: Vec<String> = markup::pieces(&text)
        .filter(|piece| piece.tag == "sldid")
        .filter_map(|piece| {
            let id = markup::attribute(piece.attributes, "r:id")?;
            links.iter().find(|(known, _, _)| known == id).map(|(_, _, name)| name.clone())
        })
        .collect();
    Some(
        (1..)
            .zip(slides)
            .map(|(at, name)| slide(at, part(zip, &name).map(|text| paragraphs(&text)).unwrap_or_default()))
            .collect(),
    )
}

fn slide(at: usize, lines: Vec<String>) -> WordsPart {
    named(format!("슬라이드 {at}"), lines)
}

/// 문단마다 한 줄. 표는 한 줄이 한 줄이 되고, 칸은 탭으로 나눈다.
fn paragraphs(xml: &str) -> Vec<String> {
    let mut lines = Lines::default();
    // 표 안의 표까지 몇 겹인지
    let (mut tables, mut old) = (0usize, 0usize);
    for piece in markup::pieces(xml) {
        match piece.tag.as_str() {
            // 새 모양을 모르는 프로그램에게 주는, 같은 글이 한 번 더 들어 있다.
            "fallback" => old += 1,
            "/fallback" => old = old.saturating_sub(1),
            _ if old > 0 => {}
            "t" => lines.now.push_str(&markup::unescape(piece.text)),
            // 탭을 멈출 자리를 정한 것이 아니라, 누른 탭
            "tab" if markup::attribute(piece.attributes, "val").is_none() => lines.now.push('\t'),
            "br" | "cr" if markup::attribute(piece.attributes, "type").is_none() => lines.now.push('\n'),
            "nobreakhyphen" => lines.now.push('-'),
            "tbl" => tables += 1,
            "/tbl" => tables = tables.saturating_sub(1),
            "/p" if tables == 0 => lines.end(),
            "/p" => lines.now.push(' '),
            "/tc" => lines.end_cell(),
            "/tr" => lines.end(),
            _ => {}
        }
    }
    lines.end();
    lines.all
}

/// 글이 있는 줄만 모은다.
#[derive(Default)]
struct Lines {
    all: Vec<String>,
    now: String,
}

impl Lines {
    fn end_cell(&mut self) {
        self.now.truncate(self.now.trim_end_matches(' ').len());
        self.now.push('\t');
    }

    fn end(&mut self) {
        let line = std::mem::take(&mut self.now);
        let line = line.trim_end();
        if !line.is_empty() {
            self.all.push(line.to_string());
        }
    }
}

// ── 옛 형식 ───────────────────────────────────────────────────

fn stream(file: &mut CompoundFile<File>, name: &str) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    file.open_stream(name).ok()?.read_to_end(&mut bytes).ok()?;
    Some(bytes)
}

fn short(bytes: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(bytes.get(at..at + 2)?.try_into().ok()?))
}

fn long(bytes: &[u8], at: usize) -> Option<usize> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?) as usize)
}

/// 워드 97부터의 doc. 글이 여러 조각으로 나뉘어 있고, 조각의 차례는 따로 적혀 있다.
fn from_doc(file: &mut CompoundFile<File>) -> Option<Parts> {
    let main = stream(file, "WordDocument")?;
    let flags = short(&main, 0x0A)?;
    if flags & 0x0100 != 0 {
        return Some(Err(locked()));
    }
    // 워드 95까지는 적는 방법이 다르다.
    if short(&main, 2)? < 0xC1 {
        return Some(Err(unknown()));
    }
    let table = stream(file, if flags & 0x0200 != 0 { "1Table" } else { "0Table" })?;
    let (at, size) = (long(&main, 0x1A2)?, long(&main, 0x1A6)?);
    let list = table.get(at..at.checked_add(size)?)?;
    let mut at = 0;
    // 조각의 목록 앞에 서식이 있을 수 있다.
    while *list.get(at)? == 1 {
        at += 3 + usize::from(short(list, at + 1)?);
    }
    let size = long(list, at + 1).filter(|_| list[at] == 2)?;
    let list = list.get(at + 5..)?;
    let count = size.saturating_sub(4) / 12;
    let marks = table_paragraphs(&main, &table).unwrap_or_default();
    // 표 안에서는 문단이 바뀌어도 같은 칸이고, 줄이 끝나는 표시는 칸이 끝나는 표시와 같은 글자다.
    let told_apart = |letter: u16, at: usize| {
        let mark = marks.range(..=at).next_back().filter(|(_, (end, _))| at < *end);
        match (letter, mark) {
            (0x07, Some((_, (_, true)))) => 0x0A,
            (0x0D, Some(_)) => 0x20,
            _ => letter,
        }
    };
    let mut letters: Vec<u16> = Vec::new();
    for piece in 0..count {
        let length = long(list, piece * 4 + 4)?.checked_sub(long(list, piece * 4)?)?;
        let place = long(list, (count + 1) * 4 + piece * 8 + 2)?;
        if place & 0x4000_0000 != 0 {
            let at = (place & 0x3FFF_FFFF) / 2;
            let (text, _) = WINDOWS_1252.decode_without_bom_handling(main.get(at..at.checked_add(length)?)?);
            letters.extend(text.encode_utf16().zip(at..).map(|(letter, at)| told_apart(letter, at)));
        } else {
            let bytes = main.get(place..place.checked_add(length.checked_mul(2)?)?)?;
            let pairs = bytes.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]]));
            letters.extend(pairs.zip((place..).step_by(2)).map(|(letter, at)| told_apart(letter, at)));
        }
    }
    let mut parts = Vec::new();
    let mut from = 0;
    // 본문 뒤에 이 차례로 이어져 있다. 이름이 없는 것(머리글, 메모)은 본문을 읽는 데 방해가 되어 뺀다.
    let kinds = [Some(""), Some("각주"), None, None, None, Some("미주"), Some("글상자")];
    for (kind, title) in kinds.into_iter().enumerate() {
        let to = from + long(&main, 0x4C + kind * 4)?;
        let Some(letters) = letters.get(from..to.min(letters.len())) else { break };
        from = to;
        let Some(title) = title else { continue };
        let lines = doc_lines(&String::from_utf16_lossy(letters));
        if title.is_empty() {
            parts.push(WordsPart { title: None, lines });
        } else if !lines.is_empty() {
            parts.push(named(title, lines));
        }
    }
    Some(Ok(parts))
}

/// 표에 든 문단이 파일에서 놓인 곳. 시작하는 자리마다 (끝나는 자리, 표의 줄이 끝나는 곳인지)
fn table_paragraphs(main: &[u8], table: &[u8]) -> Option<BTreeMap<usize, (usize, bool)>> {
    let mut out = BTreeMap::new();
    let (at, size) = (long(main, 0x102)?, long(main, 0x106)?);
    let list = table.get(at..at.checked_add(size)?)?;
    let count = size.saturating_sub(4) / 8;
    for page in 0..count {
        // 문단의 서식은 512바이트씩 나누어 적혀 있다. 앞에는 문단의 자리가, 뒤에는 서식이 있다.
        let at = (long(list, (count + 1 + page) * 4)? & 0x3F_FFFF) * 512;
        let page = main.get(at..at + 512)?;
        let count = usize::from(page[511]);
        for paragraph in 0..count {
            let (from, to) = (long(page, paragraph * 4)?, long(page, paragraph * 4 + 4)?);
            let at = usize::from(*page.get((count + 1) * 4 + paragraph * 13)?) * 2;
            let (at, size) = match (at, page[at]) {
                (0, _) => continue,
                (_, 0) => (at + 2, usize::from(*page.get(at + 1)?) * 2),
                (_, half) => (at + 1, usize::from(half) * 2 - 1),
            };
            let (mut inside, mut ends) = (false, false);
            for (kind, value) in properties(page.get(at + 2..(at + size).min(511)).unwrap_or_default()) {
                match kind {
                    0x2416 => inside = value != 0,
                    0x2417 => ends = value != 0,
                    // 너무 길어 다른 곳에 적은 서식. 열이 많은 표의 줄 끝에서 나온다.
                    0x6645 | 0x6646 => ends = true,
                    _ => {}
                }
            }
            if inside || ends {
                out.insert(from, (to, ends));
            }
        }
    }
    Some(out)
}

/// 이어서 적힌 서식의 (종류, 값의 첫 바이트)
fn properties(bytes: &[u8]) -> impl Iterator<Item = (u16, u8)> + '_ {
    let mut at = 0;
    std::iter::from_fn(move || {
        let (kind, first) = (short(bytes, at)?, *bytes.get(at + 2)?);
        // 값의 길이는 종류에 적혀 있다.
        let size = match (kind >> 13, kind) {
            (0 | 1, _) => 1,
            (2 | 4 | 5, _) => 2,
            (3, _) => 4,
            (7, _) => 3,
            (_, 0xD608) => usize::from(short(bytes, at + 2)?) + 1,
            _ => usize::from(first) + 1,
        };
        at += 2 + size;
        Some((kind, first))
    })
}

fn doc_lines(text: &str) -> Vec<String> {
    let mut lines = Lines::default();
    // 필드마다 지금 코드를 지나고 있는지. 결과만 보인다
    let mut fields: Vec<bool> = Vec::new();
    for letter in text.chars() {
        match letter {
            '\x13' => fields.push(true),
            '\x14' => {
                if let Some(code) = fields.last_mut() {
                    *code = false;
                }
            }
            '\x15' => {
                fields.pop();
            }
            _ if fields.contains(&true) => {}
            '\r' | '\n' | '\x0C' | '\x0E' => lines.end(),
            '\x07' => lines.end_cell(),
            '\x0B' => lines.now.push('\n'),
            '\x1E' => lines.now.push('-'),
            // 그림과 각주가 있던 자리
            '\x00'..='\x1F' => {}
            _ => lines.now.push(letter),
        }
    }
    lines.end();
    lines.all
}

/// 파워포인트 문서는 상자 안에 상자가 든 모양이다.
#[derive(Clone, Copy)]
struct Boxed<'a> {
    kind: u16,
    /// 상자를 담은 상자인지
    outer: bool,
    /// 종류가 같은 것들을 나누는 번호
    instance: u16,
    data: &'a [u8],
}

impl<'a> Boxed<'a> {
    fn at(bytes: &'a [u8], at: usize) -> Option<Self> {
        let head = short(bytes, at)?;
        let size = long(bytes, at + 4)?;
        let from = at + 8;
        // 파일이 잘렸으면 있는 데까지만 본다.
        let data = bytes.get(from..from.checked_add(size)?.min(bytes.len()))?;
        Some(Self { kind: short(bytes, at + 2)?, outer: head & 0xF == 0xF, instance: head >> 4, data })
    }

    fn inside(self) -> impl Iterator<Item = Boxed<'a>> {
        let mut at = 0;
        std::iter::from_fn(move || {
            let next = Boxed::at(self.data, at)?;
            at += 8 + next.data.len();
            Some(next)
        })
    }

    fn text(self) -> Option<String> {
        match self.kind {
            0x0FA0 => Some(UTF_16LE.decode_without_bom_handling(self.data).0.into_owned()),
            // 모두 영어면 한 바이트씩 적는다.
            0x0FA8 => Some(self.data.iter().map(|byte| char::from(*byte)).collect()),
            _ => None,
        }
    }
}

fn from_ppt(file: &mut CompoundFile<File>) -> Option<Parts> {
    let user = stream(file, "Current User")?;
    if long(&user, 12)? == 0xF3D1_C4DF {
        return Some(Err(locked()));
    }
    let all = stream(file, "PowerPoint Document")?;
    // 저장할 때마다 바뀐 것만 뒤에 붙인 파일이라, 나중에 저장한 것부터 거슬러 가며 자리를 모은다.
    let mut places: HashMap<usize, usize> = HashMap::new();
    let mut edit = long(&user, 16)?;
    let mut document = None;
    loop {
        let saved = Boxed::at(&all, edit).filter(|saved| saved.kind == 0x0FF5)?.data;
        document.get_or_insert(long(saved, 16)?);
        let list = Boxed::at(&all, long(saved, 12)?).filter(|list| list.kind == 0x1772)?.data;
        let mut at = 0;
        while let Some(head) = long(list, at) {
            at += 4;
            for id in 0..head >> 20 {
                places.entry((head & 0xF_FFFF) + id).or_insert(long(list, at)?);
                at += 4;
            }
        }
        match long(saved, 8)? {
            before if before > 0 && before < edit => edit = before,
            _ => break,
        }
    }
    let at = |id: usize| places.get(&id).and_then(|at| Boxed::at(&all, *at));
    let list = at(document?)?.inside().find(|item| item.kind == 0x0FF0 && item.instance == 0);
    // 슬라이드마다 (자리, 개요에 적은 글들)
    let mut slides: Vec<(usize, Vec<String>)> = Vec::new();
    for item in list.into_iter().flat_map(Boxed::inside) {
        match (item.kind, slides.last_mut()) {
            (0x03F3, _) => slides.push((long(item.data, 0)?, Vec::new())),
            (0x0F9F, Some((_, texts))) => texts.push(String::new()),
            (_, Some((_, texts))) => {
                if let (Some(text), Some(last)) = (item.text(), texts.last_mut()) {
                    *last = text;
                }
            }
            _ => {}
        }
    }
    let parts = (1..).zip(slides).map(|(number, (id, outline))| {
        let mut texts = Vec::new();
        if let Some(slide) = at(id) {
            collect(slide, &outline, &mut texts, 0);
        }
        // 그림에서 글을 찾지 못했으면 개요의 글이라도 보여 준다.
        let texts = if texts.is_empty() { outline } else { texts };
        let lines = texts.iter().flat_map(|text| text.split('\r')).map(|line| line.replace('\x0B', "\n"));
        // 별표 하나는 쪽 번호나 날짜가 들어갈 자리다.
        slide(number, lines.filter(|line| !matches!(line.trim(), "" | "*")).collect())
    });
    Some(Ok(parts.collect()))
}

/// 슬라이드에 놓인 글상자의 글. 개요에도 나오는 글은 몇 번째인지만 적혀 있다.
fn collect(from: Boxed, outline: &[String], texts: &mut Vec<String>, depth: usize) {
    for item in from.inside() {
        if item.kind == 0x0F9E {
            texts.extend(long(item.data, 0).and_then(|at| outline.get(at)).cloned());
        } else if let Some(text) = item.text() {
            texts.push(text);
        } else if item.outer && depth < 40 {
            collect(item, outline, texts, depth + 1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::preview::made::{self, old};
    use std::fs;

    fn links(list: &[(&str, &str, &str)]) -> String {
        let list = list.iter().map(|(id, kind, to)| {
            format!(r#"<Relationship Id="{id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{kind}" Target="{to}"/>"#)
        });
        format!("<Relationships>{}</Relationships>", list.collect::<String>())
    }

    fn text(parts: &[WordsPart]) -> Vec<(Option<&str>, Vec<&str>)> {
        parts.iter().map(|part| (part.title.as_deref(), part.lines.iter().map(String::as_str).collect())).collect()
    }

    #[test]
    fn old_documents_give_up_their_words_in_order() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("기획안.doc");
        fs::write(&path, old!("plan.doc")).unwrap();
        let lines = vec![
            "가을 야유회 기획안",
            "10월 셋째 주 토요일에 북한산 둘레길을 걷습니다.",
            // 필드의 코드(주소)는 빠지고 결과만 남는다.
            "자세한 안내는 안내문을 봅니다.",
            "항목\t금액\t메모",
            "버스\t320,000",
            "점심 (도시락)\t450,000\t30명",
            // 칸을 합친 줄은 칸 수가 다르다.
            "합계\t770,000",
            "비가 오면 다음 주로 미룹니다.",
        ];
        assert_eq!(text(&read(&path).unwrap()), [(None, lines)]);

        fs::write(&path, old!("menu.ppt")).unwrap();
        assert_eq!(
            text(&read(&path).unwrap()),
            [
                (Some("슬라이드 1"), vec!["새 메뉴 제안", "여름 음료 세 가지", "가격은 그대로"]),
                (Some("슬라이드 2"), vec!["자몽 에이드", "재료", "양", "자몽청", "40g"]),
            ]
        );
    }

    #[test]
    fn marks_that_are_not_words_are_left_out() {
        assert_eq!(doc_lines("\x13 PAGE \x14 3\x15쪽\x01\r\x13 안 보임\x15"), [" 3쪽"]);
        assert_eq!(doc_lines("가\x07\x07나\x07\n앞\x0B뒤\x0C끝"), ["가\t\t나", "앞\n뒤", "끝"]);
    }

    #[test]
    fn new_documents_are_read_part_by_part() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("보고서.docx");
        let body = r#"<w:document><w:body><w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t>제목 &amp; 부제</w:t></w:r></w:p>
            <w:p><w:r><w:t xml:space="preserve">앞 </w:t><w:tab/><w:t>뒤</w:t><w:br/><w:t>다음 줄</w:t><w:delText>지운 글</w:delText></w:r></w:p>
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>가</w:t></w:r></w:p><w:p><w:r><w:t>나</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc><w:tc><w:p><w:r><w:t>다</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
            <w:p><mc:AlternateContent><mc:Choice><w:t>글상자</w:t></mc:Choice><mc:Fallback><w:t>글상자</w:t></mc:Fallback></mc:AlternateContent></w:p></w:body></w:document>"#;
        made::zip(
            &path,
            &[
                ("_rels/.rels", &links(&[("a", "officeDocument", "/word/document2.xml")])),
                ("word/document2.xml", body),
                ("word/_rels/document2.xml.rels", &links(&[("n", "footnotes", "footnotes.xml")])),
                ("word/footnotes.xml", "<w:footnotes><w:p><w:r><w:t>출처</w:t></w:r></w:p></w:footnotes>"),
            ],
        );
        assert_eq!(
            text(&read(&path).unwrap()),
            [(None, vec!["제목 & 부제", "앞 \t뒤\n다음 줄", "가 나\t\t다", "글상자"]), (Some("각주"), vec!["출처"])]
        );

        let slide = |text: &str| format!("<p:sld><a:p><a:r><a:t>{text}</a:t></a:r></a:p></p:sld>");
        made::zip(
            &path,
            &[
                (
                    "ppt/presentation.xml",
                    r#"<p:presentation><p:sldId id="256" r:id="b"/><p:sldId id="257" r:id="a"/></p:presentation>"#,
                ),
                (
                    "ppt/_rels/presentation.xml.rels",
                    &links(&[("a", "slide", "slides/slide1.xml"), ("b", "slide", "slides/slide2.xml")]),
                ),
                ("ppt/slides/slide1.xml", &slide("나중 장")),
                ("ppt/slides/slide2.xml", &slide("먼저 장")),
            ],
        );
        assert_eq!(
            text(&read(&path).unwrap()),
            [(Some("슬라이드 1"), vec!["먼저 장"]), (Some("슬라이드 2"), vec!["나중 장"])]
        );
    }

    #[test]
    fn a_page_or_plain_words_named_doc_are_read_too() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("공고.doc");
        fs::write(&path, "<html><body><p>공고</p><p>접수 기간</p></body></html>").unwrap();
        assert_eq!(text(&read(&path).unwrap()), [(None, vec!["공고", "접수 기간"])]);
        fs::write(&path, "첫 줄\r\n둘째 줄").unwrap();
        assert_eq!(text(&read(&path).unwrap()), [(None, vec!["첫 줄", "둘째 줄"])]);
        for other in ["{\\rtf1 words}", "MIME-Version: 1.0\n"] {
            fs::write(&path, other).unwrap();
            assert_eq!(read(&path).unwrap_err().code, ErrorCode::Unsupported);
        }
        made::locked(&path);
        assert_eq!(read(&path).unwrap_err().code, ErrorCode::Locked);
    }

    #[test]
    fn a_broken_document_never_stops_the_app() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("깨짐.doc");
        for bytes in [old!("plan.doc").as_slice(), old!("menu.ppt")] {
            for at in (0..bytes.len()).step_by(211) {
                let _ = fs::write(&path, &bytes[..at]).map(|()| read(&path));
                let mut bytes = bytes.to_vec();
                bytes[at] ^= 0xFF;
                let _ = fs::write(&path, bytes).map(|()| read(&path));
            }
        }
    }
}
