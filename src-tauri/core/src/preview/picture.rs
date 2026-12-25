//! 사진을 찍을 때 남은 기록을 읽고, 풀어낸 사진을 화면이 읽을 수 있는 파일로 만든다.

use crate::model::PictureInfo;
use exif::{Exif, In, Reader, Tag, Value};
use std::{fs::File, io::BufReader, path::Path};

/// 기록이 없거나 읽을 수 없으면 비어 있다. 사진을 보는 데는 지장이 없다.
pub fn read(path: &Path) -> PictureInfo {
    let read = || Reader::new().read_from_container(&mut BufReader::new(File::open(path).ok()?)).ok();
    read().map(|exif| info(&exif)).unwrap_or_default()
}

fn info(exif: &Exif) -> PictureInfo {
    let value = |tag| exif.get_field(tag, In::PRIMARY).map(|field| &field.value);
    let text = |tag| match value(tag)? {
        Value::Ascii(parts) => {
            let text = String::from_utf8_lossy(parts.first()?).trim_matches([' ', '\0']).to_string();
            (!text.is_empty()).then_some(text)
        }
        _ => None,
    };
    let amount = |tag| match value(tag)? {
        Value::Rational(parts) => Some(parts.first()?.to_f64()).filter(|n| n.is_finite() && *n > 0.0),
        _ => None,
    };
    let taken = text(Tag::DateTimeOriginal).or_else(|| text(Tag::DateTime));
    let (maker, model) = (text(Tag::Make), text(Tag::Model));
    PictureInfo {
        taken: taken.as_deref().and_then(moment),
        camera: match (maker, model) {
            // ‘Canon Canon EOS R6’처럼 회사 이름이 두 번 나오지 않게 한다.
            (Some(maker), Some(model)) if !starts_with(&model, first_word(&maker)) => Some(format!("{maker} {model}")),
            (maker, model) => model.or(maker),
        },
        lens: text(Tag::LensModel),
        aperture: amount(Tag::FNumber),
        exposure: amount(Tag::ExposureTime),
        iso: value(Tag::PhotographicSensitivity).and_then(|value| value.get_uint(0)).filter(|iso| *iso > 0),
    }
}

fn first_word(text: &str) -> &str {
    text.split_whitespace().next().unwrap_or_default()
}

fn starts_with(text: &str, word: &str) -> bool {
    text.to_lowercase().starts_with(&word.to_lowercase())
}

/// `2024:05:03 14:13:20`을 `2024-05-03T14:13:20`으로. 비워 둔 시각(`0000:00:00`)이나 이상한 글자는 버린다.
fn moment(text: &str) -> Option<String> {
    let shape = text.len() == 19
        && text.bytes().zip(*b"0000:00:00 00:00:00").all(
            |(b, like)| {
                if like == b'0' {
                    b.is_ascii_digit()
                } else {
                    b == like
                }
            },
        );
    let part = |at: usize| text.get(at..at + 2)?.parse::<u32>().ok();
    let real =
        shape && (1..=12).contains(&part(5)?) && (1..=31).contains(&part(8)?) && part(11)? < 24 && part(14)? < 60;
    real.then(|| format!("{}-{}-{}T{}", &text[..4], &text[5..7], &text[8..10], &text[11..]))
}

/// 압축하지 않는 그림 파일(BMP). 화면이 가장 빨리 읽는다. `pixels`는 위에서부터 적은 BGRA다.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn bmp(pixels: &[u8], width: u32, height: u32) -> Option<Vec<u8>> {
    const HEAD: usize = 54;
    let row = width as usize * 3;
    // 한 줄의 길이는 4의 배수여야 한다.
    let padding = row.next_multiple_of(4) - row;
    let size = HEAD + (row + padding) * height as usize;
    if pixels.is_empty() || pixels.len() != width as usize * height as usize * 4 {
        return None;
    }
    let mut out = Vec::with_capacity(size);
    out.extend_from_slice(b"BM");
    // 높이가 음수면 위에서부터 적은 것이다. 한 점에 24비트를 쓴다.
    for number in [size as u32, 0, HEAD as u32, 40, width, height.wrapping_neg(), 24 << 16 | 1, 0, 0, 0, 0, 0, 0] {
        out.extend_from_slice(&number.to_le_bytes());
    }
    for line in pixels.chunks_exact(width as usize * 4) {
        line.chunks_exact(4).for_each(|pixel| out.extend_from_slice(&pixel[..3]));
        out.resize(out.len() + padding, 0);
    }
    Some(out)
}

/// 비치는 데까지 담는 그림 파일(PNG). `pixels`는 위에서부터 적은 BGRA다.
/// 비치는 데가 없으면 색만 담는다. 화면은 그것을 보고 테두리를 그릴지 정한다.
pub fn png(mut pixels: Vec<u8>, width: u32, height: u32) -> Option<Vec<u8>> {
    if pixels.is_empty() || pixels.len() != width as usize * height as usize * 4 {
        return None;
    }
    pixels.chunks_exact_mut(4).for_each(|pixel| pixel.swap(0, 2));
    let alphas = || pixels.chunks_exact(4).map(|pixel| pixel[3]);
    // 투명도를 적지 않는 프로그램은 모두 0으로 남겨 둔다.
    let solid = alphas().all(|alpha| alpha == 255) || alphas().all(|alpha| alpha == 0);
    if solid {
        pixels = pixels.chunks_exact(4).flat_map(|pixel| [pixel[0], pixel[1], pixel[2]]).collect();
    }
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(if solid { png::ColorType::Rgb } else { png::ColorType::Rgba });
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    encoder.write_header().and_then(|mut writer| writer.write_image_data(&pixels)).ok()?;
    Some(out)
}

/// 그림 파일(PNG)에서 그림이 끝나는 데까지. 복사해 둔 것에는 뒤에 쓰지 않는 자리가 붙기도 한다. 온전하지 않으면 `None`
#[cfg_attr(not(windows), allow(dead_code))]
pub fn whole_png(bytes: &[u8]) -> Option<&[u8]> {
    let mut at = 8;
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return None;
    }
    loop {
        // 조각마다 길이 4, 이름 4, 내용, 확인하는 값 4바이트가 이어진다.
        let (size, name) = (bytes.get(at..at + 4)?, bytes.get(at + 4..at + 8)?);
        at += 12 + u32::from_be_bytes(size.try_into().ok()?) as usize;
        if at > bytes.len() {
            return None;
        }
        if name == b"IEND" {
            return Some(&bytes[..at]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use exif::{experimental::Writer, Field, Rational};
    use std::fs;

    /// 기록만 든 작은 JPEG
    fn jpeg(fields: &[(Tag, Value)]) -> Vec<u8> {
        let fields: Vec<Field> =
            fields.iter().map(|(tag, value)| Field { tag: *tag, ifd_num: In::PRIMARY, value: value.clone() }).collect();
        let mut writer = Writer::new();
        fields.iter().for_each(|field| writer.push_field(field));
        let mut exif = std::io::Cursor::new(Vec::new());
        writer.write(&mut exif, false).unwrap();
        let exif = [b"Exif\0\0", &exif.into_inner()[..]].concat();
        let length = (exif.len() as u16 + 2).to_be_bytes();
        [b"\xFF\xD8\xFF\xE1", &length[..], &exif, b"\xFF\xD9"].concat()
    }

    #[test]
    fn a_copied_picture_ends_where_the_file_ends() {
        let file = png(vec![10, 20, 30, 255], 1, 1).unwrap();
        assert_eq!(whole_png(&file), Some(&file[..]));
        assert_eq!(whole_png(&[&file[..], &[0; 9]].concat()), Some(&file[..]));
        assert_eq!(whole_png(&file[..file.len() - 1]), None);
        assert_eq!(whole_png(b"\x89PNG\r\n\x1a\n\xff\xff\xff\xffIHDR"), None);
        assert_eq!(whole_png(b"GIF89a"), None);
    }

    fn text(value: &str) -> Value {
        Value::Ascii(vec![value.as_bytes().to_vec()])
    }

    fn ratio(num: u32, denom: u32) -> Value {
        Value::Rational(vec![Rational { num, denom }])
    }

    #[test]
    fn reads_what_the_camera_wrote() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("사진.jpg");
        fs::write(
            &path,
            jpeg(&[
                (Tag::Make, text("Canon")),
                (Tag::Model, text("Canon EOS R6")),
                (Tag::LensModel, text("RF35mm F1.8")),
                (Tag::DateTimeOriginal, text("2024:05:03 14:13:20")),
                (Tag::FNumber, ratio(18, 10)),
                (Tag::ExposureTime, ratio(1, 120)),
                (Tag::PhotographicSensitivity, Value::Short(vec![50])),
            ]),
        )
        .unwrap();
        let info = read(&path);
        assert_eq!(info.taken.as_deref(), Some("2024-05-03T14:13:20"));
        assert_eq!((info.camera.as_deref(), info.lens.as_deref()), (Some("Canon EOS R6"), Some("RF35mm F1.8")));
        assert_eq!((info.aperture, info.iso), (Some(1.8), Some(50)));
        assert!((info.exposure.unwrap() - 1.0 / 120.0).abs() < 1e-9);

        fs::write(&path, jpeg(&[(Tag::Make, text("Apple")), (Tag::Model, text("iPhone 15 Pro"))])).unwrap();
        assert_eq!(read(&path).camera.as_deref(), Some("Apple iPhone 15 Pro"));
    }

    #[test]
    fn nonsense_is_left_out() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("사진.jpg");
        for time in ["0000:00:00 00:00:00", "2024:13:03 14:13:20", "2024/05/03 14:13", "가나다라마바사", ""] {
            let fields = [(Tag::DateTimeOriginal, text(time)), (Tag::FNumber, ratio(0, 0)), (Tag::Model, text(" \0"))];
            fs::write(&path, jpeg(&fields)).unwrap();
            assert_eq!(read(&path), PictureInfo::default(), "{time}");
        }
        for bytes in [&b""[..], b"\xFF\xD8", b"\xFF\xD8\xFF\xE1\xFF\xFFExif\0\0II", b"not a picture"] {
            fs::write(&path, bytes).unwrap();
            assert_eq!(read(&path), PictureInfo::default());
        }
        assert_eq!(read(&dir.path().join("없음.jpg")), PictureInfo::default());
    }

    #[test]
    fn makes_a_picture_file_from_pixels() {
        let red = [0, 0, 255, 255];
        let blue = [255, 0, 0, 255];
        let file = bmp(&[red, blue, blue, blue, red, red].concat(), 3, 2).unwrap();
        assert_eq!((file.len(), &file[..2], file[2]), (54 + 12 * 2, &b"BM"[..], 78));
        assert_eq!(file[18..26], [3, 0, 0, 0, 0xFE, 0xFF, 0xFF, 0xFF]);
        assert_eq!(file[54..66], [0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 0, 0]);
        assert_eq!((bmp(&[0; 8], 1, 1), bmp(&[], 0, 0)), (None, None));
    }

    #[test]
    fn a_picture_file_keeps_only_real_transparency() {
        let read = |file: Vec<u8>| {
            let mut reader = png::Decoder::new(std::io::Cursor::new(file)).read_info().unwrap();
            let mut pixels = vec![0; reader.output_buffer_size().unwrap()];
            let info = reader.next_frame(&mut pixels).unwrap();
            (info.width, info.height, info.color_type, pixels)
        };
        let made =
            |alphas: [u8; 2]| read(png([[10, 20, 30, alphas[0]], [40, 50, 60, alphas[1]]].concat(), 2, 1).unwrap());
        let solid = (2, 1, png::ColorType::Rgb, vec![30, 20, 10, 60, 50, 40]);
        assert_eq!(made([255, 255]), solid);
        assert_eq!(made([0, 0]), solid);
        assert_eq!(made([255, 0]), (2, 1, png::ColorType::Rgba, vec![30, 20, 10, 255, 60, 50, 40, 0]));
        assert_eq!((png(vec![0; 8], 1, 1), png(Vec::new(), 0, 0)), (None, None));
    }
}
