//! CSV와 TSV를 표로 읽는다.
//!
//! 파일을 통째로 들고 있지 않는다. 줄이 시작하는 자리만 띄엄띄엄 적어 두고, 화면에 보이는 줄만 그때그때 읽는다.
//! 값은 적힌 그대로 둔다. 앞자리 0이나 긴 숫자를 숫자로 바꾸지 않는다.
//! 엑셀 시트를 값만 볼 때에도 이 표를 쓴다.

use super::{sheets, text};
use crate::{
    error::{AppError, At, ErrorCode, Result},
    listing::fold,
    model::{
        Delimiter, Encoding, TableBlock, TableCell, TableColumn, TableHits, TableInfo, TableOptions, TableRow, TableSum,
    },
};
use csv::{ByteRecord, ReaderBuilder};
use parking_lot::RwLock;
use std::{
    cmp::Ordering,
    fs::File,
    io::{self, BufReader, Cursor, Read, Seek, SeekFrom},
    ops::Range,
    path::{Path, PathBuf},
    time::SystemTime,
};

/// 이만큼의 줄마다 시작하는 자리를 적어 둔다.
const STEP: usize = 32;
/// 한 번에 읽는 양
const GULP: u64 = 1 << 20;
/// 구분 기호와 제목, 숫자 열을 알아볼 때 보는 양
const LOOK: u64 = 256 << 10;
const LOOK_ROWS: usize = 1000;
/// 엑셀에서 쓸 수 있는 열 수
const MOST_COLUMNS: usize = 16_384;
/// 한 칸에서 화면으로 보내는 글자 수
const MOST_LETTERS: usize = 2000;
const MOST_HITS: usize = 1_000_000;

type Cancelled<'a> = &'a dyn Fn() -> bool;

enum Source {
    /// 읽을 때마다 열고 닫는다. 그사이 고쳐졌으면 적어 둔 자리가 맞지 않으므로 다시 읽어야 한다
    File { path: PathBuf, size: u64, modified: Option<SystemTime> },
    /// UTF-16은 두 바이트씩이라 그대로 나눌 수 없고, 엑셀 시트는 압축되어 있다. UTF-8로 바꾸어 들고 있는다
    Memory(Vec<u8>),
}

trait Bytes: Read + Seek {}
impl<T: Read + Seek> Bytes for T {}

impl Source {
    fn file(path: &Path) -> io::Result<Self> {
        let meta = path.metadata()?;
        Ok(Self::File { path: path.into(), size: meta.len(), modified: meta.modified().ok() })
    }

    fn open(&self) -> Result<Box<dyn Bytes + '_>> {
        match self {
            Self::File { path, size, modified } => {
                let file = File::open(path).at(path)?;
                let now = file.metadata().at(path)?;
                if now.len() != *size || now.modified().ok() != *modified {
                    return Err(AppError::new(ErrorCode::Changed, "파일이 바뀌었습니다").at(path));
                }
                Ok(Box::new(file))
            }
            Self::Memory(bytes) => Ok(Box::new(Cursor::new(bytes))),
        }
    }

    fn size(&self) -> u64 {
        match self {
            Self::File { size, .. } => *size,
            Self::Memory(bytes) => bytes.len() as u64,
        }
    }
}

/// 화면에 보이는 차례
#[derive(Default)]
struct View {
    /// `order[보이는 줄]`이 제목을 뺀 파일에서의 차례다. 정렬하지 않았으면 비어 있다
    order: Option<Vec<u32>>,
    /// 찾은 칸. 보이는 차례대로
    hits: Vec<TableCell>,
}

pub struct Table {
    source: Source,
    /// 이 바이트들을 읽는 방식
    encoding: Encoding,
    /// 파일이 원래 적힌 방식
    written: Encoding,
    delimiter: Delimiter,
    /// 따옴표가 닫히지 않은 파일이면 따옴표도 글자로 본다
    quoting: bool,
    header: bool,
    /// `STEP`줄마다 시작하는 자리. 맨 끝은 파일의 끝이다
    marks: Vec<u64>,
    /// 제목까지 모두 센 줄 수
    records: usize,
    columns: Vec<TableColumn>,
    view: RwLock<View>,
}

impl Table {
    pub fn open(path: &Path, wanted: &TableOptions, cancelled: Cancelled) -> Result<Self> {
        if let Some(sheet) = wanted.sheet {
            let values = Source::Memory(sheets::values(path, sheet, cancelled)?);
            let wanted = TableOptions { delimiter: Some(Delimiter::Comma), ..wanted.clone() };
            return Self::read(path, values, Encoding::Utf8, Encoding::Utf8, &wanted, cancelled);
        }
        let written = text::encoding_of(path, wanted.encoding, cancelled)?;
        let (source, encoding) = if written.is_wide() {
            let bytes = std::fs::read(path).at(path)?;
            let text = written.decode(&bytes[written.mark(&bytes)..]).into_owned();
            (Source::Memory(text.into_bytes()), Encoding::Utf8)
        } else {
            (Source::file(path).at(path)?, written)
        };
        Self::read(path, source, encoding, written, wanted, cancelled)
    }

    fn read(
        path: &Path,
        source: Source,
        encoding: Encoding,
        written: Encoding,
        wanted: &TableOptions,
        cancelled: Cancelled,
    ) -> Result<Self> {
        let mut head = Vec::new();
        source.open()?.take(LOOK).read_to_end(&mut head).at(path)?;
        let start = encoding.mark(&head);
        let mut table = Self {
            delimiter: wanted.delimiter.unwrap_or_else(|| guess(&head[start..], path)),
            source,
            encoding,
            written,
            quoting: true,
            header: false,
            marks: Vec::new(),
            records: 0,
            columns: Vec::new(),
            view: RwLock::default(),
        };
        let mut width = table.index(start as u64, cancelled).at(path)?;
        if table.has_open_quote()? {
            table.quoting = false;
            width = table.index(start as u64, cancelled).at(path)?;
        }
        table.describe(width.min(MOST_COLUMNS), wanted)?;
        Ok(table)
    }

    fn parser(&self) -> ReaderBuilder {
        let mut parser = ReaderBuilder::new();
        parser.has_headers(false).flexible(true).delimiter(self.delimiter.byte()).quoting(self.quoting);
        parser
    }

    /// 줄이 시작하는 자리를 적으며 끝까지 읽고, 가장 긴 줄의 칸 수를 돌려준다.
    fn index(&mut self, start: u64, cancelled: Cancelled) -> Result<usize> {
        let (mut marks, mut records, mut width) = (Vec::new(), 0, 0);
        let mut bytes = self.source.open()?;
        bytes.seek(SeekFrom::Start(start))?;
        let mut reader = self.parser().from_reader(BufReader::with_capacity(GULP as usize, bytes));
        let mut record = ByteRecord::new();
        loop {
            let at = start + reader.position().byte();
            if !reader.read_byte_record(&mut record).map_err(io::Error::from)? {
                break;
            }
            if records % STEP == 0 {
                marks.push(at);
                if records % (STEP * 256) == 0 && cancelled() {
                    return Err(AppError::cancelled());
                }
            }
            records += 1;
            width = width.max(record.len());
        }
        drop(reader);
        marks.push(self.source.size());
        (self.marks, self.records) = (marks, records);
        Ok(width)
    }

    /// 닫히지 않은 따옴표가 있는지. 그러면 그 뒤의 모든 줄이 한 칸으로 읽힌다.
    fn has_open_quote(&self) -> Result<bool> {
        let Some(last) = self.marks.len().checked_sub(2) else { return Ok(false) };
        let mut bytes = self.source.open()?;
        bytes.seek(SeekFrom::Start(self.marks[last]))?;
        // 끝에 한 줄을 덧붙여 본다. 따옴표가 열려 있으면 그 줄까지 앞 칸에 들어가 버린다.
        const EXTRA: &[u8] = b"\x01";
        let mut reader = self.parser().from_reader(bytes.chain(&b"\n\x01\n"[..]));
        let mut record = ByteRecord::new();
        let mut alone = false;
        while reader.read_byte_record(&mut record).map_err(io::Error::from)? {
            alone = record.len() == 1 && &record[0] == EXTRA;
        }
        Ok(!alone)
    }

    /// 제목과 숫자 열을 앞쪽 줄로 알아본다.
    fn describe(&mut self, width: usize, TableOptions { header, sheet, .. }: &TableOptions) -> Result<()> {
        let is_sheet = sheet.is_some();
        let filled = |cells: &[String]| cells.iter().filter(|cell| !cell.trim().is_empty()).count();
        let mut first: Vec<String> = Vec::new();
        // 열마다 (숫자, 숫자가 아닌 것)
        let mut seen = vec![(0usize, 0usize); width];
        self.each(0..self.records.min(LOOK_ROWS) as u32, &|| false, &mut |index, record| {
            if index == 0 {
                first = self.cells(record).collect();
                return;
            }
            for (cell, seen) in self.cells(record).zip(&mut seen) {
                match number(&cell) {
                    Some(_) => seen.0 += 1,
                    None if cell.trim().is_empty() => {}
                    None => seen.1 += 1,
                }
            }
        })?;
        // 첫 줄이 모두 숫자면 제목으로 보지 않는다.
        let titled = first.iter().any(|cell| !cell.trim().is_empty() && number(cell).is_none());
        // 엑셀 시트는 표의 이름이나 빈 줄로 시작하는 일이 많다. 모든 열에 글이 있어야 제목으로 본다.
        let titled = titled && (!is_sheet || self.records > 1 && filled(&first) == width);
        self.header = self.records > 0 && header.unwrap_or(titled);
        self.columns = seen
            .into_iter()
            .enumerate()
            .map(|(at, (numbers, others))| {
                let cell = first.get(at).map_or("", String::as_str);
                let odd = !self.header && !cell.trim().is_empty() && number(cell).is_none();
                let alone = !self.header && number(cell).is_some();
                TableColumn {
                    title: if self.header { cell.to_string() } else { String::new() },
                    numeric: (numbers > 0 || alone) && others == 0 && !odd,
                }
            })
            .collect();
        Ok(())
    }

    pub fn info(&self) -> TableInfo {
        TableInfo {
            encoding: self.written,
            delimiter: self.delimiter,
            header: self.header,
            columns: self.columns.clone(),
            rows: self.len(),
        }
    }

    /// 제목을 뺀 줄 수
    pub fn len(&self) -> u32 {
        (self.records - usize::from(self.header)) as u32
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    fn cells<'a>(&'a self, record: &'a ByteRecord) -> impl Iterator<Item = String> + 'a {
        record.iter().take(MOST_COLUMNS).map(|cell| self.encoding.decode(cell).into_owned())
    }

    /// 파일에 적힌 차례로 여러 줄을 본다. 차례는 제목까지 센 것이다.
    fn each(&self, records: Range<u32>, cancelled: Cancelled, see: &mut dyn FnMut(u32, &ByteRecord)) -> Result<()> {
        self.pick(records.map(|record| (record, record)), cancelled, see)
    }

    /// 고른 줄만 본다. `wanted`는 (파일에서의 차례, 줄에 붙인 번호)이고, 파일에서의 차례로 늘어서 있어야 한다.
    fn pick(
        &self,
        wanted: impl Iterator<Item = (u32, u32)>,
        cancelled: Cancelled,
        see: &mut dyn FnMut(u32, &ByteRecord),
    ) -> Result<()> {
        let mut wanted = wanted.peekable();
        let mut source = self.source.open()?;
        let mut record = ByteRecord::new();
        let mut buffer = Vec::new();
        while let Some((first, _)) = wanted.peek().copied() {
            if cancelled() {
                return Err(AppError::cancelled());
            }
            // 가까이 있는 줄은 한 번에 읽는다.
            let block = first as usize / STEP;
            let mut end = block + 1;
            let from = self.marks[block];
            while end + 1 < self.marks.len() && self.marks[end + 1] - from <= GULP {
                end += 1;
            }
            // 다음에 볼 줄이 멀리 있으면 필요한 데까지만 읽는다.
            let mut needed = block + 1;
            let mut picked: Vec<(u32, u32)> = Vec::new();
            while let Some(next) =
                wanted.next_if(|(at, _)| (*at as usize) < end * STEP && *at as usize / STEP <= needed)
            {
                needed = needed.max(next.0 as usize / STEP + 1);
                picked.push(next);
            }
            buffer.resize((self.marks[needed.min(end)] - from) as usize, 0);
            source.seek(SeekFrom::Start(from))?;
            source.read_exact(&mut buffer)?;
            let mut reader = self.parser().from_reader(&buffer[..]);
            let mut at = (block * STEP) as u32;
            for (wanted, tag) in picked {
                loop {
                    if !reader.read_byte_record(&mut record).map_err(io::Error::from)? {
                        return Ok(());
                    }
                    at += 1;
                    if at > wanted {
                        break;
                    }
                }
                see(tag, &record);
            }
        }
        Ok(())
    }

    /// 보이는 줄들을 파일에 적힌 차례로 늘어세운다. (파일에서의 차례, 보이는 줄)
    fn arranged(&self, rows: Range<u32>) -> Vec<(u32, u32)> {
        let skip = u32::from(self.header);
        let rows = rows.start.min(self.len())..rows.end.min(self.len());
        match &self.view.read().order {
            None => rows.map(|row| (row + skip, row)).collect(),
            Some(order) => {
                let mut out: Vec<_> = rows.map(|row| (order[row as usize] + skip, row)).collect();
                out.sort_unstable();
                out
            }
        }
    }

    /// 보이는 줄
    pub fn rows(&self, from: u32, count: u32) -> Result<Vec<TableRow>> {
        let wanted = self.arranged(from..from.saturating_add(count));
        let first = wanted.iter().map(|(_, row)| *row).min().unwrap_or_default();
        let mut out = vec![TableRow { number: 0, cells: Vec::new() }; wanted.len()];
        for (record, row) in &wanted {
            out[(row - first) as usize].number = record + 1;
        }
        self.pick(wanted.into_iter(), &|| false, &mut |row, record| {
            out[(row - first) as usize].cells = self.cells(record).map(clip).collect();
        })?;
        Ok(out)
    }

    /// `column`으로 정렬한다. `None`이면 파일에 적힌 차례로 돌아간다. 빈 칸은 늘 맨 뒤에 둔다.
    pub fn sort(&self, column: Option<u32>, descending: bool, cancelled: Cancelled) -> Result<()> {
        let order = match column {
            None => None,
            Some(column) => {
                let mut keys: Vec<(Key, u32)> = Vec::with_capacity(self.len() as usize);
                let skip = u32::from(self.header);
                self.each(skip..self.records as u32, cancelled, &mut |index, record| {
                    let cell = record.get(column as usize).unwrap_or_default();
                    keys.push((Key::new(&self.encoding.decode(cell)), index - skip));
                })?;
                keys.sort_by(|(a, _), (b, _)| a.compare(b, descending));
                Some(keys.into_iter().map(|(_, row)| row).collect())
            }
        };
        let mut view = self.view.write();
        // 찾은 칸을 새 차례에 맞춘다.
        let before = std::mem::replace(&mut view.order, order);
        let place = |order: &Option<Vec<u32>>| {
            order.as_ref().map(|order| {
                let mut place = vec![0; order.len()];
                order.iter().enumerate().for_each(|(row, at)| place[*at as usize] = row as u32);
                place
            })
        };
        let after = place(&view.order);
        for hit in &mut view.hits {
            let at = before.as_ref().map_or(hit.row, |order| order[hit.row as usize]);
            hit.row = after.as_ref().map_or(at, |place| place[at as usize]);
        }
        view.hits.sort_unstable_by_key(|hit| (hit.row, hit.column));
        Ok(())
    }

    /// 글자가 든 칸을 모두 찾는다. 대문자와 소문자는 가리지 않는다.
    pub fn find(&self, query: &str, from: u32, cancelled: Cancelled) -> Result<TableHits> {
        let query = fold(query);
        let mut hits = Vec::new();
        if !query.is_empty() {
            let skip = u32::from(self.header);
            let has = |bytes: &[u8]| {
                let text = self.encoding.decode(bytes);
                // 풀어 쓴 한글(U+1100부터)이 없으면 합칠 것도 없다.
                if text.as_bytes().contains(&0xE1) {
                    fold(&text).contains(&query)
                } else {
                    text.to_lowercase().contains(&query)
                }
            };
            self.each(skip..self.records as u32, cancelled, &mut |index, record| {
                if hits.len() < MOST_HITS {
                    let found = record.iter().take(MOST_COLUMNS).enumerate().filter(|(_, cell)| has(cell));
                    hits.extend(found.map(|(column, _)| TableCell { row: index - skip, column: column as u32 }));
                }
            })?;
        }
        let mut view = self.view.write();
        if let Some(order) = &view.order {
            let mut place = vec![0; order.len()];
            order.iter().enumerate().for_each(|(row, at)| place[*at as usize] = row as u32);
            hits.iter_mut().for_each(|hit| hit.row = place[hit.row as usize]);
            hits.sort_unstable_by_key(|hit| (hit.row, hit.column));
        }
        let after = hits.partition_point(|hit| hit.row < from);
        let found = TableHits { count: hits.len() as u32, nearest: if after == hits.len() { 0 } else { after as u32 } };
        view.hits = hits;
        Ok(found)
    }

    /// 찾은 칸 가운데 `at`번째
    pub fn hit(&self, at: u32) -> Option<TableCell> {
        self.view.read().hits.get(at as usize).copied()
    }

    /// 고른 칸에서 숫자만 더한다.
    pub fn sum(&self, block: TableBlock, cancelled: Cancelled) -> Result<TableSum> {
        let (mut count, mut total) = (0u32, Some(Number { units: 0, scale: 0 }));
        self.pick(self.arranged(block.rows()).into_iter(), cancelled, &mut |_, record| {
            for cell in record.iter().skip(block.left as usize).take(block.width()) {
                if let Some(number) = number(&self.encoding.decode(cell)) {
                    count += 1;
                    total = total.and_then(|total| total.plus(number));
                }
            }
        })?;
        let text = |number: Option<Number>| number.map(|n| n.to_string()).unwrap_or_default();
        let average = total.and_then(|total| total.divided(count));
        Ok(TableSum { count, sum: text(total), average: text(average) })
    }

    /// 고른 칸을 엑셀에 붙여넣을 수 있는 글자로 만든다.
    pub fn copy(&self, block: TableBlock, titles: bool, cancelled: Cancelled) -> Result<String> {
        let line = |cells: &mut dyn Iterator<Item = String>| {
            cells
                .map(|cell| if cell.contains(['\t', '\n', '\r', '"']) { quoted(&cell) } else { cell })
                .collect::<Vec<_>>()
                .join("\t")
        };
        let rows = block.rows();
        let first = rows.start;
        let mut lines = vec![String::new(); (rows.end.min(self.len()).saturating_sub(first)) as usize];
        self.pick(self.arranged(rows).into_iter(), cancelled, &mut |row, record| {
            let blanks = std::iter::repeat_n(String::new(), block.width());
            let cells = self.cells(record).skip(block.left as usize).chain(blanks);
            // 한 칸만 골랐으면 적힌 그대로 준다.
            let mut cells = cells.take(block.width());
            lines[(row - first) as usize] =
                if block.is_one() { cells.next().unwrap_or_default() } else { line(&mut cells) };
        })?;
        if titles && self.header {
            let names = self.columns.iter().map(|column| column.title.clone());
            lines.insert(0, line(&mut names.skip(block.left as usize).take(block.width())));
        }
        Ok(lines.join("\r\n"))
    }
}

impl TableBlock {
    fn rows(&self) -> Range<u32> {
        self.top..self.bottom.saturating_add(1)
    }

    fn width(&self) -> usize {
        (self.right.saturating_sub(self.left) as usize + 1).min(MOST_COLUMNS)
    }

    fn is_one(&self) -> bool {
        self.top == self.bottom && self.left == self.right
    }
}

fn quoted(cell: &str) -> String {
    format!("\"{}\"", cell.replace('"', "\"\""))
}

fn clip(cell: String) -> String {
    match cell.char_indices().nth(MOST_LETTERS) {
        Some((at, _)) => format!("{}…", &cell[..at]),
        None => cell,
    }
}

impl Delimiter {
    fn byte(self) -> u8 {
        match self {
            Self::Comma => b',',
            Self::Tab => b'\t',
            Self::Semicolon => b';',
        }
    }
}

/// 줄마다 칸 수가 가장 고르게 나오는 기호를 고른다.
fn guess(head: &[u8], path: &Path) -> Delimiter {
    let tsv = path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("tsv"));
    let mut candidates = [Delimiter::Comma, Delimiter::Tab, Delimiter::Semicolon];
    if tsv {
        candidates.swap(0, 1);
    }
    // 마지막 줄은 잘렸을 수 있어 뺀다.
    let whole =
        head.iter().rposition(|b| *b == b'\n').filter(|_| head.len() as u64 == LOOK).map_or(head, |at| &head[..at]);
    let score = |delimiter: Delimiter| {
        let mut reader =
            ReaderBuilder::new().has_headers(false).flexible(true).delimiter(delimiter.byte()).from_reader(whole);
        let widths: Vec<usize> = reader.byte_records().take(50).flatten().map(|record| record.len()).collect();
        let usual = widths.iter().copied().max_by_key(|width| widths.iter().filter(|w| *w == width).count());
        match usual {
            Some(usual) if usual > 1 => {
                let same = widths.iter().filter(|width| **width == usual).count();
                (same * 100 / widths.len(), usual)
            }
            _ => (0, 0),
        }
    };
    let mut best = (candidates[0], (0, 0));
    for candidate in candidates {
        let score = score(candidate);
        if score > best.1 {
            best = (candidate, score);
        }
    }
    best.0
}

/// 틀림없이 더할 수 있게 정수로 들고 있는 수. `units / 10^scale`
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Number {
    units: i128,
    scale: u32,
}

impl Number {
    fn at_scale(self, scale: u32) -> Option<i128> {
        self.units.checked_mul(10i128.checked_pow(scale - self.scale)?)
    }

    fn plus(self, other: Self) -> Option<Self> {
        let scale = self.scale.max(other.scale);
        Some(Self { units: self.at_scale(scale)?.checked_add(other.at_scale(scale)?)?, scale })
    }

    /// 소수점 아래 두 자리를 더 두고 반올림한다.
    fn divided(self, by: u32) -> Option<Self> {
        let (scale, by) = (self.scale + 2, i128::from(by));
        let units = self.at_scale(scale)?;
        (by > 0).then(|| {
            let (whole, rest) = (units / by, units % by);
            Self { units: whole + if rest.abs() * 2 >= by { units.signum() } else { 0 }, scale }
        })
    }

    fn value(self) -> f64 {
        self.units as f64 / 10f64.powi(self.scale as i32)
    }
}

impl std::fmt::Display for Number {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let digits = format!("{:0>width$}", self.units.unsigned_abs(), width = self.scale as usize + 1);
        let (whole, part) = digits.split_at(digits.len() - self.scale as usize);
        let part = part.trim_end_matches('0');
        let sign = if self.units < 0 { "-" } else { "" };
        write!(out, "{sign}{whole}{}{part}", if part.is_empty() { "" } else { "." })
    }
}

/// 숫자로 셀 수 있는 칸이면 그 값. `1,234.5`는 숫자고, 앞자리가 0인 `010`은 번호라서 숫자가 아니다.
fn number(cell: &str) -> Option<Number> {
    let text = cell.trim();
    let (minus, text) = match text.as_bytes().first()? {
        b'-' => (true, &text[1..]),
        b'+' => (false, &text[1..]),
        _ => (false, text),
    };
    let (text, exponent) = match text.split_once(['e', 'E']) {
        Some((text, exponent)) if exponent.len() <= 4 => (text, exponent.parse::<i32>().ok()?),
        Some(_) => return None,
        None => (text, 0),
    };
    let (whole, part) = text.split_once('.').unwrap_or((text, ""));
    let digits = |text: &str| text.bytes().all(|b| b.is_ascii_digit());
    let grouped = whole.contains(',');
    if grouped {
        let mut groups = whole.split(',');
        let first = groups.next()?;
        if first.is_empty() || first.len() > 3 || !digits(first) || !groups.all(|g| g.len() == 3 && digits(g)) {
            return None;
        }
    } else if !digits(whole) {
        return None;
    }
    let is_code = whole.len() > 1 && whole.starts_with('0');
    if is_code || !digits(part) || (whole.is_empty() && part.is_empty()) || whole.len() + part.len() > 30 {
        return None;
    }
    let units: i128 = whole.chars().chain(part.chars()).filter(|c| *c != ',').collect::<String>().parse().ok()?;
    let units = if minus { -units } else { units };
    let scale = part.len() as i32 - exponent;
    if scale >= 0 {
        (scale <= 30).then_some(Number { units, scale: scale as u32 })
    } else {
        Some(Number { units: units.checked_mul(10i128.checked_pow(scale.unsigned_abs())?)?, scale: 0 })
    }
}

/// 정렬할 때 견주는 값. 숫자, 글자, 빈 칸 차례다.
enum Key {
    Number(f64),
    /// 글자 안의 숫자도 크기대로 서게 바꾼 것
    Text(Box<str>),
    Empty,
}

impl Key {
    fn new(cell: &str) -> Self {
        let cell = cell.trim();
        if cell.is_empty() {
            return Self::Empty;
        }
        if let Some(number) = number(cell) {
            return Self::Number(number.value());
        }
        let mut out = String::with_capacity(cell.len() + 4);
        let folded = fold(cell);
        let mut rest = folded.as_str();
        while let Some(at) = rest.find(|c: char| c.is_ascii_digit()) {
            out.push_str(&rest[..at]);
            let end = rest[at..].find(|c: char| !c.is_ascii_digit()).map_or(rest.len(), |end| at + end);
            let digits = rest[at..end].trim_start_matches('0');
            // 자릿수를 앞에 적어 두면 글자로 견주어도 긴 수가 뒤에 선다.
            out.push('0');
            out.push(char::from_u32(0x30 + digits.len() as u32).unwrap_or('\u{D7FF}'));
            out.push_str(digits);
            rest = &rest[end..];
        }
        out.push_str(rest);
        Self::Text(out.into())
    }

    fn compare(&self, other: &Self, descending: bool) -> Ordering {
        let order = match (self, other) {
            (Self::Empty, Self::Empty) => return Ordering::Equal,
            (Self::Empty, _) => return Ordering::Greater,
            (_, Self::Empty) => return Ordering::Less,
            (Self::Number(a), Self::Number(b)) => a.total_cmp(b),
            (Self::Text(a), Self::Text(b)) => a.cmp(b),
            (Self::Number(_), Self::Text(_)) => Ordering::Less,
            (Self::Text(_), Self::Number(_)) => Ordering::Greater,
        };
        if descending {
            order.reverse()
        } else {
            order
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use encoding_rs::EUC_KR;
    use std::{fs, rc::Rc};
    use tempfile::TempDir;

    const NEVER: Cancelled = &|| false;

    struct Sample {
        dir: Rc<TempDir>,
        path: PathBuf,
    }

    /// 표를 보는 동안에는 임시 폴더를 지우지 않는다.
    struct Opened {
        table: Table,
        _dir: Rc<TempDir>,
    }

    impl std::ops::Deref for Opened {
        type Target = Table;
        fn deref(&self) -> &Table {
            &self.table
        }
    }

    fn sample(name: &str, bytes: impl AsRef<[u8]>) -> Sample {
        let dir = Rc::new(tempfile::tempdir().unwrap());
        let path = dir.path().join(name);
        fs::write(&path, bytes).unwrap();
        Sample { dir, path }
    }

    impl Sample {
        fn open(&self) -> Opened {
            self.open_with(TableOptions::default())
        }

        fn open_with(&self, options: TableOptions) -> Opened {
            Opened { table: Table::open(&self.path, &options, NEVER).unwrap(), _dir: self.dir.clone() }
        }
    }

    fn column(table: &Table, column: usize) -> Vec<String> {
        table.rows(0, u32::MAX).unwrap().into_iter().map(|row| row.cells[column].clone()).collect()
    }

    fn titles(table: &Table) -> Vec<String> {
        table.info().columns.into_iter().map(|column| column.title).collect()
    }

    const PEOPLE: &str = "이름,전화,금액,우편번호,날짜\r\n\
        김민지,010-1234-5678,\"12,000\",06236,2024-01-05\r\n\
        \"이, 준호\",01098765432,3500,04524,2024-1-12\r\n\
        \"박\"\"서연\"\"\",,\"-1,200.50\",00010,2023-12-31\r\n";

    #[test]
    fn values_stay_as_written() {
        let cp949 = EUC_KR.encode(PEOPLE).0.into_owned();
        let wide: Vec<u8> = [0xFEFFu16].into_iter().chain(PEOPLE.encode_utf16()).flat_map(u16::to_le_bytes).collect();
        for (bytes, encoding) in [
            (PEOPLE.as_bytes().to_vec(), Encoding::Utf8),
            ([b"\xEF\xBB\xBF", PEOPLE.as_bytes()].concat(), Encoding::Utf8),
            (cp949, Encoding::Cp949),
            (wide, Encoding::Utf16Le),
        ] {
            let table = sample("사람.csv", bytes).open();
            let info = table.info();
            assert_eq!((info.encoding, info.delimiter, info.header, info.rows), (encoding, Delimiter::Comma, true, 3));
            assert_eq!(titles(&table), ["이름", "전화", "금액", "우편번호", "날짜"]);
            // 앞자리 0이 있는 번호와 날짜는 숫자가 아니다.
            let numeric: Vec<bool> = info.columns.iter().map(|column| column.numeric).collect();
            assert_eq!(numeric, [false, false, true, false, false]);
            let rows = table.rows(0, 10).unwrap();
            assert_eq!(rows[0].cells, ["김민지", "010-1234-5678", "12,000", "06236", "2024-01-05"]);
            assert_eq!(rows[1].cells, ["이, 준호", "01098765432", "3500", "04524", "2024-1-12"]);
            assert_eq!(rows[2].cells, ["박\"서연\"", "", "-1,200.50", "00010", "2023-12-31"]);
            assert_eq!(rows.iter().map(|row| row.number).collect::<Vec<_>>(), [2, 3, 4]);
        }
    }

    #[test]
    fn delimiters_are_found_and_can_be_changed() {
        for (name, text, delimiter) in [
            ("a.csv", "a,b\n1,2\n", Delimiter::Comma),
            ("a.csv", "a;b;c\n1,5;2;3\n2,5;3;4\n", Delimiter::Semicolon),
            ("a.csv", "a\tb\n1,2,3\t4\n5\t6\n", Delimiter::Tab),
            ("a.tsv", "제목\n한 칸뿐\n", Delimiter::Tab),
            ("a.csv", "제목\n한 칸뿐\n", Delimiter::Comma),
            ("a.csv", "", Delimiter::Comma),
        ] {
            assert_eq!(sample(name, text).open().info().delimiter, delimiter, "{text:?}");
        }
        let file = sample("a.csv", "a;b,c\n1;2,3\n");
        let by = |delimiter| file.open_with(TableOptions { delimiter: Some(delimiter), ..Default::default() });
        assert_eq!(titles(&by(Delimiter::Semicolon)), ["a", "b,c"]);
        assert_eq!(titles(&by(Delimiter::Tab)), ["a;b,c"]);
    }

    #[test]
    fn a_quoted_cell_may_hold_line_breaks() {
        let table = sample("메모.csv", "이름,메모\n가,\"첫 줄\r\n둘째 줄, 끝\"\n나,\n").open();
        assert_eq!(column(&table, 1), ["첫 줄\r\n둘째 줄, 끝", ""]);
        // 닫히지 않은 따옴표 하나 때문에 나머지 줄이 사라지지 않는다.
        let table = sample("깨짐.csv", "이름,크기\n모니터,27\"\n\"키보드,3\n마우스,1\n").open();
        assert_eq!(column(&table, 0), ["모니터", "\"키보드", "마우스"]);
        assert_eq!(column(&table, 1), ["27\"", "3", "1"]);
    }

    #[test]
    fn the_first_line_is_a_title_unless_it_is_all_numbers() {
        let file = sample("a.csv", "가,나\n1,2\n");
        assert_eq!(file.open().len(), 1);
        let plain = file.open_with(TableOptions { header: Some(false), ..Default::default() });
        assert_eq!((plain.len(), plain.rows(0, 1).unwrap()[0].number), (2, 1));
        assert_eq!(titles(&plain), ["", ""]);
        assert!(plain.info().columns.iter().all(|column| !column.numeric));

        let numbers = sample("b.csv", "1,2\n3,4\n").open();
        assert_eq!((numbers.info().header, numbers.len()), (false, 2));
        assert!(numbers.info().columns.iter().all(|column| column.numeric));
        assert_eq!(sample("c.csv", "").open().info().rows, 0);
        assert_eq!(sample("d.csv", "제목만,있음").open().info().rows, 0);
    }

    #[test]
    fn sorts_numbers_by_size_and_keeps_blanks_last() {
        let table = sample("a.csv", "값\n10\n9\n\"1,000\"\n\"\"\n파일10\n파일9\n-3.5\n010\n").open();
        let sorted = |descending| {
            table.sort(Some(0), descending, NEVER).unwrap();
            column(&table, 0)
        };
        assert_eq!(sorted(false), ["-3.5", "9", "10", "1,000", "010", "파일9", "파일10", ""]);
        assert_eq!(sorted(true), ["파일10", "파일9", "010", "1,000", "10", "9", "-3.5", ""]);
        // 줄 번호는 파일에 적힌 차례를 그대로 알려 준다.
        assert_eq!(table.rows(0, 1).unwrap()[0].number, 6);
        table.sort(None, false, NEVER).unwrap();
        assert_eq!(column(&table, 0)[..3], ["10", "9", "1,000"]);
        // 같은 값끼리는 원래 차례를 지키고, 없는 열은 모두 빈 칸으로 본다.
        table.sort(Some(7), true, NEVER).unwrap();
        assert_eq!(column(&table, 0)[..3], ["10", "9", "1,000"]);
    }

    #[test]
    fn finds_cells_in_the_shown_order() {
        let table = sample("a.csv", "이름,도시\nKim,서울\nLee,부산\nkimchi,서울 강남\n").open();
        assert_eq!(table.find("KIM", 0, NEVER).unwrap(), TableHits { count: 2, nearest: 0 });
        assert_eq!(table.hit(1), Some(TableCell { row: 2, column: 0 }));
        // 보던 줄에서 가까운 것부터, 뒤에 없으면 처음으로 돌아간다.
        assert_eq!(table.find("서울", 1, NEVER).unwrap(), TableHits { count: 2, nearest: 1 });
        table.sort(Some(0), true, NEVER).unwrap();
        assert_eq!(
            (table.hit(0), table.hit(1), table.hit(2)),
            (Some(TableCell { row: 1, column: 1 }), Some(TableCell { row: 2, column: 1 }), None,)
        );
        assert_eq!(table.find("lee", 2, NEVER).unwrap(), TableHits { count: 1, nearest: 0 });
        assert_eq!(table.find("", 0, NEVER).unwrap().count, 0);
        // 풀어 쓴 한글(macOS)도 같은 글자로 찾는다.
        let loose = sample("b.csv", "이름\n\u{1100}\u{1161}\u{11A8}\n").open();
        assert_eq!(loose.find("각", 0, NEVER).unwrap().count, 1);
    }

    #[test]
    fn adds_up_only_numbers() {
        let table = sample("a.csv", "품목,값\n가,\"96,400\"\n나,70000\n다,없음\n라,010\n마,0.1\n바,0.2\n").open();
        let sum = |top, bottom| table.sum(TableBlock { top, bottom, left: 0, right: 1 }, NEVER).unwrap();
        let of = |count, sum: &str, average: &str| TableSum { count, sum: sum.into(), average: average.into() };
        assert_eq!(sum(0, 3), of(2, "166400", "83200"));
        assert_eq!(sum(4, 5), of(2, "0.3", "0.15"));
        assert_eq!(sum(0, 100), of(4, "166400.3", "41600.075"));
        assert_eq!(sum(2, 3), of(0, "0", ""));
        table.sort(Some(1), true, NEVER).unwrap();
        assert_eq!(sum(0, 100), of(4, "166400.3", "41600.075"));
    }

    #[test]
    fn copies_cells_the_way_excel_expects() {
        let table = sample("a.csv", "가,나,다\n1,\"줄\n바꿈\",010\n2,\"따\"\"옴\"\n").open();
        let copy = |block, titles| table.copy(block, titles, NEVER).unwrap();
        let block = |top, bottom, left, right| TableBlock { top, bottom, left, right };
        assert_eq!(copy(block(0, 0, 1, 1), false), "줄\n바꿈");
        assert_eq!(copy(block(0, 1, 0, 2), false), "1\t\"줄\n바꿈\"\t010\r\n2\t\"따\"\"옴\"\t");
        assert_eq!(copy(block(0, u32::MAX, 2, 2), true), "다\r\n010\r\n");
        table.sort(Some(0), true, NEVER).unwrap();
        assert_eq!(copy(block(0, 1, 0, 0), false), "2\r\n1");
    }

    #[test]
    fn understands_numbers() {
        let text = |cell: &str| number(cell).map(|n| n.to_string());
        for (cell, shown) in [
            ("0", "0"),
            ("-1,234.50", "-1234.5"),
            ("+3", "3"),
            (".5", "0.5"),
            ("1.23E+10", "12300000000"),
            ("1e-3", "0.001"),
            (" 42 ", "42"),
            ("0.05", "0.05"),
            ("12345678901234567890", "12345678901234567890"),
        ] {
            assert_eq!(text(cell).as_deref(), Some(shown), "{cell}");
        }
        for cell in
            ["", "-", "010", "1,23", "1,2345", "12%", "1.2.3", "2024-01-05", "가", "1e", "e5", "1e99999", "٣", "0x10"]
        {
            assert_eq!(text(cell), None, "{cell}");
        }
    }

    #[test]
    fn the_file_is_free_between_reads() {
        let file = sample("a.csv", "가\n1\n2\n");
        let table = file.open();
        assert_eq!(table.rows(0, 9).unwrap().len(), 2);
        let moved = file.path.with_file_name("b.csv");
        fs::rename(&file.path, &moved).unwrap();
        assert_eq!(table.rows(0, 9).unwrap_err().code, ErrorCode::NotFound);
        fs::rename(&moved, &file.path).unwrap();
        fs::write(&file.path, "가\n1\n2\n3\n").unwrap();
        assert_eq!(table.rows(0, 9).unwrap_err().code, ErrorCode::Changed);
        fs::remove_file(&file.path).unwrap();
    }

    #[test]
    fn stops_when_asked() {
        let file = sample("a.csv", "가\n".repeat(100_000));
        let stop = Table::open(&file.path, &TableOptions::default(), &|| true).err().unwrap();
        assert_eq!(stop.code, ErrorCode::Cancelled);
        assert_eq!(file.open().sort(Some(0), false, &|| true).unwrap_err().code, ErrorCode::Cancelled);
    }

    #[test]
    fn damaged_files_do_no_harm() {
        let noise: Vec<u8> = (1..200_000u32).map(|n| (n.wrapping_mul(2_654_435_761) >> 13) as u8).collect();
        for bytes in [&noise[..], b"\"", b"\"\"\"", b",,,\n\n\n,", b"\r\r\r", b"\xEF\xBB\xBF", b"\xFF\xFE\x01"] {
            let file = sample("깨짐.csv", bytes);
            for encoding in [Encoding::Utf8, Encoding::Cp949, Encoding::Utf16Le, Encoding::Utf16Be] {
                let table = file.open_with(TableOptions { encoding: Some(encoding), ..Default::default() });
                let rows = table.rows(0, 100).unwrap();
                assert!(rows.len() as u32 <= table.len());
                table.sort(Some(0), true, NEVER).unwrap();
                table.find("a", 0, NEVER).unwrap();
            }
        }
    }

    #[test]
    fn every_row_can_be_reached_in_a_big_file() {
        let rows = 40_000;
        let text: String = (0..rows).map(|n| format!("{n},{},{}\n", rows - n, "값".repeat(n % 7))).collect();
        let table = sample("큰 표.csv", format!("번호,거꾸로,글자\n{text}")).open();
        assert_eq!(table.len(), rows as u32);
        for from in [0, 31, 32, 33, 12_345, 39_990] {
            let shown = table.rows(from, 70).unwrap();
            for (at, row) in shown.iter().enumerate() {
                assert_eq!(
                    (row.number, row.cells[0].as_str()),
                    (from + at as u32 + 2, &*(from + at as u32).to_string())
                );
            }
            assert_eq!(shown.len() as u32, 70.min(table.len() - from));
        }
        table.sort(Some(1), false, NEVER).unwrap();
        let shown = table.rows(20_000, 50).unwrap();
        assert_eq!((shown[0].cells[1].as_str(), shown[49].cells[1].as_str()), ("20001", "20050"));
        let all = table.sum(TableBlock { top: 0, bottom: u32::MAX, left: 0, right: 0 }, NEVER).unwrap();
        assert_eq!((all.count, all.sum.as_str()), (40_000, "799980000"));
        let copied = table.copy(TableBlock { top: 0, bottom: 1, left: 0, right: 0 }, false, NEVER).unwrap();
        assert_eq!(copied, "39999\r\n39998");
    }
}
