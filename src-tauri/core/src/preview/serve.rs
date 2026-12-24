//! 그림과 영상을 화면에 내보낸다. 영상은 보는 자리부터 조금씩만 읽는다.

use super::text::bytes;
use crate::{
    error::{At, Result},
    platform,
};
use std::path::Path;

/// 영상을 볼 때 한 번에 내보내는 양
const PIECE: u64 = 2 << 20;

/// 화면에 돌려줄 답. HTTP와 같은 규칙을 따른다
#[derive(Debug, Default, PartialEq)]
pub struct Reply {
    pub status: u16,
    pub kind: &'static str,
    /// `bytes 0-1023/4096`
    pub range: Option<String>,
    pub body: Vec<u8>,
}

/// 화면이 스스로 그리거나 틀 수 있는 형식. 이 밖의 파일은 이 길로 내보내지 않는다.
fn kind(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "png" | "apng" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        // mov도 mp4와 짜임이 같다.
        "mp4" | "m4v" | "mov" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" | "m4b" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "ogg" | "oga" | "opus" => "audio/ogg",
        _ => return None,
    })
}

/// `range`는 화면이 물어본 자리(`bytes=0-1023`)다. 없으면 통째로 준다.
pub fn serve(path: &Path, range: Option<&str>) -> Result<Reply> {
    let ext = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    if matches!(ext.as_str(), "heic" | "heif") {
        let body = platform::decode_picture(path).at(path)?;
        return Ok(Reply { status: 200, kind: "image/bmp", range: None, body });
    }
    let Some(kind) = kind(&ext) else { return Ok(Reply { status: 415, ..Reply::default() }) };
    let size = path.metadata().at(path)?.len();
    let Some(range) = range else {
        return Ok(Reply { status: 200, kind, range: None, body: bytes(path, 0, size).at(path)? });
    };
    let Some((from, to)) = wanted(range, size) else {
        return Ok(Reply { status: 416, kind, range: Some(format!("bytes */{size}")), body: Vec::new() });
    };
    let body = bytes(path, from, to.min(from + PIECE)).at(path)?;
    let last = (from + body.len() as u64).saturating_sub(1);
    Ok(Reply { status: 206, kind, range: Some(format!("bytes {from}-{last}/{size}")), body })
}

/// `bytes=100-199`, `bytes=100-`, `bytes=-100`이 뜻하는 자리. 끝은 들어가지 않는다.
fn wanted(range: &str, size: u64) -> Option<(u64, u64)> {
    let (from, to) = range.trim().strip_prefix("bytes=")?.split(',').next()?.trim().split_once('-')?;
    let (from, to) = match (from.trim(), to.trim()) {
        ("", last) => (size.saturating_sub(last.parse().ok()?), size),
        (from, "") => (from.parse().ok()?, size),
        (from, to) => (from.parse().ok()?, to.parse::<u64>().ok()?.saturating_add(1).min(size)),
    };
    (from < to).then_some((from, to))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorCode;
    use std::fs;

    #[test]
    fn sends_the_part_that_was_asked_for() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("영상.MP4");
        let data: Vec<u8> = (0..5u32 << 20).map(|n| (n % 251) as u8).collect();
        fs::write(&path, &data).unwrap();
        let ask = |range: &str| serve(&path, Some(range)).unwrap();

        let whole = serve(&path, None).unwrap();
        assert_eq!((whole.status, whole.kind, whole.range), (200, "video/mp4", None));
        assert!(whole.body == data);

        // 끝을 말하지 않으면 한 조각만 준다. 화면은 이어지는 자리부터 다시 묻는다.
        let first = ask("bytes=0-");
        assert_eq!((first.status, first.range.as_deref()), (206, Some("bytes 0-2097151/5242880")));
        assert!(first.body == data[..2 << 20]);
        for (range, part, shown) in [
            ("bytes=100-199", 100..200, "bytes 100-199/5242880"),
            ("bytes=5242870-", 5_242_870..5_242_880, "bytes 5242870-5242879/5242880"),
            ("bytes=5242870-9999999999", 5_242_870..5_242_880, "bytes 5242870-5242879/5242880"),
            ("bytes=-10", 5_242_870..5_242_880, "bytes 5242870-5242879/5242880"),
        ] {
            let reply = ask(range);
            assert_eq!((reply.status, reply.range.as_deref()), (206, Some(shown)));
            assert!(reply.body == data[part]);
        }
        for range in ["bytes=5242880-", "bytes=9-5", "줄=1-2", "bytes=가-나", "bytes=-0"] {
            assert_eq!(ask(range).status, 416, "{range}");
        }
    }

    #[test]
    fn only_pictures_and_media_leave_this_way() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["비밀.txt", "계정.kdbx", "페이지.html", "이름만"] {
            fs::write(dir.path().join(name), "내용").unwrap();
            let refused = Reply { status: 415, ..Reply::default() };
            assert_eq!(serve(&dir.path().join(name), None), Ok(refused));
        }
        assert_eq!(serve(&dir.path().join("없음.png"), None).unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(serve(dir.path(), None).unwrap().status, 415);
        fs::create_dir(dir.path().join("폴더.png")).unwrap();
        assert!(serve(&dir.path().join("폴더.png"), None).is_err());
    }
}
