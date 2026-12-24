//! 화면(웹뷰)이 스스로 풀지 못하는 사진을 Windows의 기능으로 푼다.

use crate::{
    error::{AppError, Result},
    preview::picture::{bmp, png},
};
use std::{fs, path::Path};
use windows::{
    Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapInterpolationMode, BitmapPixelFormat, BitmapTransform,
        ColorManagementMode, ExifOrientationMode,
    },
    Storage::Streams::{DataWriter, InMemoryRandomAccessStream},
    Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED},
};

/// 화면에 내보내는 사진의 가장 긴 변. 더 크면 줄인다.
const LONGEST: u32 = 4096;

/// 위에서부터 적은 BGRA와 가로, 세로
type Pixels = (Vec<u8>, u32, u32);

/// 찍은 방향대로 돌리고 색을 맞춘 BMP를 만든다. 아이폰 사진(HEIC)은 Windows에 HEIF와 HEVC 확장이 있어야 풀린다.
pub fn decode_picture(path: &Path) -> Result<Vec<u8>> {
    let (pixels, width, height) = open(path, LONGEST, BitmapAlphaMode::Ignore)?;
    bmp(&pixels, width, height).ok_or_else(unreadable)
}

/// 사진을 직접 읽어서 작게 줄인다(PNG).
pub fn small_picture(path: &Path, side: u32) -> Result<Vec<u8>> {
    let (pixels, width, height) = open(path, side, BitmapAlphaMode::Straight)?;
    png(pixels, width, height).ok_or_else(unreadable)
}

fn unreadable() -> AppError {
    AppError::other("사진을 풀지 못했습니다")
}

fn open(path: &Path, longest: u32, alpha: BitmapAlphaMode) -> Result<Pixels> {
    let bytes = fs::read(path)?;
    // 기다리는 동안 다른 창의 일을 막지 않도록 따로 띄운 스레드에서 한다.
    std::thread::spawn(move || {
        let ready = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let done = decode(&bytes, longest, alpha);
        if ready.is_ok() {
            unsafe { CoUninitialize() };
        }
        done
    })
    .join()
    .unwrap_or_else(|_| Err(unreadable()))
}

fn decode(bytes: &[u8], most: u32, alpha: BitmapAlphaMode) -> Result<Pixels> {
    let stream = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::CreateDataWriter(&stream)?;
    writer.WriteBytes(bytes)?;
    writer.StoreAsync()?.join()?;
    writer.DetachStream()?;
    stream.Seek(0)?;

    let picture = BitmapDecoder::CreateAsync(&stream)?.join()?;
    let (width, height) = (picture.PixelWidth()?, picture.PixelHeight()?);
    let shrink = |side: u32| {
        let longest = width.max(height).max(1);
        if longest <= most {
            side
        } else {
            (u64::from(side) * u64::from(most) / u64::from(longest)).max(1) as u32
        }
    };
    let transform = BitmapTransform::new()?;
    transform.SetInterpolationMode(BitmapInterpolationMode::Fant)?;
    transform.SetScaledWidth(shrink(width))?;
    transform.SetScaledHeight(shrink(height))?;
    let pixels = picture
        .GetPixelDataTransformedAsync(
            BitmapPixelFormat::Bgra8,
            alpha,
            &transform,
            ExifOrientationMode::RespectExifOrientation,
            ColorManagementMode::ColorManageToSRgb,
        )?
        .join()?
        .DetachPixelData()?;
    // 옆으로 돌린 사진은 가로와 세로가 바뀐다.
    let turned = picture.OrientedPixelWidth()? != width;
    let (width, height) = if turned { (shrink(height), shrink(width)) } else { (shrink(width), shrink(height)) };
    Ok((pixels.to_vec(), width, height))
}
