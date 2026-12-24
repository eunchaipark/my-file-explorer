//! 미리보기가 파일을 읽는 길.
//!
//! 필요한 만큼만 읽고 바로 닫는다. 그래서 미리 보는 동안에도 파일을 옮기거나 지울 수 있다.
//! 원본을 바꾸지 않고, 읽은 내용을 따로 저장하지도 않는다.

pub mod archive;
pub mod picture;
pub mod serve;
pub mod table;
pub mod text;
pub mod thumb;
