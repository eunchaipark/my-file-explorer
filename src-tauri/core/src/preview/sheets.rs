//! 엑셀 파일에서 시트의 이름과 값만 꺼낸다.
//!
//! 서식까지 그리는 일은 화면의 엔진이 한다. 칸이 너무 많거나, 엔진이 모르는 형식(xlsb)이거나, 엔진이 그리지 못한 것만 여기로 온다.
//! 값은 CSV로 적어 [`Table`](super::table::Table)에 넘긴다. 빈 줄과 빈 칸도 자리를 지켜서 줄 번호와 열 이름이 엑셀과 같다.

use super::{markup, text};
use crate::{
    error::{AppError, At, ErrorCode, Result},
    model::SheetInfo,
};
use calamine::{
    open_workbook, Cell, Data, DataRef, ExcelDateTime, Reader, SheetVisible, Xls, XlsError, Xlsb, XlsbError, Xlsx,
    XlsxError,
};
use std::{
    fs::File,
    io::{BufReader, Read},
    path::Path,
};
use zip::ZipArchive;

/// 화면의 엔진이 한 시트에서 그릴 수 있는 칸 수
const MOST_CELLS: u64 = 250_000;
/// 값만 적은 것이 이보다 크면 보여 주지 않는다.
const MOST_BYTES: usize = 1 << 30;
/// 압축을 풀면 이보다 커진다고 적힌 파일은 열지 않는다. 글자 목록을 통째로 들고 있어야 해서 메모리가 모자랄 수 있다.
const MOST_INFLATED: u128 = 4 << 30;
/// 엑셀에서 쓸 수 있는 줄과 열 수. 이보다 멀리 있다고 적힌 칸은 버린다.
pub const MOST_ROWS: u32 = 1 << 20;
pub const MOST_COLUMNS: u32 = 1 << 14;

type Cancelled<'a> = &'a dyn Fn() -> bool;

enum Book {
    Xlsx(Xlsx<BufReader<File>>),
    Xlsb(Xlsb<BufReader<File>>),
    Xls(Xls<BufReader<File>>),
    /// 웹에서 ‘엑셀로 받기’를 하면 HTML이나 XML을 이름만 xls로 바꾸어 주는 곳이 많다. 엑셀은 이런 것도 연다
    Markup(Vec<markup::Sheet>),
}

fn broken(why: impl ToString) -> AppError {
    AppError::other(why.to_string())
}

fn locked() -> AppError {
    AppError::new(ErrorCode::Locked, "암호가 걸린 문서입니다")
}

/// 압축을 풀었을 때의 크기. 파일에 적힌 대로다
fn inflated(path: &Path) -> Option<u128> {
    ZipArchive::new(BufReader::new(File::open(path).ok()?)).ok()?.decompressed_size()
}

/// 확장자는 틀릴 수 있어 파일의 첫머리를 보고 연다.
fn open(path: &Path) -> Result<Book> {
    let mut start = [0; 4];
    let read = File::open(path).at(path)?.read(&mut start).at(path)?;
    match &start[..read] {
        b"PK\x03\x04" if inflated(path).is_some_and(|size| size > MOST_INFLATED) => Err(broken("내용이 너무 많습니다")),
        b"PK\x03\x04" => match open_workbook::<Xlsx<_>, _>(path) {
            Ok(book) => Ok(Book::Xlsx(book)),
            Err(XlsxError::Password) => Err(locked()),
            Err(error) => match open_workbook::<Xlsb<_>, _>(path) {
                Ok(book) => Ok(Book::Xlsb(book)),
                Err(XlsbError::Password) => Err(locked()),
                Err(_) => Err(broken(error)),
            },
        },
        // 암호를 건 xlsx도 겉은 옛 형식이다.
        b"\xD0\xCF\x11\xE0" => match open_workbook::<Xls<_>, _>(path) {
            Ok(book) => Ok(Book::Xls(book)),
            Err(XlsError::Password) => Err(locked()),
            Err(error) => match open_workbook::<Xlsx<_>, _>(path) {
                Err(XlsxError::Password) => Err(locked()),
                _ => Err(broken(error)),
            },
        },
        _ => markup::sheets(&text::whole(path)?).map(Book::Markup).ok_or_else(|| broken("엑셀 파일이 아닙니다")),
    }
    .at(path)
}

impl Book {
    fn sheets(&self) -> Vec<(String, bool)> {
        let known = |sheets: &[calamine::Sheet]| {
            sheets.iter().map(|sheet| (sheet.name.clone(), sheet.visible != SheetVisible::Visible)).collect()
        };
        match self {
            Self::Xlsx(book) => known(book.sheets_metadata()),
            Self::Xlsb(book) => known(book.sheets_metadata()),
            Self::Xls(book) => known(book.sheets_metadata()),
            Self::Markup(sheets) => sheets.iter().map(|sheet| (sheet.name.clone(), false)).collect(),
        }
    }

    /// 화면의 엔진이 그리기에는 칸이 너무 많은지
    fn is_large(&mut self, name: &str) -> bool {
        let Self::Xlsx(book) = self else { return false };
        let Ok(mut cells) = book.worksheet_cells_reader(name) else { return false };
        // 쓰인 범위는 파일이 적어 둔 것이라 믿을 수 없다. 열 전체에 서식을 주면 빈 칸까지 넣어 적기도 해서, 넓다고 하면 세어 본다.
        if (2..=MOST_CELLS).contains(&cells.dimensions().len()) {
            return false;
        }
        let mut count = 0;
        while let Ok(Some(_)) = cells.next_cell() {
            count += 1;
            if count > MOST_CELLS {
                return true;
            }
        }
        false
    }
}

/// 파일에 든 시트. 숨긴 것도 차례를 지키게 함께 준다.
pub fn list(path: &Path, cancelled: Cancelled) -> Result<Vec<SheetInfo>> {
    let mut book = open(path)?;
    let sheets = book.sheets();
    let mut out = Vec::with_capacity(sheets.len());
    for (name, hidden) in sheets {
        if cancelled() {
            return Err(AppError::cancelled());
        }
        out.push(SheetInfo { large: !hidden && book.is_large(&name), name, hidden });
    }
    Ok(out)
}

/// 보이는 첫 시트에서 처음 나오는 글. 숫자만 있는 칸은 건너뛴다.
pub fn first_text(path: &Path) -> Result<Option<String>> {
    let mut book = open(path)?;
    let Some((name, _)) = book.sheets().into_iter().find(|(_, hidden)| !hidden) else { return Ok(None) };
    let text = |value: &Data| match value {
        Data::String(text) if !text.trim().is_empty() => Some(text.clone()),
        _ => None,
    };
    Ok(match &mut book {
        Book::Xlsx(book) => {
            let mut cells = book.worksheet_cells_reader(&name).map_err(broken).at(path)?;
            std::iter::from_fn(|| cells.next_cell().ok()?).find_map(|cell| text(&cell.get_value().clone().into()))
        }
        Book::Xlsb(book) => {
            let mut cells = book.worksheet_cells_reader(&name).map_err(broken).at(path)?;
            std::iter::from_fn(|| cells.next_cell().ok()?).find_map(|cell| text(&cell.get_value().clone().into()))
        }
        Book::Xls(book) => {
            let range = book.worksheet_range(&name).map_err(broken).at(path)?;
            let found = range.used_cells().find_map(|(_, _, value)| text(value));
            found
        }
        Book::Markup(sheets) => {
            let mut cells = sheets.iter().flat_map(|sheet| &sheet.rows).flatten().map(|(_, text)| text);
            cells.find(|text| text.parse::<f64>().is_err() && !text.trim().is_empty()).cloned()
        }
    })
}

/// `sheet`번째 시트의 값을 CSV로
pub fn values(path: &Path, sheet: u32, cancelled: Cancelled) -> Result<Vec<u8>> {
    let mut book = open(path)?;
    let (name, _) = book.sheets().into_iter().nth(sheet as usize).ok_or_else(|| broken("없는 시트입니다")).at(path)?;
    let placed = |cell: Cell<DataRef>| (cell.get_position(), Data::from(cell.get_value().clone()));
    let in_order = match &mut book {
        Book::Xlsx(book) => {
            let mut cells = book.worksheet_cells_reader(&name).map_err(broken).at(path)?;
            write_all(|| Ok(cells.next_cell().map_err(broken)?.map(placed)), cancelled)
        }
        Book::Xlsb(book) => {
            let mut cells = book.worksheet_cells_reader(&name).map_err(broken).at(path)?;
            write_all(|| Ok(cells.next_cell().map_err(broken)?.map(placed)), cancelled)
        }
        Book::Xls(_) => Ok(None),
        Book::Markup(sheets) => {
            let rows = (0..).zip(&sheets[sheet as usize].rows);
            let mut cells =
                rows.flat_map(|(row, cells)| cells.iter().map(move |(column, text)| ((row, *column), text)));
            write_all(|| Ok(cells.next().map(|(at, text)| (at, Data::String(text.clone())))), cancelled)
        }
    };
    if let Some(bytes) = in_order.at(path)? {
        return Ok(bytes);
    }
    // 칸이 뒤섞여 적힌 시트는 통째로 읽어 다시 늘어놓는다.
    let range = match &mut book {
        Book::Xlsx(book) => book.worksheet_range(&name).map_err(broken),
        Book::Xlsb(book) => book.worksheet_range(&name).map_err(broken),
        Book::Xls(book) => book.worksheet_range(&name).map_err(broken),
        Book::Markup(_) => Err(broken("읽을 수 없는 표입니다")),
    }
    .at(path)?;
    let (top, left) = range.start().unwrap_or_default();
    let mut cells = range.used_cells();
    let next =
        || Ok(cells.next().map(|(row, column, value)| ((top + row as u32, left + column as u32), value.clone())));
    Ok(write_all(next, cancelled).at(path)?.unwrap_or_default())
}

/// 칸을 하나씩 받아 끝까지 적는다. 왼쪽 위부터 차례대로 오지 않으면 `None`
fn write_all(
    mut next: impl FnMut() -> Result<Option<((u32, u32), Data)>>,
    cancelled: Cancelled,
) -> Result<Option<Vec<u8>>> {
    let mut lines = Lines::default();
    for count in 0u64.. {
        if count % 4096 == 0 && cancelled() {
            return Err(AppError::cancelled());
        }
        let Some((at, value)) = next()? else { break };
        if !lines.put(at, &written(&value))? {
            return Ok(None);
        }
    }
    Ok(Some(lines.end()))
}

/// 칸을 왼쪽 위부터 하나씩 받아 CSV로 적는다.
#[derive(Default)]
struct Lines {
    out: Vec<u8>,
    row: u32,
    /// 이 줄에서 마지막으로 적은 열
    column: Option<u32>,
}

impl Lines {
    /// 이미 지나간 자리이면 적지 않고 거짓을 돌려준다.
    fn put(&mut self, (row, column): (u32, u32), text: &str) -> Result<bool> {
        if text.is_empty() || row >= MOST_ROWS || column >= MOST_COLUMNS {
            return Ok(true);
        }
        if row < self.row || (row == self.row && self.column.is_some_and(|last| last >= column)) {
            return Ok(false);
        }
        if self.out.len() + text.len() > MOST_BYTES {
            return Err(broken("내용이 너무 많습니다"));
        }
        while self.row < row {
            self.end_row();
        }
        let gap = column - self.column.unwrap_or(0);
        self.out.extend(std::iter::repeat_n(b',', gap as usize));
        self.column = Some(column);
        if text.contains(['"', ',', '\r', '\n']) {
            self.out.push(b'"');
            self.out.extend(text.replace('"', "\"\"").bytes());
            self.out.push(b'"');
        } else {
            self.out.extend(text.bytes());
        }
        Ok(true)
    }

    fn end_row(&mut self) {
        // 아무것도 없는 줄은 줄로 세지 않으므로, 빈 칸 하나가 있다고 적는다.
        if self.column.take().is_none() {
            self.out.extend(b"\"\"");
        }
        self.out.push(b'\n');
        self.row += 1;
    }

    fn end(mut self) -> Vec<u8> {
        if self.column.is_some() {
            self.end_row();
        }
        self.out
    }
}

/// 서식을 뺀 값. 날짜는 숫자로 적혀 있어 날짜로 되돌린다.
fn written(value: &Data) -> String {
    match value {
        Data::Empty => String::new(),
        Data::Int(number) => number.to_string(),
        Data::Float(number) => plain(*number),
        Data::String(text) | Data::DateTimeIso(text) | Data::DurationIso(text) => text.clone(),
        Data::Bool(yes) => if *yes { "TRUE" } else { "FALSE" }.to_string(),
        Data::DateTime(at) => moment(at),
        Data::Error(error) => error.to_string(),
    }
}

/// 엑셀처럼 15자리까지만 적는다. 0.1과 0.2를 더한 값은 0.30000000000000004로 적혀 있다.
fn plain(number: f64) -> String {
    let short = format!("{number:.14e}").parse::<f64>().unwrap_or(number);
    if short == 0.0 {
        "0".into()
    } else {
        short.to_string()
    }
}

fn moment(at: &ExcelDateTime) -> String {
    if at.is_duration() {
        let seconds = (at.as_f64() * 86_400.0).round();
        let sign = if seconds < 0.0 { "-" } else { "" };
        let seconds = seconds.abs() as u64;
        return format!("{sign}{}:{:02}:{:02}", seconds / 3600, seconds / 60 % 60, seconds % 60);
    }
    let (year, month, day, hour, minute, second, _) = at.to_ymd_hms_milli();
    let date = format!("{year}-{month:02}-{day:02}");
    let time = match second {
        0 => format!("{hour:02}:{minute:02}"),
        _ => format!("{hour:02}:{minute:02}:{second:02}"),
    };
    match (at.as_f64() < 1.0, hour == 0 && minute == 0 && second == 0) {
        (true, _) => time,
        (false, true) => date,
        (false, false) => format!("{date} {time}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        model::{TableBlock, TableOptions},
        preview::{
            made::{self, old},
            table::Table,
        },
    };
    use std::fs;

    const HEAD: &str = r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#;

    /// (이름, 숨겼는지, 시트의 내용)마다 시트 하나
    fn workbook(path: &Path, sheets: &[(&str, bool, &str)]) {
        let link = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
        let list = "http://schemas.openxmlformats.org/package/2006/relationships";
        let mut names = String::new();
        let mut links = format!(r#"<Relationship Id="s" Type="{link}/styles" Target="styles.xml"/>"#);
        let mut parts = Vec::new();
        for (at, (name, hidden, body)) in (1..).zip(sheets) {
            let state = if *hidden { r#" state="hidden""# } else { "" };
            names += &format!(r#"<sheet name="{name}" sheetId="{at}"{state} r:id="r{at}"/>"#);
            links +=
                &format!(r#"<Relationship Id="r{at}" Type="{link}/worksheet" Target="worksheets/sheet{at}.xml"/>"#);
            parts.push((format!("xl/worksheets/sheet{at}.xml"), format!("{HEAD}{body}</worksheet>")));
        }
        let main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
        parts.push((
            "xl/workbook.xml".into(),
            format!(r#"<workbook xmlns="{main}" xmlns:r="{link}"><sheets>{names}</sheets></workbook>"#),
        ));
        parts.push((
            "xl/_rels/workbook.xml.rels".into(),
            format!(r#"<Relationships xmlns="{list}">{links}</Relationships>"#),
        ));
        // 1번 서식은 날짜, 2번 서식은 날짜와 시각
        let styles = r#"<cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="22"/></cellXfs>"#;
        parts.push(("xl/styles.xml".into(), format!(r#"<styleSheet xmlns="{main}">{styles}</styleSheet>"#)));
        let start = format!(r#"<Relationship Id="b" Type="{link}/officeDocument" Target="xl/workbook.xml"/>"#);
        parts.push(("_rels/.rels".into(), format!(r#"<Relationships xmlns="{list}">{start}</Relationships>"#)));
        let parts: Vec<_> = parts.iter().map(|(name, text)| (name.as_str(), text.as_str())).collect();
        made::zip(path, &parts);
    }

    fn read(path: &Path, sheet: u32) -> String {
        String::from_utf8(values(path, sheet, &|| false).unwrap()).unwrap()
    }

    fn named(path: &Path) -> Vec<(String, bool, bool)> {
        list(path, &|| false).unwrap().into_iter().map(|sheet| (sheet.name, sheet.hidden, sheet.large)).collect()
    }

    #[test]
    fn values_keep_their_place_in_every_kind_of_workbook() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("매출.xlsx");
        let body = r#"<dimension ref="A1:D5"/><sheetData>
            <row r="1"><c r="A1" t="inlineStr"><is><t>지점, 이름</t></is></c><c r="C1" t="str"><v>말한 "그것"</v></c></row>
            <row r="3"><c r="B3" s="1"><v>45353</v></c><c r="C3" s="2"><v>45353.5</v></c><c r="D3"><f>0.1+0.2</f><v>0.30000000000000004</v></c></row>
            <row r="5"><c r="A5" t="b"><v>1</v></c><c r="B5" t="e"><v>#N/A</v></c><c r="C5" s="1"/><c r="D5"><v>-1250000</v></c></row></sheetData>"#;
        workbook(&path, &[("매출", false, body), ("계산용", true, "<sheetData/>"), ("메모", false, "<sheetData/>")]);
        assert_eq!(
            named(&path),
            [("매출".into(), false, false), ("계산용".into(), true, false), ("메모".into(), false, false)]
        );
        let wanted = "\"지점, 이름\",,\"말한 \"\"그것\"\"\"\n\"\"\n,2024-03-02,2024-03-02 12:00,0.3\n\"\"\nTRUE,#N/A,,-1250000\n";
        assert_eq!(read(&path, 0), wanted);
        assert_eq!(read(&path, 2), "");

        // 확장자가 틀려도 내용을 보고 연다.
        for (name, bytes, wanted) in [
            (
                "옛것.xls",
                &old!("sales.xls")[..],
                "지점별 매출\n\"\"\n지점,개점일,금액\n서울,2024-03-02,1250000\n부산,2025-11-20,830000\n,,2080000\n",
            ),
            ("이진.xlsx", &old!("sales.xlsb")[..], "지점,금액,확인\n서울,1250000,TRUE\n\"\"\n부산,0.3\n"),
        ] {
            let path = dir.path().join(name);
            fs::write(&path, bytes).unwrap();
            assert_eq!(
                named(&path),
                [("매출".into(), false, false), ("계산용".into(), true, false), ("메모".into(), false, false)]
            );
            assert_eq!(read(&path, 0), wanted, "{name}");
            assert!(read(&path, 2).contains("부산은"), "{name}");
        }
    }

    #[test]
    fn only_a_sheet_with_too_many_cells_is_large() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("넓은 시트.xlsx");
        let row = |at: usize| format!(r#"<row r="{at}">{}</row>"#, "<c><v>1</v></c>".repeat(1000));
        let many: String = (1..=251).map(row).collect();
        let whole = r#"<dimension ref="A1:XFD1048576"/>"#;
        let few = format!(r#"{whole}<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>"#);
        let sheets = [
            ("많음", false, format!(r#"<dimension ref="A1:ALL251"/><sheetData>{many}</sheetData>"#)),
            ("범위를 적지 않음", false, format!("<sheetData>{many}</sheetData>")),
            ("범위만 넓음", false, few),
            ("숨김", true, format!("{whole}<sheetData>{many}</sheetData>")),
        ];
        workbook(&path, &sheets.each_ref().map(|(name, hidden, body)| (*name, *hidden, body.as_str())));
        assert_eq!(named(&path).iter().map(|sheet| sheet.2).collect::<Vec<_>>(), [true, true, false, false]);
        assert_eq!(list(&path, &|| true).unwrap_err().code, ErrorCode::Cancelled);
        assert_eq!(values(&path, 0, &|| true).unwrap_err().code, ErrorCode::Cancelled);
    }

    #[test]
    fn a_sheet_opens_as_a_table_with_the_rows_numbered_as_in_excel() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("옛것.xls");
        fs::write(&path, old!("sales.xls")).unwrap();
        let open = |sheet, header| {
            Table::open(&path, &TableOptions { sheet: Some(sheet), header, ..Default::default() }, &|| false)
        };
        let table = open(0, None).unwrap();
        // 첫 줄이 표의 이름이라 제목으로 보지 않는다.
        assert!(!table.info().header);
        assert_eq!(table.info().rows, 6);
        let rows = table.rows(3, 2).unwrap();
        assert_eq!(rows.iter().map(|row| row.number).collect::<Vec<_>>(), [4, 5]);
        assert_eq!(rows[1].cells, ["부산", "2025-11-20", "830000"]);
        let sum = table.sum(TableBlock { top: 3, left: 2, bottom: 4, right: 2 }, &|| false).unwrap();
        assert_eq!((sum.count, sum.sum.as_str()), (2, "2080000"));
        assert!(open(0, Some(true)).unwrap().info().header);
        assert!(open(9, None).is_err());

        let page = dir.path().join("받은 것.xls");
        fs::write(
            &page,
            "<table><tr><td>이름</td><td>전화</td></tr><tr><td>김민지</td><td>010-1234-5678</td></tr></table>",
        )
        .unwrap();
        assert_eq!(named(&page), [(String::new(), false, false)]);
        let table = Table::open(&page, &TableOptions { sheet: Some(0), ..Default::default() }, &|| false).unwrap();
        assert!(table.info().header);
        assert_eq!(table.rows(0, 9).unwrap()[0].cells, ["김민지", "010-1234-5678"]);
    }

    #[test]
    fn cells_in_a_strange_order_or_place_do_not_break_the_table() {
        let mut lines = Lines::default();
        assert!(lines.put((0, 1), "나").unwrap());
        assert!(lines.put((0, 1 << 20), "멀리").unwrap());
        assert!(!lines.put((0, 0), "가").unwrap());
        assert_eq!(lines.end(), ",나\n".as_bytes());

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("뒤섞임.xlsx");
        let cell = |at: &str, value: u8| format!(r#"<c r="{at}"><v>{value}</v></c>"#);
        let body = format!(
            r#"<sheetData><row r="2">{}{}</row><row r="1">{}</row></sheetData>"#,
            cell("B2", 4),
            cell("A2", 3),
            cell("A1", 1)
        );
        workbook(&path, &[("가", false, &body)]);
        assert_eq!(read(&path, 0), "1\n3,4\n");
    }

    #[test]
    fn a_locked_or_broken_workbook_is_told_apart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("잠김.xlsx");
        made::locked(&path);
        assert_eq!(list(&path, &|| false).unwrap_err().code, ErrorCode::Locked);
        for bytes in [&b""[..], b"PK\x03\x04", b"\xD0\xCF\x11\xE0 broken", b"plain words"] {
            fs::write(&path, bytes).unwrap();
            assert_ne!(list(&path, &|| false).unwrap_err().code, ErrorCode::Locked);
        }
        for bytes in [old!("sales.xls").as_slice(), old!("sales.xlsb")] {
            // 어디에서 잘리거나 바뀌어도 멈추지 않는다.
            for at in (0..bytes.len()).step_by(97) {
                let _ = fs::write(&path, &bytes[..at]).map(|()| list(&path, &|| false));
                let mut bytes = bytes.to_vec();
                bytes[at] ^= 0xFF;
                let _ = fs::write(&path, bytes).map(|()| values(&path, 0, &|| false));
            }
        }
    }
}
