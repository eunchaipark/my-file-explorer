//! 목록에 놓는 작은 그림(축소판). 앱은 만든 것을 파일로 남기지 않는다.

use crate::{
    error::{AppError, At, ErrorCode, Result},
    platform,
};
use std::path::Path;

/// 다른 컴퓨터에 있는 사진은 통째로 내려받아야 줄일 수 있어, 이보다 크면 만들지 않는다.
const FAR: u64 = 20 << 20;

/// 가장 긴 변이 `side`를 넘지 않는 그림(PNG). 축소판이 없는 파일이면 `None`이다.
/// 다른 프로그램이 쓰고 있거나 연결이 끊긴 것처럼 나중에는 될 수 있는 일만 오류로 알린다.
pub fn make(path: &Path, side: u32) -> Result<Option<Vec<u8>>> {
    match draw(path, side) {
        Err(e) if matches!(e.code, ErrorCode::Unsupported | ErrorCode::Other) => Ok(None),
        made => made.map(Some),
    }
}

fn draw(path: &Path, side: u32) -> Result<Vec<u8>> {
    if !platform::is_far(path) {
        return platform::thumbnail(path, side);
    }
    // Windows에 맡기면 그 폴더에 Thumbs.db를 남길 수 있다. 보기 전용으로 연결한 곳도 있으니 사진만 직접 읽어서 푼다.
    let ext = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    let is_picture = matches!(
        ext.as_str(),
        "jpg" | "jpeg" | "jfif" | "png" | "gif" | "bmp" | "webp" | "tif" | "tiff" | "heic" | "heif"
    );
    if !is_picture || path.metadata().at(path)?.len() > FAR {
        return Err(AppError::unsupported("축소판을 만들지 않는 파일입니다").at(path));
    }
    platform::small_picture(path, side)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::preview::picture::png;
    use std::fs;

    /// PNG 파일에 적힌 가로와 세로
    fn size(file: &[u8]) -> (u32, u32) {
        let number = |at: usize| u32::from_be_bytes(file[at..at + 4].try_into().unwrap());
        (number(16), number(20))
    }

    #[test]
    fn a_thumbnail_fits_in_the_asked_size() {
        // Wine에는 축소판이 없다.
        if platform::on_wine() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let picture = |name: &str, width: u32, height: u32| {
            let path = dir.path().join(name);
            let pixels = [30, 120, 220, 255].repeat((width * height) as usize);
            fs::write(&path, png(pixels, width, height).unwrap()).unwrap();
            path
        };
        let (wide, tall) = (picture("가로 사진.png", 400, 300), picture("세로 사진.png", 100, 400));
        assert_eq!(size(&make(&wide, 128).unwrap().unwrap()), (128, 96));
        assert_eq!(size(&make(&tall, 128).unwrap().unwrap()), (32, 128));
        // 작은 그림을 늘리지는 않는다.
        assert_eq!(size(&make(&picture("작은 그림.png", 24, 16), 128).unwrap().unwrap()), (24, 16));
    }

    #[test]
    fn files_without_a_thumbnail_are_told_apart_from_failures() {
        if platform::on_wine() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("그림이 아닌 것.png");
        fs::write(&path, b"not a picture").unwrap();
        assert_eq!(make(&path, 128), Ok(None));
        assert_eq!(make(&dir.path().join("없음.png"), 128).unwrap_err().code, ErrorCode::NotFound);
    }
}
