//! 미리보기가 파일을 읽는 길.
//!
//! 필요한 만큼만 읽고 바로 닫는다. 그래서 미리 보는 동안에도 파일을 옮기거나 지울 수 있다.
//! 원본을 바꾸지 않고, 읽은 내용을 따로 저장하지도 않는다.

pub mod archive;
mod markup;
pub mod picture;
pub mod serve;
pub mod sheets;
pub mod table;
pub mod text;
pub mod thumb;
pub mod words;

#[cfg(test)]
mod made {
    use std::{fs::File, io::Write, path::Path};
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

    /// 시험에 쓸 옛 형식의 문서. 화면 시험과 함께 쓴다
    macro_rules! old {
        ($name:literal) => {
            include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../e2e/files/", $name))
        };
    }
    pub(super) use old;

    /// 오피스 문서처럼 여러 부분을 담은 zip
    pub fn zip(path: &Path, parts: &[(&str, &str)]) {
        let mut zip = ZipWriter::new(File::create(path).unwrap());
        for (name, text) in parts {
            zip.start_file(*name, SimpleFileOptions::default().compression_method(CompressionMethod::Stored)).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }

    /// 암호를 건 문서. 새 형식이어도 겉은 옛 형식이다
    pub fn locked(path: &Path) {
        let mut file = cfb::create(path).unwrap();
        for name in ["EncryptionInfo", "EncryptedPackage"] {
            file.create_stream(name).unwrap().write_all(&[4; 64]).unwrap();
        }
        file.flush().unwrap();
    }
}
