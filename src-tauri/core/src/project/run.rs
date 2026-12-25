//! 다른 프로그램을 돌리면서 적는 글자를 한 줄씩 받는다.

use crate::{
    error::{AppError, Result},
    model::Encoding,
    platform::Group,
};
use std::{
    io::Read,
    process::{Command, Stdio},
    sync::mpsc::{self, RecvTimeoutError, Sender},
    thread,
    time::Duration,
};

/// 이보다 긴 줄은 나머지를 버린다.
const LONGEST: usize = 4000;

/// 끝날 때까지 기다리고, 잘 끝났으면 참을 돌려준다. `cancelled`가 참이 되면 그 프로그램이 띄운 것까지 모두 끝낸다.
pub fn run(command: &mut Command, cancelled: &dyn Fn() -> bool, on_line: &mut dyn FnMut(String)) -> Result<bool> {
    const TICK: Duration = Duration::from_millis(100);
    let mut group = Group::start(command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()))?;
    let (tx, lines) = mpsc::channel();
    if let Some(out) = group.child().stdout.take() {
        listen(out, tx.clone());
    }
    if let Some(err) = group.child().stderr.take() {
        listen(err, tx);
    }
    let status = loop {
        match lines.recv_timeout(TICK) {
            Ok(line) => on_line(line),
            Err(RecvTimeoutError::Timeout) => {}
            // 글자는 다 적고 아직 끝나지 않았다.
            Err(RecvTimeoutError::Disconnected) => thread::sleep(TICK / 5),
        }
        if cancelled() {
            return Err(AppError::cancelled());
        }
        if let Some(status) = group.child().try_wait()? {
            break status;
        }
    };
    // 컴파일을 돕던 프로그램이 남아 있으면 프로젝트 폴더를 옮기거나 지울 수 없다. 함께 끝낸다.
    drop(group);
    while let Ok(line) = lines.recv_timeout(Duration::from_secs(1)) {
        on_line(line);
    }
    Ok(status.success())
}

fn listen(mut pipe: impl Read + Send + 'static, lines: Sender<String>) {
    thread::spawn(move || {
        let (mut buffer, mut line) = ([0; 8192], Line::default());
        while let Ok(read @ 1..) = pipe.read(&mut buffer) {
            for byte in &buffer[..read] {
                if let Some(whole) = line.push(*byte) {
                    if lines.send(whole).is_err() {
                        return;
                    }
                }
            }
        }
        if !line.bytes.is_empty() {
            let _ = lines.send(line.take());
        }
    });
}

/// 아직 끝나지 않은 줄
#[derive(Default)]
struct Line {
    bytes: Vec<u8>,
    /// 줄의 처음으로 돌아가라는 글자(`\r`)가 나왔다. 뒤에 적는 것이 앞의 것을 덮는다
    back: bool,
}

impl Line {
    fn push(&mut self, byte: u8) -> Option<String> {
        match byte {
            b'\n' => return Some(self.take()),
            b'\r' => self.back = true,
            _ => {
                if std::mem::take(&mut self.back) {
                    self.bytes.clear();
                }
                if self.bytes.len() < LONGEST {
                    self.bytes.push(byte);
                }
            }
        }
        None
    }

    fn take(&mut self) -> String {
        self.back = false;
        plain(&read(&std::mem::take(&mut self.bytes)))
    }
}

/// 빌드 도구는 저마다 UTF-8이나 한글 Windows의 글자로 적는다. 한 출력에 섞여 있기도 해서 줄마다 알아낸다.
fn read(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => Encoding::Cp949.decode(bytes).into_owned(),
    }
}

/// 글자색을 바꾸는 신호를 뺀다. 줄 끝의 빈칸도 뺀다.
fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text.chars().peekable();
    while let Some(letter) = rest.next() {
        if letter != '\u{1B}' {
            out.extend((letter == '\t' || !letter.is_control()).then_some(letter));
        } else if rest.next_if_eq(&'[').is_some() {
            while rest.next().is_some_and(|c| !('@'..='~').contains(&c)) {}
        }
    }
    out.truncate(out.trim_end().len());
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use encoding_rs::EUC_KR;

    fn lines(bytes: &[u8]) -> Vec<String> {
        let mut line = Line::default();
        let mut out: Vec<String> = bytes.iter().filter_map(|byte| line.push(*byte)).collect();
        out.extend((!line.bytes.is_empty()).then(|| line.take()));
        out
    }

    #[test]
    fn output_is_read_line_by_line_whatever_wrote_it() {
        let old = EUC_KR.encode("지정된 경로를 찾을 수 없습니다.\r\n").0.into_owned();
        assert_eq!(lines(&old), ["지정된 경로를 찾을 수 없습니다."]);
        assert_eq!(lines("작업 끝\n남은 줄".as_bytes()), ["작업 끝", "남은 줄"]);
        // 같은 줄에 덮어쓰는 진행률은 마지막 것만 남는다.
        assert_eq!(lines(b"10%\r55%\r100%\r\nnext\n"), ["100%", "next"]);
        assert_eq!(lines("\u{1B}[1;31m실패\u{1B}[0m \t\n\n".as_bytes()), ["실패", ""]);
        assert_eq!(lines(&[b'x'; LONGEST + 100])[0].len(), LONGEST);
    }

    #[cfg(unix)]
    mod programs {
        use super::*;
        use std::{cell::RefCell, path::Path, time::Instant};

        fn shell(script: &str) -> Command {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", script]);
            command
        }

        fn is_running(pid: &str) -> bool {
            // 끝났는데 아직 거두지 않은 것(Z)은 도는 것이 아니다.
            std::fs::read_to_string(Path::new("/proc").join(pid).join("stat"))
                .is_ok_and(|stat| !stat.rsplit(") ").next().is_some_and(|rest| rest.starts_with('Z')))
        }

        /// 끝내라는 신호를 받은 프로그램은 조금 뒤에 사라진다.
        fn ends(pid: &str) -> bool {
            (0..500).any(|_| {
                thread::sleep(Duration::from_millis(10));
                !is_running(pid)
            })
        }

        #[test]
        fn both_streams_and_the_result_come_back() {
            let mut heard = Vec::new();
            let mut script = shell("echo out; echo err >&2; exit 3");
            assert!(!run(&mut script, &|| false, &mut |line| heard.push(line)).unwrap());
            heard.sort();
            assert_eq!(heard, ["err", "out"]);
            assert!(run(&mut shell("printf done"), &|| false, &mut |line| heard.push(line)).unwrap());
            assert_eq!(heard.last().unwrap(), "done");
        }

        #[test]
        fn stopping_ends_everything_the_program_started() {
            let (helper, started) = (RefCell::new(String::new()), Instant::now());
            // 도우미를 띄우고 그 번호를 적은 다음 한참 기다린다.
            let mut script = shell("sleep 30 & echo $!; wait");
            let stopped = run(&mut script, &|| !helper.borrow().is_empty(), &mut |line| {
                assert!(is_running(&line));
                helper.replace(line);
            });
            let pid = helper.into_inner();
            assert_eq!(stopped.unwrap_err().code, crate::error::ErrorCode::Cancelled);
            assert!(started.elapsed() < Duration::from_secs(10));
            assert!(ends(&pid));
        }

        #[test]
        fn helpers_left_behind_do_not_keep_it_waiting() {
            let (mut heard, started) = (Vec::new(), Instant::now());
            // 도우미가 출력을 붙잡고 있어도, 시킨 프로그램이 끝나면 끝난 것이다.
            assert!(run(&mut shell("sleep 30 & echo $!"), &|| false, &mut |line| heard.push(line)).unwrap());
            assert!(started.elapsed() < Duration::from_secs(10));
            assert!(ends(&heard[0]));
        }
    }
}
